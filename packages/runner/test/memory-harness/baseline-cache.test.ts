import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../../src/core/config"
import {
  baselineCacheKeyMatches,
  compareRunSummaries,
  createBaselineCacheKey,
  harnessCompatibilityVersion,
} from "../../src/core/baseline-cache"
import { type RunSubject, type RunManifest, type RunSummary } from "../../src/core/run"

describe("memory harness baseline cache", () => {
  test("builds stable keys that ignore volatile output locations", () => {
    const subject: RunSubject = {
      git_head: "abc123",
      opencode_command: "bun",
      opencode_args: ["run", "app"],
    }
    const system = systemMetadata()

    const first = createBaselineCacheKey({
      config: { ...defaultConfig(), output_root: "tmp/a", repo_dir: "tmp/a/repo", cache_mode: "incremental" },
      subject,
      system,
    })
    const second = createBaselineCacheKey({
      config: { ...defaultConfig(), output_root: "tmp/b", repo_dir: "tmp/b/repo", cache_mode: "full" },
      subject,
      system,
    })

    expect(first.hash).toBe(second.hash)
    expect(first.parts.harness_compatibility_version).toBe(harnessCompatibilityVersion)
    expect(first.parts.config.output_root).toBeUndefined()
    expect(first.parts.config.repo_dir).toBeUndefined()
    expect(first.parts.config.cache_mode).toBeUndefined()
  })

  test("ignores CI-only gate policy when building baseline cache keys", () => {
    const subject: RunSubject = {
      git_head: "abc123",
      opencode_command: "bun",
      opencode_args: ["run", "app"],
    }
    const system = systemMetadata()
    const normal = createBaselineCacheKey({ config: { ...defaultConfig(), cache_mode: "regression" }, subject, system })
    const ci = createBaselineCacheKey({
      config: { ...defaultConfig(), cache_mode: "regression", ci_regression: "fail" },
      subject,
      system,
    })

    expect(ci.hash).toBe(normal.hash)
    expect(ci.parts.config.ci_regression).toBeUndefined()
  })

  test("changes keys when workload inputs change", () => {
    const subject: RunSubject = { opencode_command: "bun", opencode_args: ["run", "app"] }
    const system = systemMetadata()
    const first = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "desktop-webkit", steps: 1 },
      subject,
      system,
    })
    const second = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "electron-pressure", steps: 1 },
      subject,
      system,
    })
    const third = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "desktop-webkit", steps: 2 },
      subject,
      system,
    })

    expect(first.hash).not.toBe(second.hash)
    expect(first.hash).not.toBe(third.hash)
  })

  test("changes keys when target environment policy changes", () => {
    const subject: RunSubject = { opencode_command: "bun", opencode_args: ["run", "app"] }
    const system = systemMetadata()
    const allowlist = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "electron-pressure", target_env_policy: "allowlist", target_env: { APP_MODE: "profile" } },
      subject,
      system,
    })
    const inherit = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "electron-pressure", target_env_policy: "inherit", target_env: { APP_MODE: "profile" } },
      subject,
      system,
    })
    const explicitValue = createBaselineCacheKey({
      config: { ...defaultConfig(), workload: "electron-pressure", target_env_policy: "allowlist", target_env: { APP_MODE: "smoke" } },
      subject,
      system,
    })

    expect(allowlist.hash).not.toBe(inherit.hash)
    expect(allowlist.hash).not.toBe(explicitValue.hash)
  })

  test("compares baseline keys by compatibility hash", () => {
    const subject: RunSubject = { opencode_command: "bun", opencode_args: [] }
    const key = createBaselineCacheKey({ config: defaultConfig(), subject, system: systemMetadata() })

    expect(baselineCacheKeyMatches(key, { ...key })).toBe(true)
    expect(baselineCacheKeyMatches(key, { ...key, hash: "different" })).toBe(false)
  })

  test("compares current memory and speed summaries against a cached baseline", () => {
    const comparison = compareRunSummaries({
      baseline: summary("baseline", {
        memory: {
          "electron-pressure": {
            count: 2,
            first_rss_bytes: 100,
            last_rss_bytes: 160,
            peak_rss_bytes: 180,
            p50_rss_bytes: 100,
            p95_rss_bytes: 180,
            p99_rss_bytes: 180,
            delta_rss_bytes: 60,
            growth_bytes_per_minute: 30,
          },
        },
        speed: {
          "startup": {
            count: 2,
            avg_ms: 100,
            p50_ms: 90,
            p95_ms: 120,
            p99_ms: 120,
            max_ms: 120,
          },
        },
      }),
      current: summary("current", {
        memory: {
          "electron-pressure": {
            count: 2,
            first_rss_bytes: 100,
            last_rss_bytes: 130,
            peak_rss_bytes: 140,
            p50_rss_bytes: 100,
            p95_rss_bytes: 140,
            p99_rss_bytes: 140,
            delta_rss_bytes: 30,
            growth_bytes_per_minute: 15,
          },
        },
        speed: {
          "startup": {
            count: 2,
            avg_ms: 130,
            p50_ms: 120,
            p95_ms: 150,
            p99_ms: 150,
            max_ms: 150,
          },
        },
      }),
    })

    expect(comparison.source_run_id).toBe("baseline")
    expect(comparison.current_run_id).toBe("current")
    expect(comparison.metrics).toContainEqual(
      expect.objectContaining({
        label: "electron-pressure",
        metric: "memory.delta_rss_bytes",
        baseline: 60,
        current: 30,
        delta: -30,
        ratio: 0.5,
        status: "improved",
      }),
    )
    expect(comparison.metrics).toContainEqual(
      expect.objectContaining({
        label: "startup",
        metric: "speed.p95_ms",
        baseline: 120,
        current: 150,
        delta: 30,
        ratio: 1.25,
        status: "regressed",
      }),
    )
    expect(comparison.highest_status).toBe("regressed")
  })
})

function summary(runId: string, overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    run_id: runId,
    workload: "electron-pressure",
    started_at: "2026-01-01T00:00:00.000Z",
    finished_at: "2026-01-01T00:01:00.000Z",
    output_dir: `/runs/${runId}`,
    repo_dir: "/repo/app",
    samples: 0,
    steps: 0,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [],
    heap_snapshots: [],
    ...overrides,
  }
}

function systemMetadata(): RunManifest["system"] {
  return {
    platform: "win32",
    arch: "x64",
    os_release: "test-release",
    os_version: "test-version",
    cpu_count: 8,
    total_memory_bytes: 16 * 1024 * 1024,
    bun_version: "1.2.3",
    exec_path: "bun",
    is_wsl: false,
  }
}
