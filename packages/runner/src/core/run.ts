import { type CacheMode, type HarnessConfig } from "./config.ts"
import { type DiagnosticFinding } from "./findings.ts"
import { type JsonValue } from "./json.ts"
import { type MemorySummary } from "./report.ts"
import { type DurationSummary } from "./stats.ts"
import {
  type BaselineComparison,
  type BaselineMetricComparison,
  type CdpMetricSample,
  type RunSubject,
} from "../contracts/run.ts"

export type { BaselineComparison, BaselineMetricComparison, CdpMetricSample, RunSubject } from "../contracts/run.ts"

export type RunManifest = {
  id: string
  started_at: string
  cwd: string
  repo_dir: string
  output_dir: string
  config: HarnessConfig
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

export type StepEvent = {
  time: string
  step: string
  data?: JsonValue
}

export type RunEvent = {
  time: string
  event: string
  step?: string
  data?: JsonValue
}

export type MemoryTarget = {
  pid: number
  label: string
  snapshot_url?: string
}

export type ProcessRoleSummary = {
  role: string
  count: number
  rss_bytes?: number
}

export type ProcessRoleAttribution = {
  pid: number
  ppid?: number
  role: string
  evidence: string
  confidence: number
  rss_bytes?: number
}

export type MemorySample = {
  time: string
  pid: number
  label: string
  source: string
  phase?: string
  memory_baseline?: boolean
  rss_bytes?: number
  root_rss_bytes?: number
  child_rss_bytes?: number
  process_count?: number
  child_process_count?: number
  heap_used_bytes?: number
  heap_total_bytes?: number
  external_bytes?: number
  array_buffers_bytes?: number
  electron_process_roles?: ProcessRoleSummary[]
  electron_processes?: ProcessRoleAttribution[]
}

export type MeasurementEvent = {
  time: string
  label: string
  duration_ms: number
}

export type SnapshotEvent = {
  time: string
  pid: number
  label: string
  reason: string
  rss_bytes?: number
  files: string[]
  error?: string
}

export type NativeDiagnosticArtifactStatus = "available" | "partial" | "unavailable" | "failed"

export type NativeDiagnosticArtifact = {
  tool: string
  kind: string
  reason?: string
  path?: string
  acquired?: boolean
  available?: boolean
  status?: NativeDiagnosticArtifactStatus
  platform?: string
  collectors?: string[]
  resource_counters?: string[]
  share_policy?: "review-before-sharing" | "do-not-share-by-default"
  file_share_policy?: "review-before-sharing" | "do-not-share-by-default"
  cleanup_scope?: "run-scoped"
  error?: string
}

export type ResourceSample = {
  time: string
  pid: number
  label: string
  source: string
  phase?: string
  resource_baseline?: boolean
  process_count?: number
  child_process_count?: number
  fd_count?: number
  root_fd_count?: number
  child_fd_count?: number
  socket_count?: number
  root_socket_count?: number
  child_socket_count?: number
  tcp_established?: number
  root_tcp_established?: number
  child_tcp_established?: number
  tcp_close_wait?: number
  root_tcp_close_wait?: number
  child_tcp_close_wait?: number
  thread_count?: number
  root_thread_count?: number
  child_thread_count?: number
  vm_size_bytes?: number
  root_vm_size_bytes?: number
  child_vm_size_bytes?: number
  vm_rss_bytes?: number
  root_vm_rss_bytes?: number
  child_vm_rss_bytes?: number
  smaps_rss_bytes?: number
  root_smaps_rss_bytes?: number
  child_smaps_rss_bytes?: number
  smaps_pss_bytes?: number
  root_smaps_pss_bytes?: number
  child_smaps_pss_bytes?: number
  smaps_private_dirty_bytes?: number
  root_smaps_private_dirty_bytes?: number
  child_smaps_private_dirty_bytes?: number
  smaps_anonymous_bytes?: number
  root_smaps_anonymous_bytes?: number
  child_smaps_anonymous_bytes?: number
  error?: string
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
    mode: CacheMode
    key: string
    status: "hit" | "miss" | "refresh" | "unavailable"
    source_run_id?: string
    source_output_dir?: string
  }
  baseline_comparison?: BaselineComparison
}

export function validateRunSummary(value: unknown): string[] {
  if (!isRecord(value)) return ["run summary must be an object"]
  return [
    ...requiredString(value, "run_id"),
    ...requiredString(value, "workload"),
    ...requiredString(value, "started_at"),
    ...requiredString(value, "finished_at"),
    ...requiredString(value, "output_dir"),
    ...requiredString(value, "repo_dir"),
    ...finiteNumber(value.samples, "samples"),
    ...finiteNumber(value.steps, "steps"),
    ...finiteNumber(value.measurements, "measurements"),
    ...finiteNumber(value.resource_samples, "resource_samples"),
    ...finiteNumber(value.native_artifacts, "native_artifacts"),
    ...finiteNumber(value.snapshot_triggers, "snapshot_triggers"),
    ...optionalNumber(value.cdp_metrics, "cdp_metrics"),
    ...optionalNumber(value.evidence_records, "evidence_records"),
    ...optionalNumber(value.agent_tasks, "agent_tasks"),
    ...validateAgentAttemptCounts(value.agent_attempts),
    ...optionalNumber(value.agent_patch_rejections, "agent_patch_rejections"),
    ...optionalNumber(value.agent_rollbacks, "agent_rollbacks"),
    ...optionalNumber(value.model_evaluations, "model_evaluations"),
    ...optionalNumber(value.peak_rss_bytes, "peak_rss_bytes"),
    ...validateFindings(value.findings),
    ...stringArray(value.heap_snapshots, "heap_snapshots"),
    ...validateBaselineComparison(value.baseline_comparison),
  ]
}

export function parseRunSummary(value: unknown): RunSummary {
  const violations = validateRunSummary(value)
  if (violations.length > 0) throw new Error(`invalid run summary: ${violations.join("; ")}`)
  return value as RunSummary
}

function validateAgentAttemptCounts(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["agent_attempts must be an object"]
  return [
    ...finiteNumber(value.total, "agent_attempts.total"),
    ...finiteNumber(value.accepted, "agent_attempts.accepted"),
    ...finiteNumber(value.rejected, "agent_attempts.rejected"),
    ...finiteNumber(value.inconclusive, "agent_attempts.inconclusive"),
  ]
}

function validateFindings(value: unknown): string[] {
  if (!Array.isArray(value)) return ["findings must be an array"]
  return value.flatMap((finding, index) => {
    const path = `findings[${index}]`
    if (!isRecord(finding)) return [`${path} must be an object`]
    return [
      ...requiredString(finding, `${path}.id`),
      ...oneOf(finding.severity, `${path}.severity`, ["info", "warning", "critical"]),
      ...requiredString(finding, `${path}.title`),
      ...requiredString(finding, `${path}.detail`),
      ...optionalString(finding.next_action, `${path}.next_action`),
      ...validateFindingEvidence(finding.evidence, `${path}.evidence`),
    ]
  })
}

function validateFindingEvidence(value: unknown, path: string): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return Object.values(value).every(
    (item) => typeof item === "string" || typeof item === "number" || typeof item === "boolean",
  )
    ? []
    : [`${path} must contain string, number, or boolean values`]
}

function validateBaselineComparison(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["baseline_comparison must be an object"]
  return [
    ...requiredString(value, "baseline_comparison.source_run_id"),
    ...requiredString(value, "baseline_comparison.source_output_dir"),
    ...requiredString(value, "baseline_comparison.current_run_id"),
    ...oneOf(value.highest_status, "baseline_comparison.highest_status", ["regressed", "improved", "unchanged", "incomplete"]),
    ...validateBaselineMetrics(value.metrics),
  ]
}

function validateBaselineMetrics(value: unknown): string[] {
  if (!Array.isArray(value)) return ["baseline_comparison.metrics must be an array"]
  return value.flatMap((metric, index) => {
    const path = `baseline_comparison.metrics[${index}]`
    if (!isRecord(metric)) return [`${path} must be an object`]
    return [
      ...requiredString(metric, `${path}.label`),
      ...requiredString(metric, `${path}.metric`),
      ...optionalNumber(metric.baseline, `${path}.baseline`),
      ...optionalNumber(metric.current, `${path}.current`),
      ...optionalNumber(metric.delta, `${path}.delta`),
      ...optionalNumber(metric.ratio, `${path}.ratio`),
      ...oneOf(metric.direction, `${path}.direction`, ["lower-is-better", "higher-is-better"]),
      ...oneOf(metric.status, `${path}.status`, ["improved", "regressed", "unchanged", "missing-baseline", "missing-current"]),
    ]
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: Record<string, unknown>, key: string) {
  const candidate = recordValue(value, key)
  return typeof candidate === "string" && candidate.length > 0 ? [] : [`${key} is required`]
}

function optionalString(value: unknown, path: string) {
  if (value === undefined) return []
  return typeof value === "string" ? [] : [`${path} must be a string`]
}

function finiteNumber(value: unknown, path: string) {
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${path} must be a number`]
}

function optionalNumber(value: unknown, path: string) {
  if (value === undefined) return []
  return finiteNumber(value, path)
}

function stringArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((item) => typeof item === "string") ? [] : [`${path} must contain strings`]
}

function oneOf(value: unknown, key: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${key} must be one of ${options.join(", ")}`]
}

function recordValue(value: Record<string, unknown>, path: string) {
  if (path in value) return value[path]
  const key = path.split(".").at(-1)
  return key ? value[key] : undefined
}
