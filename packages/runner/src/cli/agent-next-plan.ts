import { readFile } from "node:fs/promises"
import { isAbsolute, join, relative, resolve } from "node:path"
import { createCoverageLedgerRollup } from "./coverage-ledger-rollup.ts"
import {
  createAgentSandboxPolicy,
  createAgentSourceControlHandoff,
  type AgentAdapterIdentity,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
  type AgentTask,
  type EvidenceRecord,
  type RunnerTargetEnvPolicy,
} from "../contracts/index.ts"
import {
  createAgentCodeModePacket,
  type AgentCodeModePacket,
  type AgentCodeModeToolScript,
} from "./agent-code-mode-packet.ts"
import { callLocalAgentToolScript, type LocalAgentToolScriptResult } from "./agent-tool-gateway.ts"
import { orientLocalAgent, type AgentOrientationReport } from "./agent-orientation.ts"

type AgentPlanStatus = "ready" | "blocked" | "no-action" | "coverage-followup"
type AgentOrientationAction = AgentOrientationReport["next_action"]

type TaskListResult = {
  tasks: AgentTask[]
}

type EvidenceListResult = {
  evidence: EvidenceRecord[]
}

type RunContextResult = {
  summary: {
    repo_dir?: string
  }
}

type AgentPlanInputs = {
  task?: AgentTask
  evidence?: EvidenceRecord
  repoRoot: string
}

type WholeAppCoverageFollowup = {
  schema_version: 1
  status: "next-probe-ready" | "gaps-require-planning"
  artifact: "coverage-ledger.json"
  completed_workloads: string[]
  coverage_rollup: ReturnType<typeof createCoverageLedgerRollup>
  pending_workloads: Array<{
    workflow_id: string
    surface_id: string
    reason: string
    runnable_without_prior_artifacts: boolean
  }>
  next_workload?: {
    workflow_id: string
    surface_id: string
    reason: string
  }
  skipped_surfaces: unknown[]
  blind_spots: unknown[]
}

type DraftAgentAttemptRequestBase = {
  schema_version: 1
  attempt_id?: string
  evidence: EvidenceRecord
  evidence_paths: string[]
  adapter: AgentAdapterIdentity
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
}

type DraftScriptedAgentAttemptRequest = DraftAgentAttemptRequestBase & {
  adapter_mode: "scripted"
  script: {
    characterize: { passed: false; summary: string }
    patch: { passed: false; applied: false; changed_files: string[]; summary: string }
    test: { passed: false; summary: string }
    verify: { passed: false; metric: string; after: number; summary: string }
  }
}

type DraftPrePatchCharacterizationProof = {
  schema_version: 1
  status: "replace-after-stable-characterization"
  finding_id: string
  metric: string
  repetitions: 0
  evidence_refs: string[]
  observed: {
    same_finding: false
    above_success_threshold: false
    scope_stable: false
  }
}

type DraftCommandAgentAttemptRequest = DraftAgentAttemptRequestBase & {
  adapter_mode: "command"
  pre_patch_characterization: DraftPrePatchCharacterizationProof
  command: {
    command: string
    args: string[]
    cwd: string
    timeout_ms: number
  }
}

type AgentCharacterizationGate = {
  schema_version: 1
  status: "required-before-patch"
  purpose: "reproduce-and-scope-performance-finding"
  finding_id: string
  metric: string
  minimum_repetitions: 2
  required_artifacts: string[]
  workflow: Array<{
    id: "prepare-repeat" | "repeat-workload" | "decide-stability"
    mode: "read-only" | "run"
    instruction: string
  }>
  decision_policy: {
    patch_allowed_only_after: "stable-characterization"
    stable_if: string[]
    inconclusive_if: string[]
    record_unstable_as: "inconclusive-agent-attempt"
  }
}

type AgentProviderGate = {
  schema_version: 1
  status: "not-evaluated"
  provider_execution: false
  autonomous_repair_default: false
  support_catalog: {
    path: string
    required_for_supported_provider: true
  }
  review_handoff: {
    required_after_adapter_readiness: true
    attempt_id_sources: string[]
    attempts_artifact: "agent-attempts.jsonl"
    reviews_artifact: "agent-reviews.jsonl"
    review_command: string[]
  }
  required_before_command_provider: string[]
  commands: string[][]
}

export type AgentNextPlanReport = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-next-plan"
  output_dir: string
  status: AgentPlanStatus
  reason?: string
  autonomy: {
    autonomous_repair_enabled: false
    real_protocol_support: false
    execution_mode: "external-agent-handoff"
    max_mutation_scope: "source-control-gated"
  }
  selected_finding?: {
    finding_id: string
    evidence_ref: string
    diagnosis: {
      cause_id: string
      playbook_id: string
    }
  }
  task?: {
    process: AgentTask["process"]
    allowed_paths: string[]
    required_tests: string[]
    commands: string[]
    verification_workload: string
    success_threshold: AgentTask["success_threshold"]
    rollback: string[]
    command_policy: {
      allowed_command_prefixes: string[][]
      network: AgentTask["command_policy"]["network"]
      timeouts: AgentTask["command_policy"]["timeouts"]
      destructive_operations: AgentTask["command_policy"]["destructive_operations"]
    }
  }
  characterization_gate?: AgentCharacterizationGate
  provider_gate?: AgentProviderGate
  workflow: Array<{
    id: "preflight" | "inspect" | "attempt" | "verify-record" | "run-next-probe"
    command: string[]
    mode: "read-only" | "run"
    requires?: string[]
  }>
  read_only_tool_script: AgentCodeModeToolScript
  code_mode_packet: AgentCodeModePacket
  coverage_followup?: WholeAppCoverageFollowup
  attempt_request_requirements?: {
    schema_version: 1
    adapter_mode: ["scripted", "command"]
    required_fields: string[]
    scripted_required_fields: string[]
    command_required_fields: string[]
    notes: string[]
  }
  attempt_request_template?: {
    schema_version: 1
    status: "draft"
    local_only: true
    share_policy: "review-before-sharing"
    placeholder_fields: string[]
    notes: string[]
    scripted_request: DraftScriptedAgentAttemptRequest
    command_request?: DraftCommandAgentAttemptRequest
    command_request_unavailable?: {
      reason: string
    }
  }
}

export async function planNextAgentWorkflow(outputDirValue: string): Promise<AgentNextPlanReport> {
  if (!outputDirValue.trim()) throw new Error("missing output directory")
  const outputDir = resolve(outputDirValue)
  const orientation = await orientLocalAgent(outputDir)
  if (orientation.next_action.kind !== "prepare-bounded-attempt") {
    const coverageFollowup = await readWholeAppCoverageFollowup(outputDir)
    if (coverageFollowup) return coverageFollowupPlan(outputDir, coverageFollowup)
    return noActionPlan(outputDir, orientation.next_action.reason)
  }

  const inputs = await readPlanInputs(outputDir, orientation.next_action.finding_id)
  const task = inputs.task
  if (!task) return blockedPlan(outputDir, orientation.next_action)
  if (!inputs.evidence) throw new Error(`agent plan could not read evidence for ${orientation.next_action.finding_id}`)
  const toolScript = readOnlyToolScript(outputDir, orientation.next_action.finding_id)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-next-plan",
    output_dir: outputDir,
    status: "ready",
    autonomy: autonomy(),
    selected_finding: {
      finding_id: orientation.next_action.finding_id,
      evidence_ref: orientation.next_action.evidence_ref,
      diagnosis: orientation.next_action.diagnosis,
    },
    task: taskPlan(task),
    characterization_gate: characterizationGate({ task, evidence: inputs.evidence }),
    provider_gate: providerGate(outputDir),
    workflow: readyWorkflow(outputDir),
    read_only_tool_script: toolScript,
    code_mode_packet: createAgentCodeModePacket({
      output_dir: outputDir,
      read_only_tool_script: toolScript,
      task,
    }),
    attempt_request_requirements: attemptRequestRequirements(),
    attempt_request_template: attemptRequestTemplate({
      task,
      evidence: inputs.evidence,
      repoRoot: inputs.repoRoot,
    }),
  }
}

function blockedPlan(
  outputDir: string,
  action: Extract<AgentOrientationAction, { kind: "prepare-bounded-attempt" }>,
): AgentNextPlanReport {
  const toolScript = readOnlyToolScript(outputDir, action.finding_id)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-next-plan",
    output_dir: outputDir,
    status: "blocked",
    reason: `No bounded agent task is available for ${action.finding_id}.`,
    autonomy: autonomy(),
    selected_finding: {
      finding_id: action.finding_id,
      evidence_ref: action.evidence_ref,
      diagnosis: action.diagnosis,
    },
    workflow: [
      {
        id: "inspect",
        command: ["performance-lab", "agent", "tasks", outputDir],
        mode: "read-only",
      },
    ],
    read_only_tool_script: toolScript,
    code_mode_packet: createAgentCodeModePacket({
      output_dir: outputDir,
      read_only_tool_script: toolScript,
    }),
  }
}

function noActionPlan(outputDir: string, reason: string): AgentNextPlanReport {
  const toolScript = readOnlyToolScript(outputDir)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-next-plan",
    output_dir: outputDir,
    status: "no-action",
    reason,
    autonomy: autonomy(),
    workflow: [
      {
        id: "inspect",
        command: ["performance-lab", "agent", "orient", outputDir],
        mode: "read-only",
      },
    ],
    read_only_tool_script: toolScript,
    code_mode_packet: createAgentCodeModePacket({
      output_dir: outputDir,
      read_only_tool_script: toolScript,
    }),
  }
}

function coverageFollowupPlan(outputDir: string, followup: WholeAppCoverageFollowup): AgentNextPlanReport {
  const toolScript = readOnlyToolScript(outputDir)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-next-plan",
    output_dir: outputDir,
    status: "coverage-followup",
    reason: "Whole-app coverage ledger has planned work or blind spots remaining.",
    autonomy: autonomy(),
    workflow: [
      {
        id: "inspect",
        command: ["performance-lab", "agent", "orient", outputDir],
        mode: "read-only",
      },
      ...(followup.next_workload
        ? [
            {
              id: "run-next-probe" as const,
              command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
              mode: "run" as const,
              requires: [`target_config_for_${followup.next_workload.workflow_id}`, "human-explicit-execution"],
            },
          ]
        : []),
    ],
    read_only_tool_script: toolScript,
    code_mode_packet: createAgentCodeModePacket({
      output_dir: outputDir,
      read_only_tool_script: toolScript,
    }),
    coverage_followup: followup,
  }
}

async function readPlanInputs(outputDir: string, findingId: string): Promise<AgentPlanInputs> {
  const script = await callLocalAgentToolScript({
    schema_version: 1,
    output_dir: outputDir,
    max_mutation_scope: "read-only",
    calls: [
      { id: "evidence", name: "readEvidence", request: { finding_id: findingId } },
      { id: "tasks", name: "listAgentTasks", request: {} },
      { id: "context", name: "readRunContext", request: {} },
    ],
  })
  const result = readToolScriptResult(script)
  const evidence = readEvidenceList(callResult(result, "evidence"))
  const tasks = readTaskList(callResult(result, "tasks"))
  const context = readRunContext(callResult(result, "context"))
  const candidateEvidence = evidence.filter((entry) => entry.finding_id === findingId)
  const candidateTasks = tasks.filter((task) => task.finding_id === findingId)
  const selectedEvidence = selectPlanEvidence(candidateEvidence, candidateTasks)
  return {
    task: selectPlanTask(candidateTasks, selectedEvidence),
    evidence: selectedEvidence,
    repoRoot:
      (await readManifestSourceRoot(outputDir)) ??
      (context.summary.repo_dir ? resolve(context.summary.repo_dir) : outputDir),
  }
}

function taskPlan(task: AgentTask): AgentNextPlanReport["task"] {
  return {
    process: task.process,
    allowed_paths: task.allowed_paths,
    required_tests: task.required_tests,
    commands: task.commands,
    verification_workload: task.verification_workload,
    success_threshold: task.success_threshold,
    rollback: task.rollback,
    command_policy: {
      allowed_command_prefixes: task.command_policy.allowed_commands.map((command) => command.argv_prefix),
      network: task.command_policy.network,
      timeouts: task.command_policy.timeouts,
      destructive_operations: task.command_policy.destructive_operations,
    },
  }
}

function selectPlanEvidence(evidence: EvidenceRecord[], tasks: AgentTask[]): EvidenceRecord | undefined {
  const metric = tasks[0]?.success_threshold.metric
  return evidence.toSorted((a, b) => evidenceScore(b, metric) - evidenceScore(a, metric))[0]
}

function selectPlanTask(tasks: AgentTask[], evidence: EvidenceRecord | undefined): AgentTask | undefined {
  const evidenceMetrics = new Set(evidence?.measured_facts.map((fact) => fact.metric) ?? [])
  const matchingTasks = evidence ? tasks.filter((task) => evidenceMetrics.has(task.success_threshold.metric)) : tasks
  const candidates = matchingTasks.length > 0 ? matchingTasks : tasks
  return candidates.toSorted((a, b) => b.success_threshold.max - a.success_threshold.max)[0]
}

function evidenceScore(evidence: EvidenceRecord, metric: string | undefined) {
  if (metric) {
    const fact = evidence.measured_facts.find((fact) => fact.metric === metric)
    if (typeof fact?.after === "number") return fact.after
    if (typeof fact?.before === "number") return fact.before
  }
  return Math.max(
    0,
    ...evidence.measured_facts.flatMap((fact) =>
      [fact.after, fact.before].filter((value): value is number => typeof value === "number"),
    ),
  )
}

function characterizationGate(input: { task: AgentTask; evidence: EvidenceRecord }): AgentCharacterizationGate {
  const metric = input.task.success_threshold.metric
  return {
    schema_version: 1,
    status: "required-before-patch",
    purpose: "reproduce-and-scope-performance-finding",
    finding_id: input.task.finding_id,
    metric,
    minimum_repetitions: 2,
    required_artifacts: characterizationArtifacts(input),
    workflow: [
      {
        id: "prepare-repeat",
        mode: "read-only",
        instruction: "Inspect the selected evidence and original run context before repeating the workload.",
      },
      {
        id: "repeat-workload",
        mode: "run",
        instruction:
          "Run the same workload or target config at least 2 times without applying patches or enabling providers.",
      },
      {
        id: "decide-stability",
        mode: "read-only",
        instruction: "Compare repeat run evidence before constructing any patch attempt request.",
      },
    ],
    decision_policy: {
      patch_allowed_only_after: "stable-characterization",
      stable_if: [
        "same finding_id appears in at least 2 runs",
        `${metric} remains above the task success threshold`,
        "dominant process/source label remains the same when present",
      ],
      inconclusive_if: [
        "finding disappears in repeat runs",
        "metric falls at or below the task success threshold before patching",
        "metric or process/source label moves between runs",
        "required repeat artifacts are missing or incomplete",
      ],
      record_unstable_as: "inconclusive-agent-attempt",
    },
  }
}

function characterizationArtifacts(input: { task: AgentTask; evidence: EvidenceRecord }): string[] {
  const artifacts = ["summary.json", "evidence.jsonl", "agent-tasks.jsonl"]
  const surface = characterizationSurface(input)
  if (isMemorySurface(surface)) artifacts.push("samples.jsonl")
  if (isSpeedSurface(surface)) artifacts.push("measurements.jsonl")
  return artifacts
}

function providerGate(outputDir: string): AgentProviderGate {
  const supportCatalogPath = join(outputDir, "agent-adapter-support.json")
  return {
    schema_version: 1,
    status: "not-evaluated",
    provider_execution: false,
    autonomous_repair_default: false,
    support_catalog: {
      path: supportCatalogPath,
      required_for_supported_provider: true,
    },
    review_handoff: {
      required_after_adapter_readiness: true,
      attempt_id_sources: ["conformance_attempts[].id", "smoke_attempts[].id"],
      attempts_artifact: "agent-attempts.jsonl",
      reviews_artifact: "agent-reviews.jsonl",
      review_command: [
        "performance-lab",
        "agent",
        "review-attempt-id",
        outputDir,
        "<attempt-id>",
        "--decision",
        "<decision>",
      ],
    },
    required_before_command_provider: [
      "host must set PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST for the provider argv prefix",
      "agent run-attempt command adapters must be invoked with --support-catalog <agent-adapter-support.json>",
      "agent adapter-readiness must pass conformance plus success and failure-mode smoke",
      "support catalog conformance refs must be backed by sibling agent-attempts.jsonl",
      "support catalog smoke refs must be backed by sibling agent-attempts.jsonl",
      "support catalog conformance and smoke attempts must have accepted reviews in sibling agent-reviews.jsonl",
      "agent release-gate with the support catalog must keep autonomous repair default off",
    ],
    commands: [
      ["performance-lab", "agent", "adapter-readiness", outputDir, "<readiness-request-json-file>"],
      [
        "performance-lab",
        "agent",
        "run-attempt",
        outputDir,
        "<attempt-request-json-file>",
        "--support-catalog",
        supportCatalogPath,
      ],
      ["performance-lab", "agent", "attempts", outputDir],
      ["performance-lab", "agent", "review-attempt-id", outputDir, "<attempt-id>", "--decision", "<decision>"],
      ["performance-lab", "agent", "release-gate", "--support-catalog", supportCatalogPath],
    ],
  }
}

function characterizationSurface(input: { task: AgentTask; evidence: EvidenceRecord }) {
  return [
    input.task.finding_id,
    input.task.success_threshold.metric,
    ...input.evidence.measured_facts.map((fact) => `${fact.metric} ${fact.unit ?? ""}`),
    ...input.evidence.symptoms.map((symptom) => symptom.id),
  ]
    .join(" ")
    .toLowerCase()
}

function isMemorySurface(surface: string) {
  return /\b(memory|rss|heap)\b/.test(surface) || surface.includes("delta_rss") || surface.includes("rss_")
}

function isSpeedSurface(surface: string) {
  return (
    /\b(speed|duration|latency|timing|startup|p50|p75|p90|p95|p99)\b/.test(surface) ||
    surface.includes("_ms") ||
    surface.includes(" ms")
  )
}

function readyWorkflow(outputDir: string): AgentNextPlanReport["workflow"] {
  return [
    {
      id: "preflight",
      command: ["performance-lab", "agent", "preflight", "<repo-root>"],
      mode: "read-only",
    },
    {
      id: "inspect",
      command: ["performance-lab", "agent", "call-tools", "<read-only-script-json-file>"],
      mode: "read-only",
    },
    {
      id: "attempt",
      command: [
        "performance-lab",
        "agent",
        "run-attempt",
        outputDir,
        "<attempt-request-json-file>",
        "--support-catalog",
        join(outputDir, "agent-adapter-support.json"),
      ],
      mode: "run",
      requires: [
        "source_control",
        "sandbox_policy",
        "adapter",
        "scripted-or-host-allowlisted-command-adapter",
        "reviewed-support-catalog-for-command-adapter",
      ],
    },
    {
      id: "verify-record",
      command: ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
      mode: "read-only",
    },
  ]
}

function readOnlyToolScript(outputDir: string, findingId?: string): AgentNextPlanReport["read_only_tool_script"] {
  return {
    schema_version: 1,
    output_dir: outputDir,
    max_mutation_scope: "read-only",
    calls: [
      { id: "run", name: "listRuns", request: {} },
      { id: "events", name: "listRunEvents", request: { limit: 20 } },
      ...(findingId
        ? [{ id: "evidence", name: "readEvidence", request: { finding_id: findingId } }]
        : [{ id: "context", name: "readRunContext", request: {} }]),
      { id: "tasks", name: "listAgentTasks", request: {} },
      { id: "attempts", name: "listAgentAttempts", request: {} },
      { id: "baseline", name: "compareBaseline", request: {} },
    ],
  }
}

function attemptRequestRequirements(): AgentNextPlanReport["attempt_request_requirements"] {
  return {
    schema_version: 1,
    adapter_mode: ["scripted", "command"],
    required_fields: ["evidence", "evidence_paths", "adapter", "source_control", "sandbox_policy"],
    scripted_required_fields: ["script.characterize", "script.patch", "script.test", "script.verify"],
    command_required_fields: ["command", "pre_patch_characterization", "run-attempt --support-catalog CLI argument"],
    notes: [
      "request JSON must not authorize its own provider command",
      "command adapters require a host allowlist",
      "command adapters require a reviewed support catalog supplied as a CLI argument",
      "command adapters require stable pre-patch characterization proof",
      "pre_patch_characterization.evidence_refs must resolve to local repeat evidence records",
      "patch writes must stay inside allowed_paths",
    ],
  }
}

function attemptRequestTemplate(input: {
  task: AgentTask
  evidence: EvidenceRecord
  repoRoot: string
}): NonNullable<AgentNextPlanReport["attempt_request_template"]> {
  const adapter = draftAdapter()
  const source_control = draftSourceControl(input.task, input.repoRoot)
  const sandbox_policy = createAgentSandboxPolicy({
    id: `sandbox-${safeId(input.task.finding_id)}`,
    allowed_paths: input.task.allowed_paths,
    env: redactExplicitEnvValues(input.task.command_policy.env),
    network: input.task.command_policy.network,
    cleanup: "harness-owned-output-only",
  })
  const evidence_paths = input.task.evidence_paths.length > 0 ? input.task.evidence_paths : ["evidence.jsonl"]
  const changed_files = source_control.patch.changed_files
  const base = {
    schema_version: 1 as const,
    evidence: input.evidence,
    evidence_paths,
    adapter,
    source_control,
    sandbox_policy,
  }

  return {
    schema_version: 1,
    status: "draft",
    local_only: true,
    share_policy: "review-before-sharing",
    placeholder_fields: [
      "adapter.id",
      "adapter.name",
      "source_control.base.ref",
      "source_control.base.commit",
      "source_control.worktree.branch",
      "command_request.pre_patch_characterization",
      "run_attempt_cli.--support-catalog",
    ],
    notes: [
      "template is not executable until placeholders are replaced",
      "request JSON must not authorize its own provider command",
      "command adapters require a host allowlist",
      "command adapters require a reviewed support catalog supplied as a CLI argument",
      "command adapters require stable pre-patch characterization proof",
      "pre_patch_characterization.evidence_refs must resolve to local repeat evidence records",
      "template is local-only and must be reviewed before sharing",
    ],
    scripted_request: {
      ...base,
      adapter_mode: "scripted",
      attempt_id: "replace-with-attempt-id",
      script: {
        characterize: { passed: false, summary: "replace with characterized symptom and baseline" },
        patch: {
          passed: false,
          applied: false,
          changed_files,
          summary: "replace with patch summary",
        },
        test: { passed: false, summary: "replace with required test results" },
        verify: {
          passed: false,
          metric: input.task.success_threshold.metric,
          after: input.task.success_threshold.max,
          summary: "replace with verification results",
        },
      },
    },
    ...(input.task.command_policy.network.mode === "none"
      ? {
          command_request_unavailable: {
            reason: "command adapters require sandbox_policy.network.mode to be local-loopback-only or allowlist",
          },
        }
      : {
          command_request: {
            ...base,
            adapter_mode: "command",
            pre_patch_characterization: draftPrePatchCharacterization(input.task),
            command: {
              command: "replace-with-provider-command",
              args: [],
              cwd: input.repoRoot,
              timeout_ms: input.task.command_policy.timeouts.per_command_ms,
            },
          },
        }),
  }
}

function draftPrePatchCharacterization(task: AgentTask): DraftPrePatchCharacterizationProof {
  return {
    schema_version: 1,
    status: "replace-after-stable-characterization",
    finding_id: task.finding_id,
    metric: task.success_threshold.metric,
    repetitions: 0,
    evidence_refs: ["replace-with-repeat-evidence-ref-1", "replace-with-repeat-evidence-ref-2"],
    observed: {
      same_finding: false,
      above_success_threshold: false,
      scope_stable: false,
    },
  }
}

async function readManifestSourceRoot(outputDir: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8")) as unknown
    if (!isObject(manifest) || !isObject(manifest.config)) return undefined
    const scope = manifest.config.agent_improvement_scope
    if (!isObject(scope) || typeof scope.source_root !== "string" || !scope.source_root.trim()) return undefined
    return resolve(scope.source_root)
  } catch {
    return undefined
  }
}

async function readWholeAppCoverageFollowup(outputDir: string): Promise<WholeAppCoverageFollowup | undefined> {
  const ledger = await readOptionalJson(join(outputDir, "coverage-ledger.json"))
  if (!isObject(ledger)) return undefined
  const selectedWorkloads = arrayRecords(ledger.selected_workloads)
  const skippedSurfaces = arrayRecords(ledger.skipped_surfaces)
  const blindSpots = arrayRecords(ledger.blind_spots)
  const completedWorkloads = new Set<string>(readCompletedWorkloads(ledger.completed_workloads))
  const manifest = await readOptionalJson(join(outputDir, "manifest.json"))
  for (const workflowId of inferCompletedWorkflowIds(outputDir, manifest, selectedWorkloads)) {
    completedWorkloads.add(workflowId)
  }
  const completed = [...completedWorkloads].sort()
  const coverageRollup = createCoverageLedgerRollup({
    ...ledger,
    completed_workloads: completed,
  })

  const pending = selectedWorkloads
    .map((workload) => ({
      workflow_id: stringValue(workload.workflow_id),
      surface_id: stringValue(workload.surface_id),
      runnable_without_prior_artifacts: workload.runnable_without_prior_artifacts !== false,
    }))
    .filter((workload) => workload.workflow_id && !completedWorkloads.has(workload.workflow_id))
    .map((workload) => ({
      ...workload,
      reason: workload.runnable_without_prior_artifacts
        ? "planned workload has not been measured yet"
        : "planned workload requires a completed run artifact before measurement",
    }))

  const nextWorkload = pending.find((workload) => workload.runnable_without_prior_artifacts) ?? pending[0]
  if (pending.length === 0 && skippedSurfaces.length === 0 && blindSpots.length === 0) return undefined

  return {
    schema_version: 1,
    status: nextWorkload ? "next-probe-ready" : "gaps-require-planning",
    artifact: "coverage-ledger.json",
    completed_workloads: completed,
    coverage_rollup: coverageRollup,
    pending_workloads: pending,
    ...(nextWorkload
      ? {
          next_workload: {
            workflow_id: nextWorkload.workflow_id,
            surface_id: nextWorkload.surface_id,
            reason: nextWorkload.reason,
          },
        }
      : {}),
    skipped_surfaces: skippedSurfaces,
    blind_spots: blindSpots,
  }
}

async function readOptionalJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined
    throw error
  }
}

function inferCompletedWorkflowIds(
  outputDir: string,
  manifest: unknown,
  selectedWorkloads: Array<Record<string, unknown>>,
): string[] {
  const candidates = new Set<string>([basenameLike(outputDir)])
  if (isObject(manifest)) {
    candidates.add(stringValue(manifest.id))
    const config = manifest.config
    if (isObject(config)) {
      candidates.add(stringValue(config.workflow_id))
      candidates.add(stringValue(config.agent_workflow_id))
      if (isObject(config.target)) candidates.add(stringValue(config.target.id))
      if (isObject(config.target_app)) candidates.add(stringValue(config.target_app.id))
    }
  }
  return selectedWorkloads
    .map((workload) => stringValue(workload.workflow_id))
    .filter((workflowId) =>
      [...candidates].some((candidate) => candidate === workflowId || candidate.endsWith(`-${workflowId}`)),
    )
}

function readCompletedWorkloads(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item === "string") return [item]
    if (isObject(item) && typeof item.workflow_id === "string") return [item.workflow_id]
    return []
  })
}

function arrayRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isObject) : []
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : ""
}

function basenameLike(path: string) {
  return path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? ""
}

function draftAdapter(): AgentAdapterIdentity {
  return {
    id: "replace-with-agent-id",
    kind: "custom",
    name: "replace-with-agent-name",
    surface: "local-cli",
  }
}

function draftSourceControl(task: AgentTask, repoRoot: string): AgentSourceControlHandoff {
  return createAgentSourceControlHandoff({
    provider: "local-git",
    repository: {
      root: repoRoot,
    },
    base: {
      ref: "",
      commit: "",
    },
    worktree: {
      branch: "",
      path: repoRoot,
      clean_before: true,
    },
    patch: {
      path: "agent-attempt.patch",
      format: "unified-diff",
      changed_files: [changedFilePlaceholder(task, repoRoot)],
    },
    review_state: "not-created",
  })
}

function redactExplicitEnvValues(env: RunnerTargetEnvPolicy): RunnerTargetEnvPolicy {
  return {
    mode: env.mode,
    explicit: Object.fromEntries(
      Object.keys(env.explicit)
        .sort()
        .map((key) => [key, "replace-with-explicit-env-value"]),
    ),
    allowlist: [...env.allowlist],
  }
}

function changedFilePlaceholder(task: AgentTask, repoRoot: string) {
  const rawAllowedPath = task.allowed_paths[0]?.trim()
  if (!rawAllowedPath) return "replace-with-repo-relative-file"
  const candidate = isAbsolute(rawAllowedPath) ? relative(repoRoot, rawAllowedPath) : rawAllowedPath
  const normalized = candidate.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "")
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    isAbsolute(normalized)
  ) {
    return "replace-with-repo-relative-file"
  }
  return `${normalized}/replace-with-file`
}

function safeId(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "agent-task"
}

function autonomy(): AgentNextPlanReport["autonomy"] {
  return {
    autonomous_repair_enabled: false,
    real_protocol_support: false,
    execution_mode: "external-agent-handoff",
    max_mutation_scope: "source-control-gated",
  }
}

function callResult(script: LocalAgentToolScriptResult, id: string) {
  return script.calls.find((call) => call.id === id)?.result
}

function readToolScriptResult(value: unknown): LocalAgentToolScriptResult {
  if (!isObject(value) || !Array.isArray(value.calls))
    throw new Error("agent plan could not read local tool script results")
  return value as LocalAgentToolScriptResult
}

function readTaskList(value: unknown): AgentTask[] {
  if (!isObject(value) || !Array.isArray(value.tasks)) throw new Error("agent plan could not read agent tasks")
  return (value as TaskListResult).tasks
}

function readEvidenceList(value: unknown): EvidenceRecord[] {
  if (!isObject(value) || !Array.isArray(value.evidence)) throw new Error("agent plan could not read evidence")
  return (value as EvidenceListResult).evidence
}

function readRunContext(value: unknown): RunContextResult {
  if (!isObject(value) || !isObject(value.summary)) throw new Error("agent plan could not read run context")
  return value as RunContextResult
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
