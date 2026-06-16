import {
  runArtifactCatalog,
  type AgentAdapterSupportLevel,
  type AgentAdapterSupportRecord,
  type RunnerArtifactCatalogItem,
} from "../../../contracts/index.ts"
import { scorecardPassesAutonomousGate, type GoldenCorpusAdapterScorecard } from "./golden-corpus-adapter-scorecard.ts"
import { supportedRealProviderAdapters, type AgentProviderAdapterSupportRecord } from "./provider-adapter-support.ts"

export type AgentCapabilityCommand = {
  name: string
  argv: string[]
  mode: "read-only" | "append-only" | "run"
  description: string
}

export type AgentCapabilityCommandRegistryItem = Omit<AgentCapabilityCommand, "argv"> & {
  readonly argv: readonly string[]
}

export const agentCapabilityCommandRegistry = [
  {
    name: "agent manifest",
    argv: ["performance-lab", "agent", "manifest"],
    mode: "read-only",
    description: "Print the checked-in capability manifest for agent consumers.",
  },
  {
    name: "agent readiness",
    argv: ["performance-lab", "agent", "readiness"],
    mode: "read-only",
    description: "Print the self-dogfood readiness block and safety gates.",
  },
  {
    name: "agent release-gate",
    argv: ["performance-lab", "agent", "release-gate"],
    mode: "read-only",
    description:
      "Print the autonomous repair release gate, separating missing provider and scorecard evidence from the default-off autonomous repair policy.",
  },
  {
    name: "agent modes",
    argv: ["performance-lab", "agent", "modes"],
    mode: "read-only",
    description: "Print the Probe, Trace, and Repair mode capability contract for agent consumers.",
  },
  {
    name: "agent environments",
    argv: ["performance-lab", "agent", "environments", "--probe"],
    mode: "read-only",
    description:
      "Probe local host, Docker Linux, WSL, unavailable macOS execution environments, and resource-control capabilities into an agent environment inventory without starting targets, running providers, applying repairs, exporting telemetry, or enabling autonomous repair.",
  },
  {
    name: "agent repair-context",
    argv: ["performance-lab", "agent", "repair-context", "<request-json-file>"],
    mode: "read-only",
    description:
      "Build a read-only Repair Mode context packet from local reference sources, with cited pattern artifacts and no provider, target, repair, or telemetry execution.",
  },
  {
    name: "agent source-plan",
    argv: ["performance-lab", "agent", "source-plan", "--dry-run", "<source-request-json>"],
    mode: "read-only",
    description:
      "Plan retained-by-default, pinned GitHub, git, archive, or local reference-source acquisition, combined source/MCP/docs evidence layers, bounded detective-work planning when context is unavailable, and opt-in cleanup for Repair Mode without fetching or removing sources, contacting MCP servers, reading docs URLs, running detective probes, starting targets, running providers, applying repairs, exporting telemetry, or enabling autonomous repair.",
  },
  {
    name: "agent preflight",
    argv: ["performance-lab", "agent", "preflight", "<repo-root>"],
    mode: "read-only",
    description: "Check the guide, manifest, CLI surface, artifacts, and autonomy gates before self-dogfooding.",
  },
  {
    name: "agent orient",
    argv: ["performance-lab", "agent", "orient", "<output-dir>"],
    mode: "read-only",
    description:
      "Return one compact, read-only orientation packet and refs-first Code Mode handoff packet so an external agent can start from run state, safe entrypoints, agent compatibility profiles, a bounded local tool script, artifact refs, source/MCP/docs/detective context strategy, and the next bounded action.",
  },
  {
    name: "agent plan-next",
    argv: ["performance-lab", "agent", "plan-next", "<output-dir>"],
    mode: "read-only",
    description:
      "Return a concrete bounded external-agent workflow plan from the selected finding or a coverage-ledger follow-up probe, including task policy, characterization gate, provider gate, refs-first Code Mode handoff packet with agent compatibility profiles, safe local tool script, and draft attempt request templates without enabling autonomous repair.",
  },
  {
    name: "agent drilldown-campaign",
    argv: ["performance-lab", "agent", "drilldown-campaign", "<drilldown-request-json>"],
    mode: "read-only",
    description:
      "Plan adaptive finding drilldown from completed run artifacts or a coverage summary: stabilize repeated memory/speed findings, create one-level-down zoom target configs, enrich with agent evidence/task refs when present, and keep target execution, providers, repairs, telemetry export, and autonomous repair off.",
  },
  {
    name: "agent improve-target",
    argv: ["performance-lab", "agent", "improve-target", "--dry-run", "<target-config-json>"],
    mode: "read-only",
    description:
      "Validate an agent-facing target app config and return a local dry-run improvement plan without starting the target, writing artifacts, or enabling autonomous repair.",
  },
  {
    name: "agent run-target",
    argv: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
    mode: "run",
    description:
      "Execute an explicit target app measurement from the validated target config, write normal run artifacts with target-scoped agent tasks, and return orientation commands without running providers, repairs, appending attempts, or enabling autonomous repair.",
  },
  {
    name: "agent run-campaign",
    argv: ["performance-lab", "agent", "run-campaign", "--execute", "<campaign-run-json>"],
    mode: "run",
    description:
      "Explicitly execute target measurement, materialize a campaign repair package, and return the next plan without running providers, repairs, appending attempts, telemetry export, or autonomous repair.",
  },
  {
    name: "agent optimize-campaign",
    argv: ["performance-lab", "agent", "optimize-campaign", "<campaign-request-json>"],
    mode: "read-only",
    description:
      "Plan a high-to-low, blast-radius-guarded optimization campaign with cache recommendations and multi-objective tradeoff scoring without starting target apps, exporting telemetry, running providers, repairs, or autonomous optimization.",
  },
  {
    name: "agent plan-whole-app-campaign",
    argv: ["performance-lab", "agent", "plan-whole-app-campaign", "<whole-app-campaign-json>"],
    mode: "read-only",
    description:
      "Discover package-script, workspace, non-exhaustive source-surface taxonomy, open capability signals, explicit agent-command workflow lanes, and opt-in resource profile matrices for a whole-app profiling sweep, include a coverage ledger of source families, selected workloads, skipped surfaces, blind spots, drilldown levels, and resource profiles, generate explicit run-target templates and an optimization campaign request, and keep execution, providers, repairs, telemetry export, and autonomous repair off.",
  },
  {
    name: "agent prepare-campaign-repair",
    argv: ["performance-lab", "agent", "prepare-campaign-repair", "<output-dir>", "<campaign-request-json>"],
    mode: "append-only",
    description:
      "Materialize an optimization campaign handoff into a completed run: append a matching evidence record and bounded agent task without running providers, repairs, target apps, or telemetry export.",
  },
  {
    name: "agent tools",
    argv: ["performance-lab", "agent", "tools"],
    mode: "read-only",
    description: "Print the protocol-neutral local agent tool contract for shadow MCP and Code Mode replay.",
  },
  {
    name: "agent adapter-scorecard",
    argv: ["performance-lab", "agent", "adapter-scorecard", "<output-dir>", "<scorecard-request-json>"],
    mode: "read-only",
    description:
      "Print a golden-corpus adapter scorecard from local run artifacts without running providers, mutating source, exporting telemetry, or enabling autonomous repair.",
  },
  {
    name: "agent mcp-server",
    argv: ["performance-lab", "agent", "mcp-server", "--describe|--request|--stdio"],
    mode: "read-only",
    description:
      "Describe or serve the supported read-only MCP stdio JSON-RPC server over the protocol-neutral tools; append/run tools stay disabled.",
  },
  {
    name: "agent mcp-conformance",
    argv: ["performance-lab", "agent", "mcp-conformance"],
    mode: "read-only",
    description:
      "Run MCP 2025-06-18 conformance smoke for the read-only stdio server; this checks discovery, resource listing, and run-tool denial without enabling append/run tools.",
  },
  {
    name: "agent protocol-conformance",
    argv: ["performance-lab", "agent", "protocol-conformance"],
    mode: "read-only",
    description:
      "Run read-only agent protocol conformance for the MCP stdio server plus the ACP bridge descriptor without starting targets, running providers, or enabling autonomous repair.",
  },
  {
    name: "agent call-tool",
    argv: ["performance-lab", "agent", "call-tool", "<tool-name>", "<request-json-file>"],
    mode: "append-only",
    description:
      "Call the experimental local JSON gateway against run artifacts; read-only plus validated append-only attempt logging, not real MCP or ACP support.",
  },
  {
    name: "agent call-tools",
    argv: ["performance-lab", "agent", "call-tools", "<request-json-file>"],
    mode: "append-only",
    description:
      "Call a bounded local JSON tool script for Code Mode/Skills-style replay; run-mode tools stay disabled and real MCP/ACP support remains false.",
  },
  {
    name: "agent evaluate-interface",
    argv: ["performance-lab", "agent", "evaluate-interface", "<request-json-file>"],
    mode: "read-only",
    description:
      "Validate a strict local-only request, replay Cloudflare-style, TanStack-style, and blended interface options through complete run artifacts, return the first-class blended Code Mode dogfood workflow with optional source/MCP/docs/detective context planning, and score it without enabling real MCP, ACP, provider execution, source mutation, or autonomous repair.",
  },
  {
    name: "agent summary",
    argv: ["performance-lab", "agent", "summary", "<output-dir>"],
    mode: "read-only",
    description: "Summarize agent tasks, attempts, and model evaluations for a run directory.",
  },
  {
    name: "agent tasks",
    argv: ["performance-lab", "agent", "tasks", "<output-dir>"],
    mode: "read-only",
    description:
      "Print agent-tasks.jsonl as a JSON array; target runs derive task scope from TargetAppConfig.improvement_scope.",
  },
  {
    name: "agent attempts",
    argv: ["performance-lab", "agent", "attempts", "<output-dir>"],
    mode: "read-only",
    description: "Print agent-attempts.jsonl as a JSON array.",
  },
  {
    name: "agent patch-rejections",
    argv: ["performance-lab", "agent", "patch-rejections", "<output-dir>"],
    mode: "read-only",
    description: "Print agent-patch-rejections.jsonl as a JSON array.",
  },
  {
    name: "agent rollbacks",
    argv: ["performance-lab", "agent", "rollbacks", "<output-dir>"],
    mode: "read-only",
    description: "Print agent-rollbacks.jsonl as a JSON array.",
  },
  {
    name: "agent model-evaluations",
    argv: ["performance-lab", "agent", "model-evaluations", "<output-dir>"],
    mode: "read-only",
    description: "Print model-evaluations.jsonl as a JSON array.",
  },
  {
    name: "agent append-attempt",
    argv: ["performance-lab", "agent", "append-attempt", "<output-dir>", "<attempt-json-file>"],
    mode: "append-only",
    description: "Append an externally executed repair attempt to agent-attempts.jsonl.",
  },
  {
    name: "agent run-attempt",
    argv: ["performance-lab", "agent", "run-attempt", "<output-dir>", "<attempt-request-json-file>"],
    mode: "run",
    description:
      "Run a local policy-gated scripted repair attempt or host-allowlisted, reviewed-support-catalog-backed command adapter with artifact-backed stable pre-patch characterization proof, verified local-git worktree state, source-control-stable non-patch steps, and patch mutation audit, use the run's artifact-backed task when present, and append the resulting attempt record.",
  },
  {
    name: "agent adapter-readiness",
    argv: ["performance-lab", "agent", "adapter-readiness", "<output-dir>", "<readiness-request-json-file>"],
    mode: "run",
    description:
      "Run a host-allowlisted command adapter with artifact-backed stable pre-patch characterization proof, verified local-git worktree state, fixture-bound cwd for isolated conformance/smoke worktrees, source-control-stable non-patch steps, and patch mutation audit through conformance and smoke attempt evidence, then write a support catalog and concrete review handoff that release gates trust only after accepted reviews.",
  },
  {
    name: "agent verify-attempt",
    argv: ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
    mode: "read-only",
    description: "Validate an agent repair attempt record before using it as controlled self-dogfood state.",
  },
  {
    name: "agent review-attempt",
    argv: [
      "performance-lab",
      "agent",
      "review-attempt",
      "<output-dir>",
      "<attempt-json-file>",
      "--decision",
      "<decision>",
    ],
    mode: "append-only",
    description:
      "Append a human review decision only after validating the attempt record and confirming it exists in sibling agent-attempts.jsonl.",
  },
  {
    name: "agent review-attempt-id",
    argv: ["performance-lab", "agent", "review-attempt-id", "<output-dir>", "<attempt-id>", "--decision", "<decision>"],
    mode: "append-only",
    description:
      "Append a human review decision by reading the canonical sibling agent-attempts.jsonl attempt, without requiring a temporary attempt JSON file.",
  },
  {
    name: "agent telemetry-export",
    argv: [
      "performance-lab",
      "agent",
      "telemetry-export",
      "<envelope-json-file>",
      "<output-dir>",
      "--consent",
      "<consent>",
    ],
    mode: "append-only",
    description: "Export a policy-approved redacted telemetry envelope through the local-file sink.",
  },
  {
    name: "run verify",
    argv: ["bun", "run", "verify"],
    mode: "run",
    description: "Run the full repository verification gate before accepting self-dogfood changes.",
  },
  {
    name: "run self-profile",
    argv: [
      "performance-lab",
      "--self-profile-command",
      "performance-lab",
      "--self-profile-arg",
      "agent",
      "--self-profile-arg",
      "readiness",
    ],
    mode: "run",
    description: "Profile Performance Lab as an explicit second target process.",
  },
] as const satisfies readonly AgentCapabilityCommandRegistryItem[]

export function createAgentCapabilityCommands(): AgentCapabilityCommand[] {
  return agentCapabilityCommandRegistry.map((command) => ({ ...command, argv: [...command.argv] }))
}

export function requiredAgentCommandNames(): string[] {
  return agentCapabilityCommandRegistry.map((command) => command.name)
}

export type AgentModeID = "probe" | "trace" | "repair"

export type AgentModeReferenceSources = {
  status: "supported-read-only"
  purpose: string
  mutation_policy: "do-not-edit-or-import-reference-source"
  allowed_actions: string[]
  safety_notes: string[]
}

export type AgentModeCapability = {
  id: AgentModeID
  name: string
  source_requirement: "none" | "optional-runtime-metadata" | "source-control-worktree" | "read-only-reference-source"
  purpose: string
  allowed_actions: string[]
  mutation_policy:
    | "no-source-mutation"
    | "read-only"
    | "allowed-paths-after-characterization"
    | "do-not-edit-or-import-reference-source"
  primary_commands: string[]
  safety_notes: string[]
  reference_sources?: AgentModeReferenceSources
}

export type AgentCapabilityManifest = {
  schema_version: 1
  product: "performance-lab"
  package: "@performance-lab/runner"
  readiness: {
    controlled_self_dogfood: boolean
    autonomous_repair_default: boolean
    required_verification: string[]
    missing_for_autonomous: string[]
  }
  agent_interfaces: {
    protocol_neutral_tool_contract: "implemented"
    local_json_tool_gateway: "experimental"
    local_mcp_stdio_server: "supported-read-only"
    artifact_backed_interface_evaluation: "experimental"
    real_mcp_server: "read-only-stdio"
    real_acp_server: "not-implemented"
    acp_mcp_bridge: "supported-read-only-descriptor"
    real_protocol_support: boolean
    limitations: string[]
  }
  agent_modes: AgentModeCapability[]
  commands: AgentCapabilityCommand[]
  artifacts: RunnerArtifactCatalogItem[]
  policies: {
    telemetry_default: "off"
    network_default: "local-loopback-only"
    agent_repair_default: "off"
    target_env_default: "allowlist"
    destructive_cleanup: "harness-owned-output-only"
    runtime_scope: "run-scoped-cleanup"
    command_audit: "argv-prefix-summary"
    command_approval: "policy-gated-pending-requests"
    tool_contract_schema_metadata: "required"
  }
  adapter_support: {
    identity_contract: "provider-neutral"
    support_levels: AgentAdapterSupportLevel[]
    adapters: AgentAdapterSupportRecord[]
    real_provider_adapters: string[]
    conformance_required: boolean
  }
}

export type AutonomousRepairReleaseGate = {
  status: "pass" | "blocked"
  labels: {
    agent_first: boolean
    controlled_self_dogfood: boolean
    supported_autonomous_repair: boolean
  }
  default_policy: {
    autonomous_repair_default: boolean
    explicit_release_required: boolean
  }
  missing: string[]
  blocked_reasons: string[]
  real_provider_adapters: string[]
  supported_adapters: AgentAdapterSupportRecord[]
}

export type AgentPreflightCheck = {
  id:
    | "manifest-sync"
    | "agent-guide"
    | "cli-surface"
    | "agent-modes"
    | "artifact-contract"
    | "autonomous-gates"
    | "module-boundaries"
  status: "pass" | "fail"
  detail: string
}

export type AgentPreflightReport = {
  status: "pass" | "fail"
  checks: AgentPreflightCheck[]
  next_required_for_autonomous: string[]
}

export function createAgentModeCapabilities(): AgentModeCapability[] {
  return [
    {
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
    },
    {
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
    },
    {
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
    },
  ]
}

export function createAgentCapabilityManifest(
  input: {
    real_provider_adapters?: string[]
    provider_adapter_support_records?: AgentProviderAdapterSupportRecord[]
    adapter_scorecards?: GoldenCorpusAdapterScorecard[]
  } = {},
): AgentCapabilityManifest {
  const providerAdapterSupportRecords = input.provider_adapter_support_records ?? []
  const adapterScorecards = input.adapter_scorecards ?? []
  const realProviderAdapters = uniqueStrings([
    ...(input.real_provider_adapters ?? []),
    ...supportedRealProviderAdapters(providerAdapterSupportRecords),
  ])
  const hasAdapterScorecard = adapterScorecards.some(scorecardPassesAutonomousGate)
  return {
    schema_version: 1,
    product: "performance-lab",
    package: "@performance-lab/runner",
    readiness: {
      controlled_self_dogfood: true,
      autonomous_repair_default: false,
      required_verification: ["bun run verify"],
      missing_for_autonomous: [
        ...(realProviderAdapters.length > 0 ? [] : ["supported-real-provider-adapter"]),
        ...(hasAdapterScorecard ? [] : ["golden-corpus-adapter-scorecard"]),
      ],
    },
    agent_interfaces: {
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
    },
    agent_modes: createAgentModeCapabilities(),
    commands: createAgentCapabilityCommands(),
    artifacts: runArtifactCatalog(),
    policies: {
      telemetry_default: "off",
      network_default: "local-loopback-only",
      agent_repair_default: "off",
      target_env_default: "allowlist",
      destructive_cleanup: "harness-owned-output-only",
      runtime_scope: "run-scoped-cleanup",
      command_audit: "argv-prefix-summary",
      command_approval: "policy-gated-pending-requests",
      tool_contract_schema_metadata: "required",
    },
    adapter_support: {
      identity_contract: "provider-neutral",
      support_levels: ["blocked", "experimental", "supported", "deprecated"],
      adapters: mergeProviderAdapterSupportRecords(createStaticAdapterSupportRecords(), providerAdapterSupportRecords),
      real_provider_adapters: realProviderAdapters,
      conformance_required: true,
    },
  }
}

function createStaticAdapterSupportRecords(): AgentAdapterSupportRecord[] {
  return [
    {
      kind: "opencode",
      surface: "local-cli",
      support_level: "experimental",
      autonomous_repair: false,
      conformance_status: "not-run",
      limitations: ["Deep compatibility adapter is available, but supported autonomous repair remains disabled."],
    },
    {
      kind: "codex",
      surface: "local-cli",
      support_level: "blocked",
      autonomous_repair: false,
      conformance_status: "not-run",
      limitations: ["Real provider adapter has not been implemented."],
    },
    {
      kind: "claude-code",
      surface: "local-cli",
      support_level: "blocked",
      autonomous_repair: false,
      conformance_status: "not-run",
      limitations: ["Real provider adapter has not been implemented."],
    },
    {
      kind: "github-copilot",
      surface: "github",
      support_level: "blocked",
      autonomous_repair: false,
      conformance_status: "not-run",
      limitations: ["Remote/source-control handoff adapter has not been implemented."],
    },
    {
      kind: "copilot-cli",
      surface: "local-cli",
      support_level: "blocked",
      autonomous_repair: false,
      conformance_status: "not-run",
      limitations: ["CLI adapter has not been implemented."],
    },
  ]
}

function mergeProviderAdapterSupportRecords(
  records: AgentAdapterSupportRecord[],
  providerRecords: AgentProviderAdapterSupportRecord[],
) {
  const merged = [...records]
  for (const providerRecord of providerRecords) {
    const index = merged.findIndex(
      (record) => record.kind === providerRecord.kind && record.surface === providerRecord.surface,
    )
    if (index >= 0) merged[index] = providerRecord
    else merged.push(providerRecord)
  }
  return merged
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

export function createAutonomousRepairReleaseGate(
  input: {
    manifest?: AgentCapabilityManifest
  } = {},
): AutonomousRepairReleaseGate {
  const manifest = input.manifest ?? createAgentCapabilityManifest()
  const supportedAdapters = manifest.adapter_support.adapters.filter(
    (adapter) => adapter.support_level === "supported" && adapter.autonomous_repair,
  )
  const hasSupportedRealAdapter =
    supportedAdapters.length > 0 || manifest.adapter_support.real_provider_adapters.length > 0
  const missing = [
    ...manifest.readiness.missing_for_autonomous,
    ...(!hasSupportedRealAdapter ? ["supported-real-provider-adapter"] : []),
    ...(!manifest.adapter_support.conformance_required ? ["adapter-conformance-required"] : []),
  ]
  const uniqueMissing = [...new Set(missing)]
  const defaultOff = !manifest.readiness.autonomous_repair_default
  const supportedAutonomousRepair =
    manifest.readiness.autonomous_repair_default && uniqueMissing.length === 0 && hasSupportedRealAdapter

  return {
    status: supportedAutonomousRepair ? "pass" : "blocked",
    labels: {
      agent_first: true,
      controlled_self_dogfood: manifest.readiness.controlled_self_dogfood,
      supported_autonomous_repair: supportedAutonomousRepair,
    },
    default_policy: {
      autonomous_repair_default: manifest.readiness.autonomous_repair_default,
      explicit_release_required: defaultOff,
    },
    missing: uniqueMissing,
    blocked_reasons: uniqueStrings([...uniqueMissing, ...(defaultOff ? ["autonomous-repair-default-off"] : [])]),
    real_provider_adapters: manifest.adapter_support.real_provider_adapters,
    supported_adapters: supportedAdapters,
  }
}

export function createAgentPreflightReport(
  input: {
    checked_in_manifest?: unknown
    agent_guide?: string
    manifest?: AgentCapabilityManifest
    module_check?: { status: "pass" | "fail"; violations: string[] }
  } = {},
): AgentPreflightReport {
  const manifest = input.manifest ?? createAgentCapabilityManifest()
  const releaseGate = createAutonomousRepairReleaseGate({ manifest })
  const checks: AgentPreflightCheck[] = [
    {
      id: "manifest-sync",
      status: deepEqual(input.checked_in_manifest, manifest) ? "pass" : "fail",
      detail: "Checked-in .well-known/performance-lab/agent.json matches the public manifest contract.",
    },
    {
      id: "agent-guide",
      status: guideIncludesRequiredRules(input.agent_guide) ? "pass" : "fail",
      detail: "AGENTS.md documents verification, TDD process, artifact handling, no-upload rules, and autonomy limits.",
    },
    {
      id: "cli-surface",
      status: includesAll(
        manifest.commands.map((command) => command.name),
        requiredAgentCommandNames(),
      )
        ? "pass"
        : "fail",
      detail:
        "Manifest advertises read-only and append-only agent CLI commands plus verification/self-profile commands.",
    },
    {
      id: "agent-modes",
      status: hasCompleteAgentModes(manifest.agent_modes) ? "pass" : "fail",
      detail: "Manifest publishes Probe, Trace, and Repair mode capabilities.",
    },
    {
      id: "artifact-contract",
      status: includesAll(
        manifest.artifacts.map((artifact) => artifact.name),
        [
          "manifest.json",
          "summary.json",
          "evidence.jsonl",
          "agent-tasks.jsonl",
          "agent-attempts.jsonl",
          "agent-adapter-support.json",
          "agent-adapter-scorecard.json",
          "agent-reviews.jsonl",
          "model-evaluations.jsonl",
          "run-events.jsonl",
        ],
      )
        ? "pass"
        : "fail",
      detail: "Manifest includes the minimum agent-readable artifact map.",
    },
    {
      id: "autonomous-gates",
      status:
        manifest.readiness.controlled_self_dogfood &&
        !manifest.readiness.autonomous_repair_default &&
        releaseGate.labels.supported_autonomous_repair === false
          ? "pass"
          : "fail",
      detail: "Controlled self-dogfooding is allowed while autonomous repair remains explicitly gated off.",
    },
    ...(input.module_check
      ? [
          {
            id: "module-boundaries" as const,
            status: input.module_check.status,
            detail:
              input.module_check.status === "pass"
                ? "Module boundary checks passed."
                : `Module checks failed: ${input.module_check.violations.join("; ")}`,
          },
        ]
      : []),
  ]

  return {
    status: checks.every((check) => check.status === "pass") ? "pass" : "fail",
    checks,
    next_required_for_autonomous: releaseGate.missing,
  }
}

function guideIncludesRequiredRules(guide: string | undefined) {
  if (!guide) return false
  return includesAll(
    [guide],
    [
      "bun run verify",
      "characterize -> patch -> test -> verify",
      "Do not enable autonomous repair by default",
      "local JSON tool gateway",
      "agent mcp-server",
      "agent mcp-conformance",
      "agent protocol-conformance",
      "agent adapter-scorecard",
      "supported read-only MCP stdio",
      "ACP bridge descriptor",
      "agent release-gate",
      "agent environments",
      "agent improve-target",
      "agent run-target",
      "agent run-campaign",
      "agent drilldown-campaign",
      "agent optimize-campaign",
      "agent plan-whole-app-campaign",
      "agent repair-context",
      "agent source-plan",
      "combined source/MCP/docs evidence layers",
      "bounded detective-work planning",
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
    ],
  )
}

function hasCompleteAgentModes(modes: AgentModeCapability[]) {
  return (
    modes.length === 3 &&
    modes.map((mode) => mode.id).join(",") === "probe,trace,repair" &&
    modes.every(
      (mode) => mode.primary_commands.length > 0 && mode.allowed_actions.length > 0 && mode.safety_notes.length > 0,
    ) &&
    modes.find((mode) => mode.id === "repair")?.reference_sources?.status === "supported-read-only"
  )
}

function includesAll(values: string[], expected: string[]) {
  return expected.every((item) => values.some((value) => value.includes(item)))
}

function deepEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}
