import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { defaultConfig } from "../../src/core/config"
import {
  type AgentPatchRejectionArtifact,
  type AgentRepairAttempt,
  type AgentRollbackArtifact,
  type AgentTask,
  type EvidenceRecord,
  type ModelEvaluationArtifact,
  type RunAssessmentArtifact,
} from "../../src/contracts/index.ts"
import { createDiagnosisArtifact } from "../../src/contracts/diagnosis.ts"
import {
  type ArtifactStore,
  type CdpMetricsCollector,
  type MemorySampler,
  type NativeDiagnosticsCollector,
  type OpencodeDriver,
  type ProcessRunner,
  type RunningProcess,
  type SnapshotTrigger,
  type Workload,
} from "../../src/core/ports"
import {
  type MemorySample,
  type MeasurementEvent,
  type CdpMetricSample,
  type NativeDiagnosticArtifact,
  type ResourceSample,
  type RunManifest,
  type RunEvent,
  type RunSummary,
  type SnapshotEvent,
  type StepEvent,
} from "../../src/core/run"
import { runExperiment } from "../../src/use-cases/run-experiment"

describe("memory harness run experiment", () => {
  test("records measured durations for speed mode", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const workload: Workload = {
      name: "diff-snapshot",
      prepare: async () => {},
      execute: async (ctx) => {
        const value = await ctx.measure("unit.step", () => Promise.resolve("ok"))
        expect(value).toBe("ok")
      },
    }

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "speed", repo_dir: repo, output_root: root, steps: 1, sample_ms: 10 },
        workload,
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.measurements).toHaveLength(1)
      expect(artifacts.measurements[0]?.label).toBe("unit.step")
      expect(artifacts.measurements[0]?.duration_ms).toBeGreaterThanOrEqual(0)
      expect(artifacts.samples).toHaveLength(0)
      expect(artifacts.runEvents.map((event) => event.event)).toEqual(
        expect.arrayContaining(["run.started", "measurement.recorded", "run.finished"]),
      )
      expect(artifacts.runEvents.find((event) => event.event === "run.started")).not.toHaveProperty("data")
      expect(artifacts.steps.find((event) => event.step === "run.started")).not.toHaveProperty("data")
      expect(artifacts.summary?.speed?.unit_step.count).toBe(1)
      expect(artifacts.summary?.heap_snapshots).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records diagnostic findings for slow runtime trace spans", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()

    try {
      await runExperiment({
        config: { ...defaultConfig(), workload: "cli-trace", mode: "speed", repo_dir: repo, output_root: root },
        workload: {
          name: "cli-trace",
          prepare: async () => {},
          execute: async (ctx) => {
            await ctx.artifact_store.appendMeasurement({
              time: new Date().toISOString(),
              label: "cli-trace.command",
              duration_ms: 1_750,
            })
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.summary?.findings).toContainEqual(
        expect.objectContaining({
          id: "speed.trace-span-slow",
          severity: "warning",
          evidence: expect.objectContaining({ label: "cli-trace.command", duration_ms: 1750 }),
        }),
      )
      expect(artifacts.evidence).toEqual([
        expect.objectContaining({
          finding_id: "speed.trace-span-slow",
          measured_facts: expect.arrayContaining([
            expect.objectContaining({ metric: "duration_ms", after: 1750, unit: "ms" }),
          ]),
        }),
      ])
      expect(artifacts.agentTasks).toEqual([
        expect.objectContaining({
          finding_id: "speed.trace-span-slow",
          verification_workload: "cli-trace",
          success_threshold: { metric: "duration_ms", max: 1400 },
        }),
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records memory samples and measured durations for combined mode", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const workload: Workload = {
      name: "diff-snapshot",
      prepare: async () => {},
      execute: (ctx) => ctx.measure("unit.step", () => Promise.resolve()),
    }

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "combined", repo_dir: repo, output_root: root, steps: 1, sample_ms: 10 },
        workload,
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.measurements).toHaveLength(1)
      expect(artifacts.samples.length).toBeGreaterThan(0)
      expect(artifacts.summary?.speed?.unit_step.count).toBe(1)
      expect(artifacts.summary?.peak_rss_bytes).toBe(1234)
      expect(artifacts.summary?.findings).toEqual([])
      expect(artifacts.summary?.heap_snapshots).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("writes passive assessment results from completed run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-assessments-"))
    const repo = join(root, "repo")
    await mkdir(join(repo, "src"), { recursive: true })
    await writeFile(join(repo, "src", "index.ts"), "export const ok = true")

    const artifacts = createMemoryArtifactStore()

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "combined",
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10,
          assessments: {
            correctness: { enabled: true, profile: "regression" },
            resources: { enabled: true, profile: "process-counters" },
            security: { enabled: true, profile: "passive" },
            agent_safety: { enabled: true, profile: "policy" },
          },
          agent_improvement_scope: {
            source_root: repo,
            allowed_paths: ["src"],
            required_tests: ["bun test"],
            verification: { command: "bun run verify" },
          },
        },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async (ctx) => {
            await ctx.measure("assessment.step", () => Promise.resolve())
            await ctx.sample("assessment.phase")
          },
        },
        resource_collector: {
          sample: async (target) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test-resource",
            fd_count: 12,
            socket_count: 1,
          }),
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.assessments).toMatchObject({
        schema_version: 1,
        purpose: "run-assessments",
        measurement_mode: "combined",
        run_id: artifacts.summary?.run_id,
      })
      expect(artifacts.assessments?.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "correctness",
            profile: "regression",
            requested: true,
            status: "partial",
            evidence_refs: expect.arrayContaining(["manifest.json#agent_improvement_scope"]),
          }),
          expect.objectContaining({
            id: "resources",
            profile: "process-counters",
            requested: true,
            status: "supported",
            evidence_refs: expect.arrayContaining(["resources.jsonl", "summary.json#resource_samples"]),
          }),
          expect.objectContaining({
            id: "security",
            profile: "passive",
            requested: true,
            status: "unknown",
            active_checks_enabled: false,
          }),
          expect.objectContaining({
            id: "reliability",
            status: "supported",
            evidence_refs: expect.arrayContaining(["run-events.jsonl", "summary.json#findings"]),
          }),
          expect.objectContaining({
            id: "agent_safety",
            profile: "policy",
            requested: true,
            status: "supported",
          }),
        ]),
      )
      expect(artifacts.assessments?.entries.find((entry) => entry.id === "accessibility")).toMatchObject({
        status: "skipped",
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records diagnostic findings in the summary", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const rssValues = [10 * 1024 * 1024, 20 * 1024 * 1024]

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_growth_mb: 1,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async () => {},
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (target) => sample(target.pid, target.label, rssValues.shift() ?? 20 * 1024 * 1024),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.summary?.findings).toContainEqual(
        expect.objectContaining({
          id: "memory.rss-growth",
          severity: "warning",
          title: "RSS grew by 10.0 MB for harness",
        }),
      )
      expect(artifacts.evidence).toEqual([
        expect.objectContaining({
          finding_id: "memory.rss-growth",
          measured_facts: expect.arrayContaining([
            expect.objectContaining({ metric: "rss_bytes", before: 10 * 1024 * 1024, after: 20 * 1024 * 1024 }),
          ]),
          symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
          verification: { workload: "diff-snapshot", minimum_improvement_ratio: 0.2 },
        }),
      ])
      expect(artifacts.agentTasks).toEqual([
        expect.objectContaining({
          finding_id: "memory.rss-growth",
          evidence_paths: [join(artifacts.manifest?.output_dir ?? "", "evidence.jsonl")],
          allowed_paths: [repo],
          required_tests: ["characterization test for memory.rss-growth"],
          verification_workload: "diff-snapshot",
          success_threshold: { metric: "delta_rss_bytes", max: 8388608 },
          process: ["characterize", "patch", "test", "verify"],
        }),
      ])
      expect(artifacts.summary?.evidence_records).toBe(1)
      expect(artifacts.summary?.agent_tasks).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("writes shared diagnosis after normal-mode evidence and tasks are produced", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const rssValues = [10 * 1024 * 1024, 20 * 1024 * 1024]
    let providerInput:
      | {
          output_dir: string
          evidence: EvidenceRecord[]
          agent_tasks: AgentTask[]
        }
      | undefined

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_growth_mb: 1,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async () => {},
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (target) => sample(target.pid, target.label, rssValues.shift() ?? 20 * 1024 * 1024),
        },
        create_artifact_store: () => artifacts,
        create_diagnosis: async (input) => {
          providerInput = {
            output_dir: input.output_dir,
            evidence: input.evidence,
            agent_tasks: input.agent_tasks,
          }
          return createDiagnosisArtifact({
            schema_version: 1,
            product: "performance-lab",
            purpose: "shared-diagnosis",
            generated_at: input.generated_at,
            output_dir: input.output_dir,
            knowledge_pack: { id: "test-pack", version: "0.1.0" },
            policy: {
              normal_mode: "advisory-only",
              agent_mode: "explicit-agent-mode-required",
              autonomous_repair: false,
            },
            entries: input.evidence.map((record) => ({
              finding_id: record.finding_id,
              evidence_ref: `${input.output_dir}/evidence.jsonl#${record.finding_id}`,
              recommendation: "prepare-agent-plan" as const,
            })),
          })
        },
        opencode: createNoopOpencodeDriver(),
      })

      expect(providerInput?.evidence.map((record) => record.finding_id)).toEqual(["memory.rss-growth"])
      expect(providerInput?.agent_tasks.map((task) => task.finding_id)).toEqual(["memory.rss-growth"])
      expect(artifacts.diagnosis).toMatchObject({
        purpose: "shared-diagnosis",
        policy: {
          normal_mode: "advisory-only",
          autonomous_repair: false,
        },
        entries: [{ finding_id: "memory.rss-growth" }],
      })
      expect(artifacts.agentAttempts).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("writes target-scoped agent tasks when target improvement scope is configured", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-target-scope-test-"))
    const repo = join(root, "repo")
    const target = join(root, "target-app")
    const scopedSource = join(target, "src", "renderer")
    await mkdir(repo, { recursive: true })
    await mkdir(scopedSource, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const rssValues = [10 * 1024 * 1024, 18 * 1024 * 1024]

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_growth_mb: 1,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
          agent_improvement_scope: {
            source_root: target,
            allowed_paths: ["src/renderer"],
            required_tests: ["bun test src/renderer/memory.test.ts"],
            verification: { command: "bun run verify" },
          },
        },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async () => {},
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (sampleTarget) =>
            sample(sampleTarget.pid, sampleTarget.label, rssValues.shift() ?? 18 * 1024 * 1024),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.agentTasks).toEqual([
        expect.objectContaining({
          finding_id: "memory.rss-growth",
          allowed_paths: [scopedSource],
          required_tests: ["bun test src/renderer/memory.test.ts"],
          commands: ["bun test src/renderer/memory.test.ts", "bun run verify"],
          command_policy: expect.objectContaining({
            allowed_paths: [scopedSource],
            allowed_commands: [
              expect.objectContaining({ argv_prefix: ["bun", "test", "src/renderer/memory.test.ts"], purpose: "test" }),
              expect.objectContaining({ argv_prefix: ["bun", "run", "verify"], purpose: "verify" }),
            ],
          }),
          rollback: expect.arrayContaining(["diff expands outside the declared target improvement scope"]),
        }),
      ])
      expect(artifacts.summary?.agent_tasks).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("lets workloads force diagnostic samples at phase boundaries", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "memory", repo_dir: repo, output_root: root, steps: 1, sample_ms: 10_000 },
        workload: {
          name: "phase-sample",
          prepare: async () => {},
          execute: (ctx) => ctx.sample("phase-sample.after-work"),
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.samples).toHaveLength(3)
      expect(artifacts.steps).toContainEqual(
        expect.objectContaining({
          step: "run.sample",
          data: { reason: "phase-sample.after-work" },
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records resource samples and version subject metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          version_label: "candidate",
          repo_dir: repo,
          output_root: root,
          steps: 1,
        },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async () => {},
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        resource_collector: {
          sample: async (target) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test-resource",
            fd_count: 12,
          }),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
        version_probe: {
          read: async (config) => ({
            label: config.version_label,
            package_version: "1.2.3",
            opencode_command: config.opencode_command,
            opencode_args: config.opencode_args,
          }),
        },
      })

      expect(artifacts.manifest?.subject).toMatchObject({ label: "candidate", package_version: "1.2.3" })
      expect(artifacts.manifest?.system).toMatchObject({
        bun_version: Bun.version,
        bun_revision: Bun.revision,
        exec_path: process.execPath,
        node_compat_version: process.versions.node,
        os_release: expect.any(String),
        os_version: expect.any(String),
        cpu_count: expect.any(Number),
        total_memory_bytes: expect.any(Number),
        is_wsl: expect.any(Boolean),
      })
      expect(artifacts.resources).toHaveLength(2)
      expect(artifacts.resources[0]).toMatchObject({ source: "test-resource", fd_count: 12 })
      expect(artifacts.summary?.resource_samples).toBe(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records opt-in CDP metrics at sample phase boundaries", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const cdpMetrics: CdpMetricsCollector = {
      collect: async (input) =>
        input.phase === "electron-pressure.warmup.complete"
          ? [
              {
                time: new Date().toISOString(),
                source: "cdp",
                phase: input.phase,
                target_id: "renderer-1",
                target_type: "page",
                renderer_heap_used_bytes: 2048,
                renderer_heap_total_bytes: 8192,
                dom_nodes: 77,
                load_event_ms: 15_000,
              },
            ]
          : [],
    }

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          cdp_metrics: true,
          cdp_endpoint: "http://127.0.0.1:9222",
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "electron-pressure",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 42, label: "electron-pressure" })
            await ctx.sample("electron-pressure.warmup.complete")
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        cdp_metrics: cdpMetrics,
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.cdpMetrics).toEqual([
        expect.objectContaining({
          source: "cdp",
          phase: "electron-pressure.warmup.complete",
          target_id: "renderer-1",
          renderer_heap_used_bytes: 2048,
          dom_nodes: 77,
        }),
      ])
      expect(artifacts.summary?.cdp_metrics).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("annotates workload-requested resource baseline samples", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const webkitFdCounts = [3, 79, 79]

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "memory", repo_dir: repo, output_root: root, steps: 1, sample_ms: 10_000 },
        workload: {
          name: "webkit-gtk-smoke",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 42, label: "webkit-gtk" })
            await ctx.sample("webkit-gtk-smoke.started")
            await ctx.sample("webkit-gtk-smoke.warmup.complete", { resource_baseline_labels: ["webkit-gtk"] })
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        resource_collector: {
          sample: async (target) => ({
            time: new Date().toISOString(),
            pid: target.pid,
            label: target.label,
            source: "test-resource",
            fd_count: target.label === "webkit-gtk" ? (webkitFdCounts.shift() ?? 79) : 0,
          }),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.resources).toContainEqual(
        expect.objectContaining({
          label: "webkit-gtk",
          phase: "webkit-gtk-smoke.warmup.complete",
          resource_baseline: true,
          fd_count: 79,
        }),
      )
      expect(artifacts.summary?.findings.find((finding) => finding.id === "resources.fd-growth")).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("annotates workload-requested memory baseline samples", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const rssValues = [10 * 1024 * 1024, 600 * 1024 * 1024, 650 * 1024 * 1024]

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_growth_mb: 128,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "desktop-webkit",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 42, label: "desktop-webkit" })
            await ctx.sample("desktop-webkit.started")
            await ctx.sample("desktop-webkit.warmup.complete", { memory_baseline_labels: ["desktop-webkit"] })
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (target) =>
            sample(
              target.pid,
              target.label,
              target.label === "desktop-webkit" ? (rssValues.shift() ?? 650 * 1024 * 1024) : 0,
            ),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.samples).toContainEqual(
        expect.objectContaining({
          label: "desktop-webkit",
          phase: "desktop-webkit.warmup.complete",
          memory_baseline: true,
          rss_bytes: 600 * 1024 * 1024,
        }),
      )
      expect(artifacts.summary?.findings.find((finding) => finding.id === "memory.rss-growth")).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records native diagnostic artifacts from run targets", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          native_diagnostics: "auto",
          repo_dir: repo,
          output_root: root,
          steps: 1,
        },
        workload: {
          name: "serve-sse",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 42, label: "opencode-serve" })
            await ctx.removeTarget(42)
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: createStaticMemorySampler(),
        native_diagnostics: {
          start: async (input) => ({
            capture: async (target, reason) => [
              {
                tool: "test-native",
                kind: "target",
                reason,
                path: `${target.label}-${target.pid}.txt`,
              },
            ],
            stop: async () =>
              input.targets().map((target) => ({
                tool: "test-native",
                kind: "target",
                reason: "run-stop",
                path: `${target.label}-${target.pid}.txt`,
              })),
          }),
        } satisfies NativeDiagnosticsCollector,
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
      })

      expect(artifacts.native).toEqual([
        { tool: "test-native", kind: "target", reason: "target-removed", path: "opencode-serve-42.txt" },
        { tool: "test-native", kind: "target", reason: "run-stop", path: `harness-${process.pid}.txt` },
      ])
      expect(artifacts.summary?.native_artifacts).toBe(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("cleans up and stops sampling when workload execution fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const cleanupCalls: string[] = []
    const workload: Workload = {
      name: "diff-snapshot",
      prepare: async () => {},
      execute: async () => {
        throw new Error("expected workload failure")
      },
      cleanup: async () => {
        cleanupCalls.push("cleanup")
      },
    }

    try {
      await expect(
        runExperiment({
          config: { ...defaultConfig(), mode: "combined", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
          workload,
          process_runner: createNoopProcessRunner(),
          memory_sampler: createStaticMemorySampler(),
          create_artifact_store: () => artifacts,
          opencode: createNoopOpencodeDriver(),
        }),
      ).rejects.toThrow("expected workload failure")

      expect(cleanupCalls).toEqual(["cleanup"])
      const samplesAfterFailure = artifacts.samples.length
      await Bun.sleep(10)
      expect(artifacts.samples).toHaveLength(samplesAfterFailure)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs deferred workload cleanups in run scope when execution fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const cleanupCalls: string[] = []
    const workload: Workload = {
      name: "scoped-cleanup",
      prepare: async (ctx) => {
        ctx.deferCleanup("first-process", () => {
          cleanupCalls.push("first-process")
        })
        ctx.deferCleanup("second-process", async () => {
          cleanupCalls.push("second-process")
        })
      },
      execute: async () => {
        throw new Error("expected workload failure")
      },
      cleanup: async () => {
        cleanupCalls.push("workload-cleanup")
      },
    }

    try {
      await expect(
        runExperiment({
          config: { ...defaultConfig(), mode: "combined", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
          workload,
          process_runner: createNoopProcessRunner(),
          memory_sampler: createStaticMemorySampler(),
          create_artifact_store: () => createMemoryArtifactStore(),
          opencode: createNoopOpencodeDriver(),
        }),
      ).rejects.toThrow("expected workload failure")

      expect(cleanupCalls).toEqual(["workload-cleanup", "second-process", "first-process"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records deferred cleanup failures without masking the workload failure", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const cleanupCalls: string[] = []
    const workload: Workload = {
      name: "scoped-cleanup-failure",
      prepare: async (ctx) => {
        ctx.deferCleanup("first-process", () => {
          cleanupCalls.push("first-process")
        })
        ctx.deferCleanup("failed-process", () => {
          cleanupCalls.push("failed-process")
          throw new Error("expected cleanup failure")
        })
        ctx.deferCleanup("last-process", async () => {
          cleanupCalls.push("last-process")
        })
      },
      execute: async () => {
        throw new Error("expected workload failure")
      },
    }

    try {
      await expect(
        runExperiment({
          config: { ...defaultConfig(), mode: "combined", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
          workload,
          process_runner: createNoopProcessRunner(),
          memory_sampler: createStaticMemorySampler(),
          create_artifact_store: () => artifacts,
          opencode: createNoopOpencodeDriver(),
        }),
      ).rejects.toThrow("expected workload failure")

      expect(cleanupCalls).toEqual(["last-process", "failed-process", "first-process"])
      expect(artifacts.steps).toContainEqual(
        expect.objectContaining({
          step: "run.cleanup.failed",
          data: { name: "failed-process", error: "Error: expected cleanup failure" },
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects successful runs when deferred cleanup fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const workload: Workload = {
      name: "successful-run-cleanup-failure",
      prepare: async (ctx) => {
        ctx.deferCleanup("failed-process", () => {
          throw new Error("expected cleanup failure")
        })
      },
      execute: async () => {},
    }

    try {
      await expect(
        runExperiment({
          config: { ...defaultConfig(), mode: "combined", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
          workload,
          process_runner: createNoopProcessRunner(),
          memory_sampler: createStaticMemorySampler(),
          create_artifact_store: () => artifacts,
          opencode: createNoopOpencodeDriver(),
        }),
      ).rejects.toThrow("deferred workload cleanup failed")

      expect(artifacts.steps).toContainEqual(
        expect.objectContaining({
          step: "run.cleanup.failed",
          data: { name: "failed-process", error: "Error: expected cleanup failure" },
        }),
      )
      expect(artifacts.steps.map((step) => step.step)).not.toContain("run.finished")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not overlap interval memory samples", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    let activeSamples = 0
    let maxActiveSamples = 0
    const sampler: MemorySampler = {
      sample: async (target) => {
        activeSamples += 1
        maxActiveSamples = Math.max(maxActiveSamples, activeSamples)
        await Bun.sleep(10)
        activeSamples -= 1
        return {
          time: new Date().toISOString(),
          pid: target.pid,
          label: target.label,
          source: "test",
          rss_bytes: 1234,
        }
      },
    }

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "memory", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: () => Bun.sleep(30),
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: sampler,
        create_artifact_store: () => createMemoryArtifactStore(),
        opencode: createNoopOpencodeDriver(),
      })

      expect(maxActiveSamples).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("stops interval sampling before summary generation", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    let stopStarted = false
    let sampleAfterSummary = false
    let releaseLateSample = () => {}
    const lateSampleReleased = new Promise<void>((resolve) => {
      releaseLateSample = resolve
    })
    const sampler: MemorySampler = {
      sample: async (target) => {
        if (stopStarted) await lateSampleReleased
        return sample(target.pid, target.label, 1234)
      },
    }
    const store = {
      ...artifacts,
      appendSample: async (event: MemorySample) => {
        if (artifacts.summary) sampleAfterSummary = true
        await artifacts.appendSample(event)
      },
    }

    try {
      await runExperiment({
        config: { ...defaultConfig(), mode: "memory", repo_dir: repo, output_root: root, steps: 1, sample_ms: 1 },
        workload: {
          name: "diff-snapshot",
          prepare: async () => {},
          execute: async () => {},
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: sampler,
        native_diagnostics: {
          start: async () => ({
            capture: async () => [],
            stop: async () => {
              stopStarted = true
              await Bun.sleep(25)
              return []
            },
          }),
        },
        create_artifact_store: () => store,
        opencode: createNoopOpencodeDriver(),
      })

      releaseLateSample()
      await Bun.sleep(20)
      expect(artifacts.summary?.samples).toBe(artifacts.samples.length)
      expect(sampleAfterSummary).toBe(false)
    } finally {
      releaseLateSample()
      await rm(root, { recursive: true, force: true })
    }
  })

  test("triggers one snapshot when a target crosses the RSS threshold", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    const snapshotCalls: string[] = []
    const rssValues = [100 * 1024 * 1024, 2_100 * 1024 * 1024, 2_200 * 1024 * 1024]

    try {
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_mode: "on-threshold",
          snapshot_rss_mb: 2048,
          snapshot_min_age_ms: 0,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "serve-sse",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 1, label: "opencode-serve", snapshot_url: "http://127.0.0.1/snapshot" })
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (target) => sample(target.pid, target.label, rssValues.shift() ?? 2_200 * 1024 * 1024),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
        snapshot_trigger: {
          request: async (input) => {
            snapshotCalls.push(input.reason)
            return { files: [join(root, "heap.heapsnapshot")] }
          },
        } satisfies SnapshotTrigger,
      })

      expect(snapshotCalls).toEqual(["rss-threshold"])
      expect(artifacts.snapshots).toHaveLength(1)
      expect(artifacts.summary?.snapshot_triggers).toBe(1)
      expect(artifacts.summary?.heap_snapshots).toContain(join(root, "heap.heapsnapshot"))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not block phase sampling on an in-flight threshold snapshot", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-test-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await writeFile(join(repo, "README.md"), "test")

    const artifacts = createMemoryArtifactStore()
    let snapshotResolved = false
    let resolveSnapshot = () => {}
    const snapshotReady = new Promise<void>((resolve) => {
      resolveSnapshot = resolve
    })

    try {
      setTimeout(resolveSnapshot, 20)
      await runExperiment({
        config: {
          ...defaultConfig(),
          mode: "memory",
          snapshot_mode: "on-threshold",
          snapshot_rss_mb: 1,
          snapshot_min_age_ms: 0,
          repo_dir: repo,
          output_root: root,
          steps: 1,
          sample_ms: 10_000,
        },
        workload: {
          name: "serve-sse",
          prepare: async () => {},
          execute: async (ctx) => {
            ctx.addTarget({ pid: 1, label: "opencode-serve", snapshot_url: "http://127.0.0.1/snapshot" })
            await ctx.sample("threshold-crossed")
            await ctx.checkpoint("after-threshold-sample", { snapshot_resolved: snapshotResolved })
            await ctx.removeTarget(1)
          },
        },
        process_runner: createNoopProcessRunner(),
        memory_sampler: {
          sample: async (target) => sample(target.pid, target.label, 2 * 1024 * 1024),
        },
        create_artifact_store: () => artifacts,
        opencode: createNoopOpencodeDriver(),
        snapshot_trigger: {
          request: async () => {
            await snapshotReady
            snapshotResolved = true
            return { files: [join(root, "heap.heapsnapshot")] }
          },
        } satisfies SnapshotTrigger,
      })

      expect(artifacts.steps).toContainEqual(
        expect.objectContaining({
          step: "after-threshold-sample",
          data: { snapshot_resolved: false },
        }),
      )
      expect(artifacts.snapshots).toHaveLength(1)
      expect(artifacts.summary?.heap_snapshots).toContain(join(root, "heap.heapsnapshot"))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function createMemoryArtifactStore() {
  const state = {
    manifest: undefined as RunManifest | undefined,
    samples: [] as MemorySample[],
    steps: [] as StepEvent[],
    measurements: [] as MeasurementEvent[],
    resources: [] as ResourceSample[],
    native: [] as NativeDiagnosticArtifact[],
    cdpMetrics: [] as CdpMetricSample[],
    snapshots: [] as SnapshotEvent[],
    runEvents: [] as RunEvent[],
    evidence: [] as EvidenceRecord[],
    agentTasks: [] as AgentTask[],
    agentAttempts: [] as AgentRepairAttempt[],
    agentPatchRejections: [] as AgentPatchRejectionArtifact[],
    agentRollbacks: [] as AgentRollbackArtifact[],
    modelEvaluations: [] as ModelEvaluationArtifact[],
    diagnosis: undefined as unknown,
    assessments: undefined as RunAssessmentArtifact | undefined,
    summary: undefined as RunSummary | undefined,
  }
  return {
    get manifest() {
      return state.manifest
    },
    get samples() {
      return state.samples
    },
    get steps() {
      return state.steps
    },
    get measurements() {
      return state.measurements
    },
    get resources() {
      return state.resources
    },
    get native() {
      return state.native
    },
    get cdpMetrics() {
      return state.cdpMetrics
    },
    get snapshots() {
      return state.snapshots
    },
    get runEvents() {
      return state.runEvents
    },
    get evidence() {
      return state.evidence
    },
    get agentTasks() {
      return state.agentTasks
    },
    get agentAttempts() {
      return state.agentAttempts
    },
    get agentPatchRejections() {
      return state.agentPatchRejections
    },
    get agentRollbacks() {
      return state.agentRollbacks
    },
    get modelEvaluations() {
      return state.modelEvaluations
    },
    get diagnosis() {
      return state.diagnosis
    },
    get assessments() {
      return state.assessments
    },
    get summary() {
      return state.summary
    },
    writeManifest: async (manifest) => {
      state.manifest = manifest
    },
    appendSample: async (sample) => {
      state.samples.push(sample)
    },
    appendStep: async (event) => {
      state.steps.push(event)
    },
    appendMeasurement: async (event) => {
      state.measurements.push(event)
    },
    appendResource: async (event) => {
      state.resources.push(event)
    },
    appendNative: async (event) => {
      state.native.push(event)
    },
    appendCdpMetric: async (event) => {
      state.cdpMetrics.push(event)
    },
    appendSnapshot: async (event) => {
      state.snapshots.push(event)
    },
    appendRunEvent: async (event) => {
      state.runEvents.push(event)
    },
    appendEvidence: async (record) => {
      state.evidence.push(record)
    },
    appendAgentTask: async (task) => {
      state.agentTasks.push(task)
    },
    appendAgentAttempt: async (attempt) => {
      state.agentAttempts.push(attempt)
    },
    appendAgentPatchRejection: async (rejection) => {
      state.agentPatchRejections.push(rejection)
    },
    appendAgentRollback: async (rollback) => {
      state.agentRollbacks.push(rollback)
    },
    appendModelEvaluation: async (evaluation) => {
      state.modelEvaluations.push(evaluation)
    },
    writeDiagnosis: async (diagnosis) => {
      state.diagnosis = diagnosis
    },
    writeAssessments: async (assessments) => {
      state.assessments = assessments
    },
    writeSummary: async (summary) => {
      state.summary = summary
    },
    readSamples: async () => state.samples,
    readSteps: async () => state.steps,
    readMeasurements: async () => state.measurements,
    readResources: async () => state.resources,
    readNative: async () => state.native,
    readCdpMetrics: async () => state.cdpMetrics,
    readSnapshots: async () => state.snapshots,
    readRunEvents: async () => state.runEvents,
    readEvidence: async () => state.evidence,
    readAgentTasks: async () => state.agentTasks,
    readAgentAttempts: async () => state.agentAttempts,
    readAgentPatchRejections: async () => state.agentPatchRejections,
    readAgentRollbacks: async () => state.agentRollbacks,
    readModelEvaluations: async () => state.modelEvaluations,
    readDiagnosis: async () => state.diagnosis,
  } satisfies ArtifactStore & typeof state
}

function sample(pid: number, label: string, rssBytes: number): MemorySample {
  return {
    time: new Date().toISOString(),
    pid,
    label,
    source: "test",
    rss_bytes: rssBytes,
  }
}

function createNoopProcessRunner(): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
    start: (command, args) => createNoopRunningProcess(command, args),
  }
}

function createNoopRunningProcess(command: string, args: string[]): RunningProcess {
  return {
    pid: 1,
    command,
    args,
    exited: Promise.resolve(0),
    stop: async () => {},
  }
}

function createStaticMemorySampler(): MemorySampler {
  return {
    sample: async (target) => ({
      time: new Date().toISOString(),
      pid: target.pid,
      label: target.label,
      source: "test",
      rss_bytes: 1234,
    }),
  }
}

function createNoopOpencodeDriver(): OpencodeDriver {
  return {
    startServe: async () => createNoopRunningProcess("opencode", []),
  }
}
