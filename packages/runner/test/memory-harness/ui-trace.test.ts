import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config.ts"
import { type CdpMetricsCollector, type MemorySampler, type ProcessRunner, type RunningProcess } from "../../src/core/ports.ts"
import { createJsonlArtifactStore } from "../../src/infrastructure/jsonl-artifact-store.ts"
import { createCdpUiTraceController } from "../../src/modules/ui-trace/Infrastructure/cdp-ui-trace.ts"
import { createUiTraceWorkload } from "../../src/modules/ui-trace/PublicAPI/index.ts"
import { runExperiment } from "../../src/use-cases/run-experiment.ts"

describe("UI trace workload", () => {
  test("drives safe CDP renderer scenarios and records trace artifacts", async () => {
    const calls: Array<{ webSocketUrl: string; methods: string[] }> = []
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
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
          calls.push({ webSocketUrl, methods: commands.map((command) => command.method) })
          const evaluate = commands.find((command) => command.method === "Runtime.evaluate")
          const expression = String(evaluate?.params?.expression ?? "")
          return {
            "Runtime.evaluate": {
              result: {
                value: expression.includes("scrollingElement")
                  ? { before_scroll_top: 0, after_scroll_top: 900, scroll_height: 1800, client_height: 600 }
                  : {
                      url: "app://index",
                      title: "App",
                      viewport: { width: 1024, height: 768 },
                      counts: { nodes: 3000, links: 4, buttons: 3, inputs: 1, scrollable_regions: 2 },
                    },
              },
            },
            "Performance.getMetrics": {
              metrics: [
                { name: "TaskDuration", value: 0.25 },
                { name: "LayoutDuration", value: 0.05 },
                { name: "RecalcStyleDuration", value: 0.025 },
              ],
            },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke", "interaction"],
      scenarios: ["discover", "idle", "scroll"],
      scenario_budget_ms: 1_000,
    })

    expect(artifacts.plan).toMatchObject({
      schema_version: 1,
      workload: "ui-trace",
      status: "completed",
      control: { kind: "electron-cdp", endpoint: "http://127.0.0.1:9222" },
      trace_levels: ["smoke", "interaction"],
      scenarios: ["discover", "idle", "scroll"],
    })
    expect(artifacts.targets).toEqual([
      expect.objectContaining({ target_id: "page-1", target_type: "page", title: "App" }),
    ])
    expect(artifacts.scenarios.map((scenario) => scenario.scenario_id)).toEqual(["discover", "idle", "scroll"])
    expect(artifacts.scenarios.every((scenario) => scenario.status === "passed")).toBe(true)
    expect(artifacts.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "ui.target.discovered", target_id: "page-1" }),
        expect.objectContaining({ name: "ui.scenario.result", scenario_id: "scroll", target_id: "page-1" }),
        expect.objectContaining({ name: "ui.performance.metrics", scenario_id: "scroll", target_id: "page-1" }),
      ]),
    )
    expect(calls).toEqual([
      expect.objectContaining({ webSocketUrl: "ws://cdp/page-1", methods: expect.arrayContaining(["Runtime.evaluate"]) }),
      expect.objectContaining({ webSocketUrl: "ws://cdp/page-1", methods: expect.arrayContaining(["Runtime.evaluate"]) }),
      expect.objectContaining({ webSocketUrl: "ws://cdp/page-1", methods: expect.arrayContaining(["Runtime.evaluate"]) }),
    ])
  })

  test("drives bounded click and input scenarios when explicitly requested", async () => {
    const expressions: string[] = []
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      transport: {
        listTargets: async () => [
          { id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" },
        ],
        sendCommands: async (_webSocketUrl, commands) => {
          const evaluate = commands.find((command) => command.method === "Runtime.evaluate")
          const expression = String(evaluate?.params?.expression ?? "")
          expressions.push(expression)
          return {
            "Runtime.evaluate": {
              result: {
                value: expression.includes("performanceLabInputProbe")
                  ? { typed: true, restored: true, input_count: 2 }
                  : { clicked: true, candidate_count: 3, target: { tag: "BUTTON", role: "tab" } },
              },
            },
            "Performance.getMetrics": { metrics: [] },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["interaction", "hot-path"],
      scenarios: ["click", "input"],
      scenario_budget_ms: 1_000,
    })

    expect(artifacts.plan).toMatchObject({
      status: "completed",
      scenarios: ["click", "input"],
    })
    expect(artifacts.scenarios.map((scenario) => `${scenario.scenario_id}:${scenario.status}`)).toEqual([
      "click:passed",
      "input:passed",
    ])
    expect(artifacts.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "ui.scenario.result", scenario_id: "click" }),
        expect.objectContaining({ name: "ui.scenario.result", scenario_id: "input" }),
      ]),
    )
    expect(expressions[0]).toContain("data-performance-lab-safe")
    expect(expressions[1]).toContain("performanceLabInputProbe")
  })

  test("ignores browser-internal and blank CDP page targets", async () => {
    const calls: string[] = []
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      control: "browser-cdp",
      transport: {
        listTargets: async () => [
          {
            id: "edge-sync",
            type: "page",
            title: "Sync",
            url: "edge://sync-confirmation-dialog/",
            webSocketDebuggerUrl: "ws://cdp/edge-sync",
          },
          { id: "blank", type: "page", url: "about:blank", webSocketDebuggerUrl: "ws://cdp/blank" },
          { id: "app", type: "page", title: "App", url: "http://127.0.0.1:5173/", webSocketDebuggerUrl: "ws://cdp/app" },
        ],
        sendCommands: async (webSocketUrl) => {
          calls.push(webSocketUrl)
          return {
            "Runtime.evaluate": {
              result: {
                value: {
                  url: "http://127.0.0.1:5173/",
                  title: "App",
                  viewport: { width: 1024, height: 768 },
                  counts: { nodes: 1, links: 0, buttons: 0, inputs: 0, scrollable_regions: 0 },
                },
              },
            },
            "Performance.getMetrics": { metrics: [] },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover", "idle"],
      scenario_budget_ms: 1_000,
    })

    expect(artifacts.plan.status).toBe("completed")
    expect(artifacts.targets.map((target) => target.target_id)).toEqual(["app"])
    expect(calls).toEqual(["ws://cdp/app", "ws://cdp/app"])
  })

  test("marks CDP traces without renderer targets as partial instead of successful", async () => {
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      transport: {
        listTargets: async () => [{ id: "browser", type: "browser", title: "Browser", webSocketDebuggerUrl: "ws://cdp/browser" }],
        sendCommands: async () => {
          throw new Error("should not send renderer commands")
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover"],
      scenario_budget_ms: 250,
    })

    expect(artifacts.plan).toMatchObject({
      status: "partial",
      skipped_reason: "no renderer targets discovered",
    })
    expect(artifacts.scenarios).toEqual([])
    expect(artifacts.events).toContainEqual(
      expect.objectContaining({ name: "ui.trace.no-renderer-targets", source: "cdp" }),
    )
  })

  test("waits for renderer targets before marking a CDP trace partial", async () => {
    let targetLists = 0
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 50,
      transport: {
        listTargets: async () => {
          targetLists++
          return targetLists < 3
            ? [{ id: "browser", type: "browser", title: "Browser", webSocketDebuggerUrl: "ws://cdp/browser" }]
            : [{ id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" }]
        },
        sendCommands: async () => ({
          "Runtime.evaluate": {
            result: {
              value: {
                url: "app://index",
                title: "App",
                viewport: { width: 1024, height: 768 },
                counts: { nodes: 1, links: 0, buttons: 0, inputs: 0, scrollable_regions: 0 },
              },
            },
          },
          "Performance.getMetrics": { metrics: [] },
        }),
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover"],
      scenario_budget_ms: 1_000,
    })

    expect(targetLists).toBeGreaterThan(1)
    expect(artifacts.plan.status).toBe("completed")
    expect(artifacts.targets.map((target) => target.target_id)).toEqual(["page-1"])
    expect(artifacts.scenarios.map((scenario) => `${scenario.scenario_id}:${scenario.status}`)).toEqual(["discover:passed"])
  })

  test("uses the scenario budget instead of the CDP request timeout for scenario execution", async () => {
    let observedCommandTimeoutMs: number | undefined
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 5,
      transport: {
        listTargets: async () => [
          { id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" },
        ],
        sendCommands: async (_webSocketUrl, _commands, options) => {
          observedCommandTimeoutMs = (options as { timeout_ms?: number } | undefined)?.timeout_ms
          await delay(25, options?.signal)
          return {
            "Runtime.evaluate": {
              result: {
                value: {
                  url: "app://index",
                  title: "App",
                  viewport: { width: 1024, height: 768 },
                  counts: { nodes: 1, links: 0, buttons: 0, inputs: 0, scrollable_regions: 0 },
                },
              },
            },
            "Performance.getMetrics": { metrics: [] },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover"],
      scenario_budget_ms: 100,
    })

    expect(artifacts.plan.status).toBe("completed")
    expect(observedCommandTimeoutMs).toBe(100)
    expect(artifacts.scenarios).toEqual([
      expect.objectContaining({ scenario_id: "discover", status: "passed" }),
    ])
  })

  test("fails scenarios when CDP command responses contain protocol errors", async () => {
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      transport: {
        listTargets: async () => [
          { id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" },
        ],
        sendCommands: async () => ({
          "Runtime.evaluate": { error: { message: "execution context destroyed" } },
          "Performance.getMetrics": { metrics: [] },
        }),
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover"],
      scenario_budget_ms: 250,
    })

    expect(artifacts.plan.status).toBe("partial")
    expect(artifacts.scenarios).toEqual([
      expect.objectContaining({ scenario_id: "discover", status: "failed", error: expect.stringContaining("Runtime.evaluate") }),
    ])
    expect(artifacts.events).toContainEqual(
      expect.objectContaining({ name: "ui.scenario.error", scenario_id: "discover", target_id: "page-1" }),
    )
  })

  test("retries transient CDP execution-context loss during a scenario", async () => {
    let attempts = 0
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      transport: {
        listTargets: async () => [
          { id: "page-1", type: "page", title: "App", url: "app://index", webSocketDebuggerUrl: "ws://cdp/page-1" },
        ],
        sendCommands: async () => {
          attempts++
          if (attempts === 1) {
            return {
              "Runtime.evaluate": { error: { code: -32000, message: "Execution context was destroyed." } },
              "Performance.getMetrics": { metrics: [] },
            }
          }
          return {
            "Runtime.evaluate": {
              result: {
                value: {
                  url: "app://index",
                  title: "App",
                  viewport: { width: 1024, height: 768 },
                  counts: { nodes: 1, links: 0, buttons: 0, inputs: 0, scrollable_regions: 0 },
                },
              },
            },
            "Performance.getMetrics": { metrics: [] },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["discover"],
      scenario_budget_ms: 1_000,
    })

    expect(attempts).toBe(2)
    expect(artifacts.plan.status).toBe("completed")
    expect(artifacts.scenarios).toEqual([
      expect.objectContaining({ scenario_id: "discover", status: "passed" }),
    ])
    expect(artifacts.events).toContainEqual(
      expect.objectContaining({ name: "ui.scenario.retry", scenario_id: "discover", target_id: "page-1" }),
    )
  })

  test("retries missing default execution context during a scenario", async () => {
    let attempts = 0
    const controller = createCdpUiTraceController({
      endpoint: "http://127.0.0.1:9222",
      timeout_ms: 250,
      transport: {
        listTargets: async () => [
          { id: "page-1", type: "page", title: "App", url: "http://127.0.0.1:5173/", webSocketDebuggerUrl: "ws://cdp/page-1" },
        ],
        sendCommands: async () => {
          attempts++
          if (attempts === 1) {
            return {
              "Runtime.evaluate": { error: { code: -32000, message: "Cannot find default execution context" } },
              "Performance.getMetrics": { metrics: [] },
            }
          }
          return {
            "Runtime.evaluate": {
              result: {
                value: {
                  url: "http://127.0.0.1:5173/",
                  title: "App",
                  viewport: { width: 1024, height: 768 },
                  counts: { nodes: 1, links: 0, buttons: 0, inputs: 0, scrollable_regions: 0 },
                },
              },
            },
            "Performance.getMetrics": { metrics: [] },
          }
        },
      },
    })

    const artifacts = await controller.trace({
      workload_name: "ui-trace",
      trace_levels: ["smoke"],
      scenarios: ["idle"],
      scenario_budget_ms: 1_000,
    })

    expect(attempts).toBe(2)
    expect(artifacts.plan.status).toBe("completed")
    expect(artifacts.scenarios).toEqual([expect.objectContaining({ scenario_id: "idle", status: "passed" })])
  })

  test("dry-run writes skipped artifacts without resolving or starting a target", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ui-trace-dry-run-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "ui trace")
    let resolved = false

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "ui-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: join(root, "runs"),
          dry_run: true,
          desktop_command: "fake-electron",
          cdp_endpoint: "http://127.0.0.1:9222",
        },
        workload: createUiTraceWorkload({
          name: "ui-trace",
          label: "ui-trace",
          createDriver: () => ({
            resolve: async () => {
              resolved = true
              return undefined
            },
            start: () => runningProcess("fake-electron", []),
          }),
          harnessEnv: () => ({}),
          warmupMs: () => 0,
          createTraceController: () => ({
            trace: async () => {
              throw new Error("should not trace during dry-run")
            },
          }),
        }),
        process_runner: noopProcessRunner(),
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(resolved).toBe(false)
      expect(JSON.parse(await readFile(join(summary.output_dir, "ui-trace-plan.json"), "utf8"))).toMatchObject({
        status: "skipped",
        skipped_reason: "dry-run",
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("starts a local browser CDP sidecar for browser traces without a configured endpoint", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ui-trace-browser-"))
    const repo = join(root, "repo")
    const outputRoot = join(root, "runs")
    const targetStdout = join(root, "vite.stdout.log")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "ui trace")
    await writeFile(targetStdout, "  VITE v7.0.0 ready\n  Local:   http://127.0.0.1:5173/\n")
    const previousBrowserCommand = Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND
    const starts: Array<{ command: string; args: string[] }> = []
    const stopped: string[] = []
    let tracedEndpoint = ""

    try {
      Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND = "fake-browser"
      const processRunner = {
        run: async (command: string, args: string[]) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
        start: (command: string, args: string[]) => {
          starts.push({ command, args })
          if (command === "fake-browser") return runningProcess(command, args, () => stopped.push("browser"), { pid: 43 })
          return runningProcess(command, args, () => stopped.push("target"), { stdout_log_path: targetStdout })
        },
      } as any

      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "ui-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: outputRoot,
          duration_ms: 0,
          sample_ms: 10_000,
          desktop_command: "bun",
          desktop_args: ["run", "dev"],
          ui_trace_control: "browser-cdp",
          ui_trace_levels: ["smoke"],
          ui_trace_scenarios: ["discover"],
        },
        workload: createUiTraceWorkload({
          name: "ui-trace",
          label: "ui-trace",
          createDriver: () => ({
            resolve: async ({ cwd, config }) => ({
              command: config.desktop_command ?? "bun",
              args: config.desktop_args,
              cwd,
              source: "explicit",
              prestart: [],
            }),
            start: (input) => processRunner.start(input.target.command, input.target.args),
          }),
          harnessEnv: () => ({}),
          warmupMs: () => 0,
          probeCdpEndpoint: async (endpoint) => {
            expect(endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
            return true
          },
          createTraceController: ({ endpoint, control }) => {
            tracedEndpoint = endpoint
            expect(control).toBe("browser-cdp")
            return {
              trace: async () => ({
                plan: {
                  schema_version: 1,
                  workload: "ui-trace",
                  status: "completed",
                  control: { kind: "browser-cdp", endpoint },
                  trace_levels: ["smoke"],
                  scenarios: ["discover"],
                  started_at: "2026-06-15T00:00:00.000Z",
                  finished_at: "2026-06-15T00:00:01.000Z",
                },
                targets: [{ time: "2026-06-15T00:00:00.000Z", target_id: "page-1", target_type: "page" }],
                scenarios: [
                  {
                    time: "2026-06-15T00:00:00.000Z",
                    scenario_id: "discover",
                    target_id: "page-1",
                    status: "passed",
                    duration_ms: 12,
                  },
                ],
                events: [{ time: "2026-06-15T00:00:00.000Z", source: "cdp", name: "ui.target.discovered" }],
              }),
            }
          },
        }),
        process_runner: processRunner,
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(starts[0]).toEqual({ command: "bun", args: ["run", "dev"] })
      expect(starts[1]?.command).toBe("fake-browser")
      expect((starts[1]?.args ?? []).some((arg) => /^--remote-debugging-port=\d+$/.test(arg))).toBe(true)
      expect(starts[1]?.args).toContain("http://127.0.0.1:5173/")
      expect(stopped).toEqual(["browser", "target"])
      expect(JSON.parse(await readFile(join(summary.output_dir, "ui-trace-plan.json"), "utf8"))).toMatchObject({
        status: "completed",
        control: { kind: "browser-cdp", endpoint: tracedEndpoint },
      })
    } finally {
      if (previousBrowserCommand === undefined) delete Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND
      else Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND = previousBrowserCommand
      await rm(root, { recursive: true, force: true })
    }
  })

  test("falls back to IPv6 loopback when a browser CDP sidecar listens on ::1", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ui-trace-browser-ipv6-"))
    const repo = join(root, "repo")
    const outputRoot = join(root, "runs")
    const targetStdout = join(root, "vite.stdout.log")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "ui trace")
    await writeFile(targetStdout, "  Local:   http://127.0.0.1:6006/\n")
    const previousBrowserCommand = Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND
    const starts: Array<{ command: string; args: string[] }> = []
    let tracedEndpoint = ""

    try {
      Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND = "fake-browser"
      const processRunner = {
        run: async (command: string, args: string[]) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
        start: (command: string, args: string[]) => {
          starts.push({ command, args })
          if (command === "fake-browser") return runningProcess(command, args, undefined, { pid: 44 })
          return runningProcess(command, args, undefined, { stdout_log_path: targetStdout })
        },
      } as any

      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "ui-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: outputRoot,
          duration_ms: 0,
          sample_ms: 10_000,
          desktop_command: "bun",
          desktop_args: ["run", "storybook"],
          ui_trace_control: "browser-cdp",
          ui_trace_levels: ["smoke"],
          ui_trace_scenarios: ["discover"],
        },
        workload: createUiTraceWorkload({
          name: "ui-trace",
          label: "ui-trace",
          createDriver: () => ({
            resolve: async ({ cwd, config }) => ({
              command: config.desktop_command ?? "bun",
              args: config.desktop_args,
              cwd,
              source: "explicit",
              prestart: [],
            }),
            start: (input) => processRunner.start(input.target.command, input.target.args),
          }),
          harnessEnv: () => ({}),
          warmupMs: () => 0,
          allocateBrowserCdpPort: async () => 57719,
          probeCdpEndpoint: async (endpoint) => endpoint === "http://[::1]:57719",
          createTraceController: ({ endpoint }) => {
            tracedEndpoint = endpoint
            return {
              trace: async () => ({
                plan: {
                  schema_version: 1,
                  workload: "ui-trace",
                  status: "completed",
                  control: { kind: "browser-cdp", endpoint },
                  trace_levels: ["smoke"],
                  scenarios: ["discover"],
                  started_at: "2026-06-15T00:00:00.000Z",
                  finished_at: "2026-06-15T00:00:01.000Z",
                },
                targets: [{ time: "2026-06-15T00:00:00.000Z", target_id: "page-1", target_type: "page" }],
                scenarios: [],
                events: [],
              }),
            }
          },
        }),
        process_runner: processRunner,
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(starts[1]?.command).toBe("fake-browser")
      expect(tracedEndpoint).toBe("http://[::1]:57719")
      expect(JSON.parse(await readFile(join(summary.output_dir, "ui-trace-plan.json"), "utf8"))).toMatchObject({
        status: "completed",
        control: { endpoint: "http://[::1]:57719" },
      })
    } finally {
      if (previousBrowserCommand === undefined) delete Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND
      else Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND = previousBrowserCommand
      await rm(root, { recursive: true, force: true })
    }
  })

  test("launches a target, samples UI phases, and writes UI trace artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ui-trace-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "ui trace")
    const stopped: string[] = []
    const cdpPhases: string[] = []
    const outputRoot = join(root, "runs")

    try {
      const workload = createUiTraceWorkload({
        name: "ui-trace",
        label: "ui-trace",
        createDriver: () => ({
          resolve: async ({ cwd, config }) => ({
            command: config.desktop_command ?? "fake-electron",
            args: config.desktop_args,
            cwd,
            source: "explicit",
            prestart: [],
          }),
          start: (input) => runningProcess(input.target.command, input.target.args, () => stopped.push("target")),
        }),
        harnessEnv: () => ({ OPENCODE_TEST_ONBOARDING: "1" }),
        warmupMs: () => 0,
        probeCdpEndpoint: async () => true,
        createTraceController: () => ({
          trace: async () => ({
            plan: {
              schema_version: 1,
              workload: "ui-trace",
              status: "completed",
              control: { kind: "electron-cdp", endpoint: "http://127.0.0.1:9222" },
              trace_levels: ["smoke", "interaction"],
              scenarios: ["discover", "scroll"],
              started_at: "2026-06-15T00:00:00.000Z",
              finished_at: "2026-06-15T00:00:01.000Z",
            },
            targets: [{ time: "2026-06-15T00:00:00.000Z", target_id: "page-1", target_type: "page" }],
            scenarios: [
              {
                time: "2026-06-15T00:00:00.000Z",
                scenario_id: "discover",
                target_id: "page-1",
                status: "passed",
                duration_ms: 12,
              },
              {
                time: "2026-06-15T00:00:01.000Z",
                scenario_id: "scroll",
                target_id: "page-1",
                status: "passed",
                duration_ms: 24,
              },
            ],
            events: [
              {
                time: "2026-06-15T00:00:01.000Z",
                source: "cdp",
                scenario_id: "scroll",
                target_id: "page-1",
                name: "ui.scenario.result",
                data: { after_scroll_top: 900 },
              },
            ],
          }),
        }),
      })
      const cdpMetrics: CdpMetricsCollector = {
        collect: async ({ phase }) => {
          if (phase) cdpPhases.push(phase)
          return [
            {
              time: new Date().toISOString(),
              source: "cdp",
              phase,
              target_id: "page-1",
              target_type: "page",
              renderer_heap_used_bytes: phase === "ui-trace.scenario.scroll.complete" ? 80_000_000 : 32_000_000,
              dom_nodes: phase === "ui-trace.scenario.scroll.complete" ? 13_000 : 3_000,
            },
          ]
        },
      }

      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "ui-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: outputRoot,
          duration_ms: 100,
          sample_ms: 10_000,
          desktop_command: "fake-electron",
          cdp_metrics: true,
          cdp_endpoint: "http://127.0.0.1:9222",
          ui_trace_control: "electron-cdp",
          ui_trace_levels: ["smoke", "interaction"],
          ui_trace_scenarios: ["discover", "scroll"],
          ui_trace_scenario_budget_ms: 1_000,
        },
        workload,
        process_runner: noopProcessRunner(),
        memory_sampler: staticMemorySampler(),
        cdp_metrics: cdpMetrics,
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(summary.workload).toBe("ui-trace")
      expect(summary.cdp_metrics).toBeGreaterThan(0)
      expect(summary.findings.map((finding) => finding.id)).toEqual(
        expect.arrayContaining(["ui.renderer-heap-growth", "ui.dom-node-growth"]),
      )
      expect(summary.speed?.ui_trace_scenario_scroll.count).toBe(1)
      expect(stopped).toEqual(["target"])
      expect(cdpPhases).toContain("ui-trace.scenario.scroll.complete")
      expect(JSON.parse(await readFile(join(summary.output_dir, "ui-trace-plan.json"), "utf8"))).toMatchObject({
        workload: "ui-trace",
        status: "completed",
      })
      expect(await readJsonl(join(summary.output_dir, "ui-targets.jsonl"))).toHaveLength(1)
      expect((await readJsonl(join(summary.output_dir, "ui-scenarios.jsonl"))).map((row: any) => row.scenario_id)).toEqual([
        "discover",
        "scroll",
      ])
      expect(await readJsonl(join(summary.output_dir, "ui-trace-events.jsonl"))).toEqual([
        expect.objectContaining({ name: "ui.scenario.result", scenario_id: "scroll" }),
      ])
      expect(await readFile(join(summary.output_dir, "summary.md"), "utf8")).toContain("- `ui-trace-plan.json`")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function runningProcess(
  command: string,
  args: string[],
  stop: () => void = () => {},
  overrides: Partial<RunningProcess> = {},
): RunningProcess {
  return {
    pid: 42,
    command,
    args,
    exited: new Promise(() => {}),
    stop: async () => stop(),
    ...overrides,
  }
}

function noopProcessRunner(): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
    start: (command, args) => runningProcess(command, args),
  }
}

function staticMemorySampler(): MemorySampler {
  return {
    sample: async (target) => ({
      time: new Date().toISOString(),
      pid: target.pid,
      label: target.label,
      source: "test",
      rss_bytes: 10_000_000,
    }),
  }
}

async function readJsonl(path: string) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown)
}

async function delay(ms: number, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("aborted")
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(resolve, ms)
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timeout)
        reject(new Error("aborted"))
      },
      { once: true },
    )
  })
}
