import { type JsonValue } from "./json.ts"
import {
  type AgentPatchRejectionArtifact,
  type AgentRepairAttempt,
  type AgentRollbackArtifact,
  type AgentTask,
  type EvidenceRecord,
  type ModelEvaluationArtifact,
  type RunAssessmentArtifact,
} from "../contracts/index.ts"
import {
  type MeasurementEvent,
  type CdpMetricSample,
  type MemorySample,
  type MemoryTarget,
  type NativeDiagnosticArtifact,
  type ResourceSample,
  type RunEvent,
  type RunManifest,
  type RunSubject,
  type RunSummary,
  type SnapshotEvent,
  type StepEvent,
} from "./run.ts"

export type ProcessResult = {
  command: string
  args: string[]
  exit_code: number
  stdout: string
  stderr: string
}

export type ProcessRunOptions = {
  cwd?: string
  env?: Record<string, string>
  inherit_env?: boolean
  timeout_ms?: number
  signal?: AbortSignal
}

export type RunningProcess = {
  pid: number
  command: string
  args: string[]
  stdout_log_path?: string
  stderr_log_path?: string
  snapshot_url?: string
  file_probe_url?: string
  typed_file_probe_url?: string
  typed_raw_file_probe_url?: string
  production_file_probe_url?: string
  production_raw_file_probe_url?: string
  gc_url?: string
  exited: Promise<number>
  stop: () => Promise<void>
}

export type ProcessRunner = {
  run: (command: string, args: string[], options?: ProcessRunOptions) => Promise<ProcessResult>
  start: (
    command: string,
    args: string[],
    options?: {
      cwd?: string
      env?: Record<string, string>
      inherit_env?: boolean
      log_dir?: string
      log_name?: string
    },
  ) => RunningProcess
}

export type MemorySampler = {
  sample: (target: MemoryTarget) => Promise<MemorySample>
}

export type ResourceCollector = {
  sample: (target: MemoryTarget) => Promise<ResourceSample>
}

export type SampleOptions = {
  memory_baseline_labels?: string[]
  resource_baseline_labels?: string[]
}

export type VersionProbe = {
  read: (config: RunManifest["config"]) => Promise<RunSubject>
}

export type SnapshotTrigger = {
  request: (input: { target: MemoryTarget; sample: MemorySample; reason: string }) => Promise<{ files: string[] }>
}

export type NativeDiagnosticsSession = {
  capture: (target: MemoryTarget, reason: string) => Promise<NativeDiagnosticArtifact[]>
  stop: () => Promise<NativeDiagnosticArtifact[]>
}

export type NativeDiagnosticsCollector = {
  start: (input: {
    manifest: RunManifest
    targets: () => MemoryTarget[]
    checkpoint: (step: string, data?: unknown) => Promise<void>
  }) => Promise<NativeDiagnosticsSession>
}

export type CdpMetricsCollector = {
  collect: (input: { phase?: string; targets?: MemoryTarget[] }) => Promise<CdpMetricSample[]>
}

export type ArtifactStore = {
  writeManifest: (manifest: RunManifest) => Promise<void>
  appendSample: (sample: MemorySample) => Promise<void>
  appendStep: (event: StepEvent) => Promise<void>
  appendMeasurement: (event: MeasurementEvent) => Promise<void>
  appendResource: (event: ResourceSample) => Promise<void>
  appendNative: (event: NativeDiagnosticArtifact) => Promise<void>
  appendCdpMetric: (event: CdpMetricSample) => Promise<void>
  appendSnapshot: (event: SnapshotEvent) => Promise<void>
  appendRunEvent: (event: RunEvent) => Promise<void>
  appendEvidence: (record: EvidenceRecord) => Promise<void>
  appendAgentTask: (task: AgentTask) => Promise<void>
  appendAgentAttempt: (attempt: AgentRepairAttempt) => Promise<void>
  appendAgentPatchRejection: (rejection: AgentPatchRejectionArtifact) => Promise<void>
  appendAgentRollback: (rollback: AgentRollbackArtifact) => Promise<void>
  appendModelEvaluation: (evaluation: ModelEvaluationArtifact) => Promise<void>
  writeDiagnosis: (diagnosis: unknown) => Promise<void>
  writeAssessments: (assessments: RunAssessmentArtifact) => Promise<void>
  writeSummary: (summary: RunSummary) => Promise<void>
  readSamples: () => Promise<MemorySample[]>
  readSteps: () => Promise<StepEvent[]>
  readMeasurements: () => Promise<MeasurementEvent[]>
  readResources: () => Promise<ResourceSample[]>
  readNative: () => Promise<NativeDiagnosticArtifact[]>
  readCdpMetrics: () => Promise<CdpMetricSample[]>
  readSnapshots: () => Promise<SnapshotEvent[]>
  readRunEvents: () => Promise<RunEvent[]>
  readEvidence: () => Promise<EvidenceRecord[]>
  readAgentTasks: () => Promise<AgentTask[]>
  readAgentAttempts: () => Promise<AgentRepairAttempt[]>
  readAgentPatchRejections: () => Promise<AgentPatchRejectionArtifact[]>
  readAgentRollbacks: () => Promise<AgentRollbackArtifact[]>
  readModelEvaluations: () => Promise<ModelEvaluationArtifact[]>
  readDiagnosis: () => Promise<unknown | undefined>
}

export type OpencodeDriver = {
  startServe: (input: { repo_dir: string; port: number; output_dir: string }) => Promise<RunningProcess>
}

export type WorkloadContext = {
  manifest: RunManifest
  process_runner: ProcessRunner
  opencode: OpencodeDriver
  artifact_store: ArtifactStore
  checkpoint: (step: string, data?: unknown) => Promise<void>
  measure: <A>(label: string, run: () => Promise<A>) => Promise<A>
  deferCleanup: (name: string, cleanup: () => void | Promise<void>) => void
  addTarget: (target: MemoryTarget) => void
  removeTarget: (pid: number) => Promise<void>
  sample: (reason: string, options?: SampleOptions) => Promise<void>
}

export type Workload = {
  name: string
  prepare: (ctx: WorkloadContext) => Promise<void>
  execute: (ctx: WorkloadContext) => Promise<void>
  cleanup?: (ctx: WorkloadContext) => Promise<void>
}

export type SummaryLine = {
  label: string
  value: JsonValue
}
