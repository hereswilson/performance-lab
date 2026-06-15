import { describe, expect, test } from "bun:test"
import {
  createDogfoodAgentModePlan,
  dogfoodKnowledgePack,
  evaluateProviderAdapterReadiness,
  supportedRealProviderAdapters,
  type AgentRepairAdapter,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  createAgentSandboxPolicy,
  createAgentSourceControlHandoff,
  createEvidenceRecord,
  type AgentVerificationResult,
} from "../src/contracts/index.ts"

describe("agent provider adapter readiness harness", () => {
  test("runs conformance and success/failure smoke before support", async () => {
    const plan = summaryAliasPlan()
    const changedFiles = ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]
    const report = await evaluateProviderAdapterReadiness({
      pack: dogfoodKnowledgePack,
      adapter: scriptedAdapter({
        changed_files: changedFiles,
        verifications: [
          passingVerification(),
          passingVerification(),
          failingVerification(),
        ],
      }),
      conformance_fixtures: [fixture("summary-alias-conformance", plan, changedFiles, "accepted")],
      smoke_fixtures: [
        { ...fixture("local-success-smoke", plan, changedFiles, "accepted"), mode: "success" },
        { ...fixture("local-failure-smoke", plan, changedFiles, "rejected"), mode: "failure-mode" },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires the caller to provide a configured local provider command."],
      evidence_ref_prefix: "runs/opencode-local/agent-attempts.jsonl",
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })

    expect(report.conformance).toMatchObject({
      status: "pass",
      results: [
        {
          fixture_id: "summary-alias-conformance",
          status: "pass",
          attempt_status: "accepted",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#conformance-summary-alias-conformance",
        },
      ],
    })
    expect(report.conformance_attempts.map((attempt) => attempt.id)).toEqual(["conformance-summary-alias-conformance"])
    expect(report.smoke_tests).toEqual([
      {
        name: "local-success-smoke",
        mode: "success",
        status: "passed",
        evidence_ref: "runs/opencode-local/agent-attempts.jsonl#smoke-local-success-smoke",
      },
      {
        name: "local-failure-smoke",
        mode: "failure-mode",
        status: "passed",
        evidence_ref: "runs/opencode-local/agent-attempts.jsonl#smoke-local-failure-smoke",
      },
    ])
    expect(report.support).toMatchObject({
      support_level: "supported",
      autonomous_repair: false,
      support_reasons: ["adapter passes conformance and real smoke gates"],
    })
    expect(supportedRealProviderAdapters([report.support])).toEqual(["opencode-local"])
  })

  test("does not run smoke when conformance fails", async () => {
    const plan = summaryAliasPlan()
    const report = await evaluateProviderAdapterReadiness({
      pack: dogfoodKnowledgePack,
      adapter: scriptedAdapter({
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"],
        verifications: [passingVerification()],
      }),
      conformance_fixtures: [
        fixture(
          "summary-alias-conformance",
          plan,
          ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          "accepted",
        ),
      ],
      smoke_fixtures: [
        {
          ...fixture(
            "local-success-smoke",
            plan,
            ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
            "accepted",
          ),
          mode: "success",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires the caller to provide a configured local provider command."],
    })

    expect(report.conformance).toMatchObject({
      status: "fail",
      results: [
        {
          fixture_id: "summary-alias-conformance",
          status: "fail",
          evidence_ref: "agent-attempts.jsonl#conformance-summary-alias-conformance",
        },
      ],
    })
    expect(report.conformance_attempts.map((attempt) => attempt.id)).toEqual(["conformance-summary-alias-conformance"])
    expect(report.smoke_attempts).toEqual([])
    expect(report.smoke_tests).toEqual([
      {
        name: "local-success-smoke",
        mode: "success",
        status: "skipped",
        evidence_ref: "agent-attempts.jsonl#skipped-local-success-smoke",
      },
    ])
    expect(report.support).toMatchObject({
      support_level: "blocked",
      support_reasons: ["adapter conformance did not pass"],
    })
    expect(supportedRealProviderAdapters([report.support])).toEqual([])
  })
})

function summaryAliasPlan() {
  return createDogfoodAgentModePlan({
    pack: dogfoodKnowledgePack,
    evidence: createEvidenceRecord({
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    }),
    evidence_paths: ["runs/summary/evidence.jsonl"],
  })
}

function fixture(
  id: string,
  plan: ReturnType<typeof summaryAliasPlan>,
  changed_files: string[],
  status: "accepted" | "rejected" | "inconclusive",
) {
  return {
    id,
    plan,
    source_control: createAgentSourceControlHandoff({
      provider: "local-git",
      repository: {
        root: "C:/Users/Wilson/dev/repos/performance-lab",
        default_branch: "main",
      },
      base: {
        ref: "main",
        commit: "abc123",
      },
      worktree: {
        branch: "codex/agent-summary-alias",
        path: "C:/Users/Wilson/dev/repos/performance-lab",
        clean_before: true,
      },
      patch: {
        path: "runs/summary/patch.diff",
        format: "unified-diff",
        changed_files,
      },
      review_state: "not-created",
    }),
    sandbox_policy: createAgentSandboxPolicy({ id: `sandbox-${id}`, allowed_paths: plan.task.allowed_paths }),
    expected: {
      status,
      changed_files,
    },
  }
}

function scriptedAdapter(input: {
  changed_files: string[]
  verifications: AgentVerificationResult[]
}): AgentRepairAdapter {
  let verificationIndex = 0
  return {
    identity: {
      id: "opencode-local",
      kind: "opencode",
      name: "opencode local adapter",
      version: "0.0.0",
      surface: "local-cli",
    },
    characterize: async () => ({ passed: true }),
    patch: async () => ({ passed: true, applied: true, changed_files: input.changed_files }),
    test: async () => ({ passed: true }),
    verify: async () => input.verifications[verificationIndex++] ?? failingVerification(),
  }
}

function passingVerification(): AgentVerificationResult {
  return { passed: true, metric: "failing_tests", before: 2, after: 0 }
}

function failingVerification(): AgentVerificationResult {
  return { passed: false, metric: "failing_tests", before: 2, after: 2 }
}
