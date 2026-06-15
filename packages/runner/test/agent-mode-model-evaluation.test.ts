import { describe, expect, test } from "bun:test"
import {
  assertKnowledgePackMetadata,
  createDogfoodAgentModePlan,
  createLearningObservation,
  createModelEvaluationCase,
  createRunDiagnosisArtifact,
  dogfoodKnowledgePack,
  evaluateModel,
  rankKnownProblems,
  rankRepairPlaybooks,
  summarizeLearning,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode probabilistic model evaluation", () => {
  test("requires metadata around causes and solutions", () => {
    expect(assertKnowledgePackMetadata(dogfoodKnowledgePack)).toEqual([])
    expect(dogfoodKnowledgePack.heuristics.every((heuristic) => heuristic.metadata.kind === "cause")).toBe(true)
    expect(dogfoodKnowledgePack.playbooks.every((playbook) => playbook.metadata.kind === "solution")).toBe(true)
  })

  test("ranks problem causes and repair playbooks together", () => {
    const evidence = createEvidenceRecord({
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })

    const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })
    const solutions = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence, causes })

    expect(causes[0]?.id).toBe("summary-label-alias-regression")
    expect(solutions[0]?.id).toBe("preserve-label-aliases-with-collision-tests")
    expect(solutions[0]?.cause_ids).toEqual(["summary-label-alias-regression"])
    expect(solutions[0]?.metadata.safe_for_agent).toBe(true)
    expect(solutions[0]?.confidence).toBeGreaterThan(0.7)
  })

  test("creates a shared advisory diagnosis artifact from run evidence", () => {
    const diagnosis = createRunDiagnosisArtifact({
      output_dir: "/runs/summary",
      generated_at: "2026-06-14T00:00:00.000Z",
      evidence: [summaryAliasEvidence()],
      pack: dogfoodKnowledgePack,
    })

    expect(diagnosis).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "shared-diagnosis",
      generated_at: "2026-06-14T00:00:00.000Z",
      output_dir: "/runs/summary",
      knowledge_pack: {
        id: dogfoodKnowledgePack.id,
        version: dogfoodKnowledgePack.version,
      },
      policy: {
        normal_mode: "advisory-only",
        agent_mode: "explicit-agent-mode-required",
        autonomous_repair: false,
      },
      entries: [
        {
          finding_id: "summary-alias-regression",
          evidence_ref: "/runs/summary/evidence.jsonl#summary-alias-regression",
          recommendation: "prepare-agent-plan",
          selected_cause: {
            id: "summary-label-alias-regression",
            confidence: expect.any(Number),
          },
          selected_playbook: {
            id: "preserve-label-aliases-with-collision-tests",
            risk: "medium",
            safe_for_agent: true,
          },
        },
      ],
    })
    const entry = diagnosis.entries[0] as unknown as {
      ranked_causes: Array<{ rationale: string[] }>
      ranked_playbooks: Array<{ cause_ids: string[] }>
      missing_evidence: string[]
    }
    expect(entry.ranked_causes[0]?.rationale).toContain("legacy-alias-missing matched at 0.9")
    expect(entry.ranked_playbooks[0]?.cause_ids).toEqual(["summary-label-alias-regression"])
    expect(entry.missing_evidence).toContain("raw-label-compatibility-break")
  })

  test("plans from ranked repair playbooks instead of a heuristic default playbook", () => {
    const evidence = summaryAliasEvidence()
    const defaultPlaybook = dogfoodKnowledgePack.playbooks.find(
      (playbook) => playbook.id === "preserve-label-aliases-with-collision-tests",
    )!
    const preferredPlaybook = {
      ...defaultPlaybook,
      id: "preserve-label-aliases-with-runtime-guard",
      title: "Preserve labels behind a runtime guard",
      risk: "low" as const,
      allowed_paths: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      metadata: {
        ...defaultPlaybook.metadata,
        tags: [...defaultPlaybook.metadata.tags, "runtime-guard"],
        fixes_causes: ["summary-label-alias-regression"],
      },
    }
    const pack = {
      ...dogfoodKnowledgePack,
      playbooks: [...dogfoodKnowledgePack.playbooks, preferredPlaybook],
    }
    const learning = summarizeLearning([
      createLearningObservation({
        id: "preferred-success",
        time: "2026-06-13T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-alias",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: preferredPlaybook.id,
        actor: "human",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 2,
        after: 0,
      }),
      createLearningObservation({
        id: "default-rejected",
        time: "2026-06-13T00:01:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-alias",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: defaultPlaybook.id,
        actor: "agent",
        outcome: "rejected",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 2,
        after: 2,
      }),
    ])
    const causes = rankKnownProblems({ pack, evidence, learning })
    const solutions = rankRepairPlaybooks({ pack, evidence, causes, learning })
    const plan = createDogfoodAgentModePlan({ pack, evidence, evidence_paths: ["runs/evidence.jsonl"], learning })

    expect(solutions[0]?.id).toBe(preferredPlaybook.id)
    expect(plan.selected_hypothesis.playbook_id).toBe(defaultPlaybook.id)
    expect(plan.selected_playbook.id).toBe(preferredPlaybook.id)
    expect(plan.task.allowed_paths).toEqual(preferredPlaybook.allowed_paths)
  })

  test("weights signal evidence quality separately from reported confidence", () => {
    const evidence = createEvidenceRecord({
      finding_id: "ambiguous-low-quality-alias",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.99 },
        { id: "generic-package-imports-app-service", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })

    const hypotheses = rankKnownProblems({
      pack: dogfoodKnowledgePack,
      evidence,
      signal_quality: [
        { signal_id: "legacy-alias-missing", quality: 0.1, reason: "flaky timeout log" },
        { signal_id: "generic-package-imports-app-service", quality: 0.95, reason: "deterministic typecheck" },
      ],
    })

    expect(hypotheses[0]?.id).toBe("adapter-boundary-leak")
    expect(hypotheses.find((hypothesis) => hypothesis.id === "summary-label-alias-regression")?.rationale).toContain(
      "legacy-alias-missing evidence quality 0.1: flaky timeout log",
    )
  })

  test("uses environment context when ranking solution applicability", () => {
    const evidence = summaryAliasEvidence()
    const defaultPlaybook = dogfoodKnowledgePack.playbooks.find(
      (playbook) => playbook.id === "preserve-label-aliases-with-collision-tests",
    )!
    const nodePlaybook = {
      ...defaultPlaybook,
      id: "preserve-label-aliases-for-node-reporters",
      title: "Preserve labels for Node reporters",
      metadata: {
        ...defaultPlaybook.metadata,
        applies_to: {
          runtimes: ["node"],
          frameworks: ["performance-lab"],
          platforms: ["linux"],
          apps: ["node-service"],
        },
      },
    }
    const pack = {
      ...dogfoodKnowledgePack,
      playbooks: [...dogfoodKnowledgePack.playbooks, nodePlaybook],
    }
    const causes = rankKnownProblems({ pack, evidence })
    const solutions = rankRepairPlaybooks({
      pack,
      evidence,
      causes,
      context: { runtimes: ["node"], frameworks: ["performance-lab"], platforms: ["linux"], apps: ["node-service"] },
    })

    expect(solutions[0]?.id).toBe(nodePlaybook.id)
    expect(solutions[0]?.rationale).toContain("context matched runtime node")
    expect(solutions[0]?.rationale).toContain("context matched app node-service")
  })

  test("evaluates a golden corpus for top-k cause and solution quality", () => {
    const report = evaluateModel({
      pack: dogfoodKnowledgePack,
      top_k: 2,
      cases: [
        createModelEvaluationCase({
          id: "summary-alias",
          evidence: createEvidenceRecord({
            finding_id: "summary-alias",
            measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
            symptoms: [
              { id: "legacy-alias-missing", confidence: 0.9 },
              { id: "label-collision-risk", confidence: 0.7 },
            ],
            hypotheses: [],
            repairs: [],
            verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
          }),
          expected_causes: ["summary-label-alias-regression"],
          expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
          accepted: true,
        }),
        createModelEvaluationCase({
          id: "adapter-boundary",
          evidence: createEvidenceRecord({
            finding_id: "adapter-boundary",
            measured_facts: [{ metric: "typecheck_errors", before: 0, after: 3, unit: "count" }],
            symptoms: [
              { id: "generic-package-imports-app-service", confidence: 0.95 },
              { id: "typecheck-fails-outside-source-app", confidence: 0.8 },
            ],
            hypotheses: [],
            repairs: [],
            verification: { workload: "runner-adapter-boundary", minimum_improvement_ratio: 1 },
          }),
          expected_causes: ["adapter-boundary-leak"],
          expected_playbooks: ["move-app-service-behind-adapter-port"],
          accepted: true,
        }),
      ],
    })

    expect(report.case_count).toBe(2)
    expect(report.cause_top1_accuracy).toBe(1)
    expect(report.cause_top_k_accuracy).toBe(1)
    expect(report.playbook_top1_accuracy).toBe(1)
    expect(report.mean_reciprocal_rank).toBe(1)
  })

  test("calibrates confidence buckets against observed outcomes", () => {
    const report = evaluateModel({
      pack: dogfoodKnowledgePack,
      top_k: 1,
      cases: [
        createModelEvaluationCase({
          id: "accepted-high-confidence",
          evidence: createEvidenceRecord({
            finding_id: "accepted-high-confidence",
            measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
            symptoms: [
              { id: "legacy-alias-missing", confidence: 0.9 },
              { id: "raw-label-compatibility-break", confidence: 0.8 },
              { id: "label-collision-risk", confidence: 0.8 },
            ],
            hypotheses: [],
            repairs: [],
            verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
          }),
          expected_causes: ["summary-label-alias-regression"],
          expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
          accepted: true,
        }),
        createModelEvaluationCase({
          id: "rejected-mid-confidence",
          evidence: createEvidenceRecord({
            finding_id: "rejected-mid-confidence",
            measured_facts: [{ metric: "failing_tests", before: 0, after: 1, unit: "count" }],
            symptoms: [{ id: "generic-package-imports-app-service", confidence: 0.5 }],
            hypotheses: [],
            repairs: [],
            verification: { workload: "runner-adapter-boundary", minimum_improvement_ratio: 1 },
          }),
          expected_causes: ["adapter-boundary-leak"],
          expected_playbooks: ["move-app-service-behind-adapter-port"],
          accepted: false,
        }),
      ],
    })

    expect(report.calibration.buckets).toContainEqual({
      range: "0.8-1.0",
      count: 1,
      average_confidence: 0.99,
      observed_success_rate: 1,
    })
    expect(report.calibration.buckets).toContainEqual({
      range: "0.4-0.6",
      count: 1,
      average_confidence: 0.48,
      observed_success_rate: 0,
    })
    expect(report.brier_score).toBeGreaterThan(0)
    expect(report.expected_calibration_error).toBeGreaterThan(0)
  })

  test("confident confirming evidence cannot lower confidence and contradictory evidence lowers it", () => {
    const base = createEvidenceRecord({
      finding_id: "summary-alias-base",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 1, unit: "count" }],
      symptoms: [{ id: "legacy-alias-missing", confidence: 0.7 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })
    const confirmed = createEvidenceRecord({
      ...base,
      symptoms: [...base.symptoms, { id: "label-collision-risk", confidence: 0.8 }],
    })
    const contradicted = createEvidenceRecord({
      ...base,
      symptoms: [...base.symptoms, { id: "legacy-alias-present", confidence: 0.9 }],
    })

    const baseScore = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: base })[0]?.confidence ?? 0
    const confirmedScore = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: confirmed })[0]?.confidence ?? 0
    const contradictedScore = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: contradicted })[0]?.confidence ?? 0

    expect(confirmedScore).toBeGreaterThanOrEqual(baseScore)
    expect(contradictedScore).toBeLessThan(baseScore)
  })
})

function summaryAliasEvidence() {
  return createEvidenceRecord({
    finding_id: "summary-alias-regression",
    measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
    symptoms: [
      { id: "legacy-alias-missing", confidence: 0.9 },
      { id: "label-collision-risk", confidence: 0.7 },
    ],
    hypotheses: [],
    repairs: [],
    verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
  })
}
