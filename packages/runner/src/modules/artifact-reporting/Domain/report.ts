import { type MemorySample } from "../../../core/run.ts"
import { type MemorySummary } from "../../../contracts/run.ts"

export type { MemorySummary } from "../../../contracts/run.ts"

export function summarizeMemory(samples: MemorySample[]) {
  const groups = new Map<string, MemorySample[]>()
  for (const sample of samples) {
    if (sample.rss_bytes === undefined) continue
    groups.set(sample.label, [...(groups.get(sample.label) ?? []), sample])
  }
  return withCompatibilityAliases(
    Object.fromEntries(Array.from(groups.entries()).map(([label, values]) => [label, summarizeProcessMemory(values)])),
  )
}

function summarizeProcessMemory(samples: MemorySample[]): MemorySummary {
  const sorted = samples.toSorted((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const rss = sorted.map((sample) => sample.rss_bytes ?? 0).toSorted((a, b) => a - b)
  const firstRss = first.rss_bytes ?? 0
  const lastRss = last.rss_bytes ?? 0
  const minutes = Math.max(0, (new Date(last.time).getTime() - new Date(first.time).getTime()) / 60_000)
  return {
    count: sorted.length,
    first_rss_bytes: firstRss,
    last_rss_bytes: lastRss,
    peak_rss_bytes: sorted.reduce((peak, sample) => Math.max(peak, sample.rss_bytes ?? 0), 0),
    p50_rss_bytes: percentile(rss, 50),
    p95_rss_bytes: percentile(rss, 95),
    p99_rss_bytes: percentile(rss, 99),
    ...optionalPeak("peak_root_rss_bytes", sorted.map((sample) => sample.root_rss_bytes)),
    ...optionalPeak("peak_child_rss_bytes", sorted.map((sample) => sample.child_rss_bytes)),
    ...optionalPeak("peak_process_count", sorted.map((sample) => sample.process_count)),
    delta_rss_bytes: lastRss - firstRss,
    growth_bytes_per_minute: minutes === 0 ? 0 : (lastRss - firstRss) / minutes,
  }
}

function percentile(sorted: number[], rank: number) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((rank / 100) * sorted.length) - 1))] ?? 0
}

function optionalPeak(key: "peak_root_rss_bytes" | "peak_child_rss_bytes" | "peak_process_count", values: Array<number | undefined>) {
  const present = values.filter((value): value is number => value !== undefined)
  if (present.length === 0) return {}
  return { [key]: Math.max(...present) }
}

function withCompatibilityAliases(summary: Record<string, MemorySummary>) {
  const aliases = Object.fromEntries(
    Object.keys(summary)
      .map((label) => [label, labelKey(label)] as const)
      .filter((entry) => entry[0] !== entry[1]),
  )
  const aliasCounts = Object.values(aliases).reduce<Record<string, number>>(
    (counts, alias) => ({ ...counts, [alias]: (counts[alias] ?? 0) + 1 }),
    {},
  )
  return {
    ...summary,
    ...Object.fromEntries(
      Object.entries(aliases)
        .filter((entry) => aliasCounts[entry[1]] === 1 && summary[entry[1]] === undefined)
        .map((entry) => [entry[1], summary[entry[0]]]),
    ),
  }
}

function labelKey(label: string) {
  return label.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")
}
