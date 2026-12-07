import {
  type UiTraceControl,
  type UiTraceEventArtifact,
  type UiTraceRunArtifacts,
  type UiTraceScenarioArtifact,
  type UiTraceScenarioName,
  type UiTraceTargetArtifact,
} from "../Domain/ui-trace.ts"

export type UiTraceCdpTargetInfo = {
  id: string
  type: string
  title?: string
  url?: string
  webSocketDebuggerUrl?: string
}

export type UiTraceCdpCommand = {
  method: string
  params?: Record<string, unknown>
}

export type UiTraceCdpTransport = {
  listTargets: (endpoint: string, options?: { signal?: AbortSignal }) => Promise<UiTraceCdpTargetInfo[]>
  sendCommands: (
    webSocketUrl: string,
    commands: UiTraceCdpCommand[],
    options?: { signal?: AbortSignal; timeout_ms?: number },
  ) => Promise<Record<string, unknown>>
}

export function createCdpUiTraceController(input: {
  endpoint: string
  control?: UiTraceControl
  timeout_ms?: number
  transport?: UiTraceCdpTransport
}) {
  const timeoutMs = input.timeout_ms ?? 2_000
  const control = input.control ?? "electron-cdp"
  const transport = input.transport ?? createDefaultUiTraceCdpTransport({ timeout_ms: timeoutMs })
  return {
    trace: async (traceInput: {
      workload_name: string
      trace_levels: Array<"smoke" | "interaction" | "hot-path">
      scenarios: UiTraceScenarioName[]
      scenario_budget_ms: number
    }): Promise<UiTraceRunArtifacts> => {
      const startedAt = new Date().toISOString()
      const targets = await listTargetsUntilRenderer({
        endpoint: input.endpoint,
        transport,
        request_timeout_ms: timeoutMs,
        wait_timeout_ms: Math.max(timeoutMs, Math.min(10_000, traceInput.scenario_budget_ms)),
      })
      const renderers = targets.filter(isRendererTarget)
      const targetArtifacts = renderers.map(targetArtifact)
      const scenarios: UiTraceScenarioArtifact[] = []
      const events: UiTraceEventArtifact[] = targetArtifacts.map((target) => ({
        time: target.time,
        source: "cdp",
        name: "ui.target.discovered",
        target_id: target.target_id,
        data: {
          target_type: target.target_type,
          ...(target.title ? { title: target.title } : {}),
          ...(target.url ? { url: target.url } : {}),
        },
      }))
      if (renderers.length === 0) {
        const now = new Date().toISOString()
        events.push({
          time: now,
          source: "cdp",
          name: "ui.trace.no-renderer-targets",
          data: { target_count: targets.length },
        })
        return {
          plan: {
            schema_version: 1,
            workload: "ui-trace",
            status: "partial",
            control: { kind: control, endpoint: input.endpoint },
            trace_levels: traceInput.trace_levels,
            scenarios: traceInput.scenarios,
            started_at: startedAt,
            finished_at: now,
            skipped_reason: "no renderer targets discovered",
          },
          targets: targetArtifacts,
          scenarios,
          events,
        }
      }

      for (const target of renderers) {
        for (const scenario of traceInput.scenarios) {
          const result = await runScenario({
            target,
            scenario,
            timeout_ms: Math.max(1, traceInput.scenario_budget_ms),
            transport,
          })
          scenarios.push(result.scenario)
          events.push(...result.events)
        }
      }

      const failed = scenarios.some((scenario) => scenario.status === "failed")
      return {
        plan: {
          schema_version: 1,
          workload: "ui-trace",
          status: failed ? "partial" : "completed",
          control: { kind: control, endpoint: input.endpoint },
          trace_levels: traceInput.trace_levels,
          scenarios: traceInput.scenarios,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
        },
        targets: targetArtifacts,
        scenarios,
        events,
      }
    },
  }
}

async function listTargetsUntilRenderer(input: {
  endpoint: string
  transport: UiTraceCdpTransport
  request_timeout_ms: number
  wait_timeout_ms: number
}) {
  const deadline = Date.now() + Math.max(0, input.wait_timeout_ms)
  let targets: UiTraceCdpTargetInfo[] = []
  while (true) {
    targets = await withTimeout(
      (signal) => input.transport.listTargets(input.endpoint, { signal }),
      input.request_timeout_ms,
      `CDP target list timeout after ${input.request_timeout_ms}ms`,
    )
    if (targets.some(isRendererTarget) || Date.now() >= deadline) return targets
    await sleep(Math.min(250, Math.max(1, deadline - Date.now())))
  }
}

async function runScenario(input: {
  target: UiTraceCdpTargetInfo
  scenario: UiTraceScenarioName
  timeout_ms: number
  transport: UiTraceCdpTransport
}): Promise<{ scenario: UiTraceScenarioArtifact; events: UiTraceEventArtifact[] }> {
  const started = performance.now()
  const time = new Date().toISOString()
  const events: UiTraceEventArtifact[] = []
  const maxAttempts = 2
  try {
    let results: Record<string, unknown> | undefined
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        results = await sendScenarioCommands(input)
        break
      } catch (error) {
        if (attempt >= maxAttempts || !isTransientScenarioError(error)) throw error
        events.push({
          time: new Date().toISOString(),
          source: "cdp",
          name: "ui.scenario.retry",
          scenario_id: input.scenario,
          target_id: input.target.id,
          data: { attempt, error: String(error) },
        })
        await sleep(250)
      }
    }
    if (!results) throw new Error(`CDP scenario ${input.scenario} did not return results`)
    const durationMs = performance.now() - started
    const value = runtimeEvaluateValue(results["Runtime.evaluate"])
    return {
      scenario: {
        time,
        scenario_id: input.scenario,
        target_id: input.target.id,
        status: "passed",
        duration_ms: durationMs,
      },
      events: [
        ...events,
        {
          time,
          source: "cdp",
          name: "ui.scenario.result",
          scenario_id: input.scenario,
          target_id: input.target.id,
          data: isRecord(value) ? value : { value },
        },
        {
          time,
          source: "cdp",
          name: "ui.performance.metrics",
          scenario_id: input.scenario,
          target_id: input.target.id,
          data: performanceMetricMap(results["Performance.getMetrics"]),
        },
      ],
    }
  } catch (error) {
    return {
      scenario: {
        time,
        scenario_id: input.scenario,
        target_id: input.target.id,
        status: "failed",
        duration_ms: performance.now() - started,
        error: String(error),
      },
      events: [
        ...events,
        {
          time,
          source: "cdp",
          name: "ui.scenario.error",
          scenario_id: input.scenario,
          target_id: input.target.id,
          data: { error: String(error) },
        },
      ],
    }
  }
}

async function sendScenarioCommands(input: {
  target: UiTraceCdpTargetInfo
  scenario: UiTraceScenarioName
  timeout_ms: number
  transport: UiTraceCdpTransport
}) {
  const results = await withTimeout(
    (signal) =>
      input.transport.sendCommands(input.target.webSocketDebuggerUrl ?? "", scenarioCommands(input.scenario), {
        signal,
        timeout_ms: input.timeout_ms,
      }),
    input.timeout_ms,
    `CDP scenario ${input.scenario} timeout after ${input.timeout_ms}ms`,
  )
  const responseError = protocolResponseError(results)
  if (responseError) throw new Error(responseError)
  return results
}

function isTransientScenarioError(error: unknown) {
  const message = String(error).toLowerCase()
  return (
    message.includes("execution context was destroyed") ||
    message.includes("cannot find context") ||
    message.includes("cannot find default execution context") ||
    message.includes("target closed") ||
    message.includes("target detached")
  )
}

function scenarioCommands(scenario: UiTraceScenarioName): UiTraceCdpCommand[] {
  return [
    { method: "Performance.enable" },
    {
      method: "Runtime.evaluate",
      params: {
        expression: scenarioExpression(scenario),
        awaitPromise: true,
        returnByValue: true,
      },
    },
    { method: "Performance.getMetrics" },
  ]
}

function scenarioExpression(scenario: UiTraceScenarioName) {
  if (scenario === "click") return clickExpression
  if (scenario === "input") return inputExpression
  if (scenario === "scroll") return scrollExpression
  if (scenario === "idle") return idleExpression
  return discoverExpression
}

const discoverExpression = `(() => {
  const all = Array.from(document.querySelectorAll("*"))
  const scrollable = all.filter((element) => {
    const style = getComputedStyle(element)
    return /(auto|scroll)/.test(style.overflow + style.overflowY + style.overflowX) &&
      (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
  })
  return {
    url: location.href,
    title: document.title,
    viewport: { width: innerWidth, height: innerHeight },
    counts: {
      nodes: all.length,
      links: document.querySelectorAll("a[href]").length,
      buttons: document.querySelectorAll("button,[role=button]").length,
      inputs: document.querySelectorAll("input,textarea,select,[contenteditable=true]").length,
      scrollable_regions: scrollable.length
    }
  }
})()`

const idleExpression = `new Promise((resolve) => {
  const start = performance.now()
  requestAnimationFrame(() => requestAnimationFrame(() => {
    resolve({ duration_ms: performance.now() - start, visibility_state: document.visibilityState })
  }))
})`

const scrollExpression = `new Promise((resolve) => {
  const root = document.scrollingElement || document.documentElement || document.body
  if (!root) {
    resolve({ skipped: true, reason: "no-scrolling-root", url: location.href, title: document.title })
    return
  }
  const start = performance.now()
  const before = root.scrollTop
  root.scrollTop = Math.max(0, root.scrollHeight - root.clientHeight)
  requestAnimationFrame(() => requestAnimationFrame(() => {
    resolve({
      before_scroll_top: before,
      after_scroll_top: root.scrollTop,
      scroll_height: root.scrollHeight,
      client_height: root.clientHeight,
      duration_ms: performance.now() - start
    })
  }))
})`

const clickExpression = `new Promise((resolve) => {
  const selectors = [
    "[data-performance-lab-safe]",
    "[role=tab]",
    "[aria-expanded]",
    "details > summary",
    "a[href^='#']",
    "button[type='button']"
  ]
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
  }
  const candidates = selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))).filter(visible)
  const target = candidates[0]
  if (!target) {
    resolve({ skipped: true, reason: "no-safe-click-target", candidate_count: 0, url: location.href, title: document.title })
    return
  }
  const start = performance.now()
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }))
  target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }))
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
  requestAnimationFrame(() => requestAnimationFrame(() => {
    resolve({
      clicked: true,
      candidate_count: candidates.length,
      target: {
        tag: target.tagName,
        role: target.getAttribute("role") || undefined,
        aria_expanded: target.getAttribute("aria-expanded") || undefined,
        data_safe: target.hasAttribute("data-performance-lab-safe")
      },
      duration_ms: performance.now() - start
    })
  }))
})`

const inputExpression = `new Promise((resolve) => {
  const performanceLabInputProbe = "performance lab probe"
  const selectors = [
    "input[data-performance-lab-safe]",
    "textarea[data-performance-lab-safe]",
    "[contenteditable='true'][data-performance-lab-safe]",
    "input[type='search']",
    "[role='searchbox']"
  ]
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none"
  }
  const candidates = selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector))).filter(visible)
  const target = candidates[0]
  if (!target) {
    resolve({ skipped: true, reason: "no-safe-input-target", input_count: 0, url: location.href, title: document.title })
    return
  }
  const start = performance.now()
  const previous = target.isContentEditable ? target.textContent : target.value
  target.focus()
  if (target.isContentEditable) target.textContent = performanceLabInputProbe
  else target.value = performanceLabInputProbe
  target.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, data: performanceLabInputProbe }))
  requestAnimationFrame(() => {
    if (target.isContentEditable) target.textContent = previous
    else target.value = previous
    target.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, data: previous || "" }))
    requestAnimationFrame(() => {
      resolve({
        typed: true,
        restored: true,
        input_count: candidates.length,
        target: {
          tag: target.tagName,
          type: target.getAttribute("type") || undefined,
          role: target.getAttribute("role") || undefined,
          data_safe: target.hasAttribute("data-performance-lab-safe")
        },
        duration_ms: performance.now() - start
      })
    })
  })
})`

function targetArtifact(target: UiTraceCdpTargetInfo): UiTraceTargetArtifact {
  return {
    time: new Date().toISOString(),
    target_id: target.id,
    target_type: target.type,
    ...(target.title ? { title: target.title } : {}),
    ...(target.url ? { url: target.url } : {}),
  }
}

function isRendererTarget(target: UiTraceCdpTargetInfo) {
  return (
    (target.type === "page" || target.type === "webview") &&
    Boolean(target.webSocketDebuggerUrl) &&
    !isBrowserInternalTargetUrl(target.url)
  )
}

function isBrowserInternalTargetUrl(url: string | undefined) {
  if (!url) return false
  const normalized = url.trim().toLowerCase()
  return (
    normalized === "about:blank" ||
    normalized.startsWith("chrome://") ||
    normalized.startsWith("chrome-untrusted://") ||
    normalized.startsWith("devtools://") ||
    normalized.startsWith("edge://") ||
    normalized.startsWith("browser://")
  )
}

function runtimeEvaluateValue(value: unknown) {
  const result = objectValue(value).result
  return objectValue(result).value
}

function protocolResponseError(results: Record<string, unknown>) {
  for (const [method, value] of Object.entries(results)) {
    const payload = objectValue(value)
    if (payload.error !== undefined) return `${method} failed: ${JSON.stringify(payload.error)}`
    if (method === "Runtime.evaluate" && payload.exceptionDetails !== undefined) {
      return `${method} exception: ${JSON.stringify(payload.exceptionDetails)}`
    }
  }
  return undefined
}

function performanceMetricMap(value: unknown): Record<string, number> {
  const metrics = objectValue(value).metrics
  if (!Array.isArray(metrics)) return {}
  return Object.fromEntries(
    metrics
      .map((metric) => objectValue(metric))
      .filter((metric) => typeof metric.name === "string" && typeof metric.value === "number")
      .map((metric) => [`${metric.name as string}_ms`, (metric.value as number) * 1_000]),
  )
}

function objectValue(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function sleep(ms: number) {
  return Bun.sleep(Math.max(0, ms))
}

function withTimeout<A>(
  run: (signal: AbortSignal) => Promise<A>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<A> {
  const controller = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  return new Promise((resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort()
      reject(new Error(timeoutMessage))
    }, timeoutMs)
    run(controller.signal).then(resolve, reject)
  }).finally(() => {
    if (timeout) clearTimeout(timeout)
  }) as Promise<A>
}

function createDefaultUiTraceCdpTransport(input: { timeout_ms: number }): UiTraceCdpTransport {
  return {
    listTargets: async (endpoint, options) => {
      const response = await fetch(`${endpoint.replace(/\/+$/, "")}/json/list`, { signal: options?.signal })
      if (!response.ok) throw new Error(`CDP target list failed with HTTP ${response.status}`)
      return (await response.json()) as UiTraceCdpTargetInfo[]
    },
    sendCommands: (webSocketUrl, commands, options) =>
      sendWebSocketCommands(webSocketUrl, commands, options?.timeout_ms ?? input.timeout_ms, options),
  }
}

function sendWebSocketCommands(
  webSocketUrl: string,
  commands: UiTraceCdpCommand[],
  timeoutMs: number,
  options?: { signal?: AbortSignal },
): Promise<Record<string, unknown>> {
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
    const timeout = setTimeout(() => fail(new Error(`CDP command timeout after ${timeoutMs}ms`)), timeoutMs)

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
    socket.onerror = () => fail(new Error(`CDP websocket failed: ${webSocketUrl}`))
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
