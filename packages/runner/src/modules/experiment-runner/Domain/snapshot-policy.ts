import { type HarnessConfig } from "../../../core/config.ts"
import { type MemorySample } from "../../../core/run.ts"

export function shouldTriggerSnapshot(input: {
  config: HarnessConfig
  run_started_at: string
  first_rss_bytes: number | undefined
  sample: MemorySample
}) {
  if (input.config.snapshot_mode !== "on-threshold") return false
  if (input.sample.rss_bytes === undefined) return false

  const ageMs = new Date(input.sample.time).getTime() - new Date(input.run_started_at).getTime()
  if (ageMs < input.config.snapshot_min_age_ms) return false

  if (input.sample.rss_bytes >= input.config.snapshot_rss_mb * 1024 * 1024) return true
  if (input.first_rss_bytes === undefined) return false
  return input.sample.rss_bytes - input.first_rss_bytes >= input.config.snapshot_growth_mb * 1024 * 1024
}
