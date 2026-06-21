import { mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { coverageLedgerWithRollup } from "./coverage-ledger-rollup.ts"
import {
  createTargetAppSupportPlan,
  normalizeRunnerResourceProfile,
  parseTargetAppConfig,
  resolveTargetAppAllowedPaths,
  runArtifactCatalog,
  targetAppConfigToRunnerConfig,
  targetAppVerificationCommandPrefix,
  type TargetAppConfig,
  type TargetAppSupportPlan,
  type RunnerConfig,
} from "../contracts/index.ts"
import { type RunnerTargetEnvPolicy } from "../contracts/run.ts"
import { type RunSummary } from "../core/run.ts"

export type AgentTargetImprovementPlan = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-target-improvement-plan"
  status: "ready"
  dry_run: true
  target: {
    id: string
    kind: TargetAppConfig["target"]["kind"]
    cwd: string
    command: string
    args_count: number
    env_policy: {
      mode: "explicit" | "allowlist"
      explicit_keys: string[]
      allowlist: string[]
    }
  }
  safety: {
    no_execution: true
    writes_files: false
    autonomous_repair_enabled: false
    real_protocol_support: false
    telemetry_default: "off"
    target_env_inherit_allowed: false
  }
  measurement_plan: {
    planned_runner_config: RunnerConfig
    expected_output_root: string
    agent_execution_command: string[]
    command: string[]
    command_audit: {
      argv_prefix: string[]
      target_argv_prefix: string[]
      verification_argv_prefix: string[]
    }
    expected_artifacts: string[]
    redactions: string[]
  }
  repair_policy: {
    source_root: string
    allowed_paths: string[]
    resolved_allowed_paths: string[]
    required_tests: string[]
    verification_command_prefix: string[]
  }
  target_support: TargetAppSupportPlan
  after_run: {
    workflow: ["agent orient", "agent plan-next"]
    commands: [string[], string[]]
  }
}

export type AgentTargetRunReport = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-target-run"
  status: "completed"
  target: AgentTargetImprovementPlan["target"]
  safety: {
    target_execution_explicit: true
    provider_execution: false
    repair_execution: false
    autonomous_repair_enabled: false
    telemetry_default: "off"
  }
  run: {
    run_id: string
    output_dir: string
    workload: string
    findings: {
      total: number
      highest_severity: "critical" | "warning" | "info" | "none"
    }
    agent_artifacts: {
      evidence_records: number
      agent_tasks: number
      agent_attempts: number
      model_evaluations: number
    }
  }
  next: {
    workflow: ["agent orient", "agent plan-next"]
    commands: [string[], string[]]
  }
}

export function planTargetImprovementDryRun(value: unknown): AgentTargetImprovementPlan {
  const config = parseTargetAppConfig(value)
  const runnerConfig = redactRunnerConfig(targetAppConfigToRunnerConfig(config, { dry_run: true }))
  const envPolicy = normalizeEnvPolicy(config.target.env_policy)
  const explicitKeys = Object.keys(envPolicy.explicit).sort()
  const verificationPrefix = targetAppVerificationCommandPrefix(config)

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-target-improvement-plan",
    status: "ready",
    dry_run: true,
    target: {
      id: config.target.id,
      kind: config.target.kind,
      cwd: resolve(config.target.cwd),
      command: config.target.command,
      args_count: config.target.args.length,
      env_policy: {
        mode: envPolicy.mode,
        explicit_keys: explicitKeys,
        allowlist: envPolicy.allowlist,
      },
    },
    safety: {
      no_execution: true,
      writes_files: false,
      autonomous_repair_enabled: false,
      real_protocol_support: false,
      telemetry_default: "off",
      target_env_inherit_allowed: false,
    },
    measurement_plan: {
      planned_runner_config: runnerConfig,
      expected_output_root: config.measurement.output_root,
      agent_execution_command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      command: measurementCommand(config, envPolicy),
      command_audit: {
        argv_prefix: ["performance-lab"],
        target_argv_prefix: [config.target.command, ...config.target.args.slice(0, 2)],
        verification_argv_prefix: verificationPrefix,
      },
      expected_artifacts: runArtifactCatalog().map((artifact) => artifact.name),
      redactions: explicitKeys.length > 0 ? ["target env explicit values"] : [],
    },
    repair_policy: {
      source_root: resolve(config.improvement_scope.source_root),
      allowed_paths: config.improvement_scope.allowed_paths,
      resolved_allowed_paths: resolveTargetAppAllowedPaths(config),
      required_tests: config.improvement_scope.required_tests,
      verification_command_prefix: verificationPrefix,
    },
    target_support: createTargetAppSupportPlan(config),
    after_run: {
      workflow: ["agent orient", "agent plan-next"],
      commands: [
        ["performance-lab", "agent", "orient", "<output-dir>"],
        ["performance-lab", "agent", "plan-next", "<output-dir>"],
      ],
    },
  }
}

export async function runTargetFromConfig(
  value: unknown,
  runTargetConfig: (config: RunnerConfig) => Promise<RunSummary>,
): Promise<AgentTargetRunReport> {
  const config = parseTargetAppConfig(value)
  const summary = await runTargetConfig(targetAppConfigToRunnerConfig(config, { dry_run: false }))
  await materializeCoverageLedger(config, summary.output_dir)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-target-run",
    status: "completed",
    target: targetSummary(config),
    safety: {
      target_execution_explicit: true,
      provider_execution: false,
      repair_execution: false,
      autonomous_repair_enabled: false,
      telemetry_default: "off",
    },
    run: {
      run_id: summary.run_id,
      output_dir: summary.output_dir,
      workload: summary.workload,
      findings: {
        total: summary.findings.length,
        highest_severity: highestSeverity(summary),
      },
      agent_artifacts: {
        evidence_records: summary.evidence_records ?? 0,
        agent_tasks: summary.agent_tasks ?? 0,
        agent_attempts: summary.agent_attempts?.total ?? 0,
        model_evaluations: summary.model_evaluations ?? 0,
      },
    },
    next: {
      workflow: ["agent orient", "agent plan-next"],
      commands: [
        ["performance-lab", "agent", "orient", summary.output_dir],
        ["performance-lab", "agent", "plan-next", summary.output_dir],
      ],
    },
  }
}

async function materializeCoverageLedger(config: TargetAppConfig, outputDir: string): Promise<void> {
  if (!config.coverage_ledger) return
  const ledger = coverageLedgerForCompletedRun(config.coverage_ledger, config.agent_workflow_id)
  await mkdir(outputDir, { recursive: true })
  await writeFile(join(outputDir, "coverage-ledger.json"), `${JSON.stringify(ledger, null, 2)}\n`)
}

function coverageLedgerForCompletedRun(
  ledger: NonNullable<TargetAppConfig["coverage_ledger"]>,
  workflowId: string | undefined,
): NonNullable<TargetAppConfig["coverage_ledger"]> {
  if (!workflowId) return coverageLedgerWithRollup(ledger)
  const completed = new Set<string>()
  for (const item of ledger.completed_workloads ?? []) {
    if (typeof item === "string") completed.add(item)
    if (isRecord(item) && typeof item.workflow_id === "string") completed.add(item.workflow_id)
  }
  completed.add(workflowId)
  return coverageLedgerWithRollup({
    ...ledger,
    completed_workloads: [...completed].sort(),
  })
}

function normalizeEnvPolicy(
  value: RunnerTargetEnvPolicy | undefined,
): RunnerTargetEnvPolicy & { mode: "explicit" | "allowlist" } {
  return {
    mode: value?.mode ?? "allowlist",
    explicit: value?.explicit ?? {},
    allowlist: value?.allowlist ?? ["PATH"],
  } as RunnerTargetEnvPolicy & { mode: "explicit" | "allowlist" }
}

function targetSummary(config: TargetAppConfig): AgentTargetImprovementPlan["target"] {
  const envPolicy = normalizeEnvPolicy(config.target.env_policy)
  return {
    id: config.target.id,
    kind: config.target.kind,
    cwd: resolve(config.target.cwd),
    command: config.target.command,
    args_count: config.target.args.length,
    env_policy: {
      mode: envPolicy.mode,
      explicit_keys: Object.keys(envPolicy.explicit).sort(),
      allowlist: envPolicy.allowlist,
    },
  }
}

function measurementCommand(config: TargetAppConfig, envPolicy: RunnerTargetEnvPolicy): string[] {
  return [
    "performance-lab",
    "--workload",
    config.measurement.workload,
    "--mode",
    config.measurement.mode,
    "--duration-ms",
    String(config.measurement.duration_ms),
    "--cache-mode",
    config.measurement.cache_mode,
    "--output-root",
    config.measurement.output_root,
    "--repo",
    resolve(config.target.cwd),
    "--desktop-command",
    config.target.command,
    ...config.target.args.flatMap((arg) => ["--desktop-arg", arg]),
    "--target-env-policy",
    envPolicy.mode,
    ...envPolicy.allowlist.flatMap((name) => ["--target-env-allow", name]),
    ...(config.measurement.sample_ms === undefined ? [] : ["--sample-ms", String(config.measurement.sample_ms)]),
    ...(config.measurement.serve_start_timeout_ms === undefined
      ? []
      : ["--serve-start-timeout-ms", String(config.measurement.serve_start_timeout_ms)]),
    ...(config.measurement.cdp_metrics ? ["--cdp-metrics"] : []),
    ...(config.measurement.cdp_endpoint ? ["--cdp-endpoint", config.measurement.cdp_endpoint] : []),
    ...(config.measurement.cdp_timeout_ms === undefined
      ? []
      : ["--cdp-timeout-ms", String(config.measurement.cdp_timeout_ms)]),
    ...(config.measurement.electron_sidecar_commands ?? []).flatMap((command) => [
      "--electron-sidecar-command",
      command,
    ]),
    ...(config.measurement.ui_trace?.control === undefined
      ? []
      : ["--ui-trace-control", config.measurement.ui_trace.control]),
    ...(config.measurement.ui_trace?.trace_levels ?? []).flatMap((level) => ["--ui-trace-level", level]),
    ...(config.measurement.ui_trace?.scenarios ?? []).flatMap((scenario) => ["--ui-trace-scenario", scenario]),
    ...(config.measurement.ui_trace?.scenario_budget_ms === undefined
      ? []
      : ["--ui-trace-scenario-budget-ms", String(config.measurement.ui_trace.scenario_budget_ms)]),
    ...(config.measurement.runtime_trace?.pack_ids ?? []).flatMap((pack) => ["--runtime-trace-pack", pack]),
    ...(config.measurement.runtime_trace?.symptoms ?? []).flatMap((symptom) => ["--runtime-trace-symptom", symptom]),
    ...(config.measurement.resource_profile === undefined
      ? []
      : resourceProfileArgs(config.measurement.resource_profile)),
    ...(config.measurement.file_count === undefined ? [] : ["--file-count", String(config.measurement.file_count)]),
    ...(config.measurement.file_size_kb === undefined
      ? []
      : ["--file-size-kb", String(config.measurement.file_size_kb)]),
  ]
}

function resourceProfileArgs(profile: NonNullable<TargetAppConfig["measurement"]["resource_profile"]>) {
  const normalized = normalizeRunnerResourceProfile(profile)
  return [
    "--resource-profile",
    normalized.id,
    ...(normalized.constraints.cpu_count === undefined ? [] : ["--limit-cpus", String(normalized.constraints.cpu_count)]),
    ...(normalized.constraints.memory_mb === undefined
      ? []
      : ["--limit-memory-mb", String(normalized.constraints.memory_mb)]),
    ...(normalized.constraints.cpu_throttle === undefined
      ? []
      : ["--cpu-throttle", String(normalized.constraints.cpu_throttle)]),
  ]
}

function redactRunnerConfig(config: RunnerConfig): RunnerConfig {
  const envPolicy = config.target.env_policy
  if (!envPolicy || Object.keys(envPolicy.explicit).length === 0) return config
  return {
    ...config,
    target: {
      ...config.target,
      env_policy: {
        ...envPolicy,
        explicit: Object.fromEntries(Object.keys(envPolicy.explicit).map((key) => [key, "<redacted>"])),
      },
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function highestSeverity(summary: RunSummary) {
  return (
    (["critical", "warning", "info"] as const).find((severity) =>
      summary.findings.some((finding) => finding.severity === severity),
    ) ?? "none"
  )
}
