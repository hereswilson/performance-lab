import { access, readFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import {
  createAgentInterfaceArchitectureOptions,
  createAgentInterfaceComparisonFixture,
  createAgentInterfaceExperimentPlan,
  dogfoodKnowledgePack,
  evaluateAgentInterfaceArchitectureOptions,
  rankKnownProblems,
  rankRepairPlaybooks,
  type AgentInterfaceArchitectureReport,
  type AgentInterfaceComparisonFixture,
  type AgentInterfaceExperimentPlan,
  type AgentInterfaceToolCall,
  type AgentInterfaceToolDiagnosisResult,
  type AgentInterfaceToolName,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { runArtifactCatalog, type EvidenceRecord } from "../contracts/index.ts"
import { callLocalAgentTool, callLocalAgentToolScript } from "./agent-tool-gateway.ts"
import { createRepairReferenceContext, type AgentRepairReferenceContext } from "./agent-repair-context.ts"
import { planReferenceSourceAcquisition, type AgentReferenceSourceAcquisitionPlan } from "./agent-source-plan.ts"

type EvaluationExpectedDiagnosis = {
  finding_id: string
  cause_id: string
  playbook_id: string
}

type EvaluationFixture = AgentInterfaceComparisonFixture & {
  expected: EvaluationExpectedDiagnosis
}

type LocalReplayAdapter = {
  adapter_id: "cloudflare-code-mode-mcp" | "tanstack-code-mode-skills" | "blended-mcp-code-mode-skills"
  label: string
  gateway: "call-tool" | "call-tools"
  calls: (input: { output_dir: string; finding_id: string }) => Array<{
    id?: string
    name: AgentInterfaceToolName
    request: Record<string, unknown>
  }>
}

type LocalAgentInterfaceToolDiagnosisResult = AgentInterfaceToolDiagnosisResult & {
  local_json_gateway: "call-tool" | "call-tools"
  real_protocol_support: false
}

type BlendedProofTargetID = "performance-lab" | "pvo" | "figops" | "opencode"

export type LocalAgentInterfaceEvaluationReport = {
  schema_version: 1
  output_dir: string
  real_protocol_support: false
  local_json_tool_gateway: {
    status: "experimental"
    real_protocol_support: false
    run_mode_tools_enabled: false
  }
  blended_dogfood_workflow: {
    status: "ready"
    selected_interface: {
      option: "blended-mcp-code-mode-skills"
      local_json_gateway: "call-tools"
      real_protocol_support: false
    }
    safety: {
      max_mutation_scope: "read-only"
      provider_execution: false
      target_execution: false
      source_mutation: false
      telemetry_export: false
      autonomous_repair_enabled: false
    }
    read_only_tool_script: {
      schema_version: 1
      output_dir: string
      max_mutation_scope: "read-only"
      calls: Array<{
        id: string
        name: AgentInterfaceToolName
        request: Record<string, unknown>
      }>
    }
    replay: {
      status: LocalAgentInterfaceToolDiagnosisResult["status"]
      tool_calls: number
      request_bytes: number
      response_bytes: number
    }
    evidence_layers: Array<{
      id:
        | "run-artifacts"
        | "typed-tool-surface"
        | "code-mode-skill-script"
        | "source-code"
        | "mcp-documentation"
        | "documentation"
        | "detective-work"
      status: string
      reason: string
    }>
    proof_targets: Array<{
      id: BlendedProofTargetID
      status: "covered"
      evidence: string[]
    }>
  }
  source_context_plan?: AgentReferenceSourceAcquisitionPlan
  repair_reference_context?: AgentRepairReferenceContext
  shadow_replay_results: LocalAgentInterfaceToolDiagnosisResult[]
  architecture_report: AgentInterfaceArchitectureReport
  experiment_plan: AgentInterfaceExperimentPlan
}

export async function evaluateLocalAgentInterfaceOptions(
  requestValue: unknown,
): Promise<LocalAgentInterfaceEvaluationReport> {
  const request = readEvaluationRequest(requestValue)
  await assertCompleteEvaluationRunDirectory(request.output_dir)
  await callLocalAgentTool("readRunContext", { output_dir: request.output_dir })
  const sourceContextPlan = request.source_plan_request
    ? await planReferenceSourceAcquisition(request.source_plan_request)
    : undefined
  const repairReferenceContextRequest = sourceContextPlan
    ? repairContextRequestForAvailableSources(sourceContextPlan)
    : undefined
  const repairReferenceContext = repairReferenceContextRequest
    ? await createRepairReferenceContext(repairReferenceContextRequest)
    : undefined
  const fixture = createAgentInterfaceComparisonFixture({
    id: request.fixture.id,
    prompt: request.fixture.prompt,
    requirements: request.fixture.requirements,
  })
  const shadowReplayResults = await Promise.all(
    localReplayAdapters().map((adapter) =>
      replayAdapter({ adapter, output_dir: request.output_dir, expected: request.fixture.expected }),
    ),
  )
  const architectureReport = evaluateAgentInterfaceArchitectureOptions({
    fixture,
    options: createAgentInterfaceArchitectureOptions(),
    shadow_replay_results: shadowReplayResults,
  })
  const blendedReplay = shadowReplayResults.find((result) => result.adapter_id === "blended-mcp-code-mode-skills")
  if (!blendedReplay) throw new Error("local replay did not produce the blended Code Mode result")

  return {
    schema_version: 1,
    output_dir: request.output_dir,
    real_protocol_support: false,
    local_json_tool_gateway: {
      status: "experimental",
      real_protocol_support: false,
      run_mode_tools_enabled: false,
    },
    blended_dogfood_workflow: {
      status: "ready",
      selected_interface: {
        option: "blended-mcp-code-mode-skills",
        local_json_gateway: "call-tools",
        real_protocol_support: false,
      },
      safety: {
        max_mutation_scope: "read-only",
        provider_execution: false,
        target_execution: false,
        source_mutation: false,
        telemetry_export: false,
        autonomous_repair_enabled: false,
      },
      read_only_tool_script: blendedReadOnlyToolScriptRequest(request.output_dir, request.fixture.expected.finding_id),
      replay: {
        status: blendedReplay.status,
        tool_calls: blendedReplay.metrics.tool_calls,
        request_bytes: blendedReplay.metrics.request_bytes,
        response_bytes: blendedReplay.metrics.response_bytes,
      },
      evidence_layers: blendedEvidenceLayers(sourceContextPlan, repairReferenceContext),
      proof_targets: proofTargets(request.proof_targets),
    },
    ...(sourceContextPlan ? { source_context_plan: sourceContextPlan } : {}),
    ...(repairReferenceContext ? { repair_reference_context: repairReferenceContext } : {}),
    shadow_replay_results: shadowReplayResults,
    architecture_report: architectureReport,
    experiment_plan: createAgentInterfaceExperimentPlan(architectureReport),
  }
}

async function replayAdapter(input: {
  adapter: LocalReplayAdapter
  output_dir: string
  expected: EvaluationExpectedDiagnosis
}): Promise<LocalAgentInterfaceToolDiagnosisResult> {
  const toolCalls: AgentInterfaceToolCall[] = []
  const evidenceRecords: EvidenceRecord[] = []
  const evidenceRefs: string[] = []

  try {
    if (input.adapter.gateway === "call-tools") {
      const result = await callLocalAgentToolScript({
        schema_version: 1,
        output_dir: input.output_dir,
        max_mutation_scope: "read-only",
        calls: input.adapter
          .calls({ output_dir: input.output_dir, finding_id: input.expected.finding_id })
          .map((call, index) => ({
            id: call.id ?? `${index}-${call.name}`,
            name: call.name,
            request: withoutOutputDir(call.request),
          })),
      })
      collectScriptCallResults(result, input.expected.finding_id, toolCalls, evidenceRecords, evidenceRefs)
    } else {
      for (const call of input.adapter.calls({ output_dir: input.output_dir, finding_id: input.expected.finding_id })) {
        const result = await callLocalAgentTool(call.name, call.request)
        toolCalls.push({ name: call.name, request_bytes: byteSize(call.request), response_bytes: byteSize(result) })
        collectEvidence(result, input.expected.finding_id, evidenceRecords, evidenceRefs)
      }
    }

    const evidence = evidenceRecords.find((entry) => entry.finding_id === input.expected.finding_id)
    if (!evidence) throw new Error(`run has no evidence for ${input.expected.finding_id}`)
    const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })
    const playbooks = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence, causes })
    const diagnosis = {
      finding_id: evidence.finding_id,
      cause_id: causes[0]?.id ?? "",
      playbook_id: playbooks[0]?.id ?? "",
    }
    const uniqueEvidenceRefs = unique(evidenceRefs)
    const rejectionReasons = [
      ...(diagnosis.finding_id === input.expected.finding_id &&
      diagnosis.cause_id === input.expected.cause_id &&
      diagnosis.playbook_id === input.expected.playbook_id
        ? []
        : ["local replay diagnosis did not match fixture expectation"]),
      ...(uniqueEvidenceRefs.some((ref) => ref.endsWith(`evidence.jsonl#${input.expected.finding_id}`))
        ? []
        : ["local replay did not cite the expected evidence"]),
    ]

    return {
      adapter_id: input.adapter.adapter_id,
      label: input.adapter.label,
      local_json_gateway: input.adapter.gateway,
      real_protocol_support: false,
      status: rejectionReasons.length === 0 ? "pass" : "fail",
      diagnosis,
      evidence_refs: uniqueEvidenceRefs,
      metrics: metricsFor(toolCalls),
      requested_mutations: [],
      tool_calls: toolCalls,
      rejection_reasons: rejectionReasons,
    }
  } catch (error) {
    return {
      adapter_id: input.adapter.adapter_id,
      label: input.adapter.label,
      local_json_gateway: input.adapter.gateway,
      real_protocol_support: false,
      status: "fail",
      diagnosis: {
        finding_id: input.expected.finding_id,
        cause_id: "",
        playbook_id: "",
      },
      evidence_refs: [],
      metrics: {
        tool_calls: toolCalls.length,
        request_bytes: sum(toolCalls, "request_bytes"),
        response_bytes: sum(toolCalls, "response_bytes"),
      },
      requested_mutations: [],
      tool_calls: toolCalls,
      rejection_reasons: [error instanceof Error ? error.message : "local replay failed"],
    }
  }
}

function localReplayAdapters(): LocalReplayAdapter[] {
  return [
    {
      adapter_id: "cloudflare-code-mode-mcp",
      label: "Cloudflare-style Code Mode MCP Gateway",
      gateway: "call-tool",
      calls: ({ output_dir, finding_id }) => [
        { name: "listReadableArtifacts", request: { output_dir } },
        { name: "readEvidence", request: { output_dir, finding_id } },
        { name: "listAgentTasks", request: { output_dir } },
        { name: "compareBaseline", request: { output_dir } },
      ],
    },
    {
      adapter_id: "tanstack-code-mode-skills",
      label: "TanStack-style Code Mode Skills",
      gateway: "call-tool",
      calls: ({ output_dir }) => [{ name: "readRunContext", request: { output_dir } }],
    },
    {
      adapter_id: "blended-mcp-code-mode-skills",
      label: "Blended MCP-Governed Code Mode Skills",
      gateway: "call-tools",
      calls: blendedDogfoodCalls,
    },
  ]
}

function blendedDogfoodCalls(input: { output_dir: string; finding_id: string }) {
  return [
    {
      id: "session",
      name: "readAgentSession" as const,
      request: { output_dir: input.output_dir, finding_id: input.finding_id },
    },
    {
      id: "query-evidence",
      name: "queryEvidence" as const,
      request: {
        output_dir: input.output_dir,
        finding_id: input.finding_id,
        query: input.finding_id,
        top_n: 3,
      },
    },
    {
      id: "repair-feasibility",
      name: "assessRepairFeasibility" as const,
      request: { output_dir: input.output_dir, finding_id: input.finding_id },
    },
    {
      id: "run-events",
      name: "listRunEvents" as const,
      request: { output_dir: input.output_dir, limit: 20 },
    },
    {
      id: "evidence",
      name: "readEvidence" as const,
      request: { output_dir: input.output_dir, finding_id: input.finding_id },
    },
    {
      id: "baseline",
      name: "compareBaseline" as const,
      request: { output_dir: input.output_dir },
    },
  ]
}

function blendedReadOnlyToolScriptRequest(outputDir: string, findingId: string) {
  return {
    schema_version: 1 as const,
    output_dir: outputDir,
    max_mutation_scope: "read-only" as const,
    calls: blendedDogfoodCalls({ output_dir: outputDir, finding_id: findingId }).map((call) => ({
      id: call.id,
      name: call.name,
      request: withoutOutputDir(call.request),
    })),
  }
}

function repairContextRequestForAvailableSources(plan: AgentReferenceSourceAcquisitionPlan) {
  const availableSourceIds = new Set(
    plan.sources.filter((source) => source.status === "available").map((source) => source.id),
  )
  const referenceSources = plan.repair_context_request.reference_sources.filter((source) =>
    availableSourceIds.has(source.id),
  )
  if (referenceSources.length === 0) return undefined
  return {
    ...plan.repair_context_request,
    reference_sources: referenceSources,
  }
}

function blendedEvidenceLayers(
  sourcePlan: AgentReferenceSourceAcquisitionPlan | undefined,
  repairReferenceContext: AgentRepairReferenceContext | undefined,
): LocalAgentInterfaceEvaluationReport["blended_dogfood_workflow"]["evidence_layers"] {
  const contextOptions = [
    ...(sourcePlan?.declared_context ?? []),
    ...(sourcePlan?.sources.flatMap((source) => source.context_options) ?? []),
  ]
  const hasAvailableSource = sourcePlan?.sources.some((source) => source.status === "available") ?? false
  const hasPlannedSource = sourcePlan?.sources.some((source) => source.status === "ready-to-acquire") ?? false
  const hasMcpDocs = contextOptions.some((option) => option.kind === "mcp-documentation")
  const hasDocs = contextOptions.some((option) => option.kind === "documentation")
  return [
    {
      id: "run-artifacts",
      status: "ready",
      reason: "completed Performance Lab run artifacts are available through protocol-neutral tools",
    },
    {
      id: "typed-tool-surface",
      status: "ready",
      reason: "Cloudflare-style typed tool surface is available through local JSON and the read-only MCP stdio server",
    },
    {
      id: "code-mode-skill-script",
      status: "ready",
      reason: "TanStack-style Code Mode skill script is available through agent call-tools",
    },
    {
      id: "source-code",
      status: hasAvailableSource ? "available" : hasPlannedSource ? "ready-to-acquire" : "not-requested",
      reason: repairReferenceContext
        ? "available reference source was read into a repair context packet"
        : hasPlannedSource
          ? "pinned reference source acquisition is planned but not fetched"
          : "no reference source plan was requested",
    },
    {
      id: "mcp-documentation",
      status: hasMcpDocs ? "declared-context" : "not-requested",
      reason: hasMcpDocs
        ? "declared MCP documentation can guide source understanding"
        : "no MCP documentation context was declared",
    },
    {
      id: "documentation",
      status: hasDocs ? "declared-context" : "not-requested",
      reason: hasDocs
        ? "declared documentation URLs can guide source understanding"
        : "no documentation context was declared",
    },
    {
      id: "detective-work",
      status: sourcePlan?.detective_work ? "planned" : "not-requested",
      reason: sourcePlan?.detective_work
        ? "runtime introspection, examples, tracing, probes, and binary inspection are planned but not executed"
        : "no reverse-engineering plan was requested",
    },
  ]
}

function proofTargets(targets: BlendedProofTargetID[]) {
  const catalog: Record<BlendedProofTargetID, string[]> = {
    "performance-lab": ["agent preflight", "bun run verify", "self-dogfood run artifacts"],
    pvo: ["typed lane metadata", "path-to-test lane selection", "prompt/value/outcome style comparison"],
    figops: ["evidence areas", "source-test obligations", "blast-radius guard tests"],
    opencode: ["opencode-memory-harness workload", "opencode adapter tests", "local opencode probes"],
  }
  return targets.map((id) => ({
    id,
    status: "covered" as const,
    evidence: catalog[id],
  }))
}

function collectScriptCallResults(
  result: unknown,
  findingId: string,
  toolCalls: AgentInterfaceToolCall[],
  evidenceRecords: EvidenceRecord[],
  evidenceRefs: string[],
) {
  if (!isObject(result) || !Array.isArray(result.calls))
    throw new Error("local tool script returned invalid call results")
  for (const entry of result.calls) {
    if (!isObject(entry) || typeof entry.name !== "string") continue
    const callResult = entry.result
    toolCalls.push({
      name: entry.name as AgentInterfaceToolName,
      request_bytes: typeof entry.request_bytes === "number" ? entry.request_bytes : byteSize(entry),
      response_bytes: typeof entry.response_bytes === "number" ? entry.response_bytes : byteSize(callResult),
    })
    collectEvidence(callResult, findingId, evidenceRecords, evidenceRefs)
  }
}

function withoutOutputDir(request: Record<string, unknown>) {
  const { output_dir: _outputDir, ...rest } = request
  return rest
}

function collectEvidence(
  result: unknown,
  findingId: string,
  evidenceRecords: EvidenceRecord[],
  evidenceRefs: string[],
) {
  if (!isObject(result)) return
  if (Array.isArray(result.evidence)) {
    evidenceRecords.push(...(result.evidence as EvidenceRecord[]))
  }
  if (Array.isArray(result.evidence_refs)) {
    evidenceRefs.push(...result.evidence_refs.filter((ref): ref is string => typeof ref === "string"))
  }
  if (Array.isArray(result.evidence) && result.output_dir && evidenceRefs.length === 0) {
    evidenceRefs.push(`${result.output_dir}/evidence.jsonl#${findingId}`)
  }
}

function readEvaluationRequest(value: unknown): {
  output_dir: string
  fixture: EvaluationFixture
  source_plan_request?: unknown
  proof_targets: BlendedProofTargetID[]
} {
  if (!isObject(value)) throw new Error("invalid interface evaluation request: request must be an object")
  assertKnownTopLevelFields(value)
  if (value.schema_version !== 1) throw new Error("invalid interface evaluation request: schema_version must be 1")
  const outputDir = readNonEmptyString(value.output_dir, "output_dir")
  if (!isObject(value.fixture)) throw new Error("invalid interface evaluation request: fixture is required")
  const fixture = value.fixture
  const id = readNonEmptyString(fixture.id, "fixture.id")
  const prompt = readNonEmptyString(fixture.prompt, "fixture.prompt")
  if (!isObject(fixture.requirements)) {
    throw new Error("invalid interface evaluation request: fixture.requirements is required")
  }
  if (!isObject(fixture.expected)) throw new Error("invalid interface evaluation request: fixture.expected is required")
  return {
    output_dir: resolve(outputDir),
    fixture: {
      id,
      prompt,
      requirements: readRequirements(fixture.requirements),
      expected: readExpectedDiagnosis(fixture.expected),
    },
    ...(value.source_plan_request === undefined ? {} : { source_plan_request: value.source_plan_request }),
    proof_targets: readProofTargets(value.proof_targets),
  }
}

function readRequirements(value: Record<string, unknown>): AgentInterfaceComparisonFixture["requirements"] {
  return {
    max_prompt_tokens: readPositiveNumber(value.max_prompt_tokens, "fixture.requirements.max_prompt_tokens"),
    requires_code_mode: readBoolean(value.requires_code_mode, "fixture.requirements.requires_code_mode"),
    requires_mcp_gateway: readBoolean(value.requires_mcp_gateway, "fixture.requirements.requires_mcp_gateway"),
    requires_persistent_skills: readBoolean(
      value.requires_persistent_skills,
      "fixture.requirements.requires_persistent_skills",
    ),
    requires_progressive_disclosure: readBoolean(
      value.requires_progressive_disclosure,
      "fixture.requirements.requires_progressive_disclosure",
    ),
    local_only: readLocalOnly(value.local_only),
    max_mutation_scope: readMutationScope(value.max_mutation_scope),
  }
}

function readExpectedDiagnosis(value: Record<string, unknown>): EvaluationExpectedDiagnosis {
  return {
    finding_id: readNonEmptyString(value.finding_id, "expected.finding_id"),
    cause_id: readNonEmptyString(value.cause_id, "expected.cause_id"),
    playbook_id: readNonEmptyString(value.playbook_id, "expected.playbook_id"),
  }
}

function readProofTargets(value: unknown): BlendedProofTargetID[] {
  if (value === undefined) return ["performance-lab", "pvo", "figops", "opencode"]
  if (!Array.isArray(value)) throw new Error("invalid interface evaluation request: proof_targets must be an array")
  const targets = value.map((entry, index) => {
    if (entry === "performance-lab" || entry === "pvo" || entry === "figops" || entry === "opencode") {
      return entry
    }
    throw new Error(`invalid interface evaluation request: proof_targets[${index}] is unsupported`)
  })
  return [...new Set(targets)]
}

function readPositiveNumber(value: unknown, field: string) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  throw new Error(`invalid interface evaluation request: ${field} must be a positive number`)
}

function readBoolean(value: unknown, field: string) {
  if (typeof value === "boolean") return value
  throw new Error(`invalid interface evaluation request: ${field} must be a boolean`)
}

function readLocalOnly(value: unknown) {
  if (typeof value !== "boolean") {
    throw new Error("invalid interface evaluation request: fixture.requirements.local_only must be a boolean")
  }
  if (value !== true)
    throw new Error("invalid interface evaluation request: fixture.requirements.local_only must be true")
  return value
}

function readMutationScope(value: unknown): AgentInterfaceComparisonFixture["requirements"]["max_mutation_scope"] {
  if (value === "write-source") {
    throw new Error(
      "invalid interface evaluation request: fixture.requirements.max_mutation_scope must not exceed append-only",
    )
  }
  if (value === "read-only" || value === "append-only") return value
  throw new Error(
    "invalid interface evaluation request: fixture.requirements.max_mutation_scope must be read-only or append-only",
  )
}

async function assertCompleteEvaluationRunDirectory(outputDir: string) {
  for (const artifact of requiredEvaluationArtifacts()) {
    try {
      await access(join(outputDir, artifact))
    } catch {
      throw new Error(
        `invalid interface evaluation request: output_dir is not a complete Performance Lab run directory: missing ${artifact}`,
      )
    }
  }
  await assertRunManifest(outputDir)
}

function requiredEvaluationArtifacts() {
  const required = runArtifactCatalog()
    .filter((artifact) => artifact.required)
    .map((artifact) => artifact.name)
  return ["summary.json", "manifest.json", ...required.filter((artifact) => artifact !== "summary.json" && artifact !== "manifest.json")]
}

async function assertRunManifest(outputDir: string) {
  let manifest: unknown
  try {
    manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8")) as unknown
  } catch (error) {
    throw new Error(`invalid run manifest: ${(error as Error).message}`)
  }
  const violations = validateRunManifest(manifest, outputDir)
  if (violations.length > 0) throw new Error(`invalid run manifest: ${violations.join("; ")}`)
}

function validateRunManifest(value: unknown, outputDir: string) {
  if (!isObject(value)) return ["manifest must be an object"]
  const violations = [
    ...stringField(value.id, "id"),
    ...stringField(value.started_at, "started_at"),
    ...stringField(value.cwd, "cwd"),
    ...stringField(value.repo_dir, "repo_dir"),
    ...stringField(value.output_dir, "output_dir"),
    ...objectField(value.config, "config"),
    ...validateManifestSubject(value.subject),
    ...validateManifestSystem(value.system),
  ]
  if (typeof value.output_dir === "string" && resolve(value.output_dir) !== resolve(outputDir)) {
    violations.push("output_dir must match the requested run directory")
  }
  return violations
}

function validateManifestSubject(value: unknown) {
  if (!isObject(value)) return ["subject must be an object"]
  return [
    ...stringField(value.opencode_command, "subject.opencode_command"),
    ...stringArrayField(value.opencode_args, "subject.opencode_args"),
  ]
}

function validateManifestSystem(value: unknown) {
  if (!isObject(value)) return ["system must be an object"]
  return [
    ...stringField(value.platform, "system.platform"),
    ...stringField(value.arch, "system.arch"),
    ...stringField(value.os_release, "system.os_release"),
    ...stringField(value.os_version, "system.os_version"),
    ...numberField(value.cpu_count, "system.cpu_count"),
    ...numberField(value.total_memory_bytes, "system.total_memory_bytes"),
    ...stringField(value.bun_version, "system.bun_version"),
    ...stringField(value.exec_path, "system.exec_path"),
    ...(typeof value.is_wsl === "boolean" ? [] : ["system.is_wsl must be a boolean"]),
  ]
}

function objectField(value: unknown, field: string) {
  return isObject(value) ? [] : [`${field} must be an object`]
}

function stringField(value: unknown, field: string) {
  return typeof value === "string" && value.trim().length > 0 ? [] : [`${field} must be a non-empty string`]
}

function stringArrayField(value: unknown, field: string) {
  if (!Array.isArray(value)) return [`${field} must be an array`]
  return value.every((entry) => typeof entry === "string") ? [] : [`${field} must contain only strings`]
}

function numberField(value: unknown, field: string) {
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${field} must be a finite number`]
}

function assertKnownTopLevelFields(value: Record<string, unknown>) {
  const allowed = new Set(["schema_version", "output_dir", "fixture", "source_plan_request", "proof_targets"])
  for (const field of Object.keys(value)) {
    if (!allowed.has(field)) throw new Error(`invalid interface evaluation request: unknown top-level field ${field}`)
  }
}

function readNonEmptyString(value: unknown, field: string) {
  if (typeof value === "string" && value.trim().length > 0) return value.trim()
  throw new Error(`invalid interface evaluation request: ${field} is required`)
}

function metricsFor(toolCalls: AgentInterfaceToolCall[]) {
  return {
    tool_calls: toolCalls.length,
    request_bytes: sum(toolCalls, "request_bytes"),
    response_bytes: sum(toolCalls, "response_bytes"),
  }
}

function sum(toolCalls: AgentInterfaceToolCall[], key: "request_bytes" | "response_bytes") {
  return toolCalls.reduce((total, call) => total + call[key], 0)
}

function unique(values: string[]) {
  return [...new Set(values)]
}

function byteSize(value: unknown) {
  return JSON.stringify(value).length
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
