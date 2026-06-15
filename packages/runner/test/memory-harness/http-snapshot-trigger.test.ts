import { describe, expect, test } from "bun:test"
import { createHttpSnapshotTrigger } from "../../src/infrastructure/http-snapshot-trigger"

describe("memory harness HTTP snapshot trigger", () => {
  test("posts threshold context and returns snapshot files", async () => {
    const bodies: unknown[] = []
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        bodies.push(await request.json())
        return Response.json({ file: "server.heapsnapshot" })
      },
    })

    try {
      await expect(
        createHttpSnapshotTrigger().request({
          target: {
            pid: 123,
            label: "opencode-serve",
            snapshot_url: `http://127.0.0.1:${server.port}/__memory-harness/snapshot`,
          },
          reason: "rss-threshold",
          sample: {
            time: new Date().toISOString(),
            pid: 123,
            label: "opencode-serve",
            source: "test",
            rss_bytes: 2048,
          },
        }),
      ).resolves.toEqual({ files: ["server.heapsnapshot"] })
      expect(bodies).toEqual([
        {
          reason: "rss-threshold",
          pid: 123,
          label: "opencode-serve",
          rss_bytes: 2048,
        },
      ])
    } finally {
      server.stop(true)
    }
  })

  test("does nothing when a target has no snapshot URL", async () => {
    await expect(
      createHttpSnapshotTrigger().request({
        target: { pid: 123, label: "harness" },
        reason: "rss-threshold",
        sample: {
          time: new Date().toISOString(),
          pid: 123,
          label: "harness",
          source: "test",
          rss_bytes: 2048,
        },
      }),
    ).resolves.toEqual({ files: [] })
  })

  test("times out stalled snapshot requests", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Promise<Response>(() => {}),
    })

    try {
      await expect(
        createHttpSnapshotTrigger({ timeout_ms: 5 }).request({
          target: {
            pid: 123,
            label: "opencode-serve",
            snapshot_url: `http://127.0.0.1:${server.port}/__memory-harness/snapshot`,
          },
          reason: "rss-threshold",
          sample: {
            time: new Date().toISOString(),
            pid: 123,
            label: "opencode-serve",
            source: "test",
            rss_bytes: 2048,
          },
        }),
      ).rejects.toThrow("snapshot trigger timed out after 5ms")
    } finally {
      server.stop(true)
    }
  })
})
