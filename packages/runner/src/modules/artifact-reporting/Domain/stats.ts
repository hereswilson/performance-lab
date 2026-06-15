import { type MeasurementEvent } from "../../../core/run.ts"
import { type DurationSummary } from "../../../contracts/run.ts"

export type { DurationSummary } from "../../../contracts/run.ts"

export function summarizeDurations(values: number[]): DurationSummary {
  if (values.length === 0) return { count: 0 }
  const sorted = values.toSorted((a, b) => a - b)
  return {
    count: sorted.length,
    min_ms: sorted[0],
    max_ms: sorted[sorted.length - 1],
    avg_ms: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    p99_ms: percentile(sorted, 99),
  }
}

export function summarizeMeasurements(events: MeasurementEvent[]) {
  const groups = new Map<string, number[]>()
  for (const event of events) {
    const group = groups.get(event.label) ?? []
    group.push(event.duration_ms)
    groups.set(event.label, group)
  }
  return withCompatibilityAliases(
    Object.fromEntries(Array.from(groups.entries()).map((entry) => [entry[0], summarizeDurations(entry[1])])),
  )
}

function percentile(sorted: number[], rank: number) {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((rank / 100) * sorted.length) - 1))
  return sorted[index]
}

function withCompatibilityAliases(summary: Record<string, DurationSummary>) {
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
