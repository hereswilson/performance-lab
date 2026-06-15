import {
  type AgentAdapterIdentity,
  type AgentRepairAttempt,
  type AgentRepairAttemptStatus,
  type AgentRepairAttemptStep,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
  type AgentTask,
  type AgentVerificationResult,
  createModelEvaluationArtifact,
} from "../../../contracts/index.ts"
import { createLearningObservation } from "../Domain/learning.ts"
import { validateAgentTaskCommandPolicy } from "../Domain/command-policy.ts"
import {
  validateAgentSourceControlHandoff,
  validateAgentSourceControlPatchResult,
} from "../Domain/source-control-handoff.ts"
import { pathContains } from "../Domain/path-policy.ts"
import { validateAgentSandboxPolicyForTask } from "../Domain/sandbox-policy.ts"
import { type AgentModePlan, type KnowledgePack, type RepairPlaybook } from "../Domain/knowledge-pack.ts"
import { type ModelCorpus } from "../Domain/corpus.ts"
import { evaluateModel } from "../Domain/model-evaluation.ts"

export type AgentRepairStepResult = {
  passed: boolean
  summary?: string
  artifacts?: string[]
}

export type AgentPatchResult = AgentRepairStepResult & {
  applied: boolean
  changed_files: string[]
  rejection_reasons?: string[]
}

export type AgentRepairAdapter = {
  identity: AgentAdapterIdentity
  characterize: (input: AgentRepairAdapterInput) => Promise<AgentRepairStepResult>
  patch: (input: AgentRepairAdapterInput) => Promise<AgentPatchResult>
  test: (input: AgentRepairAdapterInput) => Promise<AgentRepairStepResult>
  verify: (input: AgentRepairAdapterInput) => Promise<AgentVerificationResult>
}

export type AgentRepairAdapterInput = {
  pack: KnowledgePack
  plan: AgentModePlan
  task: AgentTask
  playbook: RepairPlaybook
  source_control?: AgentSourceControlHandoff
  sandbox_policy?: AgentSandboxPolicy
}

export async function runAgentRepairAttempt(input: {
  pack: KnowledgePack
  plan: AgentModePlan
  source_control?: AgentSourceControlHandoff
  sandbox_policy?: AgentSandboxPolicy
  adapter: AgentRepairAdapter
  now?: () => Date
  attempt_id?: string
}): Promise<AgentRepairAttempt> {
  const time = (input.now ?? (() => new Date()))().toISOString()
  const playbook = input.pack.playbooks.find((candidate) => candidate.id === input.plan.selected_playbook.id)
  if (!playbook) return finish(input, time, "rejected", [], [], undefined, ["selected playbook was not found"])

  const adapterInput = {
    pack: input.pack,
    plan: input.plan,
    task: input.plan.task,
    playbook,
    source_control: input.source_control,
    sandbox_policy: input.sandbox_policy,
  }
  if (!playbook.metadata.safe_for_agent) {
    return finish(input, time, "rejected", [], [], undefined, ["selected playbook is not marked safe for agent execution"])
  }

  const processViolation = validateProcess(input.plan.task)
  if (processViolation) return finish(input, time, "rejected", [], [], undefined, [processViolation])
  const commandPolicyViolations = validateAgentTaskCommandPolicy(input.plan.task)
  if (commandPolicyViolations.length > 0) {
    return finish(input, time, "rejected", [], [], undefined, commandPolicyViolations)
  }

  const steps: AgentRepairAttemptStep[] = []
  const rejectionReasons: string[] = []
  let changedFiles: string[] = []
  try {
    const characterization = await input.adapter.characterize(adapterInput)
    steps.push(step("characterize", characterization))
    if (!characterization.passed) {
      return finish(input, time, "rejected", steps, [], undefined, ["required characterization did not pass"])
    }
    const sourceControlViolations = validateAgentSourceControlHandoff({
      task: input.plan.task,
      source_control: input.source_control,
      adapter: input.adapter.identity,
    })
    if (sourceControlViolations.length > 0) {
      return finish(input, time, "rejected", steps, [], undefined, sourceControlViolations)
    }
    const sandboxViolations = validateAgentSandboxPolicyForTask({
      task: input.plan.task,
      policy: input.sandbox_policy,
    })
    if (sandboxViolations.length > 0) {
      return finish(input, time, "rejected", steps, [], undefined, sandboxViolations)
    }

    const patch = await input.adapter.patch(adapterInput)
    steps.push(step("patch", patch))
    if (patch.rejection_reasons && patch.rejection_reasons.length > 0) {
      return finish(input, time, "rejected", steps, patch.changed_files, undefined, patch.rejection_reasons)
    }
    if (!patch.passed || !patch.applied) {
      return finish(input, time, "rejected", steps, patch.changed_files, undefined, ["agent patch was not applied"])
    }
    changedFiles = patch.changed_files
    const sourceControlPatchViolations = validateAgentSourceControlPatchResult({
      task: input.plan.task,
      source_control: input.source_control!,
      changed_files: changedFiles,
    })
    if (sourceControlPatchViolations.length > 0) {
      return finish(input, time, "rejected", steps, changedFiles, undefined, sourceControlPatchViolations)
    }
    if (!changedFilesStayInAllowedPaths(changedFiles, input.plan.task.allowed_paths, input.source_control?.worktree.path)) {
      return finish(input, time, "rejected", steps, changedFiles, undefined, ["patch changed files outside allowed paths"])
    }

    const tests = await input.adapter.test(adapterInput)
    steps.push(step("test", tests))
    if (!tests.passed) return finish(input, time, "rejected", steps, changedFiles, undefined, ["required tests did not pass"])

    const verification = await input.adapter.verify(adapterInput)
    steps.push(step("verify", verification))
    if (!verification.passed) rejectionReasons.push("verification workload did not pass")
    if (verification.metric !== input.plan.task.success_threshold.metric) {
      rejectionReasons.push("verification metric did not match success threshold")
    }
    if (typeof verification.after !== "number" || !Number.isFinite(verification.after)) {
      rejectionReasons.push("verification metric did not report an after value")
    } else if (verification.after > input.plan.task.success_threshold.max) {
      rejectionReasons.push("verification metric did not meet success threshold")
    }
    return finish(
      input,
      time,
      rejectionReasons.length === 0 ? "accepted" : "rejected",
      steps,
      changedFiles,
      verification,
      rejectionReasons,
    )
  } catch (error) {
    return finish(input, time, "inconclusive", steps, changedFiles, undefined, [`agent repair attempt failed: ${String(error)}`])
  }
}

export async function persistAgentRepairAttemptEvaluation(input: {
  pack: KnowledgePack
  attempts: AgentRepairAttempt[]
  corpus: ModelCorpus
  artifact_store: {
    appendAgentAttempt: (attempt: AgentRepairAttempt) => Promise<void>
    appendModelEvaluation: (evaluation: ReturnType<typeof createModelEvaluationArtifact>) => Promise<void>
  }
  now?: () => Date
}) {
  await Promise.all(input.attempts.map((attempt) => input.artifact_store.appendAgentAttempt(attempt)))
  const evaluation = createModelEvaluationArtifact({
    id: `model-eval-${safeID(input.corpus.id)}-${(input.now ?? (() => new Date()))().toISOString().replace(/[:.]/g, "")}`,
    time: (input.now ?? (() => new Date()))().toISOString(),
    pack_id: input.pack.id,
    pack_version: input.pack.version,
    source_attempt_ids: input.attempts.map((attempt) => attempt.id),
    report: evaluateModel({ pack: input.pack, cases: input.corpus.cases, top_k: 3 }),
  })
  await input.artifact_store.appendModelEvaluation(evaluation)
  return {
    agent_attempts: summarizeAttempts(input.attempts),
    model_evaluations: 1,
  }
}

function step(name: AgentTask["process"][number], result: AgentRepairStepResult): AgentRepairAttemptStep {
  return {
    name,
    passed: result.passed,
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.artifacts ? { artifacts: result.artifacts } : {}),
  }
}

function finish(
  input: {
    pack: KnowledgePack
    plan: AgentModePlan
    source_control?: AgentSourceControlHandoff
    sandbox_policy?: AgentSandboxPolicy
    adapter: AgentRepairAdapter
    attempt_id?: string
  },
  time: string,
  status: AgentRepairAttemptStatus,
  steps: AgentRepairAttemptStep[],
  changedFiles: string[],
  verification: AgentVerificationResult | undefined,
  rejectionReasons: string[],
): AgentRepairAttempt {
  const metric = verification?.metric ?? input.plan.task.success_threshold.metric
  const id = input.attempt_id ?? `agent-attempt-${safeID(input.plan.evidence.finding_id)}-${time.replace(/[:.]/g, "")}`
  return {
    id,
    status,
    agent: input.adapter.identity,
    command_policy: input.plan.task.command_policy,
    ...(input.sandbox_policy ? { sandbox_policy: input.sandbox_policy } : {}),
    ...(input.source_control ? { source_control: input.source_control } : {}),
    finding_id: input.plan.evidence.finding_id,
    heuristic_id: input.plan.selected_hypothesis.heuristic_id,
    playbook_id: input.plan.selected_playbook.id,
    steps,
    changed_files: changedFiles,
    ...(verification ? { verification } : {}),
    rejection_reasons: rejectionReasons,
    learning_observation: createLearningObservation({
      id,
      time,
      pack_id: input.pack.id,
      pack_version: input.pack.version,
      finding_id: input.plan.evidence.finding_id,
      heuristic_id: input.plan.selected_hypothesis.heuristic_id,
      playbook_id: input.plan.selected_playbook.id,
      actor: "agent",
      outcome: status === "accepted" ? "accepted" : status === "rejected" ? "rejected" : "inconclusive",
      verification_workload: input.plan.task.verification_workload,
      metric,
      ...(typeof verification?.before === "number" ? { before: verification.before } : {}),
      ...(typeof verification?.after === "number" ? { after: verification.after } : {}),
    }),
  }
}

function validateProcess(task: AgentTask) {
  const expected: AgentTask["process"] = ["characterize", "patch", "test", "verify"]
  if (task.process.length !== expected.length || task.process.some((stepName, index) => stepName !== expected[index])) {
    return "agent task process must be characterize, patch, test, verify"
  }
  if (task.required_tests.length === 0) return "agent task must require at least one characterization or regression test"
  if (task.allowed_paths.length === 0) return "agent task must define allowed repair paths"
}

function changedFilesStayInAllowedPaths(changedFiles: string[], allowedPaths: string[], worktreePath?: string) {
  if (changedFiles.length === 0) return true
  return changedFiles.every((file) =>
    allowedPaths.some((allowedPath) =>
      [file, ...(worktreePath ? [joinPolicyPath(worktreePath, file)] : [])].some((candidate) => pathContains(allowedPath, candidate)),
    ),
  )
}

function joinPolicyPath(root: string, child: string) {
  return `${root.replace(/[\\/]+$/, "")}/${child.replace(/^[\\/]+/, "")}`
}

function safeID(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "finding"
}

function summarizeAttempts(attempts: AgentRepairAttempt[]) {
  return {
    total: attempts.length,
    accepted: attempts.filter((attempt) => attempt.status === "accepted").length,
    rejected: attempts.filter((attempt) => attempt.status === "rejected").length,
    inconclusive: attempts.filter((attempt) => attempt.status === "inconclusive").length,
  }
}
