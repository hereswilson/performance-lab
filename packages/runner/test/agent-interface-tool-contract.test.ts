import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  agentInterfaceToolHandlers,
  createAgentInterfaceBakeoffFixture,
  createFakeAgentInterfaceToolAdapter,
  createStaticAgentInterfaceToolRuntime,
  createAgentInterfaceToolContract,
  replayAgentInterfaceToolDiagnosis,
  type AgentRunContext,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  createAgentTask,
  createEvidenceRecord,
  createModelEvaluationArtifact,
  type AgentRepairAttempt,
} from "../src/contracts/index.ts"
import { type RunSummary } from "../src/core/run.ts"

describe("agent interface protocol-neutral tool contract", () => {
  test("defines canonical local-only tools for MCP and code-mode replay", () => {
    const contract = createAgentInterfaceToolContract()

    expect(contract.schema_version).toBe(1)
    expect(contract.tools.map((tool) => tool.name)).toEqual([
      "listRuns",
      "listReadableArtifacts",
      "readRunContext",
      "readAgentSession",
      "readEvidence",
      "queryEvidence",
      "listAgentTasks",
      "listAgentAttempts",
      "listModelEvaluations",
      "listRunEvents",
      "assessRepairFeasibility",
      "adviseCache",
      "optimizeOutcomes",
      "startRepairAttempt",
      "appendAgentAttempt",
      "runVerification",
      "compareBaseline",
    ])
    expect(contract.tools.find((tool) => tool.name === "appendAgentAttempt")).toMatchObject({
      mode: "append-only",
      mutation_scope: "append-agent-attempt",
      network: "none",
      input_schema: "AppendAgentAttemptInput",
      result_schema: "AppendAgentAttemptResult",
      local_json_gateway: "enabled",
    })
    expect(contract.tools.find((tool) => tool.name === "queryEvidence")).toMatchObject({
      mode: "read-only",
      mutation_scope: "none",
      input_schema: "QueryEvidenceInput",
      result_schema: "QueryEvidenceResult",
    })
    expect(contract.tools.filter((tool) => tool.mutation_scope === "write-source")).toEqual([])
    expect(contract.tools.every((tool) => tool.network === "none" || tool.network === "local-loopback-only")).toBe(true)
  })

  test("keeps local JSON gateway availability and full schema metadata in parity with every tool", () => {
    const contract = createAgentInterfaceToolContract()

    expect(contract.tools.every((tool) => /^[A-Z][A-Za-z0-9]+Input$/.test(tool.input_schema))).toBe(true)
    expect(contract.tools.every((tool) => /^[A-Z][A-Za-z0-9]+Result$/.test(tool.result_schema))).toBe(true)
    expect(contract.tools.every((tool) => tool.input_json_schema.type === "object")).toBe(true)
    expect(contract.tools.every((tool) => tool.result_json_schema.type === "object")).toBe(true)
    expect(contract.tools.find((tool) => tool.name === "readEvidence")?.input_json_schema).toMatchObject({
      required: ["output_dir"],
      properties: {
        output_dir: { type: "string" },
        finding_id: { type: "string" },
      },
    })
    expect(
      contract.tools.map((tool) => ({
        name: tool.name,
        local_json_gateway: tool.local_json_gateway,
      })),
    ).toEqual([
      { name: "listRuns", local_json_gateway: "enabled" },
      { name: "listReadableArtifacts", local_json_gateway: "enabled" },
      { name: "readRunContext", local_json_gateway: "enabled" },
      { name: "readAgentSession", local_json_gateway: "enabled" },
      { name: "readEvidence", local_json_gateway: "enabled" },
      { name: "queryEvidence", local_json_gateway: "enabled" },
      { name: "listAgentTasks", local_json_gateway: "enabled" },
      { name: "listAgentAttempts", local_json_gateway: "enabled" },
      { name: "listModelEvaluations", local_json_gateway: "enabled" },
      { name: "listRunEvents", local_json_gateway: "enabled" },
      { name: "assessRepairFeasibility", local_json_gateway: "enabled" },
      { name: "adviseCache", local_json_gateway: "enabled" },
      { name: "optimizeOutcomes", local_json_gateway: "enabled" },
      { name: "startRepairAttempt", local_json_gateway: "disabled-run-mode" },
      { name: "appendAgentAttempt", local_json_gateway: "enabled" },
      { name: "runVerification", local_json_gateway: "disabled-run-mode" },
      { name: "compareBaseline", local_json_gateway: "enabled" },
    ])
    expect(contract.tools.filter((tool) => tool.mode === "run").every((tool) => tool.local_json_gateway === "disabled-run-mode")).toBe(true)
    expect(contract.tools.filter((tool) => tool.mode !== "run").every((tool) => tool.local_json_gateway === "enabled")).toBe(true)
  })

  test("dispatches static tool calls through a complete handler registry", () => {
    const contractNames = createAgentInterfaceToolContract()
      .tools.map((tool) => tool.name)
      .toSorted()
    const source = readFileSync(
      join(import.meta.dir, "..", "src", "modules", "agent-mode", "Domain", "agent-interface-bakeoff.ts"),
      "utf8",
    )

    expect(Object.keys(agentInterfaceToolHandlers).toSorted()).toEqual(contractNames)
    expect(source).not.toContain("switch (name)")
  })

  test("filters readable artifacts and accepts only append-only attempt mutation", async () => {
    const runtime = createStaticAgentInterfaceToolRuntime(runContext())

    const artifacts = await runtime.call("listReadableArtifacts", { output_dir: "/runs/summary" })
    const artifactNames = artifacts.artifacts.map((artifact) => artifact.name)
    expect(artifactNames).toContain("summary.json")
    expect(artifactNames).toContain("evidence.jsonl")
    expect(artifactNames).toContain("agent-tasks.jsonl")
    expect(artifacts.artifacts.some((artifact) => artifact.name === "heap-snapshots")).toBe(false)
    expect(artifacts.artifacts.every((artifact) => artifact.share_policy !== "do-not-share-by-default")).toBe(true)

    const appendResult = await runtime.call("appendAgentAttempt", {
      output_dir: "/runs/summary",
      attempt: externalAttempt("attempt-from-shadow-adapter"),
    })
    expect(appendResult).toEqual({
      appended: "agent-attempts.jsonl",
      output_dir: "/runs/summary",
      attempt_id: "attempt-from-shadow-adapter",
    })

    await expect(
      runtime.call("appendAgentAttempt", {
        output_dir: "/runs/summary",
        attempt: { id: "invalid", status: "accepted" },
      }),
    ).rejects.toThrow("invalid agent repair attempt")
  })

  test("gives agents one session packet and higher-level analysis tools", async () => {
    const runtime = createStaticAgentInterfaceToolRuntime(runContext())

    const session = await runtime.call("readAgentSession", { output_dir: "/runs/summary" })
    expect(session).toMatchObject({
      schema_version: 1,
      purpose: "agent-session",
      output_dir: "/runs/summary",
      safety: {
        real_protocol_support: false,
        max_recommended_mutation_scope: "read-only",
      },
    })
    expect(session.next_actions).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "repair-feasibility" })]))
    expect(session.tools.map((tool) => tool.name)).toContain("queryEvidence")

    const context = await runtime.call("readRunContext", { output_dir: "/runs/summary" })
    expect(context.assessments).toMatchObject({
      schema_version: 1,
      purpose: "run-assessments",
      entries: expect.arrayContaining([
        expect.objectContaining({
          id: "security",
          status: "unknown",
        }),
      ]),
    })

    const query = await runtime.call("queryEvidence", {
      output_dir: "/runs/summary",
      query: "alias failing tests",
      top_n: 1,
    })
    expect(query.matches).toEqual([
      expect.objectContaining({
        finding_id: "summary-alias-regression",
        evidence_ref: "/runs/summary/evidence.jsonl#summary-alias-regression",
        score: expect.any(Number),
      }),
    ])
    expect(query.matches[0]?.facts).toEqual([expect.objectContaining({ metric: "failing_tests" })])

    const feasibility = await runtime.call("assessRepairFeasibility", {
      output_dir: "/runs/summary",
      finding_id: "summary-alias-regression",
      proposed_allowed_paths: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      required_tests: ["bun test packages/runner/test/memory-harness/report.test.ts"],
    })
    expect(feasibility).toMatchObject({
      status: "feasible",
      finding_id: "summary-alias-regression",
      blast_radius: {
        rejected_paths: [],
      },
    })

    const cache = await runtime.call("adviseCache", {
      output_dir: "/runs/summary",
      signals: [
        {
          id: "summary-render",
          scope_id: "artifact-reporting",
          operation: "render summary",
          evidence_refs: ["/runs/summary/evidence.jsonl#summary-alias-regression"],
          deterministic: true,
          repeated_inputs: 80,
          unique_inputs: 10,
          compute_ms_total: 2400,
          mutation_rate: 0,
          memory_headroom_mb: 256,
          estimated_entry_bytes: 2048,
          access_pattern: "recent",
          input_fingerprint_available: true,
        },
      ],
    })
    expect(cache.recommendations).toEqual([
      expect.objectContaining({
        decision: "recommend-cache",
        strategy: "bounded-lru",
      }),
    ])

    const outcomes = await runtime.call("optimizeOutcomes", {
      output_dir: "/runs/summary",
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      objectives: [
        { metric: "p95_ms", direction: "minimize", weight: 0.4, baseline: 200 },
        { metric: "rss_mb", direction: "minimize", weight: 0.4, baseline: 500 },
        { metric: "correctness", direction: "maximize", weight: 0.2, baseline: 0.9, hard_min: 0.9 },
      ],
      candidates: [
        {
          id: "fast-risky",
          description: "Fast but risky",
          metrics: { p95_ms: 110, rss_mb: 540, correctness: 0.7 },
          changed_paths: ["packages/runner/src/modules/artifact-reporting/fast.ts"],
        },
        {
          id: "balanced",
          description: "Balanced improvement",
          metrics: { p95_ms: 150, rss_mb: 430, correctness: 0.95 },
          changed_paths: ["packages/runner/src/modules/artifact-reporting/balanced.ts"],
        },
      ],
    })
    expect(outcomes.ranking[0]).toMatchObject({
      id: "balanced",
      decision: "preferred",
    })
    expect(outcomes.ranking.find((candidate) => candidate.id === "fast-risky")?.decision).toBe("rejected")
  })

  test("replays MCP and code-mode skill adapters against the same measured fixture", async () => {
    const fixture = createAgentInterfaceBakeoffFixture({
      id: "summary-alias-tool-contract",
      prompt: "Diagnose the failing summary alias run through protocol-neutral tools.",
      output_dir: "/runs/summary",
      expected: {
        finding_id: "summary-alias-regression",
        cause_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
      },
    })
    const runtime = createStaticAgentInterfaceToolRuntime(runContext())
    const adapters = [
      createFakeAgentInterfaceToolAdapter({ id: "mcp-shadow", label: "MCP shadow adapter", runtime }),
      createFakeAgentInterfaceToolAdapter({
        id: "code-mode-skills-shadow",
        label: "Code Mode skills shadow adapter",
        runtime,
      }),
    ]

    const results = await Promise.all(
      adapters.map((adapter) => replayAgentInterfaceToolDiagnosis({ fixture, adapter })),
    )

    expect(results.map((result) => result.adapter_id)).toEqual(["mcp-shadow", "code-mode-skills-shadow"])
    expect(results.every((result) => result.status === "pass")).toBe(true)
    expect(results.every((result) => result.diagnosis?.finding_id === "summary-alias-regression")).toBe(true)
    expect(results.every((result) => result.evidence_refs.includes("/runs/summary/evidence.jsonl#summary-alias-regression"))).toBe(true)
    expect(results.every((result) => result.metrics.tool_calls > 0)).toBe(true)
    expect(results.every((result) => result.metrics.response_bytes > 0)).toBe(true)
    expect(results.every((result) => result.metrics.request_bytes > 0)).toBe(true)
    expect(results.every((result) => result.requested_mutations.length === 0)).toBe(true)
    expect(new Set(results.flatMap((result) => result.tool_calls.map((call) => call.name)))).toEqual(
      new Set(["listRuns", "readEvidence", "listAgentTasks"]),
    )
  })
})

function runContext(): AgentRunContext {
  const evidence = summaryAliasEvidence()
  return {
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
    agent_attempts: [] as AgentRepairAttempt[],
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
    assessments: {
      schema_version: 1,
      product: "performance-lab",
      purpose: "run-assessments",
      run_id: "run-1",
      output_dir: "/runs/summary",
      generated_at: "2026-06-13T00:01:00.000Z",
      measurement_mode: "combined",
      entries: [
        {
          id: "security",
          title: "Security",
          profile: "passive",
          requested: true,
          status: "unknown",
          summary: "Passive security assessment was requested, but passive checks are not implemented yet.",
          evidence_refs: [],
          notes: [],
          active_checks_enabled: false,
        },
      ],
    },
  }
}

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

function externalAttempt(id: string): AgentRepairAttempt {
  return {
    id,
    status: "inconclusive",
    agent: { id: "shadow-adapter", kind: "custom", name: "Shadow adapter", surface: "custom" },
    command_policy: {
      schema_version: 1,
      id: "policy-shadow",
      default_action: "deny",
      allowed_commands: [],
      blocked_commands: [],
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      network: { mode: "none", allowlist: [] },
      env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
      destructive_operations: "harness-owned-output-only",
    },
    sandbox_policy: {
      schema_version: 1,
      id: "sandbox-shadow",
      filesystem: { write: "allowed-paths-only", allowed_paths: ["packages/runner/src/modules/artifact-reporting"] },
      env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      network: { mode: "none", allowlist: [] },
      process: { isolated: true, max_processes: 16 },
      cleanup: "harness-owned-output-only",
    },
    source_control: {
      schema_version: 1,
      provider: "local-git",
      repository: { root: "/repo/performance-lab", default_branch: "main" },
      base: { ref: "main", commit: "abc123" },
      worktree: { branch: "codex/shadow", path: "/repo/performance-lab", clean_before: true },
      patch: { path: "/runs/summary/patch.diff", format: "unified-diff", changed_files: [] },
      review_state: "not-created",
    },
    finding_id: "summary-alias-regression",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    steps: [{ name: "characterize", passed: false }],
    changed_files: [],
    rejection_reasons: ["shadow adapter did not run"],
    learning_observation: {
      id,
      time: "2026-06-13T00:00:00.000Z",
      pack_id: "performance-lab-dogfood",
      pack_version: "0.1.0",
      finding_id: "summary-alias-regression",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: "inconclusive",
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
    },
  }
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
