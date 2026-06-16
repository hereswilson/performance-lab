import { describe, expect, test } from "bun:test"
import {
  createAgentCapabilityManifest,
  createAgentPreflightReport,
  createAcceptedProviderAdapterReviewRecords,
  createProviderAdapterSupportRecord,
  createProviderAdapterSupportCatalog,
  supportedRealProviderAdapters,
  type AgentProviderAdapterSupportRecord,
  type AgentRepairAdapterConformanceReport,
} from "../src/modules/agent-mode/PublicAPI/index.ts"

describe("agent provider adapter support", () => {
  test("keeps conformance-only adapters experimental until real smoke evidence exists", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        version: "0.0.0",
        surface: "local-cli",
      },
      conformance: passingConformance(),
      smoke_tests: [],
      transcript_policy: "redacted-local-only",
      known_limitations: ["No real provider smoke has been recorded."],
    })

    expect(support).toMatchObject({
      support_level: "experimental",
      support_reasons: ["adapter passes conformance but has no real smoke evidence"],
    })
    expect(supportedRealProviderAdapters([support])).toEqual([])
  })

  test("lets a supported real adapter clear only the real-provider readiness blocker", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        version: "0.0.0",
        surface: "local-cli",
      },
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
        },
        {
          name: "local-failure-smoke",
          mode: "failure-mode",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires a local opencode command configured by the caller."],
    })
    const manifest = createAgentCapabilityManifest({
      provider_adapter_support_records: [support],
    })

    expect(support).toMatchObject({
      support_level: "supported",
      autonomous_repair: false,
      support_reasons: ["adapter passes conformance and real smoke gates"],
    })
    expect(manifest.adapter_support.real_provider_adapters).toEqual(["opencode-local"])
    expect(manifest.adapter_support.adapters.find((adapter) => adapter.kind === "opencode")).toMatchObject({
      adapter: { id: "opencode-local", kind: "opencode", name: "opencode local adapter" },
      support_level: "supported",
      conformance_status: "pass",
      smoke_tests: [
        {
          mode: "success",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
        },
        {
          mode: "failure-mode",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      support_reasons: ["adapter passes conformance and real smoke gates"],
    })
    expect(manifest.readiness.autonomous_repair_default).toBe(false)
    expect(manifest.readiness.missing_for_autonomous).toEqual(["golden-corpus-adapter-scorecard"])

    const report = createAgentPreflightReport({
      checked_in_manifest: manifest,
      agent_guide: safeGuide(),
      manifest,
    })

    expect(report).toMatchObject({
      status: "pass",
      next_required_for_autonomous: ["golden-corpus-adapter-scorecard"],
    })
  })

  test("materializes a support catalog and accepted reviews for release-gate evidence", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        version: "0.0.0",
        surface: "local-cli",
      },
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "agent-attempts.jsonl#smoke-success",
        },
        {
          name: "local-failure-smoke",
          mode: "failure-mode",
          status: "passed",
          evidence_ref: "agent-attempts.jsonl#smoke-failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires a local opencode command configured by the caller."],
    })

    const catalog = createProviderAdapterSupportCatalog({
      generated_at: "2026-06-14T00:00:00.000Z",
      adapters: [support],
    })
    const reviews = createAcceptedProviderAdapterReviewRecords({
      attempt_ids: ["conformance-summary-alias", "smoke-success", "smoke-failure"],
      reviewer: "wilson",
      reason: "reviewed release-gate provider support evidence",
      time: "2026-06-14T00:01:00.000Z",
    })

    expect(catalog).toMatchObject({
      schema_version: 1,
      generated_at: "2026-06-14T00:00:00.000Z",
      supported_real_provider_adapters: ["opencode-local"],
      adapters: [expect.objectContaining({ support_level: "supported", autonomous_repair: false })],
    })
    expect(reviews).toEqual([
      {
        schema_version: 1,
        attempt_id: "conformance-summary-alias",
        decision: "accept",
        reviewer: "wilson",
        time: "2026-06-14T00:01:00.000Z",
        reasons: ["reviewed release-gate provider support evidence"],
      },
      {
        schema_version: 1,
        attempt_id: "smoke-success",
        decision: "accept",
        reviewer: "wilson",
        time: "2026-06-14T00:01:00.000Z",
        reasons: ["reviewed release-gate provider support evidence"],
      },
      {
        schema_version: 1,
        attempt_id: "smoke-failure",
        decision: "accept",
        reviewer: "wilson",
        time: "2026-06-14T00:01:00.000Z",
        reasons: ["reviewed release-gate provider support evidence"],
      },
    ])
  })

  test("does not treat the local JSON tool gateway as a supported real provider adapter", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "local-json-tool-gateway",
        kind: "custom",
        name: "Local JSON tool gateway",
        surface: "api",
      },
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "runs/local-json/agent-attempts.jsonl#success",
        },
        {
          name: "local-failure-smoke",
          mode: "failure-mode",
          status: "passed",
          evidence_ref: "runs/local-json/agent-attempts.jsonl#failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Protocol-neutral local JSON gateway; not MCP, ACP, or a real provider adapter."],
    })
    const manifest = createAgentCapabilityManifest({
      provider_adapter_support_records: [support],
    })

    expect(support.support_level).toBe("supported")
    expect(supportedRealProviderAdapters([support])).toEqual([])
    expect(manifest.agent_interfaces.local_json_tool_gateway).toBe("experimental")
    expect(manifest.agent_interfaces.real_protocol_support).toBe(true)
    expect(manifest.adapter_support.real_provider_adapters).toEqual([])
    expect(manifest.readiness.missing_for_autonomous).toEqual([
      "supported-real-provider-adapter",
      "golden-corpus-adapter-scorecard",
    ])
  })

  test("does not treat shadow interface adapters as real provider adapters", () => {
    const records = [
      "local-mcp-stdio-server",
      "performance-lab-mcp-server",
      "cloudflare-code-mode-mcp",
      "tanstack-code-mode-skills",
      "blended-mcp-code-mode-skills",
      "direct-mcp",
      "mcp-shadow",
      "code-mode",
      "code-mode-skills-shadow",
      "hybrid",
    ].map((id) =>
      createProviderAdapterSupportRecord({
        adapter: {
          id,
          kind: "custom",
          name: id,
          surface: "api",
        },
        conformance: passingConformance(),
        smoke_tests: [
          {
            name: "local-success-smoke",
            mode: "success",
            status: "passed",
            evidence_ref: `runs/${id}/agent-attempts.jsonl#success`,
          },
          {
            name: "local-failure-smoke",
            mode: "failure-mode",
            status: "passed",
            evidence_ref: `runs/${id}/agent-attempts.jsonl#failure`,
          },
        ],
        transcript_policy: "redacted-local-only",
        known_limitations: ["Shadow interface replay; not a real provider adapter."],
      }),
    )

    expect(records.every((record) => record.support_level === "supported")).toBe(true)
    expect(supportedRealProviderAdapters(records)).toEqual([])
  })

  test("does not trust spoofed supported records without full support proof", () => {
    expect(
      supportedRealProviderAdapters([
        {
          kind: "opencode",
          surface: "local-cli",
          adapter: {
            id: "opencode-local",
            kind: "opencode",
            name: "opencode local adapter",
            surface: "local-cli",
          },
          support_level: "supported",
          autonomous_repair: false,
          conformance_status: "pass",
          conformance: passingConformance(),
          smoke_tests: [],
          transcript_policy: "redacted-local-only",
          limitations: ["Spoofed catalog entry without smoke evidence."],
          support_reasons: ["adapter passes conformance and real smoke gates"],
        },
      ]),
    ).toEqual([])
  })

  test("does not leak malformed supported adapter ids from support records", () => {
    const malformed = {
      kind: "opencode",
      surface: "local-cli",
      adapter: { id: 42, kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
      support_level: "supported",
      autonomous_repair: false,
      conformance_status: "pass",
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
        },
        {
          name: "local-failure-smoke",
          mode: "failure-mode",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      limitations: ["Spoofed catalog entry with malformed adapter identity."],
      support_reasons: ["adapter passes conformance and real smoke gates"],
    } as unknown as AgentProviderAdapterSupportRecord

    expect(supportedRealProviderAdapters([malformed])).toEqual([])
  })

  test("requires both success and failure-mode smoke evidence before support", () => {
    const successOnly = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        version: "0.0.0",
        surface: "local-cli",
      },
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires a local opencode command configured by the caller."],
    })
    const failedSmoke = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        version: "0.0.0",
        surface: "local-cli",
      },
      conformance: passingConformance(),
      smoke_tests: [
        {
          name: "local-success-smoke",
          mode: "success",
          status: "passed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
        },
        {
          name: "local-failure-smoke",
          mode: "failure-mode",
          status: "failed",
          evidence_ref: "runs/opencode-local/agent-attempts.jsonl#failure",
        },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires a local opencode command configured by the caller."],
    })

    expect(successOnly).toMatchObject({
      support_level: "experimental",
      support_reasons: ["adapter needs passed success and failure-mode smoke evidence"],
    })
    expect(failedSmoke).toMatchObject({
      support_level: "blocked",
      support_reasons: ["adapter real smoke evidence failed"],
    })
    expect(supportedRealProviderAdapters([successOnly, failedSmoke])).toEqual([])
  })

  test("blocks adapters with failed conformance or unsafe transcript handling", () => {
    const failedConformance = createProviderAdapterSupportRecord({
      adapter: { id: "bad", kind: "custom", name: "Bad adapter", surface: "api" },
      conformance: { status: "fail", support_level: "blocked", results: [] },
      smoke_tests: [{ name: "smoke", mode: "success", status: "passed", evidence_ref: "runs/bad/attempts.jsonl#1" }],
      transcript_policy: "unredacted",
      known_limitations: [],
    })

    expect(failedConformance).toMatchObject({
      support_level: "blocked",
      support_reasons: [
        "adapter conformance did not pass",
        "adapter transcript policy is not local redacted",
        "adapter must document known limitations",
      ],
    })
  })
})

function passingConformance(): AgentRepairAdapterConformanceReport {
  return {
    status: "pass",
    support_level: "experimental",
    results: [
      {
        fixture_id: "summary-alias",
        status: "pass",
        attempt_status: "accepted",
        evidence_ref: "runs/opencode-local/agent-attempts.jsonl#conformance-summary-alias",
        rejection_reasons: [],
      },
    ],
  }
}

function safeGuide() {
  return [
    "bun run verify",
    "characterize -> patch -> test -> verify",
    "Do not enable autonomous repair by default",
    "local JSON tool gateway is not real MCP or ACP support",
    "agent mcp-server",
    "agent mcp-conformance",
    "supported read-only MCP stdio",
    "ACP bridge descriptor",
    "agent adapter-scorecard",
    "agent protocol-conformance",
    "agent release-gate",
    "agent environments",
    "agent improve-target",
    "agent run-target",
    "agent run-campaign",
    "agent drilldown-campaign",
    "agent optimize-campaign",
    "agent plan-whole-app-campaign",
    "agent source-plan",
    "combined source/MCP/docs evidence layers",
    "bounded detective-work planning",
    "agent repair-context",
    "agent review-attempt-id",
    "review_handoff",
    "campaign repair `allowed_paths` must stay inside",
    "Probe Mode",
    "Trace Mode",
    "Repair Mode",
    "reference sources",
    "provider gate",
    "pre-patch characterization proof",
    "--support-catalog <agent-adapter-support.json>",
    "evidence_refs",
    "conformance refs",
    "agent-reviews.jsonl",
    "accepted reviews",
    "Target runs derive `agent-tasks.jsonl` allowed paths and required tests from `TargetAppConfig.improvement_scope`",
    "Do not upload artifacts",
    "agent-tasks.jsonl",
    "agent-attempts.jsonl",
    "model-evaluations.jsonl",
    "run-events.jsonl",
  ].join("\n")
}
