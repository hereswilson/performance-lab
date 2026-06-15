import { describe, expect, test } from "bun:test"
import {
  createAgentCapabilityCommands,
  createOptimizationCampaignRepairPackage,
  planWholeAppProfileCampaign,
  planOptimizationCampaign,
} from "../src/modules/agent-mode/PublicAPI/index.ts"

describe("agent optimization campaign planning", () => {
  test("accepts arbitrary application kinds through explicit entrypoint boundaries", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: {
        id: "canvas-editor",
        kind: "gpu-native-design-tool",
        entrypoints: ["open-project", "measure-export", "run-guard-suite"],
      },
      target_scope_id: "repo",
      scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
    })

    expect(plan.application).toMatchObject({
      id: "canvas-editor",
      kind: "gpu-native-design-tool",
      entrypoints: ["open-project", "measure-export", "run-guard-suite"],
      adapter_boundary: "explicit-target-or-custom-runner",
    })
  })

  test("fails closed for malformed nested campaign input", () => {
    const baseRequest = {
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      target_scope_id: "repo",
      scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
    }

    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        scopes: [{ ...baseRequest.scopes[0], level: "galaxy" }],
      }),
    ).toThrow("optimization campaign scopes[0].level is invalid")

    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        objectives: [{ ...baseRequest.objectives[0], weight: -1 }],
      }),
    ).toThrow("optimization campaign objectives[0].weight must be a non-negative number")

    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        cache_signals: [
          {
            id: "bad-cache",
            scope_id: "repo",
            operation: "bad cache",
            evidence_refs: ["evidence.jsonl#bad-cache"],
            deterministic: true,
            repeated_inputs: 10,
            unique_inputs: 11,
            compute_ms_total: 1,
            mutation_rate: 0,
            memory_headroom_mb: 64,
            estimated_entry_bytes: 128,
            access_pattern: "recent",
            input_fingerprint_available: true,
          },
        ],
      }),
    ).toThrow("optimization campaign cache_signals[0].unique_inputs cannot exceed repeated_inputs")

    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        application: { id: "target", kind: "custom", entrypoints: [""] },
      }),
    ).toThrow("optimization campaign application.entrypoints[0] must be a non-empty string")
  })

  test("starts high, zooms into bounded scopes, and protects blast radius workloads", () => {
    const plan = planOptimizationCampaign({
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
          description: "Whole repository behavior",
          allowed_paths: ["."],
          workloads: ["verify", "self-profile"],
          guard_workloads: ["agent-preflight"],
        },
        {
          id: "agent-flow",
          parent_id: "repo",
          level: "workload",
          description: "Agent-native profiling and planning",
          allowed_paths: ["packages/runner/src/cli", "packages/runner/src/modules/agent-mode"],
          workloads: ["agent-plan-next", "agent-run-target"],
          guard_workloads: ["verify"],
        },
        {
          id: "planner-module",
          parent_id: "agent-flow",
          level: "module",
          description: "Planner implementation",
          allowed_paths: ["packages/runner/src/cli/agent-next-plan.ts"],
          workloads: ["agent-plan-next"],
          guard_workloads: ["agent-run-target", "verify"],
        },
      ],
      objectives: [
        { metric: "p95_ms", direction: "minimize", weight: 0.45, baseline: 1000, hard_max: 900 },
        { metric: "rss_mb", direction: "minimize", weight: 0.35, baseline: 500, hard_max: 650 },
        { metric: "correctness", direction: "maximize", weight: 0.2, baseline: 1, hard_min: 1 },
      ],
    })

    expect(plan).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "agent-optimization-campaign-plan",
      status: "ready",
      application: {
        id: "performance-lab",
        kind: "custom",
        adapter_boundary: "explicit-target-or-custom-runner",
      },
      safety: {
        autonomous_repair_enabled: false,
        starts_with_read_only_measurement: true,
        patch_only_after_characterization: true,
      },
      objective_policy: {
        strategy: "constraint-aware-weighted-utility",
        accepts_tradeoffs: true,
        local_minimum_required: false,
      },
      zoom_ladder: [
        expect.objectContaining({ id: "repo", level: "repo", mode: "read-only-measure" }),
        expect.objectContaining({ id: "agent-flow", level: "workload", mode: "read-only-measure" }),
        expect.objectContaining({ id: "planner-module", level: "module", mode: "bounded-mutation-candidate" }),
      ],
      blast_radius: {
        guard_workloads: ["agent-plan-next", "agent-preflight", "agent-run-target", "self-profile", "verify"],
        reject_on_regression: ["p95_ms", "rss_mb", "correctness"],
      },
      mutation_policy: {
        allowed_paths: ["packages/runner/src/cli/agent-next-plan.ts"],
      },
      repair_handoff: {
        mode: "explicit-bounded-repair",
        provider_execution: false,
        repair_execution: false,
        source_control_required: true,
        task_template: {
          finding_id: "optimization-campaign:performance-lab:planner-module",
          allowed_paths: ["packages/runner/src/cli/agent-next-plan.ts"],
          required_tests: ["agent-plan-next", "agent-run-target", "verify"],
          verification_workload: "agent-plan-next",
          guard_workloads: ["agent-plan-next", "agent-preflight", "agent-run-target", "self-profile", "verify"],
        },
        explicit_commands: [
          ["performance-lab", "agent", "run-campaign", "--execute", "<campaign-run-json>"],
          ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
          ["performance-lab", "agent", "prepare-campaign-repair", "<output-dir>", "<campaign-request-json>"],
          ["performance-lab", "agent", "plan-next", "<output-dir>"],
          ["performance-lab", "agent", "adapter-readiness", "<output-dir>", "<readiness-request-json-file>"],
          ["performance-lab", "agent", "review-attempt-id", "<output-dir>", "<attempt-id>", "--decision", "<decision>"],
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
    expect(plan.repair_handoff.task_template.objectives).toEqual([
      { metric: "p95_ms", direction: "minimize", baseline: 1000, hard_max: 900 },
      { metric: "rss_mb", direction: "minimize", baseline: 500, hard_max: 650 },
      { metric: "correctness", direction: "maximize", baseline: 1, hard_min: 1 },
    ])
    expect(plan.repair_handoff.rollback).toContain("any guard workload regresses")
  })

  test("materializes a campaign handoff into evidence and a bounded agent task", () => {
    const repairPackage = createOptimizationCampaignRepairPackage({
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
          description: "Whole repository behavior",
          allowed_paths: ["."],
          workloads: ["verify", "self-profile"],
          guard_workloads: ["agent-preflight"],
        },
        {
          id: "planner-module",
          parent_id: "repo",
          level: "module",
          description: "Planner implementation",
          allowed_paths: ["packages/runner/src/cli/agent-next-plan.ts"],
          workloads: ["agent-plan-next"],
          guard_workloads: ["verify"],
        },
      ],
      objectives: [
        { metric: "p95_ms", direction: "minimize", weight: 0.6, baseline: 1000, hard_max: 900 },
        { metric: "rss_mb", direction: "minimize", weight: 0.3, baseline: 500, hard_max: 650 },
        { metric: "correctness", direction: "maximize", weight: 0.1, baseline: 1, hard_min: 1 },
      ],
      cache_signals: [
        {
          id: "planner-cache",
          scope_id: "planner-module",
          operation: "planner context reuse",
          evidence_refs: ["samples.jsonl#planner-cache", "evidence.jsonl#planner-cache"],
          deterministic: true,
          repeated_inputs: 20,
          unique_inputs: 5,
          compute_ms_total: 100,
          mutation_rate: 0.05,
          memory_headroom_mb: 64,
          estimated_entry_bytes: 512,
          access_pattern: "recent",
          input_fingerprint_available: true,
        },
      ],
    })

    expect(repairPackage).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "optimization-campaign-repair-package",
      status: "ready",
      safety: {
        provider_execution: false,
        repair_execution: false,
        autonomous_repair_enabled: false,
      },
      evidence: {
        finding_id: "optimization-campaign:performance-lab:planner-module",
        measured_facts: [
          { metric: "p95_ms", before: 1000, after: 1000 },
          { metric: "rss_mb", before: 500, after: 500 },
          { metric: "correctness", before: 1, after: 1 },
        ],
        verification: { workload: "agent-plan-next" },
      },
      task: {
        finding_id: "optimization-campaign:performance-lab:planner-module",
        evidence_paths: [
          "evidence.jsonl#optimization-campaign:performance-lab:planner-module",
          "samples.jsonl#planner-cache",
          "evidence.jsonl#planner-cache",
        ],
        allowed_paths: ["packages/runner/src/cli/agent-next-plan.ts"],
        required_tests: ["agent-plan-next", "verify"],
        commands: ["performance-lab agent plan-next <output-dir>", "bun run verify"],
        verification_workload: "agent-plan-next",
        success_threshold: { metric: "p95_ms", max: 900 },
      },
    })
    expect(repairPackage.task.command_policy.allowed_commands.map((command) => command.argv_prefix)).toEqual([
      ["performance-lab", "agent", "plan-next", "<output-dir>"],
      ["bun", "run", "verify"],
    ])
    expect(repairPackage.task.rollback).toContain("any guard workload regresses")
    expect(repairPackage.plan.repair_handoff.mode).toBe("explicit-bounded-repair")
  })

  test("uses an explicit target scope when several leaf scopes exist", () => {
    const baseRequest = {
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [
        { id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] },
        {
          id: "renderer",
          parent_id: "repo",
          level: "module",
          description: "renderer",
          allowed_paths: ["src/renderer"],
          workloads: ["render"],
        },
        {
          id: "storage",
          parent_id: "repo",
          level: "module",
          description: "storage",
          allowed_paths: ["src/storage"],
          workloads: ["storage"],
        },
      ],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
    }

    expect(() => planOptimizationCampaign(baseRequest)).toThrow(
      "optimization campaign target_scope_id is required when multiple leaf scopes are present",
    )

    const plan = planOptimizationCampaign({ ...baseRequest, target_scope_id: "renderer" })

    expect(plan.zoom_ladder.map((scope) => scope.id)).toEqual(["repo", "renderer"])
    expect(plan.mutation_policy).toMatchObject({
      smallest_scope_id: "renderer",
      allowed_paths: ["src/renderer"],
    })
  })

  test("prefers the best constrained tradeoff instead of local speed or memory minima", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
      objectives: [
        { metric: "p95_ms", direction: "minimize", weight: 0.5, baseline: 1000, hard_max: 900 },
        { metric: "rss_mb", direction: "minimize", weight: 0.3, baseline: 500, hard_max: 650 },
        { metric: "correctness", direction: "maximize", weight: 0.2, baseline: 1, hard_min: 1 },
      ],
      candidates: [
        {
          id: "fastest",
          description: "Lowest local p95 but too much memory",
          metrics: { p95_ms: 700, rss_mb: 900, correctness: 1 },
          changed_paths: ["src/cache.ts"],
        },
        {
          id: "leanest",
          description: "Lowest local memory but slower",
          metrics: { p95_ms: 1100, rss_mb: 430, correctness: 1 },
          changed_paths: ["src/stream.ts"],
        },
        {
          id: "balanced",
          description: "Best whole-objective outcome",
          metrics: { p95_ms: 780, rss_mb: 540, correctness: 1 },
          changed_paths: ["src/index.ts"],
        },
      ],
    })

    expect(plan.outcome_ranking[0]).toMatchObject({
      id: "balanced",
      decision: "preferred",
      locally_minimizes: [],
      rationale: expect.arrayContaining(["best constraint-aware utility among viable candidates"]),
    })
    expect(plan.outcome_ranking.find((candidate) => candidate.id === "fastest")).toMatchObject({
      decision: "rejected",
      rejection_reasons: ["rss_mb exceeds hard_max 650"],
      locally_minimizes: ["p95_ms"],
    })
    expect(plan.outcome_ranking.find((candidate) => candidate.id === "leanest")).toMatchObject({
      decision: "rejected",
      rejection_reasons: ["p95_ms exceeds hard_max 900"],
      locally_minimizes: ["rss_mb"],
    })
  })

  test("rejects out-of-scope outcome candidates before ranking viable tradeoffs", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [
        { id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] },
        {
          id: "planner",
          parent_id: "repo",
          level: "module",
          description: "planner",
          allowed_paths: ["src/planner"],
          workloads: ["planner-suite"],
        },
      ],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000, hard_max: 900 }],
      candidates: [
        {
          id: "outside-fastest",
          description: "Fast but edits outside the selected scope",
          metrics: { p95_ms: 650 },
          changed_paths: ["src/global-cache.ts"],
        },
        {
          id: "bounded",
          description: "Inside the selected planner scope",
          metrics: { p95_ms: 760 },
          changed_paths: ["src/planner/cache.ts"],
        },
      ],
    })

    expect(plan.outcome_ranking[0]).toMatchObject({ id: "bounded", decision: "preferred" })
    expect(plan.outcome_ranking.find((candidate) => candidate.id === "outside-fastest")).toMatchObject({
      decision: "rejected",
      locally_minimizes: ["p95_ms"],
      rejection_reasons: ["changed_paths outside mutation scope: src/global-cache.ts"],
      rationale: ["violates mutation scope constraints"],
    })
  })

  test("rejects path traversal attempts before ranking outcome candidates", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [
        { id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] },
        {
          id: "planner",
          parent_id: "repo",
          level: "module",
          description: "planner",
          allowed_paths: ["src/planner"],
          workloads: ["planner-suite"],
        },
      ],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000, hard_max: 900 }],
      candidates: [
        {
          id: "escaped",
          description: "Tries to escape through a normalized parent segment",
          metrics: { p95_ms: 650 },
          changed_paths: ["src/planner/../global-cache.ts"],
        },
        {
          id: "bounded",
          description: "Stays inside the selected planner scope",
          metrics: { p95_ms: 760 },
          changed_paths: ["src/planner/cache.ts"],
        },
      ],
    })

    expect(plan.outcome_ranking[0]).toMatchObject({ id: "bounded", decision: "preferred" })
    expect(plan.outcome_ranking.find((candidate) => candidate.id === "escaped")).toMatchObject({
      decision: "rejected",
      locally_minimizes: ["p95_ms"],
      rejection_reasons: ["changed_paths outside mutation scope: src/planner/../global-cache.ts"],
    })
  })

  test("can prefer a viable weighted tradeoff over a local speed minimum", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
      objectives: [
        { metric: "p95_ms", direction: "minimize", weight: 0.3, baseline: 1000, hard_max: 900 },
        { metric: "rss_mb", direction: "minimize", weight: 0.3, baseline: 500, hard_max: 650 },
        { metric: "task_success", direction: "maximize", weight: 0.4, baseline: 1, hard_min: 1 },
      ],
      candidates: [
        {
          id: "fastest-viable",
          description: "Local speed minimum that consumes more memory and adds no success margin",
          metrics: { p95_ms: 700, rss_mb: 600, task_success: 1 },
          changed_paths: ["src/cache.ts"],
        },
        {
          id: "best-overall",
          description: "Slightly slower but better whole-product outcome",
          metrics: { p95_ms: 760, rss_mb: 450, task_success: 1.05 },
          changed_paths: ["src/index.ts"],
        },
      ],
    })

    expect(plan.outcome_ranking[0]).toMatchObject({
      id: "best-overall",
      decision: "preferred",
      locally_minimizes: ["rss_mb"],
    })
    expect(plan.outcome_ranking.find((candidate) => candidate.id === "fastest-viable")).toMatchObject({
      decision: "viable",
      locally_minimizes: ["p95_ms"],
    })
  })

  test("recommends bounded cache policies only when evidence supports them", () => {
    const plan = planOptimizationCampaign({
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [
        {
          id: "artifact-reporting",
          level: "module",
          description: "summary builder",
          allowed_paths: ["src/report.ts"],
          workloads: ["summary"],
        },
      ],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
      cache_signals: [
        {
          id: "summary-shape",
          scope_id: "artifact-reporting",
          operation: "summary alias normalization",
          evidence_refs: ["evidence.jsonl#summary-shape", "summary.json#artifact-reporting"],
          deterministic: true,
          repeated_inputs: 1200,
          unique_inputs: 80,
          compute_ms_total: 2400,
          mutation_rate: 0.02,
          memory_headroom_mb: 128,
          estimated_entry_bytes: 2048,
          access_pattern: "recent",
          input_fingerprint_available: true,
        },
        {
          id: "live-diagnostics",
          scope_id: "artifact-reporting",
          operation: "live diagnostics snapshot",
          evidence_refs: ["evidence.jsonl#live-diagnostics"],
          deterministic: false,
          repeated_inputs: 400,
          unique_inputs: 390,
          compute_ms_total: 300,
          mutation_rate: 0.7,
          memory_headroom_mb: 128,
          estimated_entry_bytes: 4096,
          access_pattern: "uniform",
          input_fingerprint_available: false,
        },
      ],
    })

    expect(plan.cache_recommendations).toEqual([
      {
        id: "summary-shape",
        scope_id: "artifact-reporting",
        operation: "summary alias normalization",
        evidence_refs: ["evidence.jsonl#summary-shape", "summary.json#artifact-reporting"],
        decision: "recommend-cache",
        strategy: "bounded-lru",
        policy: {
          max_entries: 80,
          invalidation: "input-fingerprint-and-source-version",
          admission: "cache only after characterization confirms repeated stable inputs",
        },
        expected: {
          potential_hit_rate: 0.93,
          memory_budget_mb: 1,
        },
        verification: [
          "characterize repeated stable inputs",
          "prove cache invalidation correctness",
          "measure hit rate",
          "verify p95_ms improves without RSS regression beyond policy",
        ],
      },
      {
        id: "live-diagnostics",
        scope_id: "artifact-reporting",
        operation: "live diagnostics snapshot",
        evidence_refs: ["evidence.jsonl#live-diagnostics"],
        decision: "do-not-cache",
        strategy: "none",
        rejection_reasons: [
          "operation is not deterministic",
          "input fingerprint is unavailable",
          "potential hit rate 0.03 is below 0.20",
          "mutation rate 0.70 is above 0.30",
        ],
      },
    ])
  })

  test("requires campaign cache signals to cite declared scopes", () => {
    expect(() =>
      planOptimizationCampaign({
        schema_version: 1,
        application: { id: "target", kind: "custom", entrypoints: ["run"] },
        scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
        objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
        cache_signals: [
          {
            id: "ghost-cache",
            scope_id: "missing-scope",
            operation: "cache",
            evidence_refs: ["evidence.jsonl#ghost-cache"],
            deterministic: true,
            repeated_inputs: 10,
            unique_inputs: 2,
            compute_ms_total: 20,
            mutation_rate: 0,
            memory_headroom_mb: 64,
            estimated_entry_bytes: 128,
            access_pattern: "recent",
            input_fingerprint_available: true,
          },
        ],
      }),
    ).toThrow("optimization campaign cache_signals[0].scope_id references unknown scope_id missing-scope")
  })

  test("requires local evidence refs for cache recommendations", () => {
    const baseRequest = {
      schema_version: 1,
      application: { id: "target", kind: "custom", entrypoints: ["run"] },
      scopes: [{ id: "repo", level: "repo", description: "repo", allowed_paths: ["."], workloads: ["suite"] }],
      objectives: [{ metric: "p95_ms", direction: "minimize", weight: 1, baseline: 1000 }],
      cache_signals: [
        {
          id: "cache",
          scope_id: "repo",
          operation: "cache",
          deterministic: true,
          repeated_inputs: 10,
          unique_inputs: 0,
          compute_ms_total: 20,
          mutation_rate: 0,
          memory_headroom_mb: 64,
          estimated_entry_bytes: 128,
          access_pattern: "recent",
          input_fingerprint_available: true,
        },
      ],
    }

    expect(() => planOptimizationCampaign(baseRequest)).toThrow(
      "optimization campaign cache_signals[0].evidence_refs must be a non-empty array",
    )
    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        cache_signals: [{ ...baseRequest.cache_signals[0], evidence_refs: ["C:/tmp/private.jsonl"] }],
      }),
    ).toThrow("optimization campaign cache_signals[0].evidence_refs[0] must be a relative artifact ref")
    expect(() =>
      planOptimizationCampaign({
        ...baseRequest,
        cache_signals: [{ ...baseRequest.cache_signals[0], evidence_refs: ["evidence.jsonl#cache"] }],
      }),
    ).toThrow(
      "optimization campaign cache_signals[0].unique_inputs must be at least 1 when repeated_inputs is positive",
    )
  })

  test("expands a full app request into representative workflow lanes", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "performance-lab",
        kind: "cli-developer-tool",
        entrypoints: ["packages/runner/src/cli/entrypoint.ts"],
      },
      repo: {
        root: "C:/repo/performance-lab",
        allowed_paths: ["."],
      },
      output_root: "C:/repo/performance-lab-runs/whole-app",
      runner: {
        command: "bun",
        args_prefix: ["packages/runner/src/cli/entrypoint.ts"],
      },
      package_json: {
        scripts: {
          dev: "bun run --watch src/index.ts",
          test: "bun test packages/*/test",
          "test:agent-mode": "bun test packages/runner/test/agent-mode*.test.ts",
          "test:cli": "bun test packages/runner/test/memory-harness/cli-main.test.ts",
          verify: "bun run verify:full",
        },
      },
      agent_commands: createAgentCapabilityCommands(),
    }) as any

    const workflowIds = plan.workflow_matrix.map((workflow: any) => workflow.id)
    const ledger = plan.coverage_ledger
    const selectedSurfaceIds = ledger.selected_workloads.map((workload: any) => workload.surface_id)
    const discoveredSurface = (id: string) => ledger.discovered_surfaces.find((surface: any) => surface.id === id)
    const selectedWorkload = (surfaceId: string) =>
      ledger.selected_workloads.find((workload: any) => workload.surface_id === surfaceId)
    const skippedSurface = (surfaceId: string) =>
      ledger.skipped_surfaces.find((surface: any) => surface.surface_id === surfaceId)
    const blindSpot = (id: string) => ledger.blind_spots.find((spot: any) => spot.id === id)

    expect(workflowIds).toEqual(
      expect.arrayContaining([
        "agent-manifest-cold-start",
        "agent-readiness-cold-start",
        "agent-preflight-cold-start",
        "agent-tools-cold-start",
        "agent-mcp-conformance-protocol",
        "agent-protocol-conformance-protocol",
        "agent-orient-artifact-read",
        "agent-plan-next-artifact-read",
        "agent-call-tools-artifact-read",
        "agent-adapter-scorecard-artifact-read",
        "package-test",
        "package-test-agent-mode",
        "package-test-cli",
        "package-verify",
      ]),
    )
    expect(selectedSurfaceIds.includes("package-script:test")).toBe(true)
    expect(selectedSurfaceIds.includes("package-script:test:agent-mode")).toBe(true)
    expect(selectedSurfaceIds.includes("package-script:verify")).toBe(true)
    expect(ledger.schema_version).toBe(1)
    expect(ledger.status).toBe("plan-only")
    expect(discoveredSurface("package-script:dev")).toEqual({
      id: "package-script:dev",
      kind: "package-script",
      source: "package.json",
      name: "dev",
      command: "bun run dev",
    })
    expect(discoveredSurface("agent-command:agent readiness").kind).toBe("agent-command")
    expect(discoveredSurface("agent-command:agent readiness").source).toBe("request.agent_commands")
    expect(selectedWorkload("package-script:verify")).toMatchObject({
      workflow_id: "package-verify",
      coverage: "planned-measurement",
    })
    expect(skippedSurface("package-script:dev").reason).toBe(
      "package script name is not mapped to a profiling lane yet",
    )
    expect(blindSpot("runtime-source-coverage").status).toBe("not-measured")

    expect(plan).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "whole-app-profile-campaign-plan",
      status: "ready",
      safety: {
        workflow_execution: false,
        provider_execution: false,
        repair_execution: false,
        autonomous_repair_enabled: false,
        telemetry_default: "off",
      },
      execution_strategy: {
        explicit_execution_required: true,
        run_each_target_config_with: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
        artifact_workflows_require_completed_runs: true,
      },
      campaign_request: {
        schema_version: 1,
        application: {
          id: "performance-lab",
          kind: "cli-developer-tool",
          entrypoints: ["packages/runner/src/cli/entrypoint.ts"],
        },
        target_scope_id: "whole-app",
        scopes: [
          {
            id: "whole-app",
            level: "repo",
            allowed_paths: ["."],
            workloads: expect.arrayContaining(workflowIds),
            guard_workloads: expect.arrayContaining(["package-verify"]),
          },
        ],
      },
    })
  })

  test("creates runnable self-profile target configs for concrete workflows", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      repo: {
        root: "C:/repo/performance-lab",
        allowed_paths: ["packages", "scripts"],
      },
      output_root: "C:/repo/performance-lab-runs/whole-app",
      runner: {
        command: "bun",
        args_prefix: ["packages/runner/src/cli/entrypoint.ts"],
      },
      package_json: {
        scripts: {
          test: "bun test",
          verify: "bun run verify:full",
        },
      },
      agent_commands: createAgentCapabilityCommands(),
    }) as any

    expect(plan.target_configs.find((item: any) => item.workflow_id === "agent-readiness-cold-start")).toMatchObject({
      workflow_id: "agent-readiness-cold-start",
      target_config: {
        target: {
          id: "performance-lab-agent-readiness-cold-start",
          kind: "self-profile",
          command: "bun",
          args: ["packages/runner/src/cli/entrypoint.ts", "agent", "readiness"],
          cwd: "C:/repo/performance-lab",
        },
        measurement: {
          workload: "electron-pressure",
          mode: "combined",
          duration_ms: 60000,
          cache_mode: "off",
          output_root: expect.stringContaining("agent-readiness-cold-start"),
          sample_ms: 1000,
          cdp_metrics: false,
        },
        improvement_scope: {
          source_root: "C:/repo/performance-lab",
          allowed_paths: ["packages", "scripts"],
          required_tests: ["bun run verify"],
          verification: { command: "bun run verify" },
        },
      },
    })

    expect(plan.target_configs.find((item: any) => item.workflow_id === "package-verify")).toMatchObject({
      target_config: {
        target: {
          command: "bun",
          args: ["run", "verify"],
          cwd: "C:/repo/performance-lab",
        },
      },
    })
    expect(plan.target_configs.some((item: any) => item.workflow_id === "agent-orient-artifact-read")).toBe(false)
    expect(plan.deferred_workflows).toContainEqual(
      expect.objectContaining({
        workflow_id: "agent-orient-artifact-read",
        reason: "requires a completed run output directory",
      }),
    )
  })
})
