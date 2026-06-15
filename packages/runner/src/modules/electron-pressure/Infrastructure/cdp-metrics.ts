import { Cause, Effect } from "effect"
import { type CdpMetricSample } from "../../../core/run.ts"

export type CdpTargetInfo = {
  id: string
  type: string
  title?: string
  url?: string
  webSocketDebuggerUrl?: string
}

type RendererCdpMethod = "Runtime.getHeapUsage" | "Memory.getDOMCounters" | "Performance.enable" | "Performance.getMetrics"

type CdpCommandResults = Partial<Record<RendererCdpMethod, unknown>> & Record<string, unknown>

export type CdpCommand = {
  method: RendererCdpMethod
  params?: Record<string, unknown>
}

export type CdpTransport = {
  listTargets: (endpoint: string, options?: { signal?: AbortSignal }) => Promise<CdpTargetInfo[]>
  sendCommands: (
    webSocketUrl: string,
    commands: CdpCommand[],
    options?: { signal?: AbortSignal },
  ) => Promise<CdpCommandResults>
}

export const rendererCdpCommandMethods = [
  "Runtime.getHeapUsage",
  "Memory.getDOMCounters",
  "Performance.enable",
  "Performance.getMetrics",
] as const satisfies readonly RendererCdpMethod[]

const rendererCommands: CdpCommand[] = rendererCdpCommandMethods.map((method) => ({ method }))

export function createCdpMetricsCollector(input: {
  endpoint: string
  timeout_ms?: number
  transport?: CdpTransport
}) {
  const timeoutMs = input.timeout_ms ?? 2_000
  const transport = input.transport ?? createDefaultCdpTransport({ timeout_ms: timeoutMs })
  return {
    collect: (options: { phase?: string } = {}): Promise<CdpMetricSample[]> =>
      Effect.runPromise(
        collectCdpMetrics({
          endpoint: input.endpoint,
          phase: options.phase,
          timeout_ms: timeoutMs,
          transport,
        }),
      ),
  }
}

function collectCdpMetrics(input: {
  endpoint: string
  phase?: string
  timeout_ms: number
  transport: CdpTransport
}): Effect.Effect<CdpMetricSample[]> {
  return listRendererTargets(input)
    .pipe(
      Effect.flatMap((targets) =>
        Effect.all(
          targets.map((target) =>
            collectRendererMetrics({
              target,
              phase: input.phase,
              timeout_ms: input.timeout_ms,
              transport: input.transport,
            }),
          ),
          { concurrency: "unbounded" },
        ),
      ),
    ).pipe(
      Effect.matchCause({
        onFailure: (cause) => [errorSample({ phase: input.phase, error: Cause.squash(cause) })],
        onSuccess: (samples) => samples,
      }),
    )
}

function listRendererTargets(input: {
  endpoint: string
  timeout_ms: number
  transport: CdpTransport
}): Effect.Effect<CdpTargetInfo[], unknown> {
  return Effect.tryPromise({
    try: (signal) => input.transport.listTargets(input.endpoint, { signal }),
    catch: (error) => error,
  }).pipe(
    Effect.timeoutOrElse({
      duration: input.timeout_ms,
      orElse: () => Effect.fail(new Error(`CDP target list timeout after ${input.timeout_ms}ms`)),
    }),
    Effect.map((targets) => targets.filter(isRendererTarget)),
  )
}

function collectRendererMetrics(input: {
  target: CdpTargetInfo
  phase?: string
  timeout_ms: number
  transport: CdpTransport
}): Effect.Effect<CdpMetricSample> {
  return Effect.tryPromise({
    try: (signal) => input.transport.sendCommands(input.target.webSocketDebuggerUrl ?? "", rendererCommands, { signal }),
    catch: (error) => error,
  }).pipe(
    Effect.timeoutOrElse({
      duration: input.timeout_ms,
      orElse: () => Effect.fail(new Error(`CDP command timeout after ${input.timeout_ms}ms`)),
    }),
    Effect.matchCause({
      onFailure: (cause) =>
        errorSample({ target: input.target, phase: input.phase, error: Cause.squash(cause) }),
      onSuccess: (results) => metricSample({ target: input.target, phase: input.phase, results }),
    }),
  )
}

function metricSample(input: {
  target: CdpTargetInfo
  phase?: string
  results: CdpCommandResults
}): CdpMetricSample {
  const heap = objectResult(input.results["Runtime.getHeapUsage"])
  const dom = objectResult(input.results["Memory.getDOMCounters"])
  const performanceMetrics = performanceMetricMap(input.results["Performance.getMetrics"])
  return {
    time: new Date().toISOString(),
    source: "cdp",
    ...(input.phase ? { phase: input.phase } : {}),
    target_id: input.target.id,
    target_type: input.target.type,
    ...(input.target.title ? { title: input.target.title } : {}),
    ...(input.target.url ? { url: input.target.url } : {}),
    ...numberField("renderer_heap_used_bytes", heap.usedSize),
    ...numberField("renderer_heap_total_bytes", heap.totalSize),
    ...numberField("dom_documents", dom.documents),
    ...numberField("dom_nodes", dom.nodes),
    ...numberField("dom_js_event_listeners", dom.jsEventListeners),
    ...secondsField("timestamp_ms", performanceMetrics.Timestamp),
    ...secondsField("dom_content_loaded_ms", performanceMetrics.DomContentLoaded),
    ...secondsField("load_event_ms", performanceMetrics.LoadEvent),
  }
}

function errorSample(input: { target?: CdpTargetInfo; phase?: string; error: unknown }): CdpMetricSample {
  return {
    time: new Date().toISOString(),
    source: "cdp",
    ...(input.phase ? { phase: input.phase } : {}),
    ...(input.target?.id ? { target_id: input.target.id } : {}),
    ...(input.target?.type ? { target_type: input.target.type } : {}),
    ...(input.target?.title ? { title: input.target.title } : {}),
    ...(input.target?.url ? { url: input.target.url } : {}),
    error: String(input.error),
  }
}

function isRendererTarget(target: CdpTargetInfo) {
  return (target.type === "page" || target.type === "webview") && Boolean(target.webSocketDebuggerUrl)
}

function objectResult(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
}

function performanceMetricMap(value: unknown): Record<string, number> {
  const metrics = objectResult(value).metrics
  if (!Array.isArray(metrics)) return {}
  return Object.fromEntries(
    metrics
      .map((metric) => objectResult(metric))
      .filter((metric) => typeof metric.name === "string" && typeof metric.value === "number")
      .map((metric) => [metric.name as string, metric.value as number]),
  )
}

function numberField<Name extends keyof CdpMetricSample>(name: Name, value: unknown): Partial<CdpMetricSample> {
  return typeof value === "number" && Number.isFinite(value) ? { [name]: value } : {}
}

function secondsField<Name extends keyof CdpMetricSample>(name: Name, value: unknown): Partial<CdpMetricSample> {
  return typeof value === "number" && Number.isFinite(value) ? { [name]: value * 1_000 } : {}
}

function createDefaultCdpTransport(input: { timeout_ms: number }): CdpTransport {
  return {
    listTargets: async (endpoint, options) => {
      const response = await fetch(`${endpoint.replace(/\/+$/, "")}/json/list`, { signal: options?.signal })
      if (!response.ok) throw new Error(`CDP target list failed with HTTP ${response.status}`)
      return (await response.json()) as CdpTargetInfo[]
    },
    sendCommands: (webSocketUrl, commands, options) =>
      sendWebSocketCommands(webSocketUrl, commands, input.timeout_ms, options),
  }
}

function sendWebSocketCommands(
  webSocketUrl: string,
  commands: CdpCommand[],
  timeoutMs: number,
  options?: { signal?: AbortSignal },
): Promise<CdpCommandResults> {
  return new Promise((resolve, reject) => {
    if (options?.signal?.aborted) {
      reject(new Error(`CDP command aborted: ${webSocketUrl}`))
      return
    }
    const socket = new WebSocket(webSocketUrl)
    const methodById = new Map<number, string>()
    const results: Record<string, unknown> = {}
    let nextId = 1
    let settled = false
    const timeout = setTimeout(() => {
      fail(new Error(`CDP command timeout after ${timeoutMs}ms`))
    }, timeoutMs)

    const cleanup = () => {
      clearTimeout(timeout)
      options?.signal?.removeEventListener("abort", abort)
      socket.close()
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(results)
    }
    const abort = () => fail(new Error(`CDP command aborted: ${webSocketUrl}`))
    options?.signal?.addEventListener("abort", abort, { once: true })

    socket.onopen = () => {
      for (const command of commands) {
        const id = nextId++
        methodById.set(id, command.method)
        socket.send(JSON.stringify({ id, method: command.method, params: command.params }))
      }
    }
    socket.onerror = () => {
      fail(new Error(`CDP websocket failed: ${webSocketUrl}`))
    }
    socket.onmessage = (event) => {
      const payload = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: unknown }
      if (typeof payload.id !== "number") return
      const method = methodById.get(payload.id)
      if (!method) return
      results[method] = payload.error ? { error: payload.error } : payload.result ?? {}
      if (Object.keys(results).length === commands.length) finish()
    }
  })
}
