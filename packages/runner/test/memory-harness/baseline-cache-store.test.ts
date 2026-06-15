import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { createBaselineCacheKey } from "../../src/core/baseline-cache"
import { type RunManifest, type RunSummary } from "../../src/core/run"
import { createJsonBaselineCacheStore } from "../../src/infrastructure/baseline-cache-store"

describe("memory harness baseline cache store", () => {
  test("writes and reads summaries by baseline key", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-cache-"))
    const store = createJsonBaselineCacheStore(root)
    const key = createBaselineCacheKey({
      config: defaultConfig(),
      subject: { opencode_command: "bun", opencode_args: [] },
      system: systemMetadata(),
    })

    try {
      await store.write({
        key,
        summary: summary(root),
        manifest: {
          id: "run-1",
          started_at: "2026-01-01T00:00:00.000Z",
          cwd: root,
          repo_dir: join(root, "repo"),
          output_dir: join(root, "run-1"),
          config: defaultConfig(),
          subject: { opencode_command: "bun", opencode_args: [] },
          system: systemMetadata(),
        },
      })

      await expect(store.read(key)).resolves.toMatchObject({
        key: { hash: key.hash },
        summary: { run_id: "run-1", workload: "diff-snapshot" },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function summary(root: string): RunSummary {
  return {
    run_id: "run-1",
    workload: "diff-snapshot",
    started_at: "2026-01-01T00:00:00.000Z",
    finished_at: "2026-01-01T00:00:01.000Z",
    output_dir: join(root, "run-1"),
    repo_dir: join(root, "repo"),
    samples: 1,
    steps: 1,
    measurements: 0,
    resource_samples: 0,
    native_artifacts: 0,
    snapshot_triggers: 0,
    findings: [],
    heap_snapshots: [],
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
