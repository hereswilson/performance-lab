import { type HarnessConfig } from "../../../core/config.ts"
import {
  type CdpMetricSample,
  type MeasurementEvent,
  type MemorySample,
  type NativeDiagnosticArtifact,
  type ResourceSample,
} from "../../../core/run.ts"
import { type DiagnosticFinding } from "../../../contracts/run.ts"

export type { DiagnosticFinding } from "../../../contracts/run.ts"

export type UiTraceDiagnosticInput = {
  plan?: { status?: string; skipped_reason?: string }
  scenarios?: Array<{ scenario_id?: string; target_id?: string; status?: string; error?: string }>
}

export type RuntimeTraceDiagnosticInput = {
  plan?: { workload?: string; surface?: string; status?: string; skipped_reason?: string }
  spans?: Array<{ span_id?: string; surface?: string; status?: string; duration_ms?: number; error?: string }>
}

export function diagnoseRun(input: {
  config: HarnessConfig
  samples: MemorySample[]
  measurements?: MeasurementEvent[]
  resources: ResourceSample[]
  native: NativeDiagnosticArtifact[]
  cdp_metrics?: CdpMetricSample[]
  ui_trace?: UiTraceDiagnosticInput
  runtime_trace?: RuntimeTraceDiagnosticInput
}) {
  const cdpMetrics = input.cdp_metrics ?? []
  return [
    ...dataQualityFindings(input.samples, input.resources, cdpMetrics),
    ...traceSpanFindings(input.measurements ?? []),
    ...uiTraceFindings(input.ui_trace),
    ...runtimeTraceFindings(input.runtime_trace),
    ...rssGrowthFindings(input.config, input.samples),
    ...resourceGrowthFindings(input.resources),
    ...cdpMetricFindings(cdpMetrics),
    ...nativeToolFindings(input.native),
  ]
}

function uiTraceFindings(trace: UiTraceDiagnosticInput | undefined): DiagnosticFinding[] {
  if (!trace) return []
  const planFindings =
    trace.plan?.status === "partial"
      ? [
          {
            id: "ui.trace-incomplete",
            severity: "warning" as const,
            title: "UI trace completed with partial evidence",
            detail: "The UI trace launched but did not collect a complete scenario set.",
            evidence: {
              artifact: "ui-trace-plan.json",
              status: trace.plan.status,
              skipped_reason: trace.plan.skipped_reason ?? "unknown",
            },
            next_action:
              "Inspect ui-trace-plan.json and ui-trace-events.jsonl; verify the app exposes a local control surface and renderer targets.",
          },
        ]
      : []
  const failedScenarios = (trace.scenarios ?? []).filter((scenario) => scenario.status === "failed")
  if (failedScenarios.length === 0) return planFindings
  return [
    ...planFindings,
    {
      id: "ui.trace-scenario-failed",
      severity: "warning",
      title: `UI trace recorded ${failedScenarios.length} failed scenario${failedScenarios.length === 1 ? "" : "s"}`,
      detail: "One or more UI scenarios failed during local control execution.",
      evidence: {
        artifact: "ui-scenarios.jsonl",
        failed_count: failedScenarios.length,
        first_scenario_id: failedScenarios[0]?.scenario_id ?? "unknown",
      },
      next_action: "Inspect ui-scenarios.jsonl and ui-trace-events.jsonl for the failed scenario error and target ID.",
    },
  ]
}

function runtimeTraceFindings(trace: RuntimeTraceDiagnosticInput | undefined): DiagnosticFinding[] {
  if (!trace) return []
  const planFindings =
    trace.plan?.status === "partial"
      ? [
          {
            id: "runtime.trace-incomplete",
            severity: "warning" as const,
            title: "Runtime trace completed with partial evidence",
            detail: "The runtime trace ran but one or more spans or probes did not complete successfully.",
            evidence: {
              artifact: "runtime-trace-plan.json",
              status: trace.plan.status,
              workload: trace.plan.workload ?? "unknown",
              surface: trace.plan.surface ?? "unknown",
            },
            next_action: "Inspect runtime-trace-plan.json, runtime-trace-spans.jsonl, and runtime-trace-events.jsonl.",
          },
        ]
      : []
  const failedSpans = (trace.spans ?? []).filter((span) => span.status === "failed")
  if (failedSpans.length === 0) return planFindings
  return [
    ...planFindings,
    {
      id: "runtime.trace-span-failed",
      severity: "warning",
      title: `Runtime trace recorded ${failedSpans.length} failed span${failedSpans.length === 1 ? "" : "s"}`,
      detail: "One or more runtime trace spans failed while exercising the target.",
      evidence: {
        artifact: "runtime-trace-spans.jsonl",
        failed_count: failedSpans.length,
        first_span_id: failedSpans[0]?.span_id ?? "unknown",
      },
      next_action: "Inspect runtime-trace-spans.jsonl and process logs for the failed span.",
    },
  ]
}

function traceSpanFindings(measurements: MeasurementEvent[]): DiagnosticFinding[] {
  return measurements
    .filter((measurement) => isTraceMeasurement(measurement.label))
    .filter((measurement) => !ignoredTraceMeasurement(measurement.label))
    .filter((measurement) => measurement.duration_ms >= traceThresholdMs(measurement.label))
    .map((measurement) => ({
      id: "speed.trace-span-slow",
      severity: measurement.duration_ms >= traceThresholdMs(measurement.label) * 4 ? "critical" : "warning",
      title: `Trace span ${measurement.label} took ${formatMs(measurement.duration_ms)}`,
      detail: "A runtime trace span exceeded the local latency threshold for its trace surface.",
      evidence: {
        artifact: "measurements.jsonl",
        label: measurement.label,
        duration_ms: measurement.duration_ms,
        threshold_ms: traceThresholdMs(measurement.label),
      },
      next_action:
        "Inspect runtime-trace-spans.jsonl, runtime-trace-events.jsonl, process logs, and any runtime-specific trace artifacts for this span.",
    }))
}

function isTraceMeasurement(label: string) {
  return /^(cli|startup|server|tui|ipc|io-artifact|agent-loop)-trace[.]/.test(label)
}

function ignoredTraceMeasurement(label: string) {
  return /\.(warmup|soak)$/.test(label)
}

function traceThresholdMs(label: string) {
  if (label.startsWith("startup-trace.")) return 2_000
  if (label.startsWith("server-trace.") && label.endsWith(".start")) return 5_000
  if (label.startsWith("io-artifact-trace.")) return 750
  return 1_000
}

function dataQualityFindings(
  samples: MemorySample[],
  resources: ResourceSample[],
  cdpMetrics: CdpMetricSample[],
): DiagnosticFinding[] {
  return [
    ...timestampFindings(samples, "samples.jsonl"),
    ...timestampFindings(resources, "resources.jsonl"),
    ...timestampFindings(cdpMetrics, "cdp-metrics.jsonl"),
    ...cdpErrorFindings(cdpMetrics),
    ...sampleResourceMismatchFindings(samples, resources),
    ...baselineQualityFindings(samples, resources),
  ]
}

function cdpErrorFindings(cdpMetrics: CdpMetricSample[]): DiagnosticFinding[] {
  const errors = cdpMetrics.filter((metric) => metric.error)
  if (errors.length === 0) return []
  return [
    {
      id: "data.cdp-error",
      severity: "warning",
      title: `CDP collection recorded ${errors.length} bounded error${errors.length === 1 ? "" : "s"}`,
      detail: "At least one local Chrome DevTools Protocol collection failed or timed out.",
      evidence: {
        artifact: "cdp-metrics.jsonl",
        error_count: errors.length,
      },
      next_action: "Inspect cdp-metrics.jsonl and verify the target exposes a local loopback debugging endpoint.",
    },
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

function cdpMetricFindings(cdpMetrics: CdpMetricSample[]): DiagnosticFinding[] {
  return grouped(
    cdpMetrics.filter((metric) => !metric.error && metric.target_id),
    (metric) => metric.target_id ?? "unknown-target",
  ).flatMap(([targetId, values]) => {
    const baseline = cdpMetricsFromBaseline(values)
    return [
      ...rendererHeapGrowthFinding(targetId, baseline.values, baseline.time),
      ...domNodeGrowthFinding(targetId, baseline.values, baseline.time),
    ]
  })
}

function cdpMetricsFromBaseline(values: CdpMetricSample[]) {
  const sorted = values.toSorted((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
  const baselineIndex = sorted.findIndex((metric) => metric.phase?.endsWith(".warmup.complete"))
  if (baselineIndex === -1) return { values: sorted }
  return {
    values: sorted.slice(baselineIndex),
    time: sorted[baselineIndex]?.time,
  }
}

function rendererHeapGrowthFinding(targetId: string, values: CdpMetricSample[], baselineTime?: string): DiagnosticFinding[] {
  const series = numberSeries(values, (metric) => metric.renderer_heap_used_bytes)
  if (!series) return []
  const delta = series.peak.value - series.first.value
  const threshold = 32 * 1024 * 1024
  if (delta < threshold) return []
  return [
    {
      id: "ui.renderer-heap-growth",
      severity: delta >= 128 * 1024 * 1024 ? "critical" : "warning",
      title: `Renderer heap grew by ${formatBytes(delta)} for ${targetId}`,
      detail: "Renderer JS heap increased beyond the UI trace growth threshold.",
      evidence: {
        target_id: targetId,
        field: "renderer_heap_used_bytes",
        first: series.first.value,
        last: series.last.value,
        peak: series.peak.value,
        delta,
        ...(baselineTime ? { baseline_time: baselineTime } : {}),
      },
      next_action:
        "Inspect cdp-metrics.jsonl with ui-scenarios.jsonl and ui-trace-events.jsonl; drill down to the scenario phase where heap growth appears.",
    },
  ]
}

function domNodeGrowthFinding(targetId: string, values: CdpMetricSample[], baselineTime?: string): DiagnosticFinding[] {
  const series = numberSeries(values, (metric) => metric.dom_nodes)
  if (!series) return []
  const delta = series.peak.value - series.first.value
  if (delta < 1_500 && series.peak.value < 10_000) return []
  return [
    {
      id: "ui.dom-node-growth",
      severity: series.peak.value >= 25_000 ? "critical" : "warning",
      title: `DOM nodes grew by ${delta} for ${targetId}`,
      detail: "Renderer DOM node count increased beyond the UI trace threshold.",
      evidence: {
        target_id: targetId,
        field: "dom_nodes",
        first: series.first.value,
        last: series.last.value,
        peak: series.peak.value,
        delta,
        ...(baselineTime ? { baseline_time: baselineTime } : {}),
      },
      next_action:
        "Inspect cdp-metrics.jsonl with ui-scenarios.jsonl; look for retained lists, virtualization misses, or repeated append/render growth.",
    },
  ]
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

function formatMs(value: number) {
  return `${value.toFixed(1)} ms`
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ["B", "KB", "MB", "GB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`
}
