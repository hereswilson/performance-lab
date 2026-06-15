import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
  createDogfoodAgentModePlan,
  createLearningObservation,
  dogfoodKnowledgePack,
  rankKnownProblems,
  summarizeLearning,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { LocalLearningStore } from "../src/modules/agent-mode/Infrastructure/local-learning-store.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode self-building local knowledge", () => {
  test("appends run outcomes to a local learning journal without mutating the static pack", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-learning-"))
    const store = new LocalLearningStore(join(root, "learning.jsonl"))
    const before = dogfoodKnowledgePack.heuristics.find((heuristic) => heuristic.id === "summary-label-alias-regression")

    try {
      await store.append(
        createLearningObservation({
          id: "learn-1",
          time: "2026-06-12T00:00:00.000Z",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
          finding_id: "opencode-summary-alias",
          heuristic_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
          actor: "agent",
          outcome: "accepted",
          verification_workload: "opencode-memory-harness",
          metric: "failing_tests",
          before: 2,
          after: 0,
        }),
      )

      const observations = await store.readAll()

      expect(observations).toHaveLength(1)
      expect(observations[0]?.after).toBe(0)
      expect(dogfoodKnowledgePack.heuristics.find((heuristic) => heuristic.id === "summary-label-alias-regression")).toEqual(before)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("turns local outcomes into bounded heuristic priors", () => {
    const learning = summarizeLearning([
      createLearningObservation({
        id: "learn-1",
        time: "2026-06-12T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "one",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "agent",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 2,
        after: 0,
      }),
      createLearningObservation({
        id: "learn-2",
        time: "2026-06-12T00:01:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "two",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "human",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 1,
        after: 0,
      }),
      createLearningObservation({
        id: "learn-3",
        time: "2026-06-12T00:02:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "three",
        heuristic_id: "adapter-boundary-leak",
        playbook_id: "move-app-service-behind-adapter-port",
        actor: "agent",
        outcome: "rejected",
        verification_workload: "runner-adapter-boundary",
        metric: "typecheck_errors",
        before: 3,
        after: 3,
      }),
    ])

    expect(learning.priors.find((prior) => prior.heuristic_id === "summary-label-alias-regression")).toMatchObject({
      attempts: 2,
      accepted: 2,
      rejected: 0,
      adjustment: 0.12,
    })
    expect(learning.priors.find((prior) => prior.heuristic_id === "adapter-boundary-leak")).toMatchObject({
      attempts: 1,
      accepted: 0,
      rejected: 1,
      adjustment: -0.04,
    })
  })

  test("tracks effect sizes separately from acceptance counts", () => {
    const learning = summarizeLearning([
      createLearningObservation({
        id: "small-improvement",
        time: "2026-06-12T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-small",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "agent",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 10,
        after: 5,
      }),
      createLearningObservation({
        id: "large-improvement",
        time: "2026-06-12T00:01:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-large",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "human",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 10,
        after: 0,
      }),
      createLearningObservation({
        id: "no-improvement",
        time: "2026-06-12T00:02:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-none",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "agent",
        outcome: "rejected",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 10,
        after: 10,
      }),
    ])

    expect(learning.priors[0]).toMatchObject({
      attempts: 3,
      mean_improvement_ratio: 0.5,
      mean_accepted_improvement_ratio: 0.75,
    })
    expect(learning.playbook_priors[0]).toMatchObject({
      attempts: 3,
      mean_improvement_ratio: 0.5,
      mean_accepted_improvement_ratio: 0.75,
    })
  })

  test("uses learned priors to adjust rankings without overpowering current evidence", () => {
    const evidence = createEvidenceRecord({
      finding_id: "ambiguous-agent-mode-failure",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 1, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.6 },
        { id: "generic-package-imports-app-service", confidence: 0.6 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })
    const learning = summarizeLearning([
      ...Array.from({ length: 4 }, (_, index) =>
        createLearningObservation({
          id: `learn-${index}`,
          time: "2026-06-12T00:00:00.000Z",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
          finding_id: `alias-${index}`,
          heuristic_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
          actor: "agent",
          outcome: "accepted",
          verification_workload: "opencode-memory-harness",
          metric: "failing_tests",
          before: 1,
          after: 0,
        }),
      ),
      createLearningObservation({
        id: "learn-reject",
        time: "2026-06-12T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "adapter",
        heuristic_id: "adapter-boundary-leak",
        playbook_id: "move-app-service-behind-adapter-port",
        actor: "agent",
        outcome: "rejected",
        verification_workload: "runner-adapter-boundary",
        metric: "typecheck_errors",
        before: 1,
        after: 1,
      }),
    ])

    const hypotheses = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence, learning })

    expect(hypotheses[0]?.id).toBe("summary-label-alias-regression")
    expect(hypotheses[0]?.rationale).toContain("local learning adjustment +0.16")
  })

  test("creates a dogfood plan with a learning-adjusted confidence trail", () => {
    const evidence = createEvidenceRecord({
      finding_id: "summary-alias-repeat",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
      symptoms: [{ id: "legacy-alias-missing", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })
    const learning = summarizeLearning([
      createLearningObservation({
        id: "learn-1",
        time: "2026-06-12T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "previous",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        actor: "agent",
        outcome: "accepted",
        verification_workload: "opencode-memory-harness",
        metric: "failing_tests",
        before: 2,
        after: 0,
      }),
    ])

    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence,
      evidence_paths: ["runs/repeat/evidence.json"],
      learning,
    })

    expect(plan.selected_hypothesis.id).toBe("summary-label-alias-regression")
    expect(plan.selected_hypothesis.learning).toMatchObject({ attempts: 1, accepted: 1 })
  })
})
