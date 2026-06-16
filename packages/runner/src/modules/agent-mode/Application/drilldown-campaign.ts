import { readFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import {
  type AgentTask,
  type DiagnosticFinding,
  type EvidenceRecord,
  type RunManifest,
  type RunSummary,
  type RunnerConfig,
  type TargetAppConfig,
  isRunnerResourceProfileId,
} from "../../../contracts/index.ts"

export type DrilldownCampaignRequest = {
  schema_version: 1
  output_dirs?: string[]
  coverage_summary?: string
  output_root?: string
  stabilization_repetitions?: number
  max_depth?: number
}

export type DrilldownMetricFamily = "memory" | "speed" | "resource"

export type DrilldownCampaignPlan = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-drilldown-campaign-plan"
  status: "ready" | "no-findings"
  safety: {
    target_execution: false
    provider_execution: false
    repair_execution: false
    autonomous_repair_enabled: false
    telemetry_default: "off"
  }
  artifact_modes: {
    normal_mode: boolean
    agent_mode: boolean
  }
  requested_depth: number
  coverage_source?: {
    kind: "coverage-summary"
    path: string
    selected_run_count: number
  }
  findings: DrilldownFindingPlan[]
  lineage: DrilldownLineageNode[]
  planned_artifacts: string[]
  next_commands: string[][]
}

export type DrilldownFindingPlan = {
  workflow_id: string
  finding_id: string
  severity: DiagnosticFinding["severity"]
  metric_family: DrilldownMetricFamily
  title: string
  source: {
    output_dir: string
    summary_ref: string
    manifest_ref: string
    agent_evidence_refs: string[]
    agent_task_refs: string[]
  }
  stabilization: {
    status: "planned" | "needs-target-config"
    repetitions: number
    target_configs: TargetAppConfig[]
    decision_policy: {
      stable_if: string[]
      inconclusive_if: string[]
    }
  }
  attribution: {
    required_artifacts: string[]
    initial_hypotheses: string[]
    questions: string[]
  }
  zoom_targets: Array<{
    id: string
    purpose: "one-level-down-attribution"
    target_config: TargetAppConfig
    reads_before_run: string[]
  }>
  repair_handoff: {
    status: "blocked-until-stable-drilldown"
    reason: string
    provider_execution: false
    repair_execution: false
  }
}

export type DrilldownLineageNode = {
  root_finding_ref: string
  status: "needs-stabilization"
  levels: Array<{
    depth: number
    kind: "workflow-finding" | "stability-repeat" | "zoom-target"
    refs: string[]
  }>
}

type RunArtifacts = {
  output_dir: string
  requested_workflow_id?: string
  summary: RunSummary
  manifest: RunManifest
  evidence: EvidenceRecord[]
  tasks: AgentTask[]
}

type RequestedRunRef = {
  output_dir: string
  workflow_id?: string
}

type DrilldownTargetShape = Omit<TargetAppConfig["target"], "id">

type DrilldownTargetSource = {
  workflow_id?: string
  target: DrilldownTargetShape
  workload: TargetAppConfig["measurement"]["workload"]
  mode: TargetAppConfig["measurement"]["mode"]
  duration_ms: number
  cache_mode: TargetAppConfig["measurement"]["cache_mode"]
  sample_ms?: number
  serve_start_timeout_ms?: number
  cdp_metrics?: boolean
  cdp_endpoint?: string
  cdp_timeout_ms?: number
  electron_sidecar_commands?: string[]
  ui_trace?: TargetAppConfig["measurement"]["ui_trace"]
  runtime_trace?: TargetAppConfig["measurement"]["runtime_trace"]
  resource_profile?: TargetAppConfig["measurement"]["resource_profile"]
  snapshot_rss_mb?: number
  snapshot_growth_mb?: number
  file_count?: number
  file_size_kb?: number
  improvement_scope: TargetAppConfig["improvement_scope"]
}

type HarnessConfigLike = {
  workload: TargetAppConfig["measurement"]["workload"]
  mode: TargetAppConfig["measurement"]["mode"]
  duration_ms: number
  cache_mode: TargetAppConfig["measurement"]["cache_mode"]
  repo_dir: string
  desktop_command: string
  desktop_args: string[]
  agent_improvement_scope: TargetAppConfig["improvement_scope"]
  agent_workflow_id?: string
  sample_ms?: number
  serve_start_timeout_ms?: number
  cdp_metrics?: boolean
  cdp_endpoint?: string
  cdp_timeout_ms?: number
  electron_sidecar_commands?: string[]
  ui_trace_control?: string
  ui_trace_levels?: string[]
  ui_trace_scenarios?: string[]
  ui_trace_scenario_budget_ms?: number
  runtime_trace_packs?: string[]
  runtime_trace_symptoms?: string[]
  resource_profile?: unknown
  snapshot_rss_mb?: number
  snapshot_growth_mb?: number
  file_count?: number
  file_size_kb?: number
  target_env_policy?: string
  target_env?: Record<string, string>
  target_env_allowlist?: string[]
}

const DEFAULT_STABILIZATION_REPETITIONS = 2
const DEFAULT_MAX_DEPTH = 1
const TARGET_APP_DRILLDOWN_WORKLOADS = new Set([
  "desktop-webkit",
  "electron-pressure",
  "ui-trace",
  "cli-trace",
  "startup-trace",
  "server-trace",
  "tui-trace",
  "ipc-trace",
  "io-artifact-trace",
  "agent-loop-trace",
])

export async function planDrilldownCampaign(value: unknown): Promise<DrilldownCampaignPlan> {
  const request = parseDrilldownCampaignRequest(value)
  const runRefs = await requestedRunRefs(request)
  const runs = await Promise.all(runRefs.map(readRunArtifacts))
  const outputRoot = resolve(
    request.output_root ?? join(dirname(runRefs[0]?.output_dir ?? process.cwd()), "drilldown-campaign"),
  )
  const repetitions = request.stabilization_repetitions ?? DEFAULT_STABILIZATION_REPETITIONS
  const maxDepth = request.max_depth ?? DEFAULT_MAX_DEPTH
  const findings = runs.flatMap((run) =>
    run.summary.findings.map((finding) => findingPlan({ run, finding, outputRoot, repetitions })),
  )

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-drilldown-campaign-plan",
    status: findings.length > 0 ? "ready" : "no-findings",
    safety: {
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      autonomous_repair_enabled: false,
      telemetry_default: "off",
    },
    artifact_modes: {
      normal_mode: runs.length > 0,
      agent_mode: findings.some(
        (finding) => finding.source.agent_evidence_refs.length > 0 || finding.source.agent_task_refs.length > 0,
      ),
    },
    requested_depth: maxDepth,
    ...(request.coverage_summary
      ? {
          coverage_source: {
            kind: "coverage-summary" as const,
            path: request.coverage_summary,
            selected_run_count: runRefs.length,
          },
        }
      : {}),
    findings,
    lineage: findings.map(lineageNode),
    planned_artifacts: ["drilldown-plan.json", "finding-lineage.json", "zoom-targets.jsonl", "stability-results.jsonl"],
    next_commands: [
      ["performance-lab", "agent", "run-target", "--execute", "<drilldown-target-config-json>"],
      ["performance-lab", "agent", "drilldown-campaign", "<drilldown-request-json>"],
      ["performance-lab", "agent", "plan-next", "<stable-zoom-output-dir>"],
    ],
  }
}

function parseDrilldownCampaignRequest(value: unknown): DrilldownCampaignRequest {
  if (!isRecord(value)) throw new Error("drilldown campaign request must be an object")
  if (value.schema_version !== 1) throw new Error("drilldown campaign schema_version must be 1")
  const outputDirs = optionalStringArray(value.output_dirs, "drilldown campaign output_dirs")
  if (outputDirs && outputDirs.length === 0) throw new Error("drilldown campaign output_dirs must not be empty")
  if (value.coverage_summary !== undefined && !isNonEmptyString(value.coverage_summary)) {
    throw new Error("drilldown campaign coverage_summary must be a non-empty string")
  }
  if (!outputDirs && value.coverage_summary === undefined) {
    throw new Error("drilldown campaign requires output_dirs or coverage_summary")
  }
  if (outputDirs && value.coverage_summary !== undefined) {
    throw new Error("drilldown campaign accepts either output_dirs or coverage_summary, not both")
  }
  if (value.output_root !== undefined && !isNonEmptyString(value.output_root)) {
    throw new Error("drilldown campaign output_root must be a non-empty string")
  }
  const repetitions = optionalPositiveInteger(value.stabilization_repetitions, "stabilization_repetitions")
  const maxDepth = optionalPositiveInteger(value.max_depth, "max_depth")
  return {
    schema_version: 1,
    ...(outputDirs ? { output_dirs: outputDirs } : {}),
    ...(typeof value.coverage_summary === "string" ? { coverage_summary: value.coverage_summary } : {}),
    ...(typeof value.output_root === "string" ? { output_root: value.output_root } : {}),
    ...(repetitions === undefined ? {} : { stabilization_repetitions: repetitions }),
    ...(maxDepth === undefined ? {} : { max_depth: maxDepth }),
  }
}

async function requestedRunRefs(request: DrilldownCampaignRequest): Promise<RequestedRunRef[]> {
  if (request.output_dirs) return uniqueStrings(request.output_dirs.map((path) => resolve(path))).map((output_dir) => ({ output_dir }))
  if (!request.coverage_summary) return []
  const summary = JSON.parse(await readFile(request.coverage_summary, "utf8")) as unknown
  if (!isRecord(summary)) throw new Error("drilldown campaign coverage_summary must be a JSON object")
  const warnings = Array.isArray(summary.warnings) ? summary.warnings : []
  const refs: RequestedRunRef[] = []
  const seen = new Set<string>()
  for (const warning of warnings) {
    if (!isRecord(warning)) continue
    const output = warning.run_output_dir ?? warning.output_dir ?? warning.output
    if (typeof output !== "string" || output.length === 0) continue
    const outputDir = resolve(output)
    if (seen.has(outputDir)) continue
    seen.add(outputDir)
    refs.push({
      output_dir: outputDir,
      ...(typeof warning.workflow_id === "string" && warning.workflow_id.length > 0
        ? { workflow_id: warning.workflow_id }
        : {}),
    })
  }
  if (refs.length === 0) throw new Error("drilldown campaign coverage_summary has no warning run_output_dir entries")
  return refs
}

async function readRunArtifacts(ref: RequestedRunRef): Promise<RunArtifacts> {
  const outputDir = ref.output_dir
  const [summary, manifest, evidence, tasks] = await Promise.all([
    readJson<RunSummary>(join(outputDir, "summary.json")),
    readJson<RunManifest>(join(outputDir, "manifest.json")),
    readJsonl<EvidenceRecord>(join(outputDir, "evidence.jsonl")),
    readJsonl<AgentTask>(join(outputDir, "agent-tasks.jsonl")),
  ])
  return { output_dir: outputDir, ...(ref.workflow_id ? { requested_workflow_id: ref.workflow_id } : {}), summary, manifest, evidence, tasks }
}

function findingPlan(input: {
  run: RunArtifacts
  finding: DiagnosticFinding
  outputRoot: string
  repetitions: number
}): DrilldownFindingPlan {
  const workflowID = workflowIDFor(input.run)
  const metricFamily = metricFamilyFor(input.finding)
  const evidenceRefs = matchingEvidenceRefs(input.run, input.finding.id)
  const taskRefs = matchingTaskRefs(input.run, input.finding.id)
  const repeatConfigs = Array.from({ length: input.repetitions }, (_, index) =>
    targetConfigForRun({
      run: input.run,
      workflowID,
      finding: input.finding,
      outputRoot: input.outputRoot,
      kind: "stability",
      index,
      metricFamily,
    }),
  ).filter((config): config is TargetAppConfig => config !== undefined)
  const zoomConfig = targetConfigForRun({
    run: input.run,
    workflowID,
    finding: input.finding,
    outputRoot: input.outputRoot,
    kind: "zoom",
    index: 0,
    metricFamily,
  })

  return {
    workflow_id: workflowID,
    finding_id: input.finding.id,
    severity: input.finding.severity,
    metric_family: metricFamily,
    title: input.finding.title,
    source: {
      output_dir: input.run.output_dir,
      summary_ref: `${input.run.output_dir}/summary.json#${input.finding.id}`,
      manifest_ref: `${input.run.output_dir}/manifest.json`,
      agent_evidence_refs: evidenceRefs,
      agent_task_refs: taskRefs,
    },
    stabilization: {
      status: repeatConfigs.length > 0 ? "planned" : "needs-target-config",
      repetitions: input.repetitions,
      target_configs: repeatConfigs,
      decision_policy: {
        stable_if: [
          "same finding appears in at least two repeat runs",
          "metric remains above the task success threshold or original warning threshold",
          "growth or latency is attributable to the same phase or process role",
        ],
        inconclusive_if: [
          "repeat runs disagree on finding presence",
          "different process roles own the symptom across repeats",
          "measurement artifacts are missing or cleanup failed",
        ],
      },
    },
    attribution: attributionPlan(metricFamily),
    zoom_targets: zoomConfig
      ? [
          {
            id: `${slug(workflowID)}-${slug(input.finding.id)}-zoom-process-attribution`,
            purpose: "one-level-down-attribution",
            target_config: zoomConfig,
            reads_before_run: attributionPlan(metricFamily).required_artifacts,
          },
        ]
      : [],
    repair_handoff: {
      status: "blocked-until-stable-drilldown",
      reason: "repeat measurements and zoom attribution must confirm the finding before Repair Mode handoff",
      provider_execution: false,
      repair_execution: false,
    },
  }
}

function targetConfigForRun(input: {
  run: RunArtifacts
  workflowID: string
  finding: DiagnosticFinding
  outputRoot: string
  kind: "stability" | "zoom"
  index: number
  metricFamily: DrilldownMetricFamily
}): TargetAppConfig | undefined {
  const source = targetSourceFromManifest(input.run)
  if (!source) return undefined
  const outputRoot =
    input.kind === "stability"
      ? join(
          input.outputRoot,
          slug(input.workflowID),
          slug(input.finding.id),
          "stability",
          `repeat-${input.index + 1}`,
        )
      : join(input.outputRoot, slug(input.workflowID), slug(input.finding.id), "zoom", "process-attribution")
  const sampleMs = input.kind === "zoom" ? zoomSampleMs(source.sample_ms) : source.sample_ms

  return {
    schema_version: 1,
    agent_workflow_id:
      input.kind === "stability"
        ? `${input.workflowID}-drilldown-stability-${input.index + 1}`
        : `${input.workflowID}-drilldown-zoom-process-attribution`,
    target: {
      id: `${slug(input.workflowID)}-drilldown`,
      kind: source.target.kind,
      command: source.target.command,
      args: [...source.target.args],
      cwd: source.target.cwd,
      ...(source.target.env_policy ? { env_policy: source.target.env_policy } : {}),
    },
    measurement: {
      workload: source.workload,
      mode: source.mode,
      duration_ms: source.duration_ms,
      cache_mode: source.cache_mode,
      output_root: outputRoot,
      ...(sampleMs === undefined ? {} : { sample_ms: sampleMs }),
      ...(source.serve_start_timeout_ms === undefined ? {} : { serve_start_timeout_ms: source.serve_start_timeout_ms }),
      ...(source.cdp_metrics === undefined ? {} : { cdp_metrics: source.cdp_metrics }),
      ...(source.cdp_endpoint === undefined ? {} : { cdp_endpoint: source.cdp_endpoint }),
      ...(source.cdp_timeout_ms === undefined ? {} : { cdp_timeout_ms: source.cdp_timeout_ms }),
      ...(source.electron_sidecar_commands === undefined
        ? {}
        : { electron_sidecar_commands: [...source.electron_sidecar_commands] }),
      ...(source.ui_trace === undefined ? {} : { ui_trace: source.ui_trace }),
      ...(source.runtime_trace === undefined ? {} : { runtime_trace: source.runtime_trace }),
      ...(source.resource_profile === undefined ? {} : { resource_profile: source.resource_profile }),
      ...(source.snapshot_rss_mb === undefined ? {} : { snapshot_rss_mb: source.snapshot_rss_mb }),
      ...(input.kind === "zoom" && input.metricFamily === "memory"
        ? { snapshot_growth_mb: zoomSnapshotGrowthMb(input.finding, source.snapshot_growth_mb) }
        : source.snapshot_growth_mb === undefined
          ? {}
          : { snapshot_growth_mb: source.snapshot_growth_mb }),
      ...(source.file_count === undefined ? {} : { file_count: source.file_count }),
      ...(source.file_size_kb === undefined ? {} : { file_size_kb: source.file_size_kb }),
    },
    improvement_scope: {
      source_root: source.improvement_scope.source_root,
      allowed_paths: [...source.improvement_scope.allowed_paths],
      required_tests: [...source.improvement_scope.required_tests],
      verification: { command: source.improvement_scope.verification.command },
    },
  }
}

function attributionPlan(metricFamily: DrilldownMetricFamily): DrilldownFindingPlan["attribution"] {
  if (metricFamily === "speed") {
    return {
      required_artifacts: ["summary.json", "measurements.jsonl", "steps.jsonl", "run-events.jsonl"],
      initial_hypotheses: ["phase-localized-latency", "startup-or-soak-regression"],
      questions: [
        "Which measured step owns the latency delta?",
        "Does the timing repeat under the same command and cache mode?",
        "Does a narrower workload reproduce the same slow phase?",
      ],
    }
  }
  if (metricFamily === "resource") {
    return {
      required_artifacts: ["summary.json", "resources.jsonl", "samples.jsonl", "run-events.jsonl"],
      initial_hypotheses: ["resource-counter-growth", "cleanup-or-file-descriptor-leak"],
      questions: [
        "Which resource counter grows across the run?",
        "Does cleanup return the resource count to baseline?",
        "Which process owns the resource increase?",
      ],
    }
  }
  return {
    required_artifacts: ["summary.json", "samples.jsonl", "resources.jsonl", "run-events.jsonl"],
    initial_hypotheses: ["process-tree-rss-growth", "phase-localized-memory-growth"],
    questions: [
      "Which process or child process owns peak RSS?",
      "Does RSS keep growing after warmup?",
      "Does RSS return to baseline after cleanup?",
    ],
  }
}

function lineageNode(finding: DrilldownFindingPlan): DrilldownLineageNode {
  return {
    root_finding_ref: finding.source.summary_ref,
    status: "needs-stabilization",
    levels: [
      { depth: 0, kind: "workflow-finding", refs: [finding.source.summary_ref] },
      {
        depth: 1,
        kind: "stability-repeat",
        refs: finding.stabilization.target_configs.map((config) => config.agent_workflow_id ?? "drilldown-repeat"),
      },
      { depth: 1, kind: "zoom-target", refs: finding.zoom_targets.map((target) => target.id) },
    ],
  }
}

function metricFamilyFor(finding: DiagnosticFinding): DrilldownMetricFamily {
  const id = finding.id.toLowerCase()
  if (id.startsWith("memory.") || id.includes("rss") || id.includes("heap")) return "memory"
  if (id.startsWith("speed.") || id.includes("duration") || id.includes("latency") || id.includes("timing")) {
    return "speed"
  }
  return "resource"
}

function workflowIDFor(run: RunArtifacts): string {
  if (run.requested_workflow_id) return run.requested_workflow_id
  const source = targetSourceFromManifest(run)
  if (source?.workflow_id) return source.workflow_id
  return run.summary.run_id || basename(run.output_dir)
}

function matchingEvidenceRefs(run: RunArtifacts, findingID: string): string[] {
  return run.evidence
    .filter((record) => record.finding_id === findingID)
    .map((record) => `${run.output_dir}/evidence.jsonl#${record.finding_id}`)
}

function matchingTaskRefs(run: RunArtifacts, findingID: string): string[] {
  return run.tasks
    .filter((record) => record.finding_id === findingID)
    .map((record) => `${run.output_dir}/agent-tasks.jsonl#${record.finding_id}`)
}

function zoomSampleMs(sampleMs: number | undefined): number | undefined {
  if (sampleMs === undefined) return 500
  return Math.max(250, Math.floor(sampleMs / 2))
}

function targetSourceFromManifest(run: RunArtifacts): DrilldownTargetSource | undefined {
  const config = run.manifest.config
  if (isRunnerConfig(config) && config.agent_improvement_scope) {
    return {
      workflow_id: config.agent_workflow_id,
      target: {
        kind: config.target.kind,
        command: config.target.command,
        args: [...config.target.args],
        cwd: config.target.cwd,
        ...(config.target.env_policy ? { env_policy: config.target.env_policy } : {}),
      },
      workload: config.workload,
      mode: config.mode,
      duration_ms: config.duration_ms,
      cache_mode: config.cache_mode,
      ...(config.sample_ms === undefined ? {} : { sample_ms: config.sample_ms }),
      ...(config.serve_start_timeout_ms === undefined ? {} : { serve_start_timeout_ms: config.serve_start_timeout_ms }),
      ...(config.cdp_metrics === undefined ? {} : { cdp_metrics: config.cdp_metrics }),
      ...(config.cdp_endpoint === undefined ? {} : { cdp_endpoint: config.cdp_endpoint }),
      ...(config.cdp_timeout_ms === undefined ? {} : { cdp_timeout_ms: config.cdp_timeout_ms }),
      ...(config.electron_sidecar_commands === undefined
        ? {}
        : { electron_sidecar_commands: [...config.electron_sidecar_commands] }),
      ...(config.ui_trace === undefined ? {} : { ui_trace: config.ui_trace }),
      ...(config.runtime_trace === undefined ? {} : { runtime_trace: config.runtime_trace }),
      ...(resourceProfileFromUnknown(config.resource_profile) === undefined
        ? {}
        : { resource_profile: resourceProfileFromUnknown(config.resource_profile) }),
      ...(config.snapshot_rss_mb === undefined ? {} : { snapshot_rss_mb: config.snapshot_rss_mb }),
      ...(config.snapshot_growth_mb === undefined ? {} : { snapshot_growth_mb: config.snapshot_growth_mb }),
      ...(config.file_count === undefined ? {} : { file_count: config.file_count }),
      ...(config.file_size_kb === undefined ? {} : { file_size_kb: config.file_size_kb }),
      improvement_scope: config.agent_improvement_scope,
    }
  }
  if (!isHarnessConfigLike(config)) return undefined
  const envPolicy = targetEnvPolicyFromHarnessConfig(config)
  return {
    workflow_id: config.agent_workflow_id,
    target: {
      kind: "self-profile",
      command: config.desktop_command,
      args: [...config.desktop_args],
      cwd: config.repo_dir,
      ...(envPolicy ? { env_policy: envPolicy } : {}),
    },
    workload: config.workload,
    mode: config.mode,
      duration_ms: config.duration_ms,
      cache_mode: config.cache_mode,
      ...(config.sample_ms === undefined ? {} : { sample_ms: config.sample_ms }),
      ...(config.serve_start_timeout_ms === undefined ? {} : { serve_start_timeout_ms: config.serve_start_timeout_ms }),
      ...(config.cdp_metrics === undefined ? {} : { cdp_metrics: config.cdp_metrics }),
      ...(config.cdp_endpoint === undefined ? {} : { cdp_endpoint: config.cdp_endpoint }),
      ...(config.cdp_timeout_ms === undefined ? {} : { cdp_timeout_ms: config.cdp_timeout_ms }),
      ...(config.electron_sidecar_commands === undefined
        ? {}
        : { electron_sidecar_commands: [...config.electron_sidecar_commands] }),
      ...(uiTraceFromHarnessConfig(config) === undefined ? {} : { ui_trace: uiTraceFromHarnessConfig(config) }),
      ...(runtimeTraceFromHarnessConfig(config) === undefined
        ? {}
        : { runtime_trace: runtimeTraceFromHarnessConfig(config) }),
      ...(resourceProfileFromUnknown(config.resource_profile) === undefined
        ? {}
        : { resource_profile: resourceProfileFromUnknown(config.resource_profile) }),
      ...(config.snapshot_rss_mb === undefined ? {} : { snapshot_rss_mb: config.snapshot_rss_mb }),
      ...(config.snapshot_growth_mb === undefined ? {} : { snapshot_growth_mb: config.snapshot_growth_mb }),
      ...(config.file_count === undefined ? {} : { file_count: config.file_count }),
    ...(config.file_size_kb === undefined ? {} : { file_size_kb: config.file_size_kb }),
    improvement_scope: config.agent_improvement_scope,
  }
}

function zoomSnapshotGrowthMb(finding: DiagnosticFinding, fallback: number | undefined): number {
  const deltaBytes =
    typeof finding.evidence?.delta_rss_bytes === "number" && Number.isFinite(finding.evidence.delta_rss_bytes)
      ? finding.evidence.delta_rss_bytes
      : undefined
  if (!deltaBytes) return fallback ?? 64
  return Math.max(16, Math.ceil(deltaBytes / 1024 / 1024 / 2))
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T
}

async function readJsonl<T>(path: string): Promise<T[]> {
  let text = ""
  try {
    text = await readFile(path, "utf8")
  } catch {
    return []
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)
}

function isRunnerConfig(value: unknown): value is RunnerConfig {
  return (
    isRecord(value) &&
    isRecord(value.target) &&
    (value.target.kind === "desktop" || value.target.kind === "self-profile") &&
    typeof value.target.command === "string" &&
    Array.isArray(value.target.args) &&
    typeof value.target.cwd === "string" &&
    typeof value.workload === "string" &&
    (value.mode === "memory" || value.mode === "speed" || value.mode === "combined") &&
    typeof value.duration_ms === "number" &&
    typeof value.cache_mode === "string"
  )
}

function isHarnessConfigLike(value: unknown): value is HarnessConfigLike {
  if (!isRecord(value)) return false
  if (typeof value.workload !== "string" || !TARGET_APP_DRILLDOWN_WORKLOADS.has(value.workload)) return false
  if (value.mode !== "memory" && value.mode !== "speed" && value.mode !== "combined") return false
  if (!isCacheMode(value.cache_mode)) return false
  if (typeof value.duration_ms !== "number") return false
  if (typeof value.repo_dir !== "string") return false
  if (typeof value.desktop_command !== "string") return false
  if (!isStringArray(value.desktop_args)) return false
  if (!isImprovementScope(value.agent_improvement_scope)) return false
  if (value.sample_ms !== undefined && typeof value.sample_ms !== "number") return false
  if (value.serve_start_timeout_ms !== undefined && typeof value.serve_start_timeout_ms !== "number") return false
  if (value.cdp_metrics !== undefined && typeof value.cdp_metrics !== "boolean") return false
  if (value.cdp_endpoint !== undefined && typeof value.cdp_endpoint !== "string") return false
  if (value.cdp_timeout_ms !== undefined && typeof value.cdp_timeout_ms !== "number") return false
  if (value.electron_sidecar_commands !== undefined && !isStringArray(value.electron_sidecar_commands)) return false
  if (value.ui_trace_control !== undefined && typeof value.ui_trace_control !== "string") return false
  if (value.ui_trace_levels !== undefined && !isStringArray(value.ui_trace_levels)) return false
  if (value.ui_trace_scenarios !== undefined && !isStringArray(value.ui_trace_scenarios)) return false
  if (value.ui_trace_scenario_budget_ms !== undefined && typeof value.ui_trace_scenario_budget_ms !== "number") return false
  if (value.runtime_trace_packs !== undefined && !isStringArray(value.runtime_trace_packs)) return false
  if (value.runtime_trace_symptoms !== undefined && !isStringArray(value.runtime_trace_symptoms)) return false
  if (value.snapshot_rss_mb !== undefined && typeof value.snapshot_rss_mb !== "number") return false
  if (value.snapshot_growth_mb !== undefined && typeof value.snapshot_growth_mb !== "number") return false
  if (value.file_count !== undefined && typeof value.file_count !== "number") return false
  if (value.file_size_kb !== undefined && typeof value.file_size_kb !== "number") return false
  if (value.agent_workflow_id !== undefined && typeof value.agent_workflow_id !== "string") return false
  if (value.target_env_policy !== undefined && typeof value.target_env_policy !== "string") return false
  if (value.target_env_allowlist !== undefined && !isStringArray(value.target_env_allowlist)) return false
  return !(value.target_env !== undefined && !isStringRecord(value.target_env))
}

function uiTraceFromHarnessConfig(config: HarnessConfigLike): TargetAppConfig["measurement"]["ui_trace"] | undefined {
  if (config.workload !== "ui-trace") return undefined
  if (
    config.ui_trace_control === undefined &&
    config.ui_trace_levels === undefined &&
    config.ui_trace_scenarios === undefined &&
    config.ui_trace_scenario_budget_ms === undefined
  ) {
    return undefined
  }
  return {
    ...(config.ui_trace_control === undefined ? {} : { control: config.ui_trace_control }),
    ...(config.ui_trace_levels === undefined ? {} : { trace_levels: [...config.ui_trace_levels] }),
    ...(config.ui_trace_scenarios === undefined ? {} : { scenarios: [...config.ui_trace_scenarios] }),
    ...(config.ui_trace_scenario_budget_ms === undefined
      ? {}
      : { scenario_budget_ms: config.ui_trace_scenario_budget_ms }),
  }
}

function runtimeTraceFromHarnessConfig(
  config: HarnessConfigLike,
): TargetAppConfig["measurement"]["runtime_trace"] | undefined {
  if (config.runtime_trace_packs === undefined && config.runtime_trace_symptoms === undefined) return undefined
  return {
    ...(config.runtime_trace_packs === undefined ? {} : { pack_ids: [...config.runtime_trace_packs] }),
    ...(config.runtime_trace_symptoms === undefined ? {} : { symptoms: [...config.runtime_trace_symptoms] }),
  }
}

function resourceProfileFromUnknown(value: unknown): TargetAppConfig["measurement"]["resource_profile"] | undefined {
  if (!isRecord(value) || typeof value.id !== "string") return undefined
  if (!isRunnerResourceProfileId(value.id)) return undefined
  const constraints = resourceProfileConstraintsFromUnknown(value.constraints)
  return {
    id: value.id,
    ...(constraints === undefined ? {} : { constraints }),
  }
}

function resourceProfileConstraintsFromUnknown(
  value: unknown,
): NonNullable<NonNullable<TargetAppConfig["measurement"]["resource_profile"]>["constraints"]> | undefined {
  if (!isRecord(value)) return undefined
  const constraints: Record<string, number | boolean> = {}
  for (const key of ["cpu_count", "memory_mb", "cpu_throttle", "synthetic_file_count", "synthetic_file_size_kb"]) {
    const field = value[key]
    if (typeof field === "number" && Number.isFinite(field)) constraints[key] = field
  }
  if (typeof value.cold_cache === "boolean") constraints.cold_cache = value.cold_cache
  return Object.keys(constraints).length === 0
    ? undefined
    : (constraints as NonNullable<NonNullable<TargetAppConfig["measurement"]["resource_profile"]>["constraints"]>)
}

function targetEnvPolicyFromHarnessConfig(
  config: HarnessConfigLike,
): TargetAppConfig["target"]["env_policy"] | undefined {
  if (config.target_env_policy === "allowlist") {
    return { mode: "allowlist", explicit: {}, allowlist: config.target_env_allowlist ?? ["PATH"] }
  }
  if (config.target_env_policy === "explicit") {
    return { mode: "explicit", explicit: config.target_env ?? {}, allowlist: [] }
  }
  return undefined
}

function isImprovementScope(value: unknown): value is TargetAppConfig["improvement_scope"] {
  return (
    isRecord(value) &&
    typeof value.source_root === "string" &&
    isStringArray(value.allowed_paths) &&
    isStringArray(value.required_tests) &&
    isRecord(value.verification) &&
    typeof value.verification.command === "string"
  )
}

function isCacheMode(value: unknown): value is TargetAppConfig["measurement"]["cache_mode"] {
  return (
    value === "off" ||
    value === "sanity" ||
    value === "incremental" ||
    value === "full" ||
    value === "regression" ||
    value === "bisect"
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string")
}

function optionalStringArray(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error(`${name} must be an array`)
  return value.map((item, index) => {
    if (!isNonEmptyString(item)) throw new Error(`${name}[${index}] must be a non-empty string`)
    return item
  })
}

function optionalPositiveInteger(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || (value as number) <= 0) throw new Error(`drilldown campaign ${name} must be positive`)
  return value as number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)]
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}
