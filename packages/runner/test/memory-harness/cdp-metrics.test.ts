import { describe, expect, test } from "bun:test"
import {
  createCdpMetricsCollector,
  rendererCdpCommandMethods,
} from "../../src/modules/electron-pressure/Infrastructure/cdp-metrics.ts"

type ProtocolJson = {
  domains: Array<{
    domain: string
    commands?: Array<{ name: string }>
  }>
}

describe("electron CDP metrics", () => {
  test("keeps renderer command names aligned with the bundled CDP protocol definitions", async () => {
    const [browserProtocol, jsProtocol] = await Promise.all([
      readProtocolJson("browser_protocol.json"),
      readProtocolJson("js_protocol.json"),
    ])
    const protocolCommands = new Set([
      ...protocolMethods(browserProtocol),
      ...protocolMethods(jsProtocol),
    ])

    expect(rendererCdpCommandMethods.every((method) => protocolCommands.has(method))).toBe(true)
  })

  test("collects renderer heap, DOM, and timing metrics through an injected CDP transport", async () => {
    const sent: Array<{ webSocketUrl: string; methods: string[] }> = []
    const collector = createCdpMetricsCollector({
      endpoint: "http://127.0.0.1:9222",
      transport: {
        listTargets: async (endpoint) => {
          expect(endpoint).toBe("http://127.0.0.1:9222")
          return [
            { id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" },
            { id: "browser", type: "browser", title: "Browser", webSocketDebuggerUrl: "ws://cdp/browser" },
            { id: "page-2", type: "page", title: "No socket", url: "app://missing" },
          ]
        },
        sendCommands: async (webSocketUrl, commands) => {
          sent.push({ webSocketUrl, methods: commands.map((command) => command.method) })
          return {
            "Runtime.getHeapUsage": { usedSize: 2048, totalSize: 8192 },
            "Memory.getDOMCounters": { documents: 2, nodes: 77, jsEventListeners: 9 },
            "Performance.getMetrics": {
              metrics: [
                { name: "Timestamp", value: 10 },
                { name: "DomContentLoaded", value: 12.5 },
                { name: "LoadEvent", value: 15 },
              ],
            },
          }
        },
      },
    })

    await expect(collector.collect({ phase: "electron-pressure.warmup.complete" })).resolves.toEqual([
      {
        time: expect.any(String),
        source: "cdp",
        phase: "electron-pressure.warmup.complete",
        target_id: "page-1",
        target_type: "page",
        title: "App",
        url: "app://index",
        renderer_heap_used_bytes: 2048,
        renderer_heap_total_bytes: 8192,
        dom_documents: 2,
        dom_nodes: 77,
        dom_js_event_listeners: 9,
        timestamp_ms: 10_000,
        dom_content_loaded_ms: 12_500,
        load_event_ms: 15_000,
      },
    ])
    expect(sent).toEqual([
      {
        webSocketUrl: "ws://cdp/page-1",
        methods: ["Runtime.getHeapUsage", "Memory.getDOMCounters", "Performance.enable", "Performance.getMetrics"],
      },
    ])
  })

  test("records bounded CDP errors instead of making generic runs depend on CDP", async () => {
    const collector = createCdpMetricsCollector({
      endpoint: "http://127.0.0.1:9222",
      transport: {
        listTargets: async () => {
          throw new Error("CDP unavailable")
        },
        sendCommands: async () => ({}),
      },
    })

    await expect(collector.collect({ phase: "run.final" })).resolves.toEqual([
      {
        time: expect.any(String),
        source: "cdp",
        phase: "run.final",
        error: "Error: CDP unavailable",
      },
    ])
  })

  test("bounds each renderer command collection and interrupts stalled transports", async () => {
    let stalledTransportAborted = false
    const collector = createCdpMetricsCollector({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 5,
      transport: {
        listTargets: async () => [
          { id: "fast", type: "page", title: "Fast", webSocketDebuggerUrl: "ws://cdp/fast" },
          { id: "stalled", type: "page", title: "Stalled", webSocketDebuggerUrl: "ws://cdp/stalled" },
        ],
        sendCommands: async (webSocketUrl, _commands, options) => {
          if (webSocketUrl === "ws://cdp/fast") {
            return { "Runtime.getHeapUsage": { usedSize: 1, totalSize: 2 } }
          }
          return new Promise<Record<string, unknown>>((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              stalledTransportAborted = true
              reject(new Error("transport aborted"))
            })
          })
        },
      },
    })

    const samples = await collector.collect({ phase: "run.final" })

    expect(samples).toHaveLength(2)
    expect(samples.find((sample) => sample.target_id === "fast")).toMatchObject({
      source: "cdp",
      phase: "run.final",
      target_id: "fast",
      renderer_heap_used_bytes: 1,
      renderer_heap_total_bytes: 2,
    })
    expect(samples.find((sample) => sample.target_id === "stalled")).toMatchObject({
      source: "cdp",
      phase: "run.final",
      target_id: "stalled",
      error: expect.stringContaining("CDP command timeout after 5ms"),
    })
    expect(stalledTransportAborted).toBe(true)
  })
})

async function readProtocolJson(name: "browser_protocol.json" | "js_protocol.json"): Promise<ProtocolJson> {
  return Bun.file(new URL(`../../node_modules/devtools-protocol/json/${name}`, import.meta.url)).json()
}

function protocolMethods(protocol: ProtocolJson) {
  return protocol.domains.flatMap((domain) => (domain.commands ?? []).map((command) => `${domain.domain}.${command.name}`))
}
