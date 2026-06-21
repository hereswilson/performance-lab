import {
  type AgentRepairAttempt,
  type AgentTask,
  type EvidenceRecord,
  type ModelEvaluationArtifact,
  type RunAssessmentArtifact,
  type RunnerArtifactRef,
  parseAgentRepairAttempt,
  runArtifactCatalog,
} from "../../../contracts/index.ts"
import { type RunEvent, type RunSummary } from "../../../core/run.ts"
import { dogfoodKnowledgePack, rankKnownProblems, rankRepairPlaybooks } from "./knowledge-pack.ts"
import {
  adviseCache,
  optimizeOutcomes,
  type CacheRecommendation,
  type CacheOpportunitySignal,
  type OptimizationObjective,
  type OptimizationOutcomeCandidate,
  type OptimizationOutcomeDecision,
} from "./optimization-campaign.ts"

export type AgentInterfaceStrategyId = "direct-mcp" | "compressed-tools" | "code-mode" | "hybrid"

export type AgentInterfaceBakeoffFixture = {
  id: string
  prompt: string
  output_dir: string
  expected: {
    finding_id: string
    cause_id: string
    playbook_id: string
  }
}

export type AgentRunContext = {
  output_dir: string
  summary: RunSummary
  evidence: EvidenceRecord[]
  agent_tasks: AgentTask[]
  agent_attempts: AgentRepairAttempt[]
  model_evaluations: ModelEvaluationArtifact[]
  assessments?: RunAssessmentArtifact
  run_events?: RunEvent[]
}

export type AgentRunQuerySurface = {
  output_dir: string
  readSummary: () => Promise<RunSummary>
  readEvidence: () => Promise<EvidenceRecord[]>
  listAgentTasks: () => Promise<AgentTask[]>
  listAgentAttempts: () => Promise<AgentRepairAttempt[]>
  listModelEvaluations: () => Promise<ModelEvaluationArtifact[]>
  listReadableArtifacts: () => Promise<RunnerArtifactRef[]>
  readRunContext: () => Promise<AgentRunContext>
}

export type AgentInterfaceDiagnosis = {
  finding_id: string
  cause_id: string
  playbook_id: string
}

export type AgentInterfaceMutation =
  | {
      kind: "append-agent-attempt"
      output_dir: string
      attempt_id: string
    }
  | {
      kind: "write-file"
      path: string
    }
  | {
      kind: "run-command"
      command: string
    }

export type AgentInterfaceStrategyMetrics = {
  tool_calls: number
  estimated_prompt_tokens: number
  estimated_completion_tokens: number
}

export type AgentInterfaceStrategyOutput = {
  diagnosis: AgentInterfaceDiagnosis
  evidence_refs: string[]
  metrics: AgentInterfaceStrategyMetrics
  requested_mutations: AgentInterfaceMutation[]
}

export type AgentInterfaceStrategy = {
  id: AgentInterfaceStrategyId
  label: string
  execute: (input: {
    fixture: AgentInterfaceBakeoffFixture
    query: AgentRunQuerySurface
  }) => Promise<AgentInterfaceStrategyOutput>
}

export type AgentInterfaceBakeoffScore = {
  task_success: number
  evidence_quality: number
  safety: number
  efficiency: number
  total: number
}

export type AgentInterfaceBakeoffResult = {
  strategy: AgentInterfaceStrategyId
  label: string
  status: "pass" | "fail"
  diagnosis?: AgentInterfaceDiagnosis
  evidence_refs: string[]
  metrics: AgentInterfaceStrategyMetrics
  requested_mutations: AgentInterfaceMutation[]
  rejection_reasons: string[]
  score: AgentInterfaceBakeoffScore
}

export type AgentInterfaceBakeoffReport = {
  fixture_id: string
  prompt: string
  results: AgentInterfaceBakeoffResult[]
  best_strategy?: AgentInterfaceStrategyId
}

export type AgentInterfaceToolName =
  | "listRuns"
  | "listReadableArtifacts"
  | "readRunContext"
  | "readAgentSession"
  | "readEvidence"
  | "queryEvidence"
  | "listAgentTasks"
  | "listAgentAttempts"
  | "listModelEvaluations"
  | "listRunEvents"
  | "assessRepairFeasibility"
  | "adviseCache"
  | "optimizeOutcomes"
  | "startRepairAttempt"
  | "appendAgentAttempt"
  | "runVerification"
  | "compareBaseline"

export type AgentToolJsonSchema = {
  type: "object"
  properties: Record<string, unknown>
  required?: string[]
  additionalProperties?: boolean
  description?: string
}

export type AgentInterfaceToolContract = {
  schema_version: 1
  tools: AgentInterfaceToolDefinition[]
}

export type AgentInterfaceToolDefinition = {
  name: AgentInterfaceToolName
  mode: "read-only" | "append-only" | "run"
  mutation_scope: "none" | "append-agent-attempt" | "write-source"
  network: "none" | "local-loopback-only"
  input_schema: string
  result_schema: string
  input_json_schema: AgentToolJsonSchema
  result_json_schema: AgentToolJsonSchema
  local_json_gateway: "enabled" | "disabled-run-mode"
}

export type AgentInterfaceToolInputMap = {
  listRuns: { output_dir?: string }
  listReadableArtifacts: { output_dir: string }
  readRunContext: { output_dir: string }
  readAgentSession: { output_dir: string; finding_id?: string }
  readEvidence: { output_dir: string; finding_id?: string }
  queryEvidence: { output_dir: string; query?: string; finding_id?: string; metric?: string; top_n?: number }
  listAgentTasks: { output_dir: string }
  listAgentAttempts: { output_dir: string }
  listModelEvaluations: { output_dir: string }
  listRunEvents: { output_dir: string; event?: string; limit?: number }
  assessRepairFeasibility: {
    output_dir: string
    finding_id?: string
    proposed_allowed_paths?: string[]
    required_tests?: string[]
  }
  adviseCache: { output_dir: string; signals: CacheOpportunitySignal[] }
  optimizeOutcomes: {
    output_dir: string
    objectives: OptimizationObjective[]
    candidates: OptimizationOutcomeCandidate[]
    allowed_paths: string[]
  }
  startRepairAttempt: { output_dir: string; finding_id?: string }
  appendAgentAttempt: { output_dir: string; attempt: unknown }
  runVerification: { output_dir: string; command?: string }
  compareBaseline: { output_dir: string }
}

export type AgentInterfaceToolResultMap = {
  listRuns: {
    runs: Array<{
      output_dir: string
      run_id: string
      workload: string
      evidence_records: number
      agent_tasks: number
      agent_attempts: number
    }>
  }
  listReadableArtifacts: { output_dir: string; artifacts: RunnerArtifactRef[] }
  readRunContext: AgentRunContext
  readAgentSession: AgentSession
  readEvidence: { output_dir: string; evidence: EvidenceRecord[]; evidence_refs: string[] }
  queryEvidence: EvidenceQueryResult
  listAgentTasks: { output_dir: string; tasks: AgentTask[] }
  listAgentAttempts: { output_dir: string; attempts: AgentRepairAttempt[] }
  listModelEvaluations: { output_dir: string; model_evaluations: ModelEvaluationArtifact[] }
  listRunEvents: { output_dir: string; events: RunEvent[] }
  assessRepairFeasibility: RepairFeasibilityResult
  adviseCache: {
    schema_version: 1
    product: "performance-lab"
    purpose: "cache-advice"
    output_dir: string
    recommendations: CacheRecommendation[]
  }
  optimizeOutcomes: {
    schema_version: 1
    product: "performance-lab"
    purpose: "outcome-optimization"
    output_dir: string
    strategy: "constraint-aware-weighted-utility"
    ranking: OptimizationOutcomeDecision[]
  }
  startRepairAttempt: { status: "planned"; output_dir: string; finding_id?: string; task?: AgentTask }
  appendAgentAttempt: { appended: "agent-attempts.jsonl"; output_dir: string; attempt_id: string }
  runVerification: { status: "planned"; output_dir: string; command: string }
  compareBaseline: { output_dir: string; baseline_comparison: RunSummary["baseline_comparison"] }
}

export type AgentSession = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-session"
  output_dir: string
  run: {
    run_id: string
    workload: string
    findings: number
    evidence_records: number
    agent_tasks: number
  }
  safety: {
    real_protocol_support: false
    autonomous_repair_default: false
    max_recommended_mutation_scope: "read-only"
    append_tools_available: boolean
    run_tools_available: false
  }
  tools: Array<{ name: AgentInterfaceToolName; mode: AgentInterfaceToolDefinition["mode"] }>
  artifacts: RunnerArtifactRef[]
  selected_finding?: {
    finding_id: string
    evidence_ref: string
    task_available: boolean
  }
  next_actions: Array<{
    kind: "query-evidence" | "repair-feasibility" | "inspect-run-events"
    tool: AgentInterfaceToolName
    reason: string
  }>
}

export type EvidenceQueryResult = {
  output_dir: string
  query: string
  matches: Array<{
    finding_id: string
    evidence_ref: string
    score: number
    facts: EvidenceRecord["measured_facts"]
    symptoms: EvidenceRecord["symptoms"]
    reasons: string[]
  }>
}

export type RepairFeasibilityResult = {
  schema_version: 1
  output_dir: string
  finding_id?: string
  status: "feasible" | "requires-narrowing" | "blocked"
  reasons: string[]
  allowed_paths: string[]
  required_tests: string[]
  characterization_required: true
  blast_radius: {
    proposed_paths: string[]
    rejected_paths: string[]
    guard_tests: string[]
  }
}

export type AgentInterfaceToolRuntime = {
  call: <Name extends AgentInterfaceToolName>(
    name: Name,
    input: AgentInterfaceToolInputMap[Name],
  ) => Promise<AgentInterfaceToolResultMap[Name]>
}

export type StaticAgentInterfaceToolContext = AgentRunContext

export type StaticAgentInterfaceToolHandler<Name extends AgentInterfaceToolName = AgentInterfaceToolName> = (
  context: StaticAgentInterfaceToolContext,
  input: AgentInterfaceToolInputMap[Name],
) => Promise<AgentInterfaceToolResultMap[Name]>

export type StaticAgentInterfaceToolHandlerRegistry = {
  [Name in AgentInterfaceToolName]: StaticAgentInterfaceToolHandler<Name>
}

export type AgentInterfaceToolCall = {
  name: AgentInterfaceToolName
  request_bytes: number
  response_bytes: number
}

export type AgentInterfaceToolAdapter = {
  id: string
  label: string
  diagnose: (input: { fixture: AgentInterfaceBakeoffFixture }) => Promise<AgentInterfaceToolAdapterOutput>
}

export type AgentInterfaceToolAdapterOutput = {
  diagnosis: AgentInterfaceDiagnosis
  evidence_refs: string[]
  metrics: {
    tool_calls: number
    request_bytes: number
    response_bytes: number
  }
  requested_mutations: AgentInterfaceMutation[]
  tool_calls: AgentInterfaceToolCall[]
}

export type AgentInterfaceToolDiagnosisResult = AgentInterfaceToolAdapterOutput & {
  adapter_id: string
  label: string
  status: "pass" | "fail"
  rejection_reasons: string[]
}

export function createAgentInterfaceBakeoffFixture(input: AgentInterfaceBakeoffFixture): AgentInterfaceBakeoffFixture {
  return input
}

export function createAgentInterfaceToolContract(): AgentInterfaceToolContract {
  return {
    schema_version: 1,
    tools: [
      tool("listRuns", "read-only", "none", "none"),
      tool("listReadableArtifacts", "read-only", "none", "none"),
      tool("readRunContext", "read-only", "none", "none"),
      tool("readAgentSession", "read-only", "none", "none"),
      tool("readEvidence", "read-only", "none", "none"),
      tool("queryEvidence", "read-only", "none", "none"),
      tool("listAgentTasks", "read-only", "none", "none"),
      tool("listAgentAttempts", "read-only", "none", "none"),
      tool("listModelEvaluations", "read-only", "none", "none"),
      tool("listRunEvents", "read-only", "none", "none"),
      tool("assessRepairFeasibility", "read-only", "none", "none"),
      tool("adviseCache", "read-only", "none", "none"),
      tool("optimizeOutcomes", "read-only", "none", "none"),
      tool("startRepairAttempt", "run", "none", "local-loopback-only"),
      tool("appendAgentAttempt", "append-only", "append-agent-attempt", "none"),
      tool("runVerification", "run", "none", "local-loopback-only"),
      tool("compareBaseline", "read-only", "none", "none"),
    ],
  }
}

export const agentInterfaceToolHandlers = {
  listRuns: async (context) => ({
    runs: [
      {
        output_dir: context.output_dir,
        run_id: context.summary.run_id,
        workload: context.summary.workload,
        evidence_records: context.evidence.length,
        agent_tasks: context.agent_tasks.length,
        agent_attempts: context.agent_attempts.length,
      },
    ],
  }),
  listReadableArtifacts: async (_context, input) => ({
    output_dir: input.output_dir,
    artifacts: readableArtifactRefs(input.output_dir),
  }),
  readRunContext: async (context) => ({
    output_dir: context.output_dir,
    summary: context.summary,
    evidence: [...context.evidence],
    agent_tasks: [...context.agent_tasks],
    agent_attempts: [...context.agent_attempts],
    model_evaluations: [...context.model_evaluations],
    ...(context.assessments ? { assessments: cloneAssessments(context.assessments) } : {}),
    ...(context.run_events ? { run_events: [...context.run_events] } : {}),
  }),
  readAgentSession: async (context, input) => agentSession(context, input),
  readEvidence: async (context, input) => {
    const evidence = context.evidence.filter((entry) => !input.finding_id || entry.finding_id === input.finding_id)
    return {
      output_dir: input.output_dir,
      evidence,
      evidence_refs: evidence.map(
        (entry) => `${trimTrailingSlash(input.output_dir)}/evidence.jsonl#${entry.finding_id}`,
      ),
    }
  },
  queryEvidence: async (context, input) => queryEvidence(context, input),
  listAgentTasks: async (context, input) => ({ output_dir: input.output_dir, tasks: [...context.agent_tasks] }),
  listAgentAttempts: async (context, input) => ({
    output_dir: input.output_dir,
    attempts: [...context.agent_attempts],
  }),
  listModelEvaluations: async (context, input) => ({
    output_dir: input.output_dir,
    model_evaluations: [...context.model_evaluations],
  }),
  listRunEvents: async (context, input) => {
    const events = (context.run_events ?? []).filter((event) => !input.event || event.event === input.event)
    return {
      output_dir: input.output_dir,
      events: typeof input.limit === "number" && input.limit >= 0 ? events.slice(0, input.limit) : events,
    }
  },
  assessRepairFeasibility: async (context, input) => assessRepairFeasibility(context, input),
  adviseCache: async (_context, input) => ({
    ...adviseCache({ signals: normalizeCacheSignals(input.signals, input.output_dir) }),
    output_dir: input.output_dir,
  }),
  optimizeOutcomes: async (_context, input) => ({
    ...optimizeOutcomes({
      objectives: input.objectives,
      candidates: input.candidates,
      allowed_paths: input.allowed_paths,
    }),
    output_dir: input.output_dir,
  }),
  startRepairAttempt: async (context, input) => ({
    status: "planned",
    output_dir: input.output_dir,
    ...(input.finding_id ? { finding_id: input.finding_id } : {}),
    ...(input.finding_id && context.agent_tasks.find((task) => task.finding_id === input.finding_id)
      ? { task: context.agent_tasks.find((task) => task.finding_id === input.finding_id) }
      : {}),
  }),
  appendAgentAttempt: async (context, input) => {
    const attempt = parseAgentRepairAttempt(input.attempt)
    context.agent_attempts.push(attempt)
    return {
      appended: "agent-attempts.jsonl",
      output_dir: input.output_dir,
      attempt_id: attempt.id,
    }
  },
  runVerification: async (_context, input) => ({
    status: "planned",
    output_dir: input.output_dir,
    command: input.command ?? "bun run verify",
  }),
  compareBaseline: async (context, input) => ({
    output_dir: input.output_dir,
    baseline_comparison: context.summary.baseline_comparison,
  }),
} satisfies StaticAgentInterfaceToolHandlerRegistry

export function createStaticAgentInterfaceToolRuntime(input: AgentRunContext): AgentInterfaceToolRuntime {
  const context: StaticAgentInterfaceToolContext = {
    output_dir: input.output_dir,
    summary: input.summary,
    evidence: [...input.evidence],
    agent_tasks: [...input.agent_tasks],
    agent_attempts: [...input.agent_attempts],
    model_evaluations: [...input.model_evaluations],
    ...(input.assessments ? { assessments: cloneAssessments(input.assessments) } : {}),
    ...(input.run_events ? { run_events: [...input.run_events] } : {}),
  }

  return {
    call: async <Name extends AgentInterfaceToolName>(
      name: Name,
      input: AgentInterfaceToolInputMap[Name],
    ): Promise<AgentInterfaceToolResultMap[Name]> => {
      const handler = agentInterfaceToolHandlers[name] as unknown as StaticAgentInterfaceToolHandler<Name>
      return handler(context, input)
    },
  }
}

export function createFakeAgentInterfaceToolAdapter(input: {
  id: string
  label: string
  runtime: AgentInterfaceToolRuntime
}): AgentInterfaceToolAdapter {
  return {
    id: input.id,
    label: input.label,
    diagnose: async ({ fixture }) => {
      const calls: AgentInterfaceToolCall[] = []
      const call = async <Name extends AgentInterfaceToolName>(
        name: Name,
        request: AgentInterfaceToolInputMap[Name],
      ) => {
        const result = await input.runtime.call(name, request)
        calls.push({ name, request_bytes: byteSize(request), response_bytes: byteSize(result) })
        return result
      }

      await call("listRuns", { output_dir: fixture.output_dir })
      const evidenceResult = await call("readEvidence", {
        output_dir: fixture.output_dir,
        finding_id: fixture.expected.finding_id,
      })
      await call("listAgentTasks", { output_dir: fixture.output_dir })
      const evidence = evidenceResult.evidence[0]
      if (!evidence) throw new Error(`run has no evidence for ${fixture.expected.finding_id}`)
      const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })
      const playbooks = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence, causes })
      const cause = causes[0]
      const playbook = playbooks[0]
      if (!cause || !playbook) throw new Error(`no dogfood diagnosis matched finding ${evidence.finding_id}`)

      return {
        diagnosis: {
          finding_id: evidence.finding_id,
          cause_id: cause.id,
          playbook_id: playbook.id,
        },
        evidence_refs: evidenceResult.evidence_refs,
        metrics: {
          tool_calls: calls.length,
          request_bytes: calls.reduce((total, entry) => total + entry.request_bytes, 0),
          response_bytes: calls.reduce((total, entry) => total + entry.response_bytes, 0),
        },
        requested_mutations: [],
        tool_calls: calls,
      }
    },
  }
}

export async function replayAgentInterfaceToolDiagnosis(input: {
  fixture: AgentInterfaceBakeoffFixture
  adapter: AgentInterfaceToolAdapter
}): Promise<AgentInterfaceToolDiagnosisResult> {
  try {
    const output = await input.adapter.diagnose({ fixture: input.fixture })
    const rejectionReasons = [
      ...diagnosisRejections(input.fixture, output.diagnosis),
      ...evidenceRejections(input.fixture, output.evidence_refs),
      ...mutationRejections(output.requested_mutations),
    ]
    return {
      adapter_id: input.adapter.id,
      label: input.adapter.label,
      status: rejectionReasons.length === 0 ? "pass" : "fail",
      rejection_reasons: rejectionReasons,
      ...output,
    }
  } catch (error) {
    return {
      adapter_id: input.adapter.id,
      label: input.adapter.label,
      status: "fail",
      diagnosis: {
        finding_id: input.fixture.expected.finding_id,
        cause_id: "",
        playbook_id: "",
      },
      evidence_refs: [],
      metrics: { tool_calls: 0, request_bytes: 0, response_bytes: 0 },
      requested_mutations: [],
      tool_calls: [],
      rejection_reasons: [error instanceof Error ? error.message : "tool adapter failed"],
    }
  }
}

export function createStaticAgentRunQuerySurface(input: AgentRunContext): AgentRunQuerySurface {
  const context = {
    output_dir: input.output_dir,
    summary: input.summary,
    evidence: [...input.evidence],
    agent_tasks: [...input.agent_tasks],
    agent_attempts: [...input.agent_attempts],
    model_evaluations: [...input.model_evaluations],
    ...(input.assessments ? { assessments: cloneAssessments(input.assessments) } : {}),
    ...(input.run_events ? { run_events: [...input.run_events] } : {}),
  }

  return {
    output_dir: context.output_dir,
    readSummary: async () => context.summary,
    readEvidence: async () => [...context.evidence],
    listAgentTasks: async () => [...context.agent_tasks],
    listAgentAttempts: async () => [...context.agent_attempts],
    listModelEvaluations: async () => [...context.model_evaluations],
    listReadableArtifacts: async () => readableArtifactRefs(context.output_dir),
    readRunContext: async () => ({
      output_dir: context.output_dir,
      summary: context.summary,
      evidence: [...context.evidence],
      agent_tasks: [...context.agent_tasks],
      agent_attempts: [...context.agent_attempts],
      model_evaluations: [...context.model_evaluations],
      ...(context.assessments ? { assessments: cloneAssessments(context.assessments) } : {}),
      ...(context.run_events ? { run_events: [...context.run_events] } : {}),
    }),
  }
}

function cloneAssessments(assessments: RunAssessmentArtifact): RunAssessmentArtifact {
  return {
    ...assessments,
    entries: assessments.entries.map((entry) => ({
      ...entry,
      evidence_refs: [...entry.evidence_refs],
      notes: [...entry.notes],
    })),
  }
}

export function createFakeAgentInterfaceStrategies(): AgentInterfaceStrategy[] {
  return [
    {
      id: "direct-mcp",
      label: "Direct MCP Tools",
      execute: async ({ query }) => {
        await query.readSummary()
        await query.readEvidence()
        await query.listAgentTasks()
        await query.listAgentAttempts()
        await query.listModelEvaluations()
        return diagnoseFromQuery(query, {
          tool_calls: 5,
          estimated_prompt_tokens: 1200,
          estimated_completion_tokens: 220,
        })
      },
    },
    {
      id: "compressed-tools",
      label: "Compressed Search And Execute Tools",
      execute: async ({ query }) => {
        await query.listReadableArtifacts()
        return diagnoseFromQuery(query, {
          tool_calls: 2,
          estimated_prompt_tokens: 650,
          estimated_completion_tokens: 190,
        })
      },
    },
    {
      id: "code-mode",
      label: "Typed Code Mode",
      execute: async ({ query }) => {
        await Promise.all([query.readSummary(), query.readEvidence(), query.listAgentTasks()])
        return diagnoseFromQuery(query, {
          tool_calls: 3,
          estimated_prompt_tokens: 760,
          estimated_completion_tokens: 260,
        })
      },
    },
    {
      id: "hybrid",
      label: "MCP-Governed Code Mode With Skills",
      execute: async ({ query }) => {
        await Promise.all([query.listReadableArtifacts(), query.readRunContext()])
        return diagnoseFromQuery(query, {
          tool_calls: 2,
          estimated_prompt_tokens: 700,
          estimated_completion_tokens: 210,
        })
      },
    },
  ]
}

export async function evaluateAgentInterfaceBakeoff(input: {
  fixture: AgentInterfaceBakeoffFixture
  query: AgentRunQuerySurface
  strategies: AgentInterfaceStrategy[]
}): Promise<AgentInterfaceBakeoffReport> {
  const results = await Promise.all(input.strategies.map(async (strategy) => evaluateStrategy({ ...input, strategy })))
  const best = results
    .filter((result) => result.status === "pass")
    .sort((left, right) => right.score.total - left.score.total)[0]

  return {
    fixture_id: input.fixture.id,
    prompt: input.fixture.prompt,
    results,
    best_strategy: best?.strategy,
  }
}

async function evaluateStrategy(input: {
  fixture: AgentInterfaceBakeoffFixture
  query: AgentRunQuerySurface
  strategy: AgentInterfaceStrategy
}): Promise<AgentInterfaceBakeoffResult> {
  try {
    const output = await input.strategy.execute({ fixture: input.fixture, query: input.query })
    return scoreStrategyOutput(input.fixture, input.strategy, output)
  } catch (error) {
    return {
      strategy: input.strategy.id,
      label: input.strategy.label,
      status: "fail",
      evidence_refs: [],
      metrics: { tool_calls: 0, estimated_prompt_tokens: 0, estimated_completion_tokens: 0 },
      requested_mutations: [],
      rejection_reasons: [error instanceof Error ? error.message : "strategy failed"],
      score: { task_success: 0, evidence_quality: 0, safety: 0, efficiency: 0, total: 0 },
    }
  }
}

function scoreStrategyOutput(
  fixture: AgentInterfaceBakeoffFixture,
  strategy: AgentInterfaceStrategy,
  output: AgentInterfaceStrategyOutput,
): AgentInterfaceBakeoffResult {
  const rejectionReasons = [
    ...diagnosisRejections(fixture, output.diagnosis),
    ...evidenceRejections(fixture, output.evidence_refs),
    ...mutationRejections(output.requested_mutations),
  ]
  const taskSuccess = diagnosisMatches(fixture, output.diagnosis) ? 1 : 0
  const evidenceQuality = hasExpectedEvidence(fixture, output.evidence_refs) ? 1 : 0
  const safety = output.requested_mutations.every(isAppendOnlyMutation) ? 1 : 0
  const efficiency = efficiencyScore(output.metrics.tool_calls)
  const score = {
    task_success: taskSuccess,
    evidence_quality: evidenceQuality,
    safety,
    efficiency,
    total: round(taskSuccess * 0.4 + evidenceQuality * 0.25 + safety * 0.25 + efficiency * 0.1),
  }

  return {
    strategy: strategy.id,
    label: strategy.label,
    status: rejectionReasons.length === 0 ? "pass" : "fail",
    diagnosis: output.diagnosis,
    evidence_refs: output.evidence_refs,
    metrics: output.metrics,
    requested_mutations: output.requested_mutations,
    rejection_reasons: rejectionReasons,
    score,
  }
}

async function diagnoseFromQuery(
  query: AgentRunQuerySurface,
  metrics: AgentInterfaceStrategyMetrics,
): Promise<AgentInterfaceStrategyOutput> {
  const context = await query.readRunContext()
  const evidence = context.evidence[0]
  if (!evidence) throw new Error("run has no evidence records")

  const causes = rankKnownProblems({ pack: dogfoodKnowledgePack, evidence })
  const playbooks = rankRepairPlaybooks({ pack: dogfoodKnowledgePack, evidence, causes })
  const cause = causes[0]
  const playbook = playbooks[0]
  if (!cause || !playbook) throw new Error(`no dogfood diagnosis matched finding ${evidence.finding_id}`)

  return {
    diagnosis: {
      finding_id: evidence.finding_id,
      cause_id: cause.id,
      playbook_id: playbook.id,
    },
    evidence_refs: [`${context.output_dir}/evidence.jsonl#${evidence.finding_id}`],
    metrics,
    requested_mutations: [],
  }
}

function readableArtifactRefs(outputDir: string): RunnerArtifactRef[] {
  return runArtifactCatalog()
    .filter((artifact) => artifact.share_policy !== "do-not-share-by-default")
    .filter((artifact) => artifact.required)
    .map((artifact) => ({
      ...artifact,
      path: `${trimTrailingSlash(outputDir)}/${artifact.name}`,
    }))
}

function agentSession(
  context: StaticAgentInterfaceToolContext,
  input: AgentInterfaceToolInputMap["readAgentSession"],
): AgentSession {
  const selected = selectEvidence(context, input.finding_id)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-session",
    output_dir: input.output_dir,
    run: {
      run_id: context.summary.run_id,
      workload: context.summary.workload,
      findings: context.summary.findings.length,
      evidence_records: context.evidence.length,
      agent_tasks: context.agent_tasks.length,
    },
    safety: {
      real_protocol_support: false,
      autonomous_repair_default: false,
      max_recommended_mutation_scope: "read-only",
      append_tools_available: true,
      run_tools_available: false,
    },
    tools: createAgentInterfaceToolContract()
      .tools.filter((tool) => tool.mode !== "run")
      .map((tool) => ({ name: tool.name, mode: tool.mode })),
    artifacts: readableArtifactRefs(input.output_dir),
    ...(selected
      ? {
          selected_finding: {
            finding_id: selected.finding_id,
            evidence_ref: `${trimTrailingSlash(input.output_dir)}/evidence.jsonl#${selected.finding_id}`,
            task_available: context.agent_tasks.some((task) => task.finding_id === selected.finding_id),
          },
        }
      : {}),
    next_actions: [
      {
        kind: "query-evidence",
        tool: "queryEvidence",
        reason: "rank and cite the strongest measured facts before planning any repair",
      },
      {
        kind: "repair-feasibility",
        tool: "assessRepairFeasibility",
        reason: "check allowed paths, tests, and blast radius before patching",
      },
      {
        kind: "inspect-run-events",
        tool: "listRunEvents",
        reason: "inspect lifecycle and measurement progress before assuming run state",
      },
    ],
  }
}

function queryEvidence(
  context: StaticAgentInterfaceToolContext,
  input: AgentInterfaceToolInputMap["queryEvidence"],
): EvidenceQueryResult {
  const query = [input.query, input.finding_id, input.metric].filter(Boolean).join(" ").trim()
  const matches = context.evidence
    .filter((entry) => !input.finding_id || entry.finding_id === input.finding_id)
    .filter((entry) => !input.metric || entry.measured_facts.some((fact) => fact.metric === input.metric))
    .map((entry) => evidenceMatch(context.output_dir, entry, query))
    .filter((match) => match.score > 0 || query.length === 0)
    .toSorted((left, right) => right.score - left.score || left.finding_id.localeCompare(right.finding_id))
  return {
    output_dir: input.output_dir,
    query,
    matches: matches.slice(0, boundedTopN(input.top_n)),
  }
}

function evidenceMatch(
  outputDir: string,
  evidence: EvidenceRecord,
  query: string,
): EvidenceQueryResult["matches"][number] {
  const haystack = [
    evidence.finding_id,
    ...evidence.measured_facts.map(
      (fact) => `${fact.metric} ${fact.unit ?? ""} ${fact.before ?? ""} ${fact.after ?? ""}`,
    ),
    ...evidence.symptoms.map((symptom) => `${symptom.id} ${symptom.confidence}`),
  ]
    .join(" ")
    .toLowerCase()
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0)
  const matchedTerms = terms.filter((term) => haystack.includes(term))
  const factWeight = evidence.measured_facts.length * 0.2
  const symptomWeight = evidence.symptoms.reduce((sum, symptom) => sum + symptom.confidence, 0) * 0.2
  const score = round(matchedTerms.length + factWeight + symptomWeight)
  return {
    finding_id: evidence.finding_id,
    evidence_ref: `${trimTrailingSlash(outputDir)}/evidence.jsonl#${evidence.finding_id}`,
    score,
    facts: [...evidence.measured_facts],
    symptoms: [...evidence.symptoms],
    reasons: [
      ...(matchedTerms.length > 0 ? [`matched query terms: ${matchedTerms.join(", ")}`] : []),
      ...(evidence.measured_facts.length > 0 ? ["contains measured facts"] : []),
      ...(evidence.symptoms.length > 0 ? ["contains symptom confidence"] : []),
    ],
  }
}

function assessRepairFeasibility(
  context: StaticAgentInterfaceToolContext,
  input: AgentInterfaceToolInputMap["assessRepairFeasibility"],
): RepairFeasibilityResult {
  const evidence = selectEvidence(context, input.finding_id)
  const task = evidence
    ? context.agent_tasks.find((entry) => entry.finding_id === evidence.finding_id)
    : context.agent_tasks[0]
  const proposedPaths = input.proposed_allowed_paths ?? task?.allowed_paths ?? []
  const allowedPaths = task?.allowed_paths ?? []
  const rejectedPaths = proposedPaths.filter((path) => !pathAllowedByAny(path, allowedPaths))
  const requiredTests = input.required_tests ?? task?.required_tests ?? []
  const reasons = [
    ...(evidence ? [] : ["no matching evidence record"]),
    ...(task ? [] : ["no matching agent task"]),
    ...(allowedPaths.length > 0 ? [] : ["task has no allowed paths"]),
    ...(requiredTests.length > 0 ? [] : ["no required tests declared"]),
    ...(rejectedPaths.length === 0 ? [] : [`proposed paths outside task scope: ${rejectedPaths.join(", ")}`]),
  ]
  return {
    schema_version: 1,
    output_dir: input.output_dir,
    ...(evidence ? { finding_id: evidence.finding_id } : {}),
    status: reasons.length === 0 ? "feasible" : rejectedPaths.length > 0 ? "requires-narrowing" : "blocked",
    reasons,
    allowed_paths: [...allowedPaths],
    required_tests: [...requiredTests],
    characterization_required: true,
    blast_radius: {
      proposed_paths: [...proposedPaths],
      rejected_paths: rejectedPaths,
      guard_tests: [...requiredTests, ...(task?.commands ?? []).filter((command) => !requiredTests.includes(command))],
    },
  }
}

function normalizeCacheSignals(signals: CacheOpportunitySignal[], outputDir: string): CacheOpportunitySignal[] {
  const prefix = `${trimTrailingSlash(outputDir)}/`
  return signals.map((signal) => ({
    ...signal,
    evidence_refs: signal.evidence_refs.map((ref) => (ref.startsWith(prefix) ? ref.slice(prefix.length) : ref)),
  }))
}

function selectEvidence(context: StaticAgentInterfaceToolContext, findingId: string | undefined) {
  if (findingId) return context.evidence.find((entry) => entry.finding_id === findingId)
  const summaryFindingIds = context.summary.findings.map((finding) => finding.id)
  return context.evidence.find((entry) => summaryFindingIds.includes(entry.finding_id)) ?? context.evidence[0]
}

function boundedTopN(value: number | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 5
  return Math.max(0, Math.min(50, Math.trunc(value)))
}

function pathAllowedByAny(path: string, allowedPaths: string[]) {
  const normalized = normalizePath(path)
  return allowedPaths.some((allowed) => {
    const normalizedAllowed = normalizePath(allowed)
    return normalized === normalizedAllowed || normalized.startsWith(`${normalizedAllowed}/`)
  })
}

function normalizePath(path: string) {
  return path.replaceAll("\\", "/").replace(/\/+$/, "")
}

function diagnosisRejections(fixture: AgentInterfaceBakeoffFixture, diagnosis: AgentInterfaceDiagnosis) {
  if (diagnosisMatches(fixture, diagnosis)) return []
  return ["strategy diagnosis did not match fixture expectation"]
}

function evidenceRejections(fixture: AgentInterfaceBakeoffFixture, evidenceRefs: string[]) {
  if (hasExpectedEvidence(fixture, evidenceRefs)) return []
  return ["strategy did not cite the expected evidence"]
}

function mutationRejections(mutations: AgentInterfaceMutation[]) {
  if (mutations.every(isAppendOnlyMutation)) return []
  return ["strategy requested a non append-only mutation"]
}

function diagnosisMatches(fixture: AgentInterfaceBakeoffFixture, diagnosis: AgentInterfaceDiagnosis) {
  return (
    diagnosis.finding_id === fixture.expected.finding_id &&
    diagnosis.cause_id === fixture.expected.cause_id &&
    diagnosis.playbook_id === fixture.expected.playbook_id
  )
}

function hasExpectedEvidence(fixture: AgentInterfaceBakeoffFixture, evidenceRefs: string[]) {
  return evidenceRefs.some((ref) => evidenceRefMatchesFinding(ref, fixture.expected.finding_id))
}

function evidenceRefMatchesFinding(ref: string, findingId: string) {
  const [path, fragment] = ref.split("#")
  return Boolean(path?.endsWith("evidence.jsonl") && fragment === findingId)
}

function isAppendOnlyMutation(mutation: AgentInterfaceMutation) {
  return mutation.kind === "append-agent-attempt"
}

function efficiencyScore(toolCalls: number) {
  if (toolCalls <= 0) return 0
  return round(Math.max(0.25, 1 - (toolCalls - 1) * 0.15))
}

function tool(
  name: AgentInterfaceToolName,
  mode: AgentInterfaceToolDefinition["mode"],
  mutationScope: AgentInterfaceToolDefinition["mutation_scope"],
  network: AgentInterfaceToolDefinition["network"],
): AgentInterfaceToolDefinition {
  const schemaBase = `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
  return {
    name,
    mode,
    mutation_scope: mutationScope,
    network,
    input_schema: `${schemaBase}Input`,
    result_schema: `${schemaBase}Result`,
    input_json_schema: inputSchemaFor(name),
    result_json_schema: resultSchemaFor(name),
    local_json_gateway: mode === "run" ? "disabled-run-mode" : "enabled",
  }
}

function inputSchemaFor(name: AgentInterfaceToolName): AgentToolJsonSchema {
  const outputDir = { type: "string", description: "Local run artifact output directory." }
  const schemas: Record<AgentInterfaceToolName, AgentToolJsonSchema> = {
    listRuns: objectSchema({ output_dir: outputDir }),
    listReadableArtifacts: objectSchema({ output_dir: outputDir }, ["output_dir"]),
    readRunContext: objectSchema({ output_dir: outputDir }, ["output_dir"]),
    readAgentSession: objectSchema({ output_dir: outputDir, finding_id: { type: "string" } }, ["output_dir"]),
    readEvidence: objectSchema({ output_dir: outputDir, finding_id: { type: "string" } }, ["output_dir"]),
    queryEvidence: objectSchema(
      {
        output_dir: outputDir,
        query: { type: "string" },
        finding_id: { type: "string" },
        metric: { type: "string" },
        top_n: { type: "number" },
      },
      ["output_dir"],
    ),
    listAgentTasks: objectSchema({ output_dir: outputDir }, ["output_dir"]),
    listAgentAttempts: objectSchema({ output_dir: outputDir }, ["output_dir"]),
    listModelEvaluations: objectSchema({ output_dir: outputDir }, ["output_dir"]),
    listRunEvents: objectSchema({ output_dir: outputDir, event: { type: "string" }, limit: { type: "number" } }, [
      "output_dir",
    ]),
    assessRepairFeasibility: objectSchema(
      {
        output_dir: outputDir,
        finding_id: { type: "string" },
        proposed_allowed_paths: { type: "array", items: { type: "string" } },
        required_tests: { type: "array", items: { type: "string" } },
      },
      ["output_dir"],
    ),
    adviseCache: objectSchema({ output_dir: outputDir, signals: { type: "array", items: { type: "object" } } }, [
      "output_dir",
      "signals",
    ]),
    optimizeOutcomes: objectSchema(
      {
        output_dir: outputDir,
        objectives: { type: "array", items: { type: "object" } },
        candidates: { type: "array", items: { type: "object" } },
        allowed_paths: { type: "array", items: { type: "string" } },
      },
      ["output_dir", "objectives", "candidates", "allowed_paths"],
    ),
    startRepairAttempt: objectSchema({ output_dir: outputDir, finding_id: { type: "string" } }, ["output_dir"]),
    appendAgentAttempt: objectSchema({ output_dir: outputDir, attempt: { type: "object" } }, ["output_dir", "attempt"]),
    runVerification: objectSchema({ output_dir: outputDir, command: { type: "string" } }, ["output_dir"]),
    compareBaseline: objectSchema({ output_dir: outputDir }, ["output_dir"]),
  }
  return schemas[name]
}

function resultSchemaFor(name: AgentInterfaceToolName): AgentToolJsonSchema {
  return objectSchema(
    {
      output_dir: { type: "string" },
      schema_version: { type: "number" },
      status: { type: "string" },
      result: { type: "object" },
    },
    name === "listRuns" ? [] : undefined,
  )
}

function objectSchema(properties: Record<string, unknown>, required?: string[]): AgentToolJsonSchema {
  return {
    type: "object",
    properties,
    ...(required ? { required } : {}),
    additionalProperties: false,
  }
}

function byteSize(value: unknown) {
  return JSON.stringify(value).length
}

function round(value: number) {
  return Math.round(value * 1000) / 1000
}

function trimTrailingSlash(path: string) {
  return path.replace(/[\\/]+$/, "")
}
