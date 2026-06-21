import { type HarnessConfig } from "../core/config.ts"
import { type AgentTask, type EvidenceRecord, type RunnerConfig } from "../contracts/index.ts"
import { type RunSummary } from "../core/run.ts"
import { createBunProcessRunner } from "../infrastructure/bun-process-runner.ts"
import { createJsonBaselineCacheStore } from "../infrastructure/baseline-cache-store.ts"
import { createHttpSnapshotTrigger } from "../infrastructure/http-snapshot-trigger.ts"
import { createJsonlArtifactStore } from "../infrastructure/jsonl-artifact-store.ts"
import { createLinuxProcResourceCollector } from "../infrastructure/linux-proc-resource-collector.ts"
import { createLocalOpencodeDriver } from "../infrastructure/local-opencode-driver.ts"
import { createNativeDiagnosticsCollector } from "../infrastructure/native-diagnostics-collector.ts"
import { createProcessTreeSampler } from "../infrastructure/process-tree-sampler.ts"
import { createVersionProbe } from "../infrastructure/version-probe.ts"
import { createCdpMetricsCollector } from "../modules/electron-pressure/Infrastructure/cdp-metrics.ts"
import { LocalTelemetryFileSink } from "../modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts"
import { createRunDiagnosisArtifact, dogfoodKnowledgePack } from "../modules/agent-mode/PublicAPI/index.ts"
import { getWorkload } from "../workloads/index.ts"
import { type AgentCommandAdapterAllowRule } from "./agent-command-adapter-contracts.ts"
import { type AgentReadinessCommandDependencies } from "./agent-readiness.ts"

export function compose(config: HarnessConfig) {
  const processRunner = createBunProcessRunner()
  return {
    config,
    workload: getWorkload(config.workload),
    process_runner: processRunner,
    memory_sampler: createProcessTreeSampler(processRunner, {
      electron_sidecar_commands: config.electron_sidecar_commands,
    }),
    resource_collector: createLinuxProcResourceCollector(),
    baseline_cache: config.cache_mode === "off" ? undefined : createJsonBaselineCacheStore(config.output_root),
    native_diagnostics:
      config.native_diagnostics === "auto" ? createNativeDiagnosticsCollector(config, processRunner) : undefined,
    cdp_metrics:
      config.cdp_metrics && config.cdp_endpoint
        ? createCdpMetricsCollector({ endpoint: config.cdp_endpoint, timeout_ms: config.cdp_timeout_ms })
        : undefined,
    create_artifact_store: createJsonlArtifactStore,
    opencode: createLocalOpencodeDriver(config, processRunner),
    snapshot_trigger: createHttpSnapshotTrigger({ timeout_ms: config.snapshot_timeout_ms }),
    version_probe: createVersionProbe(processRunner),
    create_diagnosis: (input: {
      output_dir: string
      generated_at: string
      evidence: EvidenceRecord[]
      agent_tasks: AgentTask[]
    }) => createRunDiagnosisArtifact({ ...input, pack: dogfoodKnowledgePack }),
  }
}

export function createAgentCliDependencies(input: {
  runTargetConfig: (config: RunnerConfig) => Promise<RunSummary>
}): AgentReadinessCommandDependencies {
  const processRunner = createBunProcessRunner()
  return {
    createTelemetrySink: (outputDir) => new LocalTelemetryFileSink(outputDir),
    commandAdapterAllowlist: readCommandAdapterAllowlist(),
    runTargetConfig: input.runTargetConfig,
    processRunner,
    environmentHost: { platform: process.platform, arch: process.arch },
  }
}

function readCommandAdapterAllowlist(): AgentCommandAdapterAllowRule[] {
  const value = process.env.PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST
  if (!value) return []
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed)) throw new Error("invalid command adapter allowlist: expected an array")
  return parsed.map((entry) => {
    if (
      !isRecord(entry) ||
      !Array.isArray(entry.argv_prefix) ||
      !entry.argv_prefix.every((item) => typeof item === "string")
    ) {
      throw new Error("invalid command adapter allowlist: argv_prefix must be strings")
    }
    if (entry.cwd !== undefined && typeof entry.cwd !== "string") {
      throw new Error("invalid command adapter allowlist: cwd must be a string")
    }
    return {
      argv_prefix: entry.argv_prefix,
      ...(typeof entry.cwd === "string" ? { cwd: entry.cwd } : {}),
    }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
