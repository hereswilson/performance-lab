import { access, readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { createJsonlArtifactStore } from "../infrastructure/jsonl-artifact-store.ts"
import {
  parseAgentTask,
  parseAgentRepairAttempt,
  parseEvidenceRecord,
  parseModelEvaluationArtifact,
  parseRunAssessmentArtifact,
  runArtifactCatalog,
  type RunnerArtifactRef,
} from "../contracts/index.ts"
import {
  createAgentInterfaceToolContract,
  createStaticAgentInterfaceToolRuntime,
  type AgentInterfaceToolContract,
  type AgentInterfaceToolInputMap,
  type AgentInterfaceToolName,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { parseRunSummary, type RunSummary } from "../core/run.ts"

type LocalAgentToolRequest = Record<string, unknown> & { output_dir: string }
type LocalAgentToolScriptRequest = {
  schema_version: 1
  output_dir: string
  max_mutation_scope: "read-only" | "append-only"
  calls: Array<{
    id?: string
    name: AgentInterfaceToolName
    request: Record<string, unknown>
  }>
}
export type LocalAgentToolScriptResult = {
  schema_version: 1
  output_dir: string
  real_protocol_support: false
  local_json_tool_gateway: "experimental"
  max_mutation_scope: "read-only" | "append-only"
  calls: Array<{
    id?: string
    name: AgentInterfaceToolName
    mode: "read-only" | "append-only"
    status: "pass"
    result: unknown
    request_bytes: number
    response_bytes: number
  }>
  metrics: {
    tool_calls: number
    request_bytes: number
    response_bytes: number
  }
}

export function createLocalAgentToolContract(): AgentInterfaceToolContract {
  return createAgentInterfaceToolContract()
}

export async function callLocalAgentTool(toolName: string, requestValue: unknown): Promise<unknown> {
  const definition = createLocalAgentToolContract().tools.find((tool) => tool.name === toolName)
  if (!definition) throw new Error(`unknown local agent tool ${toolName}`)
  if (definition.mode === "run") throw new Error("run-mode tools are disabled in the local JSON agent gateway")

  const request = readLocalAgentToolRequest(requestValue)
  if (definition.mode === "append-only") return appendOnlyTool(toolName as AgentInterfaceToolName, request)
  return readOnlyTool(toolName as AgentInterfaceToolName, request)
}

export async function callLocalAgentToolScript(requestValue: unknown): Promise<LocalAgentToolScriptResult> {
  const request = readLocalAgentToolScriptRequest(requestValue)
  const definitions = createLocalAgentToolContract().tools
  const calls = request.calls.map((call) => {
    const definition = definitions.find((tool) => tool.name === call.name)
    if (!definition) throw new Error(`unknown local agent tool ${call.name}`)
    if (definition.mode === "run") throw new Error("run-mode tools are disabled in the local JSON agent gateway")
    if (definition.mode === "append-only" && request.max_mutation_scope === "read-only") {
      throw new Error("local agent tool script exceeds read-only mutation scope")
    }
    if (definition.mode === "append-only") parseAgentRepairAttempt(call.request.attempt)
    return { call, definition }
  })
  if (calls.some(({ definition }) => definition.mode === "append-only")) await readAgentRunContext(request.output_dir)

  const results: LocalAgentToolScriptResult["calls"] = []
  for (const { call, definition } of calls) {
    const toolRequest = { ...call.request, output_dir: request.output_dir }
    const result = await callLocalAgentTool(call.name, toolRequest)
    results.push({
      ...(call.id ? { id: call.id } : {}),
      name: call.name,
      mode: definition.mode as "read-only" | "append-only",
      status: "pass",
      result,
      request_bytes: byteSize(toolRequest),
      response_bytes: byteSize(result),
    })
  }

  return {
    schema_version: 1,
    output_dir: request.output_dir,
    real_protocol_support: false,
    local_json_tool_gateway: "experimental",
    max_mutation_scope: request.max_mutation_scope,
    calls: results,
    metrics: {
      tool_calls: results.length,
      request_bytes: sumBytes(results, "request_bytes"),
      response_bytes: sumBytes(results, "response_bytes"),
    },
  }
}

async function readOnlyTool(toolName: AgentInterfaceToolName, request: LocalAgentToolRequest) {
  switch (toolName) {
    case "listReadableArtifacts":
      return {
        output_dir: request.output_dir,
        artifacts: await readableArtifactRefs(request.output_dir),
      }
    case "listRuns":
    case "readRunContext":
    case "readEvidence":
    case "listAgentTasks":
    case "listAgentAttempts":
    case "listModelEvaluations":
    case "listRunEvents":
    case "readAgentSession":
    case "queryEvidence":
    case "assessRepairFeasibility":
    case "adviseCache":
    case "optimizeOutcomes":
    case "compareBaseline": {
      const runtime = createStaticAgentInterfaceToolRuntime(await readAgentRunContext(request.output_dir))
      return runtime.call(toolName, request as AgentInterfaceToolInputMap[typeof toolName])
    }
    case "appendAgentAttempt":
    case "startRepairAttempt":
    case "runVerification":
      throw new Error(`local agent tool ${toolName} is not read-only`)
  }
}

async function appendOnlyTool(toolName: AgentInterfaceToolName, request: LocalAgentToolRequest) {
  if (toolName !== "appendAgentAttempt") throw new Error(`local agent tool ${toolName} is not append-only`)
  const attempt = parseAgentRepairAttempt(request.attempt)
  await createJsonlArtifactStore(request.output_dir).appendAgentAttempt(attempt)
  return {
    appended: "agent-attempts.jsonl",
    output_dir: request.output_dir,
    attempt_id: attempt.id,
  }
}

async function readAgentRunContext(outputDir: string) {
  const store = createJsonlArtifactStore(outputDir)
  const [summary, evidence, agentTasks, agentAttempts, modelEvaluations, runEvents, assessments] = await Promise.all([
    readSummary(outputDir),
    store.readEvidence(),
    store.readAgentTasks(),
    store.readAgentAttempts(),
    store.readModelEvaluations(),
    store.readRunEvents().catch((error) => {
      if ((error as { code?: string }).code === "ENOENT") return []
      throw error
    }),
    readOptionalJson(join(outputDir, "assessments.json"), parseRunAssessmentArtifact),
  ])
  return {
    output_dir: outputDir,
    summary,
    evidence: evidence.map(parseEvidenceRecord),
    agent_tasks: agentTasks.map(parseAgentTask),
    agent_attempts: agentAttempts.map(parseAgentRepairAttempt),
    model_evaluations: modelEvaluations.map(parseModelEvaluationArtifact),
    ...(assessments ? { assessments } : {}),
    run_events: runEvents,
  }
}

async function readSummary(outputDir: string): Promise<RunSummary> {
  return parseRunSummary(JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8")) as unknown)
}

async function readOptionalJson<A>(path: string, parse: (value: unknown) => A): Promise<A | undefined> {
  try {
    return parse(JSON.parse(await readFile(path, "utf8")) as unknown)
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined
    throw error
  }
}

function readLocalAgentToolRequest(value: unknown): LocalAgentToolRequest {
  if (!isObject(value)) throw new Error("invalid local agent tool request: request must be an object")
  if (typeof value.output_dir !== "string" || value.output_dir.trim().length === 0) {
    throw new Error("invalid local agent tool request: output_dir is required")
  }
  return { ...value, output_dir: resolve(value.output_dir) }
}

function readLocalAgentToolScriptRequest(value: unknown): LocalAgentToolScriptRequest {
  if (!isObject(value)) throw new Error("invalid local agent tool script request: request must be an object")
  assertKnownScriptFields(value)
  if (value.schema_version !== 1) throw new Error("invalid local agent tool script request: schema_version must be 1")
  if (typeof value.output_dir !== "string" || value.output_dir.trim().length === 0) {
    throw new Error("invalid local agent tool script request: output_dir is required")
  }
  const maxMutationScope = readMaxMutationScope(value.max_mutation_scope)
  if (!Array.isArray(value.calls) || value.calls.length === 0) {
    throw new Error("invalid local agent tool script request: calls must be a non-empty array")
  }
  return {
    schema_version: 1,
    output_dir: resolve(value.output_dir),
    max_mutation_scope: maxMutationScope,
    calls: value.calls.map(readScriptCall),
  }
}

function readScriptCall(value: unknown, index: number): LocalAgentToolScriptRequest["calls"][number] {
  if (!isObject(value)) throw new Error(`invalid local agent tool script request: calls[${index}] must be an object`)
  assertKnownScriptCallFields(value, index)
  if (typeof value.name !== "string" || value.name.trim().length === 0) {
    throw new Error(`invalid local agent tool script request: calls[${index}].name is required`)
  }
  if (value.request !== undefined && !isObject(value.request)) {
    throw new Error(`invalid local agent tool script request: calls[${index}].request must be an object`)
  }
  if (isObject(value.request) && value.request.output_dir !== undefined) {
    throw new Error(`invalid local agent tool script request: calls[${index}].request must not override output_dir`)
  }
  return {
    ...(typeof value.id === "string" && value.id.trim().length > 0 ? { id: value.id.trim() } : {}),
    name: value.name.trim() as AgentInterfaceToolName,
    request: value.request ?? {},
  }
}

function readMaxMutationScope(value: unknown) {
  if (value === undefined || value === "read-only") return "read-only"
  if (value === "append-only") return "append-only"
  throw new Error("invalid local agent tool script request: max_mutation_scope must be read-only or append-only")
}

function assertKnownScriptFields(value: Record<string, unknown>) {
  const allowed = new Set(["schema_version", "output_dir", "max_mutation_scope", "calls"])
  for (const field of Object.keys(value)) {
    if (!allowed.has(field))
      throw new Error(`invalid local agent tool script request: unknown top-level field ${field}`)
  }
}

function assertKnownScriptCallFields(value: Record<string, unknown>, index: number) {
  const allowed = new Set(["id", "name", "request"])
  for (const field of Object.keys(value)) {
    if (!allowed.has(field)) {
      throw new Error(`invalid local agent tool script request: unknown field calls[${index}].${field}`)
    }
  }
}

async function readableArtifactRefs(outputDir: unknown): Promise<RunnerArtifactRef[]> {
  if (typeof outputDir !== "string") throw new Error("invalid local agent tool request: output_dir is required")
  const artifacts = runArtifactCatalog()
    .filter((artifact) => artifact.required)
    .filter((artifact) => artifact.share_policy !== "do-not-share-by-default")
  const optional = await optionalReadableArtifacts(outputDir)
  return [...artifacts, ...optional].map((artifact) => ({
    ...artifact,
    path: `${trimTrailingSlash(outputDir)}/${artifact.name}`,
  }))
}

async function optionalReadableArtifacts(outputDir: string) {
  const candidates = runArtifactCatalog().filter(
    (artifact) =>
      !artifact.required &&
      artifact.share_policy !== "do-not-share-by-default" &&
      ["assessments.json", "coverage-ledger.json", "diagnosis.json"].includes(artifact.name),
  )
  const available = []
  for (const artifact of candidates) {
    try {
      await access(join(outputDir, artifact.name))
      available.push(artifact)
    } catch {
      // Optional artifacts are omitted when absent so older run directories remain readable.
    }
  }
  return available
}

function trimTrailingSlash(path: string) {
  return path.replace(/[\\/]+$/, "")
}

function sumBytes(
  calls: Array<{ request_bytes: number; response_bytes: number }>,
  key: "request_bytes" | "response_bytes",
) {
  return calls.reduce((total, call) => total + call[key], 0)
}

function byteSize(value: unknown) {
  return JSON.stringify(value).length
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
