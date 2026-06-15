import { type CiRegressionMode } from "../../../core/config.ts"
import { type BaselineMetricComparison, type RunSummary } from "../../../core/run.ts"

export type CiRegressionStatus = "disabled" | "passed" | "warned" | "failed"

export type CiRegressionMetric = {
  run_id: string
  source_run_id: string
  label: string
  metric: string
  baseline?: number
  current?: number
  delta?: number
  ratio?: number
}

export type CiRegressionDecision = {
  mode: CiRegressionMode
  status: CiRegressionStatus
  exit_code: 0 | 3
  reasons: string[]
  regressed_metrics: CiRegressionMetric[]
}

export function evaluateCiRegressionGate(input: {
  mode: CiRegressionMode
  summaries: RunSummary[]
}): CiRegressionDecision {
  if (input.mode === "off") return decision(input.mode, "disabled", [])
  const reasons = input.summaries.flatMap(summaryReasons)
  const status = reasons.length === 0 ? "passed" : input.mode === "fail" ? "failed" : "warned"
  return decision(input.mode, status, reasons, input.summaries.flatMap(regressedMetrics))
}

function decision(
  mode: CiRegressionMode,
  status: CiRegressionStatus,
  reasons: string[],
  regressed_metrics: CiRegressionMetric[] = [],
): CiRegressionDecision {
  return {
    mode,
    status,
    exit_code: status === "failed" ? 3 : 0,
    reasons,
    regressed_metrics,
  }
}

function summaryReasons(summary: RunSummary) {
  if (!summary.baseline_comparison) return [`${summary.run_id} has no baseline comparison`]
  if (summary.baseline_comparison.highest_status === "regressed") return [`${summary.run_id} regressed against baseline`]
  if (summary.baseline_comparison.highest_status === "incomplete") return [`${summary.run_id} has incomplete baseline comparison`]
  return []
}

function regressedMetrics(summary: RunSummary): CiRegressionMetric[] {
  if (!summary.baseline_comparison) return []
  return summary.baseline_comparison.metrics
    .filter((metric) => metric.status === "regressed")
    .map((metric) => ciMetric(summary, metric))
}

function ciMetric(summary: RunSummary, metric: BaselineMetricComparison): CiRegressionMetric {
  return {
    run_id: summary.run_id,
    source_run_id: summary.baseline_comparison?.source_run_id ?? "",
    label: metric.label,
    metric: metric.metric,
    baseline: metric.baseline,
    current: metric.current,
    delta: metric.delta,
    ratio: metric.ratio,
  }
}
