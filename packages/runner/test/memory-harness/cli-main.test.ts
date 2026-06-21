import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { printSummary, runCli, runConfigured, runConfiguredResult } from "../../src/cli/main"
import { defaultConfig, type HarnessConfig } from "../../src/core/config"
import { type RunSummary } from "../../src/core/run"
import { runAssessmentDefinitions } from "../../src/contracts/index.ts"
import { createDiagnosisArtifact } from "../../src/contracts/diagnosis.ts"
import {
  createAgentCapabilityManifest,
  createAgentInterfaceToolContract,
  createTelemetryEnvelope,
  dogfoodKnowledgePack,
  redactTelemetryEnvelope,
} from "../../src/modules/agent-mode/PublicAPI"
import { FEATURE_LAYERS, featureSlices } from "../../src/modules/slice-registry"

const repoRoot = join(import.meta.dir, "..", "..", "..", "..")

describe("memory harness CLI main", () => {
  test("prints the output directory, peak RSS, and finding severity", () => {
    const lines: string[] = []

    printSummary(
      {
        run_id: "run-1",
        workload: "serve-sse",
        started_at: "2026-01-01T00:00:00.000Z",
        finished_at: "2026-01-01T00:01:00.000Z",
        output_dir: "tmp/memory-harness/run-1",
        repo_dir: "tmp/memory-harness/run-1/repo",
        samples: 2,
        steps: 1,
        measurements: 0,
        resource_samples: 0,
        native_artifacts: 0,
        snapshot_triggers: 0,
        peak_rss_bytes: 1024,
        findings: [
          { id: "native.tool-unavailable", severity: "info", title: "Tool unavailable", detail: "missing" },
          { id: "memory.rss-growth", severity: "critical", title: "RSS grew", detail: "large growth" },
        ],
        heap_snapshots: [],
      } satisfies RunSummary,
      (line) => lines.push(line),
    )

    expect(lines).toEqual([
      "memory harness complete: tmp/memory-harness/run-1",
      "peak RSS: 1024",
      "findings: 2 (highest: critical)",
    ])
  })

  test("prints zero findings without a highest severity", () => {
    const lines: string[] = []

    printSummary(
      {
        run_id: "run-1",
        workload: "serve-sse",
        started_at: "2026-01-01T00:00:00.000Z",
        finished_at: "2026-01-01T00:01:00.000Z",
        output_dir: "tmp/memory-harness/run-1",
        repo_dir: "tmp/memory-harness/run-1/repo",
        samples: 0,
        steps: 1,
        measurements: 0,
        resource_samples: 0,
        native_artifacts: 0,
        snapshot_triggers: 0,
        findings: [],
        heap_snapshots: [],
      } satisfies RunSummary,
      (line) => lines.push(line),
    )

    expect(lines.at(-1)).toBe("findings: 0")
  })

  test("runs suite cases sequentially and prints each case summary", async () => {
    const lines: string[] = []
    const labels: Array<string | undefined> = []

    await runConfigured(
      { ...defaultConfig(), suite: "ring1-file-ladder", suite_repeat: 1, port: 5200 },
      {
        run: async (config) => {
          labels.push(config.version_label)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    expect(labels).toEqual(["ring1-file-ladder-steps-50-run-1", "ring1-file-ladder-steps-100-run-1"])
    expect(lines).toEqual([
      "memory harness suite: ring1-file-ladder (2 runs)",
      "memory harness suite case 1/2: ring1-file-ladder-steps-50-run-1",
      "memory harness complete: out-ring1-file-ladder-steps-50-run-1",
      "peak RSS: n/a",
      "findings: 0",
      "memory harness suite case 2/2: ring1-file-ladder-steps-100-run-1",
      "memory harness complete: out-ring1-file-ladder-steps-100-run-1",
      "peak RSS: n/a",
      "findings: 0",
    ])
  })

  test("routes single headless runs through the runner API", async () => {
    const lines: string[] = []
    const configs: HarnessConfig[] = []

    const summaries = await runConfigured(
      { ...defaultConfig(), workload: "electron-pressure", mode: "combined" },
      {
        run: async (config) => {
          configs.push(config)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    expect(configs).toEqual([expect.objectContaining({ workload: "electron-pressure", mode: "combined" })])
    expect(summaries.map((summary) => summary.workload)).toEqual(["electron-pressure"])
    expect(lines).toEqual(["memory harness complete: out-electron-pressure", "peak RSS: n/a", "findings: 0"])
  })

  test("returns a regression exit code when CI regression gate fails", async () => {
    const lines: string[] = []
    const result = await runConfiguredResult(
      { ...defaultConfig(), cache_mode: "regression", ci_regression: "fail", version_label: "diff-snapshot" },
      {
        run: async (config) =>
          summaryFor(config, {
            baseline_comparison: {
              source_run_id: "baseline",
              source_output_dir: "/runs/baseline",
              current_run_id: "current",
              highest_status: "regressed",
              metrics: [
                {
                  label: "harness",
                  metric: "memory.delta_rss_bytes",
                  baseline: 100,
                  current: 175,
                  delta: 75,
                  ratio: 1.75,
                  direction: "lower-is-better",
                  status: "regressed",
                },
              ],
            },
          }),
      },
      (line) => lines.push(line),
    )

    expect(result.exit_code).toBe(3)
    expect(result.ci_regression).toMatchObject({
      status: "failed",
      reasons: ["diff-snapshot regressed against baseline"],
    })
    expect(lines).toContain("ci regression: failed (exit 3)")
    expect(lines).toContain("ci regression reason: diff-snapshot regressed against baseline")
    expect(lines).toContain(
      "ci regression metric: diff-snapshot harness memory.delta_rss_bytes baseline=100 current=175 delta=75 ratio=1.75",
    )
  })

  test("does not run the CI regression gate by default", async () => {
    const lines: string[] = []
    const result = await runConfiguredResult(
      defaultConfig(),
      {
        run: async (config) => summaryFor(config),
      },
      (line) => lines.push(line),
    )

    expect(result.exit_code).toBe(0)
    expect(result.ci_regression).toBeUndefined()
    expect(lines.some((line) => line.startsWith("ci regression:"))).toBe(false)
  })

  test("prints the agent capability manifest without starting a run", async () => {
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    await runCli(
      ["agent", "manifest"],
      {
        run: async (config) => {
          runs.push(config)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    const manifest = JSON.parse(lines.join("\n"))
    expect(runs).toEqual([])
    expect(manifest.product).toBe("performance-lab")
    expect(manifest.readiness.controlled_self_dogfood).toBe(true)
    expect(manifest.readiness.autonomous_repair_default).toBe(false)
  })

  test("prints agent optimization modes without starting a run", async () => {
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    await runCli(
      ["agent", "modes"],
      {
        run: async (config) => {
          runs.push(config)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    const modes = JSON.parse(lines.join("\n"))
    expect(runs).toEqual([])
    expect(modes.map((mode: { id: string }) => mode.id)).toEqual(["probe", "trace", "repair"])
    expect(modes.find((mode: { id: string }) => mode.id === "probe")).toMatchObject({
      name: "Probe Mode",
      source_requirement: "none",
      mutation_policy: "no-source-mutation",
    })
    expect(modes.find((mode: { id: string }) => mode.id === "repair")).toMatchObject({
      name: "Repair Mode",
      reference_sources: {
        status: "supported-read-only",
        mutation_policy: "do-not-edit-or-import-reference-source",
      },
    })
  })

  test("builds repair context from read-only reference sources without starting a run", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-repair-context-"))
    const requestPath = join(root, "repair-context.json")
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await mkdir(join(root, "refs", "effect", "src"), { recursive: true })
      await mkdir(join(root, "refs", "effect", "test"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        join(root, "refs", "effect", "src", "Schema.ts"),
        [
          "export const decodeUnknownSync = (schema: unknown, input: unknown) => input",
          "export const encodeSync = (schema: unknown, input: unknown) => input",
        ].join("\n"),
      )
      await writeFile(
        join(root, "refs", "effect", "test", "Schema.test.ts"),
        [
          "import { decodeUnknownSync } from '../src/Schema'",
          "test('decodes schema input', () => decodeUnknownSync({}, { id: 1 }))",
        ].join("\n"),
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          repair: {
            task_id: "schema-decode-repair",
            topic: "Effect Schema decode",
            allowed_paths: ["src/app.ts"],
          },
          reference_sources: [
            {
              id: "effect",
              path: "refs/effect",
              purpose: "Effect Schema idioms",
              include_extensions: [".ts"],
            },
          ],
        }),
      )

      await runCli(
        ["agent", "repair-context", requestPath],
        {
          run: async (config) => {
            runs.push(config)
            return summaryFor(config)
          },
        },
        (line) => lines.push(line),
      )

      const context = JSON.parse(lines.join("\n"))
      expect(runs).toEqual([])
      expect(context).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "repair-reference-context",
        mode: "repair",
        status: "ready",
        safety: {
          source_mutation: false,
          provider_execution: false,
          reference_sources_read_only: true,
          reference_import_policy: "do-not-import-from-reference-source",
        },
        repair: {
          task_id: "schema-decode-repair",
          topic: "Effect Schema decode",
          allowed_paths: ["src/app.ts"],
        },
        reference_sources: [
          expect.objectContaining({
            id: "effect",
            path: "refs/effect",
            status: "read-only",
            files_selected: 2,
          }),
        ],
      })
      expect(context.pattern_artifacts[0]).toMatchObject({
        id: "effect-effect-schema-decode-patterns",
        source_id: "effect",
        suggested_path: "agent-patterns/effect-effect-schema-decode-patterns.md",
        evidence_refs: expect.arrayContaining(["refs/effect/src/Schema.ts:1", "refs/effect/test/Schema.test.ts:2"]),
        observations: expect.arrayContaining(["shows exported API/module shape", "uses executable tests as examples"]),
      })
      expect(context.pattern_artifacts[0].excerpts.map((excerpt: { path: string }) => excerpt.path)).toContain(
        "refs/effect/src/Schema.ts",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans pinned GitHub and local reference source acquisition without network or repair execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-source-plan-"))
    const requestPath = join(root, "source-plan.json")
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await mkdir(join(root, "refs", "tanstack-ai"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(join(root, "refs", "tanstack-ai", "README.md"), "# TanStack AI\n")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          materialization_root: "refs",
          repair: {
            task_id: "agent-native-cache-repair",
            topic: "agent-native source acquisition",
            allowed_paths: ["src/app.ts"],
          },
          sources: [
            {
              id: "effect",
              kind: "github",
              owner: "Effect-TS",
              repo: "effect",
              ref: "main",
              commit: "0123456789abcdef0123456789abcdef01234567",
              purpose: "Effect idioms for bounded async orchestration",
              include_extensions: [".ts"],
              fallbacks: {
                mcp_documentation: [
                  {
                    server: "effect-docs",
                    resource_uri: "effect://docs/schema",
                  },
                ],
                documentation: [
                  {
                    title: "Effect Schema docs",
                    url: "https://effect.website/docs/schema/introduction/",
                  },
                ],
              },
            },
            {
              id: "tanstack-ai",
              kind: "local",
              path: "refs/tanstack-ai",
              purpose: "Existing local reference source",
              include_extensions: [".md"],
            },
          ],
        }),
      )

      await runCli(
        ["agent", "source-plan", "--dry-run", requestPath],
        {
          run: async (config) => {
            runs.push(config)
            return summaryFor(config)
          },
        },
        (line) => lines.push(line),
      )

      const plan = JSON.parse(lines.join("\n"))
      expect(runs).toEqual([])
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "reference-source-acquisition-plan",
        mode: "repair",
        status: "ready",
        safety: {
          dry_run: true,
          network_execution: false,
          source_mutation: false,
          provider_execution: false,
          target_execution: false,
          telemetry_export: false,
          reference_sources_read_only: true,
        },
        acquisition_policy: {
          requires_explicit_pins: true,
          default_materialization_root: "refs",
          materialization_strategy: "pinned-reference-cache",
          retention_policy: {
            default_mode: "keep-between-runs",
            requested_mode: "keep-between-runs",
            cleanup_is_opt_in: true,
            force_cleanup_requires_explicit_request: true,
            local_sources_owned_by_performance_lab: false,
          },
        },
        context_resolution_policy: {
          strategy: "combine-available-evidence",
          preferred_order: ["source-code", "mcp-documentation", "documentation", "detective-work"],
          combines_available_layers: true,
          source_code_requires_pins: true,
          automatic_network_discovery: false,
          documentation_fallbacks_require_declaration: true,
          detective_work_when_context_missing: true,
          detective_work_requires_explicit_execution: true,
        },
      })
      const effectSource = plan.sources.find((source: { id: string }) => source.id === "effect")
      const tanstackSource = plan.sources.find((source: { id: string }) => source.id === "tanstack-ai")
      expect(effectSource).toMatchObject({
        id: "effect",
        kind: "github",
        status: "ready-to-acquire",
        materialize_path: "refs/effect",
        retention: {
          mode: "keep-between-runs",
          owned_by_performance_lab: true,
          cleanup_planned: false,
          force_cleanup: false,
        },
        provenance: {
          url: "https://github.com/Effect-TS/effect",
          ref: "main",
          commit: "0123456789abcdef0123456789abcdef01234567",
          trust: "external-reference",
        },
      })
      expect(effectSource.context_options).toEqual([
        {
          order: 1,
          kind: "source-code",
          status: "ready-to-acquire",
          reason: "pinned source acquisition plan is available",
        },
        {
          order: 2,
          kind: "mcp-documentation",
          status: "declared-context",
          server: "effect-docs",
          resource_uri: "effect://docs/schema",
        },
        {
          order: 3,
          kind: "documentation",
          status: "declared-context",
          title: "Effect Schema docs",
          url: "https://effect.website/docs/schema/introduction/",
        },
      ])
      expect(
        effectSource.acquisition_steps.map((step: { tool: string; argv: string[] }) => ({
          tool: step.tool,
          argv: step.argv,
        })),
      ).toEqual([
        {
          tool: "git",
          argv: [
            "git",
            "clone",
            "--filter=blob:none",
            "https://github.com/Effect-TS/effect.git",
            join(root, "refs", "effect"),
          ],
        },
        {
          tool: "git",
          argv: ["git", "-C", join(root, "refs", "effect"), "checkout", "0123456789abcdef0123456789abcdef01234567"],
        },
      ])
      expect(tanstackSource).toMatchObject({
        id: "tanstack-ai",
        kind: "local",
        status: "available",
        materialize_path: "refs/tanstack-ai",
        acquisition_steps: [],
        retention: {
          mode: "keep-between-runs",
          owned_by_performance_lab: false,
          cleanup_planned: false,
          force_cleanup: false,
        },
      })
      expect(plan.cleanup_steps).toEqual([])
      expect(plan.repair_context_request).toEqual({
        schema_version: 1,
        worktree_root: root,
        repair: {
          task_id: "agent-native-cache-repair",
          topic: "agent-native source acquisition",
          allowed_paths: ["src/app.ts"],
        },
        reference_sources: [
          {
            id: "effect",
            path: "refs/effect",
            purpose: "Effect idioms for bounded async orchestration",
            include_extensions: [".ts"],
          },
          {
            id: "tanstack-ai",
            path: "refs/tanstack-ai",
            purpose: "Existing local reference source",
            include_extensions: [".md"],
          },
        ],
      })
      expect(plan.next_commands).toEqual([
        ["performance-lab", "agent", "repair-context", "<repair-context-request-json-file>"],
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans bounded detective work when source and documentation context are unavailable", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-source-plan-detective-"))
    const requestPath = join(root, "source-plan-detective.json")
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          repair: {
            topic: "closed SDK API behavior",
            allowed_paths: ["src/app.ts"],
          },
          sources: [],
          detective_work: {
            id: "closed-sdk",
            package: "@vendor/closed-sdk",
            language: "javascript",
            runtime: "node",
          },
        }),
      )

      await runCli(
        ["agent", "source-plan", "--dry-run", requestPath],
        {
          run: async (config) => {
            runs.push(config)
            return summaryFor(config)
          },
        },
        (line) => lines.push(line),
      )

      const plan = JSON.parse(lines.join("\n"))
      expect(runs).toEqual([])
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "reference-source-acquisition-plan",
        status: "ready",
        safety: {
          dry_run: true,
          network_execution: false,
          target_execution: false,
          provider_execution: false,
          telemetry_export: false,
        },
        context_resolution_policy: {
          strategy: "combine-available-evidence",
          combines_available_layers: true,
          detective_work_when_context_missing: true,
          detective_work_requires_explicit_execution: true,
        },
        sources: [],
        cleanup_steps: [],
        repair_context_request: {
          schema_version: 1,
          worktree_root: root,
          repair: {
            topic: "closed SDK API behavior",
            allowed_paths: ["src/app.ts"],
          },
          reference_sources: [],
        },
        next_commands: [],
      })
      expect(plan.detective_work).toMatchObject({
        status: "planned",
        target: {
          id: "closed-sdk",
          package: "@vendor/closed-sdk",
          language: "javascript",
          runtime: "node",
        },
        safety: {
          dry_run: true,
          execution: false,
          network_search: false,
          debugger_attach: false,
          binary_decompilation: false,
          requires_explicit_followup: true,
        },
      })
      expect(plan.detective_work.evidence_layers.map((layer: { id: string }) => layer.id)).toEqual([
        "runtime-introspection",
        "implementation-examples",
        "execution-tracing",
        "diagnostic-probes",
        "binary-inspection",
      ])
      expect(plan.detective_work.evidence_layers[0].techniques).toEqual(
        expect.arrayContaining(["Object.keys", "Reflect.ownKeys", "Object.getOwnPropertyNames"]),
      )
      expect(plan.detective_work.evidence_layers[3].guardrails).toContain(
        "record observed inputs, outputs, timing, errors, and side effects before proposing repairs",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans reference source cleanup only when explicitly requested", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-source-plan-cleanup-"))
    const requestPath = join(root, "source-plan-cleanup.json")
    const lines: string[] = []

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          materialization_root: "refs",
          retention: { mode: "force-clean-before-acquire" },
          repair: {
            topic: "agent-native source acquisition cleanup",
            allowed_paths: ["src/app.ts"],
          },
          sources: [
            {
              id: "effect",
              kind: "github",
              owner: "Effect-TS",
              repo: "effect",
              ref: "main",
              commit: "0123456789abcdef0123456789abcdef01234567",
            },
          ],
        }),
      )

      await runCli(["agent", "source-plan", "--dry-run", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan.acquisition_policy.retention_policy).toMatchObject({
        default_mode: "keep-between-runs",
        requested_mode: "force-clean-before-acquire",
        cleanup_is_opt_in: true,
        force_cleanup_requires_explicit_request: true,
      })
      expect(plan.sources[0]).toMatchObject({
        id: "effect",
        retention: {
          mode: "force-clean-before-acquire",
          owned_by_performance_lab: true,
          cleanup_planned: true,
          force_cleanup: true,
        },
      })
      expect(plan.cleanup_steps).toEqual([
        {
          tool: "filesystem",
          action: "remove-tree",
          path: "refs/effect",
          absolute_path: join(root, "refs", "effect"),
          timing: "before-acquire",
          force: true,
          reason: "explicit force-clean-before-acquire requested for a Performance Lab materialized reference source",
        },
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects unpinned GitHub reference source acquisition plans", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-source-plan-unpinned-"))
    const requestPath = join(root, "source-plan.json")

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          repair: {
            topic: "agent-native source acquisition",
            allowed_paths: ["src/app.ts"],
          },
          sources: [
            {
              id: "effect",
              kind: "github",
              owner: "Effect-TS",
              repo: "effect",
              ref: "main",
            },
          ],
        }),
      )

      await expect(runCli(["agent", "source-plan", "--dry-run", requestPath])).rejects.toThrow(
        "source acquisition sources[0].commit is required for github sources",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects repair reference sources that overlap target code", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-repair-context-overlap-"))
    const requestPath = join(root, "repair-context.json")

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          worktree_root: root,
          repair: {
            topic: "local app patterns",
            allowed_paths: ["src/app.ts"],
          },
          reference_sources: [{ id: "app-source", path: "src" }],
        }),
      )

      await expect(runCli(["agent", "repair-context", requestPath])).rejects.toThrow(
        "repair context reference_sources[0].path overlaps repair.allowed_paths",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not let a support catalog smuggle the local JSON gateway into real provider support", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-"))
    const catalogPath = join(root, "agent-adapter-support.json")
    const lines: string[] = []

    try {
      await writeFile(
        catalogPath,
        JSON.stringify({
          schema_version: 1,
          supported_real_provider_adapters: [
            "opencode-local",
            "local-json-tool-gateway",
            "local-mcp-stdio-server",
            "performance-lab-mcp-server",
            "cloudflare-code-mode-mcp",
            "tanstack-code-mode-skills",
            "blended-mcp-code-mode-skills",
            "direct-mcp",
            "code-mode",
            "hybrid",
          ],
        }),
      )

      await runCli(["agent", "manifest", "--support-catalog", catalogPath], undefined, (line) => lines.push(line))

      const manifest = JSON.parse(lines.join("\n"))
      expect(manifest.agent_interfaces.local_json_tool_gateway).toBe("experimental")
      expect(manifest.agent_interfaces.real_protocol_support).toBe(true)
      expect(manifest.adapter_support.real_provider_adapters).toEqual([])
      expect(manifest.readiness.missing_for_autonomous).toEqual([
        "supported-real-provider-adapter",
        "golden-corpus-adapter-scorecard",
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints the autonomous release gate without enabling repair", async () => {
    const lines: string[] = []

    await runCli(["agent", "release-gate"], undefined, (line) => lines.push(line))

    const gate = JSON.parse(lines.join("\n"))
    expect(gate).toMatchObject({
      status: "blocked",
      labels: {
        agent_first: true,
        controlled_self_dogfood: true,
        supported_autonomous_repair: false,
      },
      missing: ["supported-real-provider-adapter", "golden-corpus-adapter-scorecard"],
      blocked_reasons: [
        "supported-real-provider-adapter",
        "golden-corpus-adapter-scorecard",
        "autonomous-repair-default-off",
      ],
      default_policy: {
        autonomous_repair_default: false,
        explicit_release_required: true,
      },
      real_provider_adapters: [],
      supported_adapters: [],
    })
  })

  test("prints a passing agent preflight report for this repository", async () => {
    const lines: string[] = []

    await runCli(["agent", "preflight", repoRoot], undefined, (line) => lines.push(line))

    const report = JSON.parse(lines.join("\n"))
    expect(report.status).toBe("pass")
    expect(report.checks).toContainEqual(
      expect.objectContaining({
        id: "manifest-sync",
        status: "pass",
      }),
    )
    expect(report.checks).toContainEqual(
      expect.objectContaining({
        id: "autonomous-gates",
        status: "pass",
      }),
    )
    expect(report.checks).toContainEqual(
      expect.objectContaining({
        id: "module-boundaries",
        status: "pass",
      }),
    )
    expect(report.next_required_for_autonomous).not.toContain("source-control-handoff-enforcement")
    expect(report.next_required_for_autonomous).toEqual([
      "supported-real-provider-adapter",
      "golden-corpus-adapter-scorecard",
    ])
  })

  test("agent preflight fails when module boundary checks fail", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-preflight-modules-"))
    const lines: string[] = []

    try {
      await writeWellKnownAgentManifest(root)
      await writeFile(join(root, "AGENTS.md"), agentGuide())
      await createMinimalModuleTree(root)
      await writeFile(
        join(root, "packages", "runner", "src", "modules", "agent-mode", "Domain", "bad-domain.ts"),
        `import { runAgentRepairAttempt } from "../Application/repair-loop.ts"\nexport const leak = runAgentRepairAttempt\n`,
      )

      await runCli(["agent", "preflight", root], undefined, (line) => lines.push(line))

      const report = JSON.parse(lines.join("\n"))
      expect(report.status).toBe("fail")
      expect(report.checks).toContainEqual(
        expect.objectContaining({
          id: "module-boundaries",
          status: "fail",
          detail:
            "Module checks failed: agent-mode/Domain/bad-domain.ts imports ../Application/repair-loop.ts (Domain may only import its own Domain layer)",
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints agent task artifacts and a repair-state summary", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-cli-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(
        join(outputDir, "agent-tasks.jsonl"),
        `${JSON.stringify({
          finding_id: "memory.rss-growth",
          evidence_paths: [join(outputDir, "evidence.jsonl")],
          allowed_paths: ["packages/runner/src"],
          required_tests: ["bun test packages/runner/test/agent-mode.test.ts"],
          commands: ["bun run verify"],
          command_policy: {
            schema_version: 1,
            id: "policy-memory-rss-growth",
            default_action: "deny",
            allowed_paths: ["packages/runner/src"],
            allowed_commands: [
              {
                argv_prefix: ["bun", "run", "verify"],
                cwd: "repo-root",
                purpose: "verify",
                output: "summary-and-artifact",
              },
            ],
            blocked_commands: [],
            env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
            network: { mode: "local-loopback-only", allowlist: [] },
            timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
            destructive_operations: "harness-owned-output-only",
          },
          verification_workload: "electron-pressure",
          success_threshold: { metric: "delta_rss_bytes", max: 80 },
          rollback: ["verification regression"],
          process: ["characterize", "patch", "test", "verify"],
        })}\n`,
      )
      await writeFile(
        join(outputDir, "agent-attempts.jsonl"),
        `${JSON.stringify(externalAttempt("attempt-1", "accepted"))}\n${JSON.stringify(externalAttempt("attempt-2", "rejected"))}\n`,
      )
      await writeFile(
        join(outputDir, "agent-patch-rejections.jsonl"),
        `${JSON.stringify({
          id: "attempt-2-patch-rejection",
          time: "2026-06-13T00:00:00.000Z",
          attempt_id: "attempt-2",
          status: "rejected",
          stage: "patch-application",
          agent: { id: "external-agent", kind: "custom", name: "External agent", surface: "local-cli" },
          finding_id: "summary-alias-regression",
          heuristic_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
          reasons: ["externally supplied attempt"],
          changed_files: [],
          declared_changed_files: [],
          allowed_paths: ["packages/runner/src"],
          rollback: ["verification regression"],
        })}\n`,
      )
      await writeFile(
        join(outputDir, "agent-rollbacks.jsonl"),
        `${JSON.stringify({
          id: "attempt-2-rollback",
          time: "2026-06-13T00:00:00.000Z",
          attempt_id: "attempt-2",
          trigger: "patch-rejected",
          rollback_required: false,
          agent: { id: "external-agent", kind: "custom", name: "External agent", surface: "local-cli" },
          finding_id: "summary-alias-regression",
          heuristic_id: "summary-label-alias-regression",
          playbook_id: "preserve-label-aliases-with-collision-tests",
          reasons: ["externally supplied attempt"],
          changed_files: [],
          allowed_paths: ["packages/runner/src"],
          rollback: ["verification regression"],
        })}\n`,
      )
      await writeFile(join(outputDir, "model-evaluations.jsonl"), "")

      await runCli(["agent", "tasks", outputDir], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual([
        expect.objectContaining({
          finding_id: "memory.rss-growth",
          process: ["characterize", "patch", "test", "verify"],
        }),
      ])

      lines.length = 0
      await runCli(["agent", "summary", outputDir], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        output_dir: outputDir,
        agent_tasks: 1,
        agent_attempts: { total: 2, accepted: 1, rejected: 1, inconclusive: 0 },
        agent_patch_rejections: 1,
        agent_rollbacks: 1,
        model_evaluations: 0,
      })

      const externalAttemptPath = join(root, "external-attempt.json")
      await writeFile(externalAttemptPath, JSON.stringify(externalAttempt("attempt-3", "inconclusive")))

      lines.length = 0
      await runCli(["agent", "append-attempt", outputDir, externalAttemptPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        id: "attempt-3",
      })

      lines.length = 0
      await runCli(["agent", "attempts", outputDir], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n")).map((attempt: { id: string }) => attempt.id)).toEqual([
        "attempt-1",
        "attempt-2",
        "attempt-3",
      ])

      lines.length = 0
      await runCli(["agent", "patch-rejections", outputDir], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n")).map((rejection: { id: string }) => rejection.id)).toEqual([
        "attempt-2-patch-rejection",
      ])

      lines.length = 0
      await runCli(["agent", "rollbacks", outputDir], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n")).map((rollback: { trigger: string }) => rollback.trigger)).toEqual([
        "patch-rejected",
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints the protocol-neutral local agent tool contract", async () => {
    const lines: string[] = []

    await runCli(["agent", "tools"], undefined, (line) => lines.push(line))

    const contract = JSON.parse(lines.join("\n"))
    expect(contract).toEqual(createAgentInterfaceToolContract())
    expect(contract.tools.map((tool: { name: string }) => tool.name)).toContain("listReadableArtifacts")
    expect(contract.tools.map((tool: { name: string }) => tool.name)).toContain("readRunContext")
    expect(contract.tools).toContainEqual(
      expect.objectContaining({
        name: "appendAgentAttempt",
        mode: "append-only",
        mutation_scope: "append-agent-attempt",
      }),
    )
    expect(
      contract.tools.find((tool: { mutation_scope: string }) => tool.mutation_scope === "write-source"),
    ).toBeUndefined()
  })

  test("prints the supported read-only MCP server descriptor without starting a run", async () => {
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    await runCli(
      ["agent", "mcp-server", "--describe"],
      {
        run: async (config) => {
          runs.push(config)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    const descriptor = JSON.parse(lines.join("\n"))
    expect(runs).toEqual([])
    expect(descriptor).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      status: "supported-read-only",
      transport: "stdio-jsonrpc",
      protocol: {
        id: "mcp",
        version: "2025-06-18",
      },
      real_protocol_support: true,
      safety: {
        append_mode_tools_enabled: false,
        run_mode_tools_enabled: false,
      },
    })
    expect(descriptor.tools.map((tool: { name: string }) => tool.name)).toContain("readEvidence")
    expect(descriptor.tools.find((tool: { name: string }) => tool.name === "readEvidence")?.inputSchema).toMatchObject({
      type: "object",
      required: ["output_dir"],
    })
    expect(descriptor.tools.map((tool: { name: string }) => tool.name)).not.toContain("appendAgentAttempt")
    expect(descriptor.resources.map((resource: { uri: string }) => resource.uri)).toContain("performance-lab://tools")
    expect(descriptor.resource_templates.map((template: { uriTemplate: string }) => template.uriTemplate)).toContain(
      "performance-lab://session{?output_dir}",
    )
  })

  test("handles one MCP JSON-RPC request from a file without starting a run", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-mcp-cli-"))
    const requestPath = join(root, "mcp-request.json")
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    try {
      await writeFile(requestPath, JSON.stringify({ jsonrpc: "2.0", id: "tools", method: "tools/list" }))

      await runCli(
        ["agent", "mcp-server", "--request", requestPath],
        {
          run: async (config) => {
            runs.push(config)
            return summaryFor(config)
          },
        },
        (line) => lines.push(line),
      )

      const response = JSON.parse(lines.join("\n"))
      expect(runs).toEqual([])
      expect(response).toMatchObject({
        jsonrpc: "2.0",
        id: "tools",
      })
      expect(response.result.tools.map((tool: { name: string }) => tool.name)).toContain("listReadableArtifacts")
      expect(response.result.tools.map((tool: { name: string }) => tool.name)).not.toContain("runVerification")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs MCP conformance smoke without starting a run", async () => {
    const lines: string[] = []
    const runs: HarnessConfig[] = []

    await runCli(
      ["agent", "mcp-conformance"],
      {
        run: async (config) => {
          runs.push(config)
          return summaryFor(config)
        },
      },
      (line) => lines.push(line),
    )

    const result = JSON.parse(lines.join("\n"))
    expect(runs).toEqual([])
    expect(result).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "mcp-read-only-conformance",
      status: "pass",
      real_protocol_support: true,
    })
    expect(result.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "initialize", status: "pass" }),
        expect.objectContaining({ id: "protocol-version", status: "pass" }),
        expect.objectContaining({ id: "run-tools-disabled", status: "pass" }),
      ]),
    )
  })

  test("calls local JSON agent tools against run artifacts without exposing sensitive artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)

      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir }))
      await runCli(["agent", "call-tool", "listReadableArtifacts", requestPath], undefined, (line) => lines.push(line))
      const artifactResult = JSON.parse(lines.join("\n"))
      expect(artifactResult.output_dir).toBe(outputDir)
      expect(artifactResult.artifacts.map((artifact: { name: string }) => artifact.name)).toContain("summary.json")
      expect(artifactResult.artifacts.map((artifact: { name: string }) => artifact.name)).not.toContain(
        "heap-snapshots",
      )
      expect(
        artifactResult.artifacts.find(
          (artifact: { share_policy: string }) => artifact.share_policy === "do-not-share-by-default",
        ),
      ).toBeUndefined()

      lines.length = 0
      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir, finding_id: "summary-alias-regression" }))
      await runCli(["agent", "call-tool", "readEvidence", requestPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        output_dir: outputDir,
        evidence: [
          expect.objectContaining({
            finding_id: "summary-alias-regression",
          }),
        ],
        evidence_refs: [`${outputDir}/evidence.jsonl#summary-alias-regression`],
      })

      lines.length = 0
      await writeFile(
        requestPath,
        JSON.stringify({ output_dir: outputDir, attempt: externalAttempt("tool-attempt", "inconclusive") }),
      )
      await runCli(["agent", "call-tool", "appendAgentAttempt", requestPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        attempt_id: "tool-attempt",
      })
      const attemptsAfterValidAppend = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      expect(
        attemptsAfterValidAppend
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line).id),
      ).toEqual(["existing-attempt", "tool-attempt"])

      await writeFile(
        requestPath,
        JSON.stringify({ output_dir: outputDir, attempt: { id: "bad", status: "accepted" } }),
      )
      await expect(runCli(["agent", "call-tool", "appendAgentAttempt", requestPath])).rejects.toThrow(
        "invalid agent repair attempt",
      )
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsAfterValidAppend)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("calls local JSON agent tool scripts for code-mode style replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-script-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          output_dir: outputDir,
          max_mutation_scope: "read-only",
          calls: [
            { id: "context", name: "readRunContext" },
            { id: "evidence", name: "readEvidence", request: { finding_id: "summary-alias-regression" } },
            { id: "baseline", name: "compareBaseline" },
          ],
        }),
      )

      await runCli(["agent", "call-tools", requestPath], undefined, (line) => lines.push(line))

      const result = JSON.parse(lines.join("\n"))
      expect(result).toMatchObject({
        schema_version: 1,
        output_dir: outputDir,
        real_protocol_support: false,
        max_mutation_scope: "read-only",
        calls: [
          {
            id: "context",
            name: "readRunContext",
            mode: "read-only",
            status: "pass",
            result: {
              assessments: {
                purpose: "run-assessments",
                entries: expect.arrayContaining([expect.objectContaining({ id: "resources", status: "supported" })]),
              },
            },
          },
          {
            id: "evidence",
            name: "readEvidence",
            mode: "read-only",
            status: "pass",
            result: {
              evidence: [expect.objectContaining({ finding_id: "summary-alias-regression" })],
              evidence_refs: [`${outputDir}/evidence.jsonl#summary-alias-regression`],
            },
          },
          {
            id: "baseline",
            name: "compareBaseline",
            mode: "read-only",
            status: "pass",
          },
        ],
      })
      expect(result.metrics.tool_calls).toBe(3)
      expect(result.metrics.response_bytes).toBeGreaterThan(0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("orients an external agent with one read-only structured starting point", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-orient-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")

      await runCli(["agent", "orient", outputDir], undefined, (line) => lines.push(line))

      const orientation = JSON.parse(lines.join("\n"))
      expect(orientation).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-orientation",
        output_dir: outputDir,
        status: "ready-for-controlled-self-dogfood",
        safety: {
          controlled_self_dogfood: true,
          autonomous_repair_default: false,
          real_protocol_support: true,
          local_json_tool_gateway: "experimental",
          run_mode_tools_enabled_in_gateway: false,
          max_recommended_mutation_scope: "read-only",
        },
        run: {
          run_id: "tool-gateway-run",
          workload: "opencode-memory-harness",
          findings: { total: 1, highest_severity: "critical" },
          baseline_status: "regressed",
        },
        current_state: {
          evidence_records: 2,
          agent_tasks: 1,
          agent_attempts: { total: 1, accepted: 0, rejected: 0, inconclusive: 1 },
          model_evaluations: 1,
        },
        next_action: {
          kind: "prepare-bounded-attempt",
          finding_id: "summary-alias-regression",
          evidence_ref: `${outputDir}/evidence.jsonl#summary-alias-regression`,
          diagnosis: {
            cause_id: "summary-label-alias-regression",
            playbook_id: "preserve-label-aliases-with-collision-tests",
          },
          task: {
            allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
            required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
            verification_workload: "opencode-memory-harness",
          },
        },
      })
      expect(orientation.entrypoints.map((entry: { name: string }) => entry.name)).toEqual([
        "agent preflight",
        "agent tools",
        "agent adapter-scorecard",
        "agent mcp-server",
        "agent mcp-conformance",
        "agent protocol-conformance",
        "agent call-tools",
        "agent evaluate-interface",
        "agent run-attempt",
        "agent verify-attempt",
      ])
      expect(orientation.entrypoints.every((entry: { description?: string }) => entry.description === undefined)).toBe(
        true,
      )
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).toContain(
        "summary.json",
      )
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).toContain(
        "run-events.jsonl",
      )
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).not.toContain(
        "heap-snapshots",
      )
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).not.toContain(
        "snapshots.jsonl",
      )
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).not.toContain(
        "native-diagnostics.jsonl",
      )
      expect(
        orientation.readable_artifacts.every(
          (artifact: { description?: string }) => artifact.description === undefined,
        ),
      ).toBe(true)
      expect(orientation.suggested_tool_script).toEqual({
        schema_version: 1,
        output_dir: outputDir,
        max_mutation_scope: "read-only",
        calls: [
          { id: "run", name: "listRuns", request: {} },
          { id: "events", name: "listRunEvents", request: { limit: 20 } },
          { id: "evidence", name: "readEvidence", request: { finding_id: "summary-alias-regression" } },
          { id: "tasks", name: "listAgentTasks", request: {} },
          { id: "baseline", name: "compareBaseline", request: {} },
        ],
      })
      expect(orientation.code_mode_packet).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-code-mode-handoff",
        output_dir: outputDir,
        status: "ready",
        transport: {
          command: ["performance-lab", "agent", "call-tools", "<code-mode-script-json-file>"],
          local_json_gateway: "experimental",
          real_protocol_support: false,
        },
        token_strategy: {
          primary_goal: "minimize-prompt-tokens-with-progressive-disclosure",
          artifact_contents: "refs-first",
          max_initial_tool_calls: 5,
          max_inline_artifacts: 0,
        },
        source_context_strategy: {
          preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
          source_acquisition: "plan-only-until-explicitly-requested",
          mcp_documentation: "declared-context-only",
          documentation: "declared-context-only",
          detective_work: "planned-only-requires-explicit-followup",
        },
        recommended_profile: "local-json-code-mode",
        read_only_tool_script: orientation.suggested_tool_script,
      })
      expect(
        orientation.code_mode_packet.agent_compatibility_profiles.map((profile: { id: string }) => profile.id),
      ).toEqual([
        "local-json-code-mode",
        "mcp-read-only-client",
        "filesystem-artifact-reader",
        "stdout-json-cli",
        "low-context-summary",
      ])
      expect(
        orientation.code_mode_packet.agent_compatibility_profiles.find(
          (profile: { id: string }) => profile.id === "mcp-read-only-client",
        ),
      ).toMatchObject({
        status: "experimental",
        required_capabilities: ["MCP resources", "MCP read-only tools"],
        mutation_scope: "read-only",
      })
      expect(
        orientation.code_mode_packet.agent_compatibility_profiles.find(
          (profile: { id: string }) => profile.id === "low-context-summary",
        ),
      ).toMatchObject({
        status: "fallback",
        context_shape: "summary-plus-refs",
        token_cost: "lowest",
      })
      expect(orientation.code_mode_packet.progressive_disclosure.map((step: { id: string }) => step.id)).toEqual([
        "start-with-summary",
        "hydrate-selected-finding",
        "inspect-bounded-task",
        "compare-baseline",
        "plan-source-context",
      ])
      expect(orientation.code_mode_packet.artifact_refs.map((artifact: { name: string }) => artifact.name)).toContain(
        "evidence.jsonl",
      )
      expect(orientation.code_mode_packet.artifact_refs.map((artifact: { name: string }) => artifact.name)).toContain(
        "assessments.json",
      )
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("orients a clean run without inventing an agent repair action", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-orient-clean-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeManifestImprovementScope(outputDir, {
        source_root: repoRoot,
        allowed_paths: ["packages/runner/src"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      })
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      await writeFile(
        join(outputDir, "summary.json"),
        JSON.stringify({
          ...summary,
          findings: [],
          evidence_records: 0,
          agent_tasks: 0,
          agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
          model_evaluations: 0,
          baseline_comparison: undefined,
        }),
      )
      await writeFile(join(outputDir, "evidence.jsonl"), "")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(join(outputDir, "model-evaluations.jsonl"), "")

      await runCli(["agent", "orient", outputDir], undefined, (line) => lines.push(line))

      const orientation = JSON.parse(lines.join("\n"))
      expect(orientation.run.findings).toEqual({ total: 0, highest_severity: "none" })
      expect(orientation.run.baseline_status).toBe("not-configured")
      expect(orientation.current_state).toMatchObject({
        evidence_records: 0,
        agent_tasks: 0,
        agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
        model_evaluations: 0,
      })
      expect(orientation.next_action).toEqual({
        kind: "inspect-run-context",
        reason: "No evidence records are available yet.",
      })
      expect(orientation.suggested_tool_script).toMatchObject({
        max_mutation_scope: "read-only",
        calls: expect.arrayContaining([
          { id: "events", name: "listRunEvents", request: { limit: 20 } },
          { id: "context", name: "readRunContext", request: {} },
        ]),
      })
      expect(orientation.code_mode_packet).toMatchObject({
        status: "ready",
        read_only_tool_script: {
          calls: expect.arrayContaining([{ id: "context", name: "readRunContext", request: {} }]),
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("orients an external agent from the shared diagnosis artifact when present", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-orient-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeFile(
        join(outputDir, "diagnosis.json"),
        JSON.stringify(
          createDiagnosisArtifact({
            schema_version: 1,
            product: "performance-lab",
            purpose: "shared-diagnosis",
            generated_at: "2026-06-14T00:00:00.000Z",
            output_dir: outputDir,
            knowledge_pack: { id: "test-diagnosis-pack", version: "0.1.0" },
            policy: {
              normal_mode: "advisory-only",
              agent_mode: "explicit-agent-mode-required",
              autonomous_repair: false,
            },
            entries: [
              {
                finding_id: "summary-alias-regression",
                evidence_ref: `${outputDir}/evidence.jsonl#summary-alias-regression`,
                recommendation: "prepare-agent-plan",
                selected_cause: {
                  id: "saved-diagnosis-cause",
                  title: "Saved diagnosis cause",
                  confidence: 0.91,
                },
                selected_playbook: {
                  id: "saved-diagnosis-playbook",
                  title: "Saved diagnosis playbook",
                  confidence: 0.86,
                  risk: "low",
                  safe_for_agent: true,
                },
              },
            ],
          }),
        ),
      )

      await runCli(["agent", "orient", outputDir], undefined, (line) => lines.push(line))

      const orientation = JSON.parse(lines.join("\n"))
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).toContain(
        "diagnosis.json",
      )
      expect(orientation.next_action).toMatchObject({
        kind: "prepare-bounded-attempt",
        finding_id: "summary-alias-regression",
        evidence_ref: `${outputDir}/evidence.jsonl#summary-alias-regression`,
        diagnosis: {
          cause_id: "saved-diagnosis-cause",
          playbook_id: "saved-diagnosis-playbook",
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans the next bounded external-agent workflow from run evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-next-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-next-plan",
        output_dir: outputDir,
        status: "ready",
        autonomy: {
          autonomous_repair_enabled: false,
          real_protocol_support: false,
          execution_mode: "external-agent-handoff",
          max_mutation_scope: "source-control-gated",
        },
        selected_finding: {
          finding_id: "summary-alias-regression",
          evidence_ref: `${outputDir}/evidence.jsonl#summary-alias-regression`,
          diagnosis: {
            cause_id: "summary-label-alias-regression",
            playbook_id: "preserve-label-aliases-with-collision-tests",
          },
        },
        task: {
          process: ["characterize", "patch", "test", "verify"],
          allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
          required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
          verification_workload: "opencode-memory-harness",
          success_threshold: { metric: "failing_tests", max: 0 },
          rollback: ["restore summary aliases"],
        },
        workflow: [
          {
            id: "preflight",
            command: ["performance-lab", "agent", "preflight", "<repo-root>"],
            mode: "read-only",
          },
          {
            id: "inspect",
            command: ["performance-lab", "agent", "call-tools", "<read-only-script-json-file>"],
            mode: "read-only",
          },
          {
            id: "attempt",
            command: [
              "performance-lab",
              "agent",
              "run-attempt",
              outputDir,
              "<attempt-request-json-file>",
              "--support-catalog",
              join(outputDir, "agent-adapter-support.json"),
            ],
            mode: "run",
            requires: [
              "source_control",
              "sandbox_policy",
              "adapter",
              "scripted-or-host-allowlisted-command-adapter",
              "reviewed-support-catalog-for-command-adapter",
            ],
          },
          {
            id: "verify-record",
            command: ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
            mode: "read-only",
          },
        ],
      })
      expect(plan.task.command_policy.allowed_command_prefixes).toEqual([["bun", "run", "verify"]])
      expect(plan.provider_gate).toEqual({
        schema_version: 1,
        status: "not-evaluated",
        provider_execution: false,
        autonomous_repair_default: false,
        support_catalog: {
          path: join(outputDir, "agent-adapter-support.json"),
          required_for_supported_provider: true,
        },
        review_handoff: {
          required_after_adapter_readiness: true,
          attempt_id_sources: ["conformance_attempts[].id", "smoke_attempts[].id"],
          attempts_artifact: "agent-attempts.jsonl",
          reviews_artifact: "agent-reviews.jsonl",
          review_command: [
            "performance-lab",
            "agent",
            "review-attempt-id",
            outputDir,
            "<attempt-id>",
            "--decision",
            "<decision>",
          ],
        },
        required_before_command_provider: [
          "host must set PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST for the provider argv prefix",
          "agent run-attempt command adapters must be invoked with --support-catalog <agent-adapter-support.json>",
          "agent adapter-readiness must pass conformance plus success and failure-mode smoke",
          "support catalog conformance refs must be backed by sibling agent-attempts.jsonl",
          "support catalog smoke refs must be backed by sibling agent-attempts.jsonl",
          "support catalog conformance and smoke attempts must have accepted reviews in sibling agent-reviews.jsonl",
          "agent release-gate with the support catalog must keep autonomous repair default off",
        ],
        commands: [
          ["performance-lab", "agent", "adapter-readiness", outputDir, "<readiness-request-json-file>"],
          [
            "performance-lab",
            "agent",
            "run-attempt",
            outputDir,
            "<attempt-request-json-file>",
            "--support-catalog",
            join(outputDir, "agent-adapter-support.json"),
          ],
          ["performance-lab", "agent", "attempts", outputDir],
          ["performance-lab", "agent", "review-attempt-id", outputDir, "<attempt-id>", "--decision", "<decision>"],
          [
            "performance-lab",
            "agent",
            "release-gate",
            "--support-catalog",
            join(outputDir, "agent-adapter-support.json"),
          ],
        ],
      })
      expect(plan.characterization_gate).toEqual({
        schema_version: 1,
        status: "required-before-patch",
        purpose: "reproduce-and-scope-performance-finding",
        finding_id: "summary-alias-regression",
        metric: "failing_tests",
        minimum_repetitions: 2,
        required_artifacts: ["summary.json", "evidence.jsonl", "agent-tasks.jsonl"],
        workflow: [
          {
            id: "prepare-repeat",
            mode: "read-only",
            instruction: "Inspect the selected evidence and original run context before repeating the workload.",
          },
          {
            id: "repeat-workload",
            mode: "run",
            instruction:
              "Run the same workload or target config at least 2 times without applying patches or enabling providers.",
          },
          {
            id: "decide-stability",
            mode: "read-only",
            instruction: "Compare repeat run evidence before constructing any patch attempt request.",
          },
        ],
        decision_policy: {
          patch_allowed_only_after: "stable-characterization",
          stable_if: [
            "same finding_id appears in at least 2 runs",
            "failing_tests remains above the task success threshold",
            "dominant process/source label remains the same when present",
          ],
          inconclusive_if: [
            "finding disappears in repeat runs",
            "metric falls at or below the task success threshold before patching",
            "metric or process/source label moves between runs",
            "required repeat artifacts are missing or incomplete",
          ],
          record_unstable_as: "inconclusive-agent-attempt",
        },
      })
      expect(plan.read_only_tool_script).toEqual({
        schema_version: 1,
        output_dir: outputDir,
        max_mutation_scope: "read-only",
        calls: [
          { id: "run", name: "listRuns", request: {} },
          { id: "events", name: "listRunEvents", request: { limit: 20 } },
          { id: "evidence", name: "readEvidence", request: { finding_id: "summary-alias-regression" } },
          { id: "tasks", name: "listAgentTasks", request: {} },
          { id: "attempts", name: "listAgentAttempts", request: {} },
          { id: "baseline", name: "compareBaseline", request: {} },
        ],
      })
      expect(plan.code_mode_packet).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-code-mode-handoff",
        output_dir: outputDir,
        status: "ready",
        token_strategy: {
          artifact_contents: "refs-first",
          max_initial_tool_calls: 6,
        },
        task_context: {
          finding_id: "summary-alias-regression",
          allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
          required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
          mutation_scope: "source-control-gated-after-characterization",
        },
        recommended_profile: "local-json-code-mode",
        read_only_tool_script: plan.read_only_tool_script,
      })
      expect(plan.code_mode_packet.agent_compatibility_profiles).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "local-json-code-mode",
            status: "recommended",
            token_cost: "low",
          }),
          expect.objectContaining({
            id: "filesystem-artifact-reader",
            status: "supported",
            required_capabilities: ["local file read"],
          }),
        ]),
      )
      expect(plan.code_mode_packet.progressive_disclosure.map((step: { id: string }) => step.id)).toEqual([
        "start-with-summary",
        "hydrate-selected-finding",
        "inspect-bounded-task",
        "compare-baseline",
        "plan-source-context",
      ])
      expect(plan.code_mode_packet.artifact_refs.map((artifact: { name: string }) => artifact.name)).toContain(
        "assessments.json",
      )
      expect(plan.attempt_request_requirements).toEqual({
        schema_version: 1,
        adapter_mode: ["scripted", "command"],
        required_fields: ["evidence", "evidence_paths", "adapter", "source_control", "sandbox_policy"],
        scripted_required_fields: ["script.characterize", "script.patch", "script.test", "script.verify"],
        command_required_fields: [
          "command",
          "pre_patch_characterization",
          "run-attempt --support-catalog CLI argument",
        ],
        notes: [
          "request JSON must not authorize its own provider command",
          "command adapters require a host allowlist",
          "command adapters require a reviewed support catalog supplied as a CLI argument",
          "command adapters require stable pre-patch characterization proof",
          "pre_patch_characterization.evidence_refs must resolve to local repeat evidence records",
          "patch writes must stay inside allowed_paths",
        ],
      })
      const templatePath = join(root, "attempt-template.json")
      await writeFile(templatePath, JSON.stringify(plan.attempt_request_template))
      await expect(runCli(["agent", "run-attempt", outputDir, templatePath])).rejects.toThrow(
        "adapter_mode must be scripted or command",
      )

      const scriptedTemplatePath = join(root, "scripted-attempt-template.json")
      await writeFile(scriptedTemplatePath, JSON.stringify(plan.attempt_request_template.scripted_request))
      await expect(runCli(["agent", "run-attempt", outputDir, scriptedTemplatePath])).rejects.toThrow(
        "source_control.base.ref is required",
      )

      expect(plan.attempt_request_template).toMatchObject({
        schema_version: 1,
        status: "draft",
        local_only: true,
        share_policy: "review-before-sharing",
        placeholder_fields: [
          "adapter.id",
          "adapter.name",
          "source_control.base.ref",
          "source_control.base.commit",
          "source_control.worktree.branch",
          "command_request.pre_patch_characterization",
          "run_attempt_cli.--support-catalog",
        ],
        notes: [
          "template is not executable until placeholders are replaced",
          "request JSON must not authorize its own provider command",
          "command adapters require a host allowlist",
          "command adapters require a reviewed support catalog supplied as a CLI argument",
          "command adapters require stable pre-patch characterization proof",
          "pre_patch_characterization.evidence_refs must resolve to local repeat evidence records",
          "template is local-only and must be reviewed before sharing",
        ],
        scripted_request: {
          schema_version: 1,
          adapter_mode: "scripted",
          attempt_id: "replace-with-attempt-id",
          evidence: expect.objectContaining({ finding_id: "summary-alias-regression" }),
          evidence_paths: [join(outputDir, "evidence.jsonl")],
          adapter: {
            id: "replace-with-agent-id",
            kind: "custom",
            name: "replace-with-agent-name",
            surface: "local-cli",
          },
          source_control: {
            schema_version: 1,
            provider: "local-git",
            repository: { root: repoRoot },
            base: { ref: "", commit: "" },
            worktree: { branch: "", path: repoRoot, clean_before: true },
            patch: {
              path: "agent-attempt.patch",
              format: "unified-diff",
              changed_files: ["packages/runner/src/modules/artifact-reporting/replace-with-file"],
            },
            review_state: "not-created",
          },
          sandbox_policy: {
            schema_version: 1,
            id: "sandbox-summary-alias-regression",
            filesystem: {
              write: "allowed-paths-only",
              allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
            },
            network: { mode: "local-loopback-only", allowlist: [] },
            process: { isolated: true, max_processes: 16 },
            cleanup: "harness-owned-output-only",
          },
          script: {
            characterize: { passed: false, summary: "replace with characterized symptom and baseline" },
            patch: {
              passed: false,
              applied: false,
              changed_files: ["packages/runner/src/modules/artifact-reporting/replace-with-file"],
              summary: "replace with patch summary",
            },
            test: { passed: false, summary: "replace with required test results" },
            verify: {
              passed: false,
              metric: "failing_tests",
              after: 0,
              summary: "replace with verification results",
            },
          },
        },
        command_request: {
          schema_version: 1,
          adapter_mode: "command",
          evidence: expect.objectContaining({ finding_id: "summary-alias-regression" }),
          evidence_paths: [join(outputDir, "evidence.jsonl")],
          pre_patch_characterization: {
            schema_version: 1,
            status: "replace-after-stable-characterization",
            finding_id: "summary-alias-regression",
            metric: "failing_tests",
            repetitions: 0,
            evidence_refs: ["replace-with-repeat-evidence-ref-1", "replace-with-repeat-evidence-ref-2"],
            observed: {
              same_finding: false,
              above_success_threshold: false,
              scope_stable: false,
            },
          },
          command: {
            command: "replace-with-provider-command",
            args: [],
            cwd: repoRoot,
            timeout_ms: 120000,
          },
        },
      })
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans no repair for a clean run", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-next-clean-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      await writeFile(
        join(outputDir, "summary.json"),
        JSON.stringify({
          ...summary,
          findings: [],
          evidence_records: 0,
          agent_tasks: 0,
          agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
          model_evaluations: 0,
          baseline_comparison: undefined,
        }),
      )
      await writeFile(join(outputDir, "evidence.jsonl"), "")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(join(outputDir, "model-evaluations.jsonl"), "")

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        purpose: "agent-next-plan",
        output_dir: outputDir,
        status: "no-action",
        workflow: [
          {
            id: "inspect",
            command: ["performance-lab", "agent", "orient", outputDir],
            mode: "read-only",
          },
        ],
      })
      expect(plan.reason).toBe("No evidence records are available yet.")
      expect(plan.autonomy.autonomous_repair_enabled).toBe(false)
      expect(plan.selected_finding).toBeUndefined()
      expect(plan.task).toBeUndefined()
      expect(plan.code_mode_packet).toMatchObject({
        status: "ready",
        read_only_tool_script: {
          calls: expect.arrayContaining([{ id: "context", name: "readRunContext", request: {} }]),
        },
      })
      expect(plan.characterization_gate).toBeUndefined()
      expect(plan.attempt_request_requirements).toBeUndefined()
      expect(plan.attempt_request_template).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans the next whole-app coverage probe for a clean run with an incomplete ledger", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-next-coverage-"))
    const outputDir = join(root, "run")
    const lines: string[] = []
    const orientLines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8"))
      await writeFile(
        join(outputDir, "summary.json"),
        JSON.stringify({
          ...summary,
          findings: [],
          evidence_records: 0,
          agent_tasks: 0,
          agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
          model_evaluations: 0,
          baseline_comparison: undefined,
        }),
      )
      await writeFile(
        join(outputDir, "manifest.json"),
        JSON.stringify({
          ...manifest,
          config: {
            ...manifest.config,
            target: { id: "fixture-target-package-test" },
          },
        }),
      )
      await writeFile(join(outputDir, "evidence.jsonl"), "")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(join(outputDir, "model-evaluations.jsonl"), "")
      await writeFile(
        join(outputDir, "coverage-ledger.json"),
        JSON.stringify({
          schema_version: 1,
          status: "plan-only",
          selected_workloads: [
            {
              surface_id: "package-script:test",
              workflow_id: "package-test",
              coverage: "planned-measurement",
              runnable_without_prior_artifacts: true,
            },
            {
              surface_id: "package-script:verify",
              workflow_id: "package-verify",
              coverage: "planned-measurement",
              runnable_without_prior_artifacts: true,
            },
          ],
          skipped_surfaces: [
            {
              surface_id: "package-script:dev",
              reason: "package script name is not mapped to a profiling lane yet",
            },
          ],
          blind_spots: [
            {
              id: "runtime-source-coverage",
              status: "not-measured",
              follow_up:
                "run selected workloads, then compare loaded files, routes, spans, and source coverage where available",
            },
          ],
        }),
      )

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        purpose: "agent-next-plan",
        output_dir: outputDir,
        status: "coverage-followup",
        reason: "Whole-app coverage ledger has planned work or blind spots remaining.",
        coverage_followup: {
          schema_version: 1,
          status: "next-probe-ready",
          completed_workloads: ["package-test"],
          coverage_rollup: {
            schema_version: 1,
            status: "in-progress",
            planned_workloads: {
              total: 2,
              completed: 1,
              pending: 1,
              completion_ratio: 0.5,
            },
            skipped_surfaces: {
              total: 1,
            },
            blind_spots: {
              total: 1,
              open: 1,
            },
          },
          next_workload: {
            workflow_id: "package-verify",
            surface_id: "package-script:verify",
            reason: "planned workload has not been measured yet",
          },
          skipped_surfaces: [
            {
              surface_id: "package-script:dev",
              reason: "package script name is not mapped to a profiling lane yet",
            },
          ],
          blind_spots: [
            {
              id: "runtime-source-coverage",
              status: "not-measured",
            },
          ],
        },
        workflow: [
          {
            id: "inspect",
            command: ["performance-lab", "agent", "orient", outputDir],
            mode: "read-only",
          },
          {
            id: "run-next-probe",
            command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
            mode: "run",
            requires: ["target_config_for_package-verify", "human-explicit-execution"],
          },
        ],
      })
      expect(plan.selected_finding).toBeUndefined()
      expect(plan.task).toBeUndefined()
      expect(plan.characterization_gate).toBeUndefined()
      expect(plan.attempt_request_requirements).toBeUndefined()
      expect(plan.autonomy.autonomous_repair_enabled).toBe(false)

      await runCli(["agent", "orient", outputDir], undefined, (line) => orientLines.push(line))
      const orientation = JSON.parse(orientLines.join("\n"))
      expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).toContain(
        "coverage-ledger.json",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("blocks next-agent planning when evidence has no bounded task", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-next-no-task-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        purpose: "agent-next-plan",
        output_dir: outputDir,
        status: "blocked",
        reason: "No bounded agent task is available for summary-alias-regression.",
        selected_finding: {
          finding_id: "summary-alias-regression",
          evidence_ref: `${outputDir}/evidence.jsonl#summary-alias-regression`,
        },
        workflow: [
          {
            id: "inspect",
            command: ["performance-lab", "agent", "tasks", outputDir],
            mode: "read-only",
          },
        ],
      })
      expect(plan.task).toBeUndefined()
      expect(plan.characterization_gate).toBeUndefined()
      expect(plan.autonomy.autonomous_repair_enabled).toBe(false)
      expect(plan.attempt_request_requirements).toBeUndefined()
      expect(plan.attempt_request_template).toBeUndefined()
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("dry-runs a target improvement plan without running the target app", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-improve-target-"))
    const targetDir = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "target-config.json")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify(
          targetImproveRequest(root, {
            target: {
              cwd: targetDir,
              env_policy: {
                mode: "allowlist",
                explicit: { SECRET_TOKEN: "super-secret" },
                allowlist: ["PATH"],
              },
            },
            measurement: { output_root: outputRoot, resource_profile: { id: "low-spec-2c-8gb" } },
            improvement_scope: { source_root: targetDir },
          }),
        ),
      )

      await runCli(["agent", "improve-target", "--dry-run", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-target-improvement-plan",
        status: "ready",
        dry_run: true,
        target: {
          id: "fixture-target",
          kind: "desktop",
          cwd: targetDir,
          command: "bun",
          args_count: 2,
          env_policy: {
            mode: "allowlist",
            explicit_keys: ["SECRET_TOKEN"],
            allowlist: ["PATH"],
          },
        },
        safety: {
          no_execution: true,
          writes_files: false,
          autonomous_repair_enabled: false,
          real_protocol_support: false,
          telemetry_default: "off",
        },
        measurement_plan: {
          expected_output_root: outputRoot,
          agent_execution_command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
          command: [
            "performance-lab",
            "--workload",
            "electron-pressure",
            "--mode",
            "combined",
            "--duration-ms",
            "250",
            "--cache-mode",
            "off",
            "--output-root",
            outputRoot,
            "--repo",
            targetDir,
            "--desktop-command",
            "bun",
            "--desktop-arg",
            "run",
            "--desktop-arg",
            "dev",
            "--target-env-policy",
            "allowlist",
            "--target-env-allow",
            "PATH",
            "--resource-profile",
            "low-spec-2c-8gb",
            "--limit-cpus",
            "2",
            "--limit-memory-mb",
            "8192",
          ],
          expected_artifacts: expect.arrayContaining([
            "manifest.json",
            "summary.json",
            "evidence.jsonl",
            "agent-tasks.jsonl",
          ]),
        },
        repair_policy: {
          source_root: targetDir,
          allowed_paths: ["src"],
          resolved_allowed_paths: [join(targetDir, "src")],
          required_tests: ["bun test"],
          verification_command_prefix: ["bun", "run", "verify"],
        },
        target_support: {
          status: "supported",
          scope: "any-declared-local-command-app",
          capability: {
            descriptor_id: "target-app-local-command-process",
            compatibility_level: "black-box-command-process",
            target_interfaces: ["command-process"],
          },
          measurement: {
            black_box_supported: true,
            target_execution: "explicit-only",
            workload: "electron-pressure",
            agent_execution_command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
          },
          repair: {
            status: "available-after-run-artifacts",
            provider_execution: "policy-gated",
            autonomous_repair_enabled: false,
            allowed_paths: ["src"],
            required_tests: ["bun test"],
          },
          context_strategy: {
            preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
            source_code: {
              acquisition: "agent source-plan --dry-run",
              retention_default: "keep-between-runs",
              automatic_network_discovery: false,
            },
            detective_work: {
              status: "planned-only-requires-explicit-followup",
              techniques: [
                "runtime-introspection",
                "implementation-examples",
                "execution-tracing",
                "diagnostic-probes",
                "binary-inspection",
              ],
            },
          },
          safety: {
            target_execution: false,
            provider_execution: false,
            repair_execution: false,
            telemetry_export: false,
            autonomous_repair_enabled: false,
          },
        },
        after_run: {
          workflow: ["agent orient", "agent plan-next"],
          commands: [
            ["performance-lab", "agent", "orient", "<output-dir>"],
            ["performance-lab", "agent", "plan-next", "<output-dir>"],
          ],
        },
      })
      expect(JSON.stringify(plan)).not.toContain("super-secret")
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans an optimization campaign without running providers or repairs", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-optimize-campaign-"))
    const requestPath = join(root, "optimization-campaign.json")
    const lines: string[] = []

    try {
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          application: {
            id: "performance-lab",
            kind: "custom",
            entrypoints: ["agent run-target", "agent plan-next", "bun run verify"],
          },
          scopes: [
            {
              id: "repo",
              level: "repo",
              description: "Whole repository",
              allowed_paths: ["."],
              workloads: ["verify", "self-profile"],
              guard_workloads: ["agent-preflight"],
            },
            {
              id: "agent-flow",
              parent_id: "repo",
              level: "workload",
              description: "Agent flow",
              allowed_paths: ["packages/runner/src/cli"],
              workloads: ["agent-plan-next"],
              guard_workloads: ["verify"],
            },
          ],
          objectives: [
            { metric: "p95_ms", direction: "minimize", weight: 0.6, baseline: 1000, hard_max: 900 },
            { metric: "rss_mb", direction: "minimize", weight: 0.4, baseline: 500, hard_max: 650 },
          ],
          cache_signals: [
            {
              id: "read-run-context",
              scope_id: "agent-flow",
              operation: "read run context",
              evidence_refs: ["evidence.jsonl#read-run-context"],
              deterministic: true,
              repeated_inputs: 200,
              unique_inputs: 20,
              compute_ms_total: 900,
              mutation_rate: 0.01,
              memory_headroom_mb: 64,
              estimated_entry_bytes: 4096,
              access_pattern: "recent",
              input_fingerprint_available: true,
            },
          ],
        }),
      )

      await runCli(["agent", "optimize-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-optimization-campaign-plan",
        status: "ready",
        application: {
          id: "performance-lab",
          kind: "custom",
        },
        safety: {
          autonomous_repair_enabled: false,
          provider_execution: false,
          repair_execution: false,
        },
        zoom_ladder: [
          expect.objectContaining({ id: "repo", mode: "read-only-measure" }),
          expect.objectContaining({ id: "agent-flow", mode: "bounded-mutation-candidate" }),
        ],
        cache_recommendations: [
          expect.objectContaining({
            id: "read-run-context",
            decision: "recommend-cache",
            strategy: "bounded-lru",
          }),
        ],
        repair_handoff: {
          mode: "explicit-bounded-repair",
          provider_execution: false,
          repair_execution: false,
          task_template: {
            finding_id: "optimization-campaign:performance-lab:agent-flow",
            allowed_paths: ["packages/runner/src/cli"],
            required_tests: ["agent-plan-next", "verify"],
            verification_workload: "agent-plan-next",
            guard_workloads: ["agent-plan-next", "agent-preflight", "self-profile", "verify"],
          },
          explicit_commands: [
            ["performance-lab", "agent", "run-campaign", "--execute", "<campaign-run-json>"],
            ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
            ["performance-lab", "agent", "prepare-campaign-repair", "<output-dir>", "<campaign-request-json>"],
            ["performance-lab", "agent", "plan-next", "<output-dir>"],
            ["performance-lab", "agent", "adapter-readiness", "<output-dir>", "<readiness-request-json-file>"],
            [
              "performance-lab",
              "agent",
              "review-attempt-id",
              "<output-dir>",
              "<attempt-id>",
              "--decision",
              "<decision>",
            ],
            ["performance-lab", "agent", "release-gate", "--support-catalog", "<agent-adapter-support.json>"],
            [
              "performance-lab",
              "agent",
              "run-attempt",
              "<output-dir>",
              "<attempt-request-json-file>",
              "--support-catalog",
              "<agent-adapter-support.json>",
            ],
            ["performance-lab", "agent", "attempts", "<output-dir>"],
            ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
          ],
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans an external whole-app profiling campaign from package scripts without self-dogfood agent commands", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-whole-app-campaign-"))
    const repoRoot = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "whole-app-campaign.json")
    const lines: string[] = []

    try {
      await mkdir(repoRoot, { recursive: true })
      await writeFile(
        join(repoRoot, "package.json"),
        JSON.stringify({
          name: "fixture-target",
          scripts: {
            dev: "vite dev",
            test: "bun test",
            "test:agent-mode": "bun test packages/runner/test/agent-mode*.test.ts",
            verify: "bun run verify:full",
          },
        }),
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          repo: {
            root: repoRoot,
            allowed_paths: ["."],
          },
          output_root: outputRoot,
        }),
      )

      await runCli(["agent", "plan-whole-app-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "whole-app-profile-campaign-plan",
        status: "ready",
        application: {
          id: "fixture-target",
          kind: "custom",
        },
        safety: {
          workflow_execution: false,
          provider_execution: false,
          repair_execution: false,
          autonomous_repair_enabled: false,
          telemetry_default: "off",
        },
        execution_strategy: {
          explicit_execution_required: true,
          run_each_target_config_with: [
            "performance-lab",
            "agent",
            "run-target",
            "--execute",
            "<target-config-json>",
          ],
          artifact_workflows_require_completed_runs: true,
        },
      })
      expect(plan.workflow_matrix.map((workflow: { id: string }) => workflow.id)).toEqual([
        "package-dev",
        "package-test",
        "package-test-agent-mode",
        "package-verify",
      ])
      const ledger = plan.coverage_ledger
      const discoveredDev = ledger.discovered_surfaces.find((surface: any) => surface.id === "package-script:dev")
      const selectedTest = ledger.selected_workloads.find((workload: any) => workload.surface_id === "package-script:test")
      const selectedDev = ledger.selected_workloads.find((workload: any) => workload.surface_id === "package-script:dev")
      const runtimeCoverage = ledger.blind_spots.find((spot: any) => spot.id === "runtime-source-coverage")
      expect(ledger.schema_version).toBe(1)
      expect(ledger.status).toBe("plan-only")
      expect(ledger.coverage_rollup).toMatchObject({
        schema_version: 1,
        status: "planned",
        planned_workloads: {
          total: 4,
          completed: 0,
          pending: 4,
          completion_ratio: 0,
        },
        skipped_surfaces: {
          total: 0,
        },
        blind_spots: {
          total: 2,
          open: 2,
        },
      })
      expect(discoveredDev.command).toBe("bun run dev")
      expect(selectedTest.workflow_id).toBe("package-test")
      expect(selectedDev.workflow_id).toBe("package-dev")
      expect(runtimeCoverage.follow_up).toBe(
        "run selected workloads, then compare loaded files, routes, spans, and source coverage where available",
      )
      expect(plan.campaign_request.scopes[0]).toMatchObject({
        id: "whole-app",
        allowed_paths: ["."],
        guard_workloads: ["package-verify"],
      })
      expect(plan.target_configs).toContainEqual(
        expect.objectContaining({
          workflow_id: "package-verify",
          target_config: expect.objectContaining({
            target: expect.objectContaining({
              command: "bun",
              args: ["run", "verify"],
              cwd: repoRoot,
            }),
            measurement: expect.objectContaining({
              output_root: join(outputRoot, "package-verify"),
            }),
          }),
        }),
      )
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans whole-app self-dogfood agent commands only when they are explicit", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-whole-app-explicit-agents-"))
    const repoRoot = join(root, "performance-lab")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "whole-app-campaign.json")
    const lines: string[] = []

    try {
      await mkdir(repoRoot, { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          repo: {
            root: repoRoot,
            allowed_paths: ["."],
          },
          output_root: outputRoot,
          package_json: {
            name: "performance-lab",
            scripts: {
              verify: "bun run verify:full",
            },
          },
          runner: {
            command: "bun",
            args_prefix: ["packages/runner/src/cli/entrypoint.ts"],
          },
          agent_commands: [{ name: "agent readiness", argv: ["performance-lab", "agent", "readiness"] }],
        }),
      )

      await runCli(["agent", "plan-whole-app-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan.workflow_matrix.map((workflow: { id: string }) => workflow.id)).toEqual([
        "agent-readiness-cold-start",
        "package-verify",
      ])
      expect(plan.target_configs).toContainEqual(
        expect.objectContaining({
          workflow_id: "agent-readiness-cold-start",
          target_config: expect.objectContaining({
            target: expect.objectContaining({
              command: "bun",
              args: ["packages/runner/src/cli/entrypoint.ts", "agent", "readiness"],
              cwd: repoRoot,
            }),
          }),
        }),
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("discovers workspace package surfaces for whole-app campaign planning", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-whole-app-workspaces-"))
    const repoRoot = join(root, "opencode")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "whole-app-campaign.json")
    const lines: string[] = []

    try {
      await mkdir(join(repoRoot, "packages", "opencode"), { recursive: true })
      await mkdir(join(repoRoot, "packages", "desktop"), { recursive: true })
      await mkdir(join(repoRoot, "packages", "app"), { recursive: true })
      await writeFile(
        join(repoRoot, "package.json"),
        JSON.stringify({
          name: "opencode",
          scripts: {
            dev: "bun run --cwd packages/opencode --conditions=browser src/index.ts",
            "dev:desktop": "bun --cwd packages/desktop dev",
            lint: "oxlint",
            typecheck: "bun turbo typecheck",
            test: "echo 'do not run tests from root' && exit 1",
          },
          workspaces: {
            packages: ["packages/*"],
          },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "opencode", "package.json"),
        JSON.stringify({
          name: "opencode",
          scripts: {
            dev: "bun run --conditions=browser ./src/index.ts",
            typecheck: "tsgo --noEmit",
            test: "bun test --timeout 30000 --only-failures",
          },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "desktop", "package.json"),
        JSON.stringify({
          name: "@opencode-ai/desktop",
          scripts: {
            dev: "electron-vite dev",
            "package:win": "electron-builder --win --config electron-builder.config.ts",
            typecheck: "tsgo -b",
          },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "app", "package.json"),
        JSON.stringify({
          name: "@opencode-ai/app",
          scripts: {
            dev: "vite",
            build: "vite build",
          },
        }),
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          repo: {
            root: repoRoot,
            allowed_paths: ["packages/opencode", "packages/desktop", "packages/app"],
          },
          output_root: outputRoot,
        }),
      )

      await runCli(["agent", "plan-whole-app-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      const workflowIds = plan.workflow_matrix.map((workflow: { id: string }) => workflow.id)
      expect(workflowIds).toEqual(
        expect.arrayContaining([
          "package-dev",
          "package-dev-desktop",
          "package-lint",
          "package-typecheck",
          "workspace-opencode-dev",
          "workspace-opencode-test",
          "workspace-opencode-typecheck",
          "workspace-opencode-ai-desktop-dev",
          "workspace-opencode-ai-desktop-package-win",
          "workspace-opencode-ai-app-dev",
          "workspace-opencode-ai-app-build",
        ]),
      )
      expect(workflowIds).not.toContain("package-test")
      expect(plan.target_configs).toContainEqual(
        expect.objectContaining({
          workflow_id: "workspace-opencode-ai-app-dev",
          target_config: expect.objectContaining({
            target: expect.objectContaining({
              cwd: join(repoRoot, "packages", "app"),
              command: "bun",
              args: ["run", "dev"],
            }),
          }),
        }),
      )
      expect(plan.coverage_ledger.discovered_surfaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "workspace-package:packages/desktop#package:win",
            platform: "windows",
          }),
        ]),
      )
      expect(plan.coverage_ledger.skipped_surfaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            surface_id: "package-script:test",
            reason: "package script command is a declared non-runner sentinel",
          }),
        ]),
      )
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("builds a generic source surface taxonomy for mixed source-code repos", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-generic-surfaces-"))
    const repoRoot = join(root, "mixed-app")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "whole-app-campaign.json")
    const lines: string[] = []

    try {
      for (const packagePath of [
        "apps/desktop",
        "apps/web",
        "packages/cli",
        "packages/server",
        "packages/tui",
        "packages/core",
        "packages/plugin",
        "packages/sdk",
        "integrations/slack",
      ]) {
        await mkdir(join(repoRoot, packagePath), { recursive: true })
      }
      await writeFile(
        join(repoRoot, "package.json"),
        JSON.stringify({
          name: "mixed-app",
          scripts: {
            "dev:desktop": "bun --cwd apps/desktop dev",
            "dev:web": "bun --cwd apps/web dev",
            "dev:server": "bun --cwd packages/server dev",
            typecheck: "turbo typecheck",
            "package:linux": "electron-builder --linux",
          },
          workspaces: ["apps/*", "packages/*", "integrations/*"],
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "desktop", "package.json"),
        JSON.stringify({
          name: "@fixture/desktop-shell",
          scripts: { dev: "electron-vite dev", build: "electron-vite build", "package:mac": "electron-builder --mac" },
          dependencies: { electron: "1.0.0" },
          devDependencies: { "electron-vite": "1.0.0" },
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "web", "package.json"),
        JSON.stringify({
          name: "@fixture/customer-web",
          scripts: { dev: "vite", build: "vite build" },
          dependencies: { react: "1.0.0" },
          devDependencies: { vite: "1.0.0" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "cli", "package.json"),
        JSON.stringify({
          name: "@fixture/command-line",
          bin: { fixture: "./src/cli.ts" },
          scripts: { dev: "tsx src/cli.ts", test: "bun test" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "server", "package.json"),
        JSON.stringify({
          name: "@fixture/api-server",
          scripts: { dev: "tsx src/server.ts", test: "bun test" },
          dependencies: { hono: "1.0.0" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "tui", "package.json"),
        JSON.stringify({
          name: "@fixture/terminal-ui",
          scripts: { dev: "tsx src/tui.ts" },
          dependencies: { ink: "1.0.0" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "core", "package.json"),
        JSON.stringify({
          name: "@fixture/core",
          scripts: { test: "bun test" },
          dependencies: { "better-sqlite3": "1.0.0" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "plugin", "package.json"),
        JSON.stringify({
          name: "@fixture/plugin",
          scripts: { build: "tsc -p tsconfig.json" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "sdk", "package.json"),
        JSON.stringify({
          name: "@fixture/sdk",
          scripts: { build: "tsc -p tsconfig.json" },
        }),
      )
      await writeFile(
        join(repoRoot, "integrations", "slack", "package.json"),
        JSON.stringify({
          name: "@fixture/slack-integration",
          scripts: { dev: "tsx src/slack.ts" },
          dependencies: { "@slack/bolt": "1.0.0" },
        }),
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          repo: {
            root: repoRoot,
            allowed_paths: ["apps", "packages", "integrations"],
          },
          output_root: outputRoot,
        }),
      )

      await runCli(["agent", "plan-whole-app-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      const ledger = plan.coverage_ledger
      const sourceSurfaces = ledger.source_surfaces
      const taxonomy = ledger.source_surface_taxonomy
      const families = taxonomy.families.map((family: any) => family.id)

      expect(taxonomy.drilldown_levels).toEqual([
        "surface-family",
        "source-surface",
        "workflow",
        "runtime-artifact",
        "source-hot-path",
      ])
      expect(families).toEqual(
        expect.arrayContaining([
          "cli",
          "server",
          "tui",
          "desktop",
          "web",
          "integration",
          "background-service",
          "plugin",
          "sdk",
          "build-release",
          "test-validation",
        ]),
      )
      expect(sourceSurfaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "source-package:apps/desktop",
            surface_families: expect.arrayContaining(["desktop"]),
            signals: expect.arrayContaining(["dependency:electron", "dependency:electron-vite"]),
          }),
          expect.objectContaining({
            id: "source-package:packages/cli",
            surface_families: expect.arrayContaining(["cli"]),
            signals: expect.arrayContaining(["package-bin"]),
          }),
          expect.objectContaining({
            id: "source-package:packages/core",
            surface_families: expect.arrayContaining(["background-service"]),
            signals: expect.arrayContaining(["dependency:better-sqlite3"]),
          }),
        ]),
      )
      expect(plan.workflow_matrix).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "package-dev-desktop", surface_family: "desktop" }),
          expect.objectContaining({ id: "package-package-linux", surface_family: "build-release" }),
          expect.objectContaining({ id: "workspace-fixture-api-server-dev", surface_family: "server" }),
          expect.objectContaining({ id: "workspace-fixture-terminal-ui-dev", surface_family: "tui" }),
          expect.objectContaining({ id: "workspace-fixture-plugin-build", surface_family: "plugin" }),
          expect.objectContaining({ id: "workspace-fixture-sdk-build", surface_family: "sdk" }),
        ]),
      )
      expect(ledger.selected_workloads).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            workflow_id: "workspace-fixture-api-server-dev",
            surface_family: "server",
          }),
        ]),
      )
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("discovers pnpm workspace mobile, plugin, worker, and shared-library surfaces", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-pnpm-app-surfaces-"))
    const repoRoot = join(root, "product-suite")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "whole-app-campaign.json")
    const lines: string[] = []

    try {
      for (const packagePath of [
        "apps/api",
        "apps/mobile",
        "apps/web",
        "apps/worker",
        "packages/contracts",
        "packages/shared-kernel",
      ]) {
        await mkdir(join(repoRoot, packagePath), { recursive: true })
      }
      await writeFile(
        join(repoRoot, "pnpm-workspace.yaml"),
        ["packages:", "  - 'apps/*'", "  - 'packages/*'", ""].join("\n"),
      )
      await writeFile(
        join(repoRoot, "package.json"),
        JSON.stringify({
          name: "product-suite",
          private: true,
          scripts: {
            check: "pnpm run typecheck && pnpm run test && pnpm run lint",
            dev: "vite --config vite.ui.config.ts",
            "api:dev": "pnpm --filter @fixture/api dev",
            android: "expo start --android",
            ios: "expo start --ios",
            web: "expo start --web",
            "build:ui": "vite build --config vite.ui.config.ts",
            "build:plugin": "vite build --config vite.plugin.config.ts",
            "figma:preflight": "node scripts/figma-import-preflight.mjs",
            doctor: "react-doctor --no-telemetry",
            "test:performance": "vitest run tests/performance",
            "test:supabase:local": "node scripts/run-supabase-local-tests.mjs",
          },
          dependencies: {
            "@supabase/supabase-js": "1.0.0",
            expo: "1.0.0",
            "expo-router": "1.0.0",
            react: "1.0.0",
            "react-native": "1.0.0",
          },
          devDependencies: {
            "@figma/plugin-typings": "1.0.0",
            vite: "1.0.0",
          },
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "api", "package.json"),
        JSON.stringify({
          name: "@fixture/api",
          scripts: {
            dev: "pnpm dlx wrangler@4 dev",
            typecheck: "tsc --project tsconfig.json --noEmit",
          },
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "mobile", "package.json"),
        JSON.stringify({
          name: "@fixture/mobile",
          dependencies: {
            expo: "1.0.0",
            "react-native": "1.0.0",
          },
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "web", "package.json"),
        JSON.stringify({
          name: "@fixture/web",
        }),
      )
      await writeFile(
        join(repoRoot, "apps", "worker", "package.json"),
        JSON.stringify({
          name: "@fixture/worker",
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "contracts", "package.json"),
        JSON.stringify({
          name: "@fixture/contracts",
          exports: { ".": "./src/index.ts" },
        }),
      )
      await writeFile(
        join(repoRoot, "packages", "shared-kernel", "package.json"),
        JSON.stringify({
          name: "@fixture/shared-kernel",
        }),
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          repo: {
            root: repoRoot,
            allowed_paths: ["apps", "packages", "src", "scripts"],
          },
          output_root: outputRoot,
          package_manager: "pnpm",
        }),
      )

      await runCli(["agent", "plan-whole-app-campaign", requestPath], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      const workflowIds = plan.workflow_matrix.map((workflow: { id: string }) => workflow.id)
      const taxonomy = plan.coverage_ledger.source_surface_taxonomy
      const families = taxonomy.families.map((family: any) => family.id)

      expect(workflowIds).toEqual(
        expect.arrayContaining([
          "package-api-dev",
          "package-android",
          "package-ios",
          "package-web",
          "package-build-plugin",
          "package-figma-preflight",
          "package-test-supabase-local",
          "workspace-fixture-api-dev",
          "workspace-fixture-api-typecheck",
        ]),
      )
      expect(families).toEqual(
        expect.arrayContaining(["mobile", "web", "plugin", "serverless-worker", "shared-library"]),
      )
      expect(taxonomy.classification_model).toMatchObject({
        mode: "seeded-families-plus-open-capability-signals",
        seeded_families_exhaustive: false,
      })
      expect(plan.workflow_matrix).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "package-android", surface_family: "mobile", runnable_without_prior_artifacts: false }),
          expect.objectContaining({ id: "package-ios", surface_family: "mobile", runnable_without_prior_artifacts: false }),
          expect.objectContaining({ id: "package-web", surface_family: "web", runnable_without_prior_artifacts: true }),
          expect.objectContaining({ id: "package-build-plugin", surface_family: "plugin" }),
          expect.objectContaining({ id: "package-figma-preflight", kind: "validation", surface_family: "plugin" }),
          expect.objectContaining({
            id: "package-test-supabase-local",
            capability_signals: expect.arrayContaining(["script-token:supabase"]),
          }),
          expect.objectContaining({ id: "workspace-fixture-api-dev", surface_family: "serverless-worker" }),
        ]),
      )
      expect(plan.coverage_ledger.source_surfaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "source-package:apps/mobile",
            surface_families: expect.arrayContaining(["mobile"]),
          }),
          expect.objectContaining({
            id: "source-package:apps/worker",
            surface_families: expect.arrayContaining(["serverless-worker"]),
          }),
          expect.objectContaining({
            id: "source-package:packages/contracts",
            surface_families: expect.arrayContaining(["shared-library"]),
          }),
          expect.objectContaining({
            id: "source-package:.",
            capability_signals: expect.arrayContaining([
              "dependency:@supabase/supabase-js",
              "script:test:supabase:local",
              "script-token:supabase",
            ]),
          }),
        ]),
      )
      expect(plan.deferred_workflows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ workflow_id: "package-android" }),
          expect.objectContaining({ workflow_id: "package-ios" }),
        ]),
      )
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("materializes an optimization campaign into plan-next-ready repair artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-prepare-campaign-repair-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "optimization-campaign.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      await writeFile(
        join(outputDir, "summary.json"),
        JSON.stringify({
          ...summary,
          findings: [],
          evidence_records: 0,
          agent_tasks: 0,
          agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
          model_evaluations: 0,
          baseline_comparison: undefined,
        }),
      )
      await writeFile(join(outputDir, "evidence.jsonl"), "")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(join(outputDir, "model-evaluations.jsonl"), "")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          application: {
            id: "performance-lab",
            kind: "custom",
            entrypoints: ["agent run-target", "agent plan-next", "bun run verify"],
          },
          scopes: [
            {
              id: "repo",
              level: "repo",
              description: "Whole repository",
              allowed_paths: ["."],
              workloads: ["verify", "self-profile"],
              guard_workloads: ["agent-preflight"],
            },
            {
              id: "agent-flow",
              parent_id: "repo",
              level: "workload",
              description: "Agent flow",
              allowed_paths: ["packages/runner/src/cli"],
              workloads: ["agent-plan-next"],
              guard_workloads: ["verify"],
            },
          ],
          objectives: [
            { metric: "p95_ms", direction: "minimize", weight: 0.7, baseline: 1000, hard_max: 900 },
            { metric: "rss_mb", direction: "minimize", weight: 0.3, baseline: 500, hard_max: 650 },
          ],
        }),
      )

      await runCli(["agent", "prepare-campaign-repair", outputDir, requestPath], undefined, (line) => lines.push(line))

      const result = JSON.parse(lines.join("\n"))
      expect(result).toMatchObject({
        appended: ["evidence.jsonl", "agent-tasks.jsonl"],
        output_dir: outputDir,
        finding_id: "optimization-campaign:performance-lab:agent-flow",
        provider_execution: false,
        repair_execution: false,
        autonomous_repair_enabled: false,
        next_commands: [
          ["performance-lab", "agent", "plan-next", outputDir],
          ["performance-lab", "agent", "adapter-readiness", outputDir, "<readiness-request-json-file>"],
          ["performance-lab", "agent", "review-attempt-id", outputDir, "<attempt-id>", "--decision", "<decision>"],
          [
            "performance-lab",
            "agent",
            "release-gate",
            "--support-catalog",
            join(outputDir, "agent-adapter-support.json"),
          ],
          [
            "performance-lab",
            "agent",
            "run-attempt",
            outputDir,
            "<attempt-request-json-file>",
            "--support-catalog",
            join(outputDir, "agent-adapter-support.json"),
          ],
          ["performance-lab", "agent", "attempts", outputDir],
          ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
        ],
      })

      const task = JSON.parse(await readFile(join(outputDir, "agent-tasks.jsonl"), "utf8"))
      expect(task).toMatchObject({
        finding_id: "optimization-campaign:performance-lab:agent-flow",
        allowed_paths: ["packages/runner/src/cli"],
        required_tests: ["agent-plan-next", "verify"],
        commands: ["performance-lab agent plan-next <output-dir>", "bun run verify"],
        success_threshold: { metric: "p95_ms", max: 900 },
      })

      const planLines: string[] = []
      await runCli(["agent", "plan-next", outputDir], undefined, (line) => planLines.push(line))
      const plan = JSON.parse(planLines.join("\n"))
      expect(plan).toMatchObject({
        status: "ready",
        selected_finding: {
          finding_id: "optimization-campaign:performance-lab:agent-flow",
        },
        autonomy: {
          autonomous_repair_enabled: false,
          execution_mode: "external-agent-handoff",
        },
        task: {
          allowed_paths: ["packages/runner/src/cli"],
          required_tests: ["agent-plan-next", "verify"],
          verification_workload: "agent-plan-next",
          success_threshold: { metric: "p95_ms", max: 900 },
        },
      })
      expect(plan.task.command_policy.allowed_command_prefixes).toEqual([
        ["performance-lab", "agent", "plan-next", "<output-dir>"],
        ["bun", "run", "verify"],
      ])
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe("")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects campaign repair materialization outside the completed run improvement scope", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-prepare-campaign-repair-scope-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "optimization-campaign.json")

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeAgentToolGatewayFixture(outputDir)
      await writeManifestImprovementScope(outputDir, {
        source_root: targetDir,
        allowed_paths: ["src"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      })
      await writeFile(join(outputDir, "evidence.jsonl"), "")
      await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          application: {
            id: "fixture-target",
            kind: "desktop",
            entrypoints: ["agent run-target", "agent plan-next"],
          },
          scopes: [
            {
              id: "app",
              level: "application",
              description: "Whole target app",
              allowed_paths: ["src"],
              workloads: ["agent-run-target"],
            },
            {
              id: "outside",
              parent_id: "app",
              level: "module",
              description: "Escaping scope",
              allowed_paths: ["../outside"],
              workloads: ["agent-plan-next"],
            },
          ],
          objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000, hard_max: 850 }],
        }),
      )

      await expect(runCli(["agent", "prepare-campaign-repair", outputDir, requestPath])).rejects.toThrow(
        "optimization campaign allowed_paths must stay inside target improvement_scope",
      )
      expect(await readFile(join(outputDir, "evidence.jsonl"), "utf8")).toBe("")
      expect(await readFile(join(outputDir, "agent-tasks.jsonl"), "utf8")).toBe("")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs an explicit optimization campaign through measurement, repair packaging, and next planning", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-campaign-"))
    const targetDir = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const outputDir = join(outputRoot, "campaign-run")
    const requestPath = join(root, "campaign-run.json")
    const lines: string[] = []
    const configs: HarnessConfig[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          target_config: targetImproveRequest(root, {
            target: { cwd: targetDir },
            measurement: { output_root: outputRoot },
            improvement_scope: { source_root: targetDir },
          }),
          campaign_request: {
            schema_version: 1,
            application: {
              id: "fixture-target",
              kind: "desktop",
              entrypoints: ["agent run-target", "agent plan-next", "bun run verify"],
            },
            scopes: [
              {
                id: "app",
                level: "application",
                description: "Whole target app",
                allowed_paths: ["src"],
                workloads: ["agent-run-target"],
                guard_workloads: ["verify"],
              },
              {
                id: "renderer",
                parent_id: "app",
                level: "module",
                description: "Renderer source",
                allowed_paths: [join(targetDir, "src")],
                workloads: ["agent-plan-next"],
                guard_workloads: ["verify"],
              },
            ],
            objectives: [
              { metric: "p95_ms", direction: "minimize", weight: 0.7, baseline: 1000, hard_max: 850 },
              { metric: "rss_mb", direction: "minimize", weight: 0.3, baseline: 500, hard_max: 650 },
            ],
          },
        }),
      )

      await runCli(
        ["agent", "run-campaign", "--execute", requestPath],
        {
          run: async (config) => {
            configs.push(config)
            const summary = {
              run_id: "campaign-run",
              workload: config.workload,
              started_at: "2026-06-13T00:00:00.000Z",
              finished_at: "2026-06-13T00:00:01.000Z",
              output_dir: outputDir,
              repo_dir: config.repo_dir ?? "",
              samples: 1,
              steps: 1,
              measurements: 0,
              resource_samples: 0,
              native_artifacts: 0,
              snapshot_triggers: 0,
              evidence_records: 0,
              agent_tasks: 0,
              agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
              model_evaluations: 0,
              findings: [],
              heap_snapshots: [],
            } satisfies RunSummary
            await writeCampaignRunArtifacts(outputDir, summary, config)
            return summary
          },
        },
        (line) => lines.push(line),
      )

      expect(configs).toEqual([
        expect.objectContaining({
          workload: "electron-pressure",
          mode: "combined",
          output_root: outputRoot,
          repo_dir: targetDir,
          dry_run: false,
          agent_improvement_scope: {
            source_root: targetDir,
            allowed_paths: ["src"],
            required_tests: ["bun test"],
            verification: { command: "bun run verify" },
          },
        }),
      ])

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-campaign-run",
        status: "completed",
        safety: {
          target_execution_explicit: true,
          provider_execution: false,
          repair_execution: false,
          attempt_append: false,
          autonomous_repair_enabled: false,
          telemetry_default: "off",
        },
        target_run: {
          status: "completed",
          run: {
            output_dir: outputDir,
            workload: "electron-pressure",
          },
        },
        repair_package: {
          appended: ["evidence.jsonl", "agent-tasks.jsonl"],
          finding_id: "optimization-campaign:fixture-target:renderer",
          allowed_paths: [join(targetDir, "src")],
          required_tests: ["agent-plan-next", "verify", "bun test"],
        },
        next_plan: {
          status: "ready",
          selected_finding: {
            finding_id: "optimization-campaign:fixture-target:renderer",
          },
          autonomy: {
            autonomous_repair_enabled: false,
            execution_mode: "external-agent-handoff",
          },
          task: {
            required_tests: ["agent-plan-next", "verify", "bun test"],
            commands: ["performance-lab agent plan-next <output-dir>", "bun run verify", "bun test"],
          },
        },
      })
      expect(report.next_commands).toEqual([
        ["performance-lab", "agent", "plan-next", outputDir],
        ["performance-lab", "agent", "adapter-readiness", outputDir, "<readiness-request-json-file>"],
        ["performance-lab", "agent", "review-attempt-id", outputDir, "<attempt-id>", "--decision", "<decision>"],
        [
          "performance-lab",
          "agent",
          "release-gate",
          "--support-catalog",
          join(outputDir, "agent-adapter-support.json"),
        ],
        [
          "performance-lab",
          "agent",
          "run-attempt",
          outputDir,
          "<attempt-request-json-file>",
          "--support-catalog",
          join(outputDir, "agent-adapter-support.json"),
        ],
        ["performance-lab", "agent", "attempts", outputDir],
        ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
      ])
      const task = JSON.parse(await readFile(join(outputDir, "agent-tasks.jsonl"), "utf8"))
      expect(task).toMatchObject({
        required_tests: ["agent-plan-next", "verify", "bun test"],
        commands: ["performance-lab agent plan-next <output-dir>", "bun run verify", "bun test"],
      })
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe("")
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects campaign execution outside the target improvement scope before starting the target", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-campaign-scope-"))
    const targetDir = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const requestPath = join(root, "campaign-run.json")
    const configs: HarnessConfig[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          target_config: targetImproveRequest(root, {
            target: { cwd: targetDir },
            measurement: { output_root: outputRoot },
            improvement_scope: { source_root: targetDir, allowed_paths: ["src"] },
          }),
          campaign_request: {
            schema_version: 1,
            application: {
              id: "fixture-target",
              kind: "desktop",
              entrypoints: ["agent run-target", "agent plan-next"],
            },
            scopes: [
              {
                id: "app",
                level: "application",
                description: "Whole target app",
                allowed_paths: ["src"],
                workloads: ["agent-run-target"],
              },
              {
                id: "outside",
                parent_id: "app",
                level: "module",
                description: "Escaping scope",
                allowed_paths: [join(root, "outside")],
                workloads: ["agent-plan-next"],
              },
            ],
            objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000, hard_max: 850 }],
          },
        }),
      )

      await expect(
        runCli(["agent", "run-campaign", "--execute", requestPath], {
          run: async (config) => {
            configs.push(config)
            throw new Error("target should not start")
          },
        }),
      ).rejects.toThrow("optimization campaign allowed_paths must stay inside target improvement_scope")
      expect(configs).toEqual([])
      expect(await Bun.file(outputRoot).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("requires dry-run for target improvement planning", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-improve-target-no-dry-run-"))
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "target-config.json")

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify(
          targetImproveRequest(root, { target: { cwd: targetDir }, improvement_scope: { source_root: targetDir } }),
        ),
      )

      await expect(runCli(["agent", "improve-target", requestPath])).rejects.toThrow(
        "agent improve-target requires --dry-run",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects unsafe target improvement configs before planning", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-improve-target-invalid-"))
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "target-config.json")

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      const cases: Array<{ request: Record<string, any>; message: string }> = [
        {
          request: targetImproveRequest(root, {
            schema_version: 2,
            target: { cwd: targetDir },
            improvement_scope: { source_root: targetDir },
          }),
          message: "schema_version must be 1",
        },
        {
          request: targetImproveRequest(root, { target: { cwd: "relative-app" } }),
          message: "target.cwd must be an absolute local path",
        },
        {
          request: targetImproveRequest(root, {
            target: { cwd: targetDir, env_policy: { mode: "inherit", explicit: {}, allowlist: [] } },
            improvement_scope: { source_root: targetDir },
          }),
          message: "target.env_policy.mode inherit is not allowed",
        },
        {
          request: targetImproveRequest(root, {
            target: { cwd: targetDir },
            improvement_scope: { source_root: targetDir, allowed_paths: [] },
          }),
          message: "improvement_scope.allowed_paths must not be empty",
        },
        {
          request: targetImproveRequest(root, {
            target: { cwd: targetDir },
            improvement_scope: { source_root: targetDir, allowed_paths: ["../outside"] },
          }),
          message: "improvement_scope.allowed_paths[0] must stay inside improvement_scope.source_root",
        },
        {
          request: targetImproveRequest(root, {
            target: { cwd: targetDir },
            improvement_scope: { source_root: targetDir },
            unexpected: true,
          }),
          message: "unsupported field unexpected",
        },
      ]

      for (const item of cases) {
        await writeFile(requestPath, JSON.stringify(item.request))
        await expect(runCli(["agent", "improve-target", "--dry-run", requestPath])).rejects.toThrow(item.message)
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs a target config only when execution is explicit", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-target-"))
    const targetDir = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const outputDir = join(outputRoot, "run-1")
    const requestPath = join(root, "target-config.json")
    const lines: string[] = []
    const configs: HarnessConfig[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify(
          targetImproveRequest(root, {
            target: {
              cwd: targetDir,
              env_policy: {
                mode: "allowlist",
                explicit: { SECRET_TOKEN: "super-secret" },
                allowlist: ["PATH"],
              },
            },
            measurement: { output_root: outputRoot },
            improvement_scope: { source_root: targetDir },
          }),
        ),
      )

      await runCli(
        ["agent", "run-target", "--execute", requestPath],
        {
          run: async (config) => {
            configs.push(config)
            return {
              run_id: "run-1",
              workload: config.workload,
              started_at: "2026-06-13T00:00:00.000Z",
              finished_at: "2026-06-13T00:00:01.000Z",
              output_dir: outputDir,
              repo_dir: config.repo_dir ?? "",
              samples: 1,
              steps: 1,
              measurements: 0,
              resource_samples: 0,
              native_artifacts: 0,
              snapshot_triggers: 0,
              evidence_records: 0,
              agent_tasks: 0,
              agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
              model_evaluations: 0,
              findings: [],
              heap_snapshots: [],
            } satisfies RunSummary
          },
        },
        (line) => lines.push(line),
      )

      expect(configs).toEqual([
        expect.objectContaining({
          workload: "electron-pressure",
          mode: "combined",
          output_root: outputRoot,
          repo_dir: targetDir,
          desktop_command: "bun",
          desktop_args: ["run", "dev"],
          target_env_policy: "allowlist",
          target_env: { SECRET_TOKEN: "super-secret" },
          target_env_allowlist: ["PATH"],
          dry_run: false,
          agent_improvement_scope: {
            source_root: targetDir,
            allowed_paths: ["src"],
            required_tests: ["bun test"],
            verification: { command: "bun run verify" },
          },
        }),
      ])
      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-target-run",
        status: "completed",
        target: {
          id: "fixture-target",
          kind: "desktop",
          cwd: targetDir,
          command: "bun",
          args_count: 2,
          env_policy: {
            mode: "allowlist",
            explicit_keys: ["SECRET_TOKEN"],
            allowlist: ["PATH"],
          },
        },
        safety: {
          target_execution_explicit: true,
          provider_execution: false,
          repair_execution: false,
          autonomous_repair_enabled: false,
          telemetry_default: "off",
        },
        run: {
          run_id: "run-1",
          output_dir: outputDir,
          workload: "electron-pressure",
          findings: { total: 0, highest_severity: "none" },
          agent_artifacts: {
            evidence_records: 0,
            agent_tasks: 0,
            agent_attempts: 0,
            model_evaluations: 0,
          },
        },
        next: {
          workflow: ["agent orient", "agent plan-next"],
          commands: [
            ["performance-lab", "agent", "orient", outputDir],
            ["performance-lab", "agent", "plan-next", outputDir],
          ],
        },
      })
      expect(JSON.stringify(report)).not.toContain("super-secret")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("proves the universal black-box target path across language and server fixtures", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-cross-language-targets-"))

    try {
      const fixtures = await createCrossLanguageTargetFixtures(root)
      const results: Array<{ id: string; status: "passed" | "skipped"; reason?: string }> = []

      for (const fixture of fixtures) {
        if (fixture.status === "skipped") {
          results.push({ id: fixture.id, status: "skipped", reason: fixture.reason })
          continue
        }

        const outputRoot = join(root, "runs", fixture.id)
        const requestPath = join(root, `${fixture.id}-target-config.json`)
        const request = targetImproveRequest(root, {
          target: {
            id: fixture.id,
            kind: "desktop",
            command: fixture.command,
            args: fixture.args,
            cwd: fixture.cwd,
          },
          measurement: {
            output_root: outputRoot,
            mode: "speed",
            duration_ms: 0,
            sample_ms: 10_000,
            assessments: {
              resources: { enabled: true },
              correctness: { enabled: true },
              security: { enabled: true },
              agent_safety: { enabled: true },
            },
          },
          improvement_scope: {
            source_root: fixture.cwd,
            allowed_paths: ["src"],
          },
        })

        await writeFile(requestPath, JSON.stringify(request))

        const dryRunLines: string[] = []
        await runCli(["agent", "improve-target", "--dry-run", requestPath], undefined, (line) =>
          dryRunLines.push(line),
        )
        const dryRun = JSON.parse(dryRunLines.join("\n"))
        expect(dryRun).toMatchObject({
          schema_version: 1,
          product: "performance-lab",
          purpose: "agent-target-improvement-plan",
          status: "ready",
          target: {
            id: fixture.id,
            kind: "desktop",
            command: fixture.command,
            args_count: fixture.args.length,
          },
          safety: {
            no_execution: true,
            writes_files: false,
            telemetry_default: "off",
            autonomous_repair_enabled: false,
          },
          target_support: {
            status: "supported",
            scope: "any-declared-local-command-app",
            safety: {
              target_execution: false,
              provider_execution: false,
              repair_execution: false,
              telemetry_export: false,
            },
          },
        })
        expect(await pathExists(outputRoot)).toBe(false)

        const runLines: string[] = []
        await runCli(["agent", "run-target", "--execute", requestPath], undefined, (line) => runLines.push(line))
        const runReport = JSON.parse(runLines.join("\n"))
        const outputDir = runReport.run.output_dir
        expect(runReport).toMatchObject({
          schema_version: 1,
          product: "performance-lab",
          purpose: "agent-target-run",
          status: "completed",
          target: {
            id: fixture.id,
            kind: "desktop",
            command: fixture.command,
            args_count: fixture.args.length,
          },
          safety: {
            target_execution_explicit: true,
            provider_execution: false,
            repair_execution: false,
            autonomous_repair_enabled: false,
            telemetry_default: "off",
          },
          run: {
            workload: "electron-pressure",
            agent_artifacts: {
              agent_attempts: 0,
            },
          },
          next: {
            workflow: ["agent orient", "agent plan-next"],
          },
        })
        expect(await pathExists(outputDir)).toBe(true)

        const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
        expect(summary).toMatchObject({
          workload: "electron-pressure",
          repo_dir: fixture.cwd,
          evidence_records: 0,
          agent_tasks: 0,
        })

        const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8"))
        expect(manifest.config).toMatchObject({
          desktop_command: fixture.command,
          desktop_args: fixture.args,
          agent_improvement_scope: {
            source_root: fixture.cwd,
            allowed_paths: ["src"],
          },
        })

        const runEvents = parseJsonl(await readFile(join(outputDir, "run-events.jsonl"), "utf8"))
        expect(runEvents.map((event: { event?: string }) => event.event)).toEqual(
          expect.arrayContaining(["run.started", "run.finished"]),
        )

        const steps = parseJsonl(await readFile(join(outputDir, "steps.jsonl"), "utf8"))
        expect(steps.map((step: { step?: string }) => step.step)).toEqual(
          expect.arrayContaining(["electron-pressure.started", "electron-pressure.stopped"]),
        )

        const assessments = JSON.parse(await readFile(join(outputDir, "assessments.json"), "utf8"))
        expect(assessments).toMatchObject({
          schema_version: 1,
          product: "performance-lab",
          purpose: "run-assessments",
          run_id: summary.run_id,
        })
        expect(assessments.entries.map((entry: { id: string }) => entry.id)).toEqual(
          expect.arrayContaining(["resources", "correctness", "security", "agent_safety"]),
        )
        expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe("")

        const orientLines: string[] = []
        await runCli(["agent", "orient", outputDir], undefined, (line) => orientLines.push(line))
        const orientation = JSON.parse(orientLines.join("\n"))
        expect(orientation).toMatchObject({
          schema_version: 1,
          product: "performance-lab",
          purpose: "agent-orientation",
          output_dir: outputDir,
          safety: {
            autonomous_repair_default: false,
            run_mode_tools_enabled_in_gateway: false,
            max_recommended_mutation_scope: "read-only",
          },
        })
        expect(orientation.readable_artifacts.map((artifact: { name: string }) => artifact.name)).toEqual(
          expect.arrayContaining(["summary.json", "run-events.jsonl", "assessments.json"]),
        )

        const planLines: string[] = []
        await runCli(["agent", "plan-next", outputDir], undefined, (line) => planLines.push(line))
        const nextPlan = JSON.parse(planLines.join("\n"))
        expect(nextPlan).toMatchObject({
          schema_version: 1,
          product: "performance-lab",
          purpose: "agent-next-plan",
          output_dir: outputDir,
          status: "no-action",
          autonomy: {
            execution_mode: "external-agent-handoff",
            autonomous_repair_enabled: false,
            real_protocol_support: false,
          },
        })
        expect(JSON.stringify(nextPlan)).not.toContain("attempt_request_template")

        results.push({ id: fixture.id, status: "passed" })
      }

      expect(results).toEqual(
        expect.arrayContaining([
          { id: "javascript-cli", status: "passed" },
          { id: "local-http-server", status: "passed" },
          expect.objectContaining({ id: "node-cli" }),
          expect.objectContaining({ id: "python-cli" }),
          expect.objectContaining({ id: "go-cli" }),
        ]),
      )
      expect(results.find((result) => result.id === "node-cli")?.status).toMatch(/passed|skipped/)
      expect(results.find((result) => result.id === "python-cli")?.status).toMatch(/passed|skipped/)
      expect(results.find((result) => result.id === "go-cli")?.status).toMatch(/passed|skipped/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)

  test("materializes whole-app coverage ledger metadata after target runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-target-ledger-"))
    const targetDir = join(root, "target-app")
    const outputRoot = join(root, "runs")
    const outputDir = join(outputRoot, "run-1")
    const requestPath = join(root, "target-config.json")
    const lines: string[] = []
    const configs: HarnessConfig[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify(
          targetImproveRequest(root, {
            agent_workflow_id: "package-lint",
            coverage_ledger: {
              schema_version: 1,
              status: "plan-only",
              selected_workloads: [
                {
                  surface_id: "package-script:lint",
                  workflow_id: "package-lint",
                  coverage: "planned-measurement",
                  runnable_without_prior_artifacts: true,
                },
                {
                  surface_id: "package-script:typecheck",
                  workflow_id: "package-typecheck",
                  coverage: "planned-measurement",
                  runnable_without_prior_artifacts: true,
                },
              ],
              skipped_surfaces: [],
              blind_spots: [],
            },
            target: { cwd: targetDir },
            measurement: { output_root: outputRoot },
            improvement_scope: { source_root: targetDir },
          }),
        ),
      )

      await runCli(
        ["agent", "run-target", "--execute", requestPath],
        {
          run: async (config) => {
            configs.push(config)
            return {
              run_id: "run-1",
              workload: config.workload,
              started_at: "2026-06-13T00:00:00.000Z",
              finished_at: "2026-06-13T00:00:01.000Z",
              output_dir: outputDir,
              repo_dir: config.repo_dir ?? "",
              samples: 1,
              steps: 1,
              measurements: 0,
              resource_samples: 0,
              native_artifacts: 0,
              snapshot_triggers: 0,
              evidence_records: 0,
              agent_tasks: 0,
              agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
              model_evaluations: 0,
              findings: [],
              heap_snapshots: [],
            } satisfies RunSummary
          },
        },
        (line) => lines.push(line),
      )

      expect(configs).toEqual([expect.objectContaining({ agent_workflow_id: "package-lint" })])
      const ledger = JSON.parse(await readFile(join(outputDir, "coverage-ledger.json"), "utf8"))
      expect(ledger).toMatchObject({
        schema_version: 1,
        status: "plan-only",
        completed_workloads: ["package-lint"],
        coverage_rollup: {
          schema_version: 1,
          status: "in-progress",
          planned_workloads: {
            total: 2,
            completed: 1,
            pending: 1,
            completion_ratio: 0.5,
          },
          skipped_surfaces: {
            total: 0,
          },
          blind_spots: {
            total: 0,
            open: 0,
          },
        },
        selected_workloads: [
          expect.objectContaining({ workflow_id: "package-lint" }),
          expect.objectContaining({ workflow_id: "package-typecheck" }),
        ],
      })
      const report = JSON.parse(lines.join("\n"))
      expect(report.run.output_dir).toBe(outputDir)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("requires explicit execution for target runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-target-requires-execute-"))
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "target-config.json")
    const configs: HarnessConfig[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await writeFile(
        requestPath,
        JSON.stringify(
          targetImproveRequest(root, { target: { cwd: targetDir }, improvement_scope: { source_root: targetDir } }),
        ),
      )

      await expect(
        runCli(["agent", "run-target", requestPath], {
          run: async (config) => {
            configs.push(config)
            return summaryFor(config)
          },
        }),
      ).rejects.toThrow("agent run-target requires --execute")
      expect(configs).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("requires explicit execution for campaign runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-campaign-requires-execute-"))
    const requestPath = join(root, "campaign-run.json")

    try {
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          target_config: targetImproveRequest(root),
          campaign_request: {
            schema_version: 1,
            application: { id: "target", kind: "desktop", entrypoints: ["run"] },
            scopes: [
              { id: "app", level: "application", description: "app", allowed_paths: ["src"], workloads: ["verify"] },
            ],
            objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
          },
        }),
      )

      await expect(runCli(["agent", "run-campaign", requestPath])).rejects.toThrow(
        "agent run-campaign requires --execute",
      )
      await expect(runCli(["agent", "run-campaign", "--execute", "--dry-run"])).rejects.toThrow(
        "agent run-campaign expects exactly --execute <campaign-run-json>",
      )
      await expect(runCli(["agent", "run-campaign", "--execute", requestPath, "extra.json"])).rejects.toThrow(
        "agent run-campaign expects exactly --execute <campaign-run-json>",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects loose target-run arguments before reading the request", async () => {
    const lines: string[] = []

    await expect(
      runCli(["agent", "run-target", "--execute", "--dry-run"], undefined, (line) => lines.push(line)),
    ).rejects.toThrow("agent run-target expects exactly --execute <target-config-json>")
    await expect(
      runCli(["agent", "run-target", "--execute", "target-config.json", "extra.json"], undefined, (line) =>
        lines.push(line),
      ),
    ).rejects.toThrow("agent run-target expects exactly --execute <target-config-json>")
    expect(lines).toEqual([])
  })

  test("rejects run-mode tools before executing local JSON agent tool scripts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-script-run-mode-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          output_dir: outputDir,
          max_mutation_scope: "append-only",
          calls: [
            {
              id: "append",
              name: "appendAgentAttempt",
              request: { attempt: externalAttempt("should-not-append", "inconclusive") },
            },
            { id: "run", name: "runVerification", request: { command: "bun run verify" } },
          ],
        }),
      )

      await expect(runCli(["agent", "call-tools", requestPath])).rejects.toThrow(
        "run-mode tools are disabled in the local JSON agent gateway",
      )
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prevalidates append-only local JSON agent tool scripts before writing attempts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-script-append-atomic-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          output_dir: outputDir,
          max_mutation_scope: "append-only",
          calls: [
            {
              id: "valid",
              name: "appendAgentAttempt",
              request: { attempt: externalAttempt("should-not-append", "inconclusive") },
            },
            { id: "invalid", name: "appendAgentAttempt", request: { attempt: { id: "bad", status: "accepted" } } },
          ],
        }),
      )

      await expect(runCli(["agent", "call-tools", requestPath])).rejects.toThrow("invalid agent repair attempt")
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps run-mode tools disabled in the local JSON agent gateway", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-run-mode-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir, command: "bun run verify" }))
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")

      await expect(runCli(["agent", "call-tool", "runVerification", requestPath])).rejects.toThrow(
        "run-mode tools are disabled in the local JSON agent gateway",
      )
      await expect(runCli(["agent", "call-tool", "startRepairAttempt", requestPath])).rejects.toThrow(
        "run-mode tools are disabled in the local JSON agent gateway",
      )
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed run artifacts before local JSON gateway replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-invalid-artifacts-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        join(outputDir, "evidence.jsonl"),
        `${JSON.stringify({
          finding_id: "summary-alias-regression",
          measured_facts: [{ metric: 42, before: 2, after: 2, unit: "count" }],
          symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
          hypotheses: [],
          repairs: [],
          verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
        })}\n`,
      )

      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir, finding_id: "summary-alias-regression" }))
      await expect(runCli(["agent", "call-tool", "readEvidence", requestPath])).rejects.toThrow(
        "invalid evidence record",
      )

      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))
      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow("invalid evidence record")
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed agent task artifacts before local JSON gateway replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-invalid-task-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        join(outputDir, "agent-tasks.jsonl"),
        `${JSON.stringify({
          finding_id: "summary-alias-regression",
          evidence_paths: [join(outputDir, "evidence.jsonl")],
          allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
          required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
          commands: ["bun run verify"],
          verification_workload: "opencode-memory-harness",
          success_threshold: { metric: 42, max: 0 },
          rollback: ["restore summary aliases"],
          process: ["characterize", "patch", "test", "verify"],
        })}\n`,
      )

      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir }))
      await expect(runCli(["agent", "call-tool", "listAgentTasks", requestPath])).rejects.toThrow("invalid agent task")
      await expect(runCli(["agent", "tasks", outputDir])).rejects.toThrow("invalid agent task")
      await expect(runCli(["agent", "summary", outputDir])).rejects.toThrow("invalid agent task")

      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))
      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow("invalid agent task")
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed model evaluation artifacts before local JSON gateway replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-invalid-model-eval-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        join(outputDir, "model-evaluations.jsonl"),
        `${JSON.stringify({
          id: "model-eval-1",
          time: "2026-06-13T00:00:00.000Z",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
          source_attempt_ids: ["existing-attempt"],
          report: {
            case_count: "one",
            cause_top1_accuracy: 1,
            cause_top_k_accuracy: 1,
            playbook_top1_accuracy: 1,
            mean_reciprocal_rank: 1,
            calibration: { buckets: [] },
          },
        })}\n`,
      )

      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir }))
      await expect(runCli(["agent", "call-tool", "listModelEvaluations", requestPath])).rejects.toThrow(
        "invalid model evaluation artifact",
      )
      await expect(runCli(["agent", "model-evaluations", outputDir])).rejects.toThrow(
        "invalid model evaluation artifact",
      )
      await expect(runCli(["agent", "summary", outputDir])).rejects.toThrow("invalid model evaluation artifact")

      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))
      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow(
        "invalid model evaluation artifact",
      )
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed run summary before local JSON gateway replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-tool-gateway-invalid-summary-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "request.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      await writeFile(join(outputDir, "summary.json"), JSON.stringify({ ...summary, run_id: 42 }))

      await writeFile(requestPath, JSON.stringify({ output_dir: outputDir }))
      await expect(runCli(["agent", "call-tool", "listRuns", requestPath])).rejects.toThrow("invalid run summary")

      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))
      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow("invalid run summary")
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("evaluates agent interface options through local JSON gateway replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-evaluation-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))

      await runCli(["agent", "evaluate-interface", requestPath], undefined, (line) => lines.push(line))

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        schema_version: 1,
        output_dir: outputDir,
        real_protocol_support: false,
        local_json_tool_gateway: {
          status: "experimental",
          real_protocol_support: false,
          run_mode_tools_enabled: false,
        },
        architecture_report: {
          fixture_id: "artifact-backed-interface-evaluation",
          real_protocol_support: false,
          recommended_option: "blended-mcp-code-mode-skills",
        },
        experiment_plan: {
          recommended_option: "blended-mcp-code-mode-skills",
          autonomous_repair_enabled: false,
        },
      })
      expect(report.shadow_replay_results.map((result: { adapter_id: string }) => result.adapter_id)).toEqual([
        "cloudflare-code-mode-mcp",
        "tanstack-code-mode-skills",
        "blended-mcp-code-mode-skills",
      ])
      expect(report.shadow_replay_results.every((result: { status: string }) => result.status === "pass")).toBe(true)
      expect(
        report.shadow_replay_results.every(
          (result: { requested_mutations: unknown[] }) => result.requested_mutations.length === 0,
        ),
      ).toBe(true)
      expect(
        report.architecture_report.results.find(
          (result: { option: string }) => result.option === "blended-mcp-code-mode-skills",
        ).measurement,
      ).toMatchObject({
        source: "protocol-neutral-shadow-replay",
        adapter_id: "blended-mcp-code-mode-skills",
        real_protocol_support: false,
      })
      const blendedReplay = report.shadow_replay_results.find(
        (result: { adapter_id: string }) => result.adapter_id === "blended-mcp-code-mode-skills",
      )
      expect(blendedReplay).toMatchObject({
        local_json_gateway: "call-tools",
        real_protocol_support: false,
      })
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prepares a blended Code Mode dogfood workflow with source docs and detective context", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-blended-codemode-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await mkdir(join(root, "target", "src"), { recursive: true })
      await mkdir(join(root, "refs", "pattern-source"), { recursive: true })
      await writeFile(join(root, "target", "src", "app.ts"), "export const app = true\n")
      await writeFile(
        join(root, "refs", "pattern-source", "summary-pattern.ts"),
        "export function preserveAlias(label: string) { return { label, aliases: [label] } }\n",
      )
      const attemptsBefore = await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")
      await writeFile(
        requestPath,
        JSON.stringify({
          ...interfaceEvaluationRequest(outputDir),
          source_plan_request: {
            schema_version: 1,
            worktree_root: root,
            repair: {
              task_id: "summary-alias-regression",
              topic: "summary alias repair",
              allowed_paths: ["target/src/app.ts"],
            },
            sources: [
              {
                id: "pattern-source",
                kind: "local",
                path: "refs/pattern-source",
                purpose: "local pattern source for summary alias handling",
                include_extensions: [".ts"],
                context: {
                  mcp_documentation: [
                    {
                      server: "performance-lab-docs",
                      resource_uri: "performance-lab://docs/testing-governance",
                    },
                  ],
                  documentation: [
                    {
                      title: "Testing governance",
                      url: "https://example.com/performance-lab/testing-governance",
                    },
                  ],
                },
              },
            ],
            detective_work: {
              id: "closed-opencode-extension",
              package: "@vendor/opencode-extension",
              language: "javascript",
              runtime: "node",
            },
          },
          proof_targets: ["performance-lab", "pvo", "figops", "opencode"],
        }),
      )

      await runCli(["agent", "evaluate-interface", requestPath], undefined, (line) => lines.push(line))

      const report = JSON.parse(lines.join("\n"))
      expect(report.blended_dogfood_workflow).toMatchObject({
        status: "ready",
        selected_interface: {
          option: "blended-mcp-code-mode-skills",
          local_json_gateway: "call-tools",
          real_protocol_support: false,
        },
        safety: {
          max_mutation_scope: "read-only",
          provider_execution: false,
          target_execution: false,
          source_mutation: false,
          telemetry_export: false,
          autonomous_repair_enabled: false,
        },
        read_only_tool_script: {
          schema_version: 1,
          output_dir: outputDir,
          max_mutation_scope: "read-only",
        },
        replay: {
          status: "pass",
          tool_calls: 6,
        },
      })
      expect(
        report.blended_dogfood_workflow.read_only_tool_script.calls.map((call: { name: string }) => call.name),
      ).toEqual([
        "readAgentSession",
        "queryEvidence",
        "assessRepairFeasibility",
        "listRunEvents",
        "readEvidence",
        "compareBaseline",
      ])
      expect(report.blended_dogfood_workflow.evidence_layers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "run-artifacts", status: "ready" }),
          expect.objectContaining({ id: "typed-tool-surface", status: "ready" }),
          expect.objectContaining({ id: "source-code", status: "available" }),
          expect.objectContaining({ id: "mcp-documentation", status: "declared-context" }),
          expect.objectContaining({ id: "documentation", status: "declared-context" }),
          expect.objectContaining({ id: "detective-work", status: "planned" }),
        ]),
      )
      expect(report.blended_dogfood_workflow.proof_targets.map((target: { id: string }) => target.id)).toEqual([
        "performance-lab",
        "pvo",
        "figops",
        "opencode",
      ])
      expect(report.source_context_plan).toMatchObject({
        safety: {
          dry_run: true,
          network_execution: false,
          source_mutation: false,
          provider_execution: false,
          target_execution: false,
        },
        context_resolution_policy: {
          strategy: "combine-available-evidence",
          combines_available_layers: true,
          detective_work_when_context_missing: true,
        },
        detective_work: {
          status: "planned",
          target: {
            id: "closed-opencode-extension",
          },
        },
      })
      expect(report.repair_reference_context).toMatchObject({
        safety: {
          source_mutation: false,
          provider_execution: false,
          target_execution: false,
          telemetry_export: false,
        },
        reference_sources: [
          expect.objectContaining({
            id: "pattern-source",
            status: "read-only",
            files_selected: 1,
          }),
        ],
      })
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe(attemptsBefore)
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prepares a blended Code Mode dogfood workflow with MCP and docs context before source is available", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-blended-docs-only-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")
    const lines: string[] = []

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeFile(
        requestPath,
        JSON.stringify({
          ...interfaceEvaluationRequest(outputDir),
          source_plan_request: {
            schema_version: 1,
            worktree_root: root,
            repair: {
              task_id: "summary-alias-regression",
              topic: "summary alias repair",
              allowed_paths: ["target/src/app.ts"],
            },
            sources: [],
            context: {
              mcp_documentation: [
                {
                  server: "performance-lab-docs",
                  resource_uri: "performance-lab://docs/testing-governance",
                },
              ],
              documentation: [
                {
                  title: "Testing governance",
                  url: "https://example.com/performance-lab/testing-governance",
                },
              ],
            },
          },
        }),
      )

      await runCli(["agent", "evaluate-interface", requestPath], undefined, (line) => lines.push(line))

      const report = JSON.parse(lines.join("\n"))
      expect(report.blended_dogfood_workflow.evidence_layers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "source-code", status: "not-requested" }),
          expect.objectContaining({ id: "mcp-documentation", status: "declared-context" }),
          expect.objectContaining({ id: "documentation", status: "declared-context" }),
          expect.objectContaining({ id: "detective-work", status: "not-requested" }),
        ]),
      )
      expect(report.source_context_plan).toMatchObject({
        sources: [],
        declared_context: [
          expect.objectContaining({ kind: "mcp-documentation", status: "declared-context" }),
          expect.objectContaining({ kind: "documentation", status: "declared-context" }),
        ],
        repair_context_request: {
          reference_sources: [],
        },
        next_commands: [],
      })
      expect(report.repair_reference_context).toBeUndefined()
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects ambiguous agent interface evaluation requests before replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-invalid-request-"))
    const requestPath = join(root, "interface-evaluation.json")

    try {
      await mkdir(root, { recursive: true })
      const cases: Array<{ value: unknown; message: string }> = [
        {
          value: { ...interfaceEvaluationRequest(root), schema_version: undefined },
          message: "schema_version must be 1",
        },
        {
          value: { ...interfaceEvaluationRequest(root), schema_version: 2 },
          message: "schema_version must be 1",
        },
        {
          value: { ...interfaceEvaluationRequest(root), command: "bun run verify" },
          message: "unknown top-level field command",
        },
        {
          value: { ...interfaceEvaluationRequest(root), autonomous_repair_enabled: true },
          message: "unknown top-level field autonomous_repair_enabled",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              requirements: {
                requires_mcp_gateway: "true",
              },
            },
          }),
          message: "fixture.requirements.requires_mcp_gateway must be a boolean",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              requirements: {
                local_only: undefined,
              },
            },
          }),
          message: "fixture.requirements.local_only must be a boolean",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              requirements: {
                local_only: false,
              },
            },
          }),
          message: "fixture.requirements.local_only must be true",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              requirements: {
                max_mutation_scope: "write-source",
              },
            },
          }),
          message: "fixture.requirements.max_mutation_scope must not exceed append-only",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              requirements: {
                max_mutation_scope: "append-or-write",
              },
            },
          }),
          message: "fixture.requirements.max_mutation_scope must be read-only or append-only",
        },
        {
          value: interfaceEvaluationRequest(root, {
            fixture: {
              expected: {
                finding_id: "",
              },
            },
          }),
          message: "expected.finding_id is required",
        },
      ]

      for (const item of cases) {
        await writeFile(requestPath, JSON.stringify(item.value))
        await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow(item.message)
      }
      expect(await Bun.file(join(root, "agent-attempts.jsonl")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects incomplete run directories before interface evaluation scoring", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-missing-artifacts-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))

      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow(
        "output_dir is not a complete Performance Lab run directory: missing summary.json",
      )
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("requires the run manifest before interface evaluation scoring", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-missing-manifest-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await rm(join(outputDir, "manifest.json"), { force: true })
      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))

      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow(
        "output_dir is not a complete Performance Lab run directory: missing manifest.json",
      )
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("requires required run artifacts before interface evaluation scoring", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-missing-run-events-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await rm(join(outputDir, "run-events.jsonl"), { force: true })
      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))

      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow(
        "output_dir is not a complete Performance Lab run directory: missing run-events.jsonl",
      )
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed run manifests before interface evaluation scoring", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-interface-malformed-manifest-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "interface-evaluation.json")

    try {
      await writeAgentToolGatewayFixture(outputDir)
      await writeFile(join(outputDir, "manifest.json"), JSON.stringify({ id: 42, output_dir: outputDir }))
      await writeFile(requestPath, JSON.stringify(interfaceEvaluationRequest(outputDir)))

      await expect(runCli(["agent", "evaluate-interface", requestPath])).rejects.toThrow("invalid run manifest")
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("exports a redacted telemetry envelope through the local telemetry sink", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-telemetry-cli-"))
    const envelopePath = join(root, "envelope.json")
    const exportDir = join(root, "export")
    const lines: string[] = []

    try {
      await writeFile(
        envelopePath,
        JSON.stringify(
          redactTelemetryEnvelope(
            createTelemetryEnvelope({
              id: "telemetry-1",
              time: "2026-06-13T00:00:00.000Z",
              consent: "diagnostic-outcomes",
              pack_id: dogfoodKnowledgePack.id,
              pack_version: dogfoodKnowledgePack.version,
              finding_id: "summary-alias",
              heuristic_id: "summary-label-alias-regression",
              playbook_id: "preserve-label-aliases-with-collision-tests",
              verification_workload: "opencode-memory-harness",
              outcome: "accepted",
              metrics: [{ metric: "failing_tests", before: 2, after: 0 }],
              metadata: { platform: "win32", runtime: "bun", app: "opencode" },
            }),
          ),
        ),
      )

      await runCli(
        [
          "agent",
          "telemetry-export",
          envelopePath,
          exportDir,
          "--consent",
          "diagnostic-outcomes",
          "--id",
          "cli-bundle",
        ],
        undefined,
        (line) => lines.push(line),
      )

      expect(JSON.parse(lines.join("\n"))).toEqual({
        status: "submitted",
        sink_id: "local-file",
        location: join(exportDir, "cli-bundle.json"),
      })
      expect(await Bun.file(join(exportDir, "cli-bundle.json")).exists()).toBe(true)
      expect(await Bun.file(join(exportDir, "cli-bundle.consent.json")).exists()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed nested telemetry envelopes before sink writes", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-telemetry-invalid-nested-"))
    const envelopePath = join(root, "envelope.json")
    const exportDir = join(root, "export")
    const envelope = redactTelemetryEnvelope(
      createTelemetryEnvelope({
        id: "telemetry-invalid-nested",
        time: "2026-06-13T00:00:00.000Z",
        consent: "diagnostic-outcomes",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        finding_id: "summary-alias",
        heuristic_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
        verification_workload: "opencode-memory-harness",
        outcome: "accepted",
        metrics: [{ metric: "failing_tests", before: 2, after: 0 }],
        metadata: { platform: "win32", runtime: "bun", app: "opencode" },
      }),
    )

    try {
      await writeFile(
        envelopePath,
        JSON.stringify({
          ...envelope,
          metrics: [{ metric: 42, before: 2, after: 0 }],
          metadata: { platform: { local_path: "C:/Users/Wilson/private" }, runtime: "bun" },
        }),
      )

      await expect(
        runCli([
          "agent",
          "telemetry-export",
          envelopePath,
          exportDir,
          "--consent",
          "diagnostic-outcomes",
          "--id",
          "cli-bundle",
        ]),
      ).rejects.toThrow("invalid telemetry envelope")
      expect(await Bun.file(join(exportDir, "cli-bundle.json")).exists()).toBe(false)
      expect(await Bun.file(join(exportDir, "cli-bundle.consent.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects invalid externally supplied agent JSON artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-invalid-json-"))
    const outputDir = join(root, "run")
    const invalidAttempt = join(root, "invalid-attempt.json")
    const invalidEnvelope = join(root, "invalid-envelope.json")

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(invalidAttempt, JSON.stringify({ id: "attempt-without-required-fields", status: "accepted" }))
      await writeFile(invalidEnvelope, JSON.stringify({ id: "telemetry-without-required-fields" }))

      await expect(runCli(["agent", "append-attempt", outputDir, invalidAttempt])).rejects.toThrow(
        "invalid agent repair attempt",
      )
      await expect(
        runCli([
          "agent",
          "telemetry-export",
          invalidEnvelope,
          join(root, "export"),
          "--consent",
          "diagnostic-outcomes",
        ]),
      ).rejects.toThrow("invalid telemetry envelope")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs and verifies a scripted agent attempt through policy gates", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-attempt-cli-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "attempt-request.json")
    const attemptPath = join(root, "attempt.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(requestPath, JSON.stringify(scriptedAttemptRequest()))

      await runCli(["agent", "run-attempt", outputDir, requestPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        id: "cli-scripted-attempt",
        status: "accepted",
      })

      const attempts = (await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(attempts).toHaveLength(1)
      expect(attempts[0]).toMatchObject({
        id: "cli-scripted-attempt",
        status: "accepted",
        agent: { id: "scripted-cli-adapter", kind: "custom" },
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        steps: [
          { name: "characterize", passed: true },
          { name: "patch", passed: true },
          { name: "test", passed: true },
          { name: "verify", passed: true },
        ],
        verification: { metric: "failing_tests", before: 2, after: 0 },
        rejection_reasons: [],
      })
      expect(attempts[0].source_control).toBeDefined()
      expect(attempts[0].sandbox_policy).toBeDefined()
      expect(attempts[0].command_policy).toBeDefined()

      await writeFile(attemptPath, JSON.stringify(attempts[0]))
      lines.length = 0
      await runCli(["agent", "verify-attempt", attemptPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        status: "pass",
        id: "cli-scripted-attempt",
        reasons: [],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs a scripted target-app attempt from the run's scoped agent task", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-target-attempt-cli-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const targetSrc = join(targetDir, "src")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(targetSrc, { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeTargetAttemptRunFixture(outputDir, targetDir)
      await writeFile(requestPath, JSON.stringify(targetScriptedAttemptRequest(outputDir, targetDir)))

      await runCli(["agent", "run-attempt", outputDir, requestPath], undefined, (line) => lines.push(line))

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        id: "target-scripted-attempt",
        status: "accepted",
      })
      const [attempt] = (await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(attempt).toMatchObject({
        id: "target-scripted-attempt",
        status: "accepted",
        finding_id: "memory.rss-growth",
        heuristic_id: "artifact-backed-agent-task",
        playbook_id: "agent-task-memory.rss-growth",
        changed_files: ["src/memory.ts"],
        command_policy: {
          allowed_paths: [targetSrc],
          allowed_commands: [
            expect.objectContaining({ argv_prefix: ["bun", "test", "src/memory.test.ts"] }),
            expect.objectContaining({ argv_prefix: ["bun", "run", "verify"] }),
          ],
        },
        verification: { metric: "delta_rss_bytes", before: 8_000_000, after: 0 },
        rejection_reasons: [],
      })
      expect(attempt.sandbox_policy.filesystem.allowed_paths).toEqual([targetSrc])
      expect(attempt.source_control.worktree.path).toBe(targetDir)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records rollback artifacts when a human review rejects a patched attempt", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-review-rollback-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeTargetAttemptRunFixture(outputDir, targetDir)
      await writeFile(requestPath, JSON.stringify(targetScriptedAttemptRequest(outputDir, targetDir)))

      await runCli(["agent", "run-attempt", outputDir, requestPath], undefined, () => {})
      await runCli(
        [
          "agent",
          "review-attempt-id",
          outputDir,
          "target-scripted-attempt",
          "--decision",
          "reject",
          "--reviewer",
          "wilson",
          "--reason",
          "manual review rejected the patch",
        ],
        undefined,
        (line) => lines.push(line),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-reviews.jsonl",
        output_dir: outputDir,
        attempt_id: "target-scripted-attempt",
        decision: "reject",
      })
      const [rollback] = (await readFile(join(outputDir, "agent-rollbacks.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(rollback).toMatchObject({
        attempt_id: "target-scripted-attempt",
        trigger: "review-rejected",
        rollback_required: true,
        changed_files: ["src/memory.ts"],
        rollback: ["memory.rss-growth did not improve on the verification workload"],
        review: {
          decision: "reject",
          reviewer: "wilson",
          reasons: ["manual review rejected the patch"],
        },
      })
      expect(await Bun.file(join(outputDir, "agent-patch-rejections.jsonl")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans a target-app attempt template from the run's scoped agent task", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-target-attempt-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-shell")
    const sourceRoot = join(root, "source-app")
    const targetSrc = join(sourceRoot, "src")
    const lines: string[] = []

    try {
      await mkdir(targetDir, { recursive: true })
      await mkdir(targetSrc, { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeTargetAttemptRunFixture(outputDir, targetDir, {
        sourceRoot,
        env: { mode: "explicit", explicit: { SECRET_TOKEN: "super-secret" }, allowlist: ["PATH"] },
      })

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(lines.join("\n")).not.toContain("super-secret")
      expect(plan).toMatchObject({
        status: "ready",
        selected_finding: {
          finding_id: "memory.rss-growth",
        },
        task: {
          allowed_paths: [targetSrc],
          required_tests: ["bun test src/memory.test.ts"],
          success_threshold: { metric: "delta_rss_bytes", max: 4_000_000 },
        },
        characterization_gate: {
          schema_version: 1,
          status: "required-before-patch",
          finding_id: "memory.rss-growth",
          metric: "delta_rss_bytes",
          minimum_repetitions: 2,
          required_artifacts: ["summary.json", "evidence.jsonl", "agent-tasks.jsonl", "samples.jsonl"],
          decision_policy: {
            patch_allowed_only_after: "stable-characterization",
            stable_if: [
              "same finding_id appears in at least 2 runs",
              "delta_rss_bytes remains above the task success threshold",
              "dominant process/source label remains the same when present",
            ],
          },
        },
        attempt_request_template: {
          schema_version: 1,
          status: "draft",
          scripted_request: {
            adapter_mode: "scripted",
            evidence: expect.objectContaining({ finding_id: "memory.rss-growth" }),
            evidence_paths: [join(outputDir, "evidence.jsonl")],
            source_control: {
              repository: { root: sourceRoot },
              worktree: { path: sourceRoot, clean_before: true },
              patch: { changed_files: ["src/replace-with-file"] },
            },
            sandbox_policy: {
              env: {
                mode: "explicit",
                explicit: { SECRET_TOKEN: "replace-with-explicit-env-value" },
                allowlist: ["PATH"],
              },
              filesystem: {
                write: "allowed-paths-only",
                allowed_paths: [targetSrc],
              },
            },
            script: {
              patch: { changed_files: ["src/replace-with-file"] },
              verify: { metric: "delta_rss_bytes", after: 4_000_000 },
            },
          },
          command_request: {
            adapter_mode: "command",
            command: {
              cwd: sourceRoot,
              timeout_ms: 120000,
            },
          },
        },
      })
      expect(await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8")).toBe("")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans from the highest-signal duplicate finding evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-duplicate-finding-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeDuplicateMemoryTargetAttemptRunFixture(outputDir, targetDir)

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        status: "ready",
        selected_finding: {
          finding_id: "memory.rss-growth",
        },
        task: {
          success_threshold: { metric: "delta_rss_bytes", max: 37_600_000 },
        },
        characterization_gate: {
          finding_id: "memory.rss-growth",
          metric: "delta_rss_bytes",
          required_artifacts: ["summary.json", "evidence.jsonl", "agent-tasks.jsonl", "samples.jsonl"],
        },
        attempt_request_template: {
          scripted_request: {
            evidence: {
              measured_facts: expect.arrayContaining([{ metric: "delta_rss_bytes", after: 47_000_000, unit: "bytes" }]),
            },
            script: {
              verify: { metric: "delta_rss_bytes", after: 37_600_000 },
            },
          },
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans a speed characterization gate from timing evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-speed-gate-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeSpeedTargetAttemptRunFixture(outputDir, targetDir)

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan).toMatchObject({
        status: "ready",
        selected_finding: {
          finding_id: "speed.duration-regression",
        },
        task: {
          required_tests: ["bun test src/speed.test.ts"],
          success_threshold: { metric: "p95_ms", max: 180 },
        },
        characterization_gate: {
          schema_version: 1,
          status: "required-before-patch",
          finding_id: "speed.duration-regression",
          metric: "p95_ms",
          minimum_repetitions: 2,
          required_artifacts: ["summary.json", "evidence.jsonl", "agent-tasks.jsonl", "measurements.jsonl"],
          decision_policy: {
            patch_allowed_only_after: "stable-characterization",
            stable_if: [
              "same finding_id appears in at least 2 runs",
              "p95_ms remains above the task success threshold",
              "dominant process/source label remains the same when present",
            ],
          },
        },
      })
      expect(plan.attempt_request_template.scripted_request.script.verify.metric).toBe("p95_ms")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not produce a command attempt template for command-incompatible task network policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-plan-network-none-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeTargetAttemptRunFixture(outputDir, targetDir, {
        network: { mode: "none", allowlist: [] },
      })

      await runCli(["agent", "plan-next", outputDir], undefined, (line) => lines.push(line))

      const plan = JSON.parse(lines.join("\n"))
      expect(plan.attempt_request_template.command_request).toBeUndefined()
      expect(plan.attempt_request_template.command_request_unavailable).toEqual({
        reason: "command adapters require sandbox_policy.network.mode to be local-loopback-only or allowlist",
      })
      expect(plan.attempt_request_template.scripted_request.sandbox_policy.network).toEqual({
        mode: "none",
        allowlist: [],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects target-app attempts that patch outside the run's scoped agent task", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-target-attempt-outside-"))
    const outputDir = join(root, "run")
    const targetDir = join(root, "target-app")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(join(targetDir, "src"), { recursive: true })
      await mkdir(outputDir, { recursive: true })
      await writeTargetAttemptRunFixture(outputDir, targetDir)
      const request = targetScriptedAttemptRequest(outputDir, targetDir)
      request.source_control.patch.changed_files = ["package.json"]
      request.script.patch.changed_files = ["package.json"]
      await writeFile(requestPath, JSON.stringify(request))

      await runCli(["agent", "run-attempt", outputDir, requestPath], undefined, (line) => lines.push(line))

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        id: "target-scripted-attempt",
        status: "rejected",
      })
      const [attempt] = (await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(attempt).toMatchObject({
        status: "rejected",
        changed_files: [],
        rejection_reasons: ["source-control handoff changed files outside allowed paths"],
      })
      expect(attempt.command_policy.allowed_paths).toEqual([join(targetDir, "src")])
      const [rejection] = (await readFile(join(outputDir, "agent-patch-rejections.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(rejection).toMatchObject({
        attempt_id: "target-scripted-attempt",
        status: "rejected",
        stage: "pre-patch-policy",
        reasons: ["source-control handoff changed files outside allowed paths"],
        changed_files: [],
        declared_changed_files: ["package.json"],
        allowed_paths: [join(targetDir, "src")],
        rollback: ["memory.rss-growth did not improve on the verification workload"],
      })
      const [rollback] = (await readFile(join(outputDir, "agent-rollbacks.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(rollback).toMatchObject({
        attempt_id: "target-scripted-attempt",
        trigger: "patch-rejected",
        rollback_required: false,
        reasons: ["source-control handoff changed files outside allowed paths"],
        rollback: ["memory.rss-growth did not improve on the verification workload"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects unsafe scripted agent attempts and unverifiable records", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-run-attempt-reject-cli-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "attempt-request.json")
    const unsafeAttemptPath = join(root, "unsafe-attempt.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(
        requestPath,
        JSON.stringify(
          scriptedAttemptRequest({
            attempt_id: "cli-scripted-mismatch",
            patch_changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"],
          }),
        ),
      )

      await runCli(["agent", "run-attempt", outputDir, requestPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-scripted-mismatch",
        status: "rejected",
      })
      const [attempt] = (await readFile(join(outputDir, "agent-attempts.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(attempt).toMatchObject({
        status: "rejected",
        rejection_reasons: ["patch changed files do not match source-control handoff"],
      })
      const [rejection] = (await readFile(join(outputDir, "agent-patch-rejections.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(rejection).toMatchObject({
        attempt_id: "cli-scripted-mismatch",
        status: "rejected",
        stage: "patch-handoff",
        reasons: ["patch changed files do not match source-control handoff"],
        declared_changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      })
      const [rollback] = (await readFile(join(outputDir, "agent-rollbacks.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(rollback).toMatchObject({
        attempt_id: "cli-scripted-mismatch",
        trigger: "patch-rejected",
        rollback_required: true,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"],
      })

      await writeFile(unsafeAttemptPath, JSON.stringify({ id: "minimal", status: "inconclusive" }))
      lines.length = 0
      await runCli(["agent", "verify-attempt", unsafeAttemptPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        status: "fail",
        id: "minimal",
        reasons: [
          "invalid agent repair attempt: agent must be an object; finding_id is required; heuristic_id is required; playbook_id is required; steps must be an array; changed_files must be an array; rejection_reasons must be an array; learning_observation must be an object",
        ],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("checks module structure and scaffolds new module layers", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-module-cli-"))
    const lines: string[] = []

    try {
      await runCli(["modules", "check", repoRoot], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toMatchObject({ status: "pass" })

      lines.length = 0
      await runCli(["modules", "scaffold", "new-diagnostic-slice", root], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toEqual({
        scaffolded: "new-diagnostic-slice",
        module_root: join(root, "new-diagnostic-slice"),
        unused_layers: [],
      })
      for (const layer of ["Domain", "Application", "Infrastructure", "PublicAPI", "Tests"]) {
        expect(
          await Bun.file(
            join(root, "new-diagnostic-slice", layer, layer === "PublicAPI" ? "index.ts" : "README.md"),
          ).exists(),
        ).toBe(true)
      }

      lines.length = 0
      await runCli(
        [
          "modules",
          "scaffold",
          "thin-policy-slice",
          root,
          "--unused-layer",
          "Application",
          "--unused-layer",
          "Infrastructure",
        ],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toEqual({
        scaffolded: "thin-policy-slice",
        module_root: join(root, "thin-policy-slice"),
        unused_layers: ["Application", "Infrastructure"],
      })
      expect(await Bun.file(join(root, "thin-policy-slice", "module.json")).json()).toMatchObject({
        unused_layers: ["Application", "Infrastructure"],
      })
      expect(await Bun.file(join(root, "thin-policy-slice", "Domain", "README.md")).exists()).toBe(true)
      expect(await Bun.file(join(root, "thin-policy-slice", "PublicAPI", "index.ts")).exists()).toBe(true)
      expect(await Bun.file(join(root, "thin-policy-slice", "Application")).exists()).toBe(false)
      expect(await Bun.file(join(root, "thin-policy-slice", "Infrastructure")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function summaryFor(config: HarnessConfig, overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    run_id: config.version_label ?? "run",
    workload: config.workload,
    started_at: "2026-01-01T00:00:00.000Z",
    finished_at: "2026-01-01T00:01:00.000Z",
    output_dir: `out-${config.version_label ?? config.workload}`,
    repo_dir: "repo",
    samples: 0,
    steps: config.steps,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [],
    heap_snapshots: [],
    ...overrides,
  }
}

function targetImproveRequest(root: string, overrides: Record<string, any> = {}) {
  const targetDir = join(root, "target-app")
  const base = {
    schema_version: 1,
    target: {
      id: "fixture-target",
      kind: "desktop",
      command: "bun",
      args: ["run", "dev"],
      cwd: targetDir,
      env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
    },
    measurement: {
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: 250,
      cache_mode: "off",
      output_root: join(root, "runs"),
    },
    improvement_scope: {
      source_root: targetDir,
      allowed_paths: ["src"],
      required_tests: ["bun test"],
      verification: { command: "bun run verify" },
    },
  }
  return {
    ...base,
    ...overrides,
    target: {
      ...base.target,
      ...overrides.target,
    },
    measurement: {
      ...base.measurement,
      ...overrides.measurement,
    },
    improvement_scope: {
      ...base.improvement_scope,
      ...overrides.improvement_scope,
      verification: {
        ...base.improvement_scope.verification,
        ...overrides.improvement_scope?.verification,
      },
    },
  }
}

type CrossLanguageTargetFixture =
  | {
      id: string
      status: "ready"
      cwd: string
      command: string
      args: string[]
    }
  | {
      id: string
      status: "skipped"
      reason: string
    }

async function createCrossLanguageTargetFixtures(root: string): Promise<CrossLanguageTargetFixture[]> {
  const javascriptCli = await writeTargetFixture(root, "javascript-cli", {
    script_path: ["src", "app.js"],
    contents: `
setTimeout(() => process.exit(0), 750)
process.on("SIGTERM", () => process.exit(0))
`,
    command: process.execPath,
    args: ["src/app.js"],
  })

  const nodeCommand = await firstAvailableCommand([
    { command: "node", version_args: ["--version"], run_prefix_args: [] },
  ])
  const nodeCli = nodeCommand
    ? await writeTargetFixture(root, "node-cli", {
        script_path: ["src", "app.js"],
        contents: `
setTimeout(() => process.exit(0), 750)
process.on("SIGTERM", () => process.exit(0))
`,
        command: nodeCommand.command,
        args: [...nodeCommand.run_prefix_args, "src/app.js"],
      })
    : ({ id: "node-cli", status: "skipped", reason: "node toolchain unavailable" } satisfies CrossLanguageTargetFixture)

  const httpServer = await writeTargetFixture(root, "local-http-server", {
    script_path: ["src", "server.js"],
    contents: `
const http = require("node:http")
const server = http.createServer((_, response) => response.end("ok"))
server.listen(0, "127.0.0.1")
process.on("SIGTERM", () => server.close(() => process.exit(0)))
setTimeout(() => server.close(() => process.exit(0)), 750)
`,
    command: process.execPath,
    args: ["src/server.js"],
  })

  const pythonCommand = await firstAvailableCommand([
    { command: "python", version_args: ["--version"], run_prefix_args: [] },
    { command: "python3", version_args: ["--version"], run_prefix_args: [] },
    { command: "py", version_args: ["-3", "--version"], run_prefix_args: ["-3"] },
  ])
  const pythonCli = pythonCommand
    ? await writeTargetFixture(root, "python-cli", {
        script_path: ["src", "app.py"],
        contents: `
import signal
import sys
import time

def stop(_signum, _frame):
    sys.exit(0)

signal.signal(signal.SIGTERM, stop)
time.sleep(0.75)
`,
        command: pythonCommand.command,
        args: [...pythonCommand.run_prefix_args, "src/app.py"],
      })
    : ({ id: "python-cli", status: "skipped", reason: "python toolchain unavailable" } satisfies CrossLanguageTargetFixture)

  const goCli = (await commandSucceeds("go", ["version"]))
    ? await writeTargetFixture(root, "go-cli", {
        script_path: ["src", "main.go"],
        contents: `
package main

import "time"

func main() {
	time.Sleep(750 * time.Millisecond)
}
`,
        command: "go",
        args: ["run", "src/main.go"],
      })
    : ({ id: "go-cli", status: "skipped", reason: "go toolchain unavailable" } satisfies CrossLanguageTargetFixture)

  return [javascriptCli, nodeCli, httpServer, pythonCli, goCli]
}

async function writeTargetFixture(
  root: string,
  id: string,
  input: {
    script_path: string[]
    contents: string
    command: string
    args: string[]
  },
): Promise<CrossLanguageTargetFixture> {
  const cwd = join(root, id)
  const scriptPath = join(cwd, ...input.script_path)
  await mkdir(join(cwd, "src"), { recursive: true })
  await writeFile(scriptPath, input.contents.trimStart())
  return {
    id,
    status: "ready",
    cwd,
    command: input.command,
    args: input.args,
  }
}

async function firstAvailableCommand(
  commands: Array<{ command: string; version_args: string[]; run_prefix_args: string[] }>,
) {
  for (const command of commands) {
    if (await commandSucceeds(command.command, command.version_args)) {
      return { command: command.command, run_prefix_args: command.run_prefix_args }
    }
  }
  return undefined
}

async function commandSucceeds(command: string, args: string[]) {
  try {
    return (await Bun.spawn([command, ...args], { stdout: "ignore", stderr: "ignore" }).exited.catch(() => 1)) === 0
  } catch {
    return false
  }
}

async function pathExists(path: string) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function parseJsonl(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

async function writeCampaignRunArtifacts(outputDir: string, summary: RunSummary, config: HarnessConfig) {
  await mkdir(outputDir, { recursive: true })
  await writeFile(
    join(outputDir, "manifest.json"),
    JSON.stringify({
      id: summary.run_id,
      started_at: summary.started_at,
      cwd: repoRoot,
      repo_dir: summary.repo_dir,
      output_dir: outputDir,
      config,
      subject: { opencode_command: "opencode", opencode_args: [] },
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
  await writeFile(join(outputDir, "summary.md"), "# Campaign run\n")
  await writeEmptyRequiredRunStreams(outputDir)
  await writeFile(join(outputDir, "evidence.jsonl"), "")
  await writeFile(join(outputDir, "agent-tasks.jsonl"), "")
  await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
  await writeFile(join(outputDir, "model-evaluations.jsonl"), "")
}

async function writeManifestImprovementScope(
  outputDir: string,
  scope: NonNullable<HarnessConfig["agent_improvement_scope"]>,
) {
  const manifestPath = join(outputDir, "manifest.json")
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  await writeFile(
    manifestPath,
    JSON.stringify({
      ...manifest,
      config: {
        ...manifest.config,
        agent_improvement_scope: scope,
      },
    }),
  )
}

async function writeAgentToolGatewayFixture(outputDir: string) {
  await mkdir(outputDir, { recursive: true })
  await writeFile(
    join(outputDir, "manifest.json"),
    JSON.stringify({
      id: "tool-gateway-run",
      started_at: "2026-06-13T00:00:00.000Z",
      cwd: repoRoot,
      repo_dir: repoRoot,
      output_dir: outputDir,
      config: { workload: "opencode-memory-harness" },
      subject: { opencode_command: "opencode", opencode_args: [] },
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
  await writeFile(
    join(outputDir, "summary.json"),
    JSON.stringify({
      run_id: "tool-gateway-run",
      workload: "opencode-memory-harness",
      started_at: "2026-06-13T00:00:00.000Z",
      finished_at: "2026-06-13T00:01:00.000Z",
      output_dir: outputDir,
      repo_dir: repoRoot,
      samples: 2,
      steps: 1,
      measurements: 0,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      evidence_records: 2,
      agent_tasks: 1,
      agent_attempts: { total: 1, accepted: 0, rejected: 0, inconclusive: 1 },
      model_evaluations: 1,
      findings: [
        {
          id: "summary-alias-regression",
          severity: "critical",
          title: "Summary aliases regressed",
          detail: "The summary contract no longer preserves label aliases.",
        },
      ],
      heap_snapshots: ["heap-snapshots/private.heapsnapshot"],
      baseline_comparison: {
        source_run_id: "baseline-run",
        source_output_dir: join(outputDir, "..", "baseline"),
        current_run_id: "tool-gateway-run",
        highest_status: "regressed",
        metrics: [
          {
            label: "summary",
            metric: "failing_tests",
            baseline: 0,
            current: 2,
            delta: 2,
            ratio: 2,
            direction: "lower-is-better",
            status: "regressed",
          },
        ],
      },
    } satisfies RunSummary),
  )
  await writeFile(join(outputDir, "summary.md"), "# Tool gateway run\n")
  await writeFile(
    join(outputDir, "assessments.json"),
    JSON.stringify({
      schema_version: 1,
      product: "performance-lab",
      purpose: "run-assessments",
      run_id: "tool-gateway-run",
      output_dir: outputDir,
      generated_at: "2026-06-13T00:01:00.000Z",
      measurement_mode: "combined",
      entries: runAssessmentDefinitions.map((assessment) => ({
        id: assessment.id,
        title: assessment.title,
        profile: assessment.default_profile,
        requested: assessment.id === "resources",
        status:
          assessment.id === "resources"
            ? "supported"
            : assessment.id === "correctness" || assessment.id === "compatibility"
              ? "partial"
              : assessment.id === "security" || assessment.id === "observability" || assessment.id === "supply_chain"
                ? "unknown"
                : "skipped",
        summary: `${assessment.title} fixture status.`,
        evidence_refs:
          assessment.id === "resources"
            ? ["resources.jsonl", "summary.json#resource_samples"]
            : assessment.id === "correctness"
              ? ["manifest.json#agent_improvement_scope"]
              : [],
        notes: [],
        ...(assessment.id === "security" ? { active_checks_enabled: false } : {}),
      })),
    }),
  )
  await writeEmptyRequiredRunStreams(outputDir)
  await writeFile(
    join(outputDir, "evidence.jsonl"),
    `${JSON.stringify({
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
      symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })}\n${JSON.stringify({
      finding_id: "unrelated-finding",
      measured_facts: [{ metric: "rss_bytes", before: 10, after: 10, unit: "bytes" }],
      symptoms: [],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })}\n`,
  )
  await writeFile(
    join(outputDir, "agent-tasks.jsonl"),
    `${JSON.stringify({
      finding_id: "summary-alias-regression",
      evidence_paths: [join(outputDir, "evidence.jsonl")],
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
      commands: ["bun run verify"],
      command_policy: {
        schema_version: 1,
        id: "policy-summary-alias-regression",
        default_action: "deny",
        allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
        allowed_commands: [
          {
            argv_prefix: ["bun", "run", "verify"],
            cwd: "repo-root",
            purpose: "verify",
            output: "summary-and-artifact",
          },
        ],
        blocked_commands: [],
        env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
        network: { mode: "local-loopback-only", allowlist: [] },
        timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
        destructive_operations: "harness-owned-output-only",
      },
      verification_workload: "opencode-memory-harness",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["restore summary aliases"],
      process: ["characterize", "patch", "test", "verify"],
    })}\n`,
  )
  await writeFile(
    join(outputDir, "agent-attempts.jsonl"),
    `${JSON.stringify(externalAttempt("existing-attempt", "inconclusive"))}\n`,
  )
  await writeFile(
    join(outputDir, "model-evaluations.jsonl"),
    `${JSON.stringify({
      id: "model-eval-1",
      time: "2026-06-13T00:00:00.000Z",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      source_attempt_ids: ["existing-attempt"],
      report: {
        case_count: 1,
        cause_top1_accuracy: 1,
        cause_top_k_accuracy: 1,
        playbook_top1_accuracy: 1,
        mean_reciprocal_rank: 1,
        brier_score: 0,
        expected_calibration_error: 0,
        calibration: { buckets: [] },
      },
    })}\n`,
  )
}

async function writeEmptyRequiredRunStreams(outputDir: string) {
  for (const artifact of [
    "samples.jsonl",
    "steps.jsonl",
    "run-events.jsonl",
    "measurements.jsonl",
    "resources.jsonl",
    "native-diagnostics.jsonl",
    "snapshots.jsonl",
  ]) {
    await writeFile(join(outputDir, artifact), "")
  }
}

function interfaceEvaluationRequest(outputDir: string, overrides: Record<string, any> = {}) {
  const base = {
    schema_version: 1,
    output_dir: outputDir,
    fixture: {
      id: "artifact-backed-interface-evaluation",
      prompt: "Compare local-only Cloudflare, TanStack, and blended agent-interface options against this run.",
      requirements: {
        max_prompt_tokens: 900,
        requires_code_mode: true,
        requires_mcp_gateway: true,
        requires_persistent_skills: true,
        requires_progressive_disclosure: true,
        local_only: true,
        max_mutation_scope: "append-only",
      },
      expected: {
        finding_id: "summary-alias-regression",
        cause_id: "summary-label-alias-regression",
        playbook_id: "preserve-label-aliases-with-collision-tests",
      },
    },
  }
  const fixture = overrides.fixture ?? {}
  return {
    ...base,
    ...overrides,
    fixture: {
      ...base.fixture,
      ...fixture,
      requirements: {
        ...base.fixture.requirements,
        ...fixture.requirements,
      },
      expected: {
        ...base.fixture.expected,
        ...fixture.expected,
      },
    },
  }
}

function scriptedAttemptRequest(
  input: {
    attempt_id?: string
    patch_changed_files?: string[]
  } = {},
) {
  const sourceChangedFiles = ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]
  const patchChangedFiles = input.patch_changed_files ?? sourceChangedFiles
  return {
    schema_version: 1,
    adapter_mode: "scripted",
    attempt_id: input.attempt_id ?? "cli-scripted-attempt",
    evidence: {
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    },
    evidence_paths: ["runs/summary/evidence.jsonl"],
    adapter: {
      id: "scripted-cli-adapter",
      kind: "custom",
      name: "Scripted CLI adapter",
      surface: "local-cli",
    },
    source_control: {
      provider: "local-git",
      repository: {
        root: "C:/Users/Wilson/dev/repos/performance-lab",
        default_branch: "main",
      },
      base: {
        ref: "main",
        commit: "abc123",
      },
      worktree: {
        branch: "codex/agent-summary-alias",
        path: "C:/Users/Wilson/dev/repos/performance-lab",
        clean_before: true,
      },
      patch: {
        path: "runs/summary/patch.diff",
        format: "unified-diff",
        changed_files: sourceChangedFiles,
      },
      review_state: "not-created",
    },
    sandbox_policy: {
      schema_version: 1,
      id: "sandbox-summary-alias",
      filesystem: {
        write: "allowed-paths-only",
        allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      },
      env: {
        mode: "allowlist",
        explicit: {},
        allowlist: ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"],
      },
      network: { mode: "local-loopback-only", allowlist: [] },
      process: { isolated: true, max_processes: 16 },
      cleanup: "harness-owned-output-only",
    },
    script: {
      characterize: { passed: true },
      patch: { passed: true, applied: true, changed_files: patchChangedFiles },
      test: { passed: true },
      verify: { passed: true, metric: "failing_tests", before: 2, after: 0 },
    },
  }
}

async function writeTargetAttemptRunFixture(
  outputDir: string,
  targetDir: string,
  options: {
    sourceRoot?: string
    env?: { mode: "explicit" | "allowlist" | "inherit"; explicit: Record<string, string>; allowlist: string[] }
    network?: { mode: "none" | "local-loopback-only" | "allowlist"; allowlist: string[] }
  } = {},
) {
  const sourceRoot = options.sourceRoot ?? targetDir
  const targetSrc = join(sourceRoot, "src")
  const env = options.env ?? { mode: "allowlist", explicit: {}, allowlist: ["PATH"] }
  const network = options.network ?? { mode: "local-loopback-only", allowlist: [] }
  const evidencePath = join(outputDir, "evidence.jsonl")
  await writeFile(
    join(outputDir, "manifest.json"),
    JSON.stringify({
      id: "target-attempt-run",
      started_at: "2026-06-13T00:00:00.000Z",
      cwd: targetDir,
      repo_dir: targetDir,
      output_dir: outputDir,
      config: {
        workload: "electron-pressure",
        target_app: { id: "fixture-target", kind: "desktop" },
        agent_improvement_scope: {
          source_root: sourceRoot,
          allowed_paths: ["src"],
          required_tests: ["bun test src/memory.test.ts"],
          verification: { command: "bun run verify" },
        },
      },
      subject: { opencode_command: "opencode", opencode_args: [] },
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
  await writeFile(
    join(outputDir, "summary.json"),
    JSON.stringify({
      run_id: "target-attempt-run",
      workload: "electron-pressure",
      started_at: "2026-06-13T00:00:00.000Z",
      finished_at: "2026-06-13T00:01:00.000Z",
      output_dir: outputDir,
      repo_dir: targetDir,
      samples: 2,
      steps: 1,
      measurements: 0,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      evidence_records: 1,
      agent_tasks: 1,
      agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
      model_evaluations: 0,
      findings: [
        {
          id: "memory.rss-growth",
          severity: "critical",
          title: "RSS grew",
          detail: "Target RSS grew across the workload.",
        },
      ],
      heap_snapshots: [],
    } satisfies RunSummary),
  )
  await writeFile(
    evidencePath,
    `${JSON.stringify({
      finding_id: "memory.rss-growth",
      measured_facts: [{ metric: "delta_rss_bytes", before: 8_000_000, after: 8_000_000, unit: "bytes" }],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })}\n`,
  )
  await writeFile(
    join(outputDir, "agent-tasks.jsonl"),
    `${JSON.stringify({
      finding_id: "memory.rss-growth",
      evidence_paths: [evidencePath],
      allowed_paths: [targetSrc],
      required_tests: ["bun test src/memory.test.ts"],
      commands: ["bun test src/memory.test.ts", "bun run verify"],
      command_policy: {
        schema_version: 1,
        id: "policy-memory.rss-growth",
        default_action: "deny",
        allowed_paths: [targetSrc],
        allowed_commands: [
          {
            argv_prefix: ["bun", "test", "src/memory.test.ts"],
            cwd: "repo-root",
            purpose: "test",
            output: "summary-and-artifact",
          },
          {
            argv_prefix: ["bun", "run", "verify"],
            cwd: "repo-root",
            purpose: "verify",
            output: "summary-and-artifact",
          },
        ],
        blocked_commands: [],
        env,
        network,
        timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
        destructive_operations: "harness-owned-output-only",
      },
      verification_workload: "electron-pressure",
      success_threshold: { metric: "delta_rss_bytes", max: 4_000_000 },
      rollback: ["memory.rss-growth did not improve on the verification workload"],
      process: ["characterize", "patch", "test", "verify"],
    })}\n`,
  )
  await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
  await writeFile(join(outputDir, "model-evaluations.jsonl"), "")
}

async function writeDuplicateMemoryTargetAttemptRunFixture(outputDir: string, targetDir: string) {
  const targetSrc = join(targetDir, "src")
  const evidencePath = join(outputDir, "evidence.jsonl")
  await writeTargetAttemptRunFixture(outputDir, targetDir)
  await writeFile(
    join(outputDir, "summary.json"),
    JSON.stringify({
      run_id: "target-duplicate-memory-run",
      workload: "electron-pressure",
      started_at: "2026-06-13T00:00:00.000Z",
      finished_at: "2026-06-13T00:01:00.000Z",
      output_dir: outputDir,
      repo_dir: targetDir,
      samples: 4,
      steps: 1,
      measurements: 0,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      evidence_records: 2,
      agent_tasks: 2,
      agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
      model_evaluations: 0,
      findings: [
        {
          id: "memory.rss-growth",
          severity: "warning",
          title: "RSS grew by 2 MB for harness",
          detail: "Harness root RSS grew slightly.",
          evidence: {
            label: "harness",
            delta_rss_bytes: 2_000_000,
            first_rss_bytes: 146_000_000,
            peak_rss_bytes: 148_000_000,
            rss_source: "root_rss_bytes",
          },
        },
        {
          id: "memory.rss-growth",
          severity: "warning",
          title: "RSS grew by 47 MB for electron-pressure",
          detail: "Target RSS grew after warmup.",
          evidence: {
            label: "electron-pressure",
            delta_rss_bytes: 47_000_000,
            first_rss_bytes: 60_000_000,
            peak_rss_bytes: 107_000_000,
            rss_source: "rss_bytes",
          },
        },
      ],
      heap_snapshots: [],
    } satisfies RunSummary),
  )
  await writeFile(
    evidencePath,
    `${JSON.stringify({
      finding_id: "memory.rss-growth",
      measured_facts: [
        { metric: "rss_bytes", before: 146_000_000, after: 148_000_000, unit: "bytes" },
        { metric: "delta_rss_bytes", after: 2_000_000, unit: "bytes" },
      ],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })}\n${JSON.stringify({
      finding_id: "memory.rss-growth",
      measured_facts: [
        { metric: "rss_bytes", before: 60_000_000, after: 107_000_000, unit: "bytes" },
        { metric: "delta_rss_bytes", after: 47_000_000, unit: "bytes" },
      ],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })}\n`,
  )
  const taskBase = {
    finding_id: "memory.rss-growth",
    evidence_paths: [evidencePath],
    allowed_paths: [targetSrc],
    required_tests: ["bun test src/memory.test.ts"],
    commands: ["bun test src/memory.test.ts", "bun run verify"],
    command_policy: {
      schema_version: 1,
      id: "policy-memory.rss-growth",
      default_action: "deny",
      allowed_paths: [targetSrc],
      allowed_commands: [
        {
          argv_prefix: ["bun", "test", "src/memory.test.ts"],
          cwd: "repo-root",
          purpose: "test",
          output: "summary-and-artifact",
        },
        {
          argv_prefix: ["bun", "run", "verify"],
          cwd: "repo-root",
          purpose: "verify",
          output: "summary-and-artifact",
        },
      ],
      blocked_commands: [],
      env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      network: { mode: "local-loopback-only", allowlist: [] },
      timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
      destructive_operations: "harness-owned-output-only",
    },
    verification_workload: "electron-pressure",
    rollback: ["memory.rss-growth did not improve on the verification workload"],
    process: ["characterize", "patch", "test", "verify"],
  }
  await writeFile(
    join(outputDir, "agent-tasks.jsonl"),
    `${JSON.stringify({ ...taskBase, success_threshold: { metric: "delta_rss_bytes", max: 1_600_000 } })}\n${JSON.stringify(
      {
        ...taskBase,
        success_threshold: { metric: "delta_rss_bytes", max: 37_600_000 },
      },
    )}\n`,
  )
}

async function writeSpeedTargetAttemptRunFixture(outputDir: string, targetDir: string) {
  const targetSrc = join(targetDir, "src")
  const evidencePath = join(outputDir, "evidence.jsonl")
  await writeTargetAttemptRunFixture(outputDir, targetDir)
  await writeFile(
    join(outputDir, "summary.json"),
    JSON.stringify({
      run_id: "target-speed-run",
      workload: "electron-pressure",
      started_at: "2026-06-13T00:00:00.000Z",
      finished_at: "2026-06-13T00:01:00.000Z",
      output_dir: outputDir,
      repo_dir: targetDir,
      samples: 0,
      steps: 1,
      measurements: 3,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      evidence_records: 1,
      agent_tasks: 1,
      agent_attempts: { total: 0, accepted: 0, rejected: 0, inconclusive: 0 },
      model_evaluations: 0,
      findings: [
        {
          id: "speed.duration-regression",
          severity: "critical",
          title: "Duration regressed",
          detail: "Target p95 operation timing regressed across the workload.",
        },
      ],
      heap_snapshots: [],
    } satisfies RunSummary),
  )
  await writeFile(
    evidencePath,
    `${JSON.stringify({
      finding_id: "speed.duration-regression",
      measured_facts: [{ metric: "p95_ms", before: 240, after: 240, unit: "ms" }],
      symptoms: [{ id: "p95-above-threshold", confidence: 0.82 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })}\n`,
  )
  await writeFile(
    join(outputDir, "agent-tasks.jsonl"),
    `${JSON.stringify({
      finding_id: "speed.duration-regression",
      evidence_paths: [evidencePath],
      allowed_paths: [targetSrc],
      required_tests: ["bun test src/speed.test.ts"],
      commands: ["bun test src/speed.test.ts", "bun run verify"],
      command_policy: {
        schema_version: 1,
        id: "policy-speed.duration-regression",
        default_action: "deny",
        allowed_paths: [targetSrc],
        allowed_commands: [
          {
            argv_prefix: ["bun", "test", "src/speed.test.ts"],
            cwd: "repo-root",
            purpose: "test",
            output: "summary-and-artifact",
          },
          {
            argv_prefix: ["bun", "run", "verify"],
            cwd: "repo-root",
            purpose: "verify",
            output: "summary-and-artifact",
          },
        ],
        blocked_commands: [],
        env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
        network: { mode: "local-loopback-only", allowlist: [] },
        timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
        destructive_operations: "harness-owned-output-only",
      },
      verification_workload: "electron-pressure",
      success_threshold: { metric: "p95_ms", max: 180 },
      rollback: ["speed.duration-regression did not improve on the verification workload"],
      process: ["characterize", "patch", "test", "verify"],
    })}\n`,
  )
}

function targetScriptedAttemptRequest(outputDir: string, targetDir: string) {
  const evidencePath = join(outputDir, "evidence.jsonl")
  const targetSrc = join(targetDir, "src")
  return {
    schema_version: 1,
    adapter_mode: "scripted",
    attempt_id: "target-scripted-attempt",
    evidence: {
      finding_id: "memory.rss-growth",
      measured_facts: [{ metric: "delta_rss_bytes", before: 8_000_000, after: 8_000_000, unit: "bytes" }],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    },
    evidence_paths: [evidencePath],
    adapter: {
      id: "scripted-target-adapter",
      kind: "custom",
      name: "Scripted target adapter",
      surface: "local-cli",
    },
    source_control: {
      provider: "local-git",
      repository: {
        root: targetDir,
        default_branch: "main",
      },
      base: {
        ref: "main",
        commit: "abc123",
      },
      worktree: {
        branch: "codex/target-memory",
        path: targetDir,
        clean_before: true,
      },
      patch: {
        path: "runs/target/patch.diff",
        format: "unified-diff",
        changed_files: ["src/memory.ts"],
      },
      review_state: "not-created",
    },
    sandbox_policy: {
      schema_version: 1,
      id: "sandbox-target-memory",
      filesystem: {
        write: "allowed-paths-only",
        allowed_paths: [targetSrc],
      },
      env: {
        mode: "allowlist",
        explicit: {},
        allowlist: ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"],
      },
      network: { mode: "local-loopback-only", allowlist: [] },
      process: { isolated: true, max_processes: 16 },
      cleanup: "harness-owned-output-only",
    },
    script: {
      characterize: { passed: true },
      patch: { passed: true, applied: true, changed_files: ["src/memory.ts"] },
      test: { passed: true },
      verify: { passed: true, metric: "delta_rss_bytes", before: 8_000_000, after: 0 },
    },
  }
}

function externalAttempt(id: string, status: "accepted" | "rejected" | "inconclusive") {
  return {
    id,
    status,
    agent: {
      id: "external-agent",
      kind: "custom",
      name: "External agent",
      surface: "local-cli",
    },
    finding_id: "summary-alias-regression",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    steps: [],
    changed_files: [],
    rejection_reasons: status === "accepted" ? [] : ["externally supplied attempt"],
    learning_observation: {
      id,
      time: "2026-06-13T00:00:00.000Z",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      finding_id: "summary-alias-regression",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: status,
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
    },
  }
}

async function writeWellKnownAgentManifest(root: string) {
  await mkdir(join(root, ".well-known", "performance-lab"), { recursive: true })
  await writeFile(
    join(root, ".well-known", "performance-lab", "agent.json"),
    JSON.stringify(createAgentCapabilityManifest()),
  )
}

function agentGuide() {
  return [
    "Use bun run verify before claiming completion.",
    "Follow characterize -> patch -> test -> verify.",
    "Do not enable autonomous repair by default.",
    "A local JSON tool gateway is not real MCP or ACP support.",
    "agent mcp-server",
    "agent mcp-conformance",
    "agent protocol-conformance",
    "agent adapter-scorecard",
    "supported read-only MCP stdio",
    "ACP bridge descriptor",
    "Do not upload artifacts.",
    "agent-tasks.jsonl",
    "agent-attempts.jsonl",
    "model-evaluations.jsonl",
    "run-events.jsonl",
    "agent release-gate",
    "agent environments",
    "agent improve-target",
    "agent run-target",
    "agent run-campaign",
    "agent drilldown-campaign",
    "agent optimize-campaign",
    "agent plan-whole-app-campaign",
    "agent repair-context",
    "agent review-attempt-id",
    "review_handoff",
    "campaign repair `allowed_paths` must stay inside",
    "Probe Mode",
    "Trace Mode",
    "Repair Mode",
    "reference sources",
    "provider gate",
    "pre-patch characterization proof",
    "--support-catalog <agent-adapter-support.json>",
    "evidence_refs",
    "conformance refs",
    "agent-reviews.jsonl",
    "accepted reviews",
    "Target runs derive `agent-tasks.jsonl` allowed paths and required tests from `TargetAppConfig.improvement_scope`",
  ].join("\n")
}

async function createMinimalModuleTree(root: string) {
  const modulesRoot = join(root, "packages", "runner", "src", "modules")
  for (const slice of featureSlices.filter((entry) => entry.status === "materialized")) {
    for (const layer of FEATURE_LAYERS) {
      await mkdir(join(modulesRoot, slice.name, layer), { recursive: true })
    }
    await writeFile(join(modulesRoot, slice.name, "PublicAPI", "index.ts"), "export {}\n")
  }
}
