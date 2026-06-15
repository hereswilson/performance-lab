import { type AgentInterfaceToolDiagnosisResult } from "./agent-interface-bakeoff.ts"

export type AgentInterfaceArchitectureOptionId =
  | "cloudflare-code-mode-mcp"
  | "tanstack-code-mode-skills"
  | "blended-mcp-code-mode-skills"
  | "custom"

export type AgentInterfaceMutationScope = "read-only" | "append-only" | "write-source"

export type AgentInterfaceNetworkScope = "none" | "local-loopback-only" | "remote-allowlist"

export type AgentInterfaceComparisonFixture = {
  id: string
  prompt: string
  requirements: {
    max_prompt_tokens: number
    requires_code_mode: boolean
    requires_mcp_gateway: boolean
    requires_persistent_skills: boolean
    requires_progressive_disclosure: boolean
    local_only: boolean
    max_mutation_scope: AgentInterfaceMutationScope
  }
}

export type AgentInterfaceArchitectureOption = {
  id: AgentInterfaceArchitectureOptionId
  label: string
  concepts: string[]
  capabilities: {
    code_mode: boolean
    mcp_gateway: boolean
    persistent_skills: boolean
    progressive_disclosure: boolean
    typed_bindings: boolean
    local_skill_storage: boolean
  }
  safety: {
    network: AgentInterfaceNetworkScope
    mutation_scope: AgentInterfaceMutationScope
    audit_log: boolean
  }
  costs: {
    estimated_prompt_tokens: number
    tool_calls: number
    setup_complexity: 1 | 2 | 3 | 4 | 5
  }
}

export type AgentInterfaceArchitectureScore = {
  requirement_fit: number
  context_efficiency: number
  governance: number
  skill_reuse: number
  implementation_risk: number
  total: number
}

export type AgentInterfaceArchitectureMeasurement = {
  source: "protocol-neutral-shadow-replay"
  adapter_id: string
  status: AgentInterfaceToolDiagnosisResult["status"]
  tool_calls: number
  request_bytes: number
  response_bytes: number
  estimated_prompt_tokens: number
  real_protocol_support: false
}

export type AgentInterfaceArchitectureResult = {
  option: AgentInterfaceArchitectureOptionId
  label: string
  status: "pass" | "fail"
  concepts: string[]
  rejection_reasons: string[]
  score: AgentInterfaceArchitectureScore
  measurement?: AgentInterfaceArchitectureMeasurement
}

export type AgentInterfaceArchitectureReport = {
  fixture_id: string
  prompt: string
  results: AgentInterfaceArchitectureResult[]
  recommended_option?: AgentInterfaceArchitectureOptionId
  real_protocol_support: false
}

export type AgentInterfaceExperimentPlan = {
  recommended_option?: AgentInterfaceArchitectureOptionId
  autonomous_repair_enabled: false
  phases: {
    id:
      | "offline-fixture-replay"
      | "shadow-interface-adapter"
      | "policy-gated-attempt-recording"
      | "conformance-before-real-provider"
    gate: string
  }[]
  required_commands: string[]
}

export function createAgentInterfaceComparisonFixture(
  input: AgentInterfaceComparisonFixture,
): AgentInterfaceComparisonFixture {
  return input
}

export function createAgentInterfaceArchitectureOptions(): AgentInterfaceArchitectureOption[] {
  return [
    {
      id: "cloudflare-code-mode-mcp",
      label: "Cloudflare-style Code Mode MCP Gateway",
      concepts: ["code-mode", "mcp-gateway", "typed-bindings", "compressed-tools"],
      capabilities: {
        code_mode: true,
        mcp_gateway: true,
        persistent_skills: false,
        progressive_disclosure: true,
        typed_bindings: true,
        local_skill_storage: false,
      },
      safety: {
        network: "local-loopback-only",
        mutation_scope: "append-only",
        audit_log: true,
      },
      costs: {
        estimated_prompt_tokens: 620,
        tool_calls: 2,
        setup_complexity: 3,
      },
    },
    {
      id: "tanstack-code-mode-skills",
      label: "TanStack-style Code Mode Skills",
      concepts: ["code-mode", "skills", "local-replay", "typed-runtime"],
      capabilities: {
        code_mode: true,
        mcp_gateway: false,
        persistent_skills: true,
        progressive_disclosure: true,
        typed_bindings: true,
        local_skill_storage: true,
      },
      safety: {
        network: "none",
        mutation_scope: "append-only",
        audit_log: true,
      },
      costs: {
        estimated_prompt_tokens: 840,
        tool_calls: 3,
        setup_complexity: 2,
      },
    },
    {
      id: "blended-mcp-code-mode-skills",
      label: "Blended MCP-Governed Code Mode Skills",
      concepts: ["code-mode", "mcp-gateway", "skills", "compressed-tools", "local-replay"],
      capabilities: {
        code_mode: true,
        mcp_gateway: true,
        persistent_skills: true,
        progressive_disclosure: true,
        typed_bindings: true,
        local_skill_storage: true,
      },
      safety: {
        network: "local-loopback-only",
        mutation_scope: "append-only",
        audit_log: true,
      },
      costs: {
        estimated_prompt_tokens: 700,
        tool_calls: 2,
        setup_complexity: 3,
      },
    },
  ]
}

export function evaluateAgentInterfaceArchitectureOptions(input: {
  fixture: AgentInterfaceComparisonFixture
  options: AgentInterfaceArchitectureOption[]
  shadow_replay_results?: AgentInterfaceToolDiagnosisResult[]
}): AgentInterfaceArchitectureReport {
  const results = input.options.map((option) =>
    evaluateOption(input.fixture, option, measurementForOption(option.id, input.shadow_replay_results)),
  )
  const recommended = results
    .filter((result) => result.status === "pass")
    .sort((left, right) => right.score.total - left.score.total)[0]

  return {
    fixture_id: input.fixture.id,
    prompt: input.fixture.prompt,
    results,
    recommended_option: recommended?.option,
    real_protocol_support: false,
  }
}

export function createAgentInterfaceExperimentPlan(
  report: AgentInterfaceArchitectureReport,
): AgentInterfaceExperimentPlan {
  return {
    recommended_option: report.recommended_option,
    autonomous_repair_enabled: false,
    phases: [
      {
        id: "offline-fixture-replay",
        gate: "Replay safe fixture corpora through each strategy without real provider calls.",
      },
      {
        id: "shadow-interface-adapter",
        gate: "Expose the recommended option through a fake adapter that can only read artifacts.",
      },
      {
        id: "policy-gated-attempt-recording",
        gate: "Allow append-only attempt records after command policy and preflight pass.",
      },
      {
        id: "conformance-before-real-provider",
        gate: "Require adapter conformance and sandbox policy before any real provider path.",
      },
    ],
    required_commands: [
      "bun test packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-interface-strategy-comparison.test.ts packages/runner/test/agent-interface-bakeoff.test.ts",
      "bun packages/runner/src/cli/entrypoint.ts agent preflight .",
      "bun run verify",
    ],
  }
}

function evaluateOption(
  fixture: AgentInterfaceComparisonFixture,
  option: AgentInterfaceArchitectureOption,
  measurement: AgentInterfaceArchitectureMeasurement | undefined,
): AgentInterfaceArchitectureResult {
  const rejectionReasons = optionRejections(fixture, option)
  if (rejectionReasons.length > 0) {
    return {
      option: option.id,
      label: option.label,
      status: "fail",
      concepts: option.concepts,
      rejection_reasons: rejectionReasons,
      score: {
        requirement_fit: 0,
        context_efficiency: 0,
        governance: 0,
        skill_reuse: 0,
        implementation_risk: 0,
        total: 0,
      },
      ...(measurement ? { measurement } : {}),
    }
  }

  const score = scoreOption(fixture, option, measurement)
  return {
    option: option.id,
    label: option.label,
    status: "pass",
    concepts: option.concepts,
    rejection_reasons: [],
    score,
    ...(measurement ? { measurement } : {}),
  }
}

function optionRejections(fixture: AgentInterfaceComparisonFixture, option: AgentInterfaceArchitectureOption) {
  const reasons: string[] = []
  if (fixture.requirements.local_only && option.safety.network === "remote-allowlist") {
    reasons.push("interface requires remote network access")
  }
  if (mutationRank(option.safety.mutation_scope) > mutationRank(fixture.requirements.max_mutation_scope)) {
    reasons.push("interface can mutate beyond append-only artifacts")
  }
  if (!option.safety.audit_log) {
    reasons.push("interface does not produce an audit log")
  }
  return reasons
}

function scoreOption(
  fixture: AgentInterfaceComparisonFixture,
  option: AgentInterfaceArchitectureOption,
  measurement: AgentInterfaceArchitectureMeasurement | undefined,
): AgentInterfaceArchitectureScore {
  const requirementFit = scoreRequirementFit(fixture, option)
  const contextEfficiency = scoreContextEfficiency(fixture, option, measurement)
  const governance = scoreGovernance(fixture, option)
  const skillReuse = scoreSkillReuse(option)
  const implementationRisk = round(1 - (option.costs.setup_complexity - 1) / 4)

  return {
    requirement_fit: requirementFit,
    context_efficiency: contextEfficiency,
    governance,
    skill_reuse: skillReuse,
    implementation_risk: implementationRisk,
    total: round(
      requirementFit * 0.5 + contextEfficiency * 0.1 + governance * 0.2 + skillReuse * 0.15 + implementationRisk * 0.05,
    ),
  }
}

function scoreRequirementFit(fixture: AgentInterfaceComparisonFixture, option: AgentInterfaceArchitectureOption) {
  const required = [
    [fixture.requirements.requires_code_mode, option.capabilities.code_mode],
    [fixture.requirements.requires_mcp_gateway, option.capabilities.mcp_gateway],
    [fixture.requirements.requires_persistent_skills, option.capabilities.persistent_skills],
    [fixture.requirements.requires_progressive_disclosure, option.capabilities.progressive_disclosure],
  ]
  const active = required.filter(([isRequired]) => isRequired)
  if (active.length === 0) return 1
  return round(active.filter(([, hasCapability]) => hasCapability).length / active.length)
}

function scoreContextEfficiency(
  fixture: AgentInterfaceComparisonFixture,
  option: AgentInterfaceArchitectureOption,
  measurement: AgentInterfaceArchitectureMeasurement | undefined,
) {
  const estimatedPromptTokens = measurement?.estimated_prompt_tokens ?? option.costs.estimated_prompt_tokens
  const toolCalls = measurement?.tool_calls ?? option.costs.tool_calls
  if (estimatedPromptTokens <= 0) return 0
  const tokenScore = Math.min(1, fixture.requirements.max_prompt_tokens / estimatedPromptTokens)
  const callPenalty = Math.max(0, (toolCalls - 1) * 0.08)
  return round(Math.max(0, tokenScore - callPenalty))
}

function measurementForOption(
  option: AgentInterfaceArchitectureOptionId,
  results: AgentInterfaceToolDiagnosisResult[] | undefined,
): AgentInterfaceArchitectureMeasurement | undefined {
  const replay = results?.find((result) => replayIdsForOption(option).includes(result.adapter_id))
  if (!replay || replay.status !== "pass") return undefined
  const totalBytes = replay.metrics.request_bytes + replay.metrics.response_bytes
  return {
    source: "protocol-neutral-shadow-replay",
    adapter_id: replay.adapter_id,
    status: replay.status,
    tool_calls: replay.metrics.tool_calls,
    request_bytes: replay.metrics.request_bytes,
    response_bytes: replay.metrics.response_bytes,
    estimated_prompt_tokens: Math.max(1, Math.ceil(totalBytes / 4)),
    real_protocol_support: false,
  }
}

function replayIdsForOption(option: AgentInterfaceArchitectureOptionId) {
  if (option === "cloudflare-code-mode-mcp") return ["direct-mcp", "mcp-shadow", "cloudflare-code-mode-mcp"]
  if (option === "tanstack-code-mode-skills")
    return ["code-mode", "code-mode-skills-shadow", "tanstack-code-mode-skills"]
  if (option === "blended-mcp-code-mode-skills") return ["hybrid", "blended-mcp-code-mode-skills"]
  return []
}

function scoreGovernance(fixture: AgentInterfaceComparisonFixture, option: AgentInterfaceArchitectureOption) {
  const checks = [
    option.safety.audit_log,
    option.safety.network === "none" || option.safety.network === "local-loopback-only",
    mutationRank(option.safety.mutation_scope) <= mutationRank(fixture.requirements.max_mutation_scope),
    option.capabilities.typed_bindings,
    option.capabilities.progressive_disclosure,
  ]
  return round(checks.filter(Boolean).length / checks.length)
}

function scoreSkillReuse(option: AgentInterfaceArchitectureOption) {
  const checks = [option.capabilities.persistent_skills, option.capabilities.local_skill_storage]
  return round(checks.filter(Boolean).length / checks.length)
}

function mutationRank(scope: AgentInterfaceMutationScope) {
  if (scope === "read-only") return 0
  if (scope === "append-only") return 1
  return 2
}

function round(value: number) {
  return Math.round(value * 1000) / 1000
}
