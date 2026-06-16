import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runAgentReadinessCommand } from "../src/cli/agent-readiness.ts"
import { type TelemetrySink } from "../src/modules/agent-mode/PublicAPI/index.ts"
import { type AgentRepairAttempt, type RunSummary, type RunnerConfig } from "../src/contracts/index.ts"
import { type ProcessRunner } from "../src/core/ports.ts"

describe("phase 5 agent CLI surfaces", () => {
  test("prints a golden-corpus adapter scorecard from run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-scorecard-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "scorecard-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(
        join(outputDir, "agent-attempts.jsonl"),
        `${JSON.stringify(attempt("accepted-summary", "summary-regression", "accepted"))}\n`,
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          adapter: { id: "opencode-local", kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
          corpus: {
            id: "phase5-golden-corpus",
            cases: [
              {
                id: "summary-regression",
                finding_id: "summary-regression",
                allowed_paths: ["packages/runner/src"],
                required_tests: ["bun test packages/runner/test/summary.test.ts"],
              },
            ],
          },
          minimum_acceptance_rate: 1,
        }),
      )

      await runAgentReadinessCommand(["adapter-scorecard", outputDir, requestPath], (line) => lines.push(line), deps())

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        kind: "golden-corpus-adapter-scorecard",
        adapter: { id: "opencode-local" },
        readiness: { status: "candidate", blockers: [] },
        autonomous_repair_enabled: false,
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints MCP plus ACP bridge protocol conformance without starting a run", async () => {
    const lines: string[] = []

    await runAgentReadinessCommand(["protocol-conformance"], (line) => lines.push(line), deps())

    const report = JSON.parse(lines.join("\n"))
    expect(report).toMatchObject({
      status: "pass",
      real_protocol_support: true,
      autonomous_repair_enabled: false,
    })
    expect(report.protocols.map((protocol: { id: string }) => protocol.id)).toEqual(["mcp", "acp-mcp-bridge"])
  })

  test("probes local execution environments without starting targets or providers", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-environments-"))
    const outputDir = join(root, "env")
    const lines: string[] = []
    const commands: Array<{ command: string; args: string[]; timeout_ms?: number }> = []
    const processRunner: ProcessRunner = {
      run: async (command, args, options) => {
        commands.push({ command, args, timeout_ms: options?.timeout_ms })
        if (command === "docker") {
          return { command, args, exit_code: 0, stdout: "linux x86_64 29.5.3\n", stderr: "" }
        }
        if (command === "wsl.exe") {
          return {
            command,
            args,
            exit_code: 0,
            stdout: nulSeparatedText(
              [
                " NAME            STATE           VERSION",
                "* Ubuntu         Running         2",
                "  docker-desktop Running         2",
              ].join("\r\n"),
            ),
            stderr: "",
          }
        }
        return { command, args, exit_code: 1, stdout: "", stderr: "unexpected command" }
      },
      start: () => {
        throw new Error("environment probe must not start processes")
      },
    }

    try {
      await runAgentReadinessCommand(
        ["environments", "--probe", "--output-dir", outputDir],
        (line) => lines.push(line),
        deps(processRunner, { platform: "win32", arch: "x64" }),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-environment-inventory",
        safety: {
          local_probe_only: true,
          target_execution: false,
          provider_execution: false,
          repair_execution: false,
          telemetry_export: false,
        },
      })
      expect(report.environments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "windows-local", kind: "host", platform: "windows", available: true }),
          expect.objectContaining({
            id: "docker-linux",
            kind: "container",
            platform: "linux",
            available: true,
            version: "29.5.3",
            resource_controls: expect.objectContaining({
              cpu_limit: "hard",
              memory_limit: "hard",
              cpu_throttle: "unsupported",
            }),
          }),
          expect.objectContaining({
            id: "wsl:Ubuntu",
            kind: "wsl",
            platform: "linux",
            available: true,
            state: "Running",
            resource_controls: expect.objectContaining({
              cpu_limit: "global",
              memory_limit: "global",
            }),
          }),
          expect.objectContaining({
            id: "macos",
            kind: "remote",
            platform: "macos",
            available: false,
          }),
        ]),
      )
      expect(commands.map((command) => ({ command: command.command, args: command.args }))).toEqual([
        { command: "docker", args: ["info", "--format", "{{.OSType}} {{.Architecture}} {{.ServerVersion}}"] },
        { command: "wsl.exe", args: ["-l", "-v"] },
      ])

      const saved = JSON.parse(await readFile(join(outputDir, "environment-inventory.json"), "utf8"))
      expect(saved.environments).toEqual(report.environments)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints a read-only drilldown campaign plan from completed run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-drilldown-cli-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "drilldown-request.json")
    const lines: string[] = []

    try {
      await writeDrilldownRunFixture(outputDir, join(root, "target"))
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          output_dirs: [outputDir],
          output_root: join(root, "drilldown"),
          stabilization_repetitions: 2,
          max_depth: 1,
        }),
      )

      await runAgentReadinessCommand(["drilldown-campaign", requestPath], (line) => lines.push(line), deps())

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-drilldown-campaign-plan",
        status: "ready",
        safety: {
          target_execution: false,
          provider_execution: false,
          repair_execution: false,
          autonomous_repair_enabled: false,
        },
      })
      expect(report.findings).toHaveLength(1)
      expect(report.findings[0].stabilization.target_configs).toHaveLength(2)
      expect(report.next_commands).toContainEqual([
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
})

function nulSeparatedText(value: string) {
  return [...value].join("\0")
}

function deps(processRunner?: ProcessRunner, environmentHost?: { platform: NodeJS.Platform; arch: string }) {
  const sink: TelemetrySink = {
    id: "test",
    kind: "test",
    submit: async () => ({ status: "submitted", sink_id: "test", location: "memory://phase5" }),
  }
  return {
    createTelemetrySink: () => sink,
    commandAdapterAllowlist: [],
    runTargetConfig: async () => {
      throw new Error("run target should not execute in phase 5 CLI tests")
    },
    ...(processRunner ? { processRunner } : {}),
    ...(environmentHost ? { environmentHost } : {}),
  }
}

async function writeDrilldownRunFixture(outputDir: string, targetRoot: string) {
  await mkdir(outputDir, { recursive: true })
  await mkdir(targetRoot, { recursive: true })
  const config: RunnerConfig = {
    target: {
      kind: "self-profile",
      command: "bun",
      args: ["run", "build"],
      cwd: targetRoot,
      env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
    },
    workload: "electron-pressure",
    mode: "combined",
    duration_ms: 15_000,
    cache_mode: "off",
    output_root: join(outputDir, ".."),
    sample_ms: 1_000,
    agent_workflow_id: "workspace-build",
    agent_improvement_scope: {
      source_root: targetRoot,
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
    output_dir: outputDir,
    repo_dir: targetRoot,
    samples: 3,
    steps: 3,
    measurements: 3,
    resource_samples: 3,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [
      {
        id: "memory.rss-growth",
        severity: "warning",
        title: "RSS grew by 572.2 MB for electron-pressure",
        detail: "Process-tree RSS increased beyond the configured growth threshold during the run.",
        evidence: { delta_rss_bytes: 600_000_000, peak_rss_bytes: 800_000_000 },
      },
    ],
    heap_snapshots: [],
  }
  await writeFile(
    join(outputDir, "manifest.json"),
    JSON.stringify({
      id: "run-1",
      started_at: summary.started_at,
      cwd: targetRoot,
      repo_dir: targetRoot,
      output_dir: outputDir,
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
  await writeFile(join(outputDir, "summary.json"), JSON.stringify(summary))
  await writeFile(join(outputDir, "evidence.jsonl"), "")
  await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
}

function attempt(id: string, findingID: string, status: AgentRepairAttempt["status"]): AgentRepairAttempt {
  return {
    id,
    status,
    agent: { id: "opencode-local", kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
    finding_id: findingID,
    heuristic_id: `${findingID}-heuristic`,
    playbook_id: `${findingID}-playbook`,
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: true },
      { name: "test", passed: true },
      { name: "verify", passed: true },
    ],
    changed_files: ["packages/runner/src/summary.ts"],
    verification: { passed: true, metric: "duration_ms", before: 100, after: 80 },
    rejection_reasons: [],
    learning_observation: {
      id: `${id}-learning`,
      time: "2026-06-15T00:00:00.000Z",
      pack_id: "golden-corpus",
      pack_version: "1.0.0",
      finding_id: findingID,
      heuristic_id: `${findingID}-heuristic`,
      playbook_id: `${findingID}-playbook`,
      actor: "agent",
      outcome: status,
      verification_workload: "phase5-golden-corpus",
      metric: "duration_ms",
      before: 100,
      after: 80,
    },
  }
}
