import { type EvidenceRecord } from "../../../contracts/index.ts"
import { createDiagnosisArtifact } from "../../../contracts/diagnosis.ts"
import { type KnowledgeLearning } from "./learning.ts"
import {
  type KnowledgePack,
  type RankedKnownProblem,
  type RankedRepairPlaybook,
  type SignalQuality,
  rankKnownProblems,
  rankRepairPlaybooks,
} from "./knowledge-pack.ts"

export function createRunDiagnosisArtifact(input: {
  output_dir: string
  generated_at?: string
  evidence: EvidenceRecord[]
  pack: KnowledgePack
  signal_quality?: SignalQuality[]
  learning?: KnowledgeLearning
  max_ranked_entries?: number
}) {
  return createDiagnosisArtifact({
    schema_version: 1,
    product: "performance-lab",
    purpose: "shared-diagnosis",
    generated_at: input.generated_at ?? new Date().toISOString(),
    output_dir: input.output_dir,
    knowledge_pack: {
      id: input.pack.id,
      version: input.pack.version,
    },
    policy: sharedDiagnosisPolicy(),
    entries: input.evidence.map((evidence) => diagnosisEntry({ ...input, evidence })),
  })
}

function sharedDiagnosisPolicy() {
  return {
    normal_mode: "advisory-only",
    agent_mode: "explicit-agent-mode-required",
    autonomous_repair: false,
  } as const
}

function diagnosisEntry(input: {
  output_dir: string
  evidence: EvidenceRecord
  pack: KnowledgePack
  signal_quality?: SignalQuality[]
  learning?: KnowledgeLearning
  max_ranked_entries?: number
}) {
  const maxRankedEntries = input.max_ranked_entries ?? 3
  const causes = rankKnownProblems({
    pack: input.pack,
    evidence: input.evidence,
    signal_quality: input.signal_quality,
    learning: input.learning,
  })
  const playbooks = rankRepairPlaybooks({
    pack: input.pack,
    evidence: input.evidence,
    causes,
    learning: input.learning,
  })
  const selectedCause = causes[0]
  const selectedPlaybook = playbooks[0]
  return {
    finding_id: input.evidence.finding_id,
    evidence_ref: `${trimTrailingSlash(input.output_dir)}/evidence.jsonl#${input.evidence.finding_id}`,
    recommendation: recommendation(selectedCause, selectedPlaybook),
    ...(selectedCause ? { selected_cause: selectedCauseSummary(selectedCause) } : {}),
    ...(selectedPlaybook ? { selected_playbook: selectedPlaybookSummary(selectedPlaybook) } : {}),
    ranked_causes: causes.slice(0, maxRankedEntries).map(causeRanking),
    ranked_playbooks: playbooks.slice(0, maxRankedEntries).map(playbookRanking),
    missing_evidence: uniqueStrings(causes.slice(0, maxRankedEntries).flatMap((cause) => cause.missing_signals)),
  }
}

function selectedCauseSummary(cause: RankedKnownProblem) {
  return {
    id: cause.id,
    title: cause.title,
    confidence: cause.confidence,
  }
}

function selectedPlaybookSummary(playbook: RankedRepairPlaybook) {
  return {
    id: playbook.id,
    title: playbook.title,
    confidence: playbook.confidence,
    risk: playbook.risk,
    safe_for_agent: playbook.metadata.safe_for_agent,
  }
}

function causeRanking(cause: RankedKnownProblem) {
  return {
    id: cause.id,
    title: cause.title,
    confidence: cause.confidence,
    rationale: cause.rationale,
    matched_signals: cause.matched_signals,
    missing_signals: cause.missing_signals,
  }
}

function playbookRanking(playbook: RankedRepairPlaybook) {
  return {
    id: playbook.id,
    title: playbook.title,
    confidence: playbook.confidence,
    cause_ids: playbook.cause_ids,
    risk: playbook.risk,
    safe_for_agent: playbook.metadata.safe_for_agent,
    rationale: playbook.rationale,
  }
}

function recommendation(cause: RankedKnownProblem | undefined, playbook: RankedRepairPlaybook | undefined) {
  if (cause && playbook) return "prepare-agent-plan" as const
  if (cause) return "collect-more-evidence" as const
  return "inspect-run-context" as const
}

function trimTrailingSlash(path: string) {
  return path.replace(/[\\/]+$/, "")
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}
