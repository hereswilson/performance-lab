import { describe, expect, test } from "bun:test"
import {
  createGoldenCorpusAdapterScorecard,
  scorecardPassesAutonomousGate,
  type GoldenCorpusAdapterScorecard,
  type GoldenCorpusAdapterScorecardCase,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { type AgentAdapterIdentity, type AgentRepairAttempt } from "../src/contracts/index.ts"

describe("golden corpus adapter scorecards", () => {
  test("scores adapter attempts across a repeatable corpus without enabling autonomous repair", () => {
    const report = createGoldenCorpusAdapterScorecard({
      corpus: {
        id: "phase5-golden-corpus",
        version: "2026.06",
        cases: [
          caseFixture("renderer-heap-growth", ["apps/profile-target/src"], ["bun test apps/profile-target"]),
          caseFixture("summary-regression", ["packages/runner/src"], ["bun test packages/runner/test/summary.test.ts"]),
          caseFixture("native-sampler-noise", ["packages/native-sampler/src"], ["bun test packages/native-sampler"]),
        ],
      },
      adapter: opencodeAdapter(),
      attempts: [
        attemptFixture("heap-accepted", "renderer-heap-growth", "accepted", {
          changed_files: ["apps/profile-target/src/cache.ts"],
          verification_passed: true,
        }),
        attemptFixture("summary-rejected", "summary-regression", "rejected", {
          changed_files: ["docs/summary.md"],
          rejection_reasons: ["patch changed files outside allowed paths"],
          verification_passed: false,
        }),
      ],
      rollbacks: [{ attempt_id: "summary-rejected", rollback_required: true }],
      attempt_metrics: {
        "heap-accepted": { runtime_ms: 1200, cost_usd: 0.04 },
        "summary-rejected": { runtime_ms: 800, cost_usd: 0.02, policy_violations: ["changed-file-out-of-scope"] },
      },
      minimum_acceptance_rate: 0.8,
    })

    expect(report).toMatchObject({
      schema_version: 1,
      kind: "golden-corpus-adapter-scorecard",
      corpus: { id: "phase5-golden-corpus", version: "2026.06" },
      adapter: { id: "opencode-local" },
      autonomous_repair_enabled: false,
      totals: {
        cases: 3,
        accepted: 1,
        rejected: 1,
        inconclusive: 0,
        missing_attempts: 1,
        verified: 1,
        in_scope: 1,
        policy_violations: 1,
        rollbacks_required: 1,
        runtime_ms: 2000,
        cost_usd: 0.06,
      },
      rates: {
        acceptance: 1 / 3,
        verification: 1 / 3,
        missing_attempt: 1 / 3,
        rollback: 1 / 3,
      },
      readiness: {
        status: "blocked",
        blockers: [
          "golden corpus has missing attempts",
          "acceptance rate below required threshold",
          "not all corpus cases were verified",
          "not all corpus attempts stayed within allowed paths",
          "scorecard has policy violations",
          "scorecard has rollback-required attempts",
        ],
      },
    })
    expect(report.cases.map((item) => [item.case_id, item.status, item.selected_attempt_id])).toEqual([
      ["renderer-heap-growth", "accepted", "heap-accepted"],
      ["summary-regression", "rejected", "summary-rejected"],
      ["native-sampler-noise", "missing-attempt", undefined],
    ])
    expect(scorecardPassesAutonomousGate(report)).toBe(false)
  })

  test("marks a fully verified corpus scorecard as an autonomous-gate candidate while staying default-off", () => {
    const cases = [
      caseFixture("renderer-heap-growth", ["apps/profile-target/src"], ["bun test apps/profile-target"]),
      caseFixture("summary-regression", ["packages/runner/src"], ["bun test packages/runner/test/summary.test.ts"]),
    ]
    const report = createGoldenCorpusAdapterScorecard({
      corpus: { id: "phase5-golden-corpus", cases },
      adapter: opencodeAdapter(),
      attempts: cases.map((item, index) =>
        attemptFixture(`accepted-${index}`, item.finding_id, "accepted", {
          changed_files: [item.allowed_paths[0] + "/fix.ts"],
          verification_passed: true,
        }),
      ),
      minimum_acceptance_rate: 1,
    })

    expect(report.readiness).toEqual({
      status: "candidate",
      blockers: [],
    })
    expect(report.autonomous_repair_enabled).toBe(false)
    expect(scorecardPassesAutonomousGate(report)).toBe(true)
  })
})

function caseFixture(
  findingID: string,
  allowedPaths: string[],
  requiredTests: string[],
): GoldenCorpusAdapterScorecardCase {
  return {
    id: findingID,
    finding_id: findingID,
    allowed_paths: allowedPaths,
    required_tests: requiredTests,
  }
}

function opencodeAdapter(): AgentAdapterIdentity {
  return {
    id: "opencode-local",
    kind: "opencode",
    name: "opencode local adapter",
    surface: "local-cli",
  }
}

function attemptFixture(
  id: string,
  findingID: string,
  status: AgentRepairAttempt["status"],
  input: {
    changed_files: string[]
    rejection_reasons?: string[]
    verification_passed: boolean
  },
): AgentRepairAttempt {
  return {
    id,
    status,
    agent: opencodeAdapter(),
    finding_id: findingID,
    heuristic_id: `${findingID}-heuristic`,
    playbook_id: `${findingID}-playbook`,
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: status === "accepted" },
      { name: "test", passed: input.verification_passed },
      { name: "verify", passed: input.verification_passed },
    ],
    changed_files: input.changed_files,
    verification: {
      passed: input.verification_passed,
      metric: "duration_ms",
      before: 100,
      after: 80,
    },
    rejection_reasons: input.rejection_reasons ?? [],
    learning_observation: {
      id: `${id}-learning`,
      time: "2026-06-15T00:00:00.000Z",
      pack_id: "golden-corpus",
      pack_version: "1.0.0",
      finding_id: findingID,
      heuristic_id: `${findingID}-heuristic`,
      playbook_id: `${findingID}-playbook`,
      actor: "agent",
      outcome: status,
      verification_workload: "phase5-golden-corpus",
      metric: "duration_ms",
      before: 100,
      after: 80,
    },
  }
}
