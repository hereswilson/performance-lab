import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createAgentTask,
  parseTargetAppConfig,
  type AgentTask,
  type EvidenceRecord,
  type RunSummary,
  type RunnerConfig,
} from "../src/contracts/index.ts"
import { planDrilldownCampaign } from "../src/modules/agent-mode/PublicAPI/index.ts"

describe("agent drilldown campaign planning", () => {
  test("plans stability repeats and one-level-down zoom targets from normal run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-drilldown-normal-"))
    const outputDir = join(root, "runs", "workspace-build", "run-1")
    const targetRoot = join(root, "target")
    const drilldownRoot = join(root, "drilldown")

    try {
      await writeRunFixture({
        outputDir,
        targetRoot,
        workflowID: "workspace-build",
        findings: [rssGrowthFinding()],
        agentArtifacts: false,
      })

      const plan = await planDrilldownCampaign({
        schema_version: 1,
        output_dirs: [outputDir],
        output_root: drilldownRoot,
        stabilization_repetitions: 2,
        max_depth: 1,
      })

      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-drilldown-campaign-plan",
        status: "ready",
        safety: {
          target_execution: false,
          provider_execution: false,
          repair_execution: false,
          autonomous_repair_enabled: false,
          telemetry_default: "off",
        },
        artifact_modes: {
          normal_mode: true,
          agent_mode: false,
        },
        requested_depth: 1,
      })
      expect(plan.findings).toHaveLength(1)
      expect(plan.findings[0]).toMatchObject({
        finding_id: "memory.rss-growth",
        metric_family: "memory",
        source: {
          output_dir: outputDir,
          summary_ref: `${outputDir}/summary.json#memory.rss-growth`,
          agent_evidence_refs: [],
          agent_task_refs: [],
        },
        stabilization: {
          status: "planned",
          repetitions: 2,
        },
        attribution: {
          required_artifacts: ["summary.json", "samples.jsonl", "resources.jsonl", "run-events.jsonl"],
          initial_hypotheses: ["process-tree-rss-growth", "phase-localized-memory-growth"],
        },
        repair_handoff: {
          status: "blocked-until-stable-drilldown",
          provider_execution: false,
          repair_execution: false,
        },
      })

      expect(plan.findings[0].stabilization.target_configs).toHaveLength(2)
      expect(plan.findings[0].zoom_targets).toHaveLength(1)
      for (const draft of [
        ...plan.findings[0].stabilization.target_configs,
        ...plan.findings[0].zoom_targets.map((target) => target.target_config),
      ]) {
        expect(draft.measurement.output_root).toStartWith(drilldownRoot)
        expect(draft.measurement.mode).toBe("combined")
        expect(draft.agent_workflow_id).toContain("workspace-build")
        expect(() => parseTargetAppConfig(draft)).not.toThrow()
      }
      expect(plan.next_commands).toContainEqual([
        "performance-lab",
        "agent",
        "run-target",
        "--execute",
        "<drilldown-target-config-json>",
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("enriches drilldown plans with agent evidence and task refs when agent artifacts exist", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-drilldown-agent-"))
    const outputDir = join(root, "runs", "workspace-build", "run-1")
    const targetRoot = join(root, "target")

    try {
      await writeRunFixture({
        outputDir,
        targetRoot,
        workflowID: "workspace-build",
        findings: [rssGrowthFinding()],
        agentArtifacts: true,
      })

      const plan = await planDrilldownCampaign({
        schema_version: 1,
        output_dirs: [outputDir],
        stabilization_repetitions: 3,
        max_depth: 1,
      })

      expect(plan.artifact_modes).toEqual({
        normal_mode: true,
        agent_mode: true,
      })
      expect(plan.findings[0].source.agent_evidence_refs).toEqual([
        `${outputDir}/evidence.jsonl#memory.rss-growth`,
      ])
      expect(plan.findings[0].source.agent_task_refs).toEqual([
        `${outputDir}/agent-tasks.jsonl#memory.rss-growth`,
      ])
      expect(plan.findings[0].stabilization.repetitions).toBe(3)
      expect(plan.findings[0].repair_handoff).toMatchObject({
        status: "blocked-until-stable-drilldown",
        reason: "repeat measurements and zoom attribution must confirm the finding before Repair Mode handoff",
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("can start from a full-coverage summary and select warning run directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-drilldown-coverage-"))
    const outputDir = join(root, "runs", "workspace-build", "run-1")
    const cleanRunDir = join(root, "runs", "workspace-typecheck", "run-1")
    const coverageSummaryPath = join(root, "full-coverage-summary.json")

    try {
      await writeRunFixture({
        outputDir,
        targetRoot: join(root, "target-build"),
        workflowID: "workspace-build",
        findings: [rssGrowthFinding()],
        agentArtifacts: false,
      })
      await writeRunFixture({
        outputDir: cleanRunDir,
        targetRoot: join(root, "target-typecheck"),
        workflowID: "workspace-typecheck",
        findings: [],
        agentArtifacts: false,
      })
      await writeFile(
        coverageSummaryPath,
        JSON.stringify({
          schema_version: 1,
          warnings: [{ workflow_id: "workspace-build", run_output_dir: outputDir }],
          top_memory: [{ workflow_id: "workspace-typecheck", run_output_dir: cleanRunDir }],
        }),
      )

      const plan = await planDrilldownCampaign({
        schema_version: 1,
        coverage_summary: coverageSummaryPath,
      })

      expect(plan.findings.map((finding) => finding.workflow_id)).toEqual(["workspace-build"])
      expect(plan.coverage_source).toEqual({
        kind: "coverage-summary",
        path: coverageSummaryPath,
        selected_run_count: 1,
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans ui-trace drilldowns from harness manifest settings", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-drilldown-ui-trace-"))
    const outputDir = join(root, "runs", "desktop-ui", "run-1")
    const targetRoot = join(root, "target")

    try {
      await writeHarnessRunFixture({
        outputDir,
        targetRoot,
        workflowID: "desktop-ui",
        workload: "ui-trace",
        findings: [rssGrowthFinding()],
        config: {
          serve_start_timeout_ms: 120_000,
          cdp_metrics: true,
          cdp_endpoint: "http://127.0.0.1:9222",
          cdp_timeout_ms: 2_000,
          ui_trace_control: "electron-cdp",
          ui_trace_levels: ["smoke", "interaction", "hot-path"],
          ui_trace_scenarios: ["discover", "idle", "scroll"],
          ui_trace_scenario_budget_ms: 5_000,
        },
      })

      const plan = await planDrilldownCampaign({
        schema_version: 1,
        output_dirs: [outputDir],
        stabilization_repetitions: 1,
      })

      const config = plan.findings[0].stabilization.target_configs[0]
      expect(config.measurement.workload).toBe("ui-trace")
      expect(config.measurement.serve_start_timeout_ms).toBe(120_000)
      expect(config.measurement.cdp_metrics).toBe(true)
      expect(config.measurement.cdp_endpoint).toBe("http://127.0.0.1:9222")
      expect(config.measurement.ui_trace).toEqual({
        control: "electron-cdp",
        trace_levels: ["smoke", "interaction", "hot-path"],
        scenarios: ["discover", "idle", "scroll"],
        scenario_budget_ms: 5_000,
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans runtime trace drilldowns with packs and resource profiles", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-drilldown-runtime-trace-"))
    const outputDir = join(root, "runs", "package-lint", "run-1")
    const targetRoot = join(root, "target")

    try {
      await writeHarnessRunFixture({
        outputDir,
        targetRoot,
        workflowID: "package-lint",
        workload: "cli-trace",
        findings: [slowSpanFinding()],
        config: {
          serve_start_timeout_ms: 15_000,
          ui_trace_control: "auto",
          ui_trace_levels: ["smoke", "interaction"],
          ui_trace_scenarios: ["discover", "idle", "scroll"],
          runtime_trace_packs: ["startup-import", "process-tree", "large-repo-io-snapshot"],
          runtime_trace_symptoms: ["startup-latency", "large-repo-lag"],
          resource_profile: {
            id: "low-spec-2c-8gb",
            title: "Low-spec 2 CPU / 8 GB",
            constraints: { cpu_count: 2, memory_mb: 8192 },
          },
        },
      })

      const plan = await planDrilldownCampaign({
        schema_version: 1,
        output_dirs: [outputDir],
        stabilization_repetitions: 1,
      })

      const config = plan.findings[0].stabilization.target_configs[0]
      expect(config.measurement.workload).toBe("cli-trace")
      expect(config.measurement.serve_start_timeout_ms).toBe(15_000)
      expect(config.measurement.runtime_trace).toEqual({
        pack_ids: ["startup-import", "process-tree", "large-repo-io-snapshot"],
        symptoms: ["startup-latency", "large-repo-lag"],
      })
      expect(config.measurement.ui_trace).toBeUndefined()
      expect(config.measurement.resource_profile).toEqual({
        id: "low-spec-2c-8gb",
        constraints: { cpu_count: 2, memory_mb: 8192 },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

async function writeRunFixture(input: {
  outputDir: string
  targetRoot: string
  workflowID: string
  findings: RunSummary["findings"]
  agentArtifacts: boolean
}) {
  await mkdir(input.outputDir, { recursive: true })
  await mkdir(input.targetRoot, { recursive: true })
  const config: RunnerConfig = {
    target: {
      kind: "self-profile",
      command: "bun",
      args: ["run", "build"],
      cwd: input.targetRoot,
      env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
    },
    workload: "electron-pressure",
    mode: "combined",
    duration_ms: 15_000,
    cache_mode: "off",
    output_root: join(input.outputDir, ".."),
    sample_ms: 1_000,
    agent_workflow_id: input.workflowID,
    agent_improvement_scope: {
      source_root: input.targetRoot,
      allowed_paths: ["src"],
      required_tests: ["bun test"],
      verification: { command: "bun test" },
    },
  }
  const summary: RunSummary = {
    run_id: "run-1",
    workload: "electron-pressure",
    started_at: "2026-06-15T00:00:00.000Z",
    finished_at: "2026-06-15T00:00:15.000Z",
    output_dir: input.outputDir,
    repo_dir: input.targetRoot,
    samples: 3,
    steps: 3,
    measurements: 3,
    resource_samples: 3,
    native_artifacts: 0,
    snapshot_triggers: 0,
    evidence_records: input.agentArtifacts ? 1 : 0,
    agent_tasks: input.agentArtifacts ? 1 : 0,
    peak_rss_bytes: 800_000_000,
    memory: {
      "electron-pressure": {
        count: 3,
        first_rss_bytes: 100_000_000,
        last_rss_bytes: 700_000_000,
        peak_rss_bytes: 800_000_000,
        p50_rss_bytes: 500_000_000,
        p95_rss_bytes: 800_000_000,
        p99_rss_bytes: 800_000_000,
        peak_process_count: 4,
        delta_rss_bytes: 600_000_000,
        growth_bytes_per_minute: 2_400_000_000,
      },
    },
    speed: {
      "electron-pressure.soak": { count: 1, min_ms: 12_000, max_ms: 12_000, avg_ms: 12_000 },
    },
    findings: input.findings,
    heap_snapshots: [],
  }

  await writeFile(
    join(input.outputDir, "manifest.json"),
    JSON.stringify({
      id: "run-1",
      started_at: summary.started_at,
      cwd: input.targetRoot,
      repo_dir: input.targetRoot,
      output_dir: input.outputDir,
      config,
      subject: { opencode_command: "bun", opencode_args: ["run", "build"] },
      system: {
        platform: "win32",
        arch: "x64",
        os_release: "test",
        os_version: "test",
        cpu_count: 1,
        total_memory_bytes: 1,
        bun_version: "test",
        exec_path: "bun",
        is_wsl: false,
      },
    }),
  )
  await writeFile(join(input.outputDir, "summary.json"), JSON.stringify(summary))
  for (const artifact of [
    "samples.jsonl",
    "steps.jsonl",
    "run-events.jsonl",
    "measurements.jsonl",
    "resources.jsonl",
    "native-diagnostics.jsonl",
    "snapshots.jsonl",
  ]) {
    await writeFile(join(input.outputDir, artifact), "")
  }
  if (input.agentArtifacts) {
    const evidence: EvidenceRecord = {
      finding_id: "memory.rss-growth",
      measured_facts: [{ metric: "memory.delta_rss_bytes", before: 100_000_000, after: 700_000_000 }],
      symptoms: [{ id: "rss-growth", confidence: 0.9 }],
      hypotheses: [{ id: "process-tree-rss-growth", confidence: 0.75 }],
      repairs: [{ id: "reduce-retained-memory", risk: "medium" }],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.1 },
    }
    const task: AgentTask = createAgentTask({
      finding_id: "memory.rss-growth",
      evidence_paths: [`${input.outputDir}/evidence.jsonl#memory.rss-growth`],
      allowed_paths: ["src"],
      required_tests: ["bun test"],
      commands: ["bun test"],
      verification_workload: "electron-pressure",
      success_threshold: { metric: "memory.delta_rss_bytes", max: 540_000_000 },
      rollback: ["revert changed files"],
    })
    await writeFile(join(input.outputDir, "evidence.jsonl"), `${JSON.stringify(evidence)}\n`)
    await writeFile(join(input.outputDir, "agent-tasks.jsonl"), `${JSON.stringify(task)}\n`)
  } else {
    await writeFile(join(input.outputDir, "evidence.jsonl"), "")
    await writeFile(join(input.outputDir, "agent-tasks.jsonl"), "")
  }
}

async function writeHarnessRunFixture(input: {
  outputDir: string
  targetRoot: string
  workflowID: string
  workload: string
  findings: RunSummary["findings"]
  config: Record<string, unknown>
}) {
  await mkdir(input.outputDir, { recursive: true })
  await mkdir(input.targetRoot, { recursive: true })
  const config = {
    workload: input.workload,
    mode: "combined",
    cache_mode: "off",
    duration_ms: 60_000,
    output_root: join(input.outputDir, ".."),
    sample_ms: 1_000,
    repo_dir: input.targetRoot,
    desktop_command: "bun",
    desktop_args: ["run", "lint"],
    target_env_policy: "allowlist",
    target_env: {},
    target_env_allowlist: ["PATH"],
    agent_workflow_id: input.workflowID,
    agent_improvement_scope: {
      source_root: input.targetRoot,
      allowed_paths: ["src"],
      required_tests: ["bun test"],
      verification: { command: "bun test" },
    },
    ...input.config,
  }
  const summary: RunSummary = {
    run_id: "run-1",
    workload: input.workload,
    started_at: "2026-06-15T00:00:00.000Z",
    finished_at: "2026-06-15T00:01:00.000Z",
    output_dir: input.outputDir,
    repo_dir: input.targetRoot,
    samples: 3,
    steps: 3,
    measurements: 3,
    resource_samples: 3,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: input.findings,
    heap_snapshots: [],
  }
  await writeFile(
    join(input.outputDir, "manifest.json"),
    JSON.stringify({
      id: "run-1",
      started_at: summary.started_at,
      cwd: input.targetRoot,
      repo_dir: input.targetRoot,
      output_dir: input.outputDir,
      config,
      subject: { opencode_command: "bun", opencode_args: ["run", "lint"] },
      system: {
        platform: "win32",
        arch: "x64",
        os_release: "test",
        os_version: "test",
        cpu_count: 1,
        total_memory_bytes: 1,
        bun_version: "test",
        exec_path: "bun",
        is_wsl: false,
      },
    }),
  )
  await writeFile(join(input.outputDir, "summary.json"), JSON.stringify(summary))
  await writeFile(join(input.outputDir, "evidence.jsonl"), "")
  await writeFile(join(input.outputDir, "agent-tasks.jsonl"), "")
}

function rssGrowthFinding(): RunSummary["findings"][number] {
  return {
    id: "memory.rss-growth",
    severity: "warning",
    title: "RSS grew by 572.2 MB for electron-pressure",
    detail: "Process-tree RSS increased beyond the configured growth threshold during the run.",
    evidence: {
      label: "electron-pressure",
      delta_rss_bytes: 600_000_000,
      peak_rss_bytes: 800_000_000,
      growth_bytes_per_minute: 2_400_000_000,
    },
    next_action: "Inspect samples.jsonl, resources.jsonl, and process logs for this label.",
  }
}

function slowSpanFinding(): RunSummary["findings"][number] {
  return {
    id: "speed.trace-span-slow",
    severity: "critical",
    title: "Trace span cli-trace.command took 46269.0 ms",
    detail: "A runtime trace span exceeded the local latency threshold for its trace surface.",
    evidence: {
      artifact: "measurements.jsonl",
      label: "cli-trace.command",
      duration_ms: 46_269,
      threshold_ms: 1_000,
    },
    next_action: "Inspect runtime trace artifacts.",
  }
}
