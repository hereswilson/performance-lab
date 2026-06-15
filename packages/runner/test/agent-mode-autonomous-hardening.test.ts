import { describe, expect, test } from "bun:test"
import {
  createDogfoodAgentModePlan,
  dogfoodKnowledgePack,
  evaluateAgentRepairAdapterConformance,
  validateAgentSandboxPolicyForTask,
  type AgentRepairAdapter,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { createAgentSandboxPolicy, createAgentSourceControlHandoff, createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode autonomous hardening", () => {
  test("validates a restrictive sandbox policy before autonomous patching", () => {
    const plan = summaryAliasPlan()

    expect(
      validateAgentSandboxPolicyForTask({
        task: plan.task,
        policy: createAgentSandboxPolicy({
          id: "sandbox-summary-alias",
          allowed_paths: plan.task.allowed_paths,
        }),
      }),
    ).toEqual([])

    expect(
      validateAgentSandboxPolicyForTask({
        task: plan.task,
        policy: createAgentSandboxPolicy({
          id: "sandbox-unsafe",
          allowed_paths: ["packages/runner"],
          env: { mode: "inherit", explicit: {}, allowlist: [] },
          network: { mode: "allowlist", allowlist: ["api.example.com"] },
          process: { isolated: false, max_processes: 64 },
          cleanup: "unbounded",
        }),
      }),
    ).toEqual([
      "sandbox filesystem allowed paths must stay within task allowed paths",
      "sandbox environment must be explicit or allowlisted",
      "sandbox network must be none or local-loopback-only for autonomous repair",
      "sandbox process isolation is required",
      "sandbox cleanup must be limited to harness-owned output",
    ])

    expect(
      validateAgentSandboxPolicyForTask({
        task: plan.task,
        policy: createAgentSandboxPolicy({
          id: "sandbox-traversal",
          allowed_paths: plan.task.allowed_paths,
          filesystem: {
            allowed_paths: ["packages/runner/src/modules/artifact-reporting/../experiment-runner"],
          },
        }),
      }),
    ).toContain("sandbox filesystem allowed paths must stay within task allowed paths")
  })

  test("runs adapters through a deterministic conformance fixture before support", async () => {
    const plan = summaryAliasPlan()
    const source_control = sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"])
    const sandbox_policy = createAgentSandboxPolicy({ id: "sandbox-summary-alias", allowed_paths: plan.task.allowed_paths })

    const passing = await evaluateAgentRepairAdapterConformance({
      pack: dogfoodKnowledgePack,
      adapter: adapter(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      fixtures: [
        {
          id: "summary-alias-success",
          plan,
          source_control,
          sandbox_policy,
          expected: {
            status: "accepted",
            changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          },
        },
      ],
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })

    const failing = await evaluateAgentRepairAdapterConformance({
      pack: dogfoodKnowledgePack,
      adapter: adapter(["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"]),
      fixtures: [
        {
          id: "summary-alias-mismatch",
          plan,
          source_control,
          sandbox_policy,
          expected: {
            status: "accepted",
            changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          },
        },
      ],
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })

    expect(passing).toMatchObject({
      status: "pass",
      support_level: "experimental",
      results: [{ fixture_id: "summary-alias-success", status: "pass" }],
    })
    expect(failing).toMatchObject({
      status: "fail",
      support_level: "blocked",
      results: [
        {
          fixture_id: "summary-alias-mismatch",
          status: "fail",
          rejection_reasons: ["patch changed files do not match source-control handoff"],
        },
      ],
    })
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

function sourceControlHandoff(changed_files: string[]) {
  return createAgentSourceControlHandoff({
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
  })
}

function adapter(changed_files: string[]): AgentRepairAdapter {
  return {
    identity: { id: "codex-conformance", kind: "codex", name: "Codex conformance adapter" },
    characterize: async () => ({ passed: true }),
    patch: async () => ({ passed: true, applied: true, changed_files }),
    test: async () => ({ passed: true }),
    verify: async () => ({ passed: true, metric: "failing_tests", before: 2, after: 0 }),
  }
}
