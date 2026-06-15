import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../../src/core/config"
import { shouldTriggerSnapshot } from "../../src/core/snapshot-policy"

describe("memory harness snapshot policy", () => {
  test("does not trigger snapshots by default", () => {
    expect(
      shouldTriggerSnapshot({
        config: defaultConfig(),
        run_started_at: "2026-01-01T00:00:00.000Z",
        first_rss_bytes: 100,
        sample: sample("2026-01-01T00:01:00.000Z", 10 * 1024 * 1024 * 1024),
      }),
    ).toBe(false)
  })

  test("triggers when process-tree RSS crosses the configured threshold", () => {
    expect(
      shouldTriggerSnapshot({
        config: { ...defaultConfig(), snapshot_mode: "on-threshold", snapshot_rss_mb: 2048 },
        run_started_at: "2026-01-01T00:00:00.000Z",
        first_rss_bytes: 100,
        sample: sample("2026-01-01T00:01:00.000Z", 2_049 * 1024 * 1024),
      }),
    ).toBe(true)
  })

  test("triggers when RSS growth crosses the configured threshold after the minimum age", () => {
    expect(
      shouldTriggerSnapshot({
        config: {
          ...defaultConfig(),
          snapshot_mode: "on-threshold",
          snapshot_rss_mb: 4096,
          snapshot_growth_mb: 512,
          snapshot_min_age_ms: 30_000,
        },
        run_started_at: "2026-01-01T00:00:00.000Z",
        first_rss_bytes: 100 * 1024 * 1024,
        sample: sample("2026-01-01T00:00:29.000Z", 700 * 1024 * 1024),
      }),
    ).toBe(false)

    expect(
      shouldTriggerSnapshot({
        config: {
          ...defaultConfig(),
          snapshot_mode: "on-threshold",
          snapshot_rss_mb: 4096,
          snapshot_growth_mb: 512,
          snapshot_min_age_ms: 30_000,
        },
        run_started_at: "2026-01-01T00:00:00.000Z",
        first_rss_bytes: 100 * 1024 * 1024,
        sample: sample("2026-01-01T00:00:30.000Z", 700 * 1024 * 1024),
      }),
    ).toBe(true)
  })
})

function sample(time: string, rssBytes: number) {
  return {
    time,
    pid: 1,
    label: "opencode-serve",
    source: "test",
    rss_bytes: rssBytes,
  }
}
