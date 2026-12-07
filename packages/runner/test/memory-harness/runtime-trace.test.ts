import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config.ts"
import { type MemorySampler, type ProcessRunner, type RunningProcess } from "../../src/core/ports.ts"
import { createJsonlArtifactStore } from "../../src/infrastructure/jsonl-artifact-store.ts"
import { createRuntimeTraceWorkload, runtimeTraceDrilldownPlan } from "../../src/modules/runtime-trace/PublicAPI/index.ts"
import { runExperiment } from "../../src/use-cases/run-experiment.ts"

describe("runtime trace workloads", () => {
  test("runs a command trace and writes shared runtime trace artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-runtime-trace-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "runtime trace")

    const runCalls: Array<{ command: string; args: string[]; cwd?: string }> = []
    const processRunner: ProcessRunner = {
      run: async (command, args, options) => {
        runCalls.push({ command, args, cwd: options?.cwd })
        return { command, args, exit_code: 0, stdout: "ok\n", stderr: "" }
      },
      start: (command, args) => runningProcess(command, args),
    }

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "cli-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: join(root, "runs"),
          desktop_command: "fake-cli",
          desktop_args: ["--version"],
          duration_ms: 0,
          sample_ms: 10_000,
        },
        workload: createRuntimeTraceWorkload({ name: "cli-trace", surface: "cli" }),
        process_runner: processRunner,
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(summary.workload).toBe("cli-trace")
      expect(summary.speed?.cli_trace_command.count).toBe(1)
      expect(runCalls).toEqual([{ command: "fake-cli", args: ["--version"], cwd: repo }])
      expect(JSON.parse(await readFile(join(summary.output_dir, "runtime-trace-plan.json"), "utf8"))).toMatchObject({
        workload: "cli-trace",
        surface: "cli",
        status: "completed",
        methods: expect.arrayContaining([expect.objectContaining({ id: "command-repeat" })]),
      })
      expect((await readJsonl(join(summary.output_dir, "runtime-trace-spans.jsonl")))[0]).toMatchObject({
        span_id: "cli-trace.command",
        surface: "cli",
        status: "passed",
      })
      expect((await readJsonl(join(summary.output_dir, "runtime-trace-metrics.jsonl")))[0]).toMatchObject({
        name: "process.exit_code",
        value: 0,
      })
      expect(await readFile(join(summary.output_dir, "summary.md"), "utf8")).toContain("- `runtime-trace-plan.json`")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records selected causal drilldown packs and symptom expansion in the trace plan", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-runtime-trace-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "server-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: join(root, "runs"),
          desktop_command: "fake-server",
          desktop_args: ["--port", "4096"],
          runtime_trace_packs: ["process-tree", "sse-event-backpressure", "sqlite-storage"],
          runtime_trace_symptoms: ["memory-growth", "stream-backpressure", "storage-scan"],
          duration_ms: 1,
          sample_ms: 10_000,
        },
        workload: createRuntimeTraceWorkload({ name: "server-trace", surface: "server" }),
        process_runner: {
          run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
          start: (command, args) => runningProcess(command, args),
        },
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      const plan = JSON.parse(await readFile(join(summary.output_dir, "runtime-trace-plan.json"), "utf8"))
      expect(plan.drilldown).toMatchObject({
        schema_version: 1,
        selected_packs: expect.arrayContaining([
          expect.objectContaining({
            id: "process-tree",
            neighboring_probes: expect.arrayContaining(["child-process-count", "orphan-process-count"]),
          }),
          expect.objectContaining({
            id: "sse-event-backpressure",
            lower_level_probes: expect.arrayContaining(["queue-depth", "listener-count"]),
          }),
          expect.objectContaining({
            id: "sqlite-storage",
            lower_level_probes: expect.arrayContaining(["sqlite-explain-query-plan", "sqlite-mmap-size"]),
          }),
        ]),
        symptom_expansion: expect.arrayContaining([
          expect.objectContaining({
            symptom: "memory-growth",
            pack_ids: expect.arrayContaining(["process-tree", "session-growth", "sse-event-backpressure"]),
          }),
          expect.objectContaining({
            symptom: "stream-backpressure",
            pack_ids: expect.arrayContaining(["sse-event-backpressure"]),
          }),
        ]),
      })
      expect((await readJsonl(join(summary.output_dir, "runtime-trace-events.jsonl"))).map((row: any) => row.name)).toContain(
        "runtime-trace.drilldown.selected",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records active server event-loop delay runtime-hook evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-runtime-trace-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "runtime trace")

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "server-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: join(root, "runs"),
          desktop_command: "fake-server",
          desktop_args: ["--port", "4096"],
          duration_ms: 20,
          sample_ms: 10_000,
        },
        workload: createRuntimeTraceWorkload({ name: "server-trace", surface: "server" }),
        process_runner: {
          run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
          start: (command, args) => {
            blockEventLoop(30)
            return runningProcess(command, args)
          },
        },
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      const plan = JSON.parse(await readFile(join(summary.output_dir, "runtime-trace-plan.json"), "utf8"))
      expect(plan.methods).toContainEqual(
        expect.objectContaining({
          id: "event-loop-delay",
          status: "active",
          source: "runtime-hook",
        }),
      )
      expect(await readJsonl(join(summary.output_dir, "runtime-trace-spans.jsonl"))).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            span_id: "server-trace.event-loop-delay",
            surface: "server",
            name: "event-loop-delay",
            status: "passed",
          }),
        ]),
      )
      const metrics = await readJsonl(join(summary.output_dir, "runtime-trace-metrics.jsonl"))
      expect(metrics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            span_id: "server-trace.event-loop-delay",
            name: "event_loop.delay_p95_ms",
            unit: "ms",
          }),
          expect.objectContaining({
            span_id: "server-trace.event-loop-delay",
            name: "event_loop.utilization",
          }),
        ]),
      )
      const p95 = metrics.find((row: any) => row.name === "event_loop.delay_p95_ms") as { value?: number } | undefined
      expect(p95?.value).toBeGreaterThan(0)
      expect((await readJsonl(join(summary.output_dir, "runtime-trace-events.jsonl"))).map((row: any) => row.name)).toContain(
        "runtime-trace.event-loop-delay.finished",
      )
      expect(summary.findings).toContainEqual(
        expect.objectContaining({
          id: "runtime.event-loop-delay-high",
          evidence: expect.objectContaining({ p95_ms: expect.any(Number), threshold_ms: 10 }),
        }),
      )
      expect(summary.agent_tasks).toBeGreaterThan(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans deeper renderer, memory, CPU, server, build, and platform trace packs", () => {
    const plan = runtimeTraceDrilldownPlan({
      surface: "cli",
      requested_pack_ids: [
        "ui-renderer-trace",
        "memory-forensics",
        "cpu-profile",
        "server-cli-runtime",
        "build-tooling-trace",
        "platform-profiler",
      ],
      symptoms: ["renderer-jank", "heap-retention", "hot-cpu-path", "server-cli-latency", "build-tooling-latency", "platform-regression"],
    })

    expect(plan.selected_packs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "ui-renderer-trace",
          lower_level_probes: expect.arrayContaining(["cdp-performance-trace", "framework-render-marks"]),
        }),
        expect.objectContaining({
          id: "memory-forensics",
          lower_level_probes: expect.arrayContaining(["heap-snapshot-diff", "allocation-sampling-profile"]),
        }),
        expect.objectContaining({
          id: "cpu-profile",
          lower_level_probes: expect.arrayContaining(["v8-cpu-profile", "flamegraph-attribution"]),
        }),
        expect.objectContaining({
          id: "server-cli-runtime",
          lower_level_probes: expect.arrayContaining(["event-loop-delay-histogram", "async-span-correlation"]),
        }),
        expect.objectContaining({
          id: "build-tooling-trace",
          lower_level_probes: expect.arrayContaining(["typescript-generate-trace", "bundler-metafile-analysis"]),
        }),
        expect.objectContaining({
          id: "platform-profiler",
          lower_level_probes: expect.arrayContaining(["windows-etw-trace", "linux-perf-record"]),
        }),
      ]),
    )
    expect(plan.symptom_expansion).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ symptom: "heap-retention", pack_ids: expect.arrayContaining(["memory-forensics"]) }),
        expect.objectContaining({ symptom: "hot-cpu-path", pack_ids: expect.arrayContaining(["cpu-profile"]) }),
        expect.objectContaining({ symptom: "build-tooling-latency", pack_ids: expect.arrayContaining(["build-tooling-trace"]) }),
      ]),
    )
    expect(plan.research_basis).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "chrome-devtools-performance" }),
        expect.objectContaining({ id: "node-cpu-profiler" }),
        expect.objectContaining({ id: "typescript-generate-trace" }),
        expect.objectContaining({ id: "windows-etw" }),
        expect.objectContaining({ id: "linux-perf" }),
      ]),
    )
  })

  test("starts long-running runtime surfaces, samples phase boundaries, and cleans up", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-runtime-trace-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "runtime trace")
    const stopped: string[] = []

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          workload: "server-trace",
          mode: "combined",
          repo_dir: repo,
          output_root: join(root, "runs"),
          desktop_command: "fake-server",
          desktop_args: ["--port", "4096"],
          duration_ms: 1,
          sample_ms: 10_000,
        },
        workload: createRuntimeTraceWorkload({ name: "server-trace", surface: "server" }),
        process_runner: {
          run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
          start: (command, args) => runningProcess(command, args, () => stopped.push(command)),
        },
        memory_sampler: staticMemorySampler(),
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => runningProcess("opencode", []) },
        create_synthetic_repo: async () => {},
        find_heap_snapshots: async () => [],
      })

      expect(summary.speed?.server_trace_start.count).toBe(1)
      expect(stopped).toEqual(["fake-server"])
      expect((await readJsonl(join(summary.output_dir, "runtime-trace-events.jsonl"))).map((row: any) => row.name)).toEqual(
        expect.arrayContaining(["runtime-trace.started", "runtime-trace.sample"]),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function runningProcess(command: string, args: string[], stop: () => void = () => {}): RunningProcess {
  return {
    pid: 77,
    command,
    args,
    stdout_log_path: `${command}.stdout.log`,
    stderr_log_path: `${command}.stderr.log`,
    exited: new Promise(() => {}),
    stop: async () => stop(),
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

function blockEventLoop(durationMs: number) {
  const start = performance.now()
  while (performance.now() - start < durationMs) {
    // Intentionally block to exercise the bounded event-loop delay runtime hook.
  }
}

async function readJsonl(path: string) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown)
}
