import { join } from "node:path"
import {
  defaultConfig,
  isTargetEnvPolicy,
  isUiTraceControl,
  isUiTraceLevel,
  isUiTraceScenario,
  isWorkloadName,
  type HarnessConfig,
} from "../../../core/config.ts"
import { type ResourceSample, type RunManifest, type RunSummary, type SnapshotEvent } from "../../../core/run.ts"
import {
  type RunnerAPI,
  type RunnerArtifactRef,
  type RunnerConfig,
  type RunnerRunEvent,
  type RunnerMultiRunReportInput,
  type RunnerReportExport,
  runArtifactCatalog,
} from "../../../contracts/index.ts"
import { compareRunSummaries } from "../../baseline-cache/PublicAPI/index.ts"
import { buildMultiRunMarkdownReport } from "../Domain/multi-run-report.ts"

export type RunnerApiDependencies<Config = RunnerConfig> = {
  run: (config: Config) => Promise<RunSummary>
  startRun?: RunnerAPI<Config>["startRun"]
  readJson: <A>(path: string) => Promise<A>
  readJsonl?: <A>(path: string) => Promise<A[]>
  exists: (path: string) => Promise<boolean>
  writeText?: (path: string, content: string) => Promise<void>
}

export function createRunnerApi<Config = RunnerConfig>(input: RunnerApiDependencies<Config>): RunnerAPI<Config> {
  return {
    startRun: input.startRun ?? (async (config) => {
      let rejectCancelled = (_error: Error) => {}
      const events: RunnerRunEvent[] = []
      const listeners = new Set<(event: RunnerRunEvent) => void>()
      const emit = (event: Omit<RunnerRunEvent, "time"> & { time?: string }) => {
        const runEvent = { time: event.time ?? new Date().toISOString(), event: event.event, ...(event.step ? { step: event.step } : {}), ...(event.data !== undefined ? { data: event.data } : {}) }
        events.push(runEvent)
        for (const listener of listeners) listener(runEvent)
      }
      const completed = new Promise<RunSummary>((resolve, reject) => {
        rejectCancelled = reject
        emit({ event: "run.started", step: "run.started" })
        input.run(config).then(
          (summary) => {
            emit({ event: "run.finished", step: "run.finished", data: { output_dir: summary.output_dir } })
            resolve(summary)
          },
          (error) => {
            emit({ event: "run.failed", step: "run.failed", data: { error: String(error) } })
            reject(error)
          },
        )
      })
      return {
        run_id: "pending",
        output_dir: "",
        completed,
        subscribeEvents: (listener) => {
          listeners.add(listener)
          for (const event of events) listener(event)
          return () => {
            listeners.delete(listener)
          }
        },
        cancel: async () => {
          emit({ event: "run.cancelled", step: "run.cancelled" })
          rejectCancelled(new Error("run cancelled"))
        },
      }
    }),
    run: input.run,
    readRunSummary: (outputDir) => input.readJson<RunSummary>(join(outputDir, "summary.json")),
    readRunEvents: (outputDir) => readOptionalJsonl<RunnerRunEvent>(outputDir, "run-events.jsonl", input),
    listArtifacts: (outputDir) => listRunArtifacts(outputDir, input.exists),
    compareBaselines: compareRunSummaries,
    exportReport: async (outputDir, format) => exportReport(outputDir, format, input.exists),
    exportMultiRunReport: async (request) => {
      if (!input.writeText) throw new Error("runner API was created without a text writer")
      return exportMultiRunReport(request, {
        readJson: input.readJson,
        readJsonl: input.readJsonl,
        exists: input.exists,
        writeText: input.writeText,
      })
    },
    createSelfProfileConfig,
  }
}

export async function listRunArtifacts(
  outputDir: string,
  exists: (path: string) => Promise<boolean>,
): Promise<RunnerArtifactRef[]> {
  return (
    await Promise.all(
      runArtifactCatalog().map(async (artifact) => ({
        ...artifact,
        path: join(outputDir, artifact.name),
        required: artifact.required,
        available: await exists(join(outputDir, artifact.name)),
      })),
    )
  )
    .filter((artifact) => artifact.required || artifact.available)
    .map(({ available: _available, ...artifact }) => artifact)
}

export async function exportReport(
  outputDir: string,
  format: "markdown" | "json",
  exists: (path: string) => Promise<boolean>,
): Promise<RunnerReportExport> {
  const file = format === "markdown" ? "summary.md" : "summary.json"
  const path = join(outputDir, file)
  if (!(await exists(path))) throw new Error(`run report not found: ${path}`)
  return {
    path,
    content_type: format === "markdown" ? "text/markdown" : "application/json",
  }
}

export async function exportMultiRunReport(
  input: RunnerMultiRunReportInput,
  dependencies: Pick<RunnerApiDependencies, "readJson" | "readJsonl" | "exists" | "writeText">,
): Promise<RunnerReportExport> {
  if (!dependencies.writeText) throw new Error("runner API was created without a text writer")
  const runs = await Promise.all(
    input.output_dirs.map(async (outputDir) => ({
      manifest: await dependencies.readJson<RunManifest>(join(outputDir, "manifest.json")),
      summary: await dependencies.readJson<RunSummary>(join(outputDir, "summary.json")),
      resources: await readOptionalJsonl<ResourceSample>(outputDir, "resources.jsonl", dependencies),
      snapshots: await readOptionalJsonl<SnapshotEvent>(outputDir, "snapshots.jsonl", dependencies),
      artifacts: await listRunArtifacts(outputDir, dependencies.exists),
    })),
  )
  await dependencies.writeText(
    input.output_path,
    buildMultiRunMarkdownReport({
      title: input.title,
      report_id: input.report_id,
      issue_url: input.issue_url,
      generated_at: input.generated_at,
      runs,
    }),
  )
  return { path: input.output_path, content_type: "text/markdown" }
}

async function readOptionalJsonl<A>(
  outputDir: string,
  file: string,
  dependencies: Pick<RunnerApiDependencies, "readJsonl" | "exists">,
) {
  const path = join(outputDir, file)
  if (!dependencies.readJsonl) return []
  if (!(await dependencies.exists(path))) return []
  return dependencies.readJsonl<A>(path)
}

export function createSelfProfileConfig(input: {
  command: string
  args: string[]
  cwd: string
  output_root: string
  duration_ms: number
}): HarnessConfig {
  return {
    ...defaultConfig(),
    workload: "electron-pressure",
    mode: "combined",
    output_root: input.output_root,
    repo_dir: input.cwd,
    desktop_command: input.command,
    desktop_args: input.args,
    duration_ms: input.duration_ms,
    version_label: "self-profile",
  }
}

export function runnerConfigToHarnessConfig(input: RunnerConfig): HarnessConfig {
  if (!isWorkloadName(input.workload)) throw new Error(`invalid workload ${input.workload}`)
  const targetEnvPolicy = input.target.env_policy?.mode
  if (targetEnvPolicy && !isTargetEnvPolicy(targetEnvPolicy)) throw new Error(`invalid target env policy ${targetEnvPolicy}`)
  const defaults = defaultConfig()
  const uiTraceLevels = (input.ui_trace?.trace_levels ?? []).filter(isUiTraceLevel)
  const uiTraceScenarios = (input.ui_trace?.scenarios ?? []).filter(isUiTraceScenario)
  return {
    ...defaults,
    workload: input.workload,
    mode: input.mode,
    cache_mode: input.cache_mode,
    output_root: input.output_root,
    repo_dir: input.target.cwd,
    opencode_command: process.execPath,
    opencode_args: [],
    duration_ms: input.duration_ms,
    desktop_command: input.target.command,
    desktop_args: input.target.args,
    target_env_policy: targetEnvPolicy ?? defaults.target_env_policy,
    target_env: input.target.env_policy?.explicit ?? defaults.target_env,
    target_env_allowlist: input.target.env_policy?.allowlist ?? defaults.target_env_allowlist,
    dry_run: input.dry_run ?? defaults.dry_run,
    snapshot_rss_mb: input.snapshot_rss_mb ?? defaults.snapshot_rss_mb,
    snapshot_growth_mb: input.snapshot_growth_mb ?? defaults.snapshot_growth_mb,
    file_count: input.file_count ?? defaults.file_count,
    file_size_kb: input.file_size_kb ?? defaults.file_size_kb,
    sample_ms: input.sample_ms ?? defaults.sample_ms,
    serve_start_timeout_ms: input.serve_start_timeout_ms ?? defaults.serve_start_timeout_ms,
    cdp_metrics: input.cdp_metrics ?? Boolean(input.cdp_endpoint),
    ...(input.cdp_endpoint ? { cdp_endpoint: input.cdp_endpoint } : {}),
    cdp_timeout_ms: input.cdp_timeout_ms ?? defaults.cdp_timeout_ms,
    electron_sidecar_commands: input.electron_sidecar_commands ?? defaults.electron_sidecar_commands,
    ui_trace_control:
      input.ui_trace?.control && isUiTraceControl(input.ui_trace.control)
        ? input.ui_trace.control
        : defaults.ui_trace_control,
    ui_trace_levels: uiTraceLevels.length > 0 ? uiTraceLevels : defaults.ui_trace_levels,
    ui_trace_scenarios: uiTraceScenarios.length > 0 ? uiTraceScenarios : defaults.ui_trace_scenarios,
    ui_trace_scenario_budget_ms: input.ui_trace?.scenario_budget_ms ?? defaults.ui_trace_scenario_budget_ms,
    runtime_trace_packs: input.runtime_trace?.pack_ids ?? defaults.runtime_trace_packs,
    runtime_trace_symptoms: input.runtime_trace?.symptoms ?? defaults.runtime_trace_symptoms,
    ...(input.assessments === undefined ? {} : { assessments: input.assessments }),
    ...(input.resource_profile ? { resource_profile: input.resource_profile } : {}),
    ...(input.agent_improvement_scope ? { agent_improvement_scope: input.agent_improvement_scope } : {}),
    ...(input.agent_workflow_id ? { agent_workflow_id: input.agent_workflow_id } : {}),
    ...(input.target.kind === "self-profile" ? { version_label: "self-profile" } : {}),
  }
}
