import { isAbsolute, relative, resolve } from "node:path"
import { createRunAssessmentPlan, validateRunAssessmentPlan } from "./assessment.ts"
import { type RunnerConfig, type RunnerTargetEnvPolicy } from "./run.ts"

export type TargetAppConfig = {
  schema_version: 1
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
    cdp_metrics?: boolean
    cdp_endpoint?: string
    cdp_timeout_ms?: number
    electron_sidecar_commands?: string[]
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

const TOP_LEVEL_FIELDS = new Set(["schema_version", "target", "measurement", "improvement_scope"])
const TARGET_FIELDS = new Set(["id", "kind", "command", "args", "cwd", "env_policy"])
const ENV_POLICY_FIELDS = new Set(["mode", "explicit", "allowlist"])
const TARGET_APP_WORKLOADS = ["desktop-webkit", "electron-pressure"]
const TARGET_APP_MEASUREMENT_MODES = ["memory", "speed", "combined"]
const TARGET_APP_CACHE_MODES = ["off", "sanity", "incremental", "full", "regression", "bisect"]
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
  "cdp_metrics",
  "cdp_endpoint",
  "cdp_timeout_ms",
  "electron_sidecar_commands",
  "file_count",
  "file_size_kb",
])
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
    ...(input.measurement.sample_ms === undefined ? {} : { sample_ms: input.measurement.sample_ms }),
    ...(input.measurement.snapshot_rss_mb === undefined ? {} : { snapshot_rss_mb: input.measurement.snapshot_rss_mb }),
    ...(input.measurement.snapshot_growth_mb === undefined ? {} : { snapshot_growth_mb: input.measurement.snapshot_growth_mb }),
    ...(input.measurement.cdp_metrics === undefined ? {} : { cdp_metrics: input.measurement.cdp_metrics }),
    ...(input.measurement.cdp_endpoint === undefined ? {} : { cdp_endpoint: input.measurement.cdp_endpoint }),
    ...(input.measurement.cdp_timeout_ms === undefined ? {} : { cdp_timeout_ms: input.measurement.cdp_timeout_ms }),
    ...(input.measurement.electron_sidecar_commands === undefined
      ? {}
      : { electron_sidecar_commands: input.measurement.electron_sidecar_commands }),
    ...(input.measurement.file_count === undefined ? {} : { file_count: input.measurement.file_count }),
    ...(input.measurement.file_size_kb === undefined ? {} : { file_size_kb: input.measurement.file_size_kb }),
    agent_improvement_scope: input.improvement_scope,
  }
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
    ...optionalNumber(value.snapshot_rss_mb, "measurement.snapshot_rss_mb"),
    ...optionalNumber(value.snapshot_growth_mb, "measurement.snapshot_growth_mb"),
    ...optionalBoolean(value.cdp_metrics, "measurement.cdp_metrics"),
    ...optionalString(value.cdp_endpoint, "measurement.cdp_endpoint"),
    ...(typeof value.cdp_endpoint === "string" && !localLoopbackUrl(value.cdp_endpoint)
      ? ["measurement.cdp_endpoint must be local loopback"]
      : []),
    ...optionalNumber(value.cdp_timeout_ms, "measurement.cdp_timeout_ms"),
    ...optionalStringArray(value.electron_sidecar_commands, "measurement.electron_sidecar_commands"),
    ...optionalNumber(value.file_count, "measurement.file_count"),
    ...optionalNumber(value.file_size_kb, "measurement.file_size_kb"),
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
