import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import {
  assertModelCorpusQuality,
  auditKnowledgeModelLinkage,
  assertKnowledgePackSchema,
  compareModelEvaluations,
  createLearningObservation,
  createModelEvaluationCase,
  createSeededScoringModel,
  createTelemetryEnvelope,
  dogfoodKnowledgePack,
  evaluateModel,
  rankKnownProblems,
  rankRepairPlaybooks,
  redactTelemetryEnvelope,
  summarizeLearning,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { LocalModelCorpusStore } from "../src/modules/agent-mode/Infrastructure/local-model-corpus-store.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode model completion contracts", () => {
  test("loads a versioned corpus from disk and evaluates it", async () => {
    const corpus = await new LocalModelCorpusStore(
      join(import.meta.dir, "fixtures", "agent-mode", "corpora", "v1", "dogfood-smoke.json"),
    ).read()
    const report = evaluateModel({ pack: dogfoodKnowledgePack, cases: corpus.cases, top_k: 1 })

    expect(corpus.schema_version).toBe(1)
    expect(corpus.pack_version).toBe(dogfoodKnowledgePack.version)
    expect(report.case_count).toBe(15)
    expect(report.cause_top1_accuracy).toBe(1)
    expect(report.playbook_top1_accuracy).toBe(1)
    expect(
      assertModelCorpusQuality({
        pack: dogfoodKnowledgePack,
        corpus,
        requirements: {
          minimum_cases: 15,
          minimum_contradictory_cases: dogfoodContradictionSignals().length,
          require_accepted_and_rejected: true,
          required_causes: [
            "stale-local-file-dependency",
            "summary-label-alias-regression",
            "cache-hit-background-sampler",
            "adapter-boundary-leak",
            "test-timeout-contract",
          ],
          required_playbooks: [
            "refresh-file-dependency-and-add-wiring-test",
            "preserve-label-aliases-with-collision-tests",
            "prove-cache-hit-does-not-start-sampler",
            "move-app-service-behind-adapter-port",
            "codify-harness-timeout-contract",
          ],
          required_runtimes: ["bun", "node"],
          required_frameworks: ["performance-lab", "electron", "react"],
          required_platforms: ["windows", "linux"],
          required_apps: ["opencode", "generic-electron"],
          required_techniques: ["compatibility", "architecture", "cache", "test-contract"],
          required_contradiction_signals: dogfoodContradictionSignals(),
        },
      }),
    ).toEqual([])
  })

  test("keeps broader contradictory-evidence fixtures in the release corpus", async () => {
    const corpus = await new LocalModelCorpusStore(
      join(import.meta.dir, "fixtures", "agent-mode", "corpora", "v1", "dogfood-smoke.json"),
    ).read()
    const contradictoryCases = corpus.cases.filter((item) => item.metadata?.techniques.includes("contradictory-evidence"))
    const contradictionSignals = dogfoodContradictionSignals()

    expect(contradictoryCases.map((item) => item.id)).toEqual([
      "stale-file-dependency-contradicted",
      "summary-alias-contradicted",
      "cache-hit-contradicted",
      "adapter-boundary-contradicted",
      "timeout-contract-contradicted",
      "file-watcher-contradicted",
      "react-renderer-contradicted",
      "ipc-listener-contradicted",
      "websocket-session-contradicted",
      "startup-preload-contradicted",
    ])
    expect(contradictoryCases).toHaveLength(contradictionSignals.length)
    const coveredSignals = new Set(contradictoryCases.flatMap((item) => item.evidence.symptoms.map((symptom) => symptom.id)))
    expect(contradictionSignals.filter((signal) => !coveredSignals.has(signal))).toEqual([])
    for (const item of contradictoryCases) {
      const expectedCause = item.expected_causes[0]
      const heuristic = dogfoodKnowledgePack.heuristics.find((candidate) => candidate.id === expectedCause)
      const contradictionIDs = new Set((heuristic?.contradictions ?? []).map((signal) => signal.id))
      const withoutContradiction = {
        ...item.evidence,
        symptoms: item.evidence.symptoms.filter((symptom) => !contradictionIDs.has(symptom.id)),
      }
      const contradictedScore =
        rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: item.evidence }).find((cause) => cause.id === expectedCause)
          ?.confidence ?? 0
      const baselineScore =
        rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: withoutContradiction }).find(
          (cause) => cause.id === expectedCause,
        )?.confidence ?? 0

      expect(contradictedScore).toBeLessThan(baselineScore)
    }
    expect(evaluateModel({ pack: dogfoodKnowledgePack, cases: corpus.cases, top_k: 1 })).toMatchObject({
      case_count: 15,
      cause_top1_accuracy: 1,
      playbook_top1_accuracy: 1,
    })
  })

  test("validates pack schema and version compatibility", () => {
    expect(assertKnowledgePackSchema({ pack: dogfoodKnowledgePack, expected_schema_version: 1 })).toEqual([])
    const violations = assertKnowledgePackSchema({
      pack: {
        ...dogfoodKnowledgePack,
        schema_version: 2,
        heuristics: [{ ...dogfoodKnowledgePack.heuristics[0]!, metadata: { ...dogfoodKnowledgePack.heuristics[0]!.metadata, required_evidence: [] } }],
      },
      expected_schema_version: 1,
    })

    expect(violations).toEqual(expect.arrayContaining([
      "performance-lab-dogfood schema version 2 is not compatible with expected version 1",
      "stale-local-file-dependency must declare required evidence",
      "preserve-label-aliases-with-collision-tests fixes unknown cause summary-label-alias-regression",
    ]))
  })

  test("audits heuristic, playbook, corpus, and learning linkage as one known model graph", async () => {
    const corpus = await new LocalModelCorpusStore(
      join(import.meta.dir, "fixtures", "agent-mode", "corpora", "v1", "dogfood-smoke.json"),
    ).read()
    const observation = createLearningObservation({
      id: "learn-known",
      time: "2026-06-14T00:00:00.000Z",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      finding_id: "summary-alias",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: "accepted",
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
      before: 2,
      after: 0,
    })
    const learning = summarizeLearning([observation])

    expect(
      auditKnowledgeModelLinkage({
        pack: dogfoodKnowledgePack,
        expected_schema_version: 1,
        corpus,
        observations: [observation],
        learning,
      }),
    ).toMatchObject({
      known: true,
      violations: [],
      pack: {
        heuristic_count: dogfoodKnowledgePack.heuristics.length,
        playbook_count: dogfoodKnowledgePack.playbooks.length,
      },
      corpus: {
        case_count: 15,
      },
      learning: {
        observation_count: 1,
        heuristic_prior_count: 1,
        playbook_prior_count: 1,
      },
    })
  })

  test("reports unknown or disconnected heuristic/playbook references across model inputs", () => {
    const unknownObservation = createLearningObservation({
      id: "learn-unknown",
      time: "2026-06-14T00:00:00.000Z",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      finding_id: "summary-alias",
      heuristic_id: "unknown-cause",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: "accepted",
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
      before: 2,
      after: 0,
    })
    const learning = summarizeLearning([
      unknownObservation,
      createLearningObservation({
        ...unknownObservation,
        id: "learn-unknown-playbook",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "unknown-playbook",
      }),
    ])
    const audit = auditKnowledgeModelLinkage({
      pack: {
        ...dogfoodKnowledgePack,
        heuristics: [{ ...dogfoodKnowledgePack.heuristics[0]!, playbook_id: "missing-default-playbook" }],
        playbooks: [{ ...dogfoodKnowledgePack.playbooks[0]!, metadata: { ...dogfoodKnowledgePack.playbooks[0]!.metadata, fixes_causes: ["missing-cause"] } }],
      },
      expected_schema_version: 1,
      corpus: {
        schema_version: 1,
        id: "unknown-corpus",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: "9.9.9",
        cases: [
          createModelEvaluationCase({
            id: "unknown-case",
            evidence: summaryAliasEvidence(),
            expected_causes: ["unknown-cause"],
            expected_playbooks: ["unknown-playbook"],
            accepted: true,
          }),
        ],
      },
      observations: [unknownObservation],
      learning,
    })

    expect(audit.known).toBe(false)
    expect(audit.violations).toEqual(
      expect.arrayContaining([
        "stale-local-file-dependency references unknown playbook missing-default-playbook",
        "refresh-file-dependency-and-add-wiring-test fixes unknown cause missing-cause",
        "model corpus unknown-corpus pack performance-lab-dogfood@9.9.9 does not match pack performance-lab-dogfood@0.1.0",
        "model corpus expects unknown cause unknown-cause",
        "model corpus expects unknown playbook unknown-playbook",
        "learning observation learn-unknown references unknown heuristic unknown-cause",
        "learning observation learn-unknown playbook preserve-label-aliases-with-collision-tests does not fix heuristic unknown-cause",
        "learning prior references unknown heuristic unknown-cause",
        "learning playbook prior references unknown playbook unknown-playbook",
      ]),
    )
  })

  test("reports corpus quality gaps for release gates", () => {
    expect(
      assertModelCorpusQuality({
        pack: dogfoodKnowledgePack,
        corpus: {
          schema_version: 1,
          id: "thin-corpus",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
          cases: [
            createModelEvaluationCase({
              id: "summary-alias",
              evidence: summaryAliasEvidence(),
              expected_causes: ["summary-label-alias-regression"],
              expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
              accepted: true,
            }),
          ],
        },
        requirements: {
          minimum_cases: 2,
          require_accepted_and_rejected: true,
          required_causes: ["summary-label-alias-regression", "adapter-boundary-leak"],
          required_playbooks: ["preserve-label-aliases-with-collision-tests", "move-app-service-behind-adapter-port"],
          required_runtimes: ["bun", "node"],
          required_frameworks: ["performance-lab", "electron"],
          required_apps: ["opencode", "generic-electron"],
          required_techniques: ["compatibility", "architecture"],
        },
      }),
    ).toEqual([
      "model corpus requires at least 2 cases",
      "model corpus requires at least one rejected or false-positive case",
      "model corpus is missing expected cause coverage for adapter-boundary-leak",
      "model corpus is missing expected playbook coverage for move-app-service-behind-adapter-port",
      "model corpus is missing runtime coverage for bun",
      "model corpus is missing runtime coverage for node",
      "model corpus is missing framework coverage for performance-lab",
      "model corpus is missing framework coverage for electron",
      "model corpus is missing app coverage for opencode",
      "model corpus is missing app coverage for generic-electron",
      "model corpus is missing technique coverage for compatibility",
      "model corpus is missing technique coverage for architecture",
    ])
  })

  test("compares a candidate model to a baseline with threshold gates", () => {
    const baseline = evaluateModel({
      pack: dogfoodKnowledgePack,
      cases: [
        createModelEvaluationCase({
          id: "summary-alias",
          evidence: summaryAliasEvidence(),
          expected_causes: ["summary-label-alias-regression"],
          expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
          accepted: true,
        }),
      ],
      top_k: 1,
    })
    const candidate = { ...baseline, cause_top1_accuracy: 0.9, playbook_top1_accuracy: 1 }

    expect(
      compareModelEvaluations({
        baseline,
        candidate,
        thresholds: {
          minimum_cause_top1_accuracy: 0.95,
          maximum_cause_top1_regression: 0.02,
          minimum_playbook_top1_accuracy: 0.95,
          maximum_calibration_error: 0.25,
        },
      }),
    ).toMatchObject({
      passed: false,
      failures: [
        "candidate cause top1 accuracy 0.9 is below minimum 0.95",
        "candidate cause top1 accuracy regressed by 0.1, above allowed 0.02",
      ],
    })
  })

  test("learns solution outcomes and uses them in playbook ranking", () => {
    const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence: summaryAliasEvidence() })
    const learning = summarizeLearning([
      createLearningObservation({
        id: "attempt-1",
        time: "2026-06-12T00:00:00.000Z",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-alias",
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

    const playbooks = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence: summaryAliasEvidence(), causes, learning })

    expect(learning.playbook_priors.find((prior) => prior.playbook_id === "preserve-label-aliases-with-collision-tests")).toMatchObject({
      attempts: 1,
      accepted: 1,
      adjustment: 0.05,
    })
    expect(playbooks[0]?.confidence).toBeGreaterThan(causes[0]?.confidence ?? 0)
    expect(playbooks[0]?.learning).toMatchObject({ playbook_id: "preserve-label-aliases-with-collision-tests", accepted: 1 })
  })

  test("supports seeded stochastic scoring while keeping replay deterministic", () => {
    const evidence = summaryAliasEvidence()
    const first = rankKnownProblems({
      pack: dogfoodKnowledgePack,
      evidence,
      model: createSeededScoringModel({ seed: "same-seed", jitter: 0.02 }),
    })
    const replay = rankKnownProblems({
      pack: dogfoodKnowledgePack,
      evidence,
      model: createSeededScoringModel({ seed: "same-seed", jitter: 0.02 }),
    })
    const other = rankKnownProblems({
      pack: dogfoodKnowledgePack,
      evidence,
      model: createSeededScoringModel({ seed: "different-seed", jitter: 0.02 }),
    })

    expect(first.map((item) => item.confidence)).toEqual(replay.map((item) => item.confidence))
    expect(first.map((item) => item.confidence)).not.toEqual(other.map((item) => item.confidence))
    expect(first[0]?.id).toBe("summary-label-alias-regression")
  })

  test("creates previewable redacted telemetry envelopes", () => {
    const envelope = createTelemetryEnvelope({
      id: "telemetry-1",
      time: "2026-06-12T00:00:00.000Z",
      consent: "diagnostic-outcomes",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      finding_id: "summary-alias",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      verification_workload: "opencode-memory-harness",
      outcome: "accepted",
      metrics: [{ metric: "failing_tests", before: 2, after: 0 }],
      metadata: {
        platform: "win32",
        runtime: "bun",
        app: "opencode",
        project_path: "C:/Users/Wilson/dev/repos/private-app",
        command_line: "bun run secret --token abc",
      },
    })

    const redacted = redactTelemetryEnvelope(envelope)

    expect(redacted.redaction_status).toBe("redacted")
    expect(redacted.upload_eligible).toBe(true)
    expect(redacted.metadata).toEqual({ platform: "win32", runtime: "bun", app: "opencode" })
    expect(JSON.stringify(redacted)).not.toContain("private-app")
    expect(JSON.stringify(redacted)).not.toContain("secret")
  })
})

function summaryAliasEvidence() {
  return createEvidenceRecord({
    finding_id: "summary-alias",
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

function dogfoodContradictionSignals() {
  return dogfoodKnowledgePack.heuristics.flatMap((heuristic) =>
    (heuristic.contradictions ?? []).map((signal) => signal.id),
  )
}
