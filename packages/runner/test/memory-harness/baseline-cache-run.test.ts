import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { type MemoryTarget } from "../../src/core/run"
import { type ProcessRunner, type Workload } from "../../src/core/ports"
import { createJsonlArtifactStore } from "../../src/infrastructure/jsonl-artifact-store"
import { createJsonBaselineCacheStore } from "../../src/infrastructure/baseline-cache-store"
import { runExperiment } from "../../src/use-cases/run-experiment"

describe("memory harness baseline cache orchestration", () => {
  test("incremental mode reuses an exact cached run", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-cache-run-"))
    const repo = join(root, "repo")
    let executions = 0
    const workload: Workload = {
      name: "diff-snapshot",
      prepare: async () => {},
      execute: async (ctx) => {
        executions++
        await ctx.checkpoint("workload.executed")
      },
    }

    try {
      await mkdir(repo, { recursive: true })
      const input = {
        config: {
          ...defaultConfig(),
          cache_mode: "incremental" as const,
          output_root: root,
          repo_dir: repo,
          sample_ms: 10_000,
        },
        workload,
        process_runner: createProcessRunner(),
        memory_sampler: {
          sample: async (target: MemoryTarget) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test",
            rss_bytes: 100,
          }),
        },
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => createProcessRunner().start("opencode", []) },
        baseline_cache: createJsonBaselineCacheStore(root),
        version_probe: {
          read: async () => ({ git_head: "abc123", opencode_command: "bun", opencode_args: ["run", "app"] }),
        },
      }

      const first = await runExperiment(input)
      await Bun.sleep(5)
      const second = await runExperiment(input)

      expect(executions).toBe(1)
      expect(first.baseline_cache).toMatchObject({ status: "miss" })
      expect(second.baseline_cache).toMatchObject({
        status: "hit",
        key: first.baseline_cache?.key,
        source_run_id: first.run_id,
      })

      const secondSamples = await readJsonl(second.output_dir, "samples.jsonl")
      const secondSteps = await readJsonl<{ step: string }>(second.output_dir, "steps.jsonl")
      const secondSummary = JSON.parse(await readFile(join(second.output_dir, "summary.json"), "utf8")) as typeof second
      expect(secondSummary.samples).toBe(secondSamples.length)
      expect(secondSummary.steps).toBe(secondSteps.length)
      expect(second.samples).toBe(secondSamples.length)
      expect(second.steps).toBe(secondSteps.length)
      expect(secondSamples).toHaveLength(0)
      expect(secondSteps.map((step) => step.step)).toEqual(["run.started", "run.cache.hit", "run.finished"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("incremental cache hits do not create the default synthetic repo", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-cache-run-"))
    let syntheticRepos = 0
    let executions = 0
    const workload: Workload = {
      name: "diff-snapshot",
      prepare: async () => {},
      execute: async () => {
        executions++
      },
    }

    try {
      const summary = await runExperiment({
        config: {
          ...defaultConfig(),
          cache_mode: "incremental",
          output_root: root,
          sample_ms: 10_000,
        },
        workload,
        process_runner: createProcessRunner(),
        memory_sampler: {
          sample: async (target: MemoryTarget) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test",
            rss_bytes: 100,
          }),
        },
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => createProcessRunner().start("opencode", []) },
        baseline_cache: {
          read: async (key) => ({
            key,
            manifest: {
              id: "cached-run",
              started_at: "2026-06-13T00:00:00.000Z",
              cwd: root,
              repo_dir: join(root, "cached-repo"),
              output_dir: join(root, "cached-run"),
              config: defaultConfig(),
              subject: { git_head: "abc123", opencode_command: "bun", opencode_args: ["run", "app"] },
              system: {
                platform: "win32",
                arch: "x64",
                os_release: "test-release",
                os_version: "test-version",
                cpu_count: 8,
                total_memory_bytes: 16 * 1024 * 1024,
                bun_version: "1.2.3",
                exec_path: "bun",
                is_wsl: false,
              },
            },
            summary: {
              run_id: "cached-run",
              workload: "diff-snapshot",
              started_at: "2026-06-13T00:00:00.000Z",
              finished_at: "2026-06-13T00:00:01.000Z",
              output_dir: join(root, "cached-run"),
              repo_dir: join(root, "cached-repo"),
              samples: 1,
              steps: 1,
              measurements: 0,
              resource_samples: 0,
              native_artifacts: 0,
              snapshot_triggers: 0,
              findings: [],
              heap_snapshots: [],
            },
          }),
          write: async () => {},
        },
        version_probe: {
          read: async () => ({ git_head: "abc123", opencode_command: "bun", opencode_args: ["run", "app"] }),
        },
        create_synthetic_repo: async () => {
          syntheticRepos++
        },
      })

      expect(summary.baseline_cache).toMatchObject({ status: "hit", source_run_id: "cached-run" })
      expect(syntheticRepos).toBe(0)
      expect(executions).toBe(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("comparison-capable cache modes attach baseline deltas after executing the current run", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-cache-run-"))
    const repo = join(root, "repo")
    let executions = 0
    let rssBytes = 200
    const workload: Workload = {
      name: "electron-pressure",
      prepare: async () => {},
      execute: async (ctx) => {
        executions++
        await ctx.checkpoint("workload.executed")
      },
    }

    try {
      await mkdir(repo, { recursive: true })
      const baseInput = {
        config: {
          ...defaultConfig(),
          workload: "electron-pressure" as const,
          output_root: root,
          repo_dir: repo,
          sample_ms: 10_000,
        },
        workload,
        process_runner: createProcessRunner(),
        memory_sampler: {
          sample: async (target: MemoryTarget) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test",
            rss_bytes: rssBytes,
          }),
        },
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => createProcessRunner().start("opencode", []) },
        baseline_cache: createJsonBaselineCacheStore(root),
        version_probe: {
          read: async () => ({ git_head: "abc123", opencode_command: "bun", opencode_args: ["run", "app"] }),
        },
      }

      const first = await runExperiment({ ...baseInput, config: { ...baseInput.config, cache_mode: "full" as const } })
      rssBytes = 100
      const second = await runExperiment({ ...baseInput, config: { ...baseInput.config, cache_mode: "sanity" as const } })

      expect(executions).toBe(2)
      expect(first.baseline_cache).toMatchObject({ status: "refresh" })
      expect(second.baseline_cache).toMatchObject({ status: "hit", key: first.baseline_cache?.key })
      expect(second.baseline_comparison).toMatchObject({
        source_run_id: first.run_id,
        current_run_id: second.run_id,
        highest_status: "improved",
      })
      expect(second.baseline_comparison?.metrics).toContainEqual(
        expect.objectContaining({
          label: "harness",
          metric: "memory.peak_rss_bytes",
          baseline: 200,
          current: 100,
          status: "improved",
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("regression mode compares against the cached baseline without refreshing it", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-regression-run-"))
    const repo = join(root, "repo")
    let rssBytes = 200
    const workload: Workload = {
      name: "electron-pressure",
      prepare: async () => {},
      execute: async (ctx) => {
        await ctx.checkpoint("workload.executed")
      },
    }

    try {
      await mkdir(repo, { recursive: true })
      const baseInput = {
        config: {
          ...defaultConfig(),
          workload: "electron-pressure" as const,
          output_root: root,
          repo_dir: repo,
          sample_ms: 10_000,
        },
        workload,
        process_runner: createProcessRunner(),
        memory_sampler: {
          sample: async (target: MemoryTarget) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test",
            rss_bytes: rssBytes,
          }),
        },
        create_artifact_store: createJsonlArtifactStore,
        opencode: { startServe: async () => createProcessRunner().start("opencode", []) },
        baseline_cache: createJsonBaselineCacheStore(root),
        version_probe: {
          read: async () => ({ git_head: "abc123", opencode_command: "bun", opencode_args: ["run", "app"] }),
        },
      }

      const baseline = await runExperiment({ ...baseInput, config: { ...baseInput.config, cache_mode: "full" as const } })
      rssBytes = 300
      const regression = await runExperiment({
        ...baseInput,
        config: { ...baseInput.config, cache_mode: "regression" as const },
      })
      rssBytes = 250
      const followup = await runExperiment({
        ...baseInput,
        config: { ...baseInput.config, cache_mode: "regression" as const },
      })

      expect(regression.baseline_comparison).toMatchObject({
        source_run_id: baseline.run_id,
        highest_status: "regressed",
      })
      expect(followup.baseline_comparison).toMatchObject({
        source_run_id: baseline.run_id,
        highest_status: "regressed",
      })
      expect(followup.baseline_comparison?.metrics).toContainEqual(
        expect.objectContaining({
          label: "harness",
          metric: "memory.peak_rss_bytes",
          baseline: 200,
          current: 250,
          status: "regressed",
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function createProcessRunner(): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
    start: (command, args) => ({
      pid: 42,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}

async function readJsonl<A>(outputDir: string, file: string): Promise<A[]> {
  return (await readFile(join(outputDir, file), "utf8"))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as A)
}
