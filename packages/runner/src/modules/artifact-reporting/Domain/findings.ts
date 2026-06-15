import { type HarnessConfig } from "../../../core/config.ts"
import { type MemorySample, type NativeDiagnosticArtifact, type ResourceSample } from "../../../core/run.ts"
import { type DiagnosticFinding } from "../../../contracts/run.ts"

export type { DiagnosticFinding } from "../../../contracts/run.ts"

export function diagnoseRun(input: {
  config: HarnessConfig
  samples: MemorySample[]
  resources: ResourceSample[]
  native: NativeDiagnosticArtifact[]
}) {
  return [
    ...dataQualityFindings(input.samples, input.resources),
    ...rssGrowthFindings(input.config, input.samples),
    ...resourceGrowthFindings(input.resources),
    ...nativeToolFindings(input.native),
  ]
}

function dataQualityFindings(samples: MemorySample[], resources: ResourceSample[]): DiagnosticFinding[] {
  return [
    ...timestampFindings(samples, "samples.jsonl"),
    ...timestampFindings(resources, "resources.jsonl"),
    ...sampleResourceMismatchFindings(samples, resources),
    ...baselineQualityFindings(samples, resources),
  ]
}

function timestampFindings(values: Array<{ time: string }>, artifact: string): DiagnosticFinding[] {
  const invalid = values.filter((value) => Number.isNaN(new Date(value.time).getTime()))
  if (invalid.length === 0) return []
  return [
    {
      id: "data.invalid-timestamp",
      severity: "critical",
      title: `Invalid timestamp in ${artifact}`,
      detail: "At least one telemetry row has a timestamp that cannot be parsed.",
      evidence: { artifact, invalid_count: invalid.length },
      next_action: `Inspect ${artifact}; rerun the workload if the artifact was edited or corrupted.`,
    },
  ]
}

function sampleResourceMismatchFindings(samples: MemorySample[], resources: ResourceSample[]): DiagnosticFinding[] {
  if (samples.length === 0 || resources.length === 0 || samples.length === resources.length) return []
  return [
    {
      id: "data.sample-resource-mismatch",
      severity: "warning",
      title: "Sample/resource telemetry counts differ",
      detail: "A resource collector was active, but samples.jsonl and resources.jsonl do not have matching row counts.",
      evidence: { samples: samples.length, resources: resources.length },
      next_action: "Inspect sampling errors and resource collector availability before interpreting FD/socket/native findings.",
    },
  ]
}

function baselineQualityFindings(samples: MemorySample[], resources: ResourceSample[]): DiagnosticFinding[] {
  const startupHeavyLabels = ["desktop-webkit", "webkit-gtk"]
  return startupHeavyLabels.flatMap((label) => [
    ...baselineMissingFinding(label, samples, "memory_baseline", "memory"),
    ...baselineMissingFinding(label, resources, "resource_baseline", "resource"),
    ...baselineDuplicateFinding(label, samples, "memory_baseline", "memory"),
    ...baselineDuplicateFinding(label, resources, "resource_baseline", "resource"),
  ])
}

function baselineMissingFinding(
  label: string,
  rows: Array<{ label: string; memory_baseline?: boolean; resource_baseline?: boolean }>,
  key: "memory_baseline" | "resource_baseline",
  kind: "memory" | "resource",
): DiagnosticFinding[] {
  if (!rows.some((row) => row.label === label)) return []
  if (rows.some((row) => row.label === label && row[key] === true)) return []
  return [
    {
      id: `data.${kind}-baseline-missing`,
      severity: "warning",
      title: `Missing post-warmup ${kind} baseline for ${label}`,
      detail: "Startup-heavy workloads should mark a post-warmup baseline so initialization cost is not mistaken for ongoing growth.",
      evidence: { label },
      next_action: "Check workload warmup sampling and rerun before interpreting startup-heavy memory/resource growth.",
    },
  ]
}

function baselineDuplicateFinding(
  label: string,
  rows: Array<{ label: string; memory_baseline?: boolean; resource_baseline?: boolean }>,
  key: "memory_baseline" | "resource_baseline",
  kind: "memory" | "resource",
): DiagnosticFinding[] {
  const count = rows.filter((row) => row.label === label && row[key] === true).length
  if (count < 2) return []
  return [
    {
      id: `data.${kind}-baseline-duplicate`,
      severity: "warning",
      title: `Multiple post-warmup ${kind} baselines for ${label}`,
      detail: "Multiple baselines make growth comparisons depend on telemetry ordering rather than one clear warmup boundary.",
      evidence: { label, count },
      next_action: "Keep exactly one warmup baseline marker for this target.",
    },
  ]
}

function rssGrowthFindings(config: HarnessConfig, samples: MemorySample[]): DiagnosticFinding[] {
  return grouped(samples, (sample) => sample.label).flatMap(([label, values]) => {
    const baseline = samplesFromBaseline(values)
    const rssSource = label === "harness" && baseline.values.some((sample) => sample.root_rss_bytes !== undefined) ? "root_rss_bytes" : "rss_bytes"
    const series = numberSeries(baseline.values, (sample) => sample[rssSource])
    if (!series) return []
    const delta = series.peak.value - series.first.value
    const threshold = config.snapshot_growth_mb * 1024 * 1024
    if (delta < threshold) return []
    const minutes = Math.max(0.001, (series.peak.time - series.first.time) / 60_000)
    return [
      {
        id: "memory.rss-growth",
        severity: delta >= config.snapshot_rss_mb * 1024 * 1024 ? "critical" : "warning",
        title: `RSS grew by ${formatBytes(delta)} for ${label}`,
        detail: "Process-tree RSS increased beyond the configured growth threshold during the run.",
        evidence: {
          label,
          first_rss_bytes: series.first.value,
          peak_rss_bytes: series.peak.value,
          last_rss_bytes: series.last.value,
          delta_rss_bytes: delta,
          growth_bytes_per_minute: delta / minutes,
          rss_source: rssSource,
          ...(baseline.time ? { baseline_time: baseline.time } : {}),
        },
        next_action: "Inspect samples.jsonl, resources.jsonl, and any threshold heap/native artifacts for this label.",
      },
    ]
  })
}

function samplesFromBaseline(samples: MemorySample[]) {
  const sorted = samples.toSorted((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
  const baselineIndex = sorted.findIndex((sample) => sample.memory_baseline === true)
  if (baselineIndex === -1) return { values: sorted }
  return {
    values: sorted.slice(baselineIndex),
    time: sorted[baselineIndex]?.time,
  }
}

function resourceGrowthFindings(resources: ResourceSample[]): DiagnosticFinding[] {
  return grouped(resources, (resource) => resource.label).flatMap(([label, values]) => {
    const baseline = resourcesFromBaseline(values)
    const fields = resourceFieldsForLabel(label)
    return [
      ...growthFinding(baseline.values, label, fields.fd, 50, "resources.fd-growth", "FD count grew", baseline.time),
      ...growthFinding(
        baseline.values,
        label,
        fields.socket,
        20,
        "resources.socket-growth",
        "Socket count grew",
        baseline.time,
      ),
      ...growthFinding(
        baseline.values,
        label,
        fields.privateDirty,
        128 * 1024 * 1024,
        "native.private-dirty-growth",
        "Native private dirty memory grew",
        baseline.time,
      ),
      ...closeWaitFinding(baseline.values, label, fields.closeWait, baseline.time),
    ]
  })
}

function resourceFieldsForLabel(label: string) {
  if (label === "harness")
    return {
      fd: "root_fd_count",
      socket: "root_socket_count",
      privateDirty: "root_smaps_private_dirty_bytes",
      closeWait: "root_tcp_close_wait",
    } as const
  return {
    fd: "fd_count",
    socket: "socket_count",
    privateDirty: "smaps_private_dirty_bytes",
    closeWait: "tcp_close_wait",
  } as const
}

function growthFinding(
  resources: ResourceSample[],
  label: string,
  key: keyof ResourceSample,
  threshold: number,
  id: string,
  prefix: string,
  baselineTime?: string,
): DiagnosticFinding[] {
  const series = numberSeries(resources, (resource) => (typeof resource[key] === "number" ? resource[key] : undefined))
  if (!series) return []
  const delta = series.last.value - series.first.value
  if (delta < threshold) return []
  return [
    {
      id,
      severity: "warning",
      title: `${prefix} by ${formatValue(key, delta)} for ${label}`,
      detail: resourceDetail(key),
      evidence: {
        label,
        field: String(key),
        first: series.first.value,
        last: series.last.value,
        delta,
        ...(baselineTime ? { baseline_time: baselineTime } : {}),
      },
      next_action: "Inspect resources.jsonl and native-diagnostics artifacts for this target.",
    },
  ]
}

function resourcesFromBaseline(resources: ResourceSample[]) {
  const sorted = resources.toSorted((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
  const baselineIndex = sorted.findIndex((resource) => resource.resource_baseline === true)
  if (baselineIndex === -1) return { values: sorted }
  return {
    values: sorted.slice(baselineIndex),
    time: sorted[baselineIndex]?.time,
  }
}

function resourceDetail(key: keyof ResourceSample) {
  if (String(key).endsWith("smaps_private_dirty_bytes"))
    return "Native private dirty memory increased beyond the diagnostic threshold."
  return `Resource field ${String(key)} increased beyond the diagnostic threshold.`
}

function closeWaitFinding(
  resources: ResourceSample[],
  label: string,
  key: "tcp_close_wait" | "root_tcp_close_wait",
  baselineTime?: string,
): DiagnosticFinding[] {
  const peak = resources
    .map((resource) => resource[key])
    .filter((value): value is number => value !== undefined)
    .reduce((max, value) => Math.max(max, value), 0)
  if (peak === 0) return []
  return [
    {
      id: "resources.close-wait",
      severity: "warning",
      title: `Observed ${peak} CLOSE_WAIT sockets for ${label}`,
      detail: "CLOSE_WAIT sockets can indicate peers closed connections that this process has not released.",
      evidence: { label, field: key, peak_tcp_close_wait: peak, ...(baselineTime ? { baseline_time: baselineTime } : {}) },
      next_action: "Inspect resources.jsonl around the peak and correlate with SSE/client lifecycle steps.",
    },
  ]
}

function nativeToolFindings(native: NativeDiagnosticArtifact[]): DiagnosticFinding[] {
  return native
    .filter((artifact) => artifact.kind === "tool-status" && artifact.available === false)
    .map((artifact) => ({
      id: "native.tool-unavailable",
      severity: "info" as const,
      title: `Native diagnostic tool unavailable: ${artifact.tool}`,
      detail: artifact.error ?? "The requested native diagnostic tool was not available.",
      evidence: {
        tool: artifact.tool,
        acquired: artifact.acquired ?? false,
      },
      next_action: "Install the tool or pass --native-acquire missing with an explicit --native-acquire-command.",
    }))
}

function grouped<Value>(values: Value[], key: (value: Value) => string): Array<[string, Value[]]> {
  return Array.from(
    values.reduce(
      (map, value) => map.set(key(value), [...(map.get(key(value)) ?? []), value]),
      new Map<string, Value[]>(),
    ),
  )
}

function numberSeries<Value extends { time: string }>(values: Value[], value: (entry: Value) => number | undefined) {
  const series = values
    .map((entry) => ({ time: new Date(entry.time).getTime(), value: value(entry) }))
    .filter((entry): entry is { time: number; value: number } => entry.value !== undefined)
    .toSorted((a, b) => a.time - b.time)
  if (series.length < 2) return undefined
  return {
    first: series[0],
    last: series[series.length - 1],
    peak: series.reduce((peak, entry) => (entry.value > peak.value ? entry : peak), series[0]),
  }
}

function formatValue(key: keyof ResourceSample, value: number) {
  if (String(key).endsWith("_bytes")) return formatBytes(value)
  return String(value)
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ["B", "KB", "MB", "GB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`
}
