import { join } from "node:path"
import { type AgentTask } from "../contracts/index.ts"

export type AgentCodeModeToolScript = {
  schema_version: 1
  output_dir: string
  max_mutation_scope: "read-only"
  calls: Array<{
    id: string
    name: string
    request: Record<string, unknown>
  }>
}

export type AgentCodeModeArtifactRef = {
  name: string
  kind: string
  sensitivity: string
  share_policy: string
  path: string
  hydrate_with?: string
}

export type AgentCompatibilityProfile = {
  id:
    | "local-json-code-mode"
    | "mcp-read-only-client"
    | "filesystem-artifact-reader"
    | "stdout-json-cli"
    | "low-context-summary"
  status: "recommended" | "supported" | "experimental" | "fallback"
  required_capabilities: string[]
  context_shape: "tool-script-plus-refs" | "mcp-resources-plus-tools" | "artifact-files-plus-refs" | "stdout-json" | "summary-plus-refs"
  token_cost: "lowest" | "low" | "medium"
  mutation_scope: "read-only" | "external-source-control-gated"
  entrypoint: string[]
  limitations: string[]
}

export type AgentCodeModePacket = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-code-mode-handoff"
  output_dir: string
  status: "ready"
  transport: {
    command: string[]
    local_json_gateway: "experimental"
    real_protocol_support: false
  }
  token_strategy: {
    primary_goal: "minimize-prompt-tokens-with-progressive-disclosure"
    artifact_contents: "refs-first"
    max_initial_tool_calls: number
    max_inline_artifacts: 0
    hydrate_details_with_followup_tools: true
  }
  safety: {
    max_mutation_scope: "read-only"
    provider_execution: false
    target_execution: false
    source_mutation: false
    telemetry_export: false
    autonomous_repair_enabled: false
  }
  progressive_disclosure: Array<{
    id: "start-with-summary" | "hydrate-selected-finding" | "inspect-bounded-task" | "compare-baseline" | "plan-source-context"
    tool?: string
    reason: string
  }>
  source_context_strategy: {
    preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"]
    source_acquisition: "plan-only-until-explicitly-requested"
    mcp_documentation: "declared-context-only"
    documentation: "declared-context-only"
    detective_work: "planned-only-requires-explicit-followup"
  }
  recommended_profile: AgentCompatibilityProfile["id"]
  agent_compatibility_profiles: AgentCompatibilityProfile[]
  artifact_refs: AgentCodeModeArtifactRef[]
  read_only_tool_script: AgentCodeModeToolScript
  task_context?: {
    finding_id: string
    allowed_paths: string[]
    required_tests: string[]
    mutation_scope: "source-control-gated-after-characterization"
  }
}

export function createAgentCodeModePacket(input: {
  output_dir: string
  read_only_tool_script: AgentCodeModeToolScript
  artifact_refs?: Array<{
    name: string
    kind: string
    sensitivity: string
    share_policy: string
    path: string
  }>
  task?: AgentTask
}): AgentCodeModePacket {
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-code-mode-handoff",
    output_dir: input.output_dir,
    status: "ready",
    transport: {
      command: ["performance-lab", "agent", "call-tools", "<code-mode-script-json-file>"],
      local_json_gateway: "experimental",
      real_protocol_support: false,
    },
    token_strategy: {
      primary_goal: "minimize-prompt-tokens-with-progressive-disclosure",
      artifact_contents: "refs-first",
      max_initial_tool_calls: input.read_only_tool_script.calls.length,
      max_inline_artifacts: 0,
      hydrate_details_with_followup_tools: true,
    },
    safety: {
      max_mutation_scope: "read-only",
      provider_execution: false,
      target_execution: false,
      source_mutation: false,
      telemetry_export: false,
      autonomous_repair_enabled: false,
    },
    progressive_disclosure: [
      {
        id: "start-with-summary",
        tool: "listRuns",
        reason: "Start with the compact run summary and finding counts.",
      },
      {
        id: "hydrate-selected-finding",
        tool: "readEvidence",
        reason: "Read only the selected finding evidence before considering broader context.",
      },
      {
        id: "inspect-bounded-task",
        tool: "listAgentTasks",
        reason: "Use the task artifact for allowed paths, required tests, command policy, and rollback criteria.",
      },
      {
        id: "compare-baseline",
        tool: "compareBaseline",
        reason: "Check the global performance tradeoff before optimizing one local metric.",
      },
      {
        id: "plan-source-context",
        reason: "Use source-plan or repair-context only after run artifacts show why deeper context is needed.",
      },
    ],
    source_context_strategy: {
      preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
      source_acquisition: "plan-only-until-explicitly-requested",
      mcp_documentation: "declared-context-only",
      documentation: "declared-context-only",
      detective_work: "planned-only-requires-explicit-followup",
    },
    recommended_profile: "local-json-code-mode",
    agent_compatibility_profiles: agentCompatibilityProfiles(input.output_dir),
    artifact_refs: (input.artifact_refs ?? defaultArtifactRefs(input.output_dir)).map(withHydrationTool),
    read_only_tool_script: input.read_only_tool_script,
    ...(input.task
      ? {
          task_context: {
            finding_id: input.task.finding_id,
            allowed_paths: [...input.task.allowed_paths],
            required_tests: [...input.task.required_tests],
            mutation_scope: "source-control-gated-after-characterization" as const,
          },
        }
      : {}),
  }
}

function agentCompatibilityProfiles(outputDir: string): AgentCompatibilityProfile[] {
  return [
    {
      id: "local-json-code-mode",
      status: "recommended",
      required_capabilities: ["local process execution", "JSON parsing"],
      context_shape: "tool-script-plus-refs",
      token_cost: "low",
      mutation_scope: "read-only",
      entrypoint: ["performance-lab", "agent", "call-tools", "<code-mode-script-json-file>"],
      limitations: ["requires the agent host to execute the local CLI command"],
    },
    {
      id: "mcp-read-only-client",
      status: "experimental",
      required_capabilities: ["MCP resources", "MCP read-only tools"],
      context_shape: "mcp-resources-plus-tools",
      token_cost: "low",
      mutation_scope: "read-only",
      entrypoint: ["performance-lab", "agent", "mcp-server", "--stdio"],
      limitations: ["local MCP wrapper remains experimental and does not provide real run-mode tools"],
    },
    {
      id: "filesystem-artifact-reader",
      status: "supported",
      required_capabilities: ["local file read"],
      context_shape: "artifact-files-plus-refs",
      token_cost: "medium",
      mutation_scope: "read-only",
      entrypoint: [outputDir],
      limitations: ["agent must apply artifact sensitivity rules and avoid reading high-sensitivity artifacts by default"],
    },
    {
      id: "stdout-json-cli",
      status: "supported",
      required_capabilities: ["local process execution", "stdout JSON parsing"],
      context_shape: "stdout-json",
      token_cost: "medium",
      mutation_scope: "read-only",
      entrypoint: ["performance-lab", "agent", "orient", outputDir],
      limitations: ["less efficient than call-tools because the agent may need multiple CLI invocations"],
    },
    {
      id: "low-context-summary",
      status: "fallback",
      required_capabilities: ["plain text or compact JSON reading"],
      context_shape: "summary-plus-refs",
      token_cost: "lowest",
      mutation_scope: "read-only",
      entrypoint: ["performance-lab", "agent", "summary", outputDir],
      limitations: ["only enough context to choose the next hydration step; not enough for repair planning"],
    },
  ]
}

function defaultArtifactRefs(outputDir: string): Array<Omit<AgentCodeModeArtifactRef, "hydrate_with">> {
  return [
    ref(outputDir, "summary.json", "json", "medium", "review-before-sharing"),
    ref(outputDir, "run-events.jsonl", "jsonl", "medium", "review-before-sharing"),
    ref(outputDir, "evidence.jsonl", "jsonl", "medium", "review-before-sharing"),
    ref(outputDir, "assessments.json", "json", "medium", "review-before-sharing"),
    ref(outputDir, "agent-tasks.jsonl", "jsonl", "medium", "review-before-sharing"),
    ref(outputDir, "agent-attempts.jsonl", "jsonl", "medium", "review-before-sharing"),
    ref(outputDir, "model-evaluations.jsonl", "jsonl", "medium", "review-before-sharing"),
  ]
}

function ref(
  outputDir: string,
  name: string,
  kind: string,
  sensitivity: string,
  sharePolicy: string,
): Omit<AgentCodeModeArtifactRef, "hydrate_with"> {
  return {
    name,
    kind,
    sensitivity,
    share_policy: sharePolicy,
    path: join(outputDir, name),
  }
}

function withHydrationTool(
  artifact: Omit<AgentCodeModeArtifactRef, "hydrate_with"> | AgentCodeModeArtifactRef,
): AgentCodeModeArtifactRef {
  const hydrateWith = hydrateToolForArtifact(artifact.name)
  return hydrateWith ? { ...artifact, hydrate_with: hydrateWith } : { ...artifact }
}

function hydrateToolForArtifact(name: string) {
  if (name === "summary.json") return "listRuns"
  if (name === "run-events.jsonl") return "listRunEvents"
  if (name === "evidence.jsonl") return "readEvidence"
  if (name === "assessments.json") return "readRunContext"
  if (name === "agent-tasks.jsonl") return "listAgentTasks"
  if (name === "agent-attempts.jsonl") return "listAgentAttempts"
  if (name === "model-evaluations.jsonl") return "listModelEvaluations"
  return undefined
}
