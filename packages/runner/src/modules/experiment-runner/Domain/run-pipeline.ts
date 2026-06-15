export type RunPipelineStageId = "configure" | "prepare" | "execute" | "cleanup" | "finalize" | "summarize"

export type RunPipelineStage = {
  id: RunPipelineStageId
  architecture: "run-pipeline"
  owns: string
}

export const RUN_PIPELINE_STAGES: RunPipelineStage[] = [
  { id: "configure", architecture: "run-pipeline", owns: "resolve config, output directory, manifest, and cache key" },
  { id: "prepare", architecture: "run-pipeline", owns: "prepare synthetic repositories and runtime diagnostics" },
  { id: "execute", architecture: "run-pipeline", owns: "run the selected workload through injected ports" },
  { id: "cleanup", architecture: "run-pipeline", owns: "dispose workload and run-scoped resources" },
  { id: "finalize", architecture: "run-pipeline", owns: "collect final samples, snapshots, native diagnostics, and run facts" },
  { id: "summarize", architecture: "run-pipeline", owns: "derive findings, evidence, agent tasks, and summary artifacts" },
]

export const RUN_PIPELINE_CHECKPOINTS = {
  started: "run.started",
  cacheHit: "run.cache.hit",
  cleanupFailed: "run.cleanup.failed",
  finished: "run.finished",
} as const

export function validateRunPipelineCheckpoints(events: Array<{ step: string }>): string[] {
  const startedAt = firstIndex(events, RUN_PIPELINE_CHECKPOINTS.started)
  const finishedAt = firstIndex(events, RUN_PIPELINE_CHECKPOINTS.finished)
  const cleanupFailureAfterFinished = events.findIndex(
    (event, index) => event.step === RUN_PIPELINE_CHECKPOINTS.cleanupFailed && finishedAt !== -1 && index > finishedAt,
  )
  const violations: string[] = []

  if (finishedAt !== -1 && (startedAt === -1 || finishedAt < startedAt)) {
    violations.push(`${RUN_PIPELINE_CHECKPOINTS.finished} cannot be recorded before ${RUN_PIPELINE_CHECKPOINTS.started}`)
  }
  if (cleanupFailureAfterFinished !== -1) {
    violations.push(`${RUN_PIPELINE_CHECKPOINTS.cleanupFailed} cannot be recorded after ${RUN_PIPELINE_CHECKPOINTS.finished}`)
  }

  return violations
}

function firstIndex(events: Array<{ step: string }>, step: string) {
  return events.findIndex((event) => event.step === step)
}
