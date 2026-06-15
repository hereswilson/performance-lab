import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../../src/core/config"
import { createSuitePlan } from "../../src/modules/suite-planning/PublicAPI"

describe("memory harness suite planning", () => {
  test("expands the Ring 1 file-content ladder into repeatable stress cases", () => {
    const plan = createSuitePlan({
      ...defaultConfig(),
      suite: "ring1-file-ladder",
      suite_repeat: 3,
      port: 5100,
    })

    expect(plan.name).toBe("ring1-file-ladder")
    expect(plan.cases.map((item) => item.name)).toEqual([
      "ring1-file-ladder-steps-50-run-1",
      "ring1-file-ladder-steps-50-run-2",
      "ring1-file-ladder-steps-50-run-3",
      "ring1-file-ladder-steps-100-run-1",
      "ring1-file-ladder-steps-100-run-2",
      "ring1-file-ladder-steps-100-run-3",
    ])
    expect(plan.cases.map((item) => item.config.port)).toEqual([5100, 5101, 5102, 5103, 5104, 5105])
    expect(plan.cases.map((item) => item.config.steps)).toEqual([50, 50, 50, 100, 100, 100])
    expect(plan.cases.every((item) => item.config.workload === "file-content-slices")).toBe(true)
    expect(plan.cases.every((item) => item.config.workspace_count === 12)).toBe(true)
    expect(plan.cases.every((item) => item.config.file_size_kb === 128)).toBe(true)
    expect(plan.cases.every((item) => item.config.force_gc === true)).toBe(true)
    expect(plan.cases.every((item) => item.config.duration_ms === 0)).toBe(true)
    expect(plan.cases.every((item) => item.config.sample_every_steps === 10)).toBe(true)
    expect(plan.cases[0]?.config.slice_variants).toEqual([
      "production-filesystem-discard",
      "production-json-typed",
      "production-json-raw",
      "production-new-filesystem-discard",
      "production-new-json-typed",
      "production-new-json-raw",
      "production-json",
    ])
  })

  test("returns the configured single run when no suite is selected", () => {
    const config = { ...defaultConfig(), workload: "long-session" as const, version_label: "single" }

    expect(createSuitePlan(config).cases).toEqual([{ name: "single", config }])
  })
})
