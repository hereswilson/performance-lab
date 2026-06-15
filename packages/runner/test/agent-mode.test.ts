import { describe, expect, test } from "bun:test"
import {
  createDogfoodAgentModePlan,
  dogfoodKnowledgePack,
  rankKnownProblems,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode dogfood knowledge pack", () => {
  test("ships seed heuristics from the first extraction dogfood issues", () => {
    expect(dogfoodKnowledgePack.heuristics.map((heuristic) => heuristic.id)).toEqual([
      "stale-local-file-dependency",
      "summary-label-alias-regression",
      "cache-hit-background-sampler",
      "adapter-boundary-leak",
      "test-timeout-contract",
      "node-file-watcher-growth",
      "react-renderer-dom-retention",
      "electron-ipc-listener-leak",
      "websocket-session-retention",
      "startup-preload-regression",
    ])
  })

  test("ships broader runtime and framework performance heuristics", () => {
    expect(
      dogfoodKnowledgePack.heuristics.map((heuristic) => ({
        id: heuristic.id,
        runtimes: heuristic.metadata.applies_to.runtimes,
        frameworks: heuristic.metadata.applies_to.frameworks,
      })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "node-file-watcher-growth", runtimes: expect.arrayContaining(["node"]) }),
        expect.objectContaining({ id: "react-renderer-dom-retention", frameworks: expect.arrayContaining(["react"]) }),
        expect.objectContaining({ id: "electron-ipc-listener-leak", frameworks: expect.arrayContaining(["electron"]) }),
        expect.objectContaining({ id: "websocket-session-retention", frameworks: expect.arrayContaining(["websocket"]) }),
        expect.objectContaining({ id: "startup-preload-regression", frameworks: expect.arrayContaining(["electron"]) }),
      ]),
    )
  })

  test("ranks known problems from measured evidence without mixing in repairs", () => {
    const evidence = createEvidenceRecord({
      finding_id: "opencode-file-dependency-copy",
      measured_facts: [{ metric: "compatibility_test_failures", before: 0, after: 2, unit: "count" }],
      symptoms: [
        { id: "file-dependency-copy-stale", confidence: 0.95 },
        { id: "test-fails-after-package-change", confidence: 0.8 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-compatibility", minimum_improvement_ratio: 1 },
    })

    const hypotheses = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })

    expect(hypotheses[0]?.id).toBe("stale-local-file-dependency")
    expect(hypotheses[0]?.confidence).toBeGreaterThan(0.8)
    expect(evidence.repairs).toEqual([])
  })

  test("creates a bounded TDD agent task from the top dogfood hypothesis", () => {
    const evidence = createEvidenceRecord({
      finding_id: "opencode-summary-alias",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })

    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence,
      evidence_paths: ["runs/dogfood/summary-alias/evidence.json"],
    })

    expect(plan.selected_hypothesis.id).toBe("summary-label-alias-regression")
    expect(plan.task.process).toEqual(["characterize", "patch", "test", "verify"])
    expect(plan.task.required_tests[0]).toContain("characterization")
    expect(plan.task.allowed_paths).toContain("packages/runner/src/modules/artifact-reporting")
    expect(plan.task.verification_workload).toBe("opencode-memory-harness")
  })

  test("ranks broad Electron and Node performance causes from measured evidence", () => {
    const cases = [
      {
        expected: "node-file-watcher-growth",
        symptoms: [
          { id: "watcher-count-grows", confidence: 0.9 },
          { id: "fs-event-handles-retained", confidence: 0.8 },
        ],
      },
      {
        expected: "react-renderer-dom-retention",
        symptoms: [
          { id: "dom-nodes-grow-after-navigation", confidence: 0.9 },
          { id: "react-root-not-unmounted", confidence: 0.8 },
        ],
      },
      {
        expected: "electron-ipc-listener-leak",
        symptoms: [
          { id: "ipc-listener-count-grows", confidence: 0.9 },
          { id: "window-close-retains-listeners", confidence: 0.8 },
        ],
      },
      {
        expected: "websocket-session-retention",
        symptoms: [
          { id: "websocket-close-leaves-session", confidence: 0.9 },
          { id: "close-wait-sockets-accumulate", confidence: 0.8 },
        ],
      },
      {
        expected: "startup-preload-regression",
        symptoms: [
          { id: "startup-duration-regressed", confidence: 0.9 },
          { id: "main-process-eager-imports", confidence: 0.8 },
        ],
      },
    ]

    expect(
      cases.map((item) =>
        rankKnownProblems({
          pack: dogfoodKnowledgePack,
          evidence: createEvidenceRecord({
            finding_id: item.expected,
            measured_facts: [{ metric: "delta", before: 0, after: 1, unit: "count" }],
            symptoms: item.symptoms,
            hypotheses: [],
            repairs: [],
            verification: { workload: "electron-pressure", minimum_improvement_ratio: 1 },
          }),
        })[0]?.id,
      ),
    ).toEqual(cases.map((item) => item.expected))
  })
})
