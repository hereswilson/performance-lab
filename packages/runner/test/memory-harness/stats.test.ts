import { describe, expect, test } from "bun:test"
import { summarizeDurations, summarizeMeasurements } from "../../src/core/stats"

describe("memory harness stats", () => {
  test("summarizes duration percentiles with nearest-rank semantics", () => {
    expect(summarizeDurations([50, 10, 40, 20, 30])).toEqual({
      count: 5,
      min_ms: 10,
      max_ms: 50,
      avg_ms: 30,
      p50_ms: 30,
      p95_ms: 50,
      p99_ms: 50,
    })
  })

  test("returns an empty summary for no durations", () => {
    expect(summarizeDurations([])).toEqual({ count: 0 })
  })

  test("keeps colliding display labels separate", () => {
    expect(
      summarizeMeasurements([
        { time: "2026-01-01T00:00:00.000Z", label: "a-b", duration_ms: 10 },
        { time: "2026-01-01T00:00:00.000Z", label: "a.b", duration_ms: 20 },
        { time: "2026-01-01T00:00:00.000Z", label: "a_b", duration_ms: 30 },
      ]),
    ).toMatchObject({
      "a-b": { count: 1, p50_ms: 10 },
      "a.b": { count: 1, p50_ms: 20 },
      a_b: { count: 1, p50_ms: 30 },
    })
  })
})
