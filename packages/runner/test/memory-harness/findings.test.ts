import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { createAgentTasksFromFindings } from "../../src/modules/artifact-reporting/PublicAPI"
import { diagnoseRun } from "../../src/core/findings"
import {
  type MemorySample,
  type NativeDiagnosticArtifact,
  type ResourceSample,
} from "../../src/core/run"

describe("memory harness diagnostic findings", () => {
  test("uses target improvement scope when creating agent tasks from target findings", () => {
    const sourceRoot = "C:/repo/target-app"
    const tasks = createAgentTasksFromFindings({
      config: {
        ...defaultConfig(),
        workload: "electron-pressure",
        agent_improvement_scope: {
          source_root: sourceRoot,
          allowed_paths: ["src/renderer", "package.json"],
          required_tests: ["bun test src/renderer/memory.test.ts"],
          verification: { command: "bun run verify" },
        },
      },
      repo_dir: sourceRoot,
      evidence_path: "C:/runs/target/evidence.jsonl",
      findings: [
        {
          id: "memory.rss-growth",
          severity: "warning",
          title: "RSS grew",
          detail: "Target retained memory",
          evidence: { delta_rss_bytes: 100, first_rss_bytes: 100, peak_rss_bytes: 200 },
        },
      ],
    })

    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      finding_id: "memory.rss-growth",
      evidence_paths: ["C:/runs/target/evidence.jsonl"],
      allowed_paths: [join(sourceRoot, "src/renderer"), join(sourceRoot, "package.json")],
      required_tests: ["bun test src/renderer/memory.test.ts"],
      commands: ["bun test src/renderer/memory.test.ts", "bun run verify"],
      verification_workload: "electron-pressure",
      success_threshold: { metric: "delta_rss_bytes", max: 80 },
    })
    expect(tasks[0]?.command_policy.allowed_commands.map((command) => command.argv_prefix)).toEqual([
      ["bun", "test", "src/renderer/memory.test.ts"],
      ["bun", "run", "verify"],
    ])
  })

  test("flags RSS growth over the configured growth threshold", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        memory("2026-01-01T00:00:00.000Z", "opencode-serve", 100),
        memory("2026-01-01T00:01:00.000Z", "opencode-serve", 300),
      ],
      resources: [],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "memory.rss-growth",
        severity: "warning",
        title: "RSS grew by 200.0 MB for opencode-serve",
      }),
    )
  })

  test("flags RSS peak growth even when the final sample is zero after process exit", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        memory("2026-01-01T00:00:00.000Z", "opencode-serve", 100),
        memory("2026-01-01T00:01:00.000Z", "opencode-serve", 450),
        memory("2026-01-01T00:02:00.000Z", "opencode-serve", 0),
      ],
      resources: [],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "memory.rss-growth",
        title: "RSS grew by 350.0 MB for opencode-serve",
        evidence: expect.objectContaining({
          first_rss_bytes: 100 * 1024 * 1024,
          peak_rss_bytes: 450 * 1024 * 1024,
          last_rss_bytes: 0,
          delta_rss_bytes: 350 * 1024 * 1024,
        }),
      }),
    )
  })

  test("uses harness root RSS for growth findings when child targets dominate the process tree", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        {
          ...memory("2026-01-01T00:00:00.000Z", "harness", 300),
          root_rss_bytes: 300 * 1024 * 1024,
          child_rss_bytes: 0,
        },
        {
          ...memory("2026-01-01T00:01:00.000Z", "harness", 2_500),
          root_rss_bytes: 340 * 1024 * 1024,
          child_rss_bytes: 2_160 * 1024 * 1024,
        },
      ],
      resources: [],
      native: [],
    })

    expect(findings.find((finding) => finding.id === "memory.rss-growth")).toBeUndefined()
  })

  test("still flags harness root RSS growth", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        {
          ...memory("2026-01-01T00:00:00.000Z", "harness", 300),
          root_rss_bytes: 300 * 1024 * 1024,
        },
        {
          ...memory("2026-01-01T00:01:00.000Z", "harness", 500),
          root_rss_bytes: 500 * 1024 * 1024,
        },
      ],
      resources: [],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "memory.rss-growth",
        title: "RSS grew by 200.0 MB for harness",
        evidence: expect.objectContaining({
          rss_source: "root_rss_bytes",
        }),
      }),
    )
  })

  test("uses a memory baseline marker for startup-heavy targets", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        memory("2026-01-01T00:00:00.000Z", "desktop-webkit", 100),
        {
          ...memory("2026-01-01T00:00:10.000Z", "desktop-webkit", 600),
          phase: "desktop-webkit.warmup.complete",
          memory_baseline: true,
        },
        memory("2026-01-01T00:00:20.000Z", "desktop-webkit", 650),
      ],
      resources: [],
      native: [],
    })

    expect(findings.find((finding) => finding.id === "memory.rss-growth")).toBeUndefined()
  })

  test("flags RSS growth that continues after the memory baseline marker", () => {
    const findings = diagnoseRun({
      config: { ...defaultConfig(), snapshot_growth_mb: 128 },
      samples: [
        memory("2026-01-01T00:00:00.000Z", "desktop-webkit", 100),
        {
          ...memory("2026-01-01T00:00:10.000Z", "desktop-webkit", 600),
          phase: "desktop-webkit.warmup.complete",
          memory_baseline: true,
        },
        memory("2026-01-01T00:00:20.000Z", "desktop-webkit", 900),
      ],
      resources: [],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "memory.rss-growth",
        title: "RSS grew by 300.0 MB for desktop-webkit",
        evidence: expect.objectContaining({
          first_rss_bytes: 600 * 1024 * 1024,
          peak_rss_bytes: 900 * 1024 * 1024,
          delta_rss_bytes: 300 * 1024 * 1024,
          baseline_time: "2026-01-01T00:00:10.000Z",
        }),
      }),
    )
  })

  test("flags native private dirty growth for target process trees", () => {
    const findings = diagnoseRun({
      config: defaultConfig(),
      samples: [],
      resources: [
        resource("2026-01-01T00:00:00.000Z", "opencode-serve", { smaps_private_dirty_bytes: 20 * 1024 * 1024 }),
        resource("2026-01-01T00:01:00.000Z", "opencode-serve", { smaps_private_dirty_bytes: 200 * 1024 * 1024 }),
      ],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "native.private-dirty-growth",
        severity: "warning",
        title: "Native private dirty memory grew by 180.0 MB for opencode-serve",
      }),
    )
  })

  test("uses harness root resource counters when child targets dominate the process tree", () => {
    const findings = diagnoseRun({
      config: defaultConfig(),
      samples: [],
      resources: [
        resource("2026-01-01T00:00:00.000Z", "harness", {
          fd_count: 20,
          root_fd_count: 20,
          socket_count: 1,
          root_socket_count: 1,
          tcp_close_wait: 0,
          root_tcp_close_wait: 0,
          smaps_private_dirty_bytes: 30 * 1024 * 1024,
          root_smaps_private_dirty_bytes: 30 * 1024 * 1024,
          child_smaps_private_dirty_bytes: 0,
        }),
        resource("2026-01-01T00:01:00.000Z", "harness", {
          fd_count: 100,
          root_fd_count: 21,
          socket_count: 30,
          root_socket_count: 1,
          tcp_close_wait: 3,
          root_tcp_close_wait: 0,
          smaps_private_dirty_bytes: 240 * 1024 * 1024,
          root_smaps_private_dirty_bytes: 31 * 1024 * 1024,
          child_smaps_private_dirty_bytes: 209 * 1024 * 1024,
        }),
      ],
      native: [],
    })

    expect(findings.map((finding) => finding.id)).toEqual([])
  })

  test("flags FD, socket, and CLOSE_WAIT symptoms", () => {
    const findings = diagnoseRun({
      config: defaultConfig(),
      samples: [],
      resources: [
        resource("2026-01-01T00:00:00.000Z", "opencode-serve", {
          fd_count: 20,
          socket_count: 2,
          tcp_close_wait: 0,
        }),
        resource("2026-01-01T00:01:00.000Z", "opencode-serve", {
          fd_count: 100,
          socket_count: 30,
          tcp_close_wait: 3,
        }),
      ],
      native: [],
    })

    expect(findings.map((finding) => finding.id)).toEqual([
      "resources.fd-growth",
      "resources.socket-growth",
      "resources.close-wait",
    ])
  })

  test("uses a resource baseline marker for startup-heavy targets", () => {
    const findings = diagnoseRun({
      config: defaultConfig(),
      samples: [],
      resources: [
        resource("2026-01-01T00:00:00.000Z", "webkit-gtk", { fd_count: 3 }),
        resource("2026-01-01T00:00:10.000Z", "webkit-gtk", {
          fd_count: 79,
          phase: "webkit-gtk-smoke.warmup.complete",
          resource_baseline: true,
        }),
        resource("2026-01-01T00:00:20.000Z", "webkit-gtk", { fd_count: 80 }),
      ],
      native: [],
    })

    expect(findings.find((finding) => finding.id === "resources.fd-growth")).toBeUndefined()
  })

  test("flags resource growth that continues after the baseline marker", () => {
    const findings = diagnoseRun({
      config: defaultConfig(),
      samples: [],
      resources: [
        resource("2026-01-01T00:00:00.000Z", "webkit-gtk", { fd_count: 3 }),
        resource("2026-01-01T00:00:10.000Z", "webkit-gtk", {
          fd_count: 79,
          phase: "webkit-gtk-smoke.warmup.complete",
          resource_baseline: true,
        }),
        resource("2026-01-01T00:00:20.000Z", "webkit-gtk", { fd_count: 140 }),
      ],
      native: [],
    })

    expect(findings).toContainEqual(
      expect.objectContaining({
        id: "resources.fd-growth",
        title: "FD count grew by 61 for webkit-gtk",
        evidence: expect.objectContaining({
          first: 79,
          last: 140,
          delta: 61,
          baseline_time: "2026-01-01T00:00:10.000Z",
        }),
      }),
    )
  })

  test("flags unavailable native tools", () => {
    const native: NativeDiagnosticArtifact[] = [
      { tool: "heaptrack", kind: "tool-status", available: false, acquired: false, error: "not found" },
    ]

    expect(diagnoseRun({ config: defaultConfig(), samples: [], resources: [], native })).toContainEqual(
      expect.objectContaining({
        id: "native.tool-unavailable",
        severity: "info",
        title: "Native diagnostic tool unavailable: heaptrack",
      }),
    )
  })

  test("turns high runtime event-loop delay into repair-ready evidence", () => {
    const finding = diagnoseRun({
      config: { ...defaultConfig(), workload: "server-trace" },
      samples: [],
      resources: [],
      native: [],
      runtime_trace: {
        plan: { workload: "server-trace", surface: "server", status: "completed" },
        metrics: [
          {
            time: "2026-01-01T00:00:00.000Z",
            surface: "server",
            span_id: "server-trace.event-loop-delay",
            name: "event_loop.delay_p95_ms",
            value: 24,
            unit: "ms",
          },
        ],
      },
    }).find((entry) => entry.id === "runtime.event-loop-delay-high")

    expect(finding).toMatchObject({
      severity: "warning",
      title: "Runtime event loop delay p95 reached 24.0 ms",
      evidence: {
        artifact: "runtime-trace-metrics.jsonl",
        span_id: "server-trace.event-loop-delay",
        p95_ms: 24,
        threshold_ms: 10,
      },
    })

    expect(
      createAgentTasksFromFindings({
        config: { ...defaultConfig(), workload: "server-trace" },
        repo_dir: "C:/repo/target-app",
        evidence_path: "C:/runs/target/evidence.jsonl",
        findings: [finding!],
      }),
    ).toEqual([
      expect.objectContaining({
        finding_id: "runtime.event-loop-delay-high",
        verification_workload: "server-trace",
        success_threshold: { metric: "p95_ms", max: 19 },
      }),
    ])
  })

  test("turns slow UI scenarios into repair-ready evidence", () => {
    const finding = diagnoseRun({
      config: { ...defaultConfig(), workload: "ui-trace" },
      samples: [],
      resources: [],
      native: [],
      ui_trace: {
        plan: { status: "completed" },
        scenarios: [
          {
            scenario_id: "click",
            target_id: "page-1",
            status: "passed",
            duration_ms: 850,
          },
        ],
      },
    }).find((entry) => entry.id === "ui.trace-scenario-slow")

    expect(finding).toMatchObject({
      severity: "warning",
      title: "UI scenario click took 850.0 ms",
      evidence: {
        artifact: "ui-scenarios.jsonl",
        scenario_id: "click",
        target_id: "page-1",
        duration_ms: 850,
        threshold_ms: 500,
      },
    })

    expect(
      createAgentTasksFromFindings({
        config: { ...defaultConfig(), workload: "ui-trace" },
        repo_dir: "C:/repo/target-app",
        evidence_path: "C:/runs/target/evidence.jsonl",
        findings: [finding!],
      }),
    ).toEqual([
      expect.objectContaining({
        finding_id: "ui.trace-scenario-slow",
        verification_workload: "ui-trace",
        success_threshold: { metric: "duration_ms", max: 680 },
      }),
    ])
  })

  test("flags invalid sample timestamps as data quality findings", () => {
    expect(
      diagnoseRun({
        config: defaultConfig(),
        samples: [memory("not-a-date", "opencode-serve", 100)],
        resources: [],
        native: [],
      }),
    ).toContainEqual(
      expect.objectContaining({
        id: "data.invalid-timestamp",
        severity: "critical",
        title: "Invalid timestamp in samples.jsonl",
      }),
    )
  })

  test("flags sample and resource count mismatches", () => {
    expect(
      diagnoseRun({
        config: defaultConfig(),
        samples: [
          memory("2026-01-01T00:00:00.000Z", "opencode-serve", 100),
          memory("2026-01-01T00:00:01.000Z", "opencode-serve", 101),
        ],
        resources: [resource("2026-01-01T00:00:00.000Z", "opencode-serve", { fd_count: 10 })],
        native: [],
      }),
    ).toContainEqual(
      expect.objectContaining({
        id: "data.sample-resource-mismatch",
        severity: "warning",
        title: "Sample/resource telemetry counts differ",
      }),
    )
  })

  test("requires warmup baselines for startup-heavy targets", () => {
    expect(
      diagnoseRun({
        config: defaultConfig(),
        samples: [
          memory("2026-01-01T00:00:00.000Z", "desktop-webkit", 100),
          memory("2026-01-01T00:00:01.000Z", "desktop-webkit", 101),
        ],
        resources: [
          resource("2026-01-01T00:00:00.000Z", "desktop-webkit", { fd_count: 10 }),
          resource("2026-01-01T00:00:01.000Z", "desktop-webkit", { fd_count: 11 }),
        ],
        native: [],
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "data.memory-baseline-missing",
          title: "Missing post-warmup memory baseline for desktop-webkit",
        }),
        expect.objectContaining({
          id: "data.resource-baseline-missing",
          title: "Missing post-warmup resource baseline for desktop-webkit",
        }),
      ]),
    )
  })

  test("flags duplicate baselines for one target", () => {
    expect(
      diagnoseRun({
        config: defaultConfig(),
        samples: [
          { ...memory("2026-01-01T00:00:00.000Z", "webkit-gtk", 100), memory_baseline: true },
          { ...memory("2026-01-01T00:00:01.000Z", "webkit-gtk", 101), memory_baseline: true },
        ],
        resources: [
          resource("2026-01-01T00:00:00.000Z", "webkit-gtk", { resource_baseline: true }),
          resource("2026-01-01T00:00:01.000Z", "webkit-gtk", { resource_baseline: true }),
        ],
        native: [],
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "data.memory-baseline-duplicate",
          title: "Multiple post-warmup memory baselines for webkit-gtk",
        }),
        expect.objectContaining({
          id: "data.resource-baseline-duplicate",
          title: "Multiple post-warmup resource baselines for webkit-gtk",
        }),
      ]),
    )
  })
})

function memory(time: string, label: string, rssMb: number): MemorySample {
  return {
    time,
    pid: 1,
    label,
    source: "test",
    rss_bytes: rssMb * 1024 * 1024,
  }
}

function resource(time: string, label: string, values: Partial<ResourceSample>): ResourceSample {
  return {
    time,
    pid: 1,
    label,
    source: "test",
    ...values,
  }
}
