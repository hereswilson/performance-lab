import { runArtifactCatalog, type RunnerArtifactRef } from "../../../contracts/index.ts"
import { type ResourceSample, type RunManifest, type RunSummary, type SnapshotEvent } from "../../../core/run.ts"

export type MultiRunReportRun = {
  manifest: RunManifest
  summary: RunSummary
  resources: ResourceSample[]
  snapshots: SnapshotEvent[]
  artifacts: RunnerArtifactRef[]
}

export function buildMultiRunMarkdownReport(input: {
  title: string
  runs: MultiRunReportRun[]
  report_id?: string
  issue_url?: string
  generated_at?: string
}) {
  return [
    `# ${input.title}`,
    "",
    ...(input.report_id ? [`Report ID: ${input.report_id}`, ""] : []),
    ...(input.issue_url ? [`Issue: ${input.issue_url}`, ""] : []),
    `Generated: ${input.generated_at ?? new Date().toISOString()}`,
    "",
    "This report is generated from local Performance Lab artifacts. It lists measured telemetry and reproducibility metadata; it does not claim root cause beyond the findings recorded by the runs.",
    "",
    ...runLines(input.runs),
    "",
    ...reproductionLines(input.runs),
    "",
    ...findingLines(input.runs),
    "",
    ...memoryLines(input.runs),
    "",
    ...speedLines(input.runs),
    "",
    ...resourceLines(input.runs),
    "",
    ...snapshotLines(input.runs),
    "",
    ...baselineComparisonLines(input.runs),
    "",
    ...artifactLines(input.runs),
    "",
    ...artifactSensitivityLines(),
  ].join("\n")
}

function resourceLines(runs: MultiRunReportRun[]) {
  const rows = runs.flatMap((run) =>
    resourceSummaries(run.resources).map((resource) => ({
      run,
      resource,
    })),
  )
  if (rows.length === 0) return ["## Resources", "", "No resource telemetry was recorded in these runs."]
  return [
    "## Resources",
    "",
    "| run | label | count | first FD | last FD | FD delta | first sockets | last sockets | socket delta | peak CLOSE_WAIT | private dirty delta |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map((row) =>
      [
        row.run.summary.run_id,
        row.resource.label,
        String(row.resource.count),
        formatOptionalNumber(row.resource.first_fd_count),
        formatOptionalNumber(row.resource.last_fd_count),
        formatOptionalSignedNumber(row.resource.fd_delta),
        formatOptionalNumber(row.resource.first_socket_count),
        formatOptionalNumber(row.resource.last_socket_count),
        formatOptionalSignedNumber(row.resource.socket_delta),
        formatOptionalNumber(row.resource.peak_close_wait),
        formatOptionalSignedBytes(row.resource.private_dirty_delta),
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function snapshotLines(runs: MultiRunReportRun[]) {
  return [
    "## Snapshot Status",
    "",
    "| run | snapshot mode | triggers | files | errors | reasons | peak trigger RSS |",
    "| --- | --- | ---: | ---: | ---: | --- | ---: |",
    ...runs.map((run) =>
      [
        run.summary.run_id,
        run.manifest.config.snapshot_mode,
        String(run.snapshots.length),
        String(run.snapshots.reduce((sum, snapshot) => sum + snapshot.files.length, 0)),
        String(run.snapshots.filter((snapshot) => snapshot.error).length),
        unique(run.snapshots.map((snapshot) => snapshot.reason)).join(", ") || "n/a",
        formatOptionalBytes(
          run.snapshots
            .map((snapshot) => snapshot.rss_bytes)
            .filter((value): value is number => value !== undefined)
            .reduce((peak, value) => Math.max(peak, value), 0) || undefined,
        ),
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function runLines(runs: MultiRunReportRun[]) {
  return [
    "## Runs",
    "",
    "| run | workload | label | platform | bun | output |",
    "| --- | --- | --- | --- | --- | --- |",
    ...runs.map((run) =>
      [
        run.summary.run_id,
        run.manifest.config.workload,
        run.manifest.subject.label ?? "n/a",
        `${run.manifest.system.platform}/${run.manifest.system.arch}`,
        run.manifest.system.bun_version,
        run.summary.output_dir,
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function reproductionLines(runs: MultiRunReportRun[]) {
  return [
    "## Reproduction Metadata",
    "",
    "| run | mode | steps | duration ms | workspaces | files | file KB | sample ms | snapshot | native diagnostics | cache | slices | opencode command |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- | --- |",
    ...runs.map((run) =>
      [
        run.summary.run_id,
        run.manifest.config.mode,
        String(run.manifest.config.steps),
        String(run.manifest.config.duration_ms),
        String(run.manifest.config.workspace_count),
        String(run.manifest.config.file_count),
        String(run.manifest.config.file_size_kb),
        String(run.manifest.config.sample_ms),
        run.manifest.config.snapshot_mode,
        run.manifest.config.native_diagnostics,
        run.manifest.config.cache_mode,
        run.manifest.config.slice_variants.length === 0 ? "all" : run.manifest.config.slice_variants.join(", "),
        [run.manifest.subject.opencode_command, ...run.manifest.subject.opencode_args].join(" "),
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function findingLines(runs: MultiRunReportRun[]) {
  const findings = runs.flatMap((run) => run.summary.findings.map((finding) => ({ run, finding })))
  if (findings.length === 0) return ["## Findings", "", "No findings were recorded in these runs."]
  return [
    "## Findings",
    "",
    "| run | severity | id | title | next action |",
    "| --- | --- | --- | --- | --- |",
    ...findings.map((entry) =>
      [
        entry.run.summary.run_id,
        entry.finding.severity,
        entry.finding.id,
        entry.finding.title,
        entry.finding.next_action ?? "",
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function memoryLines(runs: MultiRunReportRun[]) {
  const rows = runs.flatMap((run) =>
    Object.entries(run.summary.memory ?? {}).map(([label, memory]) => ({
      run,
      label,
      memory,
    })),
  )
  if (rows.length === 0) return ["## Memory", "", "No memory summary was recorded in these runs."]
  return [
    "## Memory",
    "",
    "| run | label | count | first RSS | last RSS | peak RSS | p50 RSS | p95 RSS | p99 RSS | delta RSS | growth/min |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map((row) =>
      [
        row.run.summary.run_id,
        row.label,
        String(row.memory.count),
        formatBytes(row.memory.first_rss_bytes),
        formatBytes(row.memory.last_rss_bytes),
        formatBytes(row.memory.peak_rss_bytes),
        formatBytes(row.memory.p50_rss_bytes),
        formatBytes(row.memory.p95_rss_bytes),
        formatBytes(row.memory.p99_rss_bytes),
        formatSignedBytes(row.memory.delta_rss_bytes),
        formatSignedBytes(row.memory.growth_bytes_per_minute),
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function speedLines(runs: MultiRunReportRun[]) {
  const rows = runs.flatMap((run) =>
    Object.entries(run.summary.speed ?? {}).map(([label, speed]) => ({
      run,
      label,
      speed,
    })),
  )
  if (rows.length === 0) return ["## Speed", "", "No speed summary was recorded in these runs."]
  return [
    "## Speed",
    "",
    "| run | label | count | p50 ms | p95 ms | p99 ms | max ms |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map((row) =>
      [
        row.run.summary.run_id,
        row.label,
        String(row.speed.count),
        formatNumber(row.speed.p50_ms),
        formatNumber(row.speed.p95_ms),
        formatNumber(row.speed.p99_ms),
        formatNumber(row.speed.max_ms),
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function baselineComparisonLines(runs: MultiRunReportRun[]) {
  const rows = runs.flatMap((run) =>
    (run.summary.baseline_comparison?.metrics ?? []).map((metric) => ({
      run,
      metric,
    })),
  )
  if (rows.length === 0) return ["## Baseline Comparisons", "", "No baseline comparison was recorded in these runs."]
  return [
    "## Baseline Comparisons",
    "",
    "| run | label | metric | baseline | current | delta | ratio | status |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
    ...rows.map((row) =>
      [
        row.run.summary.run_id,
        row.metric.label,
        row.metric.metric,
        formatOptionalNumber(row.metric.baseline),
        formatOptionalNumber(row.metric.current),
        formatOptionalNumber(row.metric.delta),
        formatOptionalNumber(row.metric.ratio),
        row.metric.status,
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function artifactLines(runs: MultiRunReportRun[]) {
  return [
    "## Artifact Directories",
    "",
    "| run | artifact | sensitivity | share policy | path |",
    "| --- | --- | --- | --- | --- |",
    ...runs.flatMap((run) =>
      run.artifacts.map((artifact) =>
        [
          run.summary.run_id,
          `\`${artifact.name}\``,
          artifact.sensitivity,
          artifact.share_policy,
          artifact.path,
        ]
          .map(markdownCell)
          .join(" | "),
      ),
    ).map((line) => `| ${line} |`),
  ]
}

function artifactSensitivityLines() {
  return [
    "## Artifact Sensitivity",
    "",
    "| artifact | sensitivity | share policy | description |",
    "| --- | --- | --- | --- |",
    ...runArtifactCatalog().map((artifact) =>
      [
        `\`${artifact.name}\``,
        artifact.sensitivity,
        artifact.share_policy,
        artifact.description,
      ]
        .map(markdownCell)
        .join(" | "),
    ).map((line) => `| ${line} |`),
  ]
}

function markdownCell(value: string) {
  return value.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|")
}

function resourceSummaries(resources: ResourceSample[]) {
  return Array.from(
    resources.reduce(
      (groups, resource) => groups.set(resource.label, [...(groups.get(resource.label) ?? []), resource]),
      new Map<string, ResourceSample[]>(),
    ),
  ).map(([label, values]) => {
    const sorted = values.toSorted((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    return {
      label,
      count: sorted.length,
      first_fd_count: first?.fd_count,
      last_fd_count: last?.fd_count,
      fd_delta: delta(first?.fd_count, last?.fd_count),
      first_socket_count: first?.socket_count,
      last_socket_count: last?.socket_count,
      socket_delta: delta(first?.socket_count, last?.socket_count),
      peak_close_wait: optionalPeak(sorted.map((resource) => resource.tcp_close_wait)),
      private_dirty_delta: delta(first?.smaps_private_dirty_bytes, last?.smaps_private_dirty_bytes),
    }
  })
}

function delta(first: number | undefined, last: number | undefined) {
  if (first === undefined || last === undefined) return undefined
  return last - first
}

function optionalPeak(values: Array<number | undefined>) {
  const present = values.filter((value): value is number => value !== undefined)
  if (present.length === 0) return undefined
  return Math.max(...present)
}

function unique(values: string[]) {
  return [...new Set(values)]
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes.toFixed(Number.isInteger(bytes) ? 0 : 2)} B`
  const units = ["B", "KB", "MB", "GB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function formatSignedBytes(bytes: number) {
  if (bytes === 0) return formatBytes(0)
  return `${bytes > 0 ? "+" : "-"}${formatBytes(Math.abs(bytes))}`
}

function formatOptionalBytes(bytes: number | undefined) {
  if (bytes === undefined) return "n/a"
  return formatBytes(bytes)
}

function formatOptionalSignedBytes(bytes: number | undefined) {
  if (bytes === undefined) return "n/a"
  return formatSignedBytes(bytes)
}

function formatNumber(value: number | undefined) {
  if (value === undefined) return "n/a"
  return value.toFixed(2)
}

function formatOptionalNumber(value: number | undefined) {
  if (value === undefined) return "n/a"
  return String(value)
}

function formatOptionalSignedNumber(value: number | undefined) {
  if (value === undefined) return "n/a"
  if (value === 0) return "0"
  return `${value > 0 ? "+" : ""}${value}`
}
