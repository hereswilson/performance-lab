import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  type AgentPatchRejectionArtifact,
  type AgentRepairAttempt,
  type AgentRollbackArtifact,
  type AgentTask,
  type EvidenceRecord,
  type ModelEvaluationArtifact,
  type RunAssessmentArtifact,
  runArtifactCatalog,
} from "../../../contracts/index.ts"
import { parseDiagnosisArtifact } from "../../../contracts/diagnosis.ts"
import { type ArtifactStore } from "../../../core/ports.ts"
import {
  type MeasurementEvent,
  type MemorySample,
  type NativeDiagnosticArtifact,
  type CdpMetricSample,
  type ResourceSample,
  type RunEvent,
  type RunManifest,
  type RunSummary,
  type SnapshotEvent,
  type StepEvent,
} from "../../../core/run.ts"

export function createJsonlArtifactStore(outputDir: string): ArtifactStore {
  const samplesPath = join(outputDir, "samples.jsonl")
  const stepsPath = join(outputDir, "steps.jsonl")
  const runEventsPath = join(outputDir, "run-events.jsonl")
  const measurementsPath = join(outputDir, "measurements.jsonl")
  const resourcesPath = join(outputDir, "resources.jsonl")
  const nativePath = join(outputDir, "native-diagnostics.jsonl")
  const cdpMetricsPath = join(outputDir, "cdp-metrics.jsonl")
  const snapshotsPath = join(outputDir, "snapshots.jsonl")
  const evidencePath = join(outputDir, "evidence.jsonl")
  const agentTasksPath = join(outputDir, "agent-tasks.jsonl")
  const agentAttemptsPath = join(outputDir, "agent-attempts.jsonl")
  const agentPatchRejectionsPath = join(outputDir, "agent-patch-rejections.jsonl")
  const agentRollbacksPath = join(outputDir, "agent-rollbacks.jsonl")
  const modelEvaluationsPath = join(outputDir, "model-evaluations.jsonl")
  const diagnosisPath = join(outputDir, "diagnosis.json")
  const assessmentsPath = join(outputDir, "assessments.json")
  const jsonl = (value: unknown) => `${JSON.stringify(value)}\n`
  const appendSample = queuedAppend(samplesPath, jsonl)
  const appendStep = queuedAppend(stepsPath, jsonl)
  const appendRunEvent = queuedAppend(runEventsPath, jsonl)
  const appendMeasurement = queuedAppend(measurementsPath, jsonl)
  const appendResource = queuedAppend(resourcesPath, jsonl)
  const appendNative = queuedAppend(nativePath, jsonl)
  const appendCdpMetric = queuedAppend(cdpMetricsPath, jsonl)
  const appendSnapshot = queuedAppend(snapshotsPath, jsonl)
  const appendEvidence = queuedAppend(evidencePath, jsonl)
  const appendAgentTask = queuedAppend(agentTasksPath, jsonl)
  const appendAgentAttempt = queuedAppend(agentAttemptsPath, jsonl)
  const appendAgentPatchRejection = queuedAppend(agentPatchRejectionsPath, jsonl)
  const appendAgentRollback = queuedAppend(agentRollbacksPath, jsonl)
  const appendModelEvaluation = queuedAppend(modelEvaluationsPath, jsonl)
  let diagnosisWritten = false
  let assessmentsWritten = false

  return {
    writeManifest: async (manifest: RunManifest) => {
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2))
      await writeFile(samplesPath, "")
      await writeFile(stepsPath, "")
      await writeFile(runEventsPath, "")
      await writeFile(measurementsPath, "")
      await writeFile(resourcesPath, "")
      await writeFile(nativePath, "")
      await writeFile(cdpMetricsPath, "")
      await writeFile(snapshotsPath, "")
      await writeFile(evidencePath, "")
      await writeFile(agentTasksPath, "")
      await writeFile(agentAttemptsPath, "")
      await writeFile(modelEvaluationsPath, "")
    },
    appendSample,
    appendStep,
    appendRunEvent,
    appendMeasurement,
    appendResource,
    appendNative,
    appendCdpMetric,
    appendSnapshot,
    appendEvidence,
    appendAgentTask,
    appendAgentAttempt,
    appendAgentPatchRejection,
    appendAgentRollback,
    appendModelEvaluation,
    writeDiagnosis: async (diagnosis: unknown) => {
      await writeFile(diagnosisPath, JSON.stringify(diagnosis, null, 2))
      diagnosisWritten = true
    },
    writeAssessments: async (assessments: RunAssessmentArtifact) => {
      await writeFile(assessmentsPath, JSON.stringify(assessments, null, 2))
      assessmentsWritten = true
    },
    writeSummary: async (summary: RunSummary) => {
      await writeFile(join(outputDir, "summary.json"), JSON.stringify(summary, null, 2))
      await writeFile(
        join(outputDir, "summary.md"),
        [
          `# Memory Harness Run ${summary.run_id}`,
          "",
          `- workload: ${summary.workload}`,
          `- started: ${summary.started_at}`,
          `- finished: ${summary.finished_at}`,
          `- repo: ${summary.repo_dir}`,
          `- output: ${summary.output_dir}`,
          `- samples: ${summary.samples}`,
          `- steps: ${summary.steps}`,
          `- measurements: ${summary.measurements}`,
          `- resource samples: ${summary.resource_samples}`,
          `- native diagnostic artifacts: ${summary.native_artifacts}`,
          `- CDP metrics: ${summary.cdp_metrics ?? 0}`,
          `- snapshot triggers: ${summary.snapshot_triggers}`,
          `- evidence records: ${summary.evidence_records ?? 0}`,
          `- agent tasks: ${summary.agent_tasks ?? 0}`,
          `- agent attempts: ${formatAgentAttempts(summary)}`,
          `- agent patch rejections: ${summary.agent_patch_rejections ?? 0}`,
          `- agent rollbacks: ${summary.agent_rollbacks ?? 0}`,
          `- model evaluations: ${summary.model_evaluations ?? 0}`,
          `- baseline cache: ${formatBaselineCache(summary)}`,
          `- baseline comparison: ${formatBaselineComparison(summary)}`,
          `- findings: ${summary.findings.length}`,
          `- peak RSS: ${summary.peak_rss_bytes === undefined ? "n/a" : formatBytes(summary.peak_rss_bytes)}`,
          `- heap snapshots: ${summary.heap_snapshots.length}`,
          "",
          ...findingLines(summary),
          "",
          ...memoryLines(summary),
          "",
          ...speedLines(summary),
          "",
          ...baselineComparisonLines(summary),
          "",
          "Artifacts:",
          "",
          ...listedArtifactNames(summary, diagnosisWritten, assessmentsWritten).map((name) => `- \`${name}\``),
          "",
          ...artifactSensitivityLines(),
          "",
          ...heapLines(summary),
        ].join("\n"),
      )
    },
    readSamples: () => readJsonl<MemorySample>(samplesPath),
    readSteps: () => readJsonl<StepEvent>(stepsPath),
    readRunEvents: () => readJsonl<RunEvent>(runEventsPath),
    readMeasurements: () => readJsonl<MeasurementEvent>(measurementsPath),
    readResources: () => readJsonl<ResourceSample>(resourcesPath),
    readNative: () => readJsonl<NativeDiagnosticArtifact>(nativePath),
    readCdpMetrics: () => readOptionalJsonl<CdpMetricSample>(cdpMetricsPath),
    readSnapshots: () => readJsonl<SnapshotEvent>(snapshotsPath),
    readEvidence: () => readJsonl<EvidenceRecord>(evidencePath),
    readAgentTasks: () => readJsonl<AgentTask>(agentTasksPath),
    readAgentAttempts: () => readJsonl<AgentRepairAttempt>(agentAttemptsPath),
    readAgentPatchRejections: () => readOptionalJsonl<AgentPatchRejectionArtifact>(agentPatchRejectionsPath),
    readAgentRollbacks: () => readOptionalJsonl<AgentRollbackArtifact>(agentRollbacksPath),
    readModelEvaluations: () => readJsonl<ModelEvaluationArtifact>(modelEvaluationsPath),
    readDiagnosis: () => readOptionalJson(diagnosisPath, parseDiagnosisArtifact),
  }
}

function listedArtifactNames(summary: RunSummary, diagnosisWritten: boolean, assessmentsWritten: boolean) {
  return runArtifactCatalog()
    .filter(
      (artifact) =>
        artifact.required ||
        (artifact.name === "diagnosis.json" && diagnosisWritten) ||
        (artifact.name === "assessments.json" && assessmentsWritten) ||
        (artifact.name === "cdp-metrics.jsonl" && (summary.cdp_metrics ?? 0) > 0) ||
        (artifact.name.startsWith("runtime-trace-") && summary.workload.endsWith("-trace") && summary.workload !== "ui-trace") ||
        (artifact.name.startsWith("ui-") && summary.workload === "ui-trace") ||
        (artifact.name === "agent-patch-rejections.jsonl" && (summary.agent_patch_rejections ?? 0) > 0) ||
        (artifact.name === "agent-rollbacks.jsonl" && (summary.agent_rollbacks ?? 0) > 0),
    )
    .map((artifact) => artifact.name)
}

function queuedAppend<T>(file: string, jsonl: (value: T) => string) {
  let pending = Promise.resolve()
  return (value: T) => {
    const task = pending.then(() => appendFile(file, jsonl(value)))
    pending = task.catch(() => undefined)
    return task
  }
}

function heapLines(summary: RunSummary) {
  if (summary.heap_snapshots.length === 0) return []
  return ["Heap snapshots:", "", ...summary.heap_snapshots.map((file) => `- ${file}`)]
}

function artifactSensitivityLines() {
  return [
    "Artifact Sensitivity:",
    "",
    "| artifact | sensitivity | share policy | description |",
    "| --- | --- | --- | --- |",
    ...runArtifactCatalog().map(
      (artifact) =>
        `| \`${artifact.name}\` | ${artifact.sensitivity} | ${artifact.share_policy} | ${markdownCell(artifact.description)} |`,
    ),
  ]
}

function formatBaselineCache(summary: RunSummary) {
  if (!summary.baseline_cache) return "off"
  return `${summary.baseline_cache.mode}/${summary.baseline_cache.status} ${summary.baseline_cache.key}`
}

function formatBaselineComparison(summary: RunSummary) {
  if (!summary.baseline_comparison) return "n/a"
  return `${summary.baseline_comparison.highest_status} vs ${summary.baseline_comparison.source_run_id}`
}

function formatAgentAttempts(summary: RunSummary) {
  const attempts = summary.agent_attempts
  if (!attempts) return "0 (accepted 0, rejected 0, inconclusive 0)"
  return `${attempts.total} (accepted ${attempts.accepted}, rejected ${attempts.rejected}, inconclusive ${attempts.inconclusive})`
}

function findingLines(summary: RunSummary) {
  if (summary.findings.length === 0) return []
  return [
    "Findings:",
    "",
    "| severity | id | title | detail | next action |",
    "| --- | --- | --- | --- | --- |",
    ...summary.findings.map(
      (finding) =>
        `| ${markdownCell(finding.severity)} | ${markdownCell(finding.id)} | ${markdownCell(finding.title)} | ${markdownCell(finding.detail)} | ${markdownCell(finding.next_action)} |`,
    ),
  ]
}

function markdownCell(value: string | undefined) {
  return (value ?? "").replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|")
}

function memoryLines(summary: RunSummary) {
  if (!summary.memory) return []
  return [
    "Memory:",
    "",
    "| label | count | first RSS | last RSS | peak RSS | p50 RSS | p95 RSS | p99 RSS | peak root RSS | peak child RSS | peak procs | delta RSS | growth/min |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...Object.entries(summary.memory).map(
      ([label, value]) =>
        `| ${label} | ${value.count} | ${formatBytes(value.first_rss_bytes)} | ${formatBytes(value.last_rss_bytes)} | ${formatBytes(value.peak_rss_bytes)} | ${formatBytes(value.p50_rss_bytes)} | ${formatBytes(value.p95_rss_bytes)} | ${formatBytes(value.p99_rss_bytes)} | ${formatOptionalBytes(value.peak_root_rss_bytes)} | ${formatOptionalBytes(value.peak_child_rss_bytes)} | ${formatOptionalNumber(value.peak_process_count)} | ${formatSignedBytes(value.delta_rss_bytes)} | ${formatSignedBytes(value.growth_bytes_per_minute)} |`,
    ),
  ]
}

function speedLines(summary: RunSummary) {
  if (!summary.speed) return []
  return [
    "Speed:",
    "",
    "| label | count | avg ms | p50 ms | p95 ms | p99 ms | max ms |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...Object.entries(summary.speed).map(
      ([label, value]) =>
        `| ${label} | ${value.count} | ${formatNumber(value.avg_ms)} | ${formatNumber(value.p50_ms)} | ${formatNumber(value.p95_ms)} | ${formatNumber(value.p99_ms)} | ${formatNumber(value.max_ms)} |`,
    ),
  ]
}

function baselineComparisonLines(summary: RunSummary) {
  if (!summary.baseline_comparison) return []
  return [
    "Baseline Comparison:",
    "",
    "| label | metric | baseline | current | delta | ratio | status |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- |",
    ...summary.baseline_comparison.metrics.map(
      (metric) =>
        `| ${markdownCell(metric.label)} | ${markdownCell(metric.metric)} | ${formatOptionalNumber(metric.baseline)} | ${formatOptionalNumber(metric.current)} | ${formatOptionalNumber(metric.delta)} | ${formatOptionalNumber(metric.ratio)} | ${metric.status} |`,
    ),
  ]
}

async function readJsonl<T>(file: string) {
  return (await readFile(file, "utf8"))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as T)
}

async function readOptionalJsonl<T>(file: string) {
  try {
    return await readJsonl<T>(file)
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return []
    throw error
  }
}

async function readOptionalJson(file: string, parse: (value: unknown) => unknown) {
  try {
    return parse(JSON.parse(await readFile(file, "utf8")) as unknown)
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return undefined
    throw error
  }
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes.toFixed(Number.isInteger(bytes) ? 0 : 2)} B`
  const units = ["B", "KB", "MB", "GB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function formatOptionalBytes(bytes: number | undefined) {
  if (bytes === undefined) return "n/a"
  return formatBytes(bytes)
}

function formatOptionalNumber(value: number | undefined) {
  if (value === undefined) return "n/a"
  return String(value)
}

function formatSignedBytes(bytes: number) {
  if (bytes === 0) return formatBytes(0)
  return `${bytes > 0 ? "+" : "-"}${formatBytes(Math.abs(bytes))}`
}

function formatNumber(value: number | undefined) {
  if (value === undefined) return "n/a"
  return value.toFixed(2)
}
