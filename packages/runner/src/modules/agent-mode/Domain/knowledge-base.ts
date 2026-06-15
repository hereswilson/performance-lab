import { type CandidatePackPromotionDecision } from "./governance.ts"
import { type KnowledgePack } from "./knowledge-pack.ts"
import {
  createLearningObservation,
  summarizeLearning,
  type KnowledgeLearning,
  type LearningObservation,
} from "./learning.ts"
import { auditKnowledgeModelLinkage } from "./model-evaluation.ts"
import { canonicalKnowledgePackPayload, sha256KnowledgePackPayload } from "./signed-knowledge-pack.ts"
import { type TelemetryBundle } from "./telemetry-bundle.ts"
import { type TelemetryEnvelope } from "./telemetry.ts"

export type KnowledgeBaseSource = {
  id: string
  kind: "local" | "team" | "hosted" | "github-pr"
  trust: "trusted-local" | "trusted-team" | "verified-github-pr" | "anonymous"
}

export type KnowledgeBaseObservation = {
  schema_version: 1
  id: string
  bundle_id: string
  envelope_id: string
  received_at: string
  source: KnowledgeBaseSource
  observation: LearningObservation
  metadata: Record<string, string>
}

export type QuarantinedTelemetryRecord = {
  schema_version: 1
  id: string
  bundle_id: string
  envelope_id?: string
  received_at: string
  source: KnowledgeBaseSource
  reasons: string[]
}

export type CandidatePackProposalChange =
  | {
      kind: "heuristic-confidence-adjustment"
      heuristic_id: string
      from: number
      to: number
      attempts: number
      accepted: number
      rejected: number
      inconclusive: number
      mean_improvement_ratio: number
    }
  | {
      kind: "playbook-outcome-prior"
      playbook_id: string
      attempts: number
      accepted: number
      rejected: number
      inconclusive: number
      success_rate: number
      mean_accepted_improvement_ratio: number
    }

export type CandidatePackProposal = {
  schema_version: 1
  id: string
  status: "pending-human-review"
  current_pack: {
    id: string
    version: string
    canonical_sha256: string
  }
  candidate_pack: KnowledgePack
  candidate_pack_ref: {
    id: string
    version: string
    canonical_sha256: string
  }
  learning_summary: KnowledgeLearning
  changes: CandidatePackProposalChange[]
  created_at: string
}

export type CandidatePackReviewRecord = {
  schema_version: 1
  proposal_id: string
  reviewer: string
  reviewed_at: string
  decision: "approved" | "rejected"
  status: "approved" | "rejected"
  reasons: string[]
}

export function createKnowledgeBaseObservation(input: {
  bundle: TelemetryBundle
  envelope: TelemetryEnvelope
  metric: TelemetryEnvelope["metrics"][number]
  source: KnowledgeBaseSource
  received_at: string
}): KnowledgeBaseObservation {
  const id = knowledgeObservationID(input.bundle.id, input.envelope.id, input.metric.metric)
  return {
    schema_version: 1,
    id,
    bundle_id: input.bundle.id,
    envelope_id: input.envelope.id,
    received_at: input.received_at,
    source: { ...input.source },
    observation: createLearningObservation({
      id,
      time: input.envelope.time,
      pack_id: input.envelope.pack_id,
      pack_version: input.envelope.pack_version,
      finding_id: input.envelope.finding_id,
      heuristic_id: input.envelope.heuristic_id,
      playbook_id: input.envelope.playbook_id,
      actor: actorFromMetadata(input.envelope.metadata),
      outcome: input.envelope.outcome,
      verification_workload: input.envelope.verification_workload,
      metric: input.metric.metric,
      ...(typeof input.metric.before === "number" ? { before: input.metric.before } : {}),
      ...(typeof input.metric.after === "number" ? { after: input.metric.after } : {}),
    }),
    metadata: { ...input.envelope.metadata },
  }
}

export function createQuarantinedTelemetryRecord(input: {
  bundle_id: string
  envelope_id?: string
  source: KnowledgeBaseSource
  received_at: string
  reasons: string[]
}): QuarantinedTelemetryRecord {
  return {
    schema_version: 1,
    id: knowledgeObservationID(input.bundle_id, input.envelope_id ?? "bundle", "quarantine"),
    bundle_id: input.bundle_id,
    ...(input.envelope_id ? { envelope_id: input.envelope_id } : {}),
    received_at: input.received_at,
    source: { ...input.source },
    reasons: [...new Set(input.reasons)],
  }
}

export function createTelemetryCandidatePackProposal(input: {
  current: KnowledgePack
  observations: KnowledgeBaseObservation[]
  created_at: string
}): CandidatePackProposal {
  const observationReasons = proposalObservationReasons(input.current, input.observations)
  if (observationReasons.length > 0)
    throw new Error(`invalid candidate pack observations: ${observationReasons.join(" ")}`)

  const learning = summarizeLearning(input.observations.map((record) => record.observation))
  const candidate = createCandidatePack(input.current, learning)
  const candidatePackRef = packIdentity(candidate)
  return {
    schema_version: 1,
    id: `candidate-${input.current.id}-${candidate.version}`,
    status: "pending-human-review",
    current_pack: packIdentity(input.current),
    candidate_pack: candidate,
    candidate_pack_ref: candidatePackRef,
    learning_summary: learning,
    changes: proposalChanges(input.current, candidate, learning),
    created_at: input.created_at,
  }
}

export function reviewCandidatePackProposal(input: {
  proposal: CandidatePackProposal
  reviewer: string
  reviewed_at: string
  decision: "approve" | "reject"
  reasons: string[]
  promotion_decision?: Pick<CandidatePackPromotionDecision, "approved" | "reasons" | "current_pack" | "candidate_pack">
}): CandidatePackReviewRecord {
  if (input.decision === "reject") {
    return reviewRecord(
      input,
      "rejected",
      input.reasons.length > 0 ? input.reasons : ["candidate pack rejected by reviewer"],
    )
  }
  if (!input.promotion_decision?.approved) {
    return reviewRecord(input, "rejected", ["approved candidate pack requires a passing promotion decision"])
  }
  if (!promotionDecisionMatchesProposal(input.proposal, input.promotion_decision)) {
    return reviewRecord(input, "rejected", ["promotion decision does not match candidate pack proposal"])
  }
  if (input.proposal.changes.length === 0) {
    return reviewRecord(input, "rejected", ["approved candidate pack requires at least one proposed change"])
  }
  return reviewRecord(input, "approved", input.reasons)
}

export function knowledgeObservationID(bundleID: string, envelopeID: string, metric: string) {
  return [bundleID, envelopeID, safeID(metric)].join(":")
}

function createCandidatePack(current: KnowledgePack, learning: KnowledgeLearning): KnowledgePack {
  return {
    ...current,
    version: nextPatchVersion(current.version),
    heuristics: current.heuristics.map((heuristic) => {
      const prior = learning.priors.find((candidate) => candidate.heuristic_id === heuristic.id)
      return {
        ...heuristic,
        signals: heuristic.signals.map((signal) => ({ ...signal })),
        contradictions: heuristic.contradictions?.map((signal) => ({ ...signal })),
        metadata: {
          ...heuristic.metadata,
          tags: [...heuristic.metadata.tags],
          applies_to: {
            runtimes: [...heuristic.metadata.applies_to.runtimes],
            frameworks: [...heuristic.metadata.applies_to.frameworks],
            platforms: [...heuristic.metadata.applies_to.platforms],
            apps: [...heuristic.metadata.applies_to.apps],
          },
          required_evidence: [...heuristic.metadata.required_evidence],
          false_positive_notes: [...heuristic.metadata.false_positive_notes],
          telemetry_fields: [...heuristic.metadata.telemetry_fields],
        },
        base_confidence: round2(clampConfidence(heuristic.base_confidence + (prior?.adjustment ?? 0))),
      }
    }),
    playbooks: current.playbooks.map((playbook) => ({
      ...playbook,
      allowed_paths: [...playbook.allowed_paths],
      required_tests: [...playbook.required_tests],
      commands: [...playbook.commands],
      rollback: [...playbook.rollback],
      success_threshold: { ...playbook.success_threshold },
      metadata: {
        ...playbook.metadata,
        tags: [...playbook.metadata.tags],
        fixes_causes: [...playbook.metadata.fixes_causes],
        applies_to: {
          runtimes: [...playbook.metadata.applies_to.runtimes],
          frameworks: [...playbook.metadata.applies_to.frameworks],
          platforms: [...playbook.metadata.applies_to.platforms],
          apps: [...playbook.metadata.applies_to.apps],
        },
        verification: [...playbook.metadata.verification],
        telemetry_fields: [...playbook.metadata.telemetry_fields],
      },
    })),
  }
}

function proposalObservationReasons(current: KnowledgePack, observations: KnowledgeBaseObservation[]) {
  const linkage = auditKnowledgeModelLinkage({
    pack: current,
    observations: observations.map((record) => record.observation),
    learning: summarizeLearning(observations.map((record) => record.observation)),
  })
  return [
    ...observations.flatMap((record) => [
      ...(record.observation.pack_id === current.id && record.observation.pack_version === current.version
        ? []
        : [
            `observation ${record.id} pack ${record.observation.pack_id}@${record.observation.pack_version} does not match current pack ${current.id}@${current.version}`,
          ]),
      ...(trustedSource(record.source.trust) && trustedSource(record.metadata.source_trust)
        ? []
        : [`observation ${record.id} source must be trusted`]),
      ...(record.id === record.observation.id
        ? []
        : [`observation ${record.id} does not match nested observation id ${record.observation.id}`]),
    ]),
    ...duplicateObservationReasons(observations),
    ...linkage.violations,
  ]
}

function duplicateObservationReasons(observations: KnowledgeBaseObservation[]) {
  return [
    ...new Set(observations.map((record) => record.id).filter((id, index, ids) => ids.indexOf(id) !== index)),
  ].map((id) => `duplicate observation id ${id}`)
}

function trustedSource(value: string) {
  return value === "trusted-local" || value === "trusted-team" || value === "verified-github-pr"
}

function promotionDecisionMatchesProposal(
  proposal: CandidatePackProposal,
  promotionDecision: Pick<CandidatePackPromotionDecision, "current_pack" | "candidate_pack">,
) {
  return (
    promotionDecision.current_pack?.id === proposal.current_pack.id &&
    promotionDecision.current_pack.version === proposal.current_pack.version &&
    promotionDecision.current_pack.canonical_sha256 === proposal.current_pack.canonical_sha256 &&
    promotionDecision.candidate_pack?.id === proposal.candidate_pack_ref.id &&
    promotionDecision.candidate_pack.version === proposal.candidate_pack_ref.version &&
    promotionDecision.candidate_pack.canonical_sha256 === proposal.candidate_pack_ref.canonical_sha256
  )
}

function proposalChanges(
  current: KnowledgePack,
  candidate: KnowledgePack,
  learning: KnowledgeLearning,
): CandidatePackProposalChange[] {
  return [
    ...learning.priors.flatMap((prior) => {
      const currentHeuristic = current.heuristics.find((heuristic) => heuristic.id === prior.heuristic_id)
      const candidateHeuristic = candidate.heuristics.find((heuristic) => heuristic.id === prior.heuristic_id)
      if (!currentHeuristic || !candidateHeuristic) return []
      return [
        {
          kind: "heuristic-confidence-adjustment" as const,
          heuristic_id: prior.heuristic_id,
          from: currentHeuristic.base_confidence,
          to: candidateHeuristic.base_confidence,
          attempts: prior.attempts,
          accepted: prior.accepted,
          rejected: prior.rejected,
          inconclusive: prior.inconclusive,
          mean_improvement_ratio: prior.mean_improvement_ratio,
        },
      ]
    }),
    ...learning.playbook_priors.map((prior) => ({
      kind: "playbook-outcome-prior" as const,
      playbook_id: prior.playbook_id,
      attempts: prior.attempts,
      accepted: prior.accepted,
      rejected: prior.rejected,
      inconclusive: prior.inconclusive,
      success_rate: prior.success_rate,
      mean_accepted_improvement_ratio: prior.mean_accepted_improvement_ratio,
    })),
  ]
}

function reviewRecord(
  input: {
    proposal: CandidatePackProposal
    reviewer: string
    reviewed_at: string
  },
  decision: CandidatePackReviewRecord["decision"],
  reasons: string[],
): CandidatePackReviewRecord {
  return {
    schema_version: 1,
    proposal_id: input.proposal.id,
    reviewer: input.reviewer,
    reviewed_at: input.reviewed_at,
    decision,
    status: decision,
    reasons,
  }
}

function actorFromMetadata(metadata: Record<string, string>): LearningObservation["actor"] {
  return metadata.actor === "human" ? "human" : "agent"
}

function nextPatchVersion(version: string) {
  const parts = version.split(".").map((part) => Number(part))
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) return `${version}.1`
  return `${parts[0]}.${parts[1]}.${(parts[2] ?? 0) + 1}`
}

function clampConfidence(value: number) {
  return Math.min(0.99, Math.max(0, value))
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}

function safeID(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "metric"
}

function packIdentity(pack: KnowledgePack) {
  return {
    id: pack.id,
    version: pack.version,
    canonical_sha256: sha256KnowledgePackPayload(canonicalKnowledgePackPayload(pack)),
  }
}
