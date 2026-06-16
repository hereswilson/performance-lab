import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  agentCapabilityCommandRegistry,
  createAgentCapabilityManifest,
  createAgentCapabilityCommands,
  createAgentPreflightReport,
  createAutonomousRepairReleaseGate,
  createGoldenCorpusAdapterScorecard,
  createProviderAdapterSupportRecord,
  requiredAgentCommandNames,
  type AgentRepairAdapterConformanceReport,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { runArtifactCatalog, type AgentRepairAttempt } from "../src/contracts/index.ts"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("agent mode self-dogfood readiness", () => {
  test("publishes a conservative capability manifest for controlled self-dogfooding", () => {
    const manifest = createAgentCapabilityManifest()

    expect(manifest.schema_version).toBe(1)
    expect(manifest.product).toBe("performance-lab")
    expect(manifest.readiness.controlled_self_dogfood).toBe(true)
    expect(manifest.readiness.autonomous_repair_default).toBe(false)
    expect(manifest.readiness.required_verification).toEqual(["bun run verify"])
    expect(manifest.readiness.missing_for_autonomous).toEqual([
      "supported-real-provider-adapter",
      "golden-corpus-adapter-scorecard",
    ])
    expect(manifest.agent_interfaces).toEqual({
      protocol_neutral_tool_contract: "implemented",
      local_json_tool_gateway: "experimental",
      local_mcp_stdio_server: "supported-read-only",
      artifact_backed_interface_evaluation: "experimental",
      real_mcp_server: "read-only-stdio",
      real_acp_server: "not-implemented",
      acp_mcp_bridge: "supported-read-only-descriptor",
      real_protocol_support: true,
      limitations: [
        "Local JSON gateway remains a protocol-neutral local integration surface.",
        "The MCP stdio server exposes only read-only tools and resources.",
        "ACP support is a bridge descriptor for ACP clients that attach MCP servers, not a Performance Lab ACP coding-agent server.",
        "Run-mode and append-mode tools are disabled through the MCP server.",
      ],
    })
    expect(manifest.agent_modes.map((mode) => mode.id)).toEqual(["probe", "trace", "repair"])
    expect(manifest.agent_modes).toContainEqual({
      id: "probe",
      name: "Probe Mode",
      source_requirement: "none",
      purpose: "Black-box measurement for target applications without requiring source code.",
      allowed_actions: ["start-explicit-targets", "run-workloads", "write-run-artifacts", "compare-measurements"],
      mutation_policy: "no-source-mutation",
      primary_commands: ["agent environments", "agent improve-target", "agent run-target", "agent run-campaign"],
      safety_notes: [
        "requires explicit target configuration before starting applications",
        "does not run providers, repairs, or telemetry export",
      ],
    })
    expect(manifest.agent_modes).toContainEqual({
      id: "trace",
      name: "Trace Mode",
      source_requirement: "optional-runtime-metadata",
      purpose: "Gray-box diagnosis using logs, traces, metrics, snapshots, source maps, symbols, or run artifacts.",
      allowed_actions: ["read-run-artifacts", "summarize-findings", "correlate-runtime-signals", "plan-zoom-scopes"],
      mutation_policy: "read-only",
      primary_commands: [
        "agent orient",
        "agent summary",
        "agent drilldown-campaign",
        "agent optimize-campaign",
        "agent plan-whole-app-campaign",
      ],
      safety_notes: ["review sensitive diagnostics before sharing", "does not patch source code"],
    })
    expect(manifest.agent_modes).toContainEqual({
      id: "repair",
      name: "Repair Mode",
      source_requirement: "source-control-worktree",
      purpose: "White-box bounded repair with characterized evidence, allowed paths, tests, verification, and review.",
      allowed_actions: [
        "plan-bounded-task",
        "inspect-read-only-reference-sources",
        "draft-pattern-artifacts",
        "run-policy-gated-attempt",
        "verify-attempt",
        "record-human-review",
      ],
      mutation_policy: "allowed-paths-after-characterization",
      primary_commands: [
        "agent prepare-campaign-repair",
        "agent plan-next",
        "agent run-attempt",
        "agent verify-attempt",
        "agent review-attempt",
        "agent review-attempt-id",
      ],
      safety_notes: ["autonomous repair remains off by default", "patches require clean source-control handoff"],
      reference_sources: {
        status: "supported-read-only",
        purpose:
          "Use vendored or dependency source for idioms, APIs, examples, tests, and pattern extraction during repair.",
        mutation_policy: "do-not-edit-or-import-reference-source",
        allowed_actions: ["inspect-reference-source", "cite-reference-patterns", "draft-pattern-artifacts"],
        safety_notes: [
          "vendored repositories are reference material, not target code",
          "application code should import normal dependencies",
        ],
      },
    })
    expect(manifest.commands.map((command) => command.name)).toEqual([
      "agent manifest",
      "agent readiness",
      "agent release-gate",
      "agent modes",
      "agent environments",
      "agent repair-context",
      "agent source-plan",
      "agent preflight",
      "agent orient",
      "agent plan-next",
      "agent drilldown-campaign",
      "agent improve-target",
      "agent run-target",
      "agent run-campaign",
      "agent optimize-campaign",
      "agent plan-whole-app-campaign",
      "agent prepare-campaign-repair",
      "agent tools",
      "agent adapter-scorecard",
      "agent mcp-server",
      "agent mcp-conformance",
      "agent protocol-conformance",
      "agent call-tool",
      "agent call-tools",
      "agent evaluate-interface",
      "agent summary",
      "agent tasks",
      "agent attempts",
      "agent patch-rejections",
      "agent rollbacks",
      "agent model-evaluations",
      "agent append-attempt",
      "agent run-attempt",
      "agent adapter-readiness",
      "agent verify-attempt",
      "agent review-attempt",
      "agent review-attempt-id",
      "agent telemetry-export",
      "run verify",
      "run self-profile",
    ])
    expect(manifest.commands.find((command) => command.name === "agent evaluate-interface")).toMatchObject({
      mode: "read-only",
      description:
        "Validate a strict local-only request, replay Cloudflare-style, TanStack-style, and blended interface options through complete run artifacts, return the first-class blended Code Mode dogfood workflow with optional source/MCP/docs/detective context planning, and score it without enabling real MCP, ACP, provider execution, source mutation, or autonomous repair.",
    })
    expect(manifest.commands.find((command) => command.name === "agent release-gate")).toMatchObject({
      argv: ["performance-lab", "agent", "release-gate"],
      mode: "read-only",
      description:
        "Print the autonomous repair release gate, separating missing provider and scorecard evidence from the default-off autonomous repair policy.",
    })
    expect(manifest.commands.find((command) => command.name === "agent modes")).toMatchObject({
      argv: ["performance-lab", "agent", "modes"],
      mode: "read-only",
      description: "Print the Probe, Trace, and Repair mode capability contract for agent consumers.",
    })
    expect(manifest.commands.find((command) => command.name === "agent environments")).toMatchObject({
      argv: ["performance-lab", "agent", "environments", "--probe"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent environments")?.description).toContain(
      "without starting targets, running providers, applying repairs, exporting telemetry",
    )
    expect(manifest.commands.find((command) => command.name === "agent repair-context")).toMatchObject({
      argv: ["performance-lab", "agent", "repair-context", "<request-json-file>"],
      mode: "read-only",
      description:
        "Build a read-only Repair Mode context packet from local reference sources, with cited pattern artifacts and no provider, target, repair, or telemetry execution.",
    })
    expect(manifest.commands.find((command) => command.name === "agent source-plan")).toMatchObject({
      argv: ["performance-lab", "agent", "source-plan", "--dry-run", "<source-request-json>"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent source-plan")?.description).toContain(
      "retained-by-default, pinned GitHub, git, archive, or local reference-source acquisition",
    )
    expect(manifest.commands.find((command) => command.name === "agent source-plan")?.description).toContain(
      "combined source/MCP/docs evidence layers",
    )
    expect(manifest.commands.find((command) => command.name === "agent source-plan")?.description).toContain(
      "bounded detective-work planning",
    )
    expect(manifest.commands.find((command) => command.name === "agent source-plan")?.description).toContain(
      "opt-in cleanup",
    )
    expect(manifest.commands.find((command) => command.name === "agent source-plan")?.description).toContain(
      "without fetching or removing sources, contacting MCP servers, reading docs URLs",
    )
    expect(manifest.commands.find((command) => command.name === "agent improve-target")).toMatchObject({
      argv: ["performance-lab", "agent", "improve-target", "--dry-run", "<target-config-json>"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent run-target")).toMatchObject({
      argv: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      mode: "run",
    })
    expect(manifest.commands.find((command) => command.name === "agent run-target")?.description).toContain(
      "without running providers, repairs, appending attempts, or enabling autonomous repair",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-campaign")).toMatchObject({
      argv: ["performance-lab", "agent", "run-campaign", "--execute", "<campaign-run-json>"],
      mode: "run",
    })
    expect(manifest.commands.find((command) => command.name === "agent run-campaign")?.description).toContain(
      "execute target measurement, materialize a campaign repair package, and return the next plan",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-campaign")?.description).toContain(
      "without running providers, repairs, appending attempts, telemetry export, or autonomous repair",
    )
    expect(manifest.commands.find((command) => command.name === "agent drilldown-campaign")).toMatchObject({
      argv: ["performance-lab", "agent", "drilldown-campaign", "<drilldown-request-json>"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent drilldown-campaign")?.description).toContain(
      "stabilize repeated memory/speed findings",
    )
    expect(manifest.commands.find((command) => command.name === "agent drilldown-campaign")?.description).toContain(
      "enrich with agent evidence/task refs",
    )
    expect(manifest.commands.find((command) => command.name === "agent optimize-campaign")).toMatchObject({
      argv: ["performance-lab", "agent", "optimize-campaign", "<campaign-request-json>"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent optimize-campaign")?.description).toContain(
      "multi-objective tradeoff scoring",
    )
    expect(manifest.commands.find((command) => command.name === "agent optimize-campaign")?.description).toContain(
      "without starting target apps, exporting telemetry, running providers, repairs, or autonomous optimization",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-whole-app-campaign")).toMatchObject({
      argv: ["performance-lab", "agent", "plan-whole-app-campaign", "<whole-app-campaign-json>"],
      mode: "read-only",
    })
    expect(
      manifest.commands.find((command) => command.name === "agent plan-whole-app-campaign")?.description,
    ).toContain("whole-app profiling sweep")
    expect(
      manifest.commands.find((command) => command.name === "agent plan-whole-app-campaign")?.description,
    ).toContain("keep execution, providers, repairs, telemetry export, and autonomous repair off")
    expect(manifest.commands.find((command) => command.name === "agent prepare-campaign-repair")).toMatchObject({
      argv: ["performance-lab", "agent", "prepare-campaign-repair", "<output-dir>", "<campaign-request-json>"],
      mode: "append-only",
    })
    expect(
      manifest.commands.find((command) => command.name === "agent prepare-campaign-repair")?.description,
    ).toContain("append a matching evidence record and bounded agent task")
    expect(
      manifest.commands.find((command) => command.name === "agent prepare-campaign-repair")?.description,
    ).toContain("without running providers, repairs, target apps, or telemetry export")
    expect(manifest.commands.find((command) => command.name === "agent mcp-server")).toMatchObject({
      argv: ["performance-lab", "agent", "mcp-server", "--describe|--request|--stdio"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent mcp-server")?.description).toContain(
      "supported read-only MCP stdio JSON-RPC server",
    )
    expect(manifest.commands.find((command) => command.name === "agent mcp-conformance")).toMatchObject({
      argv: ["performance-lab", "agent", "mcp-conformance"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent mcp-conformance")?.description).toContain(
      "MCP 2025-06-18 conformance smoke",
    )
    expect(manifest.commands.find((command) => command.name === "agent protocol-conformance")).toMatchObject({
      argv: ["performance-lab", "agent", "protocol-conformance"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent protocol-conformance")?.description).toContain(
      "ACP bridge descriptor",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-scorecard")).toMatchObject({
      argv: ["performance-lab", "agent", "adapter-scorecard", "<output-dir>", "<scorecard-request-json>"],
      mode: "read-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent adapter-scorecard")?.description).toContain(
      "golden-corpus adapter scorecard",
    )
    expect(manifest.commands.find((command) => command.name === "agent orient")?.description).toContain(
      "refs-first Code Mode handoff packet",
    )
    expect(manifest.commands.find((command) => command.name === "agent orient")?.description).toContain(
      "agent compatibility profiles",
    )
    expect(manifest.commands.find((command) => command.name === "agent orient")?.description).toContain(
      "source/MCP/docs/detective context strategy",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-next")?.description).toContain(
      "refs-first Code Mode handoff packet",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-next")?.description).toContain(
      "agent compatibility profiles",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-next")?.description).toContain(
      "draft attempt request templates",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-next")?.description).toContain(
      "characterization gate",
    )
    expect(manifest.commands.find((command) => command.name === "agent plan-next")?.description).toContain(
      "provider gate",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-attempt")?.description).toContain(
      "use the run's artifact-backed task when present",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-attempt")?.description).toContain(
      "stable pre-patch characterization proof",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-attempt")?.description).toContain(
      "reviewed-support-catalog-backed",
    )
    expect(manifest.commands.find((command) => command.name === "agent run-attempt")?.description).toContain(
      "artifact-backed",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-readiness")?.description).toContain(
      "stable pre-patch characterization proof",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-readiness")?.description).toContain(
      "artifact-backed",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-readiness")?.description).toContain(
      "accepted reviews",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-readiness")?.description).toContain(
      "conformance and smoke attempt evidence",
    )
    expect(manifest.commands.find((command) => command.name === "agent adapter-readiness")?.description).toContain(
      "concrete review handoff",
    )
    expect(manifest.commands.find((command) => command.name === "agent review-attempt")?.description).toContain(
      "sibling agent-attempts.jsonl",
    )
    expect(manifest.commands.find((command) => command.name === "agent review-attempt-id")).toMatchObject({
      argv: [
        "performance-lab",
        "agent",
        "review-attempt-id",
        "<output-dir>",
        "<attempt-id>",
        "--decision",
        "<decision>",
      ],
      mode: "append-only",
    })
    expect(manifest.commands.find((command) => command.name === "agent review-attempt-id")?.description).toContain(
      "canonical sibling agent-attempts.jsonl",
    )
    expect(manifest.artifacts.find((artifact) => artifact.name === "agent-tasks.jsonl")).toMatchObject({
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
    })
    expect(manifest.artifacts.find((artifact) => artifact.name === "agent-tasks.jsonl")?.description).toContain(
      "target runs derive allowed paths and required tests from TargetAppConfig.improvement_scope",
    )
    expect(manifest.artifacts.find((artifact) => artifact.name === "run-events.jsonl")).toMatchObject({
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
    })
    expect(manifest.policies).toMatchObject({
      telemetry_default: "off",
      network_default: "local-loopback-only",
      agent_repair_default: "off",
      target_env_default: "allowlist",
    })
    expect(manifest.adapter_support.support_levels).toEqual(["blocked", "experimental", "supported", "deprecated"])
    expect(manifest.adapter_support.adapters.map((adapter) => adapter.kind)).toEqual([
      "opencode",
      "codex",
      "claude-code",
      "github-copilot",
      "copilot-cli",
    ])
    expect(manifest.adapter_support.adapters).toContainEqual(
      expect.objectContaining({
        kind: "opencode",
        support_level: "experimental",
        autonomous_repair: false,
      }),
    )
    expect(manifest.adapter_support.adapters.filter((adapter) => adapter.autonomous_repair)).toEqual([])
  })

  test("derives manifest commands and preflight command names from one typed registry", () => {
    const manifest = createAgentCapabilityManifest()
    const commands = createAgentCapabilityCommands()

    expect(manifest.commands).toEqual(commands)
    expect(requiredAgentCommandNames()).toEqual(commands.map((command) => command.name))
    expect(agentCapabilityCommandRegistry.map((command): string => command.name)).toEqual(
      commands.map((command) => command.name),
    )

    commands[0]?.argv.push("local-mutation")
    expect(createAgentCapabilityCommands()[0]?.argv).not.toContain("local-mutation")
  })

  test("derives the manifest artifact map from the artifact catalog", () => {
    expect(createAgentCapabilityManifest().artifacts).toEqual(runArtifactCatalog())
  })

  test("keeps supported autonomous repair blocked until a real adapter is supported", () => {
    const gate = createAutonomousRepairReleaseGate({ manifest: createAgentCapabilityManifest() })

    expect(gate.status).toBe("blocked")
    expect(gate.labels).toEqual({
      agent_first: true,
      controlled_self_dogfood: true,
      supported_autonomous_repair: false,
    })
    expect(gate.missing).toEqual(["supported-real-provider-adapter", "golden-corpus-adapter-scorecard"])
    expect(gate.blocked_reasons).toEqual([
      "supported-real-provider-adapter",
      "golden-corpus-adapter-scorecard",
      "autonomous-repair-default-off",
    ])
    expect(gate.default_policy).toEqual({
      autonomous_repair_default: false,
      explicit_release_required: true,
    })
    expect(gate.supported_adapters).toEqual([])
  })

  test("keeps autonomous repair blocked after provider support until explicit release enables the default", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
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
    const gate = createAutonomousRepairReleaseGate({
      manifest: createAgentCapabilityManifest({ provider_adapter_support_records: [support] }),
    })

    expect(gate.status).toBe("blocked")
    expect(gate.missing).toEqual(["golden-corpus-adapter-scorecard"])
    expect(gate.blocked_reasons).toEqual(["golden-corpus-adapter-scorecard", "autonomous-repair-default-off"])
    expect(gate.default_policy).toEqual({
      autonomous_repair_default: false,
      explicit_release_required: true,
    })
    expect(gate.real_provider_adapters).toEqual(["opencode-local"])
    expect(gate.supported_adapters).toEqual([])
  })

  test("clears Phase 5 evidence blockers with supported provider and candidate scorecard but keeps the default off", () => {
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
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
    const scorecard = createGoldenCorpusAdapterScorecard({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local adapter",
        surface: "local-cli",
      },
      corpus: {
        id: "phase5-golden-corpus",
        cases: [
          {
            id: "summary-regression",
            finding_id: "summary-regression",
            allowed_paths: ["packages/runner/src"],
            required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
          },
        ],
      },
      attempts: [acceptedAttempt("scorecard-summary", "summary-regression")],
    })

    const gate = createAutonomousRepairReleaseGate({
      manifest: createAgentCapabilityManifest({
        provider_adapter_support_records: [support],
        adapter_scorecards: [scorecard],
      }),
    })

    expect(scorecard.readiness.status).toBe("candidate")
    expect(gate.status).toBe("blocked")
    expect(gate.missing).toEqual([])
    expect(gate.blocked_reasons).toEqual(["autonomous-repair-default-off"])
    expect(gate.real_provider_adapters).toEqual(["opencode-local"])
    expect(gate.default_policy).toEqual({
      autonomous_repair_default: false,
      explicit_release_required: true,
    })
  })

  test("creates a preflight report that proves controlled self-dogfooding is safe to start", async () => {
    const guide = await readFile(join(repoRoot, "AGENTS.md"), "utf8")
    const checkedInManifest = JSON.parse(
      await readFile(join(repoRoot, ".well-known", "performance-lab", "agent.json"), "utf8"),
    )
    const report = createAgentPreflightReport({
      checked_in_manifest: checkedInManifest,
      agent_guide: guide,
      module_check: { status: "pass", violations: [] },
    })

    expect(report.status).toBe("pass")
    expect(report.checks.map((check) => check.id)).toEqual([
      "manifest-sync",
      "agent-guide",
      "cli-surface",
      "agent-modes",
      "artifact-contract",
      "autonomous-gates",
      "module-boundaries",
    ])
    expect(report.checks.every((check) => check.status === "pass")).toBe(true)
    expect(report.next_required_for_autonomous).toEqual([
      "supported-real-provider-adapter",
      "golden-corpus-adapter-scorecard",
    ])
  })

  test("preflight fails closed when safety guidance is missing", () => {
    const report = createAgentPreflightReport({
      checked_in_manifest: createAgentCapabilityManifest(),
      agent_guide: "bun run verify",
      module_check: { status: "pass", violations: [] },
    })

    expect(report.status).toBe("fail")
    expect(report.checks.find((check) => check.id === "agent-guide")).toMatchObject({
      status: "fail",
    })
  })

  test("preflight fails closed when module boundary checks fail", async () => {
    const guide = await readFile(join(repoRoot, "AGENTS.md"), "utf8")
    const report = createAgentPreflightReport({
      checked_in_manifest: createAgentCapabilityManifest(),
      agent_guide: guide,
      module_check: {
        status: "fail",
        violations: [
          "agent-mode/Domain/bad.ts imports ../Application/bad.ts (Domain may only import its own Domain layer)",
        ],
      },
    })

    expect(report.status).toBe("fail")
    expect(report.checks.find((check) => check.id === "module-boundaries")).toEqual({
      id: "module-boundaries",
      status: "fail",
      detail:
        "Module checks failed: agent-mode/Domain/bad.ts imports ../Application/bad.ts (Domain may only import its own Domain layer)",
    })
  })

  test("keeps a checked-in well-known manifest in sync with the public contract", async () => {
    const file = await readFile(join(repoRoot, ".well-known", "performance-lab", "agent.json"), "utf8")
    const manifest = JSON.parse(file)

    expect(manifest).toEqual(createAgentCapabilityManifest())
  })

  test("documents agent operating rules in AGENTS.md", async () => {
    const guide = await readFile(join(repoRoot, "AGENTS.md"), "utf8")

    expect(guide).toContain("bun run verify")
    expect(guide).toContain("characterize -> patch -> test -> verify")
    expect(guide).toContain("Do not enable autonomous repair by default")
    expect(guide).toContain("agent-tasks.jsonl")
    expect(guide).toContain("agent-attempts.jsonl")
    expect(guide).toContain("model-evaluations.jsonl")
    expect(guide).toContain("run-events.jsonl")
    expect(guide).toContain("local JSON tool gateway")
    expect(guide).toContain("agent mcp-server")
    expect(guide).toContain("agent mcp-conformance")
    expect(guide).toContain("agent protocol-conformance")
    expect(guide).toContain("agent adapter-scorecard")
    expect(guide).toContain("supported read-only MCP stdio")
    expect(guide).toContain("ACP bridge descriptor")
    expect(guide).toContain("agent release-gate")
    expect(guide).toContain("agent environments")
    expect(guide).toContain("agent improve-target")
    expect(guide).toContain("agent run-target")
    expect(guide).toContain("agent run-campaign")
    expect(guide).toContain("agent drilldown-campaign")
    expect(guide).toContain("agent optimize-campaign")
    expect(guide).toContain("agent plan-whole-app-campaign")
    expect(guide).toContain("agent prepare-campaign-repair")
    expect(guide).toContain("agent repair-context")
    expect(guide).toContain("combined source/MCP/docs evidence layers")
    expect(guide).toContain("bounded detective-work planning")
    expect(guide).toContain("agent review-attempt-id")
    expect(guide).toContain("review_handoff")
    expect(guide).toContain("campaign repair `allowed_paths` must stay inside")
    expect(guide).toContain("Probe Mode")
    expect(guide).toContain("Trace Mode")
    expect(guide).toContain("Repair Mode")
    expect(guide).not.toContain("Reference Mode")
    expect(guide).toContain("reference sources")
    expect(guide).toContain("characterization gate")
    expect(guide).toContain("provider gate")
    expect(guide).toContain("--support-catalog <agent-adapter-support.json>")
    expect(guide).toContain("conformance refs")
    expect(guide).toContain("agent-reviews.jsonl")
    expect(guide).toContain("accepted reviews")
    expect(guide).toContain("pre-patch characterization proof")
    expect(guide).toContain("evidence_refs")
    expect(guide).toContain(
      "Target runs derive `agent-tasks.jsonl` allowed paths and required tests from `TargetAppConfig.improvement_scope`",
    )
    expect(guide).toContain("strict `schema_version: 1` local-only request")
    expect(guide).toContain("Do not upload artifacts")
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

function acceptedAttempt(id: string, findingID: string): AgentRepairAttempt {
  return {
    id,
    status: "accepted",
    agent: { id: "opencode-local", kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
    finding_id: findingID,
    heuristic_id: `${findingID}-heuristic`,
    playbook_id: `${findingID}-playbook`,
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: true },
      { name: "test", passed: true },
      { name: "verify", passed: true },
    ],
    changed_files: ["packages/runner/src/summary.ts"],
    verification: { passed: true, metric: "duration_ms", before: 100, after: 80 },
    rejection_reasons: [],
    learning_observation: {
      id: `${id}-learning`,
      time: "2026-06-15T00:00:00.000Z",
      pack_id: "golden-corpus",
      pack_version: "1.0.0",
      finding_id: findingID,
      heuristic_id: `${findingID}-heuristic`,
      playbook_id: `${findingID}-playbook`,
      actor: "agent",
      outcome: "accepted",
      verification_workload: "phase5-golden-corpus",
      metric: "duration_ms",
      before: 100,
      after: 80,
    },
  }
}
