import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { type ProcessRunner } from "../../src/core/ports"
import {
  createLocalOpencodeDriver,
  serveStartWaitOptions,
  waitForServer,
} from "../../src/infrastructure/local-opencode-driver"

describe("memory harness local opencode driver", () => {
  test("waits for the status endpoint without depending on the UI root route", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === "/status") return Response.json({ ok: true })
        return new Promise<Response>(() => {})
      },
    })

    try {
      if (server.port === undefined) throw new Error("test server did not bind a port")
      await expect(
        waitForServer(server.port, { deadline_ms: 500, interval_ms: 10, probe_timeout_ms: 50 }),
      ).resolves.toBeUndefined()
    } finally {
      server.stop(true)
    }
  })

  test("aborts startup waits before the configured serve-start deadline", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Promise<Response>(() => {}),
    })
    const controller = new AbortController()
    const started = performance.now()

    try {
      if (server.port === undefined) throw new Error("test server did not bind a port")
      const wait = waitForServer(server.port, {
        deadline_ms: 750,
        interval_ms: 250,
        probe_timeout_ms: 250,
        signal: controller.signal,
      })
      await Bun.sleep(20)
      controller.abort()

      await expect(wait).rejects.toThrow("opencode serve startup aborted")
      expect(performance.now() - started).toBeLessThan(200)
    } finally {
      server.stop(true)
    }
  })

  test("does not treat non-OK status responses as ready", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === "/status") return Response.json({ ok: false }, { status: 503 })
        return Response.json({ ok: false }, { status: 404 })
      },
    })

    try {
      if (server.port === undefined) throw new Error("test server did not bind a port")
      await expect(
        waitForServer(server.port, { deadline_ms: 50, interval_ms: 5, probe_timeout_ms: 10 }),
      ).rejects.toThrow("opencode serve did not start")
    } finally {
      server.stop(true)
    }
  })

  test("uses the configured serve startup deadline", () => {
    expect(serveStartWaitOptions({ ...defaultConfig(), serve_start_timeout_ms: 120_000 })).toEqual({
      deadline_ms: 120_000,
    })
  })

  test("stops the started process when serve startup never becomes ready", async () => {
    const stops: string[] = []
    const runner: ProcessRunner = {
      run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
      start: (command, args) => ({
        pid: 42,
        command,
        args,
        exited: new Promise<number>(() => {}),
        stop: async () => {
          stops.push("stop")
        },
      }),
    }

    await expect(
      createLocalOpencodeDriver({ ...defaultConfig(), serve_start_timeout_ms: 5 }, runner).startServe({
        repo_dir: "repo",
        port: 65534,
        output_dir: "out",
      }),
    ).rejects.toThrow("opencode serve did not start")
    expect(stops).toEqual(["stop"])
  })

  test("enables authenticated harness probe routes for served workloads", async () => {
    const status = Bun.serve({
      port: 0,
      fetch: () => Response.json({ ok: true }),
    })
    const starts: Parameters<ProcessRunner["start"]>[] = []
    const runner: ProcessRunner = {
      run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
      start: (command, args, options) => {
        starts.push([command, args, options])
        return {
          pid: 42,
          command,
          args,
          exited: Promise.resolve(0),
          stop: async () => {},
        }
      },
    }

    try {
      if (status.port === undefined) throw new Error("test server did not bind a port")
      Bun.env.OPENCODE_MEMORY_HARNESS_SECRET = "do-not-leak"
      const server = await createLocalOpencodeDriver(
        { ...defaultConfig(), target_env: { TARGET_ONLY: "1" }, target_env_allowlist: ["PATH"] },
        runner,
      ).startServe({
        repo_dir: "repo",
        port: status.port,
        output_dir: "out",
      })

      expect(starts[0]?.[2]?.inherit_env).toBe(false)
      expect(starts[0]?.[2]?.env).toMatchObject({ OPENCODE_MEMORY_HARNESS: "1" })
      expect(starts[0]?.[2]?.env).toMatchObject({ TARGET_ONLY: "1" })
      expect(starts[0]?.[2]?.env?.OPENCODE_MEMORY_HARNESS_SECRET).toBeUndefined()
      expect(starts[0]?.[2]?.env?.OPENCODE_MEMORY_HARNESS_TOKEN).toBeTruthy()
      expect(server.file_probe_url).toContain("/__memory-harness/file-content")
      expect(server.typed_file_probe_url).toContain("/__memory-harness/file-content-typed")
      expect(server.typed_raw_file_probe_url).toContain("/__memory-harness/file-content-typed-raw")
      expect(server.production_file_probe_url).toContain("/__memory-harness/file-content-production")
      expect(server.production_raw_file_probe_url).toContain("/__memory-harness/file-content-production-raw")
      expect(server.gc_url).toContain("/__memory-harness/gc")
      expect(server.snapshot_url).toBeUndefined()
    } finally {
      delete Bun.env.OPENCODE_MEMORY_HARNESS_SECRET
      status.stop(true)
    }
  })

  test("keeps opencode-auto snapshots inside the harness output directory", async () => {
    const status = Bun.serve({
      port: 0,
      fetch: () => Response.json({ ok: true }),
    })
    const starts: Parameters<ProcessRunner["start"]>[] = []
    const runner: ProcessRunner = {
      run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
      start: (command, args, options) => {
        starts.push([command, args, options])
        return {
          pid: 42,
          command,
          args,
          exited: Promise.resolve(0),
          stop: async () => {},
        }
      },
    }

    try {
      if (status.port === undefined) throw new Error("test server did not bind a port")
      const server = await createLocalOpencodeDriver({ ...defaultConfig(), snapshot_mode: "opencode-auto" }, runner).startServe({
        repo_dir: "repo",
        port: status.port,
        output_dir: "out",
      })

      expect(starts[0]?.[2]?.env).toMatchObject({
        OPENCODE_AUTO_HEAP_SNAPSHOT: "1",
        OPENCODE_MEMORY_HARNESS_SNAPSHOT_DIR: join("out", "heap-snapshots"),
      })
      expect(server.snapshot_url).toBeUndefined()
    } finally {
      status.stop(true)
    }
  })
})
