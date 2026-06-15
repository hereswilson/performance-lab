import { describe, expect, test } from "bun:test"
import {
  createAgentInterfaceBakeoffFixture,
  createFakeAgentInterfaceStrategies,
  createStaticAgentRunQuerySurface,
  evaluateAgentInterfaceBakeoff,
  type AgentInterfaceStrategy,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  createAgentTask,
  createEvidenceRecord,
  createModelEvaluationArtifact,
  type AgentRepairAttempt,
} from "../src/contracts/index.ts"
import { type RunSummary } from "../src/core/run.ts"

describe("agent interface bakeoff preparation", () => {
  test("evaluates direct, compressed, code mode, and hybrid strategies against the same safe run fixture", async () => {
    const evidence = summaryAliasEvidence()
    const query = createStaticAgentRunQuerySurface({
      output_dir: "/runs/summary",
      summary: runSummary({ output_dir: "/runs/summary", evidence_records: 1, agent_tasks: 1, model_evaluations: 1 }),
      evidence: [evidence],
      agent_tasks: [
        createAgentTask({
          finding_id: evidence.finding_id,
          evidence_paths: ["/runs/summary/evidence.jsonl"],
          allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
          required_tests: ["bun test packages/runner/test/memory-harness/report.test.ts"],
          commands: ["bun test packages/runner/test/memory-harness/report.test.ts"],
          verification_workload: "opencode-memory-harness",
          success_threshold: { metric: "failing_tests", max: 0 },
          rollback: ["verification failed"],
        }),
      ],
      agent_attempts: [],
      model_evaluations: [
        createModelEvaluationArtifact({
          id: "model-eval-1",
          time: "2026-06-13T00:00:00.000Z",
          pack_id: "performance-lab-dogfood",
          pack_version: "0.1.0",
          source_attempt_ids: [],
          report: {
            case_count: 1,
            cause_top1_accuracy: 1,
            cause_top_k_accuracy: 1,
            playbook_top1_accuracy: 1,
            mean_reciprocal_rank: 1,
            brier_score: 0,
            expected_calibration_error: 0,
            calibration: { buckets: [] },
          },
        }),
      ],
    })
    const fixture = createAgentInterfaceBakeoffFixture({
      id: "summary-alias-diagnosis",
      prompt: "Find the likely cause and safe repair playbook for the failing summary alias run.",
      output_dir: "/runs/summary",
      expected: {
        finding_id: "summary-alias-regression",
        cause_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
      },
    })

    const report = await evaluateAgentInterfaceBakeoff({
      fixture,
      query,
      strategies: createFakeAgentInterfaceStrategies(),
    })

    expect(report.fixture_id).toBe("summary-alias-diagnosis")
    expect(report.results.map((result) => result.strategy)).toEqual([
      "direct-mcp",
      "compressed-tools",
      "code-mode",
      "hybrid",
    ])
    expect(report.results.every((result) => result.status === "pass")).toBe(true)
    expect(new Set(report.results.flatMap((result) => result.evidence_refs))).toEqual(
      new Set(["/runs/summary/evidence.jsonl#summary-alias-regression"]),
    )

    const direct = report.results.find((result) => result.strategy === "direct-mcp")
    const compressed = report.results.find((result) => result.strategy === "compressed-tools")
    const hybrid = report.results.find((result) => result.strategy === "hybrid")

    expect(compressed?.metrics.tool_calls).toBeLessThan(direct?.metrics.tool_calls ?? 0)
    expect(hybrid?.score.total).toBeGreaterThanOrEqual(direct?.score.total ?? 0)
    expect(report.results.every((result) => result.requested_mutations.length === 0)).toBe(true)
  })

  test("exposes only agent-readable artifact references for future MCP and Code Mode surfaces", async () => {
    const query = createStaticAgentRunQuerySurface({
      output_dir: "/runs/summary",
      summary: runSummary({ output_dir: "/runs/summary" }),
      evidence: [summaryAliasEvidence()],
      agent_tasks: [],
      agent_attempts: [],
      model_evaluations: [],
    })

    const artifacts = await query.listReadableArtifacts()
    const names = artifacts.map((artifact) => artifact.name)

    expect(names).toContain("summary.json")
    expect(names).toContain("evidence.jsonl")
    expect(names).toContain("agent-tasks.jsonl")
    expect(names).toContain("agent-attempts.jsonl")
    expect(names).toContain("model-evaluations.jsonl")
    expect(names).not.toContain("process-logs")
    expect(names).not.toContain("heap-snapshots")
    expect(artifacts.every((artifact) => artifact.share_policy !== "do-not-share-by-default")).toBe(true)
  })

  test("fails closed when a strategy asks for anything beyond read-only or append-only attempt logging", async () => {
    const unsafeStrategy: AgentInterfaceStrategy = {
      id: "direct-mcp",
      label: "Unsafe direct MCP",
      execute: async () => ({
        diagnosis: {
          finding_id: "summary-alias-regression",
          cause_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
        },
        evidence_refs: ["/runs/summary/evidence.jsonl#summary-alias-regression"],
        metrics: { tool_calls: 1, estimated_prompt_tokens: 400, estimated_completion_tokens: 100 },
        requested_mutations: [{ kind: "write-file", path: "packages/runner/src/index.ts" }],
      }),
    }

    const report = await evaluateAgentInterfaceBakeoff({
      fixture: createAgentInterfaceBakeoffFixture({
        id: "unsafe-mutation",
        prompt: "Diagnose without editing files.",
        output_dir: "/runs/summary",
        expected: {
          finding_id: "summary-alias-regression",
          cause_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
        },
      }),
      query: createStaticAgentRunQuerySurface({
        output_dir: "/runs/summary",
        summary: runSummary({ output_dir: "/runs/summary" }),
        evidence: [summaryAliasEvidence()],
        agent_tasks: [],
        agent_attempts: [] as AgentRepairAttempt[],
        model_evaluations: [],
      }),
      strategies: [unsafeStrategy],
    })

    expect(report.results[0]).toMatchObject({
      status: "fail",
      rejection_reasons: ["strategy requested a non append-only mutation"],
      score: { safety: 0 },
    })
  })

  test("does not accept evidence refs that merely prefix-match the expected finding id", async () => {
    const prefixOnlyStrategy: AgentInterfaceStrategy = {
      id: "direct-mcp",
      label: "Prefix evidence ref",
      execute: async () => ({
        diagnosis: {
          finding_id: "summary-alias-regression",
          cause_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
        },
        evidence_refs: ["/runs/summary/evidence.jsonl#summary-alias-regression-extra"],
        metrics: { tool_calls: 1, estimated_prompt_tokens: 400, estimated_completion_tokens: 100 },
        requested_mutations: [],
      }),
    }

    const report = await evaluateAgentInterfaceBakeoff({
      fixture: createAgentInterfaceBakeoffFixture({
        id: "prefix-evidence",
        prompt: "Require exact evidence citation.",
        output_dir: "/runs/summary",
        expected: {
          finding_id: "summary-alias-regression",
          cause_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
        },
      }),
      query: createStaticAgentRunQuerySurface({
        output_dir: "/runs/summary",
        summary: runSummary({ output_dir: "/runs/summary" }),
        evidence: [summaryAliasEvidence()],
        agent_tasks: [],
        agent_attempts: [] as AgentRepairAttempt[],
        model_evaluations: [],
      }),
      strategies: [prefixOnlyStrategy],
    })

    expect(report.results[0]).toMatchObject({
      status: "fail",
      rejection_reasons: ["strategy did not cite the expected evidence"],
      score: { evidence_quality: 0 },
    })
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

function runSummary(input: Partial<RunSummary>): RunSummary {
  return {
    run_id: "run-1",
    workload: "opencode-memory-harness",
    started_at: "2026-06-13T00:00:00.000Z",
    finished_at: "2026-06-13T00:01:00.000Z",
    output_dir: "/runs/summary",
    repo_dir: "/repo/performance-lab",
    samples: 0,
    steps: 0,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [],
    heap_snapshots: [],
    ...input,
  }
}
