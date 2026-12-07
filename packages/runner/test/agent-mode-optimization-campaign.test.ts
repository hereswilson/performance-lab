import { describe, expect, test } from "bun:test"
import {
  createAgentCapabilityCommands,
  createOptimizationCampaignRepairPackage,
  planWholeAppProfileCampaign,
  planOptimizationCampaign,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { parseTargetAppConfig } from "../src/contracts/index.ts"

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
        "package-dev",
        "package-test",
        "package-test-agent-mode",
        "package-test-cli",
        "package-verify",
      ]),
    )
    expect(selectedSurfaceIds.includes("package-script:test")).toBe(true)
    expect(selectedSurfaceIds.includes("package-script:test:agent-mode")).toBe(true)
    expect(selectedSurfaceIds.includes("package-script:verify")).toBe(true)
    expect(selectedSurfaceIds.includes("package-script:dev")).toBe(true)
    expect(ledger.schema_version).toBe(1)
    expect(ledger.status).toBe("plan-only")
    expect(ledger.trace_strategy).toMatchObject({
      schema_version: 1,
      status: "plan-only",
      lanes: expect.arrayContaining([
        expect.objectContaining({ lane: "startup", workload: "startup-trace" }),
        expect.objectContaining({ lane: "cli", workload: "cli-trace" }),
        expect.objectContaining({ lane: "ipc", workload: "ipc-trace" }),
        expect.objectContaining({ lane: "agent-loop", workload: "agent-loop-trace" }),
        expect.objectContaining({ lane: "io-artifact", workload: "io-artifact-trace" }),
      ]),
    })
    expect(discoveredSurface("package-script:dev")).toMatchObject({
      id: "package-script:dev",
      kind: "package-script",
      source: "package.json",
      name: "dev",
      command: "bun run dev",
      surface_category: "runtime",
    })
    expect(discoveredSurface("agent-command:agent readiness").kind).toBe("agent-command")
    expect(discoveredSurface("agent-command:agent readiness").source).toBe("request.agent_commands")
    expect(selectedWorkload("package-script:verify")).toMatchObject({
      workflow_id: "package-verify",
      coverage: "planned-measurement",
    })
    expect(skippedSurface("package-script:dev")).toBeUndefined()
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
        agent_workflow_id: "agent-readiness-cold-start",
        coverage_ledger: expect.objectContaining({
          schema_version: 1,
          selected_workloads: expect.arrayContaining([
            expect.objectContaining({ workflow_id: "agent-readiness-cold-start" }),
            expect.objectContaining({ workflow_id: "package-verify" }),
          ]),
        }),
        target: {
          id: "performance-lab-agent-readiness-cold-start",
          kind: "self-profile",
          command: "bun",
          args: ["packages/runner/src/cli/entrypoint.ts", "agent", "readiness"],
          cwd: "C:/repo/performance-lab",
        },
        measurement: {
          workload: "startup-trace",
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
        measurement: {
          workload: "cli-trace",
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

  test("expands runnable workflows across requested resource profiles", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      repo: {
        root: "C:/repo/opencode",
        allowed_paths: ["packages"],
      },
      output_root: "C:/repo/performance-lab-runs/opencode",
      resource_profiles: ["native-host", "low-spec-2c-8gb", "ui-cpu-4x"],
      package_json: {
        name: "opencode",
        scripts: {
          dev: "bun run packages/web/dev.ts",
          verify: "bun run verify",
        },
        dependencies: {
          react: "^19.0.0",
        },
      },
    }) as any

    expect(plan.execution_strategy.resource_profiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "native-host",
          enforcement: "baseline",
        }),
        expect.objectContaining({
          id: "low-spec-2c-8gb",
          constraints: expect.objectContaining({ cpu_count: 2, memory_mb: 8192 }),
        }),
        expect.objectContaining({
          id: "ui-cpu-4x",
          constraints: expect.objectContaining({ cpu_throttle: 4 }),
        }),
      ]),
    )
    expect(plan.coverage_ledger.resource_profile_matrix).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          profile_id: "low-spec-2c-8gb",
          status: "requested",
          best_hard_limit_environment: "docker-linux",
        }),
        expect.objectContaining({
          profile_id: "ui-cpu-4x",
          status: "requested",
          best_hard_limit_environment: "browser-cdp-or-electron-cdp",
        }),
      ]),
    )

    const lowSpecDev = plan.target_configs.find(
      (item: any) => item.workflow_id === "package-dev" && item.resource_profile_id === "low-spec-2c-8gb",
    )
    const lowSpecDevTargetConfig = structuredClone(lowSpecDev.target_config)
    expect(() => parseTargetAppConfig(lowSpecDevTargetConfig)).not.toThrow()
    expect(lowSpecDevTargetConfig.measurement.resource_profile).not.toHaveProperty("title")
    expect(lowSpecDev).toMatchObject({
      target_config_id: "package-dev@low-spec-2c-8gb",
      resource_profile_id: "low-spec-2c-8gb",
      target_config: {
        target: {
          id: "opencode-package-dev-low-spec-2c-8gb",
        },
        measurement: {
          output_root: expect.stringContaining("low-spec-2c-8gb"),
          resource_profile: {
            id: "low-spec-2c-8gb",
            constraints: {
              cpu_count: 2,
              memory_mb: 8192,
            },
          },
        },
      },
    })

    const nativeVerify = plan.target_configs.find(
      (item: any) => item.workflow_id === "package-verify" && item.resource_profile_id === "native-host",
    )
    expect(nativeVerify).toMatchObject({
      target_config_id: "package-verify@native-host",
      target_config: {
        measurement: {
          resource_profile: {
            id: "native-host",
            constraints: {},
          },
        },
      },
    })
  })

  test("uses the workflow command as target verification when no verify script exists", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      repo: {
        root: "C:/repo/opencode",
        allowed_paths: ["packages/opencode", "packages/core"],
      },
      output_root: "C:/repo/performance-lab-runs/opencode",
      package_manager: "bun",
      package_json: {
        name: "opencode",
        scripts: {
          lint: "oxlint",
          typecheck: "bun turbo typecheck",
        },
      },
    }) as any

    expect(plan.workflow_matrix.map((workflow: any) => workflow.id)).toEqual(["package-lint", "package-typecheck"])
    expect(plan.target_configs.find((item: any) => item.workflow_id === "package-lint")).toMatchObject({
      target_config: {
        improvement_scope: {
          required_tests: ["bun run lint"],
          verification: { command: "bun run lint" },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "package-typecheck")).toMatchObject({
      target_config: {
        improvement_scope: {
          required_tests: ["bun run typecheck"],
          verification: { command: "bun run typecheck" },
        },
      },
    })
  })

  test("discovers workspace app surfaces and platform package lanes for adaptive campaigns", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "opencode",
        kind: "cli-developer-tool",
      },
      repo: {
        root: "C:/repo/opencode",
        allowed_paths: ["packages/opencode", "packages/desktop", "packages/app", "packages/web"],
      },
      output_root: "C:/repo/performance-lab-runs/opencode",
      package_manager: "bun",
      package_json: {
        name: "opencode",
        scripts: {
          dev: "bun run --cwd packages/opencode --conditions=browser src/index.ts",
          "dev:desktop": "bun --cwd packages/desktop dev",
          "dev:web": "bun --cwd packages/app dev",
          lint: "oxlint",
          typecheck: "bun turbo typecheck",
          test: "echo 'do not run tests from root' && exit 1",
        },
      },
      workspace_packages: [
        {
          path: "packages/opencode",
          name: "opencode",
          scripts: {
            dev: "bun run --conditions=browser ./src/index.ts",
            typecheck: "tsgo --noEmit",
            test: "bun test --timeout 30000 --only-failures",
          },
        },
        {
          path: "packages/desktop",
          name: "@opencode-ai/desktop",
          scripts: {
            dev: "electron-vite dev",
            "package:mac": "electron-builder --mac --config electron-builder.config.ts",
            "package:win": "electron-builder --win --config electron-builder.config.ts",
            "package:linux": "electron-builder --linux --config electron-builder.config.ts",
            typecheck: "tsgo -b",
          },
        },
        {
          path: "packages/app",
          name: "@opencode-ai/app",
          scripts: {
            dev: "vite",
            "dev:remote": "bun sst shell --stage=dev bun dev",
            build: "vite build",
            "test:e2e": "playwright test",
            "test:e2e:report": "playwright show-report e2e/playwright-report",
            "test:e2e:ui": "playwright test --ui",
            "test:unit:watch": "bun test --watch --preload ./happydom.ts ./src",
            typecheck: "tsgo -b",
          },
        },
        {
          path: "packages/web",
          name: "@opencode-ai/web",
          scripts: {
            dev: "astro dev",
            build: "astro build",
          },
        },
      ],
    }) as any

    const workflowIds = plan.workflow_matrix.map((workflow: any) => workflow.id)
    expect(workflowIds).toEqual(
      expect.arrayContaining([
        "package-dev",
        "package-dev-desktop",
        "package-dev-web",
        "package-lint",
        "package-typecheck",
        "workspace-opencode-dev",
        "workspace-opencode-test",
        "workspace-opencode-typecheck",
        "workspace-opencode-ai-desktop-dev",
        "workspace-opencode-ai-desktop-package-mac",
        "workspace-opencode-ai-desktop-package-win",
        "workspace-opencode-ai-desktop-package-linux",
        "workspace-opencode-ai-app-dev",
        "workspace-opencode-ai-app-dev-remote",
        "workspace-opencode-ai-app-build",
        "workspace-opencode-ai-app-test-e2e",
        "workspace-opencode-ai-app-test-e2e-report",
        "workspace-opencode-ai-app-test-e2e-ui",
        "workspace-opencode-ai-app-test-unit-watch",
        "workspace-opencode-ai-web-dev",
        "workspace-opencode-ai-web-build",
      ]),
    )
    expect(workflowIds).not.toContain("package-test")

    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-opencode-ai-app-dev")).toMatchObject({
      target_config: {
        target: {
          command: "bun",
          args: ["run", "dev"],
          cwd: "C:\\repo\\opencode\\packages\\app",
        },
        improvement_scope: {
          verification: { command: "bun run dev" },
        },
      },
    })
    expect(
      plan.target_configs.some((item: any) => item.workflow_id === "workspace-opencode-ai-app-dev-remote"),
    ).toBe(false)
    expect(
      plan.target_configs.some((item: any) => item.workflow_id === "workspace-opencode-ai-app-test-e2e-ui"),
    ).toBe(false)
    expect(
      plan.target_configs.some((item: any) => item.workflow_id === "workspace-opencode-ai-app-test-unit-watch"),
    ).toBe(false)
    expect(plan.deferred_workflows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow_id: "workspace-opencode-ai-app-dev-remote",
          reason: "requires cloud credentials or remote environment context",
        }),
        expect.objectContaining({
          workflow_id: "workspace-opencode-ai-app-test-e2e-ui",
          reason: "interactive, watch, or report-only script requires an explicit harness adapter",
        }),
      ]),
    )

    const ledger = plan.coverage_ledger
    expect(ledger.discovered_surfaces).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "workspace-package:packages/desktop#package:win",
          kind: "workspace-package-script",
          package_path: "packages/desktop",
          platform: "windows",
        }),
        expect.objectContaining({
          id: "workspace-package:packages/app#dev",
          kind: "workspace-package-script",
          package_path: "packages/app",
          surface_category: "runtime",
        }),
      ]),
    )
    expect(ledger.skipped_surfaces).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          surface_id: "package-script:test",
          reason: "package script command is a declared non-runner sentinel",
        }),
      ]),
    )
    expect(ledger.platform_matrix).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ platform: "macos", workflow_id: "workspace-opencode-ai-desktop-package-mac" }),
        expect.objectContaining({ platform: "windows", workflow_id: "workspace-opencode-ai-desktop-package-win" }),
        expect.objectContaining({ platform: "linux", workflow_id: "workspace-opencode-ai-desktop-package-linux" }),
      ]),
    )
  })

  test("adds a generic UI trace strategy for any discovered UI surface", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "mixed-ui",
        kind: "custom",
      },
      repo: {
        root: "C:/repo/mixed-ui",
        allowed_paths: ["apps", "packages"],
      },
      output_root: "C:/repo/performance-lab-runs/mixed-ui",
      package_manager: "bun",
      workspace_packages: [
        {
          path: "apps/web",
          name: "@example/web",
          scripts: {
            dev: "vite --host 127.0.0.1",
            "test:e2e": "playwright test",
          },
          dependencies: {
            react: "^19.0.0",
            vite: "^7.0.0",
          },
        },
        {
          path: "apps/desktop",
          name: "@example/desktop",
          scripts: {
            dev: "electron-vite dev",
            preview: "electron-vite preview",
          },
          devDependencies: {
            electron: "^42.0.0",
            "electron-vite": "^5.0.0",
          },
        },
        {
          path: "apps/native",
          name: "@example/native",
          scripts: {
            ios: "expo run:ios",
          },
          dependencies: {
            "react-native": "^0.82.0",
            expo: "^54.0.0",
          },
        },
      ],
    }) as any

    expect(plan.coverage_ledger.ui_trace_strategy).toMatchObject({
      schema_version: 1,
      status: "plan-only",
      discovery_method: "generic-source-and-runtime-signals",
      safety: {
        target_execution: false,
        provider_execution: false,
        repair_execution: false,
        telemetry_export: false,
      },
      agent_loop: [
        "discover-ui-surfaces",
        "start-explicit-target",
        "attach-local-ui-control",
        "map-interactive-views",
        "synthesize-safe-scenarios",
        "record-trace",
        "score-hot-paths",
        "drill-down-stable-findings",
      ],
      default_metrics: expect.arrayContaining([
        "frame_time_ms",
        "long_tasks",
        "interaction_latency_ms",
        "layout_paint_time_ms",
        "renderer_js_heap_bytes",
      ]),
    })
    expect(plan.coverage_ledger.ui_trace_strategy.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          surface_id: "source-package:apps/web",
          surface_families: expect.arrayContaining(["web"]),
          control_surfaces: expect.arrayContaining(["browser-cdp"]),
          exploration_hints: expect.arrayContaining(["discover routes and navigable views"]),
        }),
        expect.objectContaining({
          surface_id: "source-package:apps/desktop",
          surface_families: expect.arrayContaining(["desktop"]),
          control_surfaces: expect.arrayContaining(["electron-cdp"]),
          exploration_hints: expect.arrayContaining(["attach to renderer targets after startup"]),
        }),
        expect.objectContaining({
          surface_id: "source-package:apps/native",
          surface_families: expect.arrayContaining(["mobile"]),
          control_surfaces: expect.arrayContaining(["device-or-emulator-harness"]),
          constraints: expect.arrayContaining(["requires explicit available mobile runtime"]),
        }),
      ]),
    )
    expect(plan.coverage_ledger.ui_trace_strategy.trace_levels).toEqual([
      expect.objectContaining({ level: "smoke", purpose: "prove the UI launches and exposes inspectable views" }),
      expect.objectContaining({ level: "interaction", purpose: "measure common user actions discovered from the UI" }),
      expect.objectContaining({ level: "hot-path", purpose: "stress repeated render, scroll, input, and append flows" }),
    ])
    expect(plan.coverage_ledger.blind_spots).toContainEqual(
      expect.objectContaining({
        id: "ui-interaction-coverage",
        status: "not-measured",
      }),
    )
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-web-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "ui-trace",
          serve_start_timeout_ms: 120_000,
          ui_trace: {
            control: "browser-cdp",
            trace_levels: ["smoke", "interaction", "hot-path"],
            scenarios: ["discover", "idle", "scroll", "click", "input"],
          },
        },
      },
    })
    const desktopTargetConfig = plan.target_configs.find(
      (item: any) => item.workflow_id === "workspace-example-desktop-dev",
    )?.target_config
    expect(desktopTargetConfig?.target.args).toContain("--remoteDebuggingPort")
    expect(desktopTargetConfig?.target.args).toContain("9222")
    expect(desktopTargetConfig).toMatchObject({
      measurement: {
        workload: "ui-trace",
        serve_start_timeout_ms: 120_000,
        cdp_metrics: true,
        cdp_endpoint: "http://127.0.0.1:9222",
        ui_trace: {
          control: "electron-cdp",
          trace_levels: ["smoke", "interaction", "hot-path"],
          scenarios: ["discover", "idle", "scroll", "click", "input"],
        },
      },
    })
    const desktopPreviewTargetConfig = plan.target_configs.find(
      (item: any) => item.workflow_id === "workspace-example-desktop-preview",
    )?.target_config
    expect(desktopPreviewTargetConfig?.target.args.slice(-3)).toEqual(["--", "--", "--remote-debugging-port=9222"])
    expect(desktopPreviewTargetConfig?.target.args).not.toContain("--remoteDebuggingPort")
  })

  test("routes non-UI runtime surfaces to executable trace workloads", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "mixed-runtime",
        kind: "custom",
      },
      repo: {
        root: "C:/repo/mixed-runtime",
        allowed_paths: ["packages"],
      },
      output_root: "C:/repo/performance-lab-runs/mixed-runtime",
      package_manager: "bun",
      workspace_packages: [
        {
          path: "packages/api",
          name: "@example/api",
          scripts: {
            dev: "hono dev",
          },
          dependencies: {
            hono: "^4.0.0",
          },
        },
        {
          path: "packages/tui",
          name: "@example/tui",
          scripts: {
            dev: "bun run src/tui.ts",
          },
          dependencies: {
            ink: "^6.0.0",
            "node-pty": "^1.0.0",
          },
        },
        {
          path: "packages/cli",
          name: "@example/cli",
          scripts: {
            test: "bun run cli --help",
          },
          bin: {
            example: "./src/index.ts",
          },
        },
      ],
    }) as any

    expect(plan.coverage_ledger.trace_strategy.lanes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lane: "server",
          workload: "server-trace",
          candidates: expect.arrayContaining([expect.objectContaining({ workflow_ids: ["workspace-example-api-dev"] })]),
        }),
        expect.objectContaining({
          lane: "tui",
          workload: "tui-trace",
          candidates: expect.arrayContaining([expect.objectContaining({ workflow_ids: ["workspace-example-tui-dev"] })]),
        }),
        expect.objectContaining({
          lane: "cli",
          workload: "cli-trace",
          candidates: expect.arrayContaining([
            expect.objectContaining({ workflow_ids: expect.arrayContaining(["workspace-example-cli-test"]) }),
          ]),
        }),
      ]),
    )
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-api-dev")).toMatchObject({
      target_config: { measurement: { workload: "server-trace" } },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-tui-dev")).toMatchObject({
      target_config: { measurement: { workload: "tui-trace" } },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-cli-test")).toMatchObject({
      target_config: { measurement: { workload: "cli-trace" } },
    })
  })

  test("adds causal drilldown packs and symptom-to-probe expansion for predicted hotspots", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "developer-tool",
        kind: "agentic-developer-tool",
      },
      repo: {
        root: "C:/repo/developer-tool",
        allowed_paths: ["packages"],
      },
      output_root: "C:/repo/performance-lab-runs/developer-tool",
      package_manager: "bun",
      workspace_packages: [
        {
          path: "packages/desktop",
          name: "@example/desktop",
          scripts: { dev: "electron-vite dev" },
          dependencies: { "solid-js": "^2.0.0" },
          devDependencies: { electron: "^42.0.0", "electron-vite": "^5.0.0" },
        },
        {
          path: "packages/server",
          name: "@example/server",
          scripts: { dev: "hono dev" },
          dependencies: {
            hono: "^4.0.0",
            "@modelcontextprotocol/sdk": "^1.0.0",
            "better-sqlite3": "^12.0.0",
          },
        },
        {
          path: "packages/tui",
          name: "@example/tui",
          scripts: { dev: "bun run src/tui.ts" },
          dependencies: { ink: "^6.0.0", "node-pty": "^1.0.0" },
        },
        {
          path: "packages/cli",
          name: "@example/cli",
          scripts: {
            start: "bun run src/index.ts",
            test: "bun run src/index.ts --help",
          },
          bin: { example: "./src/index.ts" },
        },
      ],
    }) as any

    expect(plan.coverage_ledger.trace_strategy.causal_drilldown).toMatchObject({
      schema_version: 1,
      status: "plan-only",
      packs: expect.arrayContaining([
        expect.objectContaining({ id: "process-tree" }),
        expect.objectContaining({ id: "session-growth" }),
        expect.objectContaining({ id: "sse-event-backpressure" }),
        expect.objectContaining({ id: "large-repo-io-snapshot" }),
        expect.objectContaining({ id: "renderer-ui-streaming" }),
        expect.objectContaining({ id: "tui-input-render" }),
        expect.objectContaining({ id: "startup-import" }),
        expect.objectContaining({ id: "sqlite-storage" }),
      ]),
      symptom_router: expect.arrayContaining([
        expect.objectContaining({
          symptom: "memory-growth",
          pack_ids: expect.arrayContaining(["process-tree", "session-growth", "sse-event-backpressure", "sqlite-storage"]),
        }),
        expect.objectContaining({
          symptom: "large-repo-lag",
          pack_ids: expect.arrayContaining(["large-repo-io-snapshot", "sqlite-storage", "renderer-ui-streaming"]),
        }),
      ]),
      research_basis: expect.arrayContaining([
        expect.objectContaining({ id: "opentelemetry-process-runtime-metrics" }),
        expect.objectContaining({ id: "chrome-devtools-protocol-tracing" }),
        expect.objectContaining({ id: "sqlite-explain-query-plan" }),
        expect.objectContaining({ id: "html-eventsource-sse" }),
      ]),
    })
    expect(
      plan.coverage_ledger.trace_strategy.lanes.find((lane: any) => lane.lane === "server").causal_packs,
    ).toEqual(expect.arrayContaining(["process-tree", "sse-event-backpressure", "sqlite-storage"]))
    expect(
      plan.coverage_ledger.trace_strategy.lanes.find((lane: any) => lane.lane === "ui").causal_packs,
    ).toEqual(expect.arrayContaining(["renderer-ui-streaming", "process-tree"]))

    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-server-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "server-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["process-tree", "sse-event-backpressure", "sqlite-storage"]),
            symptoms: expect.arrayContaining(["memory-growth", "stream-backpressure"]),
          },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-desktop-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "ui-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["renderer-ui-streaming", "process-tree", "large-repo-io-snapshot"]),
            symptoms: expect.arrayContaining(["ui-freeze", "large-repo-lag"]),
          },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-tui-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "tui-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["tui-input-render", "session-growth"]),
            symptoms: expect.arrayContaining(["input-latency", "memory-growth"]),
          },
        },
      },
    })
  })

  test("adds deeper trace packs across UI, server, CLI, build tooling, and platform-sensitive workflows", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "mixed-deep-trace",
        kind: "custom",
      },
      repo: {
        root: "C:/repo/mixed-deep-trace",
        allowed_paths: ["packages", "apps"],
      },
      output_root: "C:/repo/performance-lab-runs/mixed-deep-trace",
      package_manager: "bun",
      package_json: {
        name: "mixed-deep-trace",
        scripts: {
          lint: "oxlint",
          typecheck: "tsgo --noEmit",
          build: "vite build",
        },
        devDependencies: {
          typescript: "^5.9.0",
          vite: "^7.0.0",
        },
      },
      workspace_packages: [
        {
          path: "apps/web",
          name: "@example/web",
          scripts: { dev: "vite --host 127.0.0.1" },
          dependencies: { react: "^19.0.0" },
          devDependencies: { vite: "^7.0.0" },
        },
        {
          path: "apps/desktop",
          name: "@example/desktop",
          scripts: { dev: "electron-vite dev" },
          dependencies: { "solid-js": "^2.0.0" },
          devDependencies: { electron: "^42.0.0", "electron-vite": "^5.0.0" },
        },
        {
          path: "packages/server",
          name: "@example/server",
          scripts: { dev: "hono dev" },
          dependencies: { hono: "^4.0.0" },
        },
      ],
    }) as any

    const causal = plan.coverage_ledger.trace_strategy.causal_drilldown
    expect(causal.packs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "ui-renderer-trace" }),
        expect.objectContaining({ id: "memory-forensics" }),
        expect.objectContaining({ id: "cpu-profile" }),
        expect.objectContaining({ id: "server-cli-runtime" }),
        expect.objectContaining({ id: "build-tooling-trace" }),
        expect.objectContaining({ id: "platform-profiler" }),
      ]),
    )
    expect(causal.symptom_router).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ symptom: "renderer-jank", pack_ids: expect.arrayContaining(["ui-renderer-trace"]) }),
        expect.objectContaining({ symptom: "heap-retention", pack_ids: expect.arrayContaining(["memory-forensics"]) }),
        expect.objectContaining({ symptom: "hot-cpu-path", pack_ids: expect.arrayContaining(["cpu-profile"]) }),
        expect.objectContaining({
          symptom: "build-tooling-latency",
          pack_ids: expect.arrayContaining(["build-tooling-trace"]),
        }),
        expect.objectContaining({ symptom: "platform-regression", pack_ids: expect.arrayContaining(["platform-profiler"]) }),
      ]),
    )

    expect(plan.coverage_ledger.trace_strategy.lanes.find((lane: any) => lane.lane === "ui").causal_packs).toEqual(
      expect.arrayContaining(["ui-renderer-trace", "memory-forensics", "cpu-profile", "platform-profiler"]),
    )
    expect(plan.coverage_ledger.trace_strategy.lanes.find((lane: any) => lane.lane === "server").causal_packs).toEqual(
      expect.arrayContaining(["server-cli-runtime", "memory-forensics", "cpu-profile", "platform-profiler"]),
    )
    expect(plan.coverage_ledger.trace_strategy.lanes.find((lane: any) => lane.lane === "cli").causal_packs).toEqual(
      expect.arrayContaining(["server-cli-runtime", "build-tooling-trace", "cpu-profile", "platform-profiler"]),
    )

    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-web-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "ui-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["ui-renderer-trace", "memory-forensics", "cpu-profile", "platform-profiler"]),
            symptoms: expect.arrayContaining(["renderer-jank", "heap-retention", "hot-cpu-path"]),
          },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-server-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "server-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["server-cli-runtime", "memory-forensics", "cpu-profile", "platform-profiler"]),
            symptoms: expect.arrayContaining(["server-cli-latency", "heap-retention", "hot-cpu-path"]),
          },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "package-typecheck")).toMatchObject({
      target_config: {
        measurement: {
          workload: "cli-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["build-tooling-trace", "cpu-profile", "platform-profiler"]),
            symptoms: expect.arrayContaining(["build-tooling-latency", "hot-cpu-path"]),
          },
        },
      },
    })
  })

  test("runtime-app focus keeps static build tooling out of target measurements unless it runs on app startup", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      performance_focus: "runtime-app",
      application: {
        id: "runtime-first-app",
        kind: "custom",
      },
      repo: {
        root: "C:/repo/runtime-first-app",
        allowed_paths: ["apps", "packages"],
      },
      output_root: "C:/repo/performance-lab-runs/runtime-first-app",
      package_manager: "bun",
      package_json: {
        name: "runtime-first-app",
        scripts: {
          lint: "oxlint",
          typecheck: "tsgo --noEmit",
          build: "vite build",
          verify: "bun run lint && bun run typecheck",
        },
        devDependencies: {
          typescript: "^5.9.0",
          vite: "^7.0.0",
        },
      },
      workspace_packages: [
        {
          path: "apps/desktop",
          name: "@example/desktop",
          scripts: { dev: "electron-vite dev" },
          dependencies: { "solid-js": "^2.0.0" },
          devDependencies: { electron: "^42.0.0", "electron-vite": "^5.0.0" },
        },
        {
          path: "packages/server",
          name: "@example/server",
          scripts: { dev: "hono dev" },
          dependencies: { hono: "^4.0.0" },
        },
      ],
    }) as any

    expect(plan.workflow_matrix.find((workflow: any) => workflow.id === "package-lint")).toMatchObject({
      runnable_without_prior_artifacts: false,
      measurement_policy: "guard-only",
      required_context: expect.arrayContaining([
        "excluded from runtime-app performance focus unless the tooling runs during target startup or runtime",
      ]),
    })
    expect(plan.workflow_matrix.find((workflow: any) => workflow.id === "package-typecheck")).toMatchObject({
      runnable_without_prior_artifacts: false,
      measurement_policy: "guard-only",
    })
    expect(plan.workflow_matrix.find((workflow: any) => workflow.id === "package-build")).toMatchObject({
      runnable_without_prior_artifacts: false,
      measurement_policy: "guard-only",
    })
    expect(plan.target_configs.some((item: any) => item.workflow_id === "package-lint")).toBe(false)
    expect(plan.target_configs.some((item: any) => item.workflow_id === "package-typecheck")).toBe(false)
    expect(plan.target_configs.some((item: any) => item.workflow_id === "package-build")).toBe(false)

    expect(plan.coverage_ledger.selected_workloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          workflow_id: "package-typecheck",
          coverage: "guard-only",
          measurement_policy: "guard-only",
        }),
      ]),
    )
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-desktop-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "ui-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["ui-renderer-trace", "build-tooling-trace", "cpu-profile"]),
            symptoms: expect.arrayContaining(["renderer-jank", "build-tooling-latency"]),
          },
        },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id === "workspace-example-server-dev")).toMatchObject({
      target_config: {
        measurement: {
          workload: "server-trace",
          runtime_trace: {
            pack_ids: expect.arrayContaining(["server-cli-runtime", "memory-forensics", "cpu-profile"]),
          },
        },
      },
    })
  })

  test("routes platform package lanes through available execution environments", () => {
    const plan = planWholeAppProfileCampaign({
      schema_version: 1,
      application: {
        id: "opencode",
        kind: "cli-developer-tool",
      },
      repo: {
        root: "C:/repo/opencode",
        allowed_paths: ["packages/desktop"],
      },
      output_root: "C:/repo/performance-lab-runs/opencode",
      package_manager: "bun",
      workspace_packages: [
        {
          path: "packages/desktop",
          name: "@opencode-ai/desktop",
          scripts: {
            "package:mac": "electron-builder --mac --config electron-builder.config.ts",
            "package:win": "electron-builder --win --config electron-builder.config.ts",
            "package:linux": "electron-builder --linux --config electron-builder.config.ts",
          },
        },
      ],
      environment_inventory: {
        schema_version: 1,
        product: "performance-lab",
        purpose: "agent-environment-inventory",
        generated_at: "2026-06-15T00:00:00.000Z",
        safety: {
          local_probe_only: true,
          target_execution: false,
          provider_execution: false,
          repair_execution: false,
          telemetry_export: false,
        },
        environments: [
          { id: "windows-local", kind: "host", platform: "windows", arch: "x64", available: true },
          { id: "docker-linux", kind: "container", platform: "linux", arch: "x86_64", available: true },
          { id: "wsl:Ubuntu", kind: "wsl", platform: "linux", arch: "x64", available: true },
          {
            id: "macos",
            kind: "remote",
            platform: "macos",
            available: false,
            reason: "no local or registered macOS runner",
          },
        ],
      },
      environment_policy: {
        platform_preferences: {
          linux: ["wsl:Ubuntu", "docker-linux"],
          windows: ["windows-local"],
        },
      },
    }) as any

    expect(plan.target_configs.find((item: any) => item.workflow_id.endsWith("package-win"))).toMatchObject({
      target_config: {
        execution_environment: { id: "windows-local", kind: "host", platform: "windows" },
      },
    })
    expect(plan.target_configs.find((item: any) => item.workflow_id.endsWith("package-linux"))).toMatchObject({
      target_config: {
        execution_environment: { id: "wsl:Ubuntu", kind: "wsl", platform: "linux" },
      },
    })
    expect(plan.target_configs.some((item: any) => item.workflow_id.endsWith("package-mac"))).toBe(false)
    expect(plan.deferred_workflows).toContainEqual(
      expect.objectContaining({
        workflow_id: "workspace-opencode-ai-desktop-package-mac",
        reason: "requires available macos execution environment",
      }),
    )
    expect(plan.coverage_ledger.platform_matrix).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          platform: "windows",
          workflow_id: "workspace-opencode-ai-desktop-package-win",
          environment_id: "windows-local",
          status: "planned-measurement",
        }),
        expect.objectContaining({
          platform: "linux",
          workflow_id: "workspace-opencode-ai-desktop-package-linux",
          environment_id: "wsl:Ubuntu",
          status: "planned-measurement",
        }),
        expect.objectContaining({
          platform: "macos",
          workflow_id: "workspace-opencode-ai-desktop-package-mac",
          status: "unavailable",
        }),
      ]),
    )
  })
})
