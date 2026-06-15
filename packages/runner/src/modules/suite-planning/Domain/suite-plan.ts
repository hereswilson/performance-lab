import { type HarnessConfig, type SuiteName } from "../../../core/config.ts"

export type SuiteCase = {
  name: string
  config: HarnessConfig
}

export type SuitePlan = {
  name: SuiteName | "single"
  cases: SuiteCase[]
}

const ring1FileVariants = [
  "production-filesystem-discard",
  "production-json-typed",
  "production-json-raw",
  "production-new-filesystem-discard",
  "production-new-json-typed",
  "production-new-json-raw",
  "production-json",
]

export function createSuitePlan(config: HarnessConfig): SuitePlan {
  if (!config.suite) return { name: "single", cases: [{ name: config.version_label ?? config.workload, config }] }
  if (config.suite === "ring1-file-ladder") return ring1FileLadder(config)
  return { name: "single", cases: [{ name: config.version_label ?? config.workload, config }] }
}

function ring1FileLadder(config: HarnessConfig): SuitePlan {
  const repeats = Math.max(1, Math.floor(config.suite_repeat))
  return {
    name: "ring1-file-ladder",
    cases: [50, 100].flatMap((steps, stepIndex) =>
      Array.from({ length: repeats }, (_, repeatIndex) => {
        const name = `ring1-file-ladder-steps-${steps}-run-${repeatIndex + 1}`
        return {
          name,
          config: {
            ...config,
            workload: "file-content-slices",
            mode: "combined",
            suite: undefined,
            steps,
            workspace_count: 12,
            file_size_kb: 128,
            sample_every_steps: 10,
            duration_ms: 0,
            force_gc: true,
            port: config.port + stepIndex * repeats + repeatIndex,
            version_label: name,
            slice_variants: ring1FileVariants,
          },
        }
      }),
    ),
  }
}
