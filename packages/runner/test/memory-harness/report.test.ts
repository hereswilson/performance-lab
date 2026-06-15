import { describe, expect, test } from "bun:test"
import { summarizeMemory } from "../../src/core/report"
import { type MemorySample } from "../../src/core/run"

describe("memory harness report", () => {
  test("summarizes RSS percentiles with nearest-rank semantics", () => {
    expect(
      summarizeMemory([
        sample("target", "2026-01-01T00:00:00.000Z", 50),
        sample("target", "2026-01-01T00:00:01.000Z", 10),
        sample("target", "2026-01-01T00:00:02.000Z", 40),
        sample("target", "2026-01-01T00:00:03.000Z", 20),
        sample("target", "2026-01-01T00:00:04.000Z", 30),
      ]).target,
    ).toMatchObject({
      count: 5,
      first_rss_bytes: 50,
      last_rss_bytes: 30,
      peak_rss_bytes: 50,
      p50_rss_bytes: 30,
      p95_rss_bytes: 50,
      p99_rss_bytes: 50,
    })
  })

  test("keeps colliding display labels separate", () => {
    expect(
      summarizeMemory([
        sample("a-b", "2026-01-01T00:00:00.000Z", 10),
        sample("a.b", "2026-01-01T00:00:00.000Z", 20),
        sample("a_b", "2026-01-01T00:00:00.000Z", 30),
      ]),
    ).toMatchObject({
      "a-b": { count: 1, peak_rss_bytes: 10 },
      "a.b": { count: 1, peak_rss_bytes: 20 },
      a_b: { count: 1, peak_rss_bytes: 30 },
    })
  })
})

function sample(label: string, time: string, rss_bytes: number): MemorySample {
  return {
    time,
    pid: 1,
    label,
    source: "test",
    rss_bytes,
  }
}
