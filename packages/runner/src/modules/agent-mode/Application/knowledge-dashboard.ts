import { type ModelEvaluationArtifact } from "../../../contracts/index.ts"
import { type CandidatePackProposal, type CandidatePackReviewRecord, type KnowledgeBaseObservation, type QuarantinedTelemetryRecord } from "../Domain/knowledge-base.ts"
import { type KnowledgePack } from "../Domain/knowledge-pack.ts"
import { summarizeLearning, type LearnedHeuristicPrior, type LearnedPlaybookPrior } from "../Domain/learning.ts"

export type KnowledgePlatformDashboard = {
  schema_version: 1
  generated_at: string
  pack: {
    id: string
    version: string
  }
  telemetry: {
    accepted_observations: number
    quarantined_records: number
    latest_observation_at?: string
    outcome_counts: Record<"accepted" | "rejected" | "inconclusive", number>
    source_counts: Record<string, number>
    quarantine_reason_counts: Record<string, number>
  }
  learning: {
    heuristic_priors: LearnedHeuristicPrior[]
    playbook_priors: LearnedPlaybookPrior[]
  }
  promotion: {
    status: "not-ready" | "ready-for-review" | "blocked" | "approved"
    pending_review_count: number
    rejected_count: number
    approved_count: number
    latest_candidate?: {
      id: string
      version: string
      status: "pending-human-review" | "approved" | "rejected"
    }
    blockers: string[]
  }
  model_quality: {
    status: "missing" | "passing" | "failing"
    latest_evaluation_id?: string
    latest_report?: ModelEvaluationArtifact["report"]
    failures: string[]
  }
  drift: {
    status: "missing-baseline" | "stable" | "regressed" | "improved"
    baseline_evaluation_id?: string
    latest_evaluation_id?: string
    deltas: Record<string, number>
    warnings: string[]
  }
}

export function createKnowledgePlatformDashboard(input: {
  current_pack: KnowledgePack
  observations: KnowledgeBaseObservation[]
  quarantined: QuarantinedTelemetryRecord[]
  proposals: CandidatePackProposal[]
  reviews: CandidatePackReviewRecord[]
  model_evaluations: ModelEvaluationArtifact[]
  generated_at: string
}): KnowledgePlatformDashboard {
  const observations = input.observations.filter((record) =>
    packVersionMatches(input.current_pack, record.observation.pack_id, record.observation.pack_version),
  )
  const proposals = input.proposals.filter((proposal) =>
    packVersionMatches(input.current_pack, proposal.current_pack.id, proposal.current_pack.version),
  )
  const reviews = input.reviews.filter((review) => proposals.some((proposal) => proposal.id === review.proposal_id))
  const evaluations = input.model_evaluations
    .filter((evaluation) => packVersionMatches(input.current_pack, evaluation.pack_id, evaluation.pack_version))
    .toSorted((a, b) => a.time.localeCompare(b.time))
  const learning = summarizeLearning(observations.map((record) => record.observation))
  const latestEvaluation = evaluations.at(-1)
  const baselineEvaluation = evaluations.length > 1 ? evaluations.at(-2) : undefined
  const latestProposal = proposals.toSorted((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)
  const latestReview = latestProposal ? latestReviewFor(latestProposal.id, reviews) : undefined
  const modelQuality = modelQualityFor(latestEvaluation)
  const drift = driftFor(baselineEvaluation, latestEvaluation)
  const promotion = promotionFor({
    observations,
    proposals,
    reviews,
    latest_proposal: latestProposal,
    latest_review: latestReview,
    model_quality: modelQuality,
  })

  return {
    schema_version: 1,
    generated_at: input.generated_at,
    pack: {
      id: input.current_pack.id,
      version: input.current_pack.version,
    },
    telemetry: {
      accepted_observations: observations.length,
      quarantined_records: input.quarantined.length,
      ...(latestObservationAt(observations) ? { latest_observation_at: latestObservationAt(observations) } : {}),
      outcome_counts: {
        accepted: observations.filter((record) => record.observation.outcome === "accepted").length,
        rejected: observations.filter((record) => record.observation.outcome === "rejected").length,
        inconclusive: observations.filter((record) => record.observation.outcome === "inconclusive").length,
      },
      source_counts: countsBy(observations.map((record) => record.source.trust)),
      quarantine_reason_counts: countsBy(input.quarantined.flatMap((record) => record.reasons)),
    },
    learning: {
      heuristic_priors: learning.priors,
      playbook_priors: learning.playbook_priors,
    },
    promotion,
    model_quality: modelQuality,
    drift,
  }
}

function packVersionMatches(pack: KnowledgePack, id: string, version: string) {
  return id === pack.id && version === pack.version
}

function latestObservationAt(observations: KnowledgeBaseObservation[]) {
  return observations.map((record) => record.received_at).toSorted().at(-1)
}

function latestReviewFor(proposalID: string, reviews: CandidatePackReviewRecord[]) {
  return reviews
    .filter((review) => review.proposal_id === proposalID)
    .toSorted((a, b) => a.reviewed_at.localeCompare(b.reviewed_at))
    .at(-1)
}

function modelQualityFor(evaluation: ModelEvaluationArtifact | undefined): KnowledgePlatformDashboard["model_quality"] {
  if (!evaluation) {
    return {
      status: "missing",
      failures: ["no model evaluation report"],
    }
  }
  if (!evaluation.comparison) {
    return {
      status: "failing",
      latest_evaluation_id: evaluation.id,
      latest_report: evaluation.report,
      failures: ["no model comparison report"],
    }
  }
  return {
    status: evaluation.comparison.failures.length > 0 || !evaluation.comparison.passed ? "failing" : "passing",
    latest_evaluation_id: evaluation.id,
    latest_report: evaluation.report,
    failures: evaluation.comparison.failures,
  }
}

function driftFor(
  baseline: ModelEvaluationArtifact | undefined,
  latest: ModelEvaluationArtifact | undefined,
): KnowledgePlatformDashboard["drift"] {
  if (!baseline || !latest) {
    return {
      status: "missing-baseline",
      deltas: {},
      warnings: ["at least two model evaluation reports are required for drift analysis"],
    }
  }
  const deltas = {
    cause_top1_accuracy: round2(latest.report.cause_top1_accuracy - baseline.report.cause_top1_accuracy),
    playbook_top1_accuracy: round2(latest.report.playbook_top1_accuracy - baseline.report.playbook_top1_accuracy),
    expected_calibration_error: round2(latest.report.expected_calibration_error - baseline.report.expected_calibration_error),
  }
  const warnings = [
    ...(deltas.cause_top1_accuracy < 0 ? ["cause top1 accuracy regressed"] : []),
    ...(deltas.playbook_top1_accuracy < 0 ? ["playbook top1 accuracy regressed"] : []),
    ...(deltas.expected_calibration_error > 0 ? ["calibration error increased"] : []),
  ]
  return {
    status: warnings.length > 0 ? "regressed" : improvedDriftStatus(deltas),
    baseline_evaluation_id: baseline.id,
    latest_evaluation_id: latest.id,
    deltas,
    warnings,
  }
}

function promotionFor(input: {
  observations: KnowledgeBaseObservation[]
  proposals: CandidatePackProposal[]
  reviews: CandidatePackReviewRecord[]
  latest_proposal?: CandidatePackProposal
  latest_review?: CandidatePackReviewRecord
  model_quality: KnowledgePlatformDashboard["model_quality"]
}): KnowledgePlatformDashboard["promotion"] {
  const pendingReviewCount = input.proposals.filter((proposal) => !latestReviewFor(proposal.id, input.reviews)).length
  const rejectedCount = input.reviews.filter((review) => review.status === "rejected").length
  const approvedCount = input.reviews.filter((review) => review.status === "approved").length
  const blockers = [
    ...(hasTrustedLearningEvidence(input.observations, input.proposals) ? [] : ["no trusted observations"]),
    ...(input.proposals.length === 0 ? ["no candidate pack proposal"] : []),
    ...(input.latest_review?.status === "rejected" ? ["latest candidate was rejected"] : []),
    ...(input.model_quality.status === "missing" ? ["no model evaluation report"] : []),
    ...(input.model_quality.status === "failing" ? ["latest model evaluation is failing comparison gates"] : []),
  ]
  return {
    status: promotionStatus({
      blockers,
      latest_review: input.latest_review,
      pending_review_count: pendingReviewCount,
      model_quality: input.model_quality,
    }),
    pending_review_count: pendingReviewCount,
    rejected_count: rejectedCount,
    approved_count: approvedCount,
    ...(input.latest_proposal
      ? {
          latest_candidate: {
            id: input.latest_proposal.id,
            version: input.latest_proposal.candidate_pack.version,
            status: input.latest_review?.status ?? input.latest_proposal.status,
          },
        }
      : {}),
    blockers,
  }
}

function hasTrustedLearningEvidence(observations: KnowledgeBaseObservation[], proposals: CandidatePackProposal[]) {
  return (
    observations.length > 0 ||
    proposals.some(
      (proposal) => proposal.learning_summary.priors.length > 0 || proposal.learning_summary.playbook_priors.length > 0,
    )
  )
}

function promotionStatus(input: {
  blockers: string[]
  latest_review?: CandidatePackReviewRecord
  pending_review_count: number
  model_quality: KnowledgePlatformDashboard["model_quality"]
}): KnowledgePlatformDashboard["promotion"]["status"] {
  if (input.latest_review?.status === "approved" && input.model_quality.status === "passing" && input.blockers.length === 0) {
    return "approved"
  }
  if (input.latest_review?.status === "rejected" || input.model_quality.status === "failing") return "blocked"
  if (input.pending_review_count > 0) return "ready-for-review"
  return "not-ready"
}

function countsBy(values: string[]) {
  return values.reduce<Record<string, number>>(
    (result, value) => ({
      ...result,
      [value]: (result[value] ?? 0) + 1,
    }),
    {},
  )
}

function improvedDriftStatus(deltas: Record<string, number>) {
  if (deltas.cause_top1_accuracy > 0 || deltas.playbook_top1_accuracy > 0 || deltas.expected_calibration_error < 0) {
    return "improved"
  }
  return "stable"
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}
