import { describe, expect, test } from "bun:test"
import {
  benchmarkNativeProbeCandidate,
  evaluateNativeProbeBenchmark,
  type NativeProbeSampler,
} from "../../src/modules/process-sampling/PublicAPI/index.ts"

describe("native probe contract", () => {
  test("prefers an optional native probe only when benchmark evidence beats the current collector", async () => {
    const now = fakeClock([0, 5, 5, 11, 11, 13, 13, 15])
    const current = sampler("typescript-process-sampling", {
      capabilities: ["process-tree", "resource-counters"],
      metrics: { rss_bytes: 10_000, fd_count: 12 },
    })
    const candidate = sampler("rust-native-probe", {
      capabilities: ["process-tree", "resource-counters"],
      metrics: { rss_bytes: 10_000, fd_count: 12 },
    })

    const decision = await benchmarkNativeProbeCandidate({
      current,
      candidate,
      iterations: 2,
      required_capabilities: ["process-tree", "resource-counters"],
      required_metrics: ["rss_bytes", "fd_count"],
      max_overhead_ratio: 0.75,
      now,
    })

    expect(decision).toMatchObject({
      status: "prefer-native",
      current_collector_id: "typescript-process-sampling",
      candidate_probe_id: "rust-native-probe",
      current_median_ms: 5.5,
      candidate_median_ms: 2,
      overhead_ratio: expect.closeTo(0.36, 2),
      default_enabled: false,
      required_capabilities: ["process-tree", "resource-counters"],
      required_metrics: ["rss_bytes", "fd_count"],
    })
  })

  test("falls back to the current collector when the native probe is unavailable, incomplete, or slower", () => {
    expect(
      evaluateNativeProbeBenchmark({
        current_collector_id: "typescript-process-sampling",
        candidate_probe_id: "rust-native-probe",
        candidate_status: "unavailable",
        current_sample_durations_ms: [4, 5, 6],
        candidate_sample_durations_ms: [1, 1, 1],
        required_capabilities: ["process-tree"],
        candidate_capabilities: ["process-tree"],
        required_metrics: ["rss_bytes"],
        candidate_metrics: ["rss_bytes"],
      }),
    ).toMatchObject({
      status: "fallback-current",
      reasons: expect.arrayContaining(["candidate-unavailable"]),
      default_enabled: false,
    })

    expect(
      evaluateNativeProbeBenchmark({
        current_collector_id: "typescript-process-sampling",
        candidate_probe_id: "rust-native-probe",
        candidate_status: "available",
        current_sample_durations_ms: [4, 5, 6],
        candidate_sample_durations_ms: [1, 1, 1],
        required_capabilities: ["process-tree", "resource-counters"],
        candidate_capabilities: ["process-tree"],
        required_metrics: ["rss_bytes", "fd_count"],
        candidate_metrics: ["rss_bytes"],
      }),
    ).toMatchObject({
      status: "fallback-current",
      reasons: expect.arrayContaining(["missing-capabilities:resource-counters", "missing-metrics:fd_count"]),
    })

    expect(
      evaluateNativeProbeBenchmark({
        current_collector_id: "typescript-process-sampling",
        candidate_probe_id: "rust-native-probe",
        candidate_status: "available",
        current_sample_durations_ms: [4, 5, 6],
        candidate_sample_durations_ms: [5, 6, 7],
        required_capabilities: ["process-tree"],
        candidate_capabilities: ["process-tree"],
        required_metrics: ["rss_bytes"],
        candidate_metrics: ["rss_bytes"],
        max_overhead_ratio: 0.75,
      }),
    ).toMatchObject({
      status: "fallback-current",
      reasons: expect.arrayContaining(["overhead-not-improved"]),
    })
  })
})

function sampler(
  id: string,
  result: Awaited<ReturnType<NativeProbeSampler["sample"]>>,
): NativeProbeSampler {
  return {
    id,
    sample: async () => result,
  }
}

function fakeClock(values: number[]) {
  const queue = [...values]
  return () => queue.shift() ?? values[values.length - 1] ?? 0
}
