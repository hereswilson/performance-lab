import { createAgentTask, createEvidenceRecord, type AgentTask, type EvidenceRecord } from "../../../contracts/index.ts"
import { isSafeRepoRelativePath, pathContains } from "./path-policy.ts"

export type OptimizationApplicationKind = "desktop" | "web" | "cli" | "service" | "library" | "custom" | (string & {})
export type OptimizationScopeLevel = "repo" | "application" | "workload" | "feature" | "module" | "file" | "function"
export type OptimizationObjectiveDirection = "minimize" | "maximize"
export type OptimizationCandidateDecision = "preferred" | "viable" | "rejected"
export type CacheAccessPattern = "recent" | "popular" | "uniform"

export type OptimizationCampaignRequest = {
  schema_version: 1
  application: {
    id: string
    kind: OptimizationApplicationKind
    entrypoints: string[]
  }
  target_scope_id?: string
  scopes: OptimizationScope[]
  objectives: OptimizationObjective[]
  candidates?: OptimizationOutcomeCandidate[]
  cache_signals?: CacheOpportunitySignal[]
}

export type OptimizationScope = {
  id: string
  parent_id?: string
  level: OptimizationScopeLevel
  description: string
  allowed_paths: string[]
  workloads: string[]
  guard_workloads?: string[]
}

export type OptimizationObjective = {
  metric: string
  direction: OptimizationObjectiveDirection
  weight: number
  baseline: number
  hard_min?: number
  hard_max?: number
}

export type OptimizationOutcomeCandidate = {
  id: string
  description: string
  metrics: Record<string, number>
  changed_paths: string[]
}

export type CacheOpportunitySignal = {
  id: string
  scope_id: string
  operation: string
  evidence_refs: string[]
  deterministic: boolean
  repeated_inputs: number
  unique_inputs: number
  compute_ms_total: number
  mutation_rate: number
  memory_headroom_mb: number
  estimated_entry_bytes: number
  access_pattern: CacheAccessPattern
  input_fingerprint_available: boolean
}

export type OptimizationCampaignPlan = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-optimization-campaign-plan"
  status: "ready"
  application: {
    id: string
    kind: OptimizationApplicationKind
    entrypoints: string[]
    adapter_boundary: "explicit-target-or-custom-runner"
  }
  safety: {
    autonomous_repair_enabled: false
    provider_execution: false
    repair_execution: false
    starts_with_read_only_measurement: true
    patch_only_after_characterization: true
    telemetry_default: "off"
  }
  objective_policy: {
    strategy: "constraint-aware-weighted-utility"
    accepts_tradeoffs: true
    local_minimum_required: false
    notes: string[]
  }
  zoom_ladder: Array<{
    id: string
    level: OptimizationScopeLevel
    parent_id?: string
    description: string
    mode: "read-only-measure" | "bounded-mutation-candidate"
    workloads: string[]
    allowed_paths: string[]
  }>
  blast_radius: {
    guard_workloads: string[]
    reject_on_regression: string[]
    compare_before_after: true
  }
  mutation_policy: {
    allowed_paths: string[]
    smallest_scope_id: string
    broad_scans_read_only: true
  }
  outcome_ranking: OptimizationOutcomeDecision[]
  cache_recommendations: CacheRecommendation[]
  repair_handoff: OptimizationCampaignRepairHandoff
}

export type OptimizationCampaignRepairPackage = {
  schema_version: 1
  product: "performance-lab"
  purpose: "optimization-campaign-repair-package"
  status: "ready"
  safety: {
    provider_execution: false
    repair_execution: false
    autonomous_repair_enabled: false
    telemetry_export: false
  }
  plan: OptimizationCampaignPlan
  evidence: EvidenceRecord
  task: AgentTask
}

export type OptimizationCampaignRepairHandoff = {
  schema_version: 1
  mode: "explicit-bounded-repair"
  provider_execution: false
  repair_execution: false
  source_control_required: true
  characterization_required: true
  mutation_scope_id: string
  task_template: {
    finding_id: string
    evidence_paths: string[]
    allowed_paths: string[]
    required_tests: string[]
    verification_workload: string
    guard_workloads: string[]
    objectives: Array<{
      metric: string
      direction: OptimizationObjectiveDirection
      baseline: number
      hard_min?: number
      hard_max?: number
    }>
  }
  adapter_gate: {
    allowed_adapter_modes: ["scripted", "command"]
    command_provider_requires_host_allowlist: true
    supported_provider_catalog_optional: true
  }
  rollback: string[]
  explicit_commands: string[][]
}

export type CacheAdviceRequest = {
  schema_version?: 1
  signals: CacheOpportunitySignal[]
}

export type CacheAdviceResult = {
  schema_version: 1
  product: "performance-lab"
  purpose: "cache-advice"
  recommendations: CacheRecommendation[]
}

export type OutcomeOptimizationRequest = {
  schema_version?: 1
  objectives: OptimizationObjective[]
  candidates: OptimizationOutcomeCandidate[]
  allowed_paths: string[]
}

export type OutcomeOptimizationResult = {
  schema_version: 1
  product: "performance-lab"
  purpose: "outcome-optimization"
  strategy: "constraint-aware-weighted-utility"
  ranking: OptimizationOutcomeDecision[]
}

export type OptimizationOutcomeDecision = {
  id: string
  description: string
  decision: OptimizationCandidateDecision
  utility: number
  locally_minimizes: string[]
  locally_maximizes: string[]
  rejection_reasons: string[]
  rationale: string[]
  changed_paths: string[]
}

export type CacheRecommendation =
  | {
      id: string
      scope_id: string
      operation: string
      evidence_refs: string[]
      decision: "recommend-cache"
      strategy: "bounded-lru" | "bounded-lfu" | "persistent-artifact-cache"
      policy: {
        max_entries: number
        invalidation: "input-fingerprint-and-source-version"
        admission: "cache only after characterization confirms repeated stable inputs"
      }
      expected: {
        potential_hit_rate: number
        memory_budget_mb: number
      }
      verification: string[]
    }
  | {
      id: string
      scope_id: string
      operation: string
      evidence_refs: string[]
      decision: "do-not-cache"
      strategy: "none"
      rejection_reasons: string[]
    }

const scopeOrder: Record<OptimizationScopeLevel, number> = {
  repo: 0,
  application: 1,
  workload: 2,
  feature: 3,
  module: 4,
  file: 5,
  function: 6,
}

export function planOptimizationCampaign(value: unknown): OptimizationCampaignPlan {
  const request = parseOptimizationCampaignRequest(value)
  const scopes = selectZoomLadder(request.scopes, request.target_scope_id)
  validateCacheSignalScopeRefs(request.cache_signals ?? [], request.scopes)
  const smallestScope = scopes.at(-1)
  if (!smallestScope) throw new Error("optimization campaign requires at least one scope")
  const blastRadiusGuardWorkloads = guardWorkloads(request.scopes)

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-optimization-campaign-plan",
    status: "ready",
    application: {
      id: request.application.id,
      kind: request.application.kind,
      entrypoints: [...request.application.entrypoints],
      adapter_boundary: "explicit-target-or-custom-runner",
    },
    safety: {
      autonomous_repair_enabled: false,
      provider_execution: false,
      repair_execution: false,
      starts_with_read_only_measurement: true,
      patch_only_after_characterization: true,
      telemetry_default: "off",
    },
    objective_policy: {
      strategy: "constraint-aware-weighted-utility",
      accepts_tradeoffs: true,
      local_minimum_required: false,
      notes: [
        "prefer the highest constrained utility, not local minima for individual speed or memory metrics",
        "patch only after characterization and blast-radius guard workloads pass",
      ],
    },
    zoom_ladder: scopes.map((scope, index) => ({
      id: scope.id,
      level: scope.level,
      ...(scope.parent_id ? { parent_id: scope.parent_id } : {}),
      description: scope.description,
      mode: index === scopes.length - 1 ? "bounded-mutation-candidate" : "read-only-measure",
      workloads: [...scope.workloads],
      allowed_paths: [...scope.allowed_paths],
    })),
    blast_radius: {
      guard_workloads: blastRadiusGuardWorkloads,
      reject_on_regression: request.objectives.map((objective) => objective.metric),
      compare_before_after: true,
    },
    mutation_policy: {
      allowed_paths: [...smallestScope.allowed_paths],
      smallest_scope_id: smallestScope.id,
      broad_scans_read_only: true,
    },
    outcome_ranking: rankOutcomes(request.candidates ?? [], request.objectives, smallestScope.allowed_paths),
    cache_recommendations: (request.cache_signals ?? []).map(cacheRecommendation),
    repair_handoff: repairHandoff(request, smallestScope, blastRadiusGuardWorkloads),
  }
}

export function createOptimizationCampaignRepairPackage(value: unknown): OptimizationCampaignRepairPackage {
  const plan = planOptimizationCampaign(value)
  const handoff = plan.repair_handoff
  const threshold = successThresholdFromObjectives(handoff.task_template.objectives)
  const evidenceRef = `evidence.jsonl#${handoff.task_template.finding_id}`
  const evidence = createEvidenceRecord({
    finding_id: handoff.task_template.finding_id,
    measured_facts: handoff.task_template.objectives.map((objective) => ({
      metric: objective.metric,
      before: objective.baseline,
      after: objective.baseline,
    })),
    symptoms: [{ id: "optimization-campaign-scope-selected", confidence: 0.8 }],
    hypotheses: [{ id: "bounded-scope-can-improve-objective-tradeoff", confidence: 0.7 }],
    repairs: [{ id: "bounded-optimization-repair", risk: "medium" }],
    verification: {
      workload: handoff.task_template.verification_workload,
      minimum_improvement_ratio: 0,
    },
  })

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "optimization-campaign-repair-package",
    status: "ready",
    safety: {
      provider_execution: false,
      repair_execution: false,
      autonomous_repair_enabled: false,
      telemetry_export: false,
    },
    plan,
    evidence,
    task: createAgentTask({
      finding_id: handoff.task_template.finding_id,
      evidence_paths: uniqueStrings([evidenceRef, ...handoff.task_template.evidence_paths]),
      allowed_paths: handoff.task_template.allowed_paths,
      required_tests: handoff.task_template.required_tests,
      commands: commandsForWorkloads(handoff.task_template.required_tests),
      verification_workload: handoff.task_template.verification_workload,
      success_threshold: threshold,
      rollback: handoff.rollback,
    }),
  }
}

export function addRequiredTestsToOptimizationCampaignRepairPackage(
  repairPackage: OptimizationCampaignRepairPackage,
  requiredTests: string[],
): OptimizationCampaignRepairPackage {
  const mergedRequiredTests = uniqueStrings([...repairPackage.task.required_tests, ...requiredTests])
  if (arraysEqual(mergedRequiredTests, repairPackage.task.required_tests)) return repairPackage

  return {
    ...repairPackage,
    task: createAgentTask({
      finding_id: repairPackage.task.finding_id,
      evidence_paths: repairPackage.task.evidence_paths,
      allowed_paths: repairPackage.task.allowed_paths,
      required_tests: mergedRequiredTests,
      commands: commandsForWorkloads(mergedRequiredTests),
      verification_workload: repairPackage.task.verification_workload,
      success_threshold: repairPackage.task.success_threshold,
      rollback: repairPackage.task.rollback,
    }),
  }
}

export function adviseCache(value: unknown): CacheAdviceResult {
  const request = parseCacheAdviceRequest(value)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "cache-advice",
    recommendations: request.signals.map(cacheRecommendation),
  }
}

export function optimizeOutcomes(value: unknown): OutcomeOptimizationResult {
  const request = parseOutcomeOptimizationRequest(value)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "outcome-optimization",
    strategy: "constraint-aware-weighted-utility",
    ranking: rankOutcomes(request.candidates, request.objectives, request.allowed_paths),
  }
}

function repairHandoff(
  request: OptimizationCampaignRequest,
  smallestScope: OptimizationScope,
  blastRadiusGuardWorkloads: string[],
): OptimizationCampaignRepairHandoff {
  return {
    schema_version: 1,
    mode: "explicit-bounded-repair",
    provider_execution: false,
    repair_execution: false,
    source_control_required: true,
    characterization_required: true,
    mutation_scope_id: smallestScope.id,
    task_template: {
      finding_id: `optimization-campaign:${request.application.id}:${smallestScope.id}`,
      evidence_paths: campaignEvidencePaths(request, smallestScope),
      allowed_paths: [...smallestScope.allowed_paths],
      required_tests: uniqueStrings([...smallestScope.workloads, ...(smallestScope.guard_workloads ?? [])]),
      verification_workload: smallestScope.workloads[0] ?? "replace-with-verification-workload",
      guard_workloads: [...blastRadiusGuardWorkloads],
      objectives: request.objectives.map((objective) => ({
        metric: objective.metric,
        direction: objective.direction,
        baseline: objective.baseline,
        ...(objective.hard_min === undefined ? {} : { hard_min: objective.hard_min }),
        ...(objective.hard_max === undefined ? {} : { hard_max: objective.hard_max }),
      })),
    },
    adapter_gate: {
      allowed_adapter_modes: ["scripted", "command"],
      command_provider_requires_host_allowlist: true,
      supported_provider_catalog_optional: true,
    },
    rollback: [
      "missing stable characterization evidence",
      "patch edits outside mutation scope",
      "any guard workload regresses",
      "verification metric violates hard constraint or fails to improve weighted utility",
      "source-control handoff is dirty or missing review",
    ],
    explicit_commands: [
      ["performance-lab", "agent", "run-campaign", "--execute", "<campaign-run-json>"],
      ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      ["performance-lab", "agent", "prepare-campaign-repair", "<output-dir>", "<campaign-request-json>"],
      ["performance-lab", "agent", "plan-next", "<output-dir>"],
      ["performance-lab", "agent", "adapter-readiness", "<output-dir>", "<readiness-request-json-file>"],
      ["performance-lab", "agent", "review-attempt-id", "<output-dir>", "<attempt-id>", "--decision", "<decision>"],
      ["performance-lab", "agent", "release-gate", "--support-catalog", "<agent-adapter-support.json>"],
      [
        "performance-lab",
        "agent",
        "run-attempt",
        "<output-dir>",
        "<attempt-request-json-file>",
        "--support-catalog",
        "<agent-adapter-support.json>",
      ],
      ["performance-lab", "agent", "attempts", "<output-dir>"],
      ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
    ],
  }
}

function successThresholdFromObjectives(objectives: OptimizationCampaignRepairHandoff["task_template"]["objectives"]) {
  const preferred =
    objectives.find((objective) => objective.direction === "minimize" && objective.hard_max !== undefined) ??
    objectives.find((objective) => objective.hard_max !== undefined) ??
    objectives.find((objective) => objective.direction === "minimize") ??
    objectives[0]
  return {
    metric: preferred?.metric ?? "optimization_score",
    max: preferred?.hard_max ?? preferred?.baseline ?? 0,
  }
}

function commandsForWorkloads(workloads: string[]) {
  return uniqueStrings(workloads.map(commandForWorkload))
}

function commandForWorkload(workload: string) {
  if (workload === "verify") return "bun run verify"
  if (workload === "agent-plan-next") return "performance-lab agent plan-next <output-dir>"
  if (workload === "agent-preflight") return "performance-lab agent preflight <repo-root>"
  if (workload === "agent-run-target") return "performance-lab agent run-target --execute <target-config-json>"
  if (workload === "self-profile") {
    return "performance-lab --self-profile-command performance-lab --self-profile-arg agent --self-profile-arg readiness"
  }
  return workload
}

function campaignEvidencePaths(request: OptimizationCampaignRequest, smallestScope: OptimizationScope) {
  const refs = (request.cache_signals ?? [])
    .filter((signal) => signal.scope_id === smallestScope.id)
    .flatMap((signal) => signal.evidence_refs)
  return refs.length > 0
    ? uniqueStrings(refs)
    : [`evidence.jsonl#optimization-campaign:${request.application.id}:${smallestScope.id}`]
}

function parseOptimizationCampaignRequest(value: unknown): OptimizationCampaignRequest {
  if (!isObject(value)) throw new Error("optimization campaign request must be an object")
  if (value.schema_version !== 1) throw new Error("optimization campaign schema_version must be 1")
  if (!isObject(value.application)) throw new Error("optimization campaign application must be an object")
  if (!isString(value.application.id)) throw new Error("optimization campaign application.id is required")
  if (!isString(value.application.kind)) throw new Error("optimization campaign application.kind is required")
  if (!Array.isArray(value.application.entrypoints))
    throw new Error("optimization campaign application.entrypoints must be an array")
  if (!Array.isArray(value.scopes) || value.scopes.length === 0)
    throw new Error("optimization campaign scopes must be a non-empty array")
  if (!Array.isArray(value.objectives) || value.objectives.length === 0)
    throw new Error("optimization campaign objectives must be a non-empty array")

  const request: OptimizationCampaignRequest = {
    schema_version: 1,
    application: {
      id: value.application.id,
      kind: value.application.kind,
      entrypoints: stringArray(value.application.entrypoints, "optimization campaign application.entrypoints", {
        nonEmpty: true,
      }),
    },
    scopes: value.scopes.map((scope, index) => parseScope(scope, index)),
    objectives: value.objectives.map((objective, index) => parseObjective(objective, index)),
  }
  if (value.target_scope_id !== undefined) {
    if (!isString(value.target_scope_id))
      throw new Error("optimization campaign target_scope_id must be a non-empty string")
    request.target_scope_id = value.target_scope_id
  }
  if (value.candidates !== undefined) {
    if (!Array.isArray(value.candidates)) throw new Error("optimization campaign candidates must be an array")
    request.candidates = value.candidates.map((candidate, index) => parseCandidate(candidate, index))
  }
  if (value.cache_signals !== undefined) {
    if (!Array.isArray(value.cache_signals)) throw new Error("optimization campaign cache_signals must be an array")
    request.cache_signals = value.cache_signals.map((signal, index) => parseCacheSignal(signal, index))
  }
  return request
}

function parseCacheAdviceRequest(value: unknown): CacheAdviceRequest {
  if (!isObject(value)) throw new Error("cache advice request must be an object")
  if (value.schema_version !== undefined && value.schema_version !== 1)
    throw new Error("cache advice schema_version must be 1")
  if (!Array.isArray(value.signals)) throw new Error("cache advice signals must be an array")
  return {
    ...(value.schema_version === 1 ? { schema_version: 1 } : {}),
    signals: value.signals.map((signal, index) => parseCacheSignal(signal, index)),
  }
}

function parseOutcomeOptimizationRequest(value: unknown): OutcomeOptimizationRequest {
  if (!isObject(value)) throw new Error("outcome optimization request must be an object")
  if (value.schema_version !== undefined && value.schema_version !== 1)
    throw new Error("outcome optimization schema_version must be 1")
  if (!Array.isArray(value.objectives) || value.objectives.length === 0) {
    throw new Error("outcome optimization objectives must be a non-empty array")
  }
  if (!Array.isArray(value.candidates)) throw new Error("outcome optimization candidates must be an array")
  return {
    ...(value.schema_version === 1 ? { schema_version: 1 } : {}),
    objectives: value.objectives.map((objective, index) => parseObjective(objective, index)),
    candidates: value.candidates.map((candidate, index) => parseCandidate(candidate, index)),
    allowed_paths: stringArray(value.allowed_paths, "outcome optimization allowed_paths", { nonEmpty: true }),
  }
}

function parseScope(value: unknown, index: number): OptimizationScope {
  const prefix = `optimization campaign scopes[${index}]`
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  if (!isString(value.id)) throw new Error(`${prefix}.id is required`)
  if (!isScopeLevel(value.level)) throw new Error(`${prefix}.level is invalid`)
  if (!isString(value.description)) throw new Error(`${prefix}.description is required`)
  if (value.parent_id !== undefined && !isString(value.parent_id))
    throw new Error(`${prefix}.parent_id must be a non-empty string`)
  const scope: OptimizationScope = {
    id: value.id,
    level: value.level,
    description: value.description,
    allowed_paths: stringArray(value.allowed_paths, `${prefix}.allowed_paths`, { nonEmpty: true }),
    workloads: stringArray(value.workloads, `${prefix}.workloads`, { nonEmpty: true }),
  }
  if (value.parent_id !== undefined) scope.parent_id = value.parent_id
  if (value.guard_workloads !== undefined)
    scope.guard_workloads = stringArray(value.guard_workloads, `${prefix}.guard_workloads`)
  return scope
}

function parseObjective(value: unknown, index: number): OptimizationObjective {
  const prefix = `optimization campaign objectives[${index}]`
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  if (!isString(value.metric)) throw new Error(`${prefix}.metric is required`)
  if (value.direction !== "minimize" && value.direction !== "maximize")
    throw new Error(`${prefix}.direction is invalid`)
  if (!isNonNegativeNumber(value.weight)) throw new Error(`${prefix}.weight must be a non-negative number`)
  if (!isNumber(value.baseline)) throw new Error(`${prefix}.baseline must be a number`)
  const objective: OptimizationObjective = {
    metric: value.metric,
    direction: value.direction,
    weight: value.weight,
    baseline: value.baseline,
  }
  if (value.hard_min !== undefined) {
    if (!isNumber(value.hard_min)) throw new Error(`${prefix}.hard_min must be a number`)
    objective.hard_min = value.hard_min
  }
  if (value.hard_max !== undefined) {
    if (!isNumber(value.hard_max)) throw new Error(`${prefix}.hard_max must be a number`)
    objective.hard_max = value.hard_max
  }
  return objective
}

function parseCandidate(value: unknown, index: number): OptimizationOutcomeCandidate {
  const prefix = `optimization campaign candidates[${index}]`
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  if (!isString(value.id)) throw new Error(`${prefix}.id is required`)
  if (!isString(value.description)) throw new Error(`${prefix}.description is required`)
  if (!isObject(value.metrics)) throw new Error(`${prefix}.metrics must be an object`)
  return {
    id: value.id,
    description: value.description,
    metrics: numberRecord(value.metrics, `${prefix}.metrics`),
    changed_paths: stringArray(value.changed_paths, `${prefix}.changed_paths`),
  }
}

function parseCacheSignal(value: unknown, index: number): CacheOpportunitySignal {
  const prefix = `optimization campaign cache_signals[${index}]`
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  if (!isString(value.id)) throw new Error(`${prefix}.id is required`)
  if (!isString(value.scope_id)) throw new Error(`${prefix}.scope_id is required`)
  if (!isString(value.operation)) throw new Error(`${prefix}.operation is required`)
  const evidenceRefs = artifactRefArray(value.evidence_refs, `${prefix}.evidence_refs`)
  if (typeof value.deterministic !== "boolean") throw new Error(`${prefix}.deterministic must be a boolean`)
  if (!isNonNegativeNumber(value.repeated_inputs))
    throw new Error(`${prefix}.repeated_inputs must be a non-negative number`)
  if (!isNonNegativeNumber(value.unique_inputs))
    throw new Error(`${prefix}.unique_inputs must be a non-negative number`)
  if (value.repeated_inputs > 0 && value.unique_inputs < 1)
    throw new Error(`${prefix}.unique_inputs must be at least 1 when repeated_inputs is positive`)
  if (value.unique_inputs > value.repeated_inputs)
    throw new Error(`${prefix}.unique_inputs cannot exceed repeated_inputs`)
  if (!isNonNegativeNumber(value.compute_ms_total))
    throw new Error(`${prefix}.compute_ms_total must be a non-negative number`)
  if (!isNonNegativeNumber(value.mutation_rate))
    throw new Error(`${prefix}.mutation_rate must be a non-negative number`)
  if (!isNonNegativeNumber(value.memory_headroom_mb))
    throw new Error(`${prefix}.memory_headroom_mb must be a non-negative number`)
  if (!isNonNegativeNumber(value.estimated_entry_bytes))
    throw new Error(`${prefix}.estimated_entry_bytes must be a non-negative number`)
  if (!isCacheAccessPattern(value.access_pattern)) throw new Error(`${prefix}.access_pattern is invalid`)
  if (typeof value.input_fingerprint_available !== "boolean")
    throw new Error(`${prefix}.input_fingerprint_available must be a boolean`)
  return {
    id: value.id,
    scope_id: value.scope_id,
    operation: value.operation,
    evidence_refs: evidenceRefs,
    deterministic: value.deterministic,
    repeated_inputs: value.repeated_inputs,
    unique_inputs: value.unique_inputs,
    compute_ms_total: value.compute_ms_total,
    mutation_rate: value.mutation_rate,
    memory_headroom_mb: value.memory_headroom_mb,
    estimated_entry_bytes: value.estimated_entry_bytes,
    access_pattern: value.access_pattern,
    input_fingerprint_available: value.input_fingerprint_available,
  }
}

function selectZoomLadder(scopes: OptimizationScope[], targetScopeId: string | undefined) {
  const byId = new Map<string, OptimizationScope>()
  for (const scope of scopes) {
    if (byId.has(scope.id)) throw new Error(`optimization campaign duplicate scope id ${scope.id}`)
    byId.set(scope.id, scope)
  }
  for (const scope of scopes) {
    if (scope.parent_id !== undefined && !byId.has(scope.parent_id))
      throw new Error(`optimization campaign scope ${scope.id} references unknown parent_id ${scope.parent_id}`)
  }

  const parentIds = new Set(scopes.flatMap((scope) => (scope.parent_id ? [scope.parent_id] : [])))
  const leaves = scopes.filter((scope) => !parentIds.has(scope.id))
  const selectedScopeId = targetScopeId ?? singleLeafId(leaves)
  const selected = byId.get(selectedScopeId)
  if (!selected) throw new Error(`optimization campaign target_scope_id ${selectedScopeId} was not found`)
  if (parentIds.has(selected.id))
    throw new Error(`optimization campaign target_scope_id ${selectedScopeId} must identify a leaf scope`)

  const chain: OptimizationScope[] = []
  const seen = new Set<string>()
  let cursor: OptimizationScope | undefined = selected
  while (cursor) {
    if (seen.has(cursor.id)) throw new Error(`optimization campaign scope ancestry has a cycle at ${cursor.id}`)
    seen.add(cursor.id)
    chain.push(cursor)
    cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined
  }
  return chain.reverse().toSorted((a, b) => scopeOrder[a.level] - scopeOrder[b.level])
}

function validateCacheSignalScopeRefs(signals: CacheOpportunitySignal[], scopes: OptimizationScope[]) {
  const scopeIds = new Set(scopes.map((scope) => scope.id))
  signals.forEach((signal, index) => {
    if (!scopeIds.has(signal.scope_id)) {
      throw new Error(
        `optimization campaign cache_signals[${index}].scope_id references unknown scope_id ${signal.scope_id}`,
      )
    }
  })
}

function singleLeafId(leaves: OptimizationScope[]) {
  if (leaves.length === 1 && leaves[0]) return leaves[0].id
  throw new Error("optimization campaign target_scope_id is required when multiple leaf scopes are present")
}

function guardWorkloads(scopes: OptimizationScope[]) {
  return uniqueStrings(scopes.flatMap((scope) => [...scope.workloads, ...(scope.guard_workloads ?? [])])).sort()
}

function rankOutcomes(
  candidates: OptimizationOutcomeCandidate[],
  objectives: OptimizationObjective[],
  allowedPaths: string[],
): OptimizationOutcomeDecision[] {
  const localMinima = localExtrema(candidates, objectives, "minimize")
  const localMaxima = localExtrema(candidates, objectives, "maximize")
  const decisions = candidates.map((candidate) => {
    const objectiveRejections = objectiveViolations(candidate, objectives)
    const scopeRejections = scopeViolations(candidate, allowedPaths)
    const rejection_reasons = [...objectiveRejections, ...scopeRejections]
    return {
      id: candidate.id,
      description: candidate.description,
      decision: "viable" as OptimizationCandidateDecision,
      utility: round2(utility(candidate, objectives)),
      locally_minimizes: objectives
        .filter((objective) => objective.direction === "minimize" && localMinima[objective.metric] === candidate.id)
        .map((objective) => objective.metric),
      locally_maximizes: objectives
        .filter((objective) => objective.direction === "maximize" && localMaxima[objective.metric] === candidate.id)
        .map((objective) => objective.metric),
      rejection_reasons,
      rationale: outcomeRationale(objectiveRejections, scopeRejections),
      changed_paths: [...candidate.changed_paths],
    }
  })
  const viable = decisions
    .filter((decision) => decision.rejection_reasons.length === 0)
    .toSorted((a, b) => b.utility - a.utility)
  const preferred = viable[0]
  return decisions
    .map((decision) => {
      if (decision.rejection_reasons.length > 0) return { ...decision, decision: "rejected" as const }
      if (decision.id === preferred?.id)
        return {
          ...decision,
          decision: "preferred" as const,
          rationale: [...decision.rationale, "best constraint-aware utility among viable candidates"],
        }
      return decision
    })
    .toSorted(
      (a, b) =>
        decisionOrder(a.decision) - decisionOrder(b.decision) || b.utility - a.utility || a.id.localeCompare(b.id),
    )
}

function outcomeRationale(objectiveRejections: string[], scopeRejections: string[]) {
  if (objectiveRejections.length === 0 && scopeRejections.length === 0) return ["satisfies hard objective constraints"]
  return [
    ...(objectiveRejections.length > 0 ? ["violates hard objective constraints"] : []),
    ...(scopeRejections.length > 0 ? ["violates mutation scope constraints"] : []),
  ]
}

function localExtrema(
  candidates: OptimizationOutcomeCandidate[],
  objectives: OptimizationObjective[],
  direction: OptimizationObjectiveDirection,
) {
  const result: Record<string, string | undefined> = {}
  for (const objective of objectives.filter((objective) => objective.direction === direction)) {
    const ranked = candidates
      .filter((candidate) => typeof candidate.metrics[objective.metric] === "number")
      .toSorted((a, b) =>
        direction === "minimize"
          ? (a.metrics[objective.metric] ?? 0) - (b.metrics[objective.metric] ?? 0)
          : (b.metrics[objective.metric] ?? 0) - (a.metrics[objective.metric] ?? 0),
      )
    result[objective.metric] = ranked[0]?.id
  }
  return result
}

function objectiveViolations(candidate: OptimizationOutcomeCandidate, objectives: OptimizationObjective[]) {
  return objectives.flatMap((objective) => {
    const value = candidate.metrics[objective.metric]
    if (typeof value !== "number") return [`${objective.metric} is missing`]
    if (objective.hard_max !== undefined && value > objective.hard_max)
      return [`${objective.metric} exceeds hard_max ${objective.hard_max}`]
    if (objective.hard_min !== undefined && value < objective.hard_min)
      return [`${objective.metric} is below hard_min ${objective.hard_min}`]
    return []
  })
}

function scopeViolations(candidate: OptimizationOutcomeCandidate, allowedPaths: string[]) {
  const outsidePaths = candidate.changed_paths.filter((path) => !isAllowedPath(path, allowedPaths))
  return outsidePaths.length > 0 ? [`changed_paths outside mutation scope: ${outsidePaths.join(", ")}`] : []
}

function isAllowedPath(path: string, allowedPaths: string[]) {
  if (!isSafeRepoRelativePath(path)) return false
  return allowedPaths.some((allowedPath) => {
    const normalizedAllowedPath = normalizeRelativePath(allowedPath)
    if (normalizedAllowedPath === ".") return true
    return isSafeRepoRelativePath(allowedPath) && pathContains(allowedPath, path)
  })
}

function normalizeRelativePath(path: string) {
  const normalized = path.replaceAll("\\", "/").replace(/\/+$/, "")
  return normalized.length === 0 ? "." : normalized
}

function utility(candidate: OptimizationOutcomeCandidate, objectives: OptimizationObjective[]) {
  return objectives.reduce((sum, objective) => {
    const value = candidate.metrics[objective.metric]
    if (typeof value !== "number" || objective.baseline === 0) return sum
    const delta =
      objective.direction === "minimize"
        ? (objective.baseline - value) / Math.abs(objective.baseline)
        : (value - objective.baseline) / Math.abs(objective.baseline)
    return sum + delta * objective.weight
  }, 0)
}

function decisionOrder(decision: OptimizationCandidateDecision) {
  if (decision === "preferred") return 0
  if (decision === "viable") return 1
  return 2
}

function cacheRecommendation(signal: CacheOpportunitySignal): CacheRecommendation {
  const potentialHitRate =
    signal.repeated_inputs <= 0 ? 0 : (signal.repeated_inputs - signal.unique_inputs) / signal.repeated_inputs
  const memoryBudgetMb = Math.max(1, Math.ceil((signal.unique_inputs * signal.estimated_entry_bytes) / 1024 / 1024))
  const rejectionReasons = [
    ...(signal.deterministic ? [] : ["operation is not deterministic"]),
    ...(signal.input_fingerprint_available ? [] : ["input fingerprint is unavailable"]),
    ...(potentialHitRate >= 0.2 ? [] : [`potential hit rate ${round2(potentialHitRate).toFixed(2)} is below 0.20`]),
    ...(signal.mutation_rate <= 0.3 ? [] : [`mutation rate ${round2(signal.mutation_rate).toFixed(2)} is above 0.30`]),
    ...(memoryBudgetMb <= signal.memory_headroom_mb
      ? []
      : [`estimated cache budget ${memoryBudgetMb} MB exceeds memory headroom`]),
  ]
  if (rejectionReasons.length > 0) {
    return {
      id: signal.id,
      scope_id: signal.scope_id,
      operation: signal.operation,
      evidence_refs: [...signal.evidence_refs],
      decision: "do-not-cache",
      strategy: "none",
      rejection_reasons: rejectionReasons,
    }
  }

  return {
    id: signal.id,
    scope_id: signal.scope_id,
    operation: signal.operation,
    evidence_refs: [...signal.evidence_refs],
    decision: "recommend-cache",
    strategy: cacheStrategy(signal),
    policy: {
      max_entries: signal.unique_inputs,
      invalidation: "input-fingerprint-and-source-version",
      admission: "cache only after characterization confirms repeated stable inputs",
    },
    expected: {
      potential_hit_rate: round2(potentialHitRate),
      memory_budget_mb: memoryBudgetMb,
    },
    verification: [
      "characterize repeated stable inputs",
      "prove cache invalidation correctness",
      "measure hit rate",
      "verify p95_ms improves without RSS regression beyond policy",
    ],
  }
}

function cacheStrategy(signal: CacheOpportunitySignal): "bounded-lru" | "bounded-lfu" | "persistent-artifact-cache" {
  if (signal.access_pattern === "popular") return "bounded-lfu"
  if (signal.compute_ms_total > 5_000 && signal.mutation_rate < 0.05) return "persistent-artifact-cache"
  return "bounded-lru"
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

function arraysEqual<T>(left: T[], right: T[]) {
  return left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}

function stringArray(value: unknown, path: string, options?: { nonEmpty?: boolean }) {
  if (!Array.isArray(value)) throw new Error(`${path} must be an array`)
  if (options?.nonEmpty && value.length === 0) throw new Error(`${path} must be a non-empty array`)
  return value.map((item, index) => {
    if (!isString(item)) throw new Error(`${path}[${index}] must be a non-empty string`)
    return item
  })
}

function artifactRefArray(value: unknown, path: string) {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${path} must be a non-empty array`)
  const refs = stringArray(value, path, { nonEmpty: true })
  return refs.map((ref, index) => {
    if (!isRelativeArtifactRef(ref)) throw new Error(`${path}[${index}] must be a relative artifact ref`)
    return ref
  })
}

function isRelativeArtifactRef(value: string) {
  return (
    !/^[A-Za-z]:[\\/]/.test(value) &&
    !value.startsWith("/") &&
    !value.startsWith("\\") &&
    !value.includes("..") &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)
  )
}

function numberRecord(value: Record<string, unknown>, path: string) {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!isNumber(item)) throw new Error(`${path}.${key} must be a number`)
      return [key, item]
    }),
  )
}

function isScopeLevel(value: unknown): value is OptimizationScopeLevel {
  return typeof value === "string" && value in scopeOrder
}

function isCacheAccessPattern(value: unknown): value is CacheAccessPattern {
  return value === "recent" || value === "popular" || value === "uniform"
}

function isNonNegativeNumber(value: unknown): value is number {
  return isNumber(value) && value >= 0
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}
