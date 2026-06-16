import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createHeadlessRunnerApi } from "../../src/cli/main.ts"
import { createRunnerApi, createRunnerControlPlane } from "../../src/modules/runner-api/PublicAPI/index.ts"
import { createRunnerConfig, type RunnerRunEvent } from "../../src/contracts/index.ts"
import { type ResourceSample, type RunManifest, type RunSummary, type SnapshotEvent } from "../../src/core/run.ts"
import { defaultConfig } from "../../src/core/config.ts"

describe("memory harness runner API", () => {
  test("executes public RunnerConfig through the headless runner", async () => {
    const outputRoot = await mkdtemp(join(tmpdir(), "performance-lab-runner-config-"))

    try {
      const api = createHeadlessRunnerApi()
      const summary = await api.run(
        createRunnerConfig({
          target: { kind: "desktop", command: "fake-electron", args: ["--smoke"], cwd: outputRoot },
          workload: "electron-pressure",
          mode: "speed",
          duration_ms: 0,
          cache_mode: "off",
          output_root: outputRoot,
          dry_run: true,
          file_count: 1,
          file_size_kb: 1,
          sample_ms: 10_000,
          serve_start_timeout_ms: 42_000,
        }),
      )
      const steps = (await readFile(join(summary.output_dir, "steps.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { step: string })

      expect(summary.workload).toBe("electron-pressure")
      expect(steps.map((step) => step.step)).toContain("electron-pressure.dry-run")
      expect(JSON.parse(await readFile(join(summary.output_dir, "manifest.json"), "utf8")).config).toMatchObject({
        desktop_command: "fake-electron",
        desktop_args: ["--smoke"],
        dry_run: true,
        serve_start_timeout_ms: 42_000,
      })
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  }, 30_000)

  test("default startRun returns a cancellable handle before run completion", async () => {
    let finishRun = (summary: RunSummary) => {}
    let runStarted = false
    const completed = new Promise<RunSummary>((resolve) => {
      finishRun = resolve
    })
    const api = createRunnerApi({
      run: async () => {
        runStarted = true
        return completed
      },
      readJson: async <A>() => summary("pending-run", { output_dir: "/runs/pending-run" }) as A,
      exists: async () => true,
    })

    const handlePromise = api.startRun(
      createRunnerConfig({
        target: { kind: "desktop", command: "npm", args: ["run", "dev"], cwd: "/repo/app" },
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/runs",
      }),
    )

    const handle = await Promise.race([handlePromise, Bun.sleep(10).then(() => undefined)])
    expect(runStarted).toBe(true)
    expect(handle).toBeDefined()
    if (!handle) return
    const events: RunnerRunEvent[] = []
    const unsubscribe = handle.subscribeEvents((event) => events.push(event))
    expect(handle.run_id).toBe("pending")
    await handle.cancel()
    await expect(handle.completed).rejects.toThrow("run cancelled")
    unsubscribe()
    expect(events.map((event) => event.event)).toEqual(["run.started", "run.cancelled"])

    finishRun(summary("pending-run", { output_dir: "/runs/pending-run" }))
  })

  test("exposes one runner API for headless, UI, CI, and agents", async () => {
    const available = new Set([
      "/runs/1/manifest.json",
      "/runs/1/summary.json",
      "/runs/1/summary.md",
      "/runs/1/run-events.jsonl",
      "/runs/1/evidence.jsonl",
      "/runs/1/agent-tasks.jsonl",
      "/runs/1/agent-attempts.jsonl",
      "/runs/1/model-evaluations.jsonl",
      "/runs/1/heap-snapshots",
    ])
    const api = createRunnerApi({
      run: async () => summary("run-1", { output_dir: "/runs/1" }),
      readJson: async <A>() => summary("run-1", { output_dir: "/runs/1" }) as A,
      readJsonl: async <A>(path: string) =>
        (path.replace(/\\/g, "/") === "/runs/1/run-events.jsonl"
          ? [{ time: "2026-06-14T00:00:00.000Z", event: "run.started", step: "run.started" }]
          : []) as A[],
      exists: async (path) => available.has(path.replace(/\\/g, "/")),
    })
    const config = createRunnerConfig({
      target: { kind: "desktop", command: "npm", args: ["run", "dev"], cwd: "/repo/app" },
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: 1_000,
      cache_mode: "off",
      output_root: "/runs",
    })

    const handle = await api.startRun(config)
    const artifacts = await api.listArtifacts("/runs/1")
    const report = await api.exportReport("/runs/1", "markdown")
    const selfProfile = api.createSelfProfileConfig({
      command: "performance-lab",
      args: ["--self-profile"],
      cwd: "/repo/performance-lab",
      output_root: "/runs/self",
      duration_ms: 2_000,
    })

    expect(handle.run_id).toBe("pending")
    expect((await handle.completed).run_id).toBe("run-1")
    expect((await api.readRunSummary("/runs/1")).run_id).toBe("run-1")
    expect(await api.readRunEvents("/runs/1")).toEqual([
      { time: "2026-06-14T00:00:00.000Z", event: "run.started", step: "run.started" },
    ])
    expect(artifacts.map((artifact) => artifact.name)).toContain("evidence.jsonl")
    expect(artifacts.map((artifact) => artifact.name)).toContain("run-events.jsonl")
    expect(artifacts.map((artifact) => artifact.name)).toContain("agent-tasks.jsonl")
    expect(artifacts.map((artifact) => artifact.name)).toContain("agent-attempts.jsonl")
    expect(artifacts.map((artifact) => artifact.name)).toContain("model-evaluations.jsonl")
    expect(artifacts.find((artifact) => artifact.name === "summary.md")).toMatchObject({
      sensitivity: "medium",
      share_policy: "review-before-sharing",
    })
    expect(artifacts.find((artifact) => artifact.name === "heap-snapshots")).toMatchObject({
      sensitivity: "high",
      share_policy: "do-not-share-by-default",
    })
    expect(artifacts.map((artifact) => artifact.name)).not.toContain("process-logs")
    expect({ ...report, path: report.path.replace(/\\/g, "/") }).toEqual({
      path: "/runs/1/summary.md",
      content_type: "text/markdown",
    })
    expect(api.compareBaselines({ baseline: summary("old"), current: summary("new") }).highest_status).toBe("improved")
    expect(selfProfile).toMatchObject({
      workload: "electron-pressure",
      mode: "combined",
      repo_dir: "/repo/performance-lab",
      desktop_command: "performance-lab",
      desktop_args: ["--self-profile"],
      version_label: "self-profile",
    })
  })

  test("delegates asynchronous run handles and cancellation to a host adapter", async () => {
    const cancelled: string[] = []
    const api = createRunnerApi({
      run: async () => summary("unused"),
      startRun: async () => ({
        run_id: "pending-run",
        output_dir: "/runs/pending-run",
        completed: Promise.resolve(summary("pending-run", { output_dir: "/runs/pending-run" })),
        subscribeEvents: (listener) => {
          listener({ time: "2026-06-14T00:00:00.000Z", event: "pending-run.started" })
          return () => {}
        },
        cancel: async () => {
          cancelled.push("pending-run")
        },
      }),
      readJson: async <A>() => summary("pending-run", { output_dir: "/runs/pending-run" }) as A,
      exists: async () => true,
    })

    const handle = await api.startRun(
      createRunnerConfig({
        target: { kind: "desktop", command: "npm", args: ["run", "dev"], cwd: "/repo/app" },
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/runs",
      }),
    )
    await handle.cancel()

    expect(handle.run_id).toBe("pending-run")
    expect(await handle.completed).toMatchObject({ run_id: "pending-run", output_dir: "/runs/pending-run" })
    expect(cancelled).toEqual(["pending-run"])
  })

  test("provides a minimal UI control plane over the runner API", async () => {
    const events: string[] = []
    const runEvents: RunnerRunEvent[] = []
    const cancelled: string[] = []
    let completeRun = (summary: RunSummary) => {}
    const completed = new Promise<RunSummary>((resolve) => {
      completeRun = resolve
    })
    let startCount = 0
    const api = createRunnerApi({
      run: async () => summary("unused"),
      startRun: async (config) => {
        startCount += 1
        const runId = startCount === 1 ? "active-run" : "cancel-run"
        return {
          run_id: runId,
          output_dir: `/runs/${runId}`,
          completed: startCount === 1 ? completed : new Promise<RunSummary>(() => {}),
          subscribeEvents: (listener) => {
            listener({ time: "2026-06-14T00:00:00.000Z", event: `${runId}.started` })
            return () => {}
          },
          cancel: async () => {
            cancelled.push(`${runId}:${config.target.command}`)
          },
        }
      },
      readJson: async <A>() =>
        summary("active-run", {
          output_dir: "/runs/active-run",
          findings: [
            {
              id: "memory.rss-growth",
              severity: "warning",
              title: "RSS grew",
              detail: "Renderer retained memory",
              next_action: "Inspect cdp-metrics.jsonl",
            },
          ],
        }) as A,
      exists: async (path) => path.replace(/\\/g, "/") !== "/runs/active-run/process-logs",
      readJsonl: async <A>(path: string) =>
        (path.replace(/\\/g, "/") === "/runs/active-run/run-events.jsonl"
          ? [{ time: "2026-06-14T00:00:00.000Z", event: "active-run.started" }]
          : []) as A[],
    })
    const controlPlane = createRunnerControlPlane(api)
    const unsubscribe = controlPlane.subscribe((state) => events.push(state.status))
    const unsubscribeRunEvents = controlPlane.subscribeRunEvents((event) => runEvents.push(event))

    const config = controlPlane.configureTarget({
      command: "npm",
      args: ["run", "dev"],
      cwd: "/repo/app",
      output_root: "/runs",
      duration_ms: 1_000,
      cdp_endpoint: "http://127.0.0.1:9222",
    })
    const activeRun = await controlPlane.startRun(config)

    expect(config).toMatchObject({
      target: { kind: "desktop", command: "npm", args: ["run", "dev"], cwd: "/repo/app" },
      workload: "electron-pressure",
      mode: "combined",
      output_root: "/runs",
    })
    expect(controlPlane.getStatus()).toMatchObject({
      status: "running",
      active_run: { run_id: "active-run", output_dir: "/runs/active-run" },
    })

    completeRun(summary("active-run", { output_dir: "/runs/active-run" }))
    await activeRun.completed
    expect(controlPlane.getStatus()).toMatchObject({ status: "completed", last_summary: { run_id: "active-run" } })

    const inspection = await controlPlane.inspectRun("/runs/active-run")
    const comparison = controlPlane.compareBaselines({ baseline: summary("old"), current: summary("new") })
    const report = await controlPlane.exportReport("/runs/active-run", "markdown")
    await controlPlane.startRun(config)
    await controlPlane.cancelRun()
    unsubscribeRunEvents()
    unsubscribe()

    expect(inspection.findings.map((finding) => finding.id)).toEqual(["memory.rss-growth"])
    expect(inspection.events.map((event) => event.event)).toEqual(["active-run.started"])
    expect(inspection.artifacts.map((artifact) => artifact.name)).toContain("cdp-metrics.jsonl")
    expect(comparison.highest_status).toBe("improved")
    expect({ ...report, path: report.path.replace(/\\/g, "/") }).toEqual({
      path: "/runs/active-run/summary.md",
      content_type: "text/markdown",
    })
    expect(cancelled).toEqual(["cancel-run:npm"])
    expect(runEvents.map((event) => event.event)).toContain("active-run.started")
    expect(events).toEqual(["idle", "running", "completed", "running", "cancelled"])
  })

  test("exports an issue-ready markdown report from multiple run directories", async () => {
    const available = new Set([
      "/runs/before/manifest.json",
      "/runs/before/summary.json",
      "/runs/before/summary.md",
      "/runs/before/samples.jsonl",
      "/runs/before/resources.jsonl",
      "/runs/before/snapshots.jsonl",
      "/runs/after/manifest.json",
      "/runs/after/summary.json",
      "/runs/after/summary.md",
      "/runs/after/samples.jsonl",
      "/runs/after/resources.jsonl",
      "/runs/after/snapshots.jsonl",
    ])
    const writes = new Map<string, string>()
    const api = createRunnerApi({
      run: async () => summary("unused"),
      readJson: async <A>(path: string) => {
        const normalized = path.replace(/\\/g, "/")
        if (normalized === "/runs/before/manifest.json") return manifest("before", "before-fix") as A
        if (normalized === "/runs/after/manifest.json") return manifest("after", "after-fix") as A
        if (normalized === "/runs/before/summary.json")
          return summary("before", {
            output_dir: "/runs/before",
            memory: {
              "opencode-serve-production-json": {
                count: 3,
                first_rss_bytes: 100,
                last_rss_bytes: 450,
                peak_rss_bytes: 464,
                p50_rss_bytes: 300,
                p95_rss_bytes: 464,
                p99_rss_bytes: 464,
                delta_rss_bytes: 350,
                growth_bytes_per_minute: 70,
              },
            },
          }) as A
        if (normalized === "/runs/after/summary.json")
          return summary("after", {
            output_dir: "/runs/after",
            memory: {
              "opencode-serve-production-json": {
                count: 3,
                first_rss_bytes: 100,
                last_rss_bytes: 124,
                peak_rss_bytes: 130,
                p50_rss_bytes: 120,
                p95_rss_bytes: 130,
                p99_rss_bytes: 130,
                delta_rss_bytes: 24,
                growth_bytes_per_minute: 5,
              },
            },
            speed: {
              "GET /file/content": {
                count: 10,
                avg_ms: 42,
                p50_ms: 21,
                p95_ms: 215,
                p99_ms: 240,
                max_ms: 260,
              },
            },
          }) as A
        throw new Error(`unexpected read ${path}`)
      },
      readJsonl: async <A>(path: string) => {
        const normalized = path.replace(/\\/g, "/")
        if (normalized === "/runs/before/resources.jsonl") return resources("before", 10, 42, 0, 2, 0, 3, 100, 300) as A[]
        if (normalized === "/runs/after/resources.jsonl") return resources("after", 10, 11, 0, 0, 0, 0, 100, 108) as A[]
        if (normalized === "/runs/before/snapshots.jsonl")
          return [
            {
              time: "2026-06-13T00:00:02.000Z",
              pid: 100,
              label: "opencode-serve-production-json",
              reason: "rss-threshold",
              rss_bytes: 464,
              files: ["/runs/before/heap-snapshots/server.heapsnapshot"],
            } satisfies SnapshotEvent,
          ] as A[]
        if (normalized === "/runs/after/snapshots.jsonl") return [] as A[]
        throw new Error(`unexpected readJsonl ${path}`)
      },
      exists: async (path) => available.has(path.replace(/\\/g, "/")),
      writeText: async (path, content) => {
        writes.set(path.replace(/\\/g, "/"), content)
      },
    })

    const report = await api.exportMultiRunReport({
      report_id: "issue-20695-file-content",
      title: "opencode memory issue 20695",
      issue_url: "https://github.com/anomalyco/opencode/issues/20695",
      output_dirs: ["/runs/before", "/runs/after"],
      output_path: "/runs/report.md",
      generated_at: "2026-06-13T00:00:00.000Z",
    })

    expect({ ...report, path: report.path.replace(/\\/g, "/") }).toEqual({
      path: "/runs/report.md",
      content_type: "text/markdown",
    })
    expect(writes.get("/runs/report.md")).toContain("# opencode memory issue 20695")
    expect(writes.get("/runs/report.md")).toContain("Report ID: issue-20695-file-content")
    expect(writes.get("/runs/report.md")).toContain("https://github.com/anomalyco/opencode/issues/20695")
    expect(writes.get("/runs/report.md")).toContain("| before | file-content-slices | before-fix | win32/x64 | 1.3.14 | /runs/before |")
    expect(writes.get("/runs/report.md")).toContain(
      "| before | opencode-serve-production-json | 3 | 100 B | 450 B | 464 B | 300 B | 464 B | 464 B | +350 B | +70 B |",
    )
    expect(writes.get("/runs/report.md")).toContain(
      "| after | GET /file/content | 10 | 21.00 | 215.00 | 240.00 | 260.00 |",
    )
    expect(writes.get("/runs/report.md")).toContain(
      "| before | opencode-serve-production-json | 2 | 10 | 42 | +32 | 0 | 2 | +2 | 3 | +200 B |",
    )
    expect(writes.get("/runs/report.md")).toContain(
      "| before | on-threshold | 1 | 1 | 0 | rss-threshold | 464 B |",
    )
    expect(writes.get("/runs/report.md")).toContain(
      "| `heap-snapshots` | high | do-not-share-by-default | Heap snapshot directory; may contain source, prompts, secrets, and session data. |",
    )
  })
})

function summary(runId: string, overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    run_id: runId,
    workload: "electron-pressure",
    started_at: "2026-01-01T00:00:00.000Z",
    finished_at: "2026-01-01T00:01:00.000Z",
    output_dir: `/runs/${runId}`,
    repo_dir: "/repo/app",
    samples: 2,
    steps: 1,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    memory: {
      "electron-pressure": {
        count: 2,
        first_rss_bytes: 100,
        last_rss_bytes: runId === "new" ? 120 : 150,
        peak_rss_bytes: runId === "new" ? 130 : 180,
        p50_rss_bytes: 100,
        p95_rss_bytes: runId === "new" ? 130 : 180,
        p99_rss_bytes: runId === "new" ? 130 : 180,
        delta_rss_bytes: runId === "new" ? 20 : 50,
        growth_bytes_per_minute: runId === "new" ? 10 : 25,
      },
    },
    findings: [],
    heap_snapshots: [],
    ...overrides,
  }
}

function manifest(runId: "before" | "after", label: string): RunManifest {
  return {
    id: runId,
    started_at: "2026-06-13T00:00:00.000Z",
    cwd: "/repo/opencode/packages/opencode",
    repo_dir: "/repo/opencode",
    output_dir: `/runs/${runId}`,
    config: {
      ...defaultConfig(),
      workload: "file-content-slices",
      mode: "combined",
      snapshot_mode: runId === "before" ? "on-threshold" : "never",
      steps: 10,
      workspace_count: 6,
      file_size_kb: 32,
      version_label: label,
      output_root: "/runs",
    },
    subject: {
      label,
      package_version: "1.17.3",
      git_branch: "memory-harness",
      git_head: "abc123",
      opencode_command: "bun",
      opencode_args: ["run", "--conditions=browser", "./src/index.ts"],
    },
    system: {
      platform: "win32",
      arch: "x64",
      os_release: "10.0.0",
      os_version: "Windows",
      cpu_count: 16,
      total_memory_bytes: 64,
      bun_version: "1.3.14",
      exec_path: "C:/Users/Wilson/.bun/bin/bun.exe",
      is_wsl: false,
    },
  }
}

function resources(
  runId: string,
  firstFd: number,
  lastFd: number,
  firstSocket: number,
  lastSocket: number,
  firstCloseWait: number,
  lastCloseWait: number,
  firstPrivateDirty: number,
  lastPrivateDirty: number,
): ResourceSample[] {
  return [
    {
      time: "2026-06-13T00:00:00.000Z",
      pid: 100,
      label: "opencode-serve-production-json",
      source: runId,
      fd_count: firstFd,
      socket_count: firstSocket,
      tcp_close_wait: firstCloseWait,
      smaps_private_dirty_bytes: firstPrivateDirty,
    },
    {
      time: "2026-06-13T00:00:01.000Z",
      pid: 100,
      label: "opencode-serve-production-json",
      source: runId,
      fd_count: lastFd,
      socket_count: lastSocket,
      tcp_close_wait: lastCloseWait,
      smaps_private_dirty_bytes: lastPrivateDirty,
    },
  ]
}
