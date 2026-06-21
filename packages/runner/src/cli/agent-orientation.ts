import { resolve } from "node:path"
import {
  createAgentCapabilityManifest,
  dogfoodKnowledgePack,
  rankKnownProblems,
  rankRepairPlaybooks,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { createJsonlArtifactStore } from "../infrastructure/jsonl-artifact-store.ts"
import {
  type AgentRepairAttempt,
  type AgentTask,
  type EvidenceRecord,
  type ModelEvaluationArtifact,
  type RunAssessmentArtifact,
} from "../contracts/index.ts"
import { type RunSummary } from "../core/run.ts"
import {
  createAgentCodeModePacket,
  type AgentCodeModePacket,
  type AgentCodeModeToolScript,
} from "./agent-code-mode-packet.ts"
import { callLocalAgentToolScript, type LocalAgentToolScriptResult } from "./agent-tool-gateway.ts"

type AgentOrientationStatus = "ready-for-controlled-self-dogfood" | "blocked"

type AgentOrientationRunContext = {
  output_dir: string
  summary: RunSummary
  evidence: EvidenceRecord[]
  agent_tasks: AgentTask[]
  agent_attempts: AgentRepairAttempt[]
  model_evaluations: ModelEvaluationArtifact[]
  assessments?: RunAssessmentArtifact
}

type AgentOrientationArtifactRef = {
  name: string
  kind: string
  sensitivity: string
  share_policy: string
  path: string
}

export type AgentOrientationReport = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-orientation"
  output_dir: string
  status: AgentOrientationStatus
  safety: {
    controlled_self_dogfood: boolean
    autonomous_repair_default: boolean
    real_protocol_support: boolean
    local_json_tool_gateway: "experimental"
    run_mode_tools_enabled_in_gateway: false
    max_recommended_mutation_scope: "read-only"
  }
  entrypoints: Array<{
    name: string
    argv: string[]
    mode: "read-only" | "append-only" | "run"
  }>
  run: {
    run_id: string
    workload: string
    findings: {
      total: number
      highest_severity: "critical" | "warning" | "info" | "none"
    }
    baseline_status: string
  }
  current_state: {
    evidence_records: number
    agent_tasks: number
    agent_attempts: {
      total: number
      accepted: number
      rejected: number
      inconclusive: number
    }
    model_evaluations: number
  }
  readable_artifacts: AgentOrientationArtifactRef[]
  next_action:
    | {
        kind: "prepare-bounded-attempt"
        finding_id: string
        evidence_ref: string
        diagnosis: {
          cause_id: string
          playbook_id: string
        }
        task?: {
          allowed_paths: string[]
          required_tests: string[]
          verification_workload: string
        }
      }
    | {
        kind: "inspect-run-context"
        reason: string
      }
  suggested_tool_script: AgentCodeModeToolScript
  code_mode_packet: AgentCodeModePacket
  metrics: {
    orientation_tool_calls: number
    request_bytes: number
    response_bytes: number
  }
}

const ENTRYPOINTS = [
  "agent preflight",
  "agent tools",
  "agent mcp-server",
  "agent mcp-conformance",
  "agent protocol-conformance",
  "agent call-tools",
  "agent evaluate-interface",
  "agent adapter-scorecard",
  "agent run-attempt",
  "agent verify-attempt",
]

const ORIENTATION_ARTIFACTS = new Set([
  "manifest.json",
  "summary.json",
  "summary.md",
  "run-events.jsonl",
  "evidence.jsonl",
  "assessments.json",
  "coverage-ledger.json",
  "diagnosis.json",
  "agent-tasks.jsonl",
  "agent-attempts.jsonl",
  "model-evaluations.jsonl",
])

export async function orientLocalAgent(outputDirValue: string): Promise<AgentOrientationReport> {
  if (!outputDirValue.trim()) throw new Error("missing output directory")
  const outputDir = resolve(outputDirValue)
  const manifest = createAgentCapabilityManifest()
  const script = await callLocalAgentToolScript({
    schema_version: 1,
    output_dir: outputDir,
    max_mutation_scope: "read-only",
    calls: [
      { id: "run", name: "listRuns", request: {} },
      { id: "events", name: "listRunEvents", request: { limit: 20 } },
      { id: "artifacts", name: "listReadableArtifacts", request: {} },
      { id: "context", name: "readRunContext", request: {} },
      { id: "baseline", name: "compareBaseline", request: {} },
    ],
  })
  const result = readToolScriptResult(script)
  const context = readRunContextResult(callResult(result, "context"))
  const diagnosis = await createJsonlArtifactStore(outputDir).readDiagnosis()
  const readableArtifacts = readReadableArtifacts(callResult(result, "artifacts"))
  const primaryEvidence = choosePrimaryEvidence(context.summary, context.evidence)
  const selectedTask = primaryEvidence
    ? context.agent_tasks.find((entry) => entry.finding_id === primaryEvidence.finding_id)
    : undefined
  const selectedNextAction = primaryEvidence
    ? nextAction(outputDir, primaryEvidence, context.agent_tasks, diagnosis)
    : noEvidenceAction()
  const selectedToolScript = suggestedToolScript(outputDir, primaryEvidence?.finding_id)

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-orientation",
    output_dir: outputDir,
    status: manifest.readiness.controlled_self_dogfood ? "ready-for-controlled-self-dogfood" : "blocked",
    safety: {
      controlled_self_dogfood: manifest.readiness.controlled_self_dogfood,
      autonomous_repair_default: manifest.readiness.autonomous_repair_default,
      real_protocol_support: manifest.agent_interfaces.real_protocol_support,
      local_json_tool_gateway: manifest.agent_interfaces.local_json_tool_gateway,
      run_mode_tools_enabled_in_gateway: false,
      max_recommended_mutation_scope: "read-only",
    },
    entrypoints: manifest.commands
      .filter((command) => ENTRYPOINTS.includes(command.name))
      .map((command) => ({
        name: command.name,
        argv: command.argv,
        mode: command.mode,
      })),
    run: {
      run_id: context.summary.run_id,
      workload: context.summary.workload,
      findings: {
        total: context.summary.findings.length,
        highest_severity: highestSeverity(context.summary),
      },
      baseline_status: context.summary.baseline_comparison?.highest_status ?? "not-configured",
    },
    current_state: {
      evidence_records: context.evidence.length,
      agent_tasks: context.agent_tasks.length,
      agent_attempts: summarizeAttempts(context.agent_attempts),
      model_evaluations: context.model_evaluations.length,
    },
    readable_artifacts: readableArtifacts,
    next_action: selectedNextAction,
    suggested_tool_script: selectedToolScript,
    code_mode_packet: createAgentCodeModePacket({
      output_dir: outputDir,
      read_only_tool_script: selectedToolScript,
      artifact_refs: readableArtifacts,
      ...(selectedTask ? { task: selectedTask } : {}),
    }),
    metrics: {
      orientation_tool_calls: result.metrics?.tool_calls ?? result.calls.length,
      request_bytes: result.metrics?.request_bytes ?? 0,
      response_bytes: result.metrics?.response_bytes ?? 0,
    },
  }
}

function nextAction(
  outputDir: string,
  evidence: EvidenceRecord,
  tasks: AgentTask[],
  diagnosis: unknown,
): AgentOrientationReport["next_action"] {
  const entries = diagnosisEntries(diagnosis)
  const saved = entries.find((entry) => entry.finding_id === evidence.finding_id)
  const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })
  const playbooks = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence, causes })
  const task = tasks.find((entry) => entry.finding_id === evidence.finding_id)
  return {
    kind: "prepare-bounded-attempt",
    finding_id: evidence.finding_id,
    evidence_ref: `${trimTrailingSlash(outputDir)}/evidence.jsonl#${evidence.finding_id}`,
    diagnosis: {
      cause_id: stringField(saved?.selected_cause, "id") ?? causes[0]?.id ?? "",
      playbook_id: stringField(saved?.selected_playbook, "id") ?? playbooks[0]?.id ?? "",
    },
    ...(task
      ? {
          task: {
            allowed_paths: task.allowed_paths,
            required_tests: task.required_tests,
            verification_workload: task.verification_workload,
          },
        }
      : {}),
  }
}

function diagnosisEntries(value: unknown): Array<Record<string, any>> {
  if (!isObject(value) || !Array.isArray(value.entries)) return []
  return value.entries.filter(isObject)
}

function noEvidenceAction(): AgentOrientationReport["next_action"] {
  return {
    kind: "inspect-run-context",
    reason: "No evidence records are available yet.",
  }
}

function suggestedToolScript(
  outputDir: string,
  findingId: string | undefined,
): AgentOrientationReport["suggested_tool_script"] {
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
      { id: "baseline", name: "compareBaseline", request: {} },
    ],
  }
}

function choosePrimaryEvidence(summary: RunSummary, evidence: EvidenceRecord[]) {
  const finding = summary.findings[0]
  return evidence.find((entry) => entry.finding_id === finding?.id) ?? evidence[0]
}

function summarizeAttempts(attempts: AgentRepairAttempt[]) {
  return {
    total: attempts.length,
    accepted: attempts.filter((attempt) => attempt.status === "accepted").length,
    rejected: attempts.filter((attempt) => attempt.status === "rejected").length,
    inconclusive: attempts.filter((attempt) => attempt.status === "inconclusive").length,
  }
}

function highestSeverity(summary: RunSummary) {
  return (
    (["critical", "warning", "info"] as const).find((severity) =>
      summary.findings.some((finding) => finding.severity === severity),
    ) ?? "none"
  )
}

function callResult(script: LocalAgentToolScriptResult, id: string) {
  return script.calls.find((call) => call.id === id)?.result
}

function readToolScriptResult(value: unknown): LocalAgentToolScriptResult {
  if (!isObject(value) || !Array.isArray(value.calls))
    throw new Error("agent orientation could not read local tool script results")
  return value as LocalAgentToolScriptResult
}

function readRunContextResult(value: unknown): AgentOrientationRunContext {
  if (!isObject(value)) throw new Error("agent orientation could not read run context")
  return value as AgentOrientationRunContext
}

function readReadableArtifacts(value: unknown): AgentOrientationArtifactRef[] {
  if (!isObject(value) || !Array.isArray(value.artifacts))
    throw new Error("agent orientation could not read artifact refs")
  return value.artifacts.filter(isOrientationArtifact).map((artifact) => ({
    name: artifact.name,
    kind: artifact.kind,
    sensitivity: artifact.sensitivity,
    share_policy: artifact.share_policy,
    path: artifact.path,
  }))
}

function isOrientationArtifact(value: unknown): value is AgentOrientationArtifactRef {
  return (
    isObject(value) &&
    typeof value.name === "string" &&
    ORIENTATION_ARTIFACTS.has(value.name) &&
    typeof value.kind === "string" &&
    typeof value.sensitivity === "string" &&
    typeof value.share_policy === "string" &&
    typeof value.path === "string"
  )
}

function trimTrailingSlash(path: string) {
  return path.replace(/[\\/]+$/, "")
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stringField(value: unknown, field: string) {
  return isObject(value) && typeof value[field] === "string" ? value[field] : undefined
}
