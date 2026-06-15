import { describe, expect, test } from "bun:test"
import { evaluateCiRegressionGate } from "../../src/modules/ci-regression/PublicAPI"
import { type RunSummary } from "../../src/core/run"

describe("memory harness CI regression gate", () => {
  test("is disabled by default", () => {
    expect(evaluateCiRegressionGate({ mode: "off", summaries: [summary("run-1")] })).toEqual({
      mode: "off",
      status: "disabled",
      exit_code: 0,
      reasons: [],
      regressed_metrics: [],
    })
  })

  test("fails when a comparison-capable run regresses", () => {
    const decision = evaluateCiRegressionGate({
      mode: "fail",
      summaries: [
        summary("run-2", {
          baseline_comparison: {
            source_run_id: "baseline",
            source_output_dir: "/runs/baseline",
            current_run_id: "run-2",
            highest_status: "regressed",
            metrics: [
              {
                label: "electron-pressure",
                metric: "memory.delta_rss_bytes",
                baseline: 1024,
                current: 2048,
                delta: 1024,
                ratio: 2,
                direction: "lower-is-better",
                status: "regressed",
              },
            ],
          },
        }),
      ],
    })

    expect(decision).toMatchObject({
      mode: "fail",
      status: "failed",
      exit_code: 3,
      reasons: ["run-2 regressed against baseline"],
      regressed_metrics: [
        {
          run_id: "run-2",
          source_run_id: "baseline",
          label: "electron-pressure",
          metric: "memory.delta_rss_bytes",
          baseline: 1024,
          current: 2048,
          delta: 1024,
          ratio: 2,
        },
      ],
    })
  })

  test("fails closed when the requested gate has no baseline comparison", () => {
    expect(evaluateCiRegressionGate({ mode: "fail", summaries: [summary("run-3")] })).toMatchObject({
      status: "failed",
      exit_code: 3,
      reasons: ["run-3 has no baseline comparison"],
    })
  })

  test("warn mode reports problems without failing the process", () => {
    expect(
      evaluateCiRegressionGate({
        mode: "warn",
        summaries: [
          summary("run-4", {
            baseline_comparison: {
              source_run_id: "baseline",
              source_output_dir: "/runs/baseline",
              current_run_id: "run-4",
              highest_status: "incomplete",
              metrics: [
                {
                  label: "startup",
                  metric: "speed.p95_ms",
                  current: 250,
                  direction: "lower-is-better",
                  status: "missing-baseline",
                },
              ],
            },
          }),
        ],
      }),
    ).toMatchObject({
      mode: "warn",
      status: "warned",
      exit_code: 0,
      reasons: ["run-4 has incomplete baseline comparison"],
    })
  })
})

function summary(runId: string, overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    run_id: runId,
    workload: "electron-pressure",
    started_at: "2026-06-14T00:00:00.000Z",
    finished_at: "2026-06-14T00:01:00.000Z",
    output_dir: `/runs/${runId}`,
    repo_dir: "/repo/app",
    samples: 0,
    steps: 0,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [],
    heap_snapshots: [],
    ...overrides,
  }
}
