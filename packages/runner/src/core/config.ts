import { join } from "node:path"

export const workloadNames = [
  "acp-mcp-lifecycle",
  "desktop-webkit",
  "diff-snapshot",
  "electron-pressure",
  "file-content-slices",
  "file-read-repeat",
  "file-route-slices",
  "file-status-repeat",
  "long-session",
  "metadata-route-slices",
  "mcp-lsp-multiplier",
  "opencode-run-rss",
  "pty-lifecycle",
  "serve-sse",
  "session-location-slices",
  "session-resume",
  "shell-output-control",
  "sse-close-wait",
  "sync-event-slices",
  "webkit-gtk-smoke",
] as const
export const measurementModes = ["memory", "speed", "combined"] as const
export const snapshotModes = ["never", "opencode-auto", "on-threshold"] as const
export const nativeDiagnosticsModes = ["off", "auto"] as const
export const nativeAcquireModes = ["never", "missing"] as const
export const cacheModes = ["off", "sanity", "incremental", "full", "regression", "bisect"] as const
export const ciRegressionModes = ["off", "warn", "fail"] as const
export const suiteNames = ["ring1-file-ladder"] as const
export const targetEnvPolicies = ["explicit", "allowlist", "inherit"] as const
export const defaultTargetEnvAllowlist = [
  "PATH",
  "Path",
  "PATHEXT",
  "SystemRoot",
  "SYSTEMROOT",
  "WINDIR",
  "TEMP",
  "TMP",
  "HOME",
  "USERPROFILE",
  "XDG_RUNTIME_DIR",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "DBUS_SESSION_BUS_ADDRESS",
  "LANG",
  "LC_ALL",
] as const

export type WorkloadName = (typeof workloadNames)[number]
export type MeasurementMode = (typeof measurementModes)[number]
export type SnapshotMode = (typeof snapshotModes)[number]
export type NativeDiagnosticsMode = (typeof nativeDiagnosticsModes)[number]
export type NativeAcquireMode = (typeof nativeAcquireModes)[number]
export type CacheMode = (typeof cacheModes)[number]
export type CiRegressionMode = (typeof ciRegressionModes)[number]
export type SuiteName = (typeof suiteNames)[number]
export type TargetEnvPolicy = (typeof targetEnvPolicies)[number]

export type HarnessConfig = {
  workload: WorkloadName
  mode: MeasurementMode
  snapshot_mode: SnapshotMode
  native_diagnostics: NativeDiagnosticsMode
  native_acquire: NativeAcquireMode
  cache_mode: CacheMode
  ci_regression: CiRegressionMode
  suite?: SuiteName
  suite_repeat: number
  native_tools: string[]
  native_acquire_command?: string
  snapshot_rss_mb: number
  snapshot_growth_mb: number
  snapshot_min_age_ms: number
  snapshot_timeout_ms: number
  output_root: string
  repo_dir?: string
  version_label?: string
  steps: number
  duration_ms: number
  workspace_count: number
  mcp_count: number
  mcp_tool_count: number
  mcp_tool_payload_kb: number
  mcp_child_heap_mb: number
  file_count: number
  file_size_kb: number
  sample_every_steps: number
  sample_ms: number
  serve_start_timeout_ms: number
  seed: string
  opencode_command: string
  opencode_args: string[]
  slice_variants: string[]
  desktop_command?: string
  desktop_args: string[]
  target_env_policy: TargetEnvPolicy
  target_env: Record<string, string>
  target_env_allowlist: string[]
  cdp_metrics: boolean
  cdp_endpoint?: string
  cdp_timeout_ms: number
  electron_sidecar_commands: string[]
  agent_improvement_scope?: {
    source_root: string
    allowed_paths: string[]
    required_tests: string[]
    verification: {
      command: string
    }
  }
  port: number
  stalled_clients: number
  force_gc: boolean
  dry_run: boolean
}

export function defaultConfig(): HarnessConfig {
  return {
    workload: "diff-snapshot",
    mode: "memory",
    snapshot_mode: "never",
    native_diagnostics: "off",
    native_acquire: "never",
    cache_mode: "off",
    ci_regression: "off",
    suite_repeat: 1,
    native_tools: ["pmap"],
    snapshot_rss_mb: 2048,
    snapshot_growth_mb: 512,
    snapshot_min_age_ms: 30_000,
    snapshot_timeout_ms: 30_000,
    output_root: join(process.cwd(), "tmp", "memory-harness"),
    steps: 25,
    duration_ms: 60_000,
    workspace_count: 4,
    mcp_count: 2,
    mcp_tool_count: 1,
    mcp_tool_payload_kb: 0,
    mcp_child_heap_mb: 0,
    file_count: 80,
    file_size_kb: 32,
    sample_every_steps: 1,
    sample_ms: 1_000,
    serve_start_timeout_ms: 15_000,
    seed: "memory-harness",
    opencode_command: "bun",
    opencode_args: ["run", "--conditions=browser", "./src/index.ts"],
    slice_variants: [],
    desktop_args: [],
    target_env_policy: "allowlist",
    target_env: {},
    target_env_allowlist: [...defaultTargetEnvAllowlist],
    cdp_metrics: false,
    cdp_timeout_ms: 2_000,
    electron_sidecar_commands: [],
    port: 4096,
    stalled_clients: 4,
    force_gc: false,
    dry_run: false,
  }
}

export function isWorkloadName(value: string): value is WorkloadName {
  return workloadNames.includes(value as WorkloadName)
}

export function isMeasurementMode(value: string): value is MeasurementMode {
  return measurementModes.includes(value as MeasurementMode)
}

export function isSnapshotMode(value: string): value is SnapshotMode {
  return snapshotModes.includes(value as SnapshotMode)
}

export function isNativeDiagnosticsMode(value: string): value is NativeDiagnosticsMode {
  return nativeDiagnosticsModes.includes(value as NativeDiagnosticsMode)
}

export function isNativeAcquireMode(value: string): value is NativeAcquireMode {
  return nativeAcquireModes.includes(value as NativeAcquireMode)
}

export function isCacheMode(value: string): value is CacheMode {
  return cacheModes.includes(value as CacheMode)
}

export function isCiRegressionMode(value: string): value is CiRegressionMode {
  return ciRegressionModes.includes(value as CiRegressionMode)
}

export function isSuiteName(value: string): value is SuiteName {
  return suiteNames.includes(value as SuiteName)
}

export function isTargetEnvPolicy(value: string): value is TargetEnvPolicy {
  return targetEnvPolicies.includes(value as TargetEnvPolicy)
}
