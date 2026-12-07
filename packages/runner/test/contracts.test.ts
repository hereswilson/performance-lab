import { describe, expect, test } from "bun:test"
import {
  createBaselineComparison,
  createAgentTask,
  createAgentCommandPolicy,
  createAgentSourceControlHandoff,
  createEvidenceRecord,
  createAgentPatchRejectionArtifact,
  createAgentRollbackArtifact,
  createModelEvaluationArtifact,
  parseModelEvaluationArtifact,
  parseAgentPatchRejectionArtifact,
  parseAgentRollbackArtifact,
  createRunArtifactSchema,
  createRunnerConfig,
  parseTargetAppConfig,
  parseAgentRepairAttempt,
  runArtifactCatalog,
  targetAppConfigToRunnerConfig,
  type AgentAdapterKind,
  type AgentExecutionSurface,
  type AgentCommandPolicy,
  type AgentRepairAttempt,
  type AgentSourceControlHandoff,
  type RunnerAPI,
} from "../src/contracts/index.ts"
import { defaultConfig, workloadNames } from "../src/core/config.ts"

describe("performance lab runner contracts", () => {
  test("creates a runner config for a generic desktop target", () => {
    const config = createRunnerConfig({
      target: {
        kind: "desktop",
        command: "npm",
        args: ["run", "dev"],
        cwd: "/repo/app",
        env_policy: {
          mode: "allowlist",
          allowlist: ["PATH"],
          explicit: { APP_MODE: "profile" },
        },
      },
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: 1_000,
      cache_mode: "incremental",
      output_root: "/tmp/performance-lab",
      electron_sidecar_commands: ["node"],
    })

    expect(config.target.kind).toBe("desktop")
    expect(config.target.env_policy?.mode).toBe("allowlist")
    expect(config.target.env_policy?.explicit.APP_MODE).toBe("profile")
    expect(config.workload).toBe("electron-pressure")
    expect(config.cache_mode).toBe("incremental")
    expect(config.electron_sidecar_commands).toEqual(["node"])
  })

  test("parses an agent-facing target app config into a dry-run runner config", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      agent_workflow_id: "package-verify",
      execution_environment: {
        id: "windows-local",
        kind: "host",
        platform: "windows",
        arch: "x64",
      },
      coverage_ledger: {
        schema_version: 1,
        status: "plan-only",
        selected_workloads: [
          {
            surface_id: "package-script:verify",
            workflow_id: "package-verify",
            coverage: "planned-measurement",
            runnable_without_prior_artifacts: true,
          },
        ],
        skipped_surfaces: [],
        blind_spots: [],
      },
      target: {
        id: "desktop-app",
        kind: "desktop",
        command: "npm",
        args: ["run", "dev"],
        cwd: "/repo/app",
        env_policy: {
          mode: "allowlist",
          explicit: { APP_MODE: "profile" },
          allowlist: ["PATH"],
        },
      },
      measurement: {
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab",
        resource_profile: {
          id: "low-spec-2c-8gb",
        },
        snapshot_rss_mb: 64,
        snapshot_growth_mb: 4,
        sample_ms: 250,
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["src/renderer"],
        required_tests: ["bun test src/renderer"],
        verification: { command: "bun run verify" },
      },
    })

    const runnerConfig = targetAppConfigToRunnerConfig(targetConfig, { dry_run: true })

    expect(targetConfig.agent_workflow_id).toBe("package-verify")
    expect(targetConfig.execution_environment).toMatchObject({
      id: "windows-local",
      kind: "host",
      platform: "windows",
    })
    expect(targetConfig.coverage_ledger).toMatchObject({
      schema_version: 1,
      selected_workloads: [{ workflow_id: "package-verify" }],
    })
    expect(targetConfig.improvement_scope.allowed_paths).toEqual(["src/renderer"])
    expect(runnerConfig).toMatchObject({
      agent_workflow_id: "package-verify",
      target: {
        kind: "desktop",
        command: "npm",
        args: ["run", "dev"],
        cwd: "/repo/app",
        env_policy: {
          mode: "allowlist",
          allowlist: ["PATH"],
          explicit: { APP_MODE: "profile" },
        },
      },
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: 1_000,
      cache_mode: "off",
      output_root: "/tmp/performance-lab",
      resource_profile: {
        id: "low-spec-2c-8gb",
        title: "Low-spec 2 CPU / 8 GB",
        constraints: {
          cpu_count: 2,
          memory_mb: 8192,
        },
      },
      snapshot_rss_mb: 64,
      snapshot_growth_mb: 4,
      sample_ms: 250,
      dry_run: true,
      agent_improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["src/renderer"],
        required_tests: ["bun test src/renderer"],
        verification: { command: "bun run verify" },
      },
    })
  })

  test("parses a UI trace target app config with bounded CDP interaction controls", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      agent_workflow_id: "workspace-desktop-ui-trace",
      target: {
        id: "desktop-ui",
        kind: "desktop",
        command: "bun",
        args: ["run", "dev"],
        cwd: "/repo/app/packages/desktop",
        env_policy: { mode: "allowlist", explicit: { OPENCODE_TEST_ONBOARDING: "1" }, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "ui-trace",
        mode: "combined",
        duration_ms: 5_000,
        serve_start_timeout_ms: 60_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/ui",
        cdp_metrics: true,
        cdp_endpoint: "http://127.0.0.1:9222",
        ui_trace: {
          control: "electron-cdp",
          trace_levels: ["smoke", "interaction"],
          scenarios: ["discover", "scroll", "click", "input"],
          scenario_budget_ms: 1_500,
        },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/ui", "packages/desktop"],
        required_tests: ["bun test packages/ui"],
        verification: { command: "bun run verify" },
      },
    })

    expect(targetAppConfigToRunnerConfig(targetConfig)).toMatchObject({
      workload: "ui-trace",
      serve_start_timeout_ms: 60_000,
      cdp_metrics: true,
      cdp_endpoint: "http://127.0.0.1:9222",
      ui_trace: {
        control: "electron-cdp",
        trace_levels: ["smoke", "interaction"],
        scenarios: ["discover", "scroll", "click", "input"],
        scenario_budget_ms: 1500,
      },
    })
  })

  test("parses generic runtime trace target app configs", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      agent_workflow_id: "workspace-cli-trace",
      target: {
        id: "cli",
        kind: "self-profile",
        command: "bun",
        args: ["run", "cli", "--help"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "cli-trace",
        mode: "combined",
        duration_ms: 2_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/cli",
        runtime_trace: {
          pack_ids: ["process-tree", "startup-import"],
          symptoms: ["startup-latency"],
        },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/cli"],
        required_tests: ["bun test packages/cli"],
        verification: { command: "bun run verify" },
      },
    })

    expect(targetAppConfigToRunnerConfig(targetConfig)).toMatchObject({
      workload: "cli-trace",
      runtime_trace: {
        pack_ids: ["process-tree", "startup-import"],
        symptoms: ["startup-latency"],
      },
      target: {
        kind: "self-profile",
        command: "bun",
        args: ["run", "cli", "--help"],
      },
    })
  })

  test("accepts deeper runtime trace pack ids in target app configs", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      agent_workflow_id: "workspace-deep-trace",
      target: {
        id: "deep-trace",
        kind: "self-profile",
        command: "bun",
        args: ["run", "trace"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "cli-trace",
        mode: "combined",
        duration_ms: 2_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/deep-trace",
        runtime_trace: {
          pack_ids: [
            "ui-renderer-trace",
            "memory-forensics",
            "cpu-profile",
            "server-cli-runtime",
            "build-tooling-trace",
            "platform-profiler",
          ],
          symptoms: ["heap-retention", "hot-cpu-path", "build-tooling-latency"],
        },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      },
    })

    expect(targetAppConfigToRunnerConfig(targetConfig).runtime_trace).toEqual({
      pack_ids: [
        "ui-renderer-trace",
        "memory-forensics",
        "cpu-profile",
        "server-cli-runtime",
        "build-tooling-trace",
        "platform-profiler",
      ],
      symptoms: ["heap-retention", "hot-cpu-path", "build-tooling-latency"],
    })
  })

  test("keeps UI trace options scoped to the UI trace workload", () => {
    const base = {
      schema_version: 1,
      target: {
        id: "cli",
        kind: "self-profile",
        command: "bun",
        args: ["run", "cli"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "cli-trace",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/cli",
        ui_trace: { control: "electron-cdp" },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/cli"],
        required_tests: ["bun test packages/cli"],
        verification: { command: "bun run verify" },
      },
    }

    expect(() => parseTargetAppConfig(base)).toThrow("measurement.ui_trace requires measurement.workload ui-trace")
  })

  test("rejects unknown runtime trace causal packs", () => {
    const base = {
      schema_version: 1,
      target: {
        id: "cli",
        kind: "self-profile",
        command: "bun",
        args: ["run", "cli"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "cli-trace",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/cli",
        runtime_trace: { pack_ids: ["unknown-pack"] },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/cli"],
        required_tests: ["bun test packages/cli"],
        verification: { command: "bun run verify" },
      },
    }

    expect(() => parseTargetAppConfig(base)).toThrow(
      "measurement.runtime_trace.pack_ids must contain only process-tree, session-growth, sse-event-backpressure, large-repo-io-snapshot, renderer-ui-streaming, tui-input-render, startup-import, sqlite-storage, ui-renderer-trace, memory-forensics, cpu-profile, server-cli-runtime, build-tooling-trace, platform-profiler",
    )
  })

  test("rejects unknown target resource profiles", () => {
    const base = {
      schema_version: 1,
      target: {
        id: "cli",
        kind: "self-profile",
        command: "bun",
        args: ["run", "cli"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "cli-trace",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/cli",
        resource_profile: { id: "mystery-laptop" },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/cli"],
        required_tests: ["bun test packages/cli"],
        verification: { command: "bun run verify" },
      },
    }

    expect(() => parseTargetAppConfig(base)).toThrow(
      "measurement.resource_profile.id must be one of native-host, low-spec-2c-8gb, tight-memory-2c-4gb, cpu-bound-2c-4x, ui-cpu-4x, large-workspace",
    )
  })

  test("rejects unknown runtime trace target app workloads", () => {
    const base = {
      schema_version: 1,
      target: {
        id: "unknown",
        kind: "self-profile",
        command: "bun",
        args: ["run", "unknown"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "unknown-trace",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab/unknown",
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["packages/cli"],
        required_tests: ["bun test packages/cli"],
        verification: { command: "bun run verify" },
      },
    }

    expect(() => parseTargetAppConfig(base)).toThrow(
      "measurement.workload must be one of desktop-webkit, electron-pressure, ui-trace, cli-trace, startup-trace, server-trace, tui-trace, ipc-trace, io-artifact-trace, agent-loop-trace",
    )
  })

  test("rejects unsafe target app configs before runner compilation", () => {
    const base = {
      schema_version: 1,
      target: {
        id: "desktop-app",
        kind: "desktop",
        command: "npm",
        args: ["run", "dev"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab",
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["src"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      },
    }

    const cases: Array<{ config: Record<string, any>; message: string }> = [
      { config: { ...base, schema_version: 2 }, message: "schema_version must be 1" },
      {
        config: { ...base, measurement: { ...base.measurement, workload: "serve-sse" } },
        message:
          "measurement.workload must be one of desktop-webkit, electron-pressure, ui-trace, cli-trace, startup-trace, server-trace, tui-trace, ipc-trace, io-artifact-trace, agent-loop-trace",
      },
      {
        config: { ...base, target: { ...base.target, command: "npm && rm -rf ." } },
        message: "target.command must be argv-safe",
      },
      {
        config: { ...base, target: { ...base.target, env_policy: { mode: "inherit", explicit: {}, allowlist: [] } } },
        message: "target.env_policy.mode inherit is not allowed",
      },
      {
        config: { ...base, improvement_scope: { ...base.improvement_scope, allowed_paths: ["../other"] } },
        message: "improvement_scope.allowed_paths[0] must stay inside improvement_scope.source_root",
      },
      {
        config: { ...base, measurement: { ...base.measurement, cdp_endpoint: "https://example.com/json" } },
        message: "measurement.cdp_endpoint must be local loopback",
      },
      {
        config: {
          ...base,
          measurement: {
            ...base.measurement,
            workload: "electron-pressure",
            ui_trace: { control: "electron-cdp" },
          },
        },
        message: "measurement.ui_trace requires measurement.workload ui-trace",
      },
    ]

    for (const item of cases) {
      expect(() => parseTargetAppConfig(item.config)).toThrow(item.message)
    }
  })

  test("keeps measured facts separate from hypotheses and repairs", () => {
    const evidence = createEvidenceRecord({
      finding_id: "renderer-memory-growth",
      measured_facts: [{ metric: "rss_bytes", before: 100, after: 200, unit: "bytes" }],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 1 }],
      hypotheses: [{ id: "event-listener-retention", confidence: 0.72 }],
      repairs: [{ id: "cleanup-listeners", risk: "medium" }],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })

    expect(evidence.measured_facts).toHaveLength(1)
    expect(evidence.hypotheses[0]?.confidence).toBe(0.72)
    expect(evidence.outcome).toBeUndefined()
  })

  test("creates a bounded TDD repair task for agents", () => {
    const task = createAgentTask({
      finding_id: "renderer-memory-growth",
      evidence_paths: ["runs/1/evidence.json"],
      allowed_paths: ["src/renderer"],
      required_tests: ["renderer lifecycle characterization"],
      commands: ["bun test test/renderer"],
      verification_workload: "electron-pressure",
      success_threshold: { metric: "rss_growth_ratio", max: 0.8 },
      rollback: ["missing characterization test", "metric regression"],
    })

    expect(task.process).toEqual(["characterize", "patch", "test", "verify"])
    expect(task.allowed_paths).toEqual(["src/renderer"])
    expect(task.context_strategy).toEqual({
      schema_version: 1,
      mode: "code-mode",
      primary_goal: "minimize-prompt-tokens-with-progressive-disclosure",
      preferred_context_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
      artifact_refs: ["runs/1/evidence.json"],
      handoff_commands: [
        ["performance-lab", "agent", "orient", "<output-dir>"],
        ["performance-lab", "agent", "plan-next", "<output-dir>"],
      ],
      source_context: {
        source_acquisition: "plan-only-until-explicitly-requested",
        mcp_documentation: "declared-context-only",
        documentation: "declared-context-only",
        detective_work: "planned-only-requires-explicit-followup",
      },
      agent_profile_hints: [
        { id: "local-json-code-mode", use_when: "agent can run local JSON tool scripts" },
        { id: "mcp-read-only-client", use_when: "agent has MCP resource/tool access" },
        { id: "filesystem-artifact-reader", use_when: "agent can read local artifact files but cannot call tools" },
        { id: "low-context-summary", use_when: "agent has very limited context or high tool latency" },
      ],
    })
  })

  test("defines a default-deny agent command policy for autonomous hardening", () => {
    const policy: AgentCommandPolicy = createAgentCommandPolicy({
      id: "policy-agent-task-1",
      allowed_paths: ["packages/runner/src", "packages/runner/test"],
      allowed_commands: [
        {
          argv_prefix: ["bun", "test"],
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
    })

    expect(policy.schema_version).toBe(1)
    expect(policy.default_action).toBe("deny")
    expect(policy.network.mode).toBe("local-loopback-only")
    expect(policy.env.mode).toBe("allowlist")
    expect(policy.env.allowlist).toEqual(["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"])
    expect(policy.destructive_operations).toBe("harness-owned-output-only")
    expect(policy.allowed_commands.map((command) => command.argv_prefix)).toEqual([
      ["bun", "test"],
      ["bun", "run", "verify"],
    ])
    expect(policy.blocked_commands.map((command) => command.reason)).toContain("destructive filesystem operation")
    expect(policy.timeouts).toEqual({ per_command_ms: 120_000, total_attempt_ms: 900_000 })
  })

  test("records source-control handoff state for remote or local agent work", () => {
    const handoff: AgentSourceControlHandoff = createAgentSourceControlHandoff({
      provider: "github",
      repository: {
        root: "/repo/performance-lab",
        remote_url: "https://github.com/example/performance-lab",
        default_branch: "main",
      },
      base: { ref: "main", commit: "abc123" },
      worktree: {
        branch: "codex/agent-policy-contract",
        path: "/repo/performance-lab",
        clean_before: true,
      },
      patch: {
        path: "/runs/agent-attempt-1/patch.diff",
        format: "unified-diff",
        changed_files: ["packages/runner/src/contracts/index.ts", "packages/runner/test/contracts.test.ts"],
      },
      pull_request: {
        url: "https://github.com/example/performance-lab/pull/12",
        number: 12,
        draft: true,
        checks: [
          { name: "verify", status: "passed", url: "https://github.com/example/performance-lab/actions/runs/1" },
        ],
      },
      review_state: "draft",
    })

    expect(handoff.schema_version).toBe(1)
    expect(handoff.base.commit).toBe("abc123")
    expect(handoff.worktree.branch).toBe("codex/agent-policy-contract")
    expect(handoff.patch.changed_files).toEqual([
      "packages/runner/src/contracts/index.ts",
      "packages/runner/test/contracts.test.ts",
    ])
    expect(handoff.pull_request?.checks).toEqual([
      { name: "verify", status: "passed", url: "https://github.com/example/performance-lab/actions/runs/1" },
    ])
  })

  test("rejects malformed nested agent repair attempt artifacts", () => {
    const cases: Array<{ attempt: unknown; message: string }> = [
      {
        attempt: repairAttempt({ agent: { id: "agent-without-name", kind: "custom" } }),
        message: "agent.name is required",
      },
      {
        attempt: repairAttempt({ steps: [{ name: "patch", passed: "yes" }] }),
        message: "steps[0].passed must be a boolean",
      },
      {
        attempt: repairAttempt({ steps: [{ name: "summarize", passed: true }] }),
        message: "steps[0].name must be one of characterize, patch, test, verify",
      },
      {
        attempt: repairAttempt({
          steps: [{ name: "characterize", passed: false, artifacts: ["C:/Users/Wilson/.ssh/id_rsa"] }],
        }),
        message: "steps[0].artifacts must contain safe relative artifact paths",
      },
      {
        attempt: repairAttempt({
          verification: { passed: false, metric: "failing_tests", artifacts: ["../process-logs/provider.log"] },
        }),
        message: "verification.artifacts must contain safe relative artifact paths",
      },
      {
        attempt: repairAttempt({ changed_files: ["packages/runner/src/index.ts", 7] }),
        message: "changed_files must contain strings",
      },
      {
        attempt: repairAttempt({ learning_observation: { ...learningObservation(), outcome: "accepted" } }),
        message: "learning_observation.outcome must match status",
      },
      {
        attempt: repairAttempt({
          source_control: {
            ...sourceControlHandoff(),
            patch: { ...sourceControlHandoff().patch, changed_files: ["packages/runner/src/other.ts"] },
          },
        }),
        message: "source_control.patch.changed_files must match changed_files",
      },
      {
        attempt: repairAttempt({
          sandbox_policy: {
            ...sandboxPolicy(),
            process: { isolated: "yes", max_processes: 16 },
          },
        }),
        message: "sandbox_policy.process.isolated must be a boolean",
      },
      {
        attempt: repairAttempt({
          command_policy: {
            ...commandPolicy(),
            allowed_commands: [
              { argv_prefix: ["bun", 1], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
            ],
          },
        }),
        message: "command_policy.allowed_commands[0].argv_prefix must contain strings",
      },
    ]

    for (const item of cases) {
      expect(() => parseAgentRepairAttempt(item.attempt)).toThrow(item.message)
    }
  })

  test("creates and validates agent patch rejection artifacts", () => {
    const task = createAgentTask({
      finding_id: "summary-alias-regression",
      evidence_paths: ["/runs/1/evidence.jsonl"],
      allowed_paths: ["packages/runner/src"],
      required_tests: ["summary alias regression"],
      commands: ["bun test packages/runner/test/contracts.test.ts"],
      verification_workload: "contracts",
      success_threshold: { metric: "speed.duration-regression", max: 10 },
      rollback: ["restore summary aliases"],
    })
    const rejection = createAgentPatchRejectionArtifact({
      attempt: repairAttempt({
        status: "rejected",
        rejection_reasons: ["patch changed files do not match source-control handoff"],
        learning_observation: { ...learningObservation(), outcome: "rejected" },
      }),
      task,
    })

    expect(parseAgentPatchRejectionArtifact(rejection)).toMatchObject({
      id: "attempt-1-patch-rejection",
      attempt_id: "attempt-1",
      status: "rejected",
      stage: "patch-handoff",
      reasons: ["patch changed files do not match source-control handoff"],
      changed_files: ["packages/runner/src/index.ts"],
      declared_changed_files: ["packages/runner/src/index.ts"],
      allowed_paths: ["packages/runner/src"],
      rollback: ["restore summary aliases"],
      source_control_provider: "local-git",
      patch_artifact: "/runs/attempt-1/patch.diff",
    })
    expect(() => parseAgentPatchRejectionArtifact({ ...rejection, status: "accepted" })).toThrow(
      "status must be one of rejected, inconclusive",
    )
  })

  test("creates and validates agent rollback artifacts", () => {
    const task = createAgentTask({
      finding_id: "summary-alias-regression",
      evidence_paths: ["/runs/1/evidence.jsonl"],
      allowed_paths: ["packages/runner/src"],
      required_tests: ["summary alias regression"],
      commands: ["bun test packages/runner/test/contracts.test.ts"],
      verification_workload: "contracts",
      success_threshold: { metric: "speed.duration-regression", max: 10 },
      rollback: ["restore summary aliases"],
    })
    const rollback = createAgentRollbackArtifact({
      attempt: repairAttempt({
        status: "rejected",
        rejection_reasons: ["verification workload did not pass"],
        learning_observation: { ...learningObservation(), outcome: "rejected" },
      }),
      task,
      trigger: "patch-rejected",
    })

    expect(parseAgentRollbackArtifact(rollback)).toMatchObject({
      id: "attempt-1-rollback",
      attempt_id: "attempt-1",
      trigger: "patch-rejected",
      rollback_required: true,
      reasons: ["verification workload did not pass"],
      changed_files: ["packages/runner/src/index.ts"],
      rollback: ["restore summary aliases"],
      source_control_provider: "local-git",
    })
    expect(() => parseAgentRollbackArtifact({ ...rollback, rollback: [] })).toThrow(
      "rollback must contain at least one action",
    )
  })

  test("defines a shared runner API surface for UI, CLI, CI, and agents", async () => {
    const summary = {
      run_id: "run-1",
      workload: "electron-pressure",
      started_at: "2026-01-01T00:00:00.000Z",
      finished_at: "2026-01-01T00:01:00.000Z",
      output_dir: "/tmp/performance-lab/run-1",
      repo_dir: "/repo/app",
      samples: 1,
      steps: 1,
      measurements: 0,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      findings: [],
      heap_snapshots: [],
    }
    const api: RunnerAPI = {
      startRun: async () => ({
        run_id: summary.run_id,
        output_dir: summary.output_dir,
        completed: Promise.resolve(summary),
        subscribeEvents: (listener) => {
          listener({ time: summary.started_at, event: "run.started", step: "run.started" })
          return () => {}
        },
        cancel: async () => {},
      }),
      run: async () => summary,
      readRunSummary: async () => summary,
      readRunEvents: async () => [{ time: summary.started_at, event: "run.started", step: "run.started" }],
      listArtifacts: async (outputDir) => [
        {
          name: "summary.json",
          path: `${outputDir}/summary.json`,
          kind: "json",
          required: true,
          sensitivity: "medium",
          share_policy: "review-before-sharing",
          description: "Machine-readable run summary; may include local paths and target labels.",
        },
      ],
      compareBaselines: (input) =>
        createBaselineComparison({
          source_run_id: input.baseline.run_id,
          source_output_dir: input.baseline.output_dir,
          current_run_id: input.current.run_id,
          metrics: [],
          highest_status: "unchanged",
        }),
      exportReport: async (outputDir) => ({ path: `${outputDir}/summary.md`, content_type: "text/markdown" }),
      exportMultiRunReport: async (input) => ({ path: input.output_path, content_type: "text/markdown" }),
      createSelfProfileConfig: (input) => ({
        ...defaultConfig(),
        workload: "electron-pressure",
        mode: "combined",
        desktop_command: input.command,
        desktop_args: input.args,
        output_root: input.output_root,
        duration_ms: input.duration_ms,
      }),
    }

    const config = createRunnerConfig({
      target: { kind: "desktop", command: "npm", args: ["run", "dev"], cwd: "/repo/app" },
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: 1_000,
      cache_mode: "off",
      output_root: "/tmp/performance-lab",
    })
    const handle = await api.startRun(config)

    expect(handle.run_id).toBe("run-1")
    expect(await handle.completed).toBe(summary)
    const events: string[] = []
    const unsubscribe = handle.subscribeEvents((event) => events.push(event.event))
    unsubscribe()
    expect(events).toEqual(["run.started"])
    expect(await api.readRunEvents(summary.output_dir)).toEqual([
      { time: summary.started_at, event: "run.started", step: "run.started" },
    ])
    expect(await api.listArtifacts(summary.output_dir)).toEqual([
      {
        name: "summary.json",
        path: "/tmp/performance-lab/run-1/summary.json",
        kind: "json",
        required: true,
        sensitivity: "medium",
        share_policy: "review-before-sharing",
        description: "Machine-readable run summary; may include local paths and target labels.",
      },
    ])
    expect(
      api.createSelfProfileConfig({
        command: "performance-lab",
        args: ["--self-profile"],
        cwd: "/repo/performance-lab",
        output_root: "/tmp/self",
        duration_ms: 500,
      }),
    ).toMatchObject({
      workload: "electron-pressure",
      mode: "combined",
      desktop_command: "performance-lab",
      desktop_args: ["--self-profile"],
    })
  })

  test("keeps run artifacts, evidence, agent tasks, and comparisons schema-first", () => {
    const evidence = createEvidenceRecord({
      finding_id: "memory.rss-growth",
      measured_facts: [{ metric: "rss_bytes", before: 100, after: 200, unit: "bytes" }],
      symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
    })
    const task = createAgentTask({
      finding_id: "memory.rss-growth",
      evidence_paths: ["/runs/1/evidence.jsonl"],
      allowed_paths: ["/repo/app"],
      required_tests: ["renderer memory characterization"],
      commands: [],
      verification_workload: "electron-pressure",
      success_threshold: { metric: "delta_rss_bytes", max: 80 },
      rollback: ["metric did not improve"],
    })
    const attempt: AgentRepairAttempt = {
      id: "agent-attempt-1",
      status: "accepted",
      agent: { id: "codex-local", kind: "codex", name: "Codex" },
      finding_id: "memory.rss-growth",
      heuristic_id: "electron-renderer-memory",
      playbook_id: "cleanup-renderer-memory",
      steps: [
        { name: "characterize", passed: true },
        { name: "patch", passed: true },
        { name: "test", passed: true },
        { name: "verify", passed: true },
      ],
      changed_files: ["/repo/app/src/renderer.ts"],
      verification: { passed: true, metric: "delta_rss_bytes", before: 100, after: 80 },
      rejection_reasons: [],
      learning_observation: {
        id: "agent-attempt-1",
        time: "2026-01-01T00:00:00.000Z",
        pack_id: "electron-renderer-memory",
        pack_version: "0.1.0",
        finding_id: "memory.rss-growth",
        heuristic_id: "electron-renderer-memory",
        playbook_id: "cleanup-renderer-memory",
        actor: "agent",
        outcome: "accepted",
        verification_workload: "electron-pressure",
        metric: "delta_rss_bytes",
        before: 100,
        after: 80,
      },
    }
    const artifacts = createRunArtifactSchema({
      manifest: {
        id: "run-1",
        started_at: "2026-01-01T00:00:00.000Z",
        cwd: "/repo/app",
        repo_dir: "/repo/app",
        output_dir: "/runs/1",
        config: defaultConfig(),
        subject: { opencode_command: "bun", opencode_args: [] },
        system: {
          platform: "test",
          arch: "x64",
          os_release: "test",
          os_version: "test",
          cpu_count: 1,
          total_memory_bytes: 1,
          bun_version: "1",
          exec_path: "bun",
          is_wsl: false,
        },
      },
      summary: {
        run_id: "run-1",
        workload: "electron-pressure",
        started_at: "2026-01-01T00:00:00.000Z",
        finished_at: "2026-01-01T00:01:00.000Z",
        output_dir: "/runs/1",
        repo_dir: "/repo/app",
        samples: 1,
        steps: 1,
        measurements: 0,
        resource_samples: 0,
        native_artifacts: 0,
        snapshot_triggers: 0,
        evidence_records: 1,
        agent_tasks: 1,
        agent_attempts: { total: 1, accepted: 1, rejected: 0, inconclusive: 0 },
        model_evaluations: 1,
        cdp_metrics: 1,
        findings: [],
        heap_snapshots: [],
      },
      evidence: [evidence],
      agent_tasks: [task],
      agent_attempts: [attempt],
      model_evaluations: [
        createModelEvaluationArtifact({
          id: "model-eval-1",
          time: "2026-01-01T00:00:00.000Z",
          pack_id: "electron-renderer-memory",
          pack_version: "0.1.0",
          source_attempt_ids: ["agent-attempt-1"],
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
        }),
      ],
      cdp_metrics: [
        {
          time: "2026-01-01T00:00:00.000Z",
          source: "cdp",
          target_id: "renderer-1",
          target_type: "page",
          renderer_heap_used_bytes: 2048,
          dom_nodes: 77,
        },
      ],
      artifacts: [
        {
          name: "evidence.jsonl",
          path: "/runs/1/evidence.jsonl",
          kind: "jsonl",
          required: true,
          sensitivity: "medium",
          share_policy: "review-before-sharing",
          description: "Structured evidence records.",
        },
        {
          name: "agent-attempts.jsonl",
          path: "/runs/1/agent-attempts.jsonl",
          kind: "jsonl",
          required: true,
          sensitivity: "medium",
          share_policy: "review-before-sharing",
          description: "Agent repair attempt outcomes.",
        },
        {
          name: "model-evaluations.jsonl",
          path: "/runs/1/model-evaluations.jsonl",
          kind: "jsonl",
          required: true,
          sensitivity: "medium",
          share_policy: "review-before-sharing",
          description: "Model evaluation reports.",
        },
        {
          name: "cdp-metrics.jsonl",
          path: "/runs/1/cdp-metrics.jsonl",
          kind: "jsonl",
          required: false,
          sensitivity: "medium",
          share_policy: "review-before-sharing",
          description: "Opt-in Chrome DevTools Protocol renderer metrics.",
        },
      ],
    })

    expect(artifacts.evidence[0]?.symptoms[0]?.id).toBe("rss-grew-after-warmup")
    expect(artifacts.agent_tasks[0]?.process).toEqual(["characterize", "patch", "test", "verify"])
    expect(artifacts.agent_attempts[0]?.agent.kind).toBe("codex")
    expect(artifacts.model_evaluations[0]?.report.case_count).toBe(1)
    expect(artifacts.cdp_metrics[0]?.target_id).toBe("renderer-1")
    expect(artifacts.summary.evidence_records).toBe(1)
  })

  test("requires calibration error metrics on model evaluation artifacts", () => {
    expect(() =>
      parseModelEvaluationArtifact({
        id: "model-eval-missing-calibration-metrics",
        time: "2026-01-01T00:00:00.000Z",
        pack_id: "electron-renderer-memory",
        pack_version: "0.1.0",
        source_attempt_ids: [],
        report: {
          case_count: 1,
          cause_top1_accuracy: 1,
          cause_top_k_accuracy: 1,
          playbook_top1_accuracy: 1,
          mean_reciprocal_rank: 1,
          calibration: { buckets: [] },
        },
      }),
    ).toThrow("report.brier_score must be a number")
  })

  test("keeps agent adapter identities provider-neutral", () => {
    const expectedKinds: AgentAdapterKind[] = [
      "codex",
      "github-copilot",
      "copilot-cli",
      "vscode-copilot",
      "visual-studio-copilot",
      "opencode",
      "claude-code",
      "google-antigravity",
      "google-jules",
      "gemini-cli",
      "cursor",
      "windsurf-cascade",
      "cognition-devin",
      "jetbrains-junie",
      "amazon-q-developer",
      "sourcegraph-amp",
      "replit-agent",
      "goose",
      "kiro",
      "openhands",
      "augment-code",
      "kilo-code",
      "qwen-code",
      "codebuff",
      "crush",
      "hermes-agent",
      "openclaw",
      "pi-agent",
      "ito",
      "agent-zero",
      "cline",
      "aider",
      "continue",
      "roo-code",
      "zed-acp",
      "xai-grok",
      "custom",
    ]
    const kinds: AgentAdapterKind[] = expectedKinds
    const surfaces: AgentExecutionSurface[] = [
      "local-cli",
      "local-ide",
      "local-desktop",
      "cloud",
      "github",
      "ci",
      "web",
      "api",
      "custom",
    ]

    expect(kinds).toContain("github-copilot")
    expect(kinds).toContain("copilot-cli")
    expect(kinds).toContain("vscode-copilot")
    expect(kinds).toContain("visual-studio-copilot")
    expect(kinds).toContain("google-antigravity")
    expect(kinds).toContain("kilo-code")
    expect(kinds).toContain("qwen-code")
    expect(kinds).not.toContain("antigravity" as AgentAdapterKind)
    expect(kinds).toEqual(expectedKinds)
    expect(surfaces).toEqual([
      "local-cli",
      "local-ide",
      "local-desktop",
      "cloud",
      "github",
      "ci",
      "web",
      "api",
      "custom",
    ])
  })

  test("preserves compatibility workload names and artifact names", () => {
    expect(workloadNames).toEqual([
      "acp-mcp-lifecycle",
      "agent-loop-trace",
      "cli-trace",
      "desktop-webkit",
      "diff-snapshot",
      "electron-pressure",
      "file-content-slices",
      "file-read-repeat",
      "file-route-slices",
      "file-status-repeat",
      "io-artifact-trace",
      "ipc-trace",
      "long-session",
      "metadata-route-slices",
      "mcp-lsp-multiplier",
      "opencode-run-rss",
      "pty-lifecycle",
      "serve-sse",
      "session-location-slices",
      "session-resume",
      "shell-output-control",
      "sse-close-wait",
      "server-trace",
      "startup-trace",
      "sync-event-slices",
      "tui-trace",
      "ui-trace",
      "webkit-gtk-smoke",
    ])
    expect(runArtifactCatalog().map((artifact) => artifact.name)).toEqual([
      "manifest.json",
      "summary.json",
      "summary.md",
      "samples.jsonl",
      "steps.jsonl",
      "run-events.jsonl",
      "measurements.jsonl",
      "resources.jsonl",
      "native-diagnostics.jsonl",
      "snapshots.jsonl",
      "evidence.jsonl",
      "assessments.json",
      "diagnosis.json",
      "coverage-ledger.json",
      "environment-inventory.json",
      "drilldown-plan.json",
      "finding-lineage.json",
      "zoom-targets.jsonl",
      "stability-results.jsonl",
      "agent-tasks.jsonl",
      "agent-attempts.jsonl",
      "agent-patch-rejections.jsonl",
      "agent-rollbacks.jsonl",
      "agent-adapter-support.json",
      "agent-adapter-scorecard.json",
      "agent-reviews.jsonl",
      "model-evaluations.jsonl",
      "cdp-metrics.jsonl",
      "runtime-trace-plan.json",
      "runtime-trace-spans.jsonl",
      "runtime-trace-events.jsonl",
      "runtime-trace-metrics.jsonl",
      "ui-trace-plan.json",
      "ui-targets.jsonl",
      "ui-scenarios.jsonl",
      "ui-trace-events.jsonl",
      "process-logs",
      "native-diagnostics",
      "heap-snapshots",
    ])
  })
})

function repairAttempt(overrides: Record<string, unknown> = {}): AgentRepairAttempt {
  return {
    id: "attempt-1",
    status: "inconclusive",
    agent: { id: "agent-1", kind: "custom", name: "Custom agent", surface: "local-cli" },
    command_policy: commandPolicy(),
    sandbox_policy: sandboxPolicy(),
    source_control: sourceControlHandoff(),
    finding_id: "summary-alias-regression",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    steps: [{ name: "characterize", passed: false }],
    changed_files: ["packages/runner/src/index.ts"],
    rejection_reasons: ["fixture attempt did not run"],
    learning_observation: learningObservation(),
    ...overrides,
  } as AgentRepairAttempt
}

function commandPolicy(): AgentCommandPolicy {
  return createAgentCommandPolicy({
    id: "policy-attempt-1",
    allowed_paths: ["packages/runner/src"],
    allowed_commands: [
      {
        argv_prefix: ["bun", "test"],
        cwd: "repo-root",
        purpose: "test",
        output: "summary-and-artifact",
      },
    ],
  })
}

function sandboxPolicy() {
  return {
    schema_version: 1,
    id: "sandbox-attempt-1",
    filesystem: { write: "allowed-paths-only", allowed_paths: ["packages/runner/src"] },
    env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
    network: { mode: "local-loopback-only", allowlist: [] },
    process: { isolated: true, max_processes: 16 },
    cleanup: "harness-owned-output-only",
  }
}

function sourceControlHandoff(): AgentSourceControlHandoff {
  return createAgentSourceControlHandoff({
    provider: "local-git",
    repository: { root: "/repo/performance-lab", default_branch: "main" },
    base: { ref: "main", commit: "abc123" },
    worktree: { branch: "codex/attempt-1", path: "/repo/performance-lab", clean_before: true },
    patch: {
      path: "/runs/attempt-1/patch.diff",
      format: "unified-diff",
      changed_files: ["packages/runner/src/index.ts"],
    },
    review_state: "not-created",
  })
}

function learningObservation() {
  return {
    id: "attempt-1",
    time: "2026-06-13T00:00:00.000Z",
    pack_id: "performance-lab-dogfood",
    pack_version: "0.1.0",
    finding_id: "summary-alias-regression",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    actor: "agent",
    outcome: "inconclusive",
    verification_workload: "opencode-memory-harness",
    metric: "failing_tests",
  }
}
