import { describe, expect, test } from "bun:test"
import {
  createAgentInterfaceArchitectureOptions,
  createAgentInterfaceComparisonFixture,
  createAgentInterfaceExperimentPlan,
  evaluateAgentInterfaceArchitectureOptions,
  type AgentInterfaceArchitectureOption,
  type AgentInterfaceToolDiagnosisResult,
} from "../src/modules/agent-mode/PublicAPI/index.ts"

describe("agent interface architecture comparison", () => {
  test("compares Cloudflare Code Mode, TanStack Skills, and a blended strategy against one scenario", () => {
    const fixture = createAgentInterfaceComparisonFixture({
      id: "self-dogfood-safe-repair-interface",
      prompt: "Choose the safest agent-facing interface for local self-dogfood repair attempts.",
      requirements: {
        max_prompt_tokens: 900,
        requires_code_mode: true,
        requires_mcp_gateway: true,
        requires_persistent_skills: true,
        requires_progressive_disclosure: true,
        local_only: true,
        max_mutation_scope: "append-only",
      },
    })

    const report = evaluateAgentInterfaceArchitectureOptions({
      fixture,
      options: createAgentInterfaceArchitectureOptions(),
    })

    expect(report.results.map((result) => result.option)).toEqual([
      "cloudflare-code-mode-mcp",
      "tanstack-code-mode-skills",
      "blended-mcp-code-mode-skills",
    ])
    expect(report.results.every((result) => result.status === "pass")).toBe(true)

    const cloudflare = report.results.find((result) => result.option === "cloudflare-code-mode-mcp")
    const tanstack = report.results.find((result) => result.option === "tanstack-code-mode-skills")
    const blended = report.results.find((result) => result.option === "blended-mcp-code-mode-skills")

    expect(cloudflare?.score.context_efficiency).toBeGreaterThan(tanstack?.score.context_efficiency ?? 0)
    expect(tanstack?.score.skill_reuse).toBeGreaterThan(cloudflare?.score.skill_reuse ?? 0)
    expect(blended?.score.requirement_fit).toBe(1)
    expect(blended?.score.total).toBeGreaterThan(cloudflare?.score.total ?? 0)
    expect(blended?.score.total).toBeGreaterThan(tanstack?.score.total ?? 0)
    expect(report.recommended_option).toBe("blended-mcp-code-mode-skills")
  })

  test("fails closed when an interface option needs remote network or source mutations", () => {
    const unsafeOption: AgentInterfaceArchitectureOption = {
      id: "custom",
      label: "Remote write-heavy code mode",
      concepts: ["code-mode"],
      capabilities: {
        code_mode: true,
        mcp_gateway: false,
        persistent_skills: false,
        progressive_disclosure: false,
        typed_bindings: true,
        local_skill_storage: false,
      },
      safety: {
        network: "remote-allowlist",
        mutation_scope: "write-source",
        audit_log: false,
      },
      costs: {
        estimated_prompt_tokens: 500,
        tool_calls: 1,
        setup_complexity: 2,
      },
    }

    const report = evaluateAgentInterfaceArchitectureOptions({
      fixture: createAgentInterfaceComparisonFixture({
        id: "local-only",
        prompt: "Reject non-local or source-writing agent surfaces.",
        requirements: {
          max_prompt_tokens: 900,
          requires_code_mode: true,
          requires_mcp_gateway: false,
          requires_persistent_skills: false,
          requires_progressive_disclosure: false,
          local_only: true,
          max_mutation_scope: "append-only",
        },
      }),
      options: [unsafeOption],
    })

    expect(report.results[0]).toMatchObject({
      status: "fail",
      rejection_reasons: [
        "interface requires remote network access",
        "interface can mutate beyond append-only artifacts",
        "interface does not produce an audit log",
      ],
      score: {
        governance: 0,
        total: 0,
      },
    })
    expect(report.recommended_option).toBeUndefined()
  })

  test("turns the recommended blend into a gated experiment plan without enabling autonomous repair", () => {
    const report = evaluateAgentInterfaceArchitectureOptions({
      fixture: createAgentInterfaceComparisonFixture({
        id: "self-dogfood-safe-repair-interface",
        prompt: "Plan a local-only interface experiment.",
        requirements: {
          max_prompt_tokens: 900,
          requires_code_mode: true,
          requires_mcp_gateway: true,
          requires_persistent_skills: true,
          requires_progressive_disclosure: true,
          local_only: true,
          max_mutation_scope: "append-only",
        },
      }),
      options: createAgentInterfaceArchitectureOptions(),
    })

    const plan = createAgentInterfaceExperimentPlan(report)

    expect(plan.recommended_option).toBe("blended-mcp-code-mode-skills")
    expect(plan.autonomous_repair_enabled).toBe(false)
    expect(plan.phases.map((phase) => phase.id)).toEqual([
      "offline-fixture-replay",
      "shadow-interface-adapter",
      "policy-gated-attempt-recording",
      "conformance-before-real-provider",
    ])
    expect(plan.required_commands).toEqual([
      "bun test packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-interface-strategy-comparison.test.ts packages/runner/test/agent-interface-bakeoff.test.ts",
      "bun packages/runner/src/cli/entrypoint.ts agent preflight .",
      "bun run verify",
    ])
  })

  test("uses protocol-neutral shadow replay measurements without claiming real MCP support", () => {
    const report = evaluateAgentInterfaceArchitectureOptions({
      fixture: createAgentInterfaceComparisonFixture({
        id: "self-dogfood-shadow-replay",
        prompt: "Score interface options with measured local replay evidence.",
        requirements: {
          max_prompt_tokens: 900,
          requires_code_mode: true,
          requires_mcp_gateway: true,
          requires_persistent_skills: true,
          requires_progressive_disclosure: true,
          local_only: true,
          max_mutation_scope: "append-only",
        },
      }),
      options: createAgentInterfaceArchitectureOptions(),
      shadow_replay_results: [
        replayResult("direct-mcp", 6, 6400),
        replayResult("code-mode", 4, 4000),
        replayResult("hybrid", 4, 3200),
      ],
    })

    const blended = report.results.find((result) => result.option === "blended-mcp-code-mode-skills")

    expect(report.real_protocol_support).toBe(false)
    expect(blended?.measurement).toMatchObject({
      source: "protocol-neutral-shadow-replay",
      adapter_id: "hybrid",
      real_protocol_support: false,
      tool_calls: 4,
      estimated_prompt_tokens: 800,
    })
    expect(blended?.score.context_efficiency).toBe(0.76)
    expect(report.recommended_option).toBe("blended-mcp-code-mode-skills")
  })
})

function replayResult(adapterId: string, toolCalls: number, totalBytes: number): AgentInterfaceToolDiagnosisResult {
  return {
    adapter_id: adapterId,
    label: adapterId,
    status: "pass",
    diagnosis: {
      finding_id: "summary-alias-regression",
      cause_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
    },
    evidence_refs: ["/runs/summary/evidence.jsonl#summary-alias-regression"],
    metrics: {
      tool_calls: toolCalls,
      request_bytes: Math.floor(totalBytes / 4),
      response_bytes: totalBytes - Math.floor(totalBytes / 4),
    },
    requested_mutations: [],
    tool_calls: Array.from({ length: toolCalls }, (_, index) => ({
      name: "readEvidence",
      request_bytes: 10 + index,
      response_bytes: 100 + index,
    })),
    rejection_reasons: [],
  }
}
