import {
  runExperiment as runExperimentUseCase,
  type RunExperimentInput,
} from "../modules/experiment-runner/Application/run-experiment.ts"
import { findHeapSnapshots } from "../infrastructure/heap-artifacts.ts"
import { createSyntheticRepo } from "../infrastructure/synthetic-repo.ts"

type CompatibilityInput = Omit<RunExperimentInput, "create_synthetic_repo" | "find_heap_snapshots"> &
  Partial<Pick<RunExperimentInput, "create_synthetic_repo" | "find_heap_snapshots">>

export function runExperiment(input: CompatibilityInput) {
  return runExperimentUseCase({
    ...input,
    create_synthetic_repo: input.create_synthetic_repo ?? createSyntheticRepo,
    find_heap_snapshots: input.find_heap_snapshots ?? findHeapSnapshots,
  })
}

export type { RunExperimentInput }
