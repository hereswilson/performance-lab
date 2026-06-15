import { type RunnerTargetEnvPolicy } from "./run.ts"

export type EvidenceRecord = {
  finding_id: string
  measured_facts: Array<{ metric: string; before?: number; after?: number; unit?: string }>
  symptoms: Array<{ id: string; confidence: number }>
  hypotheses: Array<{ id: string; confidence: number }>
  repairs: Array<{ id: string; risk: "low" | "medium" | "high" }>
  verification: { workload: string; minimum_improvement_ratio: number }
  outcome?: {
    accepted: boolean
    metric_delta?: number
    reason?: string
  }
}

export function createEvidenceRecord(input: EvidenceRecord): EvidenceRecord {
  return input
}

export function validateEvidenceRecord(value: unknown, path = "evidence"): string[] {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.finding_id`),
    ...validateMeasuredFacts(value.measured_facts, `${path}.measured_facts`),
    ...validateConfidenceRecords(value.symptoms, `${path}.symptoms`),
    ...validateConfidenceRecords(value.hypotheses, `${path}.hypotheses`),
    ...validateRepairs(value.repairs, `${path}.repairs`),
    ...validateEvidenceVerification(value.verification, `${path}.verification`),
    ...validateEvidenceOutcome(value.outcome, `${path}.outcome`),
  ]
}

export function parseEvidenceRecord(value: unknown): EvidenceRecord {
  const violations = validateEvidenceRecord(value)
  if (violations.length > 0) throw new Error(`invalid evidence record: ${violations.join("; ")}`)
  return value as EvidenceRecord
}

export type AgentTask = {
  finding_id: string
  evidence_paths: string[]
  allowed_paths: string[]
  required_tests: string[]
  commands: string[]
  command_policy: AgentCommandPolicy
  verification_workload: string
  success_threshold: { metric: string; max: number }
  rollback: string[]
  process: ["characterize", "patch", "test", "verify"]
  context_strategy?: AgentTaskContextStrategy
}

export type AgentContextLayer = "run-artifacts" | "source-code" | "mcp-documentation" | "documentation" | "detective-work"

export type AgentTaskContextStrategy = {
  schema_version: 1
  mode: "code-mode"
  primary_goal: "minimize-prompt-tokens-with-progressive-disclosure"
  preferred_context_order: AgentContextLayer[]
  artifact_refs: string[]
  handoff_commands: string[][]
  source_context: {
    source_acquisition: "plan-only-until-explicitly-requested"
    mcp_documentation: "declared-context-only"
    documentation: "declared-context-only"
    detective_work: "planned-only-requires-explicit-followup"
  }
  agent_profile_hints: Array<{
    id: "local-json-code-mode" | "mcp-read-only-client" | "filesystem-artifact-reader" | "low-context-summary"
    use_when: string
  }>
}

export function createAgentTask(
  input: Omit<AgentTask, "process" | "command_policy"> & { command_policy?: AgentCommandPolicy },
): AgentTask {
  return {
    ...input,
    command_policy:
      input.command_policy ??
      createAgentCommandPolicy({
        id: `policy-${safePolicyId(input.finding_id)}`,
        allowed_paths: input.allowed_paths,
        allowed_commands: input.commands.map(commandRuleFromString),
      }),
    process: ["characterize", "patch", "test", "verify"],
    context_strategy: input.context_strategy ?? createAgentTaskContextStrategy(input.evidence_paths),
  }
}

export function createAgentTaskContextStrategy(evidencePaths: string[]): AgentTaskContextStrategy {
  return {
    schema_version: 1,
    mode: "code-mode",
    primary_goal: "minimize-prompt-tokens-with-progressive-disclosure",
    preferred_context_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
    artifact_refs: [...evidencePaths],
    handoff_commands: [
      ["performance-lab", "agent", "orient", "<output-dir>"],
      ["performance-lab", "agent", "plan-next", "<output-dir>"],
    ],
    source_context: {
      source_acquisition: "plan-only-until-explicitly-requested",
      mcp_documentation: "declared-context-only",
      documentation: "declared-context-only",
      detective_work: "planned-only-requires-explicit-followup",
    },
    agent_profile_hints: [
      { id: "local-json-code-mode", use_when: "agent can run local JSON tool scripts" },
      { id: "mcp-read-only-client", use_when: "agent has MCP resource/tool access" },
      { id: "filesystem-artifact-reader", use_when: "agent can read local artifact files but cannot call tools" },
      { id: "low-context-summary", use_when: "agent has very limited context or high tool latency" },
    ],
  }
}

export function validateAgentTask(value: unknown): string[] {
  if (!isRecord(value)) return ["agent task must be an object"]
  return [
    ...requiredString(value, "finding_id"),
    ...stringArray(value.evidence_paths, "evidence_paths"),
    ...stringArray(value.allowed_paths, "allowed_paths"),
    ...stringArray(value.required_tests, "required_tests"),
    ...stringArray(value.commands, "commands"),
    ...requiredRecord(value, "command_policy"),
    ...validateAgentCommandPolicyRecord(value.command_policy, "command_policy"),
    ...requiredString(value, "verification_workload"),
    ...validateTaskSuccessThreshold(value.success_threshold),
    ...stringArray(value.rollback, "rollback"),
    ...validateTaskProcess(value.process),
    ...validateTaskContextStrategy(value.context_strategy),
  ]
}

export function parseAgentTask(value: unknown): AgentTask {
  const violations = validateAgentTask(value)
  if (violations.length > 0) throw new Error(`invalid agent task: ${violations.join("; ")}`)
  return value as AgentTask
}

export type AgentCommandPurpose = "inspect" | "characterize" | "patch" | "test" | "verify" | "package"
export type AgentCommandCwd = "repo-root" | "output-dir" | "allowed-path"
export type AgentCommandOutputPolicy = "summary-and-artifact" | "full-local"
export type AgentNetworkPolicyMode = "none" | "local-loopback-only" | "allowlist"

export type AgentCommandRule = {
  argv_prefix: string[]
  cwd: AgentCommandCwd
  purpose: AgentCommandPurpose
  output: AgentCommandOutputPolicy
  requires_approval?: boolean
}

export type AgentBlockedCommandRule = {
  argv_prefix: string[]
  reason: string
}

export type AgentCommandPolicy = {
  schema_version: 1
  id: string
  default_action: "deny"
  allowed_paths: string[]
  allowed_commands: AgentCommandRule[]
  blocked_commands: AgentBlockedCommandRule[]
  env: RunnerTargetEnvPolicy
  network: {
    mode: AgentNetworkPolicyMode
    allowlist: string[]
  }
  timeouts: {
    per_command_ms: number
    total_attempt_ms: number
  }
  destructive_operations: "deny" | "harness-owned-output-only"
}

export function createAgentCommandPolicy(input: {
  id: string
  allowed_paths: string[]
  allowed_commands: AgentCommandRule[]
  blocked_commands?: AgentBlockedCommandRule[]
  env?: RunnerTargetEnvPolicy
  network?: AgentCommandPolicy["network"]
  timeouts?: AgentCommandPolicy["timeouts"]
  destructive_operations?: AgentCommandPolicy["destructive_operations"]
}): AgentCommandPolicy {
  return {
    schema_version: 1,
    id: input.id,
    default_action: "deny",
    allowed_paths: input.allowed_paths,
    allowed_commands: input.allowed_commands,
    blocked_commands: input.blocked_commands ?? defaultBlockedCommands(),
    env: input.env ?? {
      mode: "allowlist",
      explicit: {},
      allowlist: ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"],
    },
    network: input.network ?? { mode: "local-loopback-only", allowlist: [] },
    timeouts: input.timeouts ?? { per_command_ms: 120_000, total_attempt_ms: 900_000 },
    destructive_operations: input.destructive_operations ?? "harness-owned-output-only",
  }
}

export type AgentSandboxFilesystemMode = "allowed-paths-only" | "output-dir-only" | "repo"
export type AgentSandboxCleanup = "harness-owned-output-only" | "manual" | "unbounded"

export type AgentSandboxPolicy = {
  schema_version: 1
  id: string
  filesystem: {
    write: AgentSandboxFilesystemMode
    allowed_paths: string[]
  }
  env: RunnerTargetEnvPolicy
  network: {
    mode: AgentNetworkPolicyMode
    allowlist: string[]
  }
  process: {
    isolated: boolean
    max_processes: number
  }
  cleanup: AgentSandboxCleanup
}

export function createAgentSandboxPolicy(input: {
  id: string
  allowed_paths: string[]
  filesystem?: Partial<AgentSandboxPolicy["filesystem"]>
  env?: RunnerTargetEnvPolicy
  network?: AgentSandboxPolicy["network"]
  process?: AgentSandboxPolicy["process"]
  cleanup?: AgentSandboxCleanup
}): AgentSandboxPolicy {
  return {
    schema_version: 1,
    id: input.id,
    filesystem: {
      write: input.filesystem?.write ?? "allowed-paths-only",
      allowed_paths: input.filesystem?.allowed_paths ?? input.allowed_paths,
    },
    env: input.env ?? {
      mode: "allowlist",
      explicit: {},
      allowlist: ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"],
    },
    network: input.network ?? { mode: "local-loopback-only", allowlist: [] },
    process: input.process ?? { isolated: true, max_processes: 16 },
    cleanup: input.cleanup ?? "harness-owned-output-only",
  }
}

export type AgentSourceControlProvider = "local-git" | "github" | "gitlab" | "custom"
export type AgentPatchFormat = "unified-diff" | "git-bundle" | "commit"
export type AgentReviewState = "not-created" | "draft" | "ready" | "merged" | "closed"
export type AgentCheckStatus = "passed" | "failed" | "pending" | "skipped"

export type AgentSourceControlHandoff = {
  schema_version: 1
  provider: AgentSourceControlProvider
  repository: {
    root: string
    remote_url?: string
    default_branch?: string
  }
  base: {
    ref: string
    commit: string
  }
  worktree: {
    branch: string
    path: string
    clean_before: boolean
  }
  patch: {
    path: string
    format: AgentPatchFormat
    changed_files: string[]
  }
  pull_request?: {
    url: string
    number?: number
    draft: boolean
    checks: Array<{ name: string; status: AgentCheckStatus; url?: string }>
  }
  agent_run?: {
    id: string
    agent: AgentAdapterIdentity
    started_at: string
    finished_at?: string
  }
  review_state: AgentReviewState
}

export function createAgentSourceControlHandoff(
  input: Omit<AgentSourceControlHandoff, "schema_version">,
): AgentSourceControlHandoff {
  return {
    schema_version: 1,
    ...input,
  }
}

export type AgentAdapterKind =
  | "codex"
  | "github-copilot"
  | "copilot-cli"
  | "vscode-copilot"
  | "visual-studio-copilot"
  | "opencode"
  | "claude-code"
  | "google-antigravity"
  | "google-jules"
  | "gemini-cli"
  | "cursor"
  | "windsurf-cascade"
  | "cognition-devin"
  | "jetbrains-junie"
  | "amazon-q-developer"
  | "sourcegraph-amp"
  | "replit-agent"
  | "goose"
  | "kiro"
  | "openhands"
  | "augment-code"
  | "kilo-code"
  | "qwen-code"
  | "codebuff"
  | "crush"
  | "hermes-agent"
  | "openclaw"
  | "pi-agent"
  | "ito"
  | "agent-zero"
  | "cline"
  | "aider"
  | "continue"
  | "roo-code"
  | "zed-acp"
  | "xai-grok"
  | "custom"

export type AgentExecutionSurface =
  | "local-cli"
  | "local-ide"
  | "local-desktop"
  | "cloud"
  | "github"
  | "ci"
  | "web"
  | "api"
  | "custom"

export type AgentAdapterSupportLevel = "blocked" | "experimental" | "supported" | "deprecated"
export type AgentAdapterConformanceStatus = "not-run" | "pass" | "fail"

export type AgentAdapterSupportRecord = {
  kind: AgentAdapterKind
  surface?: AgentExecutionSurface
  support_level: AgentAdapterSupportLevel
  autonomous_repair: boolean
  conformance_status: AgentAdapterConformanceStatus
  limitations: string[]
}

export type AgentAdapterIdentity = {
  id: string
  kind: AgentAdapterKind
  name: string
  version?: string
  surface?: AgentExecutionSurface
}

export type AgentRepairAttemptStatus = "accepted" | "rejected" | "inconclusive"

export type AgentRepairAttemptStep = {
  name: AgentTask["process"][number]
  passed: boolean
  summary?: string
  artifacts?: string[]
}

export type AgentVerificationResult = {
  passed: boolean
  metric: string
  before?: number
  after?: number
  summary?: string
  artifacts?: string[]
}

export type AgentLearningObservation = {
  id: string
  time: string
  pack_id: string
  pack_version: string
  finding_id: string
  heuristic_id: string
  playbook_id: string
  actor: "human" | "agent"
  outcome: "accepted" | "rejected" | "inconclusive"
  verification_workload: string
  metric: string
  before?: number
  after?: number
}

export type AgentRepairAttempt = {
  id: string
  status: AgentRepairAttemptStatus
  agent: AgentAdapterIdentity
  command_policy?: AgentCommandPolicy
  sandbox_policy?: AgentSandboxPolicy
  source_control?: AgentSourceControlHandoff
  finding_id: string
  heuristic_id: string
  playbook_id: string
  steps: AgentRepairAttemptStep[]
  changed_files: string[]
  verification?: AgentVerificationResult
  rejection_reasons: string[]
  learning_observation: AgentLearningObservation
}

export type AgentPatchRejectionStage =
  | "pre-patch-policy"
  | "patch-application"
  | "patch-handoff"
  | "post-patch-verification"

export type AgentPatchRejectionArtifact = {
  id: string
  time: string
  attempt_id: string
  status: "rejected" | "inconclusive"
  stage: AgentPatchRejectionStage
  agent: AgentAdapterIdentity
  finding_id: string
  heuristic_id: string
  playbook_id: string
  reasons: string[]
  changed_files: string[]
  declared_changed_files: string[]
  allowed_paths: string[]
  rollback: string[]
  source_control_provider?: AgentSourceControlProvider
  worktree_path?: string
  patch_artifact?: string
}

export type AgentRollbackTrigger = "patch-rejected" | "review-rejected"

export type AgentRollbackArtifact = {
  id: string
  time: string
  attempt_id: string
  trigger: AgentRollbackTrigger
  rollback_required: boolean
  agent: AgentAdapterIdentity
  finding_id: string
  heuristic_id: string
  playbook_id: string
  reasons: string[]
  changed_files: string[]
  allowed_paths: string[]
  rollback: string[]
  source_control_provider?: AgentSourceControlProvider
  worktree_path?: string
  patch_artifact?: string
  review?: {
    decision: "reject"
    reviewer: string
    time: string
    reasons: string[]
  }
}

export function createAgentPatchRejectionArtifact(input: {
  attempt: AgentRepairAttempt
  task: AgentTask
  stage?: AgentPatchRejectionStage
  now?: () => Date
}): AgentPatchRejectionArtifact {
  if (input.attempt.status === "accepted") throw new Error("accepted agent attempts do not need patch rejection artifacts")
  return {
    id: `${input.attempt.id}-patch-rejection`,
    time: input.attempt.learning_observation.time || (input.now ?? (() => new Date()))().toISOString(),
    attempt_id: input.attempt.id,
    status: input.attempt.status,
    stage: input.stage ?? inferAgentPatchRejectionStage(input.attempt.rejection_reasons),
    agent: input.attempt.agent,
    finding_id: input.attempt.finding_id,
    heuristic_id: input.attempt.heuristic_id,
    playbook_id: input.attempt.playbook_id,
    reasons: input.attempt.rejection_reasons,
    changed_files: input.attempt.changed_files,
    declared_changed_files: input.attempt.source_control?.patch.changed_files ?? [],
    allowed_paths: input.task.allowed_paths,
    rollback: input.task.rollback,
    ...(input.attempt.source_control
      ? {
          source_control_provider: input.attempt.source_control.provider,
          worktree_path: input.attempt.source_control.worktree.path,
          patch_artifact: input.attempt.source_control.patch.path,
        }
      : {}),
  }
}

export function validateAgentPatchRejectionArtifact(value: unknown): string[] {
  if (!isRecord(value)) return ["agent patch rejection artifact must be an object"]
  return [
    ...requiredString(value, "id"),
    ...requiredString(value, "time"),
    ...requiredString(value, "attempt_id"),
    ...oneOf(value.status, "status", ["rejected", "inconclusive"]),
    ...oneOf(value.stage, "stage", ["pre-patch-policy", "patch-application", "patch-handoff", "post-patch-verification"]),
    ...requiredRecord(value, "agent"),
    ...validateAgentIdentity(value.agent, "agent"),
    ...requiredString(value, "finding_id"),
    ...requiredString(value, "heuristic_id"),
    ...requiredString(value, "playbook_id"),
    ...requiredArray(value, "reasons"),
    ...requiredArray(value, "changed_files"),
    ...requiredArray(value, "declared_changed_files"),
    ...requiredArray(value, "allowed_paths"),
    ...requiredArray(value, "rollback"),
    ...(Array.isArray(value.reasons) ? stringArray(value.reasons, "reasons") : []),
    ...(Array.isArray(value.changed_files) ? stringArray(value.changed_files, "changed_files") : []),
    ...(Array.isArray(value.declared_changed_files) ? stringArray(value.declared_changed_files, "declared_changed_files") : []),
    ...(Array.isArray(value.allowed_paths) ? stringArray(value.allowed_paths, "allowed_paths") : []),
    ...(Array.isArray(value.rollback) ? stringArray(value.rollback, "rollback") : []),
    ...optionalOneOf(value.source_control_provider, "source_control_provider", ["local-git", "github", "gitlab", "custom"]),
    ...optionalString(value.worktree_path, "worktree_path"),
    ...optionalString(value.patch_artifact, "patch_artifact"),
  ]
}

export function parseAgentPatchRejectionArtifact(value: unknown): AgentPatchRejectionArtifact {
  const violations = validateAgentPatchRejectionArtifact(value)
  if (violations.length > 0) throw new Error(`invalid agent patch rejection artifact: ${violations.join("; ")}`)
  return value as AgentPatchRejectionArtifact
}

export function createAgentRollbackArtifact(input: {
  attempt: AgentRepairAttempt
  task: AgentTask
  trigger: AgentRollbackTrigger
  review?: AgentRollbackArtifact["review"]
  now?: () => Date
}): AgentRollbackArtifact {
  return {
    id: `${input.attempt.id}-rollback`,
    time: input.review?.time ?? input.attempt.learning_observation.time,
    attempt_id: input.attempt.id,
    trigger: input.trigger,
    rollback_required: input.attempt.changed_files.length > 0,
    agent: input.attempt.agent,
    finding_id: input.attempt.finding_id,
    heuristic_id: input.attempt.heuristic_id,
    playbook_id: input.attempt.playbook_id,
    reasons: input.review?.reasons.length ? input.review.reasons : input.attempt.rejection_reasons,
    changed_files: input.attempt.changed_files,
    allowed_paths: input.task.allowed_paths,
    rollback: input.task.rollback,
    ...(input.attempt.source_control
      ? {
          source_control_provider: input.attempt.source_control.provider,
          worktree_path: input.attempt.source_control.worktree.path,
          patch_artifact: input.attempt.source_control.patch.path,
        }
      : {}),
    ...(input.review ? { review: input.review } : {}),
  }
}

export function validateAgentRollbackArtifact(value: unknown): string[] {
  if (!isRecord(value)) return ["agent rollback artifact must be an object"]
  return [
    ...requiredString(value, "id"),
    ...requiredString(value, "time"),
    ...requiredString(value, "attempt_id"),
    ...oneOf(value.trigger, "trigger", ["patch-rejected", "review-rejected"]),
    ...(typeof value.rollback_required === "boolean" ? [] : ["rollback_required must be a boolean"]),
    ...requiredRecord(value, "agent"),
    ...validateAgentIdentity(value.agent, "agent"),
    ...requiredString(value, "finding_id"),
    ...requiredString(value, "heuristic_id"),
    ...requiredString(value, "playbook_id"),
    ...requiredArray(value, "reasons"),
    ...requiredArray(value, "changed_files"),
    ...requiredArray(value, "allowed_paths"),
    ...requiredArray(value, "rollback"),
    ...(Array.isArray(value.reasons) ? stringArray(value.reasons, "reasons") : []),
    ...(Array.isArray(value.changed_files) ? stringArray(value.changed_files, "changed_files") : []),
    ...(Array.isArray(value.allowed_paths) ? stringArray(value.allowed_paths, "allowed_paths") : []),
    ...(Array.isArray(value.rollback) ? stringArray(value.rollback, "rollback") : []),
    ...(Array.isArray(value.rollback) && value.rollback.length === 0 ? ["rollback must contain at least one action"] : []),
    ...optionalOneOf(value.source_control_provider, "source_control_provider", ["local-git", "github", "gitlab", "custom"]),
    ...optionalString(value.worktree_path, "worktree_path"),
    ...optionalString(value.patch_artifact, "patch_artifact"),
    ...validateRollbackReview(value.review),
  ]
}

export function parseAgentRollbackArtifact(value: unknown): AgentRollbackArtifact {
  const violations = validateAgentRollbackArtifact(value)
  if (violations.length > 0) throw new Error(`invalid agent rollback artifact: ${violations.join("; ")}`)
  return value as AgentRollbackArtifact
}

export function validateAgentRepairAttempt(value: unknown): string[] {
  if (!isRecord(value)) return ["agent repair attempt must be an object"]
  return [
    ...requiredString(value, "id"),
    ...oneOf(value.status, "status", ["accepted", "rejected", "inconclusive"]),
    ...requiredRecord(value, "agent"),
    ...requiredString(value, "finding_id"),
    ...requiredString(value, "heuristic_id"),
    ...requiredString(value, "playbook_id"),
    ...requiredArray(value, "steps"),
    ...requiredArray(value, "changed_files"),
    ...requiredArray(value, "rejection_reasons"),
    ...requiredRecord(value, "learning_observation"),
    ...validateAgentIdentity(value.agent, "agent"),
    ...validateAttemptSteps(value.steps),
    ...(Array.isArray(value.changed_files) ? stringArray(value.changed_files, "changed_files") : []),
    ...(Array.isArray(value.rejection_reasons) ? stringArray(value.rejection_reasons, "rejection_reasons") : []),
    ...validateVerificationResult(value.verification, "verification"),
    ...validateLearningObservation(value.learning_observation, value),
    ...validateAgentCommandPolicyRecord(value.command_policy, "command_policy"),
    ...validateAgentSandboxPolicyRecord(value.sandbox_policy, "sandbox_policy"),
    ...validateAgentSourceControlHandoffRecord(value.source_control, value),
  ]
}

export function parseAgentRepairAttempt(value: unknown): AgentRepairAttempt {
  const violations = validateAgentRepairAttempt(value)
  if (violations.length > 0) throw new Error(`invalid agent repair attempt: ${violations.join("; ")}`)
  return value as AgentRepairAttempt
}

function inferAgentPatchRejectionStage(reasons: string[]): AgentPatchRejectionStage {
  const text = reasons.join("\n").toLowerCase()
  if (text.includes("patch changed files")) return "patch-handoff"
  if (text.includes("source-control handoff") || text.includes("sandbox ")) return "pre-patch-policy"
  if (text.includes("outside allowed paths")) return "patch-handoff"
  if (text.includes("required tests") || text.includes("verification")) return "post-patch-verification"
  return "patch-application"
}

function validateRollbackReview(value: unknown) {
  if (value === undefined) return []
  if (!isRecord(value)) return ["review must be an object"]
  return [
    ...oneOf(value.decision, "review.decision", ["reject"]),
    ...requiredString(value, "review.reviewer"),
    ...requiredString(value, "review.time"),
    ...stringArray(value.reasons, "review.reasons"),
  ]
}

export function validateAgentSourceControlHandoff(value: unknown): string[] {
  return validateAgentSourceControlHandoffRecord(value, {}, true)
}

export function parseAgentSourceControlHandoff(value: unknown): AgentSourceControlHandoff {
  const violations = validateAgentSourceControlHandoff(value)
  if (violations.length > 0) throw new Error(`invalid agent source-control handoff: ${violations.join("; ")}`)
  return value as AgentSourceControlHandoff
}

export function validateAgentSandboxPolicy(value: unknown): string[] {
  return validateAgentSandboxPolicyRecord(value, "sandbox_policy", true)
}

export function parseAgentSandboxPolicy(value: unknown): AgentSandboxPolicy {
  const violations = validateAgentSandboxPolicy(value)
  if (violations.length > 0) throw new Error(`invalid agent sandbox policy: ${violations.join("; ")}`)
  return value as AgentSandboxPolicy
}

function defaultBlockedCommands(): AgentBlockedCommandRule[] {
  return [
    { argv_prefix: ["rm", "-rf"], reason: "destructive filesystem operation" },
    { argv_prefix: ["Remove-Item", "-Recurse"], reason: "destructive filesystem operation" },
    { argv_prefix: ["git", "reset", "--hard"], reason: "destructive source-control operation" },
    { argv_prefix: ["git", "clean", "-fdx"], reason: "destructive source-control operation" },
  ]
}

function commandRuleFromString(command: string): AgentCommandRule {
  return {
    argv_prefix: command.trim().split(/\s+/).filter(Boolean),
    cwd: "repo-root",
    purpose: inferCommandPurpose(command),
    output: "summary-and-artifact",
  }
}

function inferCommandPurpose(command: string): AgentCommandPurpose {
  const normalized = command.toLowerCase()
  if (normalized.includes("run verify") || normalized.includes("typecheck")) return "verify"
  if (normalized.includes(" install")) return "patch"
  return "test"
}

function safePolicyId(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "agent-task"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: Record<string, unknown>, key: string) {
  const candidate = recordValue(value, key)
  return typeof candidate === "string" && candidate.length > 0 ? [] : [`${key} is required`]
}

function requiredArray(value: Record<string, unknown>, key: string) {
  return Array.isArray(recordValue(value, key)) ? [] : [`${key} must be an array`]
}

function requiredRecord(value: Record<string, unknown>, key: string) {
  return isRecord(recordValue(value, key)) ? [] : [`${key} must be an object`]
}

function oneOf(value: unknown, key: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${key} must be one of ${options.join(", ")}`]
}

function recordValue(value: Record<string, unknown>, path: string) {
  if (path in value) return value[path]
  const key = path.split(".").at(-1)
  return key ? value[key] : undefined
}

function validateAgentIdentity(value: unknown, path: string) {
  if (value === undefined || value === null) return []
  if (!isRecord(value)) return []
  return [
    ...requiredString(value, `${path}.id`),
    ...oneOf(value.kind, `${path}.kind`, agentAdapterKinds()),
    ...requiredString(value, `${path}.name`),
    ...optionalString(value.version, `${path}.version`),
    ...optionalOneOf(value.surface, `${path}.surface`, agentExecutionSurfaces()),
  ]
}

function validateAttemptSteps(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.flatMap((step, index) => {
    const path = `steps[${index}]`
    if (!isRecord(step)) return [`${path} must be an object`]
    return [
      ...oneOf(step.name, `${path}.name`, ["characterize", "patch", "test", "verify"]),
      ...(typeof step.passed === "boolean" ? [] : [`${path}.passed must be a boolean`]),
      ...optionalString(step.summary, `${path}.summary`),
      ...validateArtifactRefs(step.artifacts, `${path}.artifacts`),
    ]
  })
}

function validateTaskProcess(value: unknown) {
  if (!Array.isArray(value)) return ["process must be an array"]
  const expected = ["characterize", "patch", "test", "verify"]
  return value.length === expected.length && expected.every((step, index) => value[index] === step)
    ? []
    : ["process must be characterize, patch, test, verify"]
}

function validateTaskContextStrategy(value: unknown) {
  if (value === undefined) return []
  if (!isRecord(value)) return ["context_strategy must be an object"]
  return [
    ...(value.schema_version === 1 ? [] : ["context_strategy.schema_version must be 1"]),
    ...oneOf(value.mode, "context_strategy.mode", ["code-mode"]),
    ...oneOf(value.primary_goal, "context_strategy.primary_goal", [
      "minimize-prompt-tokens-with-progressive-disclosure",
    ]),
    ...validateContextLayerArray(value.preferred_context_order, "context_strategy.preferred_context_order"),
    ...stringArray(value.artifact_refs, "context_strategy.artifact_refs"),
    ...validateCommandMatrix(value.handoff_commands, "context_strategy.handoff_commands"),
    ...validateTaskSourceContext(value.source_context),
    ...validateAgentProfileHints(value.agent_profile_hints),
  ]
}

function validateContextLayerArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  const allowed: AgentContextLayer[] = [
    "run-artifacts",
    "source-code",
    "mcp-documentation",
    "documentation",
    "detective-work",
  ]
  return value.every((item) => typeof item === "string" && allowed.includes(item as AgentContextLayer))
    ? []
    : [`${path} must contain known context layers`]
}

function validateCommandMatrix(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((command, index) => stringArray(command, `${path}[${index}]`))
}

function validateTaskSourceContext(value: unknown) {
  if (!isRecord(value)) return ["context_strategy.source_context must be an object"]
  return [
    ...oneOf(value.source_acquisition, "context_strategy.source_context.source_acquisition", [
      "plan-only-until-explicitly-requested",
    ]),
    ...oneOf(value.mcp_documentation, "context_strategy.source_context.mcp_documentation", ["declared-context-only"]),
    ...oneOf(value.documentation, "context_strategy.source_context.documentation", ["declared-context-only"]),
    ...oneOf(value.detective_work, "context_strategy.source_context.detective_work", [
      "planned-only-requires-explicit-followup",
    ]),
  ]
}

function validateAgentProfileHints(value: unknown) {
  if (!Array.isArray(value)) return ["context_strategy.agent_profile_hints must be an array"]
  const allowed = ["local-json-code-mode", "mcp-read-only-client", "filesystem-artifact-reader", "low-context-summary"]
  return value.flatMap((hint, index) => {
    const path = `context_strategy.agent_profile_hints[${index}]`
    if (!isRecord(hint)) return [`${path} must be an object`]
    return [...oneOf(hint.id, `${path}.id`, allowed), ...requiredString(hint, `${path}.use_when`)]
  })
}

function validateTaskSuccessThreshold(value: unknown) {
  if (!isRecord(value)) return ["success_threshold must be an object"]
  return [...requiredString(value, "success_threshold.metric"), ...finiteNumber(value.max, "success_threshold.max")]
}

function validateVerificationResult(value: unknown, path: string) {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...(typeof value.passed === "boolean" ? [] : [`${path}.passed must be a boolean`]),
    ...requiredString(value, `${path}.metric`),
    ...optionalNumber(value.before, `${path}.before`),
    ...optionalNumber(value.after, `${path}.after`),
    ...optionalString(value.summary, `${path}.summary`),
    ...validateArtifactRefs(value.artifacts, `${path}.artifacts`),
  ]
}

function validateLearningObservation(value: unknown, attempt: Record<string, unknown>) {
  if (value === undefined || value === null) return []
  if (!isRecord(value)) return []
  return [
    ...requiredString(value, "learning_observation.id"),
    ...requiredString(value, "learning_observation.time"),
    ...requiredString(value, "learning_observation.pack_id"),
    ...requiredString(value, "learning_observation.pack_version"),
    ...requiredString(value, "learning_observation.finding_id"),
    ...requiredString(value, "learning_observation.heuristic_id"),
    ...requiredString(value, "learning_observation.playbook_id"),
    ...oneOf(value.actor, "learning_observation.actor", ["human", "agent"]),
    ...oneOf(value.outcome, "learning_observation.outcome", ["accepted", "rejected", "inconclusive"]),
    ...(typeof value.outcome === "string" && typeof attempt.status === "string" && value.outcome !== attempt.status
      ? ["learning_observation.outcome must match status"]
      : []),
    ...sameString(value.finding_id, attempt.finding_id, "learning_observation.finding_id must match finding_id"),
    ...sameString(value.heuristic_id, attempt.heuristic_id, "learning_observation.heuristic_id must match heuristic_id"),
    ...sameString(value.playbook_id, attempt.playbook_id, "learning_observation.playbook_id must match playbook_id"),
    ...requiredString(value, "learning_observation.verification_workload"),
    ...requiredString(value, "learning_observation.metric"),
    ...optionalNumber(value.before, "learning_observation.before"),
    ...optionalNumber(value.after, "learning_observation.after"),
  ]
}

function validateAgentCommandPolicyRecord(value: unknown, path: string) {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...(value.schema_version === 1 ? [] : [`${path}.schema_version must be 1`]),
    ...requiredString(value, `${path}.id`),
    ...oneOf(value.default_action, `${path}.default_action`, ["deny"]),
    ...stringArray(value.allowed_paths, `${path}.allowed_paths`),
    ...validateCommandRules(value.allowed_commands, `${path}.allowed_commands`),
    ...validateBlockedCommandRules(value.blocked_commands, `${path}.blocked_commands`),
    ...validateEnvPolicy(value.env, `${path}.env`),
    ...validateNetworkPolicy(value.network, `${path}.network`),
    ...validateTimeouts(value.timeouts, `${path}.timeouts`),
    ...oneOf(value.destructive_operations, `${path}.destructive_operations`, ["deny", "harness-owned-output-only"]),
  ]
}

function validateCommandRules(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((rule, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(rule)) return [`${itemPath} must be an object`]
    return [
      ...stringArray(rule.argv_prefix, `${itemPath}.argv_prefix`),
      ...oneOf(rule.cwd, `${itemPath}.cwd`, ["repo-root", "output-dir", "allowed-path"]),
      ...oneOf(rule.purpose, `${itemPath}.purpose`, ["inspect", "characterize", "patch", "test", "verify", "package"]),
      ...oneOf(rule.output, `${itemPath}.output`, ["summary-and-artifact", "full-local"]),
      ...(rule.requires_approval === undefined || typeof rule.requires_approval === "boolean"
        ? []
        : [`${itemPath}.requires_approval must be a boolean`]),
    ]
  })
}

function validateBlockedCommandRules(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((rule, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(rule)) return [`${itemPath} must be an object`]
    return [...stringArray(rule.argv_prefix, `${itemPath}.argv_prefix`), ...requiredString(rule, `${itemPath}.reason`)]
  })
}

function validateAgentSandboxPolicyRecord(value: unknown, path: string, required = false) {
  if (value === undefined && required) return [`${path} must be an object`]
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...(value.schema_version === 1 ? [] : [`${path}.schema_version must be 1`]),
    ...requiredString(value, `${path}.id`),
    ...validateSandboxFilesystem(value.filesystem, `${path}.filesystem`),
    ...validateEnvPolicy(value.env, `${path}.env`),
    ...validateNetworkPolicy(value.network, `${path}.network`),
    ...validateSandboxProcess(value.process, `${path}.process`),
    ...oneOf(value.cleanup, `${path}.cleanup`, ["harness-owned-output-only", "manual", "unbounded"]),
  ]
}

function validateSandboxFilesystem(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...oneOf(value.write, `${path}.write`, ["allowed-paths-only", "output-dir-only", "repo"]),
    ...stringArray(value.allowed_paths, `${path}.allowed_paths`),
  ]
}

function validateSandboxProcess(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...(typeof value.isolated === "boolean" ? [] : [`${path}.isolated must be a boolean`]),
    ...positiveNumber(value.max_processes, `${path}.max_processes`),
  ]
}

function validateAgentSourceControlHandoffRecord(value: unknown, attempt: Record<string, unknown>, required = false) {
  if (value === undefined && required) return ["source_control must be an object"]
  if (value === undefined) return []
  if (!isRecord(value)) return ["source_control must be an object"]
  const patch = isRecord(value.patch) ? value.patch : undefined
  return [
    ...(value.schema_version === undefined || value.schema_version === 1 ? [] : ["source_control.schema_version must be 1"]),
    ...oneOf(value.provider, "source_control.provider", ["local-git", "github", "gitlab", "custom"]),
    ...validateRepository(value.repository, "source_control.repository"),
    ...validateSourceRef(value.base, "source_control.base"),
    ...validateWorktree(value.worktree, "source_control.worktree"),
    ...validatePatch(patch, "source_control.patch"),
    ...(patch && Array.isArray(patch.changed_files) && Array.isArray(attempt.changed_files)
      ? sameStringSet(patch.changed_files, attempt.changed_files)
        ? []
        : ["source_control.patch.changed_files must match changed_files"]
      : []),
    ...validatePullRequest(value.pull_request, "source_control.pull_request"),
    ...validateAgentRun(value.agent_run, "source_control.agent_run"),
    ...oneOf(value.review_state, "source_control.review_state", ["not-created", "draft", "ready", "merged", "closed"]),
  ]
}

function validateRepository(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.root`),
    ...optionalString(value.remote_url, `${path}.remote_url`),
    ...optionalString(value.default_branch, `${path}.default_branch`),
  ]
}

function validateSourceRef(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [...requiredString(value, `${path}.ref`), ...requiredString(value, `${path}.commit`)]
}

function validateWorktree(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.branch`),
    ...requiredString(value, `${path}.path`),
    ...(typeof value.clean_before === "boolean" ? [] : [`${path}.clean_before must be a boolean`]),
  ]
}

function validatePatch(value: Record<string, unknown> | undefined, path: string) {
  if (!value) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.path`),
    ...oneOf(value.format, `${path}.format`, ["unified-diff", "git-bundle", "commit"]),
    ...stringArray(value.changed_files, `${path}.changed_files`),
  ]
}

function validatePullRequest(value: unknown, path: string) {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.url`),
    ...(value.number === undefined || typeof value.number === "number" ? [] : [`${path}.number must be a number`]),
    ...(typeof value.draft === "boolean" ? [] : [`${path}.draft must be a boolean`]),
    ...validateChecks(value.checks, `${path}.checks`),
  ]
}

function validateChecks(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((check, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(check)) return [`${itemPath} must be an object`]
    return [
      ...requiredString(check, `${itemPath}.name`),
      ...oneOf(check.status, `${itemPath}.status`, ["passed", "failed", "pending", "skipped"]),
      ...optionalString(check.url, `${itemPath}.url`),
    ]
  })
}

function validateAgentRun(value: unknown, path: string) {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredString(value, `${path}.id`),
    ...validateAgentIdentity(value.agent, `${path}.agent`),
    ...requiredString(value, `${path}.started_at`),
    ...optionalString(value.finished_at, `${path}.finished_at`),
  ]
}

function validateEnvPolicy(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...oneOf(value.mode, `${path}.mode`, ["explicit", "allowlist", "inherit"]),
    ...stringRecord(value.explicit, `${path}.explicit`),
    ...stringArray(value.allowlist, `${path}.allowlist`),
  ]
}

function validateNetworkPolicy(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [...oneOf(value.mode, `${path}.mode`, ["none", "local-loopback-only", "allowlist"]), ...stringArray(value.allowlist, `${path}.allowlist`)]
}

function validateTimeouts(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...positiveNumber(value.per_command_ms, `${path}.per_command_ms`),
    ...positiveNumber(value.total_attempt_ms, `${path}.total_attempt_ms`),
  ]
}

function stringArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((item) => typeof item === "string") ? [] : [`${path} must contain strings`]
}

function optionalStringArray(value: unknown, path: string) {
  if (value === undefined) return []
  return stringArray(value, path)
}

function validateArtifactRefs(value: unknown, path: string) {
  const shape = optionalStringArray(value, path)
  if (shape.length > 0 || value === undefined) return shape
  return (value as string[]).every(isSafeArtifactRef) ? [] : [`${path} must contain safe relative artifact paths`]
}

function isSafeArtifactRef(value: string) {
  const normalized = value.replace(/\\/g, "/")
  if (!normalized.trim()) return false
  if (normalized.startsWith("/") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) return false
  return !normalized.split("/").some((part) => part === "..")
}

function stringRecord(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return Object.values(value).every((item) => typeof item === "string") ? [] : [`${path} must contain string values`]
}

function optionalString(value: unknown, path: string) {
  if (value === undefined) return []
  return typeof value === "string" ? [] : [`${path} must be a string`]
}

function optionalNumber(value: unknown, path: string) {
  if (value === undefined) return []
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${path} must be a number`]
}

function positiveNumber(value: unknown, path: string) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? [] : [`${path} must be a positive number`]
}

function validateMeasuredFacts(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((fact, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(fact)) return [`${itemPath} must be an object`]
    return [
      ...requiredString(fact, `${itemPath}.metric`),
      ...optionalNumber(fact.before, `${itemPath}.before`),
      ...optionalNumber(fact.after, `${itemPath}.after`),
      ...optionalString(fact.unit, `${itemPath}.unit`),
    ]
  })
}

function validateConfidenceRecords(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((record, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(record)) return [`${itemPath} must be an object`]
    return [...requiredString(record, `${itemPath}.id`), ...finiteNumber(record.confidence, `${itemPath}.confidence`)]
  })
}

function validateRepairs(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((repair, index) => {
    const itemPath = `${path}[${index}]`
    if (!isRecord(repair)) return [`${itemPath} must be an object`]
    return [...requiredString(repair, `${itemPath}.id`), ...oneOf(repair.risk, `${itemPath}.risk`, ["low", "medium", "high"])]
  })
}

function validateEvidenceVerification(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [...requiredString(value, `${path}.workload`), ...finiteNumber(value.minimum_improvement_ratio, `${path}.minimum_improvement_ratio`)]
}

function validateEvidenceOutcome(value: unknown, path: string) {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...(typeof value.accepted === "boolean" ? [] : [`${path}.accepted must be a boolean`]),
    ...optionalNumber(value.metric_delta, `${path}.metric_delta`),
    ...optionalString(value.reason, `${path}.reason`),
  ]
}

function finiteNumber(value: unknown, path: string) {
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${path} must be a number`]
}

function optionalOneOf(value: unknown, path: string, options: string[]) {
  if (value === undefined) return []
  return oneOf(value, path, options)
}

function sameString(left: unknown, right: unknown, message: string) {
  if (typeof left !== "string" || typeof right !== "string") return []
  return left === right ? [] : [message]
}

function sameStringSet(left: unknown[], right: unknown[]) {
  if (!left.every((item) => typeof item === "string") || !right.every((item) => typeof item === "string")) return false
  const leftSet = new Set(left)
  const rightSet = new Set(right)
  return leftSet.size === rightSet.size && [...leftSet].every((item) => rightSet.has(item))
}

function agentAdapterKinds() {
  return [
    "codex",
    "github-copilot",
    "copilot-cli",
    "vscode-copilot",
    "visual-studio-copilot",
    "opencode",
    "claude-code",
    "google-antigravity",
    "google-jules",
    "gemini-cli",
    "cursor",
    "windsurf-cascade",
    "cognition-devin",
    "jetbrains-junie",
    "amazon-q-developer",
    "sourcegraph-amp",
    "replit-agent",
    "goose",
    "kiro",
    "openhands",
    "augment-code",
    "kilo-code",
    "qwen-code",
    "codebuff",
    "crush",
    "hermes-agent",
    "openclaw",
    "pi-agent",
    "ito",
    "agent-zero",
    "cline",
    "aider",
    "continue",
    "roo-code",
    "zed-acp",
    "xai-grok",
    "custom",
  ]
}

function agentExecutionSurfaces() {
  return ["local-cli", "local-ide", "local-desktop", "cloud", "github", "ci", "web", "api", "custom"]
}
