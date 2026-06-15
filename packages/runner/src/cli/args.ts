import {
  defaultConfig,
  isCiRegressionMode,
  isCacheMode,
  isMeasurementMode,
  isNativeAcquireMode,
  isNativeDiagnosticsMode,
  isSnapshotMode,
  isSuiteName,
  isTargetEnvPolicy,
  isWorkloadName,
  type HarnessConfig,
} from "../core/config.ts"

export function parseArgs(argv: string[]): HarnessConfig {
  const config = defaultConfig()
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === "--dry-run") {
      config.dry_run = true
      continue
    }
    if (arg === "--force-gc") {
      config.force_gc = true
      continue
    }
    if (arg === "--workload") {
      config.workload = readWorkload(argv, index)
      index++
      continue
    }
    if (arg === "--mode") {
      config.mode = readMode(argv, index)
      index++
      continue
    }
    if (arg === "--snapshot") {
      config.snapshot_mode = readSnapshotMode(argv, index)
      index++
      continue
    }
    if (arg === "--native-diagnostics") {
      config.native_diagnostics = readNativeDiagnosticsMode(argv, index)
      index++
      continue
    }
    if (arg === "--native-acquire") {
      config.native_acquire = readNativeAcquireMode(argv, index)
      index++
      continue
    }
    if (arg === "--cache-mode") {
      config.cache_mode = readCacheMode(argv, index)
      index++
      continue
    }
    if (arg === "--ci-regression") {
      config.ci_regression = readCiRegressionMode(argv, index)
      index++
      continue
    }
    if (arg === "--suite") {
      config.suite = readSuiteName(argv, index)
      index++
      continue
    }
    if (arg === "--suite-repeat") {
      config.suite_repeat = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--native-tool") {
      config.native_tools = [...config.native_tools, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--native-acquire-command") {
      config.native_acquire_command = readString(argv, index)
      index++
      continue
    }
    if (arg === "--snapshot-rss-mb") {
      config.snapshot_rss_mb = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--snapshot-growth-mb") {
      config.snapshot_growth_mb = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--snapshot-min-age-ms") {
      config.snapshot_min_age_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--snapshot-timeout-ms") {
      config.snapshot_timeout_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--output-root") {
      config.output_root = readString(argv, index)
      index++
      continue
    }
    if (arg === "--repo") {
      config.repo_dir = readString(argv, index)
      index++
      continue
    }
    if (arg === "--version-label") {
      config.version_label = readString(argv, index)
      index++
      continue
    }
    if (arg === "--steps") {
      config.steps = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--duration-ms") {
      config.duration_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--workspace-count") {
      config.workspace_count = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--mcp-count") {
      config.mcp_count = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--mcp-tool-count") {
      config.mcp_tool_count = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--mcp-tool-payload-kb") {
      config.mcp_tool_payload_kb = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--mcp-child-heap-mb") {
      config.mcp_child_heap_mb = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--file-count") {
      config.file_count = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--file-size-kb") {
      config.file_size_kb = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--sample-every-steps") {
      config.sample_every_steps = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--sample-ms") {
      config.sample_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--serve-start-timeout-ms") {
      config.serve_start_timeout_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--seed") {
      config.seed = readString(argv, index)
      index++
      continue
    }
    if (arg === "--opencode-command") {
      config.opencode_command = readString(argv, index)
      index++
      continue
    }
    if (arg === "--opencode-arg") {
      config.opencode_args = [...config.opencode_args, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--slice-variant") {
      config.slice_variants = [...config.slice_variants, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--self-profile-command") {
      config.workload = "electron-pressure"
      config.mode = "combined"
      config.version_label = config.version_label ?? "self-profile"
      config.desktop_command = readString(argv, index)
      index++
      continue
    }
    if (arg === "--self-profile-arg") {
      config.workload = "electron-pressure"
      config.mode = "combined"
      config.version_label = config.version_label ?? "self-profile"
      config.desktop_args = [...config.desktop_args, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--desktop-command") {
      config.desktop_command = readString(argv, index)
      index++
      continue
    }
    if (arg === "--desktop-arg") {
      config.desktop_args = [...config.desktop_args, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--target-env-policy") {
      config.target_env_policy = readTargetEnvPolicy(argv, index)
      index++
      continue
    }
    if (arg === "--target-env") {
      const [name, value] = readEnvAssignment(argv, index)
      config.target_env = { ...config.target_env, [name]: value }
      index++
      continue
    }
    if (arg === "--target-env-allow") {
      config.target_env_allowlist = [...config.target_env_allowlist, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--cdp-metrics") {
      config.cdp_metrics = true
      continue
    }
    if (arg === "--cdp-endpoint") {
      config.cdp_metrics = true
      config.cdp_endpoint = readString(argv, index)
      index++
      continue
    }
    if (arg === "--cdp-timeout-ms") {
      config.cdp_timeout_ms = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--electron-sidecar-command") {
      config.electron_sidecar_commands = [...config.electron_sidecar_commands, readString(argv, index)]
      index++
      continue
    }
    if (arg === "--port") {
      config.port = readNumber(argv, index)
      index++
      continue
    }
    if (arg === "--stalled-clients") {
      config.stalled_clients = readNumber(argv, index)
      index++
      continue
    }
    throw new Error(`unknown argument ${arg}`)
  }
  return config
}

function readString(argv: string[], index: number) {
  const value = argv[index + 1]
  if (!value) throw new Error(`missing value for ${argv[index]}`)
  return value
}

function readNumber(argv: string[], index: number) {
  const value = Number(readString(argv, index))
  if (!Number.isFinite(value)) throw new Error(`invalid number for ${argv[index]}`)
  return value
}

function readWorkload(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isWorkloadName(value)) throw new Error(`invalid workload ${value}`)
  return value
}

function readMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isMeasurementMode(value)) throw new Error(`invalid mode ${value}`)
  return value
}

function readSnapshotMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isSnapshotMode(value)) throw new Error(`invalid snapshot mode ${value}`)
  return value
}

function readNativeDiagnosticsMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isNativeDiagnosticsMode(value)) throw new Error(`invalid native diagnostics mode ${value}`)
  return value
}

function readNativeAcquireMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isNativeAcquireMode(value)) throw new Error(`invalid native acquire mode ${value}`)
  return value
}

function readCacheMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isCacheMode(value)) throw new Error(`invalid cache mode ${value}`)
  return value
}

function readCiRegressionMode(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isCiRegressionMode(value)) throw new Error(`invalid CI regression mode ${value}`)
  return value
}

function readSuiteName(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isSuiteName(value)) throw new Error(`invalid suite ${value}`)
  return value
}

function readTargetEnvPolicy(argv: string[], index: number) {
  const value = readString(argv, index)
  if (!isTargetEnvPolicy(value)) throw new Error(`invalid target env policy ${value}`)
  return value
}

function readEnvAssignment(argv: string[], index: number): [string, string] {
  const value = readString(argv, index)
  const separator = value.indexOf("=")
  if (separator <= 0) throw new Error(`invalid env assignment ${value}`)
  return [value.slice(0, separator), value.slice(separator + 1)]
}
