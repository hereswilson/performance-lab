import {
  type AgentPatchResult,
  type AgentRepairStepResult,
  type AgentProviderAdapterTranscriptPolicy,
} from "../modules/agent-mode/PublicAPI/index.ts"
import {
  type AgentAdapterIdentity,
  type AgentRepairAttempt,
  type AgentRepairAttemptStatus,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
  type AgentVerificationResult,
  type EvidenceRecord,
} from "../contracts/index.ts"

export type ScriptedAgentAttemptRequest = {
  schema_version: 1
  adapter_mode: "scripted"
  attempt_id?: string
  evidence: EvidenceRecord
  evidence_paths: string[]
  adapter: AgentAdapterIdentity
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
  script: {
    characterize: AgentRepairStepResult
    patch: AgentPatchResult
    test: AgentRepairStepResult
    verify: AgentVerificationResult
  }
}

export type CommandAdapterConfig = {
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
  timeout_ms?: number
  max_output_bytes?: number
}

export type PrePatchCharacterizationProof = {
  schema_version: 1
  status: "stable"
  finding_id: string
  metric: string
  repetitions: number
  evidence_refs: string[]
  observed: {
    same_finding: true
    above_success_threshold: true
    scope_stable: true
  }
}

export type AgentCommandAdapterAllowRule = {
  argv_prefix: string[]
  cwd?: string
}

export type CommandAgentAttemptRequest = Omit<ScriptedAgentAttemptRequest, "adapter_mode" | "script"> & {
  adapter_mode: "command"
  pre_patch_characterization: PrePatchCharacterizationProof
  command: CommandAdapterConfig
}

export type AgentAttemptRequest = ScriptedAgentAttemptRequest | CommandAgentAttemptRequest

export type AdapterReadinessFixtureRequest = {
  id: string
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
  expected: {
    status: AgentRepairAttemptStatus
    changed_files: string[]
  }
}

export type AdapterReadinessSmokeFixtureRequest = AdapterReadinessFixtureRequest & {
  mode: "success" | "failure-mode"
}

export type AdapterReadinessRequest = {
  schema_version: 1
  adapter_mode: "command"
  adapter: AgentAdapterIdentity
  command: CommandAdapterConfig
  evidence: EvidenceRecord
  evidence_paths: string[]
  pre_patch_characterization: PrePatchCharacterizationProof
  conformance: AdapterReadinessFixtureRequest | AdapterReadinessFixtureRequest[]
  smoke: AdapterReadinessSmokeFixtureRequest[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  known_limitations: string[]
}

export function readCommandAdapterConfig(value: unknown, context: string): CommandAdapterConfig {
  if (!isObject(value)) throw new Error(`invalid ${context}: command must be an object`)
  if (typeof value.command !== "string" || value.command.length === 0) {
    throw new Error(`invalid ${context}: command.command is required`)
  }
  if (
    value.args !== undefined &&
    (!Array.isArray(value.args) || !value.args.every((item) => typeof item === "string"))
  ) {
    throw new Error(`invalid ${context}: command.args must be strings`)
  }
  if (value.cwd !== undefined && typeof value.cwd !== "string")
    throw new Error(`invalid ${context}: command.cwd must be a string`)
  if (value.env !== undefined && !isStringRecord(value.env))
    throw new Error(`invalid ${context}: command.env must be strings`)
  if (value.timeout_ms !== undefined && !isFinitePositiveNumber(value.timeout_ms)) {
    throw new Error(`invalid ${context}: command.timeout_ms must be a positive number`)
  }
  if (value.max_output_bytes !== undefined && !isFinitePositiveNumber(value.max_output_bytes)) {
    throw new Error(`invalid ${context}: command.max_output_bytes must be a positive number`)
  }
  return {
    command: value.command,
    args: Array.isArray(value.args) ? value.args : [],
    ...(value.cwd ? { cwd: value.cwd } : {}),
    ...(isStringRecord(value.env) ? { env: value.env } : {}),
    ...(typeof value.timeout_ms === "number" ? { timeout_ms: value.timeout_ms } : {}),
    ...(typeof value.max_output_bytes === "number" ? { max_output_bytes: value.max_output_bytes } : {}),
  }
}

export function readPrePatchCharacterizationProof(
  value: unknown,
  evidence: EvidenceRecord,
  context: "agent attempt request" | "adapter readiness request",
): PrePatchCharacterizationProof {
  if (!isObject(value)) throw new Error(`invalid ${context}: pre_patch_characterization is required`)
  if (value.schema_version !== 1) {
    throw new Error(`invalid ${context}: pre_patch_characterization.schema_version must be 1`)
  }
  if (value.status !== "stable") {
    throw new Error(`invalid ${context}: pre_patch_characterization.status must be stable`)
  }
  if (value.finding_id !== evidence.finding_id) {
    throw new Error(`invalid ${context}: pre_patch_characterization.finding_id must match evidence.finding_id`)
  }
  if (typeof value.metric !== "string" || value.metric.length === 0) {
    throw new Error(`invalid ${context}: pre_patch_characterization.metric is required`)
  }
  if (typeof value.repetitions !== "number" || !Number.isFinite(value.repetitions) || value.repetitions < 2) {
    throw new Error(`invalid ${context}: pre_patch_characterization.repetitions must be at least 2`)
  }
  if (
    !Array.isArray(value.evidence_refs) ||
    value.evidence_refs.length < 2 ||
    !value.evidence_refs.every(isLocalEvidenceRef)
  ) {
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must include at least 2 local refs`)
  }
  if (new Set(value.evidence_refs.map((ref) => normalizePath(ref))).size < 2) {
    throw new Error(
      `invalid ${context}: pre_patch_characterization.evidence_refs must include at least 2 distinct local refs`,
    )
  }
  if (!isObject(value.observed)) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed must be an object`)
  }
  if (value.observed.same_finding !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.same_finding must be true`)
  }
  if (value.observed.above_success_threshold !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.above_success_threshold must be true`)
  }
  if (value.observed.scope_stable !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.scope_stable must be true`)
  }
  return value as PrePatchCharacterizationProof
}

export function isAdapterIdentity(value: unknown): value is AgentAdapterIdentity {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    typeof value.name === "string" &&
    (value.version === undefined || typeof value.version === "string") &&
    (value.surface === undefined || typeof value.surface === "string")
  )
}

export function isRepairStepResult(value: unknown): value is AgentRepairStepResult {
  return (
    isObject(value) &&
    typeof value.passed === "boolean" &&
    (value.summary === undefined || typeof value.summary === "string") &&
    (value.artifacts === undefined ||
      (Array.isArray(value.artifacts) && value.artifacts.every((item) => typeof item === "string")))
  )
}

export function isPatchResult(value: unknown): value is AgentPatchResult {
  if (!isObject(value)) return false
  if (!isRepairStepResult(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record["applied"] === "boolean" &&
    Array.isArray(record["changed_files"]) &&
    record["changed_files"].every((item) => typeof item === "string")
  )
}

export function isVerificationResult(value: unknown): value is AgentVerificationResult {
  if (!isObject(value)) return false
  if (!isRepairStepResult(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record["metric"] === "string" &&
    (record["before"] === undefined || typeof record["before"] === "number") &&
    (record["after"] === undefined || typeof record["after"] === "number")
  )
}

export function isAttemptStatus(value: unknown): value is AgentRepairAttempt["status"] {
  return value === "accepted" || value === "rejected" || value === "inconclusive"
}

function isLocalEvidenceRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.includes("://") &&
    !value.replace(/\\/g, "/").startsWith("../")
  )
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isObject(value) && Object.values(value).every((item) => typeof item === "string")
}

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}
