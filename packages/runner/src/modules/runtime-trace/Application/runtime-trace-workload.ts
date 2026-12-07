import { mkdir, readdir, stat, writeFile } from "node:fs/promises"
import { monitorEventLoopDelay, performance as nodePerformance } from "node:perf_hooks"
import { join } from "node:path"
import { resolveTargetEnv } from "../../../core/target-env.ts"
import { type Workload, type WorkloadContext } from "../../../core/ports.ts"
import {
  runtimeTraceDrilldownPlan,
  runtimeTraceMethods,
  type RuntimeTraceArtifacts,
  type RuntimeTraceDrilldownPlan,
  type RuntimeTraceEventArtifact,
  type RuntimeTraceMetricArtifact,
  type RuntimeTracePlanArtifact,
  type RuntimeTraceSpanArtifact,
  type RuntimeTraceSurface,
} from "../Domain/runtime-trace.ts"

type CreateRuntimeTraceWorkloadInput = {
  name: string
  surface: RuntimeTraceSurface
}

type RuntimeTraceTarget = {
  command: string
  args: string[]
  cwd: string
}

type EventLoopDelayProbe = {
  span_id: string
  started_at: number
  histogram: ReturnType<typeof monitorEventLoopDelay>
  utilization_start?: ReturnType<typeof nodePerformance.eventLoopUtilization>
}

export function createRuntimeTraceWorkload(input: CreateRuntimeTraceWorkloadInput): Workload {
  return {
    name: input.name,
    prepare: (ctx) => ctx.checkpoint(`${input.name}.prepare`, { surface: input.surface }),
    execute: async (ctx) => {
      const startedAt = new Date().toISOString()
      if (ctx.manifest.config.dry_run) {
        await writeRuntimeTraceArtifacts(
          ctx.manifest.output_dir,
          skippedArtifacts(input, startedAt, "dry-run", targetFromConfig(ctx), drilldownFromConfig(input.surface, ctx)),
        )
        await ctx.checkpoint(`${input.name}.dry-run`, { surface: input.surface })
        return
      }

      const artifacts =
        input.surface === "io-artifact"
          ? await runArtifactTrace(input, ctx, startedAt)
          : commandLikeSurfaces.has(input.surface)
            ? await runCommandTrace(input, ctx, startedAt)
            : await runLongRunningTrace(input, ctx, startedAt)
      await writeRuntimeTraceArtifacts(ctx.manifest.output_dir, artifacts)
    },
  }
}

const commandLikeSurfaces = new Set<RuntimeTraceSurface>(["cli", "agent-loop"])

async function runCommandTrace(
  input: CreateRuntimeTraceWorkloadInput,
  ctx: WorkloadContext,
  startedAt: string,
): Promise<RuntimeTraceArtifacts> {
  const target = targetFromConfig(ctx)
  const drilldown = drilldownFromConfig(input.surface, ctx)
  if (!target) return skippedArtifacts(input, startedAt, "target command not configured", undefined, drilldown)
  const events: RuntimeTraceEventArtifact[] = [
    event(input.surface, "runtime-trace.command.started", { target }),
    ...drilldownEvents(input.surface, drilldown),
  ]
  const metrics: RuntimeTraceMetricArtifact[] = []
  let span: RuntimeTraceSpanArtifact
  const started = performance.now()
  const targetEnv = targetEnvFor(ctx)
  const result = await ctx.measure(`${input.name}.command`, () =>
    ctx.process_runner.run(target.command, target.args, {
      cwd: target.cwd,
      env: targetEnv.env,
      inherit_env: targetEnv.inherit_env,
      timeout_ms: commandTimeoutMs(ctx),
    }),
  )
  const durationMs = performance.now() - started
  const spanId = `${input.name}.command`
  span = {
    time: new Date().toISOString(),
    span_id: spanId,
    surface: input.surface,
    name: "command",
    status: result.exit_code === 0 ? "passed" : "failed",
    duration_ms: durationMs,
    ...(result.exit_code === 0 ? {} : { error: `exit code ${result.exit_code}` }),
  }
  metrics.push(
    metric(input.surface, "process.exit_code", result.exit_code, { span_id: spanId }),
    metric(input.surface, "process.stdout_bytes", byteLength(result.stdout), { span_id: spanId, unit: "bytes" }),
    metric(input.surface, "process.stderr_bytes", byteLength(result.stderr), { span_id: spanId, unit: "bytes" }),
    metric(input.surface, "process.stdout_lines", lineCount(result.stdout), { span_id: spanId }),
    metric(input.surface, "process.stderr_lines", lineCount(result.stderr), { span_id: spanId }),
  )
  events.push(
    event(input.surface, "runtime-trace.command.finished", {
      span_id: spanId,
      exit_code: result.exit_code,
      stdout_bytes: byteLength(result.stdout),
      stderr_bytes: byteLength(result.stderr),
    }),
  )
  await ctx.sample(`${input.name}.command.complete`)
  return completedArtifacts(input, startedAt, target, [span], events, metrics, drilldown)
}

async function runLongRunningTrace(
  input: CreateRuntimeTraceWorkloadInput,
  ctx: WorkloadContext,
  startedAt: string,
): Promise<RuntimeTraceArtifacts> {
  const target = targetFromConfig(ctx)
  const drilldown = drilldownFromConfig(input.surface, ctx)
  if (!target) return skippedArtifacts(input, startedAt, "target command not configured", undefined, drilldown)
  const events: RuntimeTraceEventArtifact[] = [
    event(input.surface, "runtime-trace.started", { target }),
    ...drilldownEvents(input.surface, drilldown),
  ]
  const metrics: RuntimeTraceMetricArtifact[] = []
  const spans: RuntimeTraceSpanArtifact[] = []
  const targetEnv = targetEnvFor(ctx)
  const eventLoopProbe = input.surface === "server" ? startEventLoopDelayProbe(input) : undefined
  let eventLoopProbeStopped = false
  if (eventLoopProbe) events.push(event(input.surface, "runtime-trace.event-loop-delay.started", { span_id: eventLoopProbe.span_id }))
  const startSpan = await measuredSpan(ctx, input, "start", () =>
    Promise.resolve(
      ctx.process_runner.start(target.command, target.args, {
        cwd: target.cwd,
        log_dir: join(ctx.manifest.output_dir, "process-logs"),
        log_name: input.name,
        env: targetEnv.env,
        inherit_env: targetEnv.inherit_env,
      }),
    ),
  )
  spans.push(startSpan.span)
  const app = startSpan.value
  if (!app) return completedArtifacts(input, startedAt, target, spans, events, metrics, drilldown)

  let primaryError: unknown
  let cleanupError: Error | undefined
  try {
    ctx.addTarget({ pid: app.pid, label: input.name })
    events.push(
      event(input.surface, "runtime-trace.process.started", {
        pid: app.pid,
        stdout_log_path: app.stdout_log_path,
        stderr_log_path: app.stderr_log_path,
      }),
    )
    metrics.push(metric(input.surface, "process.pid", app.pid, { span_id: `${input.name}.start` }))
    await ctx.sample(`${input.name}.started`)

    const warmupMs = warmupDurationMs(ctx.manifest.config.duration_ms)
    const soakMs = Math.max(0, ctx.manifest.config.duration_ms - warmupMs)
    spans.push((await measuredSpan(ctx, input, "warmup", () => sleep(warmupMs))).span)
    await ctx.sample(`${input.name}.warmup.complete`, {
      memory_baseline_labels: [input.name],
      resource_baseline_labels: [input.name],
    })
    events.push(event(input.surface, "runtime-trace.sample", { phase: `${input.name}.warmup.complete` }))

    if (input.surface === "server") {
      const probe = await localHttpProbe(ctx, input)
      spans.push(probe.span)
      metrics.push(...probe.metrics)
      events.push(...probe.events)
    }

    spans.push((await measuredSpan(ctx, input, "soak", () => sleep(soakMs))).span)
    await ctx.sample(`${input.name}.soak.complete`)
    events.push(event(input.surface, "runtime-trace.sample", { phase: `${input.name}.soak.complete` }))
    if (eventLoopProbe) {
      const result = stopEventLoopDelayProbe(input, eventLoopProbe)
      eventLoopProbeStopped = true
      spans.push(result.span)
      metrics.push(...result.metrics)
      events.push(...result.events)
    }
  } catch (error) {
    primaryError = error
  } finally {
    if (eventLoopProbe && !eventLoopProbeStopped) eventLoopProbe.histogram.disable()
    cleanupError = await cleanupRuntimeTarget({
      workload_name: input.name,
      pid: app.pid,
      removeTarget: () => ctx.removeTarget(app.pid),
      stop: () => app.stop(),
      checkpoint: ctx.checkpoint,
    })
  }
  if (primaryError !== undefined) throw primaryError
  if (cleanupError) throw cleanupError
  return completedArtifacts(input, startedAt, target, spans, events, metrics, drilldown)
}

function startEventLoopDelayProbe(input: CreateRuntimeTraceWorkloadInput): EventLoopDelayProbe | undefined {
  try {
    const histogram = monitorEventLoopDelay({ resolution: 1 })
    histogram.enable()
    return {
      span_id: `${input.name}.event-loop-delay`,
      started_at: performance.now(),
      histogram,
      utilization_start: nodePerformance.eventLoopUtilization(),
    }
  } catch {
    return undefined
  }
}

function stopEventLoopDelayProbe(input: CreateRuntimeTraceWorkloadInput, probe: EventLoopDelayProbe) {
  const time = new Date().toISOString()
  probe.histogram.disable()
  const utilization = nodePerformance.eventLoopUtilization(probe.utilization_start).utilization
  const values = {
    min_ms: nanosecondsToMilliseconds(probe.histogram.min),
    mean_ms: nanosecondsToMilliseconds(probe.histogram.mean),
    max_ms: nanosecondsToMilliseconds(probe.histogram.max),
    p50_ms: nanosecondsToMilliseconds(probe.histogram.percentile(50)),
    p95_ms: nanosecondsToMilliseconds(probe.histogram.percentile(95)),
    p99_ms: nanosecondsToMilliseconds(probe.histogram.percentile(99)),
    utilization: finiteNumber(utilization),
  }
  const span = {
    time,
    span_id: probe.span_id,
    surface: input.surface,
    name: "event-loop-delay",
    status: "passed" as const,
    duration_ms: performance.now() - probe.started_at,
  }
  return {
    span,
    metrics: [
      metric(input.surface, "event_loop.delay_min_ms", values.min_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.delay_mean_ms", values.mean_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.delay_max_ms", values.max_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.delay_p50_ms", values.p50_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.delay_p95_ms", values.p95_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.delay_p99_ms", values.p99_ms, { span_id: probe.span_id, unit: "ms" }),
      metric(input.surface, "event_loop.utilization", values.utilization, { span_id: probe.span_id }),
    ],
    events: [event(input.surface, "runtime-trace.event-loop-delay.finished", { span_id: probe.span_id, ...values })],
  }
}

async function runArtifactTrace(
  input: CreateRuntimeTraceWorkloadInput,
  ctx: WorkloadContext,
  startedAt: string,
): Promise<RuntimeTraceArtifacts> {
  const target = targetFromConfig(ctx)
  const drilldown = drilldownFromConfig(input.surface, ctx)
  const metrics: RuntimeTraceMetricArtifact[] = []
  const events: RuntimeTraceEventArtifact[] = [
    event(input.surface, "runtime-trace.artifact-scan.started"),
    ...drilldownEvents(input.surface, drilldown),
  ]
  const scan = await measuredSpan(ctx, input, "artifact-scan", () =>
    scanFiles({
      root: ctx.manifest.repo_dir,
      maxFiles: Math.max(1, ctx.manifest.config.file_count),
      maxBytesPerFile: Math.max(1, ctx.manifest.config.file_size_kb) * 1024,
    }),
  )
  metrics.push(
    metric(input.surface, "artifact.files_scanned", scan.value.files_scanned, { span_id: scan.span.span_id }),
    metric(input.surface, "artifact.bytes_read", scan.value.bytes_read, { span_id: scan.span.span_id, unit: "bytes" }),
    metric(input.surface, "artifact.directories_scanned", scan.value.directories_scanned, { span_id: scan.span.span_id }),
  )
  events.push(event(input.surface, "runtime-trace.artifact-scan.finished", scan.value))
  await ctx.sample(`${input.name}.artifact-scan.complete`)
  return completedArtifacts(input, startedAt, target, [scan.span], events, metrics, drilldown)
}

async function measuredSpan<A>(
  ctx: WorkloadContext,
  input: CreateRuntimeTraceWorkloadInput,
  name: string,
  run: () => Promise<A>,
) {
  const started = performance.now()
  const spanId = `${input.name}.${name}`
  try {
    const value = await ctx.measure(spanId, run)
    return {
      value,
      span: {
        time: new Date().toISOString(),
        span_id: spanId,
        surface: input.surface,
        name,
        status: "passed" as const,
        duration_ms: performance.now() - started,
      },
    }
  } catch (error) {
    return {
      value: undefined as A,
      span: {
        time: new Date().toISOString(),
        span_id: spanId,
        surface: input.surface,
        name,
        status: "failed" as const,
        duration_ms: performance.now() - started,
        error: String(error),
      },
    }
  }
}

async function localHttpProbe(ctx: WorkloadContext, input: CreateRuntimeTraceWorkloadInput) {
  const spanId = `${input.name}.http-probe`
  const started = performance.now()
  const time = new Date().toISOString()
  const metrics: RuntimeTraceMetricArtifact[] = []
  const events: RuntimeTraceEventArtifact[] = []
  try {
    const response = await fetchWithTimeout(`http://127.0.0.1:${ctx.manifest.config.port}/`, 500)
    const durationMs = performance.now() - started
    metrics.push(metric(input.surface, "http.status_code", response.status, { span_id: spanId }))
    events.push(event(input.surface, "runtime-trace.http-probe.finished", { status_code: response.status }))
    await ctx.artifact_store.appendMeasurement({ time, label: spanId, duration_ms: durationMs })
    return {
      span: { time, span_id: spanId, surface: input.surface, name: "http-probe", status: "passed" as const, duration_ms: durationMs },
      metrics,
      events,
    }
  } catch (error) {
    const durationMs = performance.now() - started
    events.push(event(input.surface, "runtime-trace.http-probe.failed", { error: String(error) }))
    return {
      span: {
        time,
        span_id: spanId,
        surface: input.surface,
        name: "http-probe",
        status: "skipped" as const,
        duration_ms: durationMs,
        error: String(error),
      },
      metrics,
      events,
    }
  }
}

function completedArtifacts(
  input: CreateRuntimeTraceWorkloadInput,
  startedAt: string,
  target: RuntimeTraceTarget | undefined,
  spans: RuntimeTraceSpanArtifact[],
  events: RuntimeTraceEventArtifact[],
  metrics: RuntimeTraceMetricArtifact[],
  drilldown: RuntimeTraceDrilldownPlan,
): RuntimeTraceArtifacts {
  const failed = spans.some((span) => span.status === "failed")
  return {
    plan: basePlan(input, startedAt, failed ? "partial" : "completed", target, drilldown),
    spans,
    events,
    metrics,
  }
}

function skippedArtifacts(
  input: CreateRuntimeTraceWorkloadInput,
  startedAt: string,
  reason: string,
  target: RuntimeTraceTarget | undefined,
  drilldown: RuntimeTraceDrilldownPlan,
): RuntimeTraceArtifacts {
  return {
    plan: {
      ...basePlan(input, startedAt, "skipped", target, drilldown),
      skipped_reason: reason,
    },
    spans: [],
    events: [event(input.surface, "runtime-trace.skipped", { reason })],
    metrics: [],
  }
}

function basePlan(
  input: CreateRuntimeTraceWorkloadInput,
  startedAt: string,
  status: RuntimeTracePlanArtifact["status"],
  target?: RuntimeTraceTarget,
  drilldown?: RuntimeTraceDrilldownPlan,
): RuntimeTracePlanArtifact {
  return {
    schema_version: 1,
    workload: input.name,
    surface: input.surface,
    status,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    ...(target ? { target } : {}),
    methods: runtimeTraceMethods(input.surface),
    ...(drilldown ? { drilldown } : {}),
  }
}

function drilldownFromConfig(surface: RuntimeTraceSurface, ctx: WorkloadContext) {
  return runtimeTraceDrilldownPlan({
    surface,
    requested_pack_ids: ctx.manifest.config.runtime_trace_packs,
    symptoms: ctx.manifest.config.runtime_trace_symptoms,
  })
}

function drilldownEvents(surface: RuntimeTraceSurface, drilldown: RuntimeTraceDrilldownPlan): RuntimeTraceEventArtifact[] {
  if (drilldown.selected_packs.length === 0) return []
  return [
    event(surface, "runtime-trace.drilldown.selected", {
      pack_ids: drilldown.selected_packs.map((pack) => pack.id),
      symptoms: drilldown.symptom_expansion.map((entry) => entry.symptom),
    }),
  ]
}

async function writeRuntimeTraceArtifacts(outputDir: string, artifacts: RuntimeTraceArtifacts) {
  await mkdir(outputDir, { recursive: true })
  await Promise.all([
    writeFile(join(outputDir, "runtime-trace-plan.json"), `${JSON.stringify(artifacts.plan, null, 2)}\n`),
    writeFile(join(outputDir, "runtime-trace-spans.jsonl"), jsonl(artifacts.spans)),
    writeFile(join(outputDir, "runtime-trace-events.jsonl"), jsonl(artifacts.events)),
    writeFile(join(outputDir, "runtime-trace-metrics.jsonl"), jsonl(artifacts.metrics)),
  ])
}

function targetFromConfig(ctx: WorkloadContext): RuntimeTraceTarget | undefined {
  const command = ctx.manifest.config.desktop_command
  if (!command) return undefined
  return {
    command,
    args: ctx.manifest.config.desktop_args,
    cwd: ctx.manifest.repo_dir,
  }
}

function targetEnvFor(ctx: WorkloadContext) {
  return resolveTargetEnv({
    config: ctx.manifest.config,
    harness_env: {
      PERFORMANCE_LAB_TRACE: "1",
      PERFORMANCE_LAB_TRACE_WORKLOAD: ctx.manifest.config.workload,
      PERFORMANCE_LAB_PORT: String(ctx.manifest.config.port),
    },
    source_env: Bun.env,
  })
}

async function scanFiles(input: { root: string; maxFiles: number; maxBytesPerFile: number }) {
  const stack = [input.root]
  let filesScanned = 0
  let directoriesScanned = 0
  let bytesRead = 0
  while (stack.length > 0 && filesScanned < input.maxFiles) {
    const dir = stack.pop()
    if (!dir) continue
    directoriesScanned += 1
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!["node_modules", ".git", "tmp", "dist", "build"].includes(entry.name)) stack.push(path)
        continue
      }
      if (!entry.isFile()) continue
      if (filesScanned >= input.maxFiles) break
      const info = await stat(path).catch(() => undefined)
      if (!info) continue
      const content = await Bun.file(path)
        .slice(0, Math.min(info.size, input.maxBytesPerFile))
        .arrayBuffer()
        .catch(() => new ArrayBuffer(0))
      bytesRead += content.byteLength
      filesScanned += 1
    }
  }
  return { files_scanned: filesScanned, directories_scanned: directoriesScanned, bytes_read: bytesRead }
}

async function cleanupRuntimeTarget(input: {
  workload_name: string
  pid: number
  removeTarget: () => Promise<void>
  stop: () => Promise<void>
  checkpoint: (step: string, data?: unknown) => Promise<void>
}) {
  const failures: Error[] = []
  try {
    await input.removeTarget()
  } catch (error) {
    failures.push(normalizeError(error))
  }
  try {
    await input.stop()
  } catch (error) {
    failures.push(normalizeError(error))
  }
  if (failures.length === 0) {
    await input.checkpoint(`${input.workload_name}.stopped`, { pid: input.pid })
    return
  }
  await input
    .checkpoint(`${input.workload_name}.cleanup.failed`, { pid: input.pid, error: failures.map(String).join("; ") })
    .catch(() => undefined)
  return failures[0]
}

function metric(
  surface: RuntimeTraceSurface,
  name: string,
  value: number,
  options: { span_id?: string; unit?: string } = {},
): RuntimeTraceMetricArtifact {
  return { time: new Date().toISOString(), surface, name, value, ...options }
}

function event(surface: RuntimeTraceSurface, name: string, data?: Record<string, unknown>): RuntimeTraceEventArtifact {
  return { time: new Date().toISOString(), surface, name, ...(data ? { data } : {}) }
}

function jsonl(values: unknown[]) {
  return values.map((value) => JSON.stringify(value)).join("\n") + (values.length > 0 ? "\n" : "")
}

function warmupDurationMs(durationMs: number) {
  if (durationMs <= 0) return 0
  return Math.min(durationMs, 2_000, Math.max(100, Math.floor(durationMs / 5)))
}

function commandTimeoutMs(ctx: WorkloadContext) {
  return Math.max(1_000, ctx.manifest.config.duration_ms || ctx.manifest.config.serve_start_timeout_ms)
}

function byteLength(value: string) {
  return Buffer.byteLength(value)
}

function lineCount(value: string) {
  return value.length === 0 ? 0 : value.split(/\r?\n/).filter((line) => line.length > 0).length
}

function nanosecondsToMilliseconds(value: number) {
  return finiteNumber(value) / 1_000_000
}

function finiteNumber(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function sleep(ms: number) {
  return Bun.sleep(Math.max(0, ms))
}

function fetchWithTimeout(url: string, timeoutMs: number) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timeout))
}

function normalizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}
