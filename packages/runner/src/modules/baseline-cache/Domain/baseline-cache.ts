import { createHash } from "node:crypto"
import { type HarnessConfig } from "../../../core/config.ts"
import {
  type BaselineComparison,
  type BaselineMetricComparison,
  type RunManifest,
  type RunSubject,
  type RunSummary,
} from "../../../core/run.ts"

export const harnessCompatibilityVersion = 1

export type BaselineCacheKey = {
  hash: string
  parts: {
    harness_compatibility_version: number
    config: Partial<HarnessConfig>
    subject: RunSubject
    system: Pick<
      RunManifest["system"],
      "platform" | "arch" | "os_release" | "os_version" | "bun_version" | "node_compat_version" | "is_wsl"
    >
  }
}

export type BaselineCacheEntry = {
  key: BaselineCacheKey
  manifest: RunManifest
  summary: RunSummary
  cached_at?: string
}

export type BaselineCacheStore = {
  read: (key: BaselineCacheKey) => Promise<BaselineCacheEntry | undefined>
  write: (entry: BaselineCacheEntry) => Promise<void>
}

export function createBaselineCacheKey(input: {
  config: HarnessConfig
  subject: RunSubject
  system: RunManifest["system"]
}): BaselineCacheKey {
  const parts: BaselineCacheKey["parts"] = {
    harness_compatibility_version: harnessCompatibilityVersion,
    config: cacheableConfig(input.config),
    subject: input.subject,
    system: {
      platform: input.system.platform,
      arch: input.system.arch,
      os_release: input.system.os_release,
      os_version: input.system.os_version,
      bun_version: input.system.bun_version,
      node_compat_version: input.system.node_compat_version,
      is_wsl: input.system.is_wsl,
    },
  }
  return {
    hash: createHash("sha256").update(stableJson(parts)).digest("hex"),
    parts,
  }
}

export function baselineCacheKeyMatches(left: Pick<BaselineCacheKey, "hash">, right: Pick<BaselineCacheKey, "hash">) {
  return left.hash === right.hash
}

export function compareRunSummaries(input: { baseline: RunSummary; current: RunSummary }): BaselineComparison {
  const metrics = [
    ...memoryComparisons(input.baseline, input.current),
    ...speedComparisons(input.baseline, input.current),
  ]
  return {
    source_run_id: input.baseline.run_id,
    source_output_dir: input.baseline.output_dir,
    current_run_id: input.current.run_id,
    metrics,
    highest_status: highestStatus(metrics),
  }
}

function memoryComparisons(baseline: RunSummary, current: RunSummary): BaselineMetricComparison[] {
  const labels = unionKeys(baseline.memory, current.memory)
  return labels.flatMap((label) => [
    compareMetric({
      label,
      metric: "memory.peak_rss_bytes",
      baseline: baseline.memory?.[label]?.peak_rss_bytes,
      current: current.memory?.[label]?.peak_rss_bytes,
      direction: "lower-is-better",
    }),
    compareMetric({
      label,
      metric: "memory.delta_rss_bytes",
      baseline: baseline.memory?.[label]?.delta_rss_bytes,
      current: current.memory?.[label]?.delta_rss_bytes,
      direction: "lower-is-better",
    }),
    compareMetric({
      label,
      metric: "memory.growth_bytes_per_minute",
      baseline: baseline.memory?.[label]?.growth_bytes_per_minute,
      current: current.memory?.[label]?.growth_bytes_per_minute,
      direction: "lower-is-better",
    }),
  ])
}

function speedComparisons(baseline: RunSummary, current: RunSummary): BaselineMetricComparison[] {
  const labels = unionKeys(baseline.speed, current.speed)
  return labels.flatMap((label) => [
    compareMetric({
      label,
      metric: "speed.avg_ms",
      baseline: baseline.speed?.[label]?.avg_ms,
      current: current.speed?.[label]?.avg_ms,
      direction: "lower-is-better",
    }),
    compareMetric({
      label,
      metric: "speed.p95_ms",
      baseline: baseline.speed?.[label]?.p95_ms,
      current: current.speed?.[label]?.p95_ms,
      direction: "lower-is-better",
    }),
    compareMetric({
      label,
      metric: "speed.max_ms",
      baseline: baseline.speed?.[label]?.max_ms,
      current: current.speed?.[label]?.max_ms,
      direction: "lower-is-better",
    }),
  ])
}

function compareMetric(input: {
  label: string
  metric: string
  baseline?: number
  current?: number
  direction: BaselineMetricComparison["direction"]
}): BaselineMetricComparison {
  if (input.baseline === undefined) {
    return { ...input, status: "missing-baseline" }
  }
  if (input.current === undefined) {
    return { ...input, status: "missing-current" }
  }
  const delta = input.current - input.baseline
  const lowerIsBetter = input.direction === "lower-is-better"
  return {
    ...input,
    delta,
    ratio: input.baseline === 0 ? undefined : input.current / input.baseline,
    status:
      delta === 0
        ? "unchanged"
        : lowerIsBetter
          ? delta < 0
            ? "improved"
            : "regressed"
          : delta > 0
            ? "improved"
            : "regressed",
  }
}

function highestStatus(metrics: BaselineMetricComparison[]): BaselineComparison["highest_status"] {
  if (metrics.some((metric) => metric.status === "regressed")) return "regressed"
  if (metrics.some((metric) => metric.status === "missing-baseline" || metric.status === "missing-current")) return "incomplete"
  if (metrics.some((metric) => metric.status === "improved")) return "improved"
  return "unchanged"
}

function unionKeys<A, B>(left: Record<string, A> | undefined, right: Record<string, B> | undefined) {
  return [...new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})])].toSorted()
}

function cacheableConfig(config: HarnessConfig): Partial<HarnessConfig> {
  const { output_root, repo_dir, cache_mode, ci_regression, dry_run, ...cacheable } = config
  return cacheable
}

function stableJson(value: unknown) {
  return JSON.stringify(stableValue(value))
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter((entry) => entry[1] !== undefined)
      .toSorted((left, right) => left[0].localeCompare(right[0]))
      .map((entry) => [entry[0], stableValue(entry[1])]),
  )
}
