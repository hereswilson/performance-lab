import {
  createRunnerConfig,
  type RunnerAPI,
  type RunnerConfig,
  type RunnerReportExport,
  type RunnerRunEvent,
  type RunnerRunHandle,
} from "../../../contracts/index.ts"
import { type BaselineComparison, type RunSummary } from "../../../core/run.ts"

export type RunnerControlPlaneState =
  | { status: "idle" }
  | { status: "running"; active_run: { run_id: string; output_dir: string } }
  | { status: "completed"; last_summary: RunSummary }
  | { status: "cancelled" }
  | { status: "failed"; error: string }

export type RunnerControlPlaneInspection = {
  summary: RunSummary
  findings: RunSummary["findings"]
  events: RunnerRunEvent[]
  artifacts: Awaited<ReturnType<RunnerAPI["listArtifacts"]>>
}

export type RunnerControlPlane = {
  configureTarget: (input: {
    command: string
    args?: string[]
    cwd: string
    output_root: string
    duration_ms: number
    mode?: RunnerConfig["mode"]
    cache_mode?: RunnerConfig["cache_mode"]
    cdp_endpoint?: string
    cdp_timeout_ms?: number
    electron_sidecar_commands?: string[]
  }) => RunnerConfig
  startRun: (config: RunnerConfig) => Promise<RunnerRunHandle>
  cancelRun: () => Promise<void>
  getStatus: () => RunnerControlPlaneState
  subscribe: (listener: (state: RunnerControlPlaneState) => void) => () => void
  subscribeRunEvents: (listener: (event: RunnerRunEvent) => void) => () => void
  inspectRun: (outputDir: string) => Promise<RunnerControlPlaneInspection>
  compareBaselines: (input: { baseline: RunSummary; current: RunSummary }) => BaselineComparison
  exportReport: (outputDir: string, format: "markdown" | "json") => Promise<RunnerReportExport>
}

export function createRunnerControlPlane(api: RunnerAPI): RunnerControlPlane {
  let state: RunnerControlPlaneState = { status: "idle" }
  let active: RunnerRunHandle | undefined
  let unsubscribeActiveEvents: (() => void) | undefined
  let generation = 0
  const listeners = new Set<(state: RunnerControlPlaneState) => void>()
  const runEventListeners = new Set<(event: RunnerRunEvent) => void>()
  const emit = (next: RunnerControlPlaneState) => {
    state = next
    for (const listener of listeners) listener(state)
  }
  const emitRunEvent = (event: RunnerRunEvent) => {
    for (const listener of runEventListeners) listener(event)
  }

  return {
    configureTarget: (input) =>
      createRunnerConfig({
        target: { kind: "desktop", command: input.command, args: input.args ?? [], cwd: input.cwd },
        workload: "electron-pressure",
        mode: input.mode ?? "combined",
        duration_ms: input.duration_ms,
        cache_mode: input.cache_mode ?? "off",
        output_root: input.output_root,
        ...(input.cdp_endpoint
          ? { cdp_metrics: true, cdp_endpoint: input.cdp_endpoint, cdp_timeout_ms: input.cdp_timeout_ms }
          : {}),
        ...(input.electron_sidecar_commands ? { electron_sidecar_commands: input.electron_sidecar_commands } : {}),
      }),
    startRun: async (config) => {
      const handle = await api.startRun(config)
      active = handle
      const runGeneration = ++generation
      unsubscribeActiveEvents?.()
      unsubscribeActiveEvents = handle.subscribeEvents(emitRunEvent)
      emit({ status: "running", active_run: { run_id: handle.run_id, output_dir: handle.output_dir } })
      handle.completed.then(
        (summary) => {
          if (generation !== runGeneration) return
          active = undefined
          unsubscribeActiveEvents?.()
          unsubscribeActiveEvents = undefined
          emit({ status: "completed", last_summary: summary })
        },
        (error) => {
          if (generation !== runGeneration) return
          active = undefined
          unsubscribeActiveEvents?.()
          unsubscribeActiveEvents = undefined
          emit({ status: "failed", error: String(error) })
        },
      )
      return handle
    },
    cancelRun: async () => {
      if (!active) return
      generation += 1
      const handle = active
      active = undefined
      await handle.cancel()
      unsubscribeActiveEvents?.()
      unsubscribeActiveEvents = undefined
      emit({ status: "cancelled" })
    },
    getStatus: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      listener(state)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeRunEvents: (listener) => {
      runEventListeners.add(listener)
      return () => {
        runEventListeners.delete(listener)
      }
    },
    inspectRun: async (outputDir) => {
      const [summary, artifacts, events] = await Promise.all([
        api.readRunSummary(outputDir),
        api.listArtifacts(outputDir),
        api.readRunEvents(outputDir),
      ])
      return { summary, findings: summary.findings, artifacts, events }
    },
    compareBaselines: (input) => api.compareBaselines(input),
    exportReport: (outputDir, format) => api.exportReport(outputDir, format),
  }
}
