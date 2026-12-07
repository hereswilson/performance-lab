import { isAbsolute, relative, resolve } from "node:path"
import { createRunAssessmentPlan, validateRunAssessmentPlan } from "./assessment.ts"
import {
  isRunnerResourceProfileId,
  normalizeRunnerResourceProfile,
  runnerResourceProfileIds,
  type RunnerResourceProfileInput,
} from "./resource-profile.ts"
import { type RunnerConfig, type RunnerTargetEnvPolicy } from "./run.ts"

export type TargetAppConfig = {
  schema_version: 1
  agent_workflow_id?: string
  execution_environment?: TargetAppExecutionEnvironment
  coverage_ledger?: TargetAppCoverageLedger
  target: {
    id: string
    kind: "desktop" | "self-profile"
    command: string
    args: string[]
    cwd: string
    env_policy?: RunnerTargetEnvPolicy
  }
  measurement: {
    workload: string
    mode: "memory" | "speed" | "combined"
    assessments?: unknown
    duration_ms: number
    cache_mode: "off" | "sanity" | "incremental" | "full" | "regression" | "bisect"
    output_root: string
    snapshot_rss_mb?: number
    snapshot_growth_mb?: number
    sample_ms?: number
    serve_start_timeout_ms?: number
    cdp_metrics?: boolean
    cdp_endpoint?: string
    cdp_timeout_ms?: number
    electron_sidecar_commands?: string[]
    ui_trace?: {
      control?: string
      trace_levels?: string[]
      scenarios?: string[]
      scenario_budget_ms?: number
    }
    runtime_trace?: {
      pack_ids?: string[]
      symptoms?: string[]
    }
    resource_profile?: RunnerResourceProfileInput
    file_count?: number
    file_size_kb?: number
  }
  improvement_scope: {
    source_root: string
    allowed_paths: string[]
    required_tests: string[]
    verification: {
      command: string
    }
  }
}

export type TargetAppExecutionEnvironment = {
  id: string
  kind: "host" | "container" | "wsl" | "remote" | "registered"
  platform: "windows" | "linux" | "macos" | "other"
  arch?: string
}

export type TargetAppCoverageLedger = {
  schema_version: 1
  status?: string
  selected_workloads?: unknown[]
  skipped_surfaces?: unknown[]
  blind_spots?: unknown[]
  completed_workloads?: unknown[]
  [key: string]: unknown
}

const TOP_LEVEL_FIELDS = new Set([
  "schema_version",
  "agent_workflow_id",
  "execution_environment",
  "coverage_ledger",
  "target",
  "measurement",
  "improvement_scope",
])
const EXECUTION_ENVIRONMENT_FIELDS = new Set(["id", "kind", "platform", "arch"])
const TARGET_FIELDS = new Set(["id", "kind", "command", "args", "cwd", "env_policy"])
const ENV_POLICY_FIELDS = new Set(["mode", "explicit", "allowlist"])
const TARGET_APP_WORKLOADS = [
  "desktop-webkit",
  "electron-pressure",
  "ui-trace",
  "cli-trace",
  "startup-trace",
  "server-trace",
  "tui-trace",
  "ipc-trace",
  "io-artifact-trace",
  "agent-loop-trace",
]
const TARGET_APP_MEASUREMENT_MODES = ["memory", "speed", "combined"]
const TARGET_APP_CACHE_MODES = ["off", "sanity", "incremental", "full", "regression", "bisect"]
const UI_TRACE_CONTROLS = [
  "auto",
  "browser-cdp",
  "electron-cdp",
  "desktop-automation-harness",
  "device-or-emulator-harness",
  "terminal-frame-capture",
  "host-app-harness",
]
const UI_TRACE_LEVELS = ["smoke", "interaction", "hot-path"]
const UI_TRACE_SCENARIOS = ["discover", "idle", "scroll", "click", "input"]
const MEASUREMENT_FIELDS = new Set([
  "workload",
  "mode",
  "assessments",
  "duration_ms",
  "cache_mode",
  "output_root",
  "snapshot_rss_mb",
  "snapshot_growth_mb",
  "sample_ms",
  "serve_start_timeout_ms",
  "cdp_metrics",
  "cdp_endpoint",
  "cdp_timeout_ms",
  "electron_sidecar_commands",
  "ui_trace",
  "runtime_trace",
  "resource_profile",
  "file_count",
  "file_size_kb",
])
const UI_TRACE_FIELDS = new Set(["control", "trace_levels", "scenarios", "scenario_budget_ms"])
const RUNTIME_TRACE_FIELDS = new Set(["pack_ids", "symptoms"])
const RESOURCE_PROFILE_FIELDS = new Set(["id", "constraints"])
const RESOURCE_PROFILE_CONSTRAINT_FIELDS = new Set([
  "cpu_count",
  "memory_mb",
  "cpu_throttle",
  "synthetic_file_count",
  "synthetic_file_size_kb",
  "cold_cache",
])
const RUNTIME_TRACE_PACK_IDS = [
  "process-tree",
  "session-growth",
  "sse-event-backpressure",
  "large-repo-io-snapshot",
  "renderer-ui-streaming",
  "tui-input-render",
  "startup-import",
  "sqlite-storage",
  "ui-renderer-trace",
  "memory-forensics",
  "cpu-profile",
  "server-cli-runtime",
  "build-tooling-trace",
  "platform-profiler",
]
const IMPROVEMENT_SCOPE_FIELDS = new Set(["source_root", "allowed_paths", "required_tests", "verification"])
const VERIFICATION_FIELDS = new Set(["command"])

export function parseTargetAppConfig(value: unknown): TargetAppConfig {
  const violations = validateTargetAppConfig(value)
  if (violations.length > 0) throw new Error(`invalid target app config: ${violations.join("; ")}`)
  return value as TargetAppConfig
}

export function validateTargetAppConfig(value: unknown): string[] {
  if (!isRecord(value)) return ["request must be an object"]
  const target = value.target
  const measurement = value.measurement
  const scope = value.improvement_scope
  const sourceRoot = isRecord(scope) && typeof scope.source_root === "string" ? resolve(scope.source_root) : undefined
  const outputRoot = isRecord(measurement) && typeof measurement.output_root === "string" ? resolve(measurement.output_root) : undefined

  return [
    ...unsupportedFields(value, TOP_LEVEL_FIELDS),
    ...(value.schema_version === 1 ? [] : ["schema_version must be 1"]),
    ...optionalMetadataId(value.agent_workflow_id, "agent_workflow_id"),
    ...validateExecutionEnvironment(value.execution_environment),
    ...validateCoverageLedger(value.coverage_ledger),
    ...validateTarget(target),
    ...validateMeasurement(measurement),
    ...validateImprovementScope(scope),
    ...(sourceRoot && outputRoot && pathContains(sourceRoot, outputRoot)
      ? ["measurement.output_root must not overlap improvement_scope.source_root"]
      : []),
  ]
}

export function targetAppConfigToRunnerConfig(input: TargetAppConfig, options: { dry_run?: boolean } = {}): RunnerConfig {
  return {
    target: {
      kind: input.target.kind,
      command: input.target.command,
      args: input.target.args,
      cwd: input.target.cwd,
      ...(input.target.env_policy ? { env_policy: input.target.env_policy } : {}),
    },
    workload: input.measurement.workload,
    mode: input.measurement.mode,
    ...(input.measurement.assessments === undefined
      ? {}
      : { assessments: createRunAssessmentPlan(input.measurement.assessments) }),
    duration_ms: input.measurement.duration_ms,
    cache_mode: input.measurement.cache_mode,
    output_root: input.measurement.output_root,
    dry_run: options.dry_run ?? false,
    ...(input.agent_workflow_id === undefined ? {} : { agent_workflow_id: input.agent_workflow_id }),
    ...(input.measurement.sample_ms === undefined ? {} : { sample_ms: input.measurement.sample_ms }),
    ...(input.measurement.serve_start_timeout_ms === undefined
      ? {}
      : { serve_start_timeout_ms: input.measurement.serve_start_timeout_ms }),
    ...(input.measurement.snapshot_rss_mb === undefined ? {} : { snapshot_rss_mb: input.measurement.snapshot_rss_mb }),
    ...(input.measurement.snapshot_growth_mb === undefined ? {} : { snapshot_growth_mb: input.measurement.snapshot_growth_mb }),
    ...(input.measurement.cdp_metrics === undefined ? {} : { cdp_metrics: input.measurement.cdp_metrics }),
    ...(input.measurement.cdp_endpoint === undefined ? {} : { cdp_endpoint: input.measurement.cdp_endpoint }),
    ...(input.measurement.cdp_timeout_ms === undefined ? {} : { cdp_timeout_ms: input.measurement.cdp_timeout_ms }),
    ...(input.measurement.electron_sidecar_commands === undefined
      ? {}
      : { electron_sidecar_commands: input.measurement.electron_sidecar_commands }),
    ...(input.measurement.ui_trace === undefined ? {} : { ui_trace: input.measurement.ui_trace }),
    ...(input.measurement.runtime_trace === undefined ? {} : { runtime_trace: input.measurement.runtime_trace }),
    ...(input.measurement.resource_profile === undefined
      ? {}
      : { resource_profile: normalizeRunnerResourceProfile(input.measurement.resource_profile) }),
    ...(input.measurement.file_count === undefined ? {} : { file_count: input.measurement.file_count }),
    ...(input.measurement.file_size_kb === undefined ? {} : { file_size_kb: input.measurement.file_size_kb }),
    agent_improvement_scope: input.improvement_scope,
  }
}

function validateCoverageLedger(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["coverage_ledger must be an object"]
  return [
    ...(value.schema_version === 1 ? [] : ["coverage_ledger.schema_version must be 1"]),
    ...optionalArray(value.selected_workloads, "coverage_ledger.selected_workloads"),
    ...optionalArray(value.skipped_surfaces, "coverage_ledger.skipped_surfaces"),
    ...optionalArray(value.blind_spots, "coverage_ledger.blind_spots"),
    ...optionalArray(value.completed_workloads, "coverage_ledger.completed_workloads"),
  ]
}

function validateExecutionEnvironment(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["execution_environment must be an object"]
  return [
    ...unsupportedFields(value, EXECUTION_ENVIRONMENT_FIELDS, "execution_environment"),
    ...requiredString(value.id, "execution_environment.id"),
    ...optionalMetadataId(value.id, "execution_environment.id"),
    ...oneOf(value.kind, "execution_environment.kind", ["host", "container", "wsl", "remote", "registered"]),
    ...oneOf(value.platform, "execution_environment.platform", ["windows", "linux", "macos", "other"]),
    ...optionalString(value.arch, "execution_environment.arch"),
  ]
}

export function resolveTargetAppAllowedPaths(input: TargetAppConfig): string[] {
  const sourceRoot = resolve(input.improvement_scope.source_root)
  return input.improvement_scope.allowed_paths.map((path) => resolve(sourceRoot, path))
}

function validateTarget(value: unknown): string[] {
  if (!isRecord(value)) return ["target must be an object"]
  return [
    ...unsupportedFields(value, TARGET_FIELDS, "target"),
    ...requiredString(value.id, "target.id"),
    ...oneOf(value.kind, "target.kind", ["desktop", "self-profile"]),
    ...requiredString(value.command, "target.command"),
    ...(typeof value.command === "string" && !argvSafe(value.command) ? ["target.command must be argv-safe"] : []),
    ...stringArray(value.args, "target.args"),
    ...(Array.isArray(value.args) && value.args.some((arg) => typeof arg === "string" && !argvSafe(arg))
      ? ["target.args must be argv-safe"]
      : []),
    ...requiredString(value.cwd, "target.cwd"),
    ...(typeof value.cwd === "string" && !isAbsolute(value.cwd) ? ["target.cwd must be an absolute local path"] : []),
    ...validateEnvPolicy(value.env_policy),
  ]
}

function validateMeasurement(value: unknown): string[] {
  if (!isRecord(value)) return ["measurement must be an object"]
  return [
    ...unsupportedFields(value, MEASUREMENT_FIELDS, "measurement"),
    ...validateWorkload(value.workload),
    ...validateMode(value.mode),
    ...validateRunAssessmentPlan(value.assessments).map((violation) => `measurement.${violation}`),
    ...validateDuration(value.duration_ms, "measurement.duration_ms"),
    ...validateCacheMode(value.cache_mode),
    ...requiredString(value.output_root, "measurement.output_root"),
    ...(typeof value.output_root === "string" && !isAbsolute(value.output_root)
      ? ["measurement.output_root must be an absolute local path"]
      : []),
    ...optionalNumber(value.sample_ms, "measurement.sample_ms"),
    ...optionalNumber(value.serve_start_timeout_ms, "measurement.serve_start_timeout_ms"),
    ...optionalNumber(value.snapshot_rss_mb, "measurement.snapshot_rss_mb"),
    ...optionalNumber(value.snapshot_growth_mb, "measurement.snapshot_growth_mb"),
    ...optionalBoolean(value.cdp_metrics, "measurement.cdp_metrics"),
    ...optionalString(value.cdp_endpoint, "measurement.cdp_endpoint"),
    ...(typeof value.cdp_endpoint === "string" && !localLoopbackUrl(value.cdp_endpoint)
      ? ["measurement.cdp_endpoint must be local loopback"]
      : []),
    ...optionalNumber(value.cdp_timeout_ms, "measurement.cdp_timeout_ms"),
    ...optionalStringArray(value.electron_sidecar_commands, "measurement.electron_sidecar_commands"),
    ...validateUiTraceOptions(value.ui_trace, value.workload),
    ...validateRuntimeTraceOptions(value.runtime_trace),
    ...validateResourceProfileOptions(value.resource_profile),
    ...optionalNumber(value.file_count, "measurement.file_count"),
    ...optionalNumber(value.file_size_kb, "measurement.file_size_kb"),
  ]
}

function validateResourceProfileOptions(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["measurement.resource_profile must be an object"]
  return [
    ...unsupportedFields(value, RESOURCE_PROFILE_FIELDS, "measurement.resource_profile"),
    ...(typeof value.id === "string" && isRunnerResourceProfileId(value.id)
      ? []
      : [`measurement.resource_profile.id must be one of ${runnerResourceProfileIds.join(", ")}`]),
    ...validateResourceProfileConstraints(value.constraints),
  ]
}

function validateResourceProfileConstraints(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["measurement.resource_profile.constraints must be an object"]
  return [
    ...unsupportedFields(value, RESOURCE_PROFILE_CONSTRAINT_FIELDS, "measurement.resource_profile.constraints"),
    ...optionalNumber(value.cpu_count, "measurement.resource_profile.constraints.cpu_count"),
    ...optionalNumber(value.memory_mb, "measurement.resource_profile.constraints.memory_mb"),
    ...optionalNumber(value.cpu_throttle, "measurement.resource_profile.constraints.cpu_throttle"),
    ...optionalNumber(value.synthetic_file_count, "measurement.resource_profile.constraints.synthetic_file_count"),
    ...optionalNumber(value.synthetic_file_size_kb, "measurement.resource_profile.constraints.synthetic_file_size_kb"),
    ...optionalBoolean(value.cold_cache, "measurement.resource_profile.constraints.cold_cache"),
  ]
}

function validateRuntimeTraceOptions(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["measurement.runtime_trace must be an object"]
  return [
    ...unsupportedFields(value, RUNTIME_TRACE_FIELDS, "measurement.runtime_trace"),
    ...optionalKnownStringArray(value.pack_ids, "measurement.runtime_trace.pack_ids", RUNTIME_TRACE_PACK_IDS),
    ...optionalStringArray(value.symptoms, "measurement.runtime_trace.symptoms"),
  ]
}

function validateUiTraceOptions(value: unknown, workload: unknown): string[] {
  if (value === undefined) return []
  if (workload !== "ui-trace") return ["measurement.ui_trace requires measurement.workload ui-trace"]
  if (!isRecord(value)) return ["measurement.ui_trace must be an object"]
  return [
    ...unsupportedFields(value, UI_TRACE_FIELDS, "measurement.ui_trace"),
    ...optionalOneOf(value.control, "measurement.ui_trace.control", UI_TRACE_CONTROLS),
    ...optionalKnownStringArray(value.trace_levels, "measurement.ui_trace.trace_levels", UI_TRACE_LEVELS),
    ...optionalKnownStringArray(value.scenarios, "measurement.ui_trace.scenarios", UI_TRACE_SCENARIOS),
    ...optionalNumber(value.scenario_budget_ms, "measurement.ui_trace.scenario_budget_ms"),
  ]
}

function validateImprovementScope(value: unknown): string[] {
  if (!isRecord(value)) return ["improvement_scope must be an object"]
  const sourceRoot = typeof value.source_root === "string" ? resolve(value.source_root) : undefined
  return [
    ...unsupportedFields(value, IMPROVEMENT_SCOPE_FIELDS, "improvement_scope"),
    ...requiredString(value.source_root, "improvement_scope.source_root"),
    ...(typeof value.source_root === "string" && !isAbsolute(value.source_root)
      ? ["improvement_scope.source_root must be an absolute local path"]
      : []),
    ...stringArray(value.allowed_paths, "improvement_scope.allowed_paths"),
    ...nonEmptyArray(value.allowed_paths, "improvement_scope.allowed_paths"),
    ...(sourceRoot ? validateAllowedPaths(value.allowed_paths, sourceRoot) : []),
    ...stringArray(value.required_tests, "improvement_scope.required_tests"),
    ...nonEmptyArray(value.required_tests, "improvement_scope.required_tests"),
    ...(Array.isArray(value.required_tests) && value.required_tests.some((command) => typeof command === "string" && !commandSafe(command))
      ? ["improvement_scope.required_tests must be command-safe"]
      : []),
    ...validateVerification(value.verification),
  ]
}

function validateEnvPolicy(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["target.env_policy must be an object"]
  return [
    ...unsupportedFields(value, ENV_POLICY_FIELDS, "target.env_policy"),
    ...oneOf(value.mode, "target.env_policy.mode", ["explicit", "allowlist", "inherit"]),
    ...(value.mode === "inherit" ? ["target.env_policy.mode inherit is not allowed"] : []),
    ...stringRecord(value.explicit, "target.env_policy.explicit"),
    ...stringArray(value.allowlist, "target.env_policy.allowlist"),
  ]
}

function validateVerification(value: unknown): string[] {
  if (!isRecord(value)) return ["improvement_scope.verification must be an object"]
  return [
    ...unsupportedFields(value, VERIFICATION_FIELDS, "improvement_scope.verification"),
    ...requiredString(value.command, "improvement_scope.verification.command"),
    ...(typeof value.command === "string" && !commandSafe(value.command)
      ? ["improvement_scope.verification.command must be command-safe"]
      : []),
    ...(typeof value.command === "string" && commandPrefix(value.command).length === 0
      ? ["improvement_scope.verification.command must include at least one argv token"]
      : []),
  ]
}

function validateAllowedPaths(value: unknown, sourceRoot: string): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => {
    if (typeof entry !== "string" || entry.length === 0) return []
    const resolved = resolve(sourceRoot, entry)
    return pathContains(sourceRoot, resolved)
      ? []
      : [`improvement_scope.allowed_paths[${index}] must stay inside improvement_scope.source_root`]
  })
}

function validateWorkload(value: unknown) {
  return typeof value === "string" && TARGET_APP_WORKLOADS.includes(value)
    ? []
    : [`measurement.workload must be one of ${TARGET_APP_WORKLOADS.join(", ")}`]
}

function validateMode(value: unknown) {
  return typeof value === "string" && TARGET_APP_MEASUREMENT_MODES.includes(value)
    ? []
    : ["measurement.mode must be one of memory, speed, combined"]
}

function validateCacheMode(value: unknown) {
  return typeof value === "string" && TARGET_APP_CACHE_MODES.includes(value) ? [] : ["measurement.cache_mode must be a known cache mode"]
}

function validateDuration(value: unknown, path: string) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? [] : [`${path} must be a non-negative number`]
}

export function targetAppVerificationCommandPrefix(input: TargetAppConfig): string[] {
  return commandPrefix(input.improvement_scope.verification.command)
}

function commandPrefix(command: string) {
  return command.trim().split(/\s+/).filter(Boolean)
}

function unsupportedFields(value: Record<string, unknown>, fields: Set<string>, path?: string) {
  return Object.keys(value)
    .filter((key) => !fields.has(key))
    .map((key) => `unsupported field ${path ? `${path}.` : ""}${key}`)
}

function requiredString(value: unknown, path: string) {
  return typeof value === "string" && value.length > 0 ? [] : [`${path} is required`]
}

function optionalString(value: unknown, path: string) {
  return value === undefined || typeof value === "string" ? [] : [`${path} must be a string`]
}

function optionalMetadataId(value: unknown, path: string) {
  if (value === undefined) return []
  if (typeof value !== "string" || value.length === 0) return [`${path} must be a non-empty string`]
  return /^[a-zA-Z0-9_.:-]+$/.test(value) ? [] : [`${path} must be a metadata-safe id`]
}

function optionalBoolean(value: unknown, path: string) {
  return value === undefined || typeof value === "boolean" ? [] : [`${path} must be a boolean`]
}

function optionalNumber(value: unknown, path: string) {
  return value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0)
    ? []
    : [`${path} must be a non-negative number`]
}

function stringArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((entry) => typeof entry === "string" && entry.length > 0) ? [] : [`${path} must contain strings`]
}

function optionalStringArray(value: unknown, path: string) {
  return value === undefined ? [] : stringArray(value, path)
}

function optionalArray(value: unknown, path: string) {
  return value === undefined || Array.isArray(value) ? [] : [`${path} must be an array`]
}

function nonEmptyArray(value: unknown, path: string) {
  return Array.isArray(value) && value.length > 0 ? [] : [`${path} must not be empty`]
}

function stringRecord(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return Object.values(value).every((entry) => typeof entry === "string") ? [] : [`${path} must contain string values`]
}

function oneOf(value: unknown, path: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${path} must be one of ${options.join(", ")}`]
}

function optionalOneOf(value: unknown, path: string, options: string[]) {
  return value === undefined ? [] : oneOf(value, path, options)
}

function optionalKnownStringArray(value: unknown, path: string, options: string[]) {
  if (value === undefined) return []
  const violations = stringArray(value, path)
  if (violations.length > 0 || !Array.isArray(value)) return violations
  const unknown = value.filter((entry) => typeof entry === "string" && !options.includes(entry))
  return unknown.length === 0 ? [] : [`${path} must contain only ${options.join(", ")}`]
}

function pathContains(rootPath: string, targetPath: string) {
  const rel = relative(resolve(rootPath), resolve(targetPath))
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

function argvSafe(value: string) {
  return value.length > 0 && !/\s|[;&|<>`$]/.test(value)
}

function commandSafe(value: string) {
  return value.length > 0 && !/[;&|<>`$]/.test(value)
}

function localLoopbackUrl(value: string) {
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase()
    return host === "localhost" || host === "::1" || host === "127.0.0.1" || host.startsWith("127.")
  } catch {
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
