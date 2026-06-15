import { describe, expect, test } from "bun:test"
import {
  createKnowledgePlatformDashboard,
  createTelemetryCandidatePackProposal,
  dogfoodKnowledgePack,
  reviewCandidatePackProposal,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { type ModelEvaluationArtifact } from "../src/contracts/index.ts"

describe("agent mode knowledge platform dashboard", () => {
  test("summarizes telemetry learning, promotion queue, model quality, and drift for control planes", () => {
    const proposal = createTelemetryCandidatePackProposal({
      current: dogfoodKnowledgePack,
      observations: [
        knowledgeObservation({
          id: "obs-accepted",
          outcome: "accepted",
          before: 2,
          after: 0,
          received_at: "2026-06-14T01:00:00.000Z",
        }),
        knowledgeObservation({
          id: "obs-rejected",
          outcome: "rejected",
          before: 2,
          after: 2,
          received_at: "2026-06-14T02:00:00.000Z",
        }),
      ],
      created_at: "2026-06-14T03:00:00.000Z",
    })
    const review = reviewCandidatePackProposal({
      proposal,
      reviewer: "human-reviewer",
      reviewed_at: "2026-06-14T04:00:00.000Z",
      decision: "reject",
      reasons: ["candidate needs broader corpus replay"],
    })

    const dashboard = createKnowledgePlatformDashboard({
      current_pack: dogfoodKnowledgePack,
      observations: [
        knowledgeObservation({
          id: "obs-accepted",
          outcome: "accepted",
          before: 2,
          after: 0,
          received_at: "2026-06-14T01:00:00.000Z",
        }),
        knowledgeObservation({
          id: "obs-rejected",
          outcome: "rejected",
          before: 2,
          after: 2,
          received_at: "2026-06-14T02:00:00.000Z",
        }),
      ],
      quarantined: [
        {
          schema_version: 1,
          id: "quarantine-1",
          bundle_id: "bundle-bad",
          envelope_id: "telemetry-bad",
          received_at: "2026-06-14T02:30:00.000Z",
          source: { id: "anonymous", kind: "hosted", trust: "anonymous" },
          reasons: ["telemetry learning requires a trusted source", "telemetry heuristic_id contains forbidden value"],
        },
      ],
      proposals: [proposal],
      reviews: [review],
      model_evaluations: [
        modelEvaluation({
          id: "baseline",
          time: "2026-06-14T00:00:00.000Z",
          cause_top1_accuracy: 0.8,
          playbook_top1_accuracy: 0.7,
          expected_calibration_error: 0.08,
        }),
        modelEvaluation({
          id: "latest",
          time: "2026-06-14T05:00:00.000Z",
          cause_top1_accuracy: 0.7,
          playbook_top1_accuracy: 0.85,
          expected_calibration_error: 0.14,
          comparison_failures: ["candidate cause top1 accuracy regressed by 0.1, above allowed 0.05"],
        }),
      ],
      generated_at: "2026-06-14T06:00:00.000Z",
    })

    expect(dashboard).toMatchObject({
      schema_version: 1,
      generated_at: "2026-06-14T06:00:00.000Z",
      pack: { id: dogfoodKnowledgePack.id, version: dogfoodKnowledgePack.version },
      telemetry: {
        accepted_observations: 2,
        quarantined_records: 1,
        latest_observation_at: "2026-06-14T02:00:00.000Z",
        outcome_counts: { accepted: 1, rejected: 1, inconclusive: 0 },
        source_counts: { "trusted-local": 2 },
        quarantine_reason_counts: {
          "telemetry learning requires a trusted source": 1,
          "telemetry heuristic_id contains forbidden value": 1,
        },
      },
      learning: {
        heuristic_priors: [
          {
            heuristic_id: "summary-label-alias-regression",
            attempts: 2,
            success_rate: 0.5,
            mean_improvement_ratio: 0.5,
          },
        ],
        playbook_priors: [
          {
            playbook_id: "preserve-label-aliases-with-collision-tests",
            attempts: 2,
            success_rate: 0.5,
          },
        ],
      },
      promotion: {
        status: "blocked",
        pending_review_count: 0,
        rejected_count: 1,
        approved_count: 0,
        latest_candidate: { id: proposal.id, version: "0.1.1", status: "rejected" },
        blockers: ["latest candidate was rejected", "latest model evaluation is failing comparison gates"],
      },
      model_quality: {
        status: "failing",
        latest_evaluation_id: "latest",
        latest_report: {
          case_count: 5,
          cause_top1_accuracy: 0.7,
          playbook_top1_accuracy: 0.85,
          expected_calibration_error: 0.14,
        },
        failures: ["candidate cause top1 accuracy regressed by 0.1, above allowed 0.05"],
      },
      drift: {
        status: "regressed",
        baseline_evaluation_id: "baseline",
        latest_evaluation_id: "latest",
        deltas: {
          cause_top1_accuracy: -0.1,
          playbook_top1_accuracy: 0.15,
          expected_calibration_error: 0.06,
        },
        warnings: ["cause top1 accuracy regressed", "calibration error increased"],
      },
    })
  })

  test("reports missing telemetry and model evidence as not ready instead of inventing confidence", () => {
    expect(
      createKnowledgePlatformDashboard({
        current_pack: dogfoodKnowledgePack,
        observations: [],
        quarantined: [],
        proposals: [],
        reviews: [],
        model_evaluations: [],
        generated_at: "2026-06-14T06:00:00.000Z",
      }),
    ).toMatchObject({
      telemetry: {
        accepted_observations: 0,
        outcome_counts: { accepted: 0, rejected: 0, inconclusive: 0 },
      },
      learning: {
        heuristic_priors: [],
        playbook_priors: [],
      },
      promotion: {
        status: "not-ready",
        blockers: ["no trusted observations", "no candidate pack proposal", "no model evaluation report"],
      },
      model_quality: {
        status: "missing",
        failures: ["no model evaluation report"],
      },
      drift: {
        status: "missing-baseline",
        warnings: ["at least two model evaluation reports are required for drift analysis"],
      },
    })
  })

  test("scopes observations, proposals, and model evaluations to the current pack", () => {
    const currentProposal = createTelemetryCandidatePackProposal({
      current: dogfoodKnowledgePack,
      observations: [
        knowledgeObservation({
          id: "current-observation",
          outcome: "accepted",
          before: 2,
          after: 0,
          received_at: "2026-06-14T01:00:00.000Z",
        }),
      ],
      created_at: "2026-06-14T02:00:00.000Z",
    })
    const foreignPack = { ...dogfoodKnowledgePack, id: "foreign-pack", version: "9.9.9" }
    const foreignProposal = createTelemetryCandidatePackProposal({
      current: foreignPack,
      observations: [
        knowledgeObservation({
          id: "foreign-observation",
          outcome: "rejected",
          before: 2,
          after: 2,
          received_at: "2026-06-14T03:00:00.000Z",
          pack: foreignPack,
        }),
      ],
      created_at: "2026-06-14T04:00:00.000Z",
    })

    expect(
      createKnowledgePlatformDashboard({
        current_pack: dogfoodKnowledgePack,
        observations: [
          knowledgeObservation({
            id: "current-observation",
            outcome: "accepted",
            before: 2,
            after: 0,
            received_at: "2026-06-14T01:00:00.000Z",
          }),
          knowledgeObservation({
            id: "foreign-observation",
            outcome: "rejected",
            before: 2,
            after: 2,
            received_at: "2026-06-14T03:00:00.000Z",
            pack: foreignPack,
          }),
        ],
        quarantined: [],
        proposals: [currentProposal, foreignProposal],
        reviews: [
          reviewCandidatePackProposal({
            proposal: foreignProposal,
            reviewer: "human-reviewer",
            reviewed_at: "2026-06-14T05:00:00.000Z",
            decision: "reject",
            reasons: ["foreign candidate rejected"],
          }),
        ],
        model_evaluations: [
          modelEvaluation({
            id: "current-model",
            time: "2026-06-14T02:30:00.000Z",
            cause_top1_accuracy: 0.9,
            playbook_top1_accuracy: 0.8,
            expected_calibration_error: 0.05,
            comparison_failures: [],
          }),
          modelEvaluation({
            id: "foreign-model",
            time: "2026-06-14T06:00:00.000Z",
            cause_top1_accuracy: 0.1,
            playbook_top1_accuracy: 0.1,
            expected_calibration_error: 0.5,
            comparison_failures: ["foreign model failed"],
            pack: foreignPack,
          }),
        ],
        generated_at: "2026-06-14T07:00:00.000Z",
      }),
    ).toMatchObject({
      telemetry: {
        accepted_observations: 1,
        latest_observation_at: "2026-06-14T01:00:00.000Z",
        outcome_counts: { accepted: 1, rejected: 0, inconclusive: 0 },
      },
      promotion: {
        status: "ready-for-review",
        pending_review_count: 1,
        rejected_count: 0,
        latest_candidate: { id: currentProposal.id, version: "0.1.1", status: "pending-human-review" },
        blockers: [],
      },
      model_quality: {
        status: "passing",
        latest_evaluation_id: "current-model",
      },
    })
  })

  test("blocks approved promotion when the latest model evaluation has no comparison gate", () => {
    const proposal = createTelemetryCandidatePackProposal({
      current: dogfoodKnowledgePack,
      observations: [
        knowledgeObservation({
          id: "obs-approved",
          outcome: "accepted",
          before: 2,
          after: 0,
          received_at: "2026-06-14T01:00:00.000Z",
        }),
      ],
      created_at: "2026-06-14T02:00:00.000Z",
    })

    expect(
      createKnowledgePlatformDashboard({
        current_pack: dogfoodKnowledgePack,
        observations: [
          knowledgeObservation({
            id: "obs-approved",
            outcome: "accepted",
            before: 2,
            after: 0,
            received_at: "2026-06-14T01:00:00.000Z",
          }),
        ],
        quarantined: [],
        proposals: [proposal],
        reviews: [approvedReview(proposal)],
        model_evaluations: [
          modelEvaluation({
            id: "ungated-model",
            time: "2026-06-14T03:00:00.000Z",
            cause_top1_accuracy: 0.9,
            playbook_top1_accuracy: 0.8,
            expected_calibration_error: 0.05,
          }),
        ],
        generated_at: "2026-06-14T04:00:00.000Z",
      }),
    ).toMatchObject({
      promotion: {
        status: "blocked",
        blockers: ["latest model evaluation is failing comparison gates"],
      },
      model_quality: {
        status: "failing",
        failures: ["no model comparison report"],
      },
    })
  })
})

function knowledgeObservation(input: {
  id: string
  outcome: "accepted" | "rejected" | "inconclusive"
  before: number
  after: number
  received_at: string
  pack?: typeof dogfoodKnowledgePack
}) {
  return {
    schema_version: 1 as const,
    id: input.id,
    bundle_id: "bundle-learning",
    envelope_id: input.id,
    received_at: input.received_at,
    source: { id: "local-dogfood", kind: "local" as const, trust: "trusted-local" as const },
    metadata: {
      platform: "win32",
      runtime: "bun",
      app: "opencode",
      framework: "performance-lab",
      source_trust: "trusted-local",
    },
    observation: {
      id: input.id,
      time: input.received_at,
      pack_id: (input.pack ?? dogfoodKnowledgePack).id,
      pack_version: (input.pack ?? dogfoodKnowledgePack).version,
      finding_id: "summary-alias",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent" as const,
      outcome: input.outcome,
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
      before: input.before,
      after: input.after,
    },
  }
}

function modelEvaluation(input: {
  id: string
  time: string
  cause_top1_accuracy: number
  playbook_top1_accuracy: number
  expected_calibration_error: number
  comparison_failures?: string[]
  pack?: typeof dogfoodKnowledgePack
}): ModelEvaluationArtifact {
  return {
    id: input.id,
    time: input.time,
    pack_id: (input.pack ?? dogfoodKnowledgePack).id,
    pack_version: (input.pack ?? dogfoodKnowledgePack).version,
    source_attempt_ids: [],
    report: {
      case_count: 5,
      cause_top1_accuracy: input.cause_top1_accuracy,
      cause_top_k_accuracy: input.cause_top1_accuracy,
      playbook_top1_accuracy: input.playbook_top1_accuracy,
      mean_reciprocal_rank: 0.8,
      brier_score: 0.2,
      expected_calibration_error: input.expected_calibration_error,
      calibration: {
        buckets: [{ range: "0.6-0.8", count: 5, average_confidence: 0.7, observed_success_rate: 0.8 }],
      },
    },
    comparison: input.comparison_failures
      ? {
          passed: input.comparison_failures.length === 0,
          failures: input.comparison_failures,
          deltas: {},
        }
      : undefined,
  }
}

function approvedReview(proposal: ReturnType<typeof createTelemetryCandidatePackProposal>) {
  return reviewCandidatePackProposal({
    proposal,
    reviewer: "human-reviewer",
    reviewed_at: "2026-06-14T03:30:00.000Z",
    decision: "approve",
    reasons: ["approved after review"],
    promotion_decision: {
      approved: true,
      reasons: [],
      current_pack: proposal.current_pack,
      candidate_pack: proposal.candidate_pack_ref,
    },
  })
}
