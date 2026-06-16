import { type RunnerArtifactRef } from "./artifacts.ts"
import { type RunnerResourceProfile } from "./resource-profile.ts"

export type RunnerRunEvent = {
  time: string
  event: string
  step?: string
  data?: unknown
}

export type DiagnosticFinding = {
  id: string
  severity: "info" | "warning" | "critical"
  title: string
  detail: string
  evidence?: Record<string, string | number | boolean>
  next_action?: string
}

export type MemorySummary = {
  count: number
  first_rss_bytes: number
  last_rss_bytes: number
  peak_rss_bytes: number
  p50_rss_bytes: number
  p95_rss_bytes: number
  p99_rss_bytes: number
  peak_root_rss_bytes?: number
  peak_child_rss_bytes?: number
  peak_process_count?: number
  delta_rss_bytes: number
  growth_bytes_per_minute: number
}

export type DurationSummary = {
  count: number
  min_ms?: number
  max_ms?: number
  avg_ms?: number
  p50_ms?: number
  p95_ms?: number
  p99_ms?: number
}

export type RunSubject = {
  label?: string
  package_version?: string
  git_branch?: string
  git_head?: string
  git_describe?: string
  opencode_version_output?: string
  opencode_runtime_version_output?: string
  opencode_runtime_revision_output?: string
  opencode_runtime_exec_path_output?: string
  node_version_output?: string
  node_exec_path_output?: string
  opencode_command: string
  opencode_args: string[]
}

export type RunManifest = {
  id: string
  started_at: string
  cwd: string
  repo_dir: string
  output_dir: string
  config: unknown
  subject: RunSubject
  system: {
    platform: string
    arch: string
    os_release: string
    os_version: string
    cpu_count: number
    total_memory_bytes: number
    bun_version: string
    bun_revision?: string
    exec_path: string
    node_compat_version?: string
    is_wsl: boolean
    wsl_distro?: string
    linux_proc_version?: string
  }
}

export type BaselineMetricComparison = {
  label: string
  metric: string
  baseline?: number
  current?: number
  delta?: number
  ratio?: number
  direction: "lower-is-better" | "higher-is-better"
  status: "improved" | "regressed" | "unchanged" | "missing-baseline" | "missing-current"
}

export type BaselineComparison = {
  source_run_id: string
  source_output_dir: string
  current_run_id: string
  metrics: BaselineMetricComparison[]
  highest_status: "regressed" | "improved" | "unchanged" | "incomplete"
}

export type RunSummary = {
  run_id: string
  workload: string
  started_at: string
  finished_at: string
  output_dir: string
  repo_dir: string
  samples: number
  steps: number
  measurements: number
  resource_samples: number
  native_artifacts: number
  snapshot_triggers: number
  cdp_metrics?: number
  evidence_records?: number
  agent_tasks?: number
  agent_attempts?: {
    total: number
    accepted: number
    rejected: number
    inconclusive: number
  }
  agent_patch_rejections?: number
  agent_rollbacks?: number
  model_evaluations?: number
  peak_rss_bytes?: number
  memory?: Record<string, MemorySummary>
  speed?: Record<string, DurationSummary>
  findings: DiagnosticFinding[]
  heap_snapshots: string[]
  baseline_cache?: {
    mode: "off" | "sanity" | "incremental" | "full" | "regression" | "bisect"
    key: string
    status: "hit" | "miss" | "refresh" | "unavailable"
    source_run_id?: string
    source_output_dir?: string
  }
  baseline_comparison?: BaselineComparison
}

export type CdpMetricSample = {
  time: string
  source: "cdp"
  phase?: string
  target_id?: string
  target_type?: string
  title?: string
  url?: string
  renderer_heap_used_bytes?: number
  renderer_heap_total_bytes?: number
  dom_documents?: number
  dom_nodes?: number
  dom_js_event_listeners?: number
  timestamp_ms?: number
  dom_content_loaded_ms?: number
  load_event_ms?: number
  error?: string
}

export type CdpMetricArtifact = CdpMetricSample

export type RunnerTargetEnvPolicy = {
  mode: "explicit" | "allowlist" | "inherit"
  explicit: Record<string, string>
  allowlist: string[]
}

export type RunnerUiTraceOptions = {
  control?: string
  trace_levels?: string[]
  scenarios?: string[]
  scenario_budget_ms?: number
}

export type RunnerRuntimeTraceOptions = {
  pack_ids?: string[]
  symptoms?: string[]
}

export type RunnerTarget =
  | {
      kind: "desktop"
      command: string
      args: string[]
      cwd: string
      env_policy?: RunnerTargetEnvPolicy
    }
  | {
      kind: "self-profile"
      command: string
      args: string[]
      cwd: string
      env_policy?: RunnerTargetEnvPolicy
    }

export type RunnerAgentImprovementScope = {
  source_root: string
  allowed_paths: string[]
  required_tests: string[]
  verification: {
    command: string
  }
}

export type RunnerConfig = {
  target: RunnerTarget
  workload: string
  mode: "memory" | "speed" | "combined"
  assessments?: unknown
  duration_ms: number
  cache_mode: "off" | "sanity" | "incremental" | "full" | "regression" | "bisect"
  output_root: string
  dry_run?: boolean
  snapshot_rss_mb?: number
  snapshot_growth_mb?: number
  file_count?: number
  file_size_kb?: number
  sample_ms?: number
  serve_start_timeout_ms?: number
  cdp_metrics?: boolean
  cdp_endpoint?: string
  cdp_timeout_ms?: number
  electron_sidecar_commands?: string[]
  ui_trace?: RunnerUiTraceOptions
  runtime_trace?: RunnerRuntimeTraceOptions
  resource_profile?: RunnerResourceProfile
  agent_improvement_scope?: RunnerAgentImprovementScope
  agent_workflow_id?: string
}

export function createRunnerConfig(input: RunnerConfig): RunnerConfig {
  return input
}

export function createBaselineComparison(input: BaselineComparison): BaselineComparison {
  return input
}

export type RunnerRunHandle = {
  run_id: string
  output_dir: string
  completed: Promise<RunSummary>
  subscribeEvents: (listener: (event: RunnerRunEvent) => void) => () => void
  cancel: () => Promise<void>
}

export type RunnerReportExport = {
  path: string
  content_type: "text/markdown" | "application/json"
}

export type RunnerMultiRunReportInput = {
  title: string
  output_dirs: string[]
  output_path: string
  report_id?: string
  issue_url?: string
  generated_at?: string
}

export type RunnerAPI<Config = RunnerConfig> = {
  startRun: (config: Config) => Promise<RunnerRunHandle>
  run: (config: Config) => Promise<RunSummary>
  readRunSummary: (output_dir: string) => Promise<RunSummary>
  readRunEvents: (output_dir: string) => Promise<RunnerRunEvent[]>
  listArtifacts: (output_dir: string) => Promise<RunnerArtifactRef[]>
  compareBaselines: (input: { baseline: RunSummary; current: RunSummary }) => BaselineComparison
  exportReport: (output_dir: string, format: "markdown" | "json") => Promise<RunnerReportExport>
  exportMultiRunReport: (input: RunnerMultiRunReportInput) => Promise<RunnerReportExport>
  createSelfProfileConfig: (input: {
    command: string
    args: string[]
    cwd: string
    output_root: string
    duration_ms: number
  }) => unknown
}
