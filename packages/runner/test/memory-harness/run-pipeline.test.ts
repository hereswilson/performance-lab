import { describe, expect, test } from "bun:test"
import {
  RUN_PIPELINE_CHECKPOINTS,
  RUN_PIPELINE_STAGES,
  validateRunPipelineCheckpoints,
} from "../../src/modules/experiment-runner/PublicAPI"

describe("experiment runner run pipeline", () => {
  test("describes the run-oriented pipeline stages", () => {
    expect(RUN_PIPELINE_STAGES.map((stage) => stage.id)).toEqual([
      "configure",
      "prepare",
      "execute",
      "cleanup",
      "finalize",
      "summarize",
    ])
    expect(RUN_PIPELINE_STAGES.every((stage) => stage.architecture === "run-pipeline")).toBe(true)
    expect(RUN_PIPELINE_CHECKPOINTS).toEqual({
      started: "run.started",
      cacheHit: "run.cache.hit",
      cleanupFailed: "run.cleanup.failed",
      finished: "run.finished",
    })
  })

  test("validates pipeline checkpoint ordering without requiring workload internals", () => {
    expect(
      validateRunPipelineCheckpoints([
        { step: "run.started" },
        { step: "workload.prepare" },
        { step: "run.cleanup.failed" },
        { step: "run.finished" },
      ]),
    ).toEqual([])

    expect(validateRunPipelineCheckpoints([{ step: "run.finished" }, { step: "run.started" }])).toEqual([
      "run.finished cannot be recorded before run.started",
    ])
    expect(
      validateRunPipelineCheckpoints([
        { step: "run.started" },
        { step: "run.finished" },
        { step: "run.cleanup.failed" },
      ]),
    ).toEqual(["run.cleanup.failed cannot be recorded after run.finished"])
  })
})
