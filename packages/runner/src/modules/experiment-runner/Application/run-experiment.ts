import { mkdir } from "node:fs/promises"
import { cpus, release, totalmem, version } from "node:os"
import { join, resolve } from "node:path"
import { Cause, Effect } from "effect"
import { type HarnessConfig } from "../../../core/config.ts"
import { toJsonValue } from "../../../core/json.ts"
import {
  type ArtifactStore,
  type CdpMetricsCollector,
  type MemorySampler,
  type NativeDiagnosticsCollector,
  type NativeDiagnosticsSession,
  type OpencodeDriver,
  type ProcessRunner,
  type ResourceCollector,
  type SampleOptions,
  type SnapshotTrigger,
  type VersionProbe,
  type Workload,
  type WorkloadContext,
} from "../../../core/ports.ts"
import {
  type MemoryTarget,
  type NativeDiagnosticArtifact,
  type RunManifest,
  type RunSummary,
} from "../../../core/run.ts"
import { type AgentTask, type EvidenceRecord } from "../../../contracts/index.ts"
import {
  createAgentTasksFromFindings,
  createEvidenceRecordsFromFindings,
  createPassiveRunAssessments,
  summarizeMemory,
  summarizeMeasurements,
  diagnoseRun,
} from "../../artifact-reporting/PublicAPI/index.ts"
import {
  compareRunSummaries,
  createBaselineCacheKey,
  type BaselineCacheEntry,
  type BaselineCacheKey,
  type BaselineCacheStore,
} from "../../baseline-cache/PublicAPI/index.ts"
import { RUN_PIPELINE_CHECKPOINTS } from "../Domain/run-pipeline.ts"
import { shouldTriggerSnapshot } from "../Domain/snapshot-policy.ts"

export type RunExperimentInput = {
  config: HarnessConfig
  workload: Workload
  process_runner: ProcessRunner
  memory_sampler: MemorySampler
  resource_collector?: ResourceCollector
  native_diagnostics?: NativeDiagnosticsCollector
  cdp_metrics?: CdpMetricsCollector
  baseline_cache?: BaselineCacheStore
  create_artifact_store: (outputDir: string) => ArtifactStore
  opencode: OpencodeDriver
  snapshot_trigger?: SnapshotTrigger
  version_probe?: VersionProbe
  create_diagnosis?: (input: {
    output_dir: string
    generated_at: string
    evidence: EvidenceRecord[]
    agent_tasks: AgentTask[]
  }) => unknown | Promise<unknown>
  create_synthetic_repo: (input: {
    repo_dir: string
    file_count: number
    file_size_kb: number
    seed: string
    process_runner: ProcessRunner
  }) => Promise<void>
  find_heap_snapshots: (roots: string[]) => Promise<string[]>
}

type RunSamplingSession = {
  memory_enabled: boolean
  targets: Map<number, MemoryTarget>
  sample: (reason?: string, options?: SampleOptions) => Promise<void>
  waitForSnapshots: (pid?: number) => Promise<void>
}

export async function runExperiment(input: RunExperimentInput) {
  const runID = `${new Date().toISOString().replace(/[:.]/g, "")}-${input.config.workload}`
  const outputDir = resolve(join(input.config.output_root, runID))
  const repoDir = resolve(input.config.repo_dir ?? join(outputDir, "repo"))
  const shouldCreateSyntheticRepo = !input.config.repo_dir
  const artifactStore = input.create_artifact_store(outputDir)
  await mkdir(outputDir, { recursive: true })

  const manifest: RunManifest = {
    id: runID,
    started_at: new Date().toISOString(),
    cwd: process.cwd(),
    repo_dir: repoDir,
    output_dir: outputDir,
    config: { ...input.config, output_root: resolve(input.config.output_root), repo_dir: input.config.repo_dir },
    subject: input.version_probe
      ? await input.version_probe.read(input.config)
      : {
          label: input.config.version_label,
          opencode_command: input.config.opencode_command,
          opencode_args: input.config.opencode_args,
        },
    system: await readSystemMetadata(),
  }

  await artifactStore.writeManifest(manifest)
  const baselineKey =
    input.config.cache_mode === "off"
      ? undefined
      : createBaselineCacheKey({ config: input.config, subject: manifest.subject, system: manifest.system })

  const speedEnabled = input.config.mode !== "memory"
  const checkpoint = async (step: string, data?: unknown) => {
    const time = new Date().toISOString()
    const jsonData = data === undefined ? undefined : toJsonValue(data)
    await artifactStore.appendStep({ time, step, ...(jsonData === undefined ? {} : { data: jsonData }) })
    await artifactStore.appendRunEvent({
      time,
      event: runEventName(step),
      step,
      ...(jsonData === undefined ? {} : { data: jsonData }),
    })
  }
  const sampling = createRunSamplingSession({
    config: input.config,
    manifest,
    artifact_store: artifactStore,
    memory_sampler: input.memory_sampler,
    resource_collector: input.resource_collector,
    cdp_metrics: input.cdp_metrics,
    snapshot_trigger: input.snapshot_trigger,
  })
  const appendNative = (artifacts: NativeDiagnosticArtifact[]) =>
    Promise.all(artifacts.map((artifact) => artifactStore.appendNative(artifact))).then(() => undefined)
  let nativeSession: NativeDiagnosticsSession | undefined
  const cleanupScope = createRunCleanupScope(checkpoint)

  let timer: ReturnType<typeof setInterval> | undefined
  const ctx = createRunWorkloadContext({
    manifest,
    process_runner: input.process_runner,
    opencode: input.opencode,
    artifact_store: artifactStore,
    checkpoint,
    speed_enabled: speedEnabled,
    cleanup_scope: cleanupScope,
    sampling,
    native_session: () => nativeSession,
    append_native: appendNative,
  })

  const startNativeDiagnostics = () => {
    if (!input.native_diagnostics) return Promise.resolve(undefined)
    return input.native_diagnostics
      .start({ manifest, targets: () => Array.from(sampling.targets.values()), checkpoint })
      .catch(async (error) => {
        await artifactStore.appendNative({ tool: "native-diagnostics", kind: "start", error: String(error) })
        return undefined
      })
  }

  await checkpoint(RUN_PIPELINE_CHECKPOINTS.started)
  const cachedRun = await readCachedRun({
    baseline_key: baselineKey,
    baseline_cache: input.baseline_cache,
    cache_mode: input.config.cache_mode,
  })
  if (cachedRun && input.config.cache_mode === "incremental") {
    const finishedAt = new Date().toISOString()
    await checkpoint(RUN_PIPELINE_CHECKPOINTS.cacheHit, {
      key: baselineKey?.hash,
      source_run_id: cachedRun.summary.run_id,
      source_output_dir: cachedRun.summary.output_dir,
    })
    await checkpoint(RUN_PIPELINE_CHECKPOINTS.finished, { finished_at: finishedAt, cached: true })
    const steps = await artifactStore.readSteps()
    const runEvents = await artifactStore.readRunEvents()
    const summary = cachedRunSummary({
      entry: cachedRun,
      manifest,
      workload_name: input.workload.name,
      cache_mode: input.config.cache_mode,
      baseline_key: baselineKey,
      finished_at: finishedAt,
      step_count: steps.length,
    })
    await artifactStore.writeAssessments(
      createPassiveRunAssessments({
        config: input.config,
        manifest,
        summary,
        generated_at: finishedAt,
        evidence: [],
        resources: [],
        run_events: runEvents,
      }),
    )
    await artifactStore.writeSummary(summary)
    return summary
  }
  if (shouldCreateSyntheticRepo) {
    await input.create_synthetic_repo({
      repo_dir: repoDir,
      file_count: input.config.file_count,
      file_size_kb: input.config.file_size_kb,
      seed: input.config.seed,
      process_runner: input.process_runner,
    })
  }
  timer = sampling.memory_enabled ? setInterval(() => void sampling.sample(), input.config.sample_ms) : undefined
  timer?.unref?.()
  nativeSession = await startNativeDiagnostics()
  let primaryError: unknown
  let hasPrimaryFailure = false
  let cleanupFailures: RunCleanupFailure[] = []
  try {
    try {
      await sampling.sample()
      await input.workload.prepare(ctx)
      await input.workload.execute(ctx)
    } catch (error) {
      hasPrimaryFailure = true
      primaryError = error
    }
    try {
      await input.workload.cleanup?.(ctx)
    } catch (error) {
      if (!hasPrimaryFailure) {
        hasPrimaryFailure = true
        primaryError = error
      }
    }
    cleanupFailures = await cleanupScope.dispose()
  } finally {
    if (timer) clearInterval(timer)
    await sampling.sample("run.final")
    await sampling.waitForSnapshots()
    if (nativeSession) {
      await nativeSession
        .stop()
        .then(appendNative)
        .catch((error) =>
          artifactStore.appendNative({ tool: "native-diagnostics", kind: "stop", error: String(error) }),
        )
    }
  }
  if (hasPrimaryFailure) throw primaryError
  if (cleanupFailures.length > 0) throw deferredCleanupError(cleanupFailures)

  const finishedAt = new Date().toISOString()
  await checkpoint(RUN_PIPELINE_CHECKPOINTS.finished, { finished_at: finishedAt })
  const samples = await artifactStore.readSamples()
  const steps = await artifactStore.readSteps()
  const measurements = await artifactStore.readMeasurements()
  const resources = await artifactStore.readResources()
  const runEvents = await artifactStore.readRunEvents()
  const native = await artifactStore.readNative()
  const cdpMetrics = await artifactStore.readCdpMetrics()
  const uiTrace = await readUiTraceDiagnostics(manifest.output_dir)
  const runtimeTrace = await readRuntimeTraceDiagnostics(manifest.output_dir)
  const snapshots = await artifactStore.readSnapshots()
  const peak = samples
    .map((entry) => entry.rss_bytes)
    .filter((entry): entry is number => entry !== undefined)
    .reduce((max, value) => Math.max(max, value), 0)
  const heapSnapshots = [
    ...new Set([
      ...(await input.find_heap_snapshots([manifest.output_dir])),
      ...snapshots.flatMap((entry) => entry.files),
    ]),
  ].toSorted()
  const findings = diagnoseRun({
    config: input.config,
    samples,
    measurements,
    resources,
    native,
    cdp_metrics: cdpMetrics,
    ui_trace: uiTrace,
    runtime_trace: runtimeTrace,
  })
  const evidence = createEvidenceRecordsFromFindings({ config: input.config, findings })
  const agentTasks = createAgentTasksFromFindings({
    config: input.config,
    repo_dir: manifest.repo_dir,
    findings,
    evidence_path: join(manifest.output_dir, "evidence.jsonl"),
  })
  await Promise.all([
    ...evidence.map((record) => artifactStore.appendEvidence(record)),
    ...agentTasks.map((task) => artifactStore.appendAgentTask(task)),
  ])
  const diagnosis = input.create_diagnosis
    ? await input.create_diagnosis({
        output_dir: manifest.output_dir,
        generated_at: finishedAt,
        evidence,
        agent_tasks: agentTasks,
      })
    : undefined
  if (diagnosis) await artifactStore.writeDiagnosis(diagnosis)
  const baseSummary: RunSummary = {
    run_id: manifest.id,
    workload: input.workload.name,
    started_at: manifest.started_at,
    finished_at: finishedAt,
    output_dir: manifest.output_dir,
    repo_dir: manifest.repo_dir,
    samples: samples.length,
    steps: steps.length,
    measurements: measurements.length,
    resource_samples: resources.length,
    native_artifacts: native.length,
    cdp_metrics: cdpMetrics.length,
    snapshot_triggers: snapshots.length,
    evidence_records: evidence.length,
    agent_tasks: agentTasks.length,
    peak_rss_bytes: peak > 0 ? peak : undefined,
    memory: samples.length > 0 ? summarizeMemory(samples) : undefined,
    speed: measurements.length > 0 ? summarizeMeasurements(measurements) : undefined,
    findings,
    heap_snapshots: heapSnapshots,
    ...baselineCacheSummary(input.config, baselineKey?.hash, input.baseline_cache !== undefined, cachedRun),
  }
  const summary: RunSummary = {
    ...baseSummary,
    ...(cachedRun
      ? { baseline_comparison: compareRunSummaries({ baseline: cachedRun.summary, current: baseSummary }) }
      : {}),
  }
  await artifactStore.writeAssessments(
    createPassiveRunAssessments({
      config: input.config,
      manifest,
      summary,
      generated_at: finishedAt,
      evidence,
      resources,
      run_events: runEvents,
    }),
  )
  await artifactStore.writeSummary(summary)
  if (baselineKey && input.baseline_cache && input.config.cache_mode !== "regression") {
    await input.baseline_cache.write({ key: baselineKey, manifest, summary })
  }
  return summary
}

async function readCachedRun(input: {
  baseline_key: BaselineCacheKey | undefined
  baseline_cache: BaselineCacheStore | undefined
  cache_mode: HarnessConfig["cache_mode"]
}) {
  if (!input.baseline_key) return
  if (!input.baseline_cache) return
  if (input.cache_mode === "full") return
  return input.baseline_cache.read(input.baseline_key)
}

function cachedRunSummary(input: {
  entry: BaselineCacheEntry
  manifest: RunManifest
  workload_name: string
  cache_mode: HarnessConfig["cache_mode"]
  baseline_key: BaselineCacheKey | undefined
  finished_at: string
  step_count: number
}): RunSummary {
  return {
    run_id: input.manifest.id,
    started_at: input.manifest.started_at,
    finished_at: input.finished_at,
    workload: input.workload_name,
    output_dir: input.manifest.output_dir,
    repo_dir: input.manifest.repo_dir,
    samples: 0,
    steps: input.step_count,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    cdp_metrics: 0,
    snapshot_triggers: 0,
    evidence_records: 0,
    agent_tasks: 0,
    findings: [],
    heap_snapshots: [],
    baseline_cache: {
      mode: input.cache_mode,
      key: input.baseline_key?.hash ?? "",
      status: "hit",
      source_run_id: input.entry.summary.run_id,
      source_output_dir: input.entry.summary.output_dir,
    },
  }
}

function createRunSamplingSession(input: {
  config: HarnessConfig
  manifest: RunManifest
  artifact_store: ArtifactStore
  memory_sampler: MemorySampler
  resource_collector?: ResourceCollector
  cdp_metrics?: CdpMetricsCollector
  snapshot_trigger?: SnapshotTrigger
}): RunSamplingSession {
  const memoryEnabled = input.config.mode !== "speed"
  const targets = new Map<number, MemoryTarget>([[process.pid, { pid: process.pid, label: "harness" }]])
  const firstRss = new Map<number, number>()
  const snapshotted = new Set<number>()
  const pendingSnapshots = new Map<number, Set<Promise<void>>>()
  let activeSample: Promise<void> | undefined

  const appendCdpMetrics = async (phase?: string) => {
    if (!input.config.cdp_metrics) return
    if (!input.cdp_metrics) return
    const metrics = await input.cdp_metrics
      .collect({ phase, targets: Array.from(targets.values()) })
      .catch((error) => [
        { time: new Date().toISOString(), source: "cdp" as const, ...(phase ? { phase } : {}), error: String(error) },
      ])
    await Promise.all(metrics.map((metric) => input.artifact_store.appendCdpMetric(metric)))
  }

  const maybeSnapshot = (target: MemoryTarget, current: Awaited<ReturnType<MemorySampler["sample"]>>) => {
    if (!input.snapshot_trigger) return
    if (!target.snapshot_url) return
    if (snapshotted.has(target.pid)) return
    if (
      !shouldTriggerSnapshot({
        config: input.config,
        run_started_at: input.manifest.started_at,
        first_rss_bytes: firstRss.get(target.pid),
        sample: current,
      })
    )
      return

    snapshotted.add(target.pid)
    const reason = "rss-threshold"
    const task = input.snapshot_trigger
      .request({ target, sample: current, reason })
      .then((result) =>
        input.artifact_store.appendSnapshot({
          time: new Date().toISOString(),
          pid: target.pid,
          label: target.label,
          reason,
          rss_bytes: current.rss_bytes,
          files: result.files,
        }),
      )
      .catch((error) =>
        input.artifact_store.appendSnapshot({
          time: new Date().toISOString(),
          pid: target.pid,
          label: target.label,
          reason,
          rss_bytes: current.rss_bytes,
          files: [],
          error: String(error),
        }),
      )
      .finally(() => pendingSnapshots.get(target.pid)?.delete(task))
    pendingSnapshots.set(target.pid, new Set([...(pendingSnapshots.get(target.pid) ?? []), task]))
  }

  const sampleTarget = async (target: MemoryTarget, reason?: string, options?: SampleOptions) => {
    const current = await input.memory_sampler.sample(target)
    const sample = {
      ...current,
      ...(reason ? { phase: reason } : {}),
      ...(options?.memory_baseline_labels?.includes(target.label) ? { memory_baseline: true } : {}),
    }
    if (current.rss_bytes !== undefined && !firstRss.has(target.pid)) firstRss.set(target.pid, current.rss_bytes)
    await Promise.all([
      input.artifact_store.appendSample(sample),
      input.resource_collector?.sample(target).then((resource) =>
        input.artifact_store.appendResource({
          ...resource,
          ...(reason ? { phase: reason } : {}),
          ...(options?.resource_baseline_labels?.includes(target.label) ? { resource_baseline: true } : {}),
        }),
      ),
    ])
    maybeSnapshot(target, current)
  }

  return {
    memory_enabled: memoryEnabled,
    targets,
    sample: async (reason?: string, options?: SampleOptions) => {
      if (!memoryEnabled) return
      if (activeSample) {
        if (!reason && !options?.resource_baseline_labels?.length) return activeSample
        await activeSample
      }
      activeSample = Promise.all(Array.from(targets.values()).map((target) => sampleTarget(target, reason, options)))
        .then(() => appendCdpMetrics(reason))
        .finally(() => {
          activeSample = undefined
        })
      await activeSample
    },
    waitForSnapshots: async (pid?: number) => {
      const snapshots =
        pid === undefined
          ? Array.from(pendingSnapshots.values()).flatMap((values) => Array.from(values))
          : Array.from(pendingSnapshots.get(pid) ?? [])
      await Promise.allSettled(snapshots)
    },
  }
}

function createRunWorkloadContext(input: {
  manifest: RunManifest
  process_runner: ProcessRunner
  opencode: OpencodeDriver
  artifact_store: ArtifactStore
  checkpoint: RunCleanupCheckpoint
  speed_enabled: boolean
  cleanup_scope: ReturnType<typeof createRunCleanupScope>
  sampling: RunSamplingSession
  native_session: () => NativeDiagnosticsSession | undefined
  append_native: (artifacts: NativeDiagnosticArtifact[]) => Promise<void>
}): WorkloadContext {
  return {
    manifest: input.manifest,
    process_runner: input.process_runner,
    opencode: input.opencode,
    artifact_store: input.artifact_store,
    checkpoint: input.checkpoint,
    measure: async <A>(label: string, run: () => Promise<A>) => {
      const start = performance.now()
      try {
        return await run()
      } finally {
        if (input.speed_enabled) {
          const time = new Date().toISOString()
          const durationMs = performance.now() - start
          await input.artifact_store.appendMeasurement({
            time,
            label,
            duration_ms: durationMs,
          })
          await input.artifact_store.appendRunEvent({
            time,
            event: "measurement.recorded",
            data: { label, duration_ms: durationMs },
          })
        }
      }
    },
    deferCleanup: input.cleanup_scope.defer,
    addTarget: (target: MemoryTarget) => input.sampling.targets.set(target.pid, target),
    removeTarget: async (pid: number) => {
      const target = input.sampling.targets.get(pid)
      await input.sampling.waitForSnapshots(pid)
      const nativeSession = input.native_session()
      if (target && nativeSession) {
        await nativeSession
          .capture(target, "target-removed")
          .then(input.append_native)
          .catch((error) =>
            input.artifact_store.appendNative({
              tool: "native-diagnostics",
              kind: "capture",
              reason: "target-removed",
              error: String(error),
            }),
          )
      }
      input.sampling.targets.delete(pid)
    },
    sample: async (reason: string, options?: SampleOptions) => {
      await input.sampling.sample(reason, options)
      await input.checkpoint("run.sample", {
        reason,
        ...(options?.memory_baseline_labels?.length ? { memory_baseline_labels: options.memory_baseline_labels } : {}),
        ...(options?.resource_baseline_labels?.length
          ? { resource_baseline_labels: options.resource_baseline_labels }
          : {}),
      })
    },
  }
}

function runEventName(step: string) {
  if (step === RUN_PIPELINE_CHECKPOINTS.started) return "run.started"
  if (step === RUN_PIPELINE_CHECKPOINTS.finished) return "run.finished"
  if (step === RUN_PIPELINE_CHECKPOINTS.cacheHit) return "cache.hit"
  if (step === "run.sample") return "sample.recorded"
  return `step.${step}`
}

function baselineCacheSummary(
  config: HarnessConfig,
  key: string | undefined,
  hasStore: boolean,
  cachedRun: BaselineCacheEntry | undefined,
): Pick<RunSummary, "baseline_cache"> {
  if (config.cache_mode === "off" || !key) return {}
  if (!hasStore) return { baseline_cache: { mode: config.cache_mode, key, status: "unavailable" } }
  if (config.cache_mode === "full") return { baseline_cache: { mode: config.cache_mode, key, status: "refresh" } }
  return { baseline_cache: { mode: config.cache_mode, key, status: cachedRun ? "hit" : "miss" } }
}

type RunCleanup = {
  name: string
  cleanup: () => void | Promise<void>
}

type RunCleanupFailure = {
  name: string
  error: string
}

type RunCleanupCheckpoint = (step: string, data?: unknown) => Promise<void>

function createRunCleanupScope(checkpoint: RunCleanupCheckpoint) {
  const cleanups: RunCleanup[] = []
  let disposed = false

  return {
    defer: (name: string, cleanup: () => void | Promise<void>) => {
      if (disposed) throw new Error(`run cleanup scope is already disposed: ${name}`)
      cleanups.push({ name, cleanup })
    },
    dispose: async () => {
      disposed = true
      return Effect.runPromise(disposeRunCleanups(cleanups.splice(0).reverse(), checkpoint))
    },
  }
}

function disposeRunCleanups(
  entries: RunCleanup[],
  checkpoint: RunCleanupCheckpoint,
): Effect.Effect<RunCleanupFailure[]> {
  return entries.reduce(
    (effect, entry) =>
      effect.pipe(
        Effect.flatMap((failures) =>
          runCleanupEntry(entry, checkpoint).pipe(
            Effect.map((failure) => (failure ? [...failures, failure] : failures)),
          ),
        ),
      ),
    Effect.succeed([] as RunCleanupFailure[]),
  )
}

function runCleanupEntry(
  entry: RunCleanup,
  checkpoint: RunCleanupCheckpoint,
): Effect.Effect<RunCleanupFailure | undefined> {
  return Effect.tryPromise({
    try: async () => {
      await entry.cleanup()
    },
    catch: (error) => error,
  }).pipe(
    Effect.as(undefined),
    Effect.catchCause((cause) => {
      const failure = { name: entry.name, error: String(Cause.squash(cause)) }
      return Effect.promise(() =>
        checkpoint(RUN_PIPELINE_CHECKPOINTS.cleanupFailed, {
          name: failure.name,
          error: failure.error,
        }),
      ).pipe(Effect.as(failure))
    }),
  )
}

function deferredCleanupError(failures: RunCleanupFailure[]) {
  return new Error(
    `deferred workload cleanup failed: ${failures.map((failure) => `${failure.name}: ${failure.error}`).join("; ")}`,
  )
}

async function readUiTraceDiagnostics(outputDir: string) {
  const plan = await readOptionalJson<{ status?: string; skipped_reason?: string }>(join(outputDir, "ui-trace-plan.json"))
  const scenarios = await readOptionalJsonl<
    Array<{ scenario_id?: string; target_id?: string; status?: string; duration_ms?: number; error?: string }>
  >(join(outputDir, "ui-scenarios.jsonl"))
  if (!plan && scenarios.length === 0) return undefined
  return { ...(plan ? { plan } : {}), scenarios }
}

async function readRuntimeTraceDiagnostics(outputDir: string) {
  const plan = await readOptionalJson<{ workload?: string; surface?: string; status?: string; skipped_reason?: string }>(
    join(outputDir, "runtime-trace-plan.json"),
  )
  const spans = await readOptionalJsonl<
    Array<{ span_id?: string; surface?: string; status?: string; duration_ms?: number; error?: string }>
  >(join(outputDir, "runtime-trace-spans.jsonl"))
  const metrics = await readOptionalJsonl<
    Array<{ time?: string; span_id?: string; surface?: string; name?: string; value?: number; unit?: string }>
  >(join(outputDir, "runtime-trace-metrics.jsonl"))
  if (!plan && spans.length === 0 && metrics.length === 0) return undefined
  return { ...(plan ? { plan } : {}), spans, metrics }
}

async function readOptionalJson<A>(path: string): Promise<A | undefined> {
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  return (await file.json()) as A
}

async function readOptionalJsonl<A extends unknown[]>(path: string): Promise<A> {
  const file = Bun.file(path)
  if (!(await file.exists())) return [] as unknown as A
  const text = await file.text()
  return text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown) as A
}

async function readSystemMetadata(): Promise<RunManifest["system"]> {
  const linuxProcVersion =
    process.platform === "linux"
      ? await Bun.file("/proc/version")
          .text()
          .catch(() => undefined)
      : undefined
  return {
    platform: process.platform,
    arch: process.arch,
    os_release: release(),
    os_version: version(),
    cpu_count: cpus().length,
    total_memory_bytes: totalmem(),
    bun_version: Bun.version,
    bun_revision: Bun.revision,
    exec_path: process.execPath,
    node_compat_version: process.versions.node,
    is_wsl:
      process.platform === "linux" &&
      (process.env.WSL_DISTRO_NAME !== undefined || /microsoft|wsl/i.test(linuxProcVersion ?? "")),
    ...(process.env.WSL_DISTRO_NAME ? { wsl_distro: process.env.WSL_DISTRO_NAME } : {}),
    ...(linuxProcVersion ? { linux_proc_version: linuxProcVersion.trim() } : {}),
  }
}
