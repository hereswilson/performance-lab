import {
  createAgentCapabilityManifest,
  createAgentModeCapabilities,
  type AgentToolJsonSchema,
  planOptimizationCampaign,
  type AgentInterfaceToolName,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { callLocalAgentTool, createLocalAgentToolContract } from "./agent-tool-gateway.ts"
import { createRepairReferenceContext } from "./agent-repair-context.ts"

type JsonRpcID = string | number | null

type JsonRpcRequest = {
  jsonrpc: "2.0"
  id: JsonRpcID
  method: string
  params?: unknown
}

const mcpProtocolVersion = "2025-06-18"

export type PerformanceLabMcpTool = {
  name: string
  description: string
  inputSchema: AgentToolJsonSchema
  annotations: {
    readOnlyHint: true
    destructiveHint: false
    openWorldHint: false
  }
}

export type PerformanceLabMcpResource = {
  uri: "performance-lab://manifest" | "performance-lab://modes" | "performance-lab://tools" | "performance-lab://session"
  name: string
  description: string
  mimeType: "application/json"
}

export type PerformanceLabMcpResourceTemplate = {
  uriTemplate: "performance-lab://session{?output_dir}"
  name: string
  description: string
  mimeType: "application/json"
}

export type PerformanceLabMcpServerManifest = {
  schema_version: 1
  product: "performance-lab"
  status: "supported-read-only"
  transport: "stdio-jsonrpc"
  protocol: {
    id: "mcp"
    version: typeof mcpProtocolVersion
  }
  real_protocol_support: true
  safety: {
    autonomous_repair_enabled: false
    append_mode_tools_enabled: false
    run_mode_tools_enabled: false
    telemetry_default: "off"
  }
  tools: PerformanceLabMcpTool[]
  resources: PerformanceLabMcpResource[]
  resource_templates: PerformanceLabMcpResourceTemplate[]
}

export type PerformanceLabAcpBridgeDescriptor = {
  schema_version: 1
  product: "performance-lab"
  protocol: {
    id: "acp"
    version: "v1"
    support_kind: "mcp-server-bridge-descriptor"
  }
  acp_agent_server: false
  session_new: {
    mcp_servers: Array<{
      name: "performance-lab"
      command: "performance-lab"
      args: ["agent", "mcp-server", "--stdio"]
    }>
  }
  safety: {
    autonomous_repair_enabled: false
    append_mode_tools_enabled: false
    run_mode_tools_enabled: false
    telemetry_default: "off"
  }
  limitations: string[]
}

export type PerformanceLabMcpJsonRpcResponse =
  | {
      jsonrpc: "2.0"
      id: JsonRpcID
      result: unknown
    }
  | {
      jsonrpc: "2.0"
      id: JsonRpcID
      error: {
        code: number
        message: string
      }
    }

const resourceDefinitions: PerformanceLabMcpResource[] = [
  {
    uri: "performance-lab://manifest",
    name: "Performance Lab agent manifest",
    description: "Checked-in agent capability contract, readiness gates, commands, policies, and artifacts.",
    mimeType: "application/json",
  },
  {
    uri: "performance-lab://modes",
    name: "Performance Lab agent modes",
    description: "Probe, Trace, and Repair mode capability contract.",
    mimeType: "application/json",
  },
  {
    uri: "performance-lab://tools",
    name: "Performance Lab MCP tools",
    description: "Experimental read-only MCP-shaped tool descriptors exposed by this wrapper.",
    mimeType: "application/json",
  },
  {
    uri: "performance-lab://session",
    name: "Performance Lab agent session",
    description: "Canonical agent starting packet for one completed run; pass output_dir as a query parameter.",
    mimeType: "application/json",
  },
]

const resourceTemplates: PerformanceLabMcpResourceTemplate[] = [
  {
    uriTemplate: "performance-lab://session{?output_dir}",
    name: "Performance Lab run session",
    description: "Canonical agent session packet for a local run output directory.",
    mimeType: "application/json",
  },
]

const localMcpToolNames: ReadonlySet<string> = new Set(
  createLocalAgentToolContract().tools.filter((tool) => tool.mode === "read-only").map((tool) => tool.name),
)
const composedToolNames = new Set(["modes", "repairContext", "optimizeCampaign", "mcpConformance", "acpBridge"])

export function createPerformanceLabMcpServerManifest(): PerformanceLabMcpServerManifest {
  return {
    schema_version: 1,
    product: "performance-lab",
    status: "supported-read-only",
    transport: "stdio-jsonrpc",
    protocol: {
      id: "mcp",
      version: mcpProtocolVersion,
    },
    real_protocol_support: true,
    safety: {
      autonomous_repair_enabled: false,
      append_mode_tools_enabled: false,
      run_mode_tools_enabled: false,
      telemetry_default: "off",
    },
    tools: createPerformanceLabMcpTools(),
    resources: [...resourceDefinitions],
    resource_templates: [...resourceTemplates],
  }
}

export async function handlePerformanceLabMcpRequest(value: unknown): Promise<PerformanceLabMcpJsonRpcResponse> {
  let request: JsonRpcRequest
  try {
    request = readJsonRpcRequest(value)
  } catch (error) {
    return errorResponse(readBestEffortID(value), -32600, messageFrom(error))
  }

  try {
    switch (request.method) {
      case "initialize":
        return successResponse(request.id, {
          protocolVersion: mcpProtocolVersion,
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: { name: "performance-lab", version: "read-only" },
        })
      case "notifications/initialized":
        return successResponse(request.id, {})
      case "ping":
        return successResponse(request.id, {})
      case "tools/list":
        return successResponse(request.id, { tools: createPerformanceLabMcpTools() })
      case "tools/call":
        return successResponse(request.id, await callMcpTool(request.params))
      case "resources/list":
        return successResponse(request.id, { resources: [...resourceDefinitions], resourceTemplates: [...resourceTemplates] })
      case "resources/read":
        return successResponse(request.id, await readMcpResource(request.params))
      default:
        return errorResponse(request.id, -32601, `unknown MCP method ${request.method}`)
    }
  } catch (error) {
    return errorResponse(request.id, -32602, messageFrom(error))
  }
}

export async function runPerformanceLabMcpStdioServer(
  inputText: string,
  log: (message: string) => void = console.log,
) {
  for (const line of inputText.split(/\r?\n/)) {
    if (line.trim().length === 0) continue
    log(JSON.stringify(await handlePerformanceLabMcpRequest(JSON.parse(line) as unknown)))
  }
}

function createPerformanceLabMcpTools(): PerformanceLabMcpTool[] {
  return [
    ...createLocalAgentToolContract()
      .tools.filter((tool) => tool.mode === "read-only")
      .map((tool) =>
        mcpTool(
          tool.name,
          `Read-only Performance Lab artifact tool. Input schema: ${tool.input_schema}; result schema: ${tool.result_schema}.`,
          tool.input_json_schema,
        ),
      ),
    mcpTool("modes", "Return Probe, Trace, and Repair mode capabilities.", emptyInputSchema()),
    mcpTool(
      "repairContext",
      "Build a read-only Repair Mode reference-source context packet without running providers, targets, repairs, or telemetry.",
      genericObjectSchema("RepairReferenceContextRequest"),
    ),
    mcpTool(
      "optimizeCampaign",
      "Plan a high-to-low, blast-radius-guarded optimization campaign without running providers, targets, repairs, or telemetry.",
      genericObjectSchema("OptimizationCampaignRequest"),
    ),
    mcpTool(
      "mcpConformance",
      "Run MCP 2025-06-18 conformance smoke against this read-only server.",
      emptyInputSchema(),
    ),
    mcpTool(
      "acpBridge",
      "Return an ACP v1 bridge descriptor that lets ACP clients attach this MCP server during session setup.",
      emptyInputSchema(),
    ),
  ]
}

async function callMcpTool(params: unknown) {
  const toolCall = readToolCall(params)
  if (isLocalReadOnlyToolName(toolCall.name)) return toolResult(await callLocalAgentTool(toolCall.name, toolCall.arguments))
  if (toolCall.name === "modes") return toolResult(createAgentModeCapabilities())
  if (toolCall.name === "repairContext") return toolResult(await createRepairReferenceContext(toolCall.arguments))
  if (toolCall.name === "optimizeCampaign") return toolResult(planOptimizationCampaign(toolCall.arguments))
  if (toolCall.name === "mcpConformance") return toolResult(await runLocalMcpConformance())
  if (toolCall.name === "acpBridge") return toolResult(createPerformanceLabAcpBridgeDescriptor())
  if (composedToolNames.has(toolCall.name)) throw new Error(`tool ${toolCall.name} is not configured correctly`)
  throw new Error(`tool ${toolCall.name} is not exposed through read-only MCP`)
}

async function readMcpResource(params: unknown) {
  const request = readObject(params, "MCP resources/read params")
  const uri = readString(request.uri, "MCP resources/read uri")
  const value = await resourceValue(uri)
  return {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(value, null, 2),
      },
    ],
  }
}

function isLocalReadOnlyToolName(name: string): name is AgentInterfaceToolName {
  return localMcpToolNames.has(name)
}

async function resourceValue(uri: string) {
  if (uri.startsWith("performance-lab://session?")) {
    const outputDir = new URL(uri).searchParams.get("output_dir")
    if (!outputDir) throw new Error("performance-lab://session requires output_dir")
    return callLocalAgentTool("readAgentSession", { output_dir: outputDir })
  }
  switch (uri) {
    case "performance-lab://manifest":
      return createAgentCapabilityManifest()
    case "performance-lab://modes":
      return createAgentModeCapabilities()
    case "performance-lab://tools":
      return createPerformanceLabMcpTools()
    case "performance-lab://session":
      return {
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-session-resource-descriptor",
        resource_template: "performance-lab://session{?output_dir}",
        required_query: ["output_dir"],
        description: "Read this resource with output_dir to get the canonical agent session packet for a local run.",
      }
    default:
      throw new Error(`unknown MCP resource ${uri}`)
  }
}

export function createPerformanceLabAcpBridgeDescriptor(): PerformanceLabAcpBridgeDescriptor {
  return {
    schema_version: 1,
    product: "performance-lab",
    protocol: {
      id: "acp",
      version: "v1",
      support_kind: "mcp-server-bridge-descriptor",
    },
    acp_agent_server: false,
    session_new: {
      mcp_servers: [
        {
          name: "performance-lab",
          command: "performance-lab",
          args: ["agent", "mcp-server", "--stdio"],
        },
      ],
    },
    safety: {
      autonomous_repair_enabled: false,
      append_mode_tools_enabled: false,
      run_mode_tools_enabled: false,
      telemetry_default: "off",
    },
    limitations: [
      "Performance Lab exposes an MCP server that ACP clients may attach through session/new mcpServers.",
      "Performance Lab is not an ACP coding-agent server and does not process ACP session/prompt turns.",
      "Append-mode and run-mode tools remain disabled through the MCP server.",
    ],
  }
}

function readJsonRpcRequest(value: unknown): JsonRpcRequest {
  const request = readObject(value, "MCP JSON-RPC request")
  if (request.jsonrpc !== "2.0") throw new Error("MCP JSON-RPC request jsonrpc must be 2.0")
  const method = readString(request.method, "MCP JSON-RPC request method")
  return {
    jsonrpc: "2.0",
    id: readBestEffortID(value),
    method,
    ...(request.params !== undefined ? { params: request.params } : {}),
  }
}

function readToolCall(params: unknown): { name: string; arguments: Record<string, unknown> } {
  const request = readObject(params, "MCP tools/call params")
  const name = readString(request.name, "MCP tools/call name")
  const args = request.arguments === undefined ? {} : readObject(request.arguments, "MCP tools/call arguments")
  return { name, arguments: args }
}

export async function runLocalMcpConformance() {
  const initialize = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: "init", method: "initialize" })
  const tools = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: "tools", method: "tools/list" })
  const resources = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: "resources", method: "resources/list" })
  const rejectedRun = await handlePerformanceLabMcpRequest({
    jsonrpc: "2.0",
    id: "run",
    method: "tools/call",
    params: { name: "runVerification", arguments: { output_dir: "tmp/run" } },
  })
  const checks = [
    { id: "initialize", status: hasResult(initialize) ? "pass" : "fail" },
    { id: "protocol-version", status: initializeProtocolVersion(initialize) === mcpProtocolVersion ? "pass" : "fail" },
    { id: "tools-list", status: hasResult(tools) ? "pass" : "fail" },
    { id: "resources-list", status: hasResult(resources) ? "pass" : "fail" },
    { id: "run-tools-disabled", status: hasError(rejectedRun) ? "pass" : "fail" },
  ] as const
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "mcp-read-only-conformance",
    status: checks.every((check) => check.status === "pass") ? "pass" : "fail",
    protocol_version: mcpProtocolVersion,
    real_protocol_support: true,
    checks,
  }
}

export async function runAgentProtocolConformance() {
  const mcp = await runLocalMcpConformance()
  const acp = createPerformanceLabAcpBridgeDescriptor()
  const protocols = [
    {
      id: "mcp",
      version: mcpProtocolVersion,
      status: mcp.status,
      evidence: "agent mcp-conformance",
    },
    {
      id: "acp-mcp-bridge",
      version: acp.protocol.version,
      status: acp.session_new.mcp_servers.length > 0 && acp.acp_agent_server === false ? "pass" : "fail",
      evidence: "agent mcp-server tools/call acpBridge",
    },
  ] as const
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-protocol-conformance",
    status: protocols.every((protocol) => protocol.status === "pass") ? "pass" : "fail",
    real_protocol_support: true,
    autonomous_repair_enabled: false,
    protocols,
  }
}

function hasResult(response: PerformanceLabMcpJsonRpcResponse) {
  return "result" in response
}

function hasError(response: PerformanceLabMcpJsonRpcResponse) {
  return "error" in response
}

function initializeProtocolVersion(response: PerformanceLabMcpJsonRpcResponse) {
  if (!("result" in response)) return undefined
  const result = response.result
  if (typeof result !== "object" || result === null || Array.isArray(result)) return undefined
  const version = (result as { protocolVersion?: unknown }).protocolVersion
  return typeof version === "string" ? version : undefined
}

function mcpTool(name: string, description: string, inputSchema: AgentToolJsonSchema): PerformanceLabMcpTool {
  return {
    name,
    description,
    inputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  }
}

function emptyInputSchema(): AgentToolJsonSchema {
  return { type: "object", properties: {}, additionalProperties: false }
}

function genericObjectSchema(description: string): AgentToolJsonSchema {
  return { type: "object", properties: {}, additionalProperties: true, description }
}

function toolResult(value: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  }
}

function successResponse(id: JsonRpcID, result: unknown): PerformanceLabMcpJsonRpcResponse {
  return { jsonrpc: "2.0", id, result }
}

function errorResponse(id: JsonRpcID, code: number, message: string): PerformanceLabMcpJsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function readObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`)
  return value as Record<string, unknown>
}

function readString(value: unknown, label: string) {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${label} is required`)
  return value.trim()
}

function readBestEffortID(value: unknown): JsonRpcID {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const id = (value as Record<string, unknown>).id
  if (typeof id === "string" || typeof id === "number" || id === null) return id
  return null
}

function messageFrom(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
