import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { type ProcessRunner } from "../../src/core/ports"
import { type RunManifest } from "../../src/core/run"
import { createNativeDiagnosticsCollector } from "../../src/infrastructure/native-diagnostics-collector"

describe("memory harness native diagnostics collector", () => {
  test("acquires configured tools and writes Linux proc and pmap artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-native-"))
    const procRoot = join(root, "proc")
    const outputDir = join(root, "out")
    await mkdir(join(procRoot, "42"), { recursive: true })
    await writeFile(join(procRoot, "42", "status"), "Name:\tbun\n")
    await writeFile(join(procRoot, "42", "maps"), "00400000-00452000 r-xp /usr/bin/bun\n")
    await writeFile(join(procRoot, "42", "smaps_rollup"), "Rss: 100 kB\n")

    try {
      const calls: string[] = []
      const session = await createNativeDiagnosticsCollector(
        {
          ...defaultConfig(),
          native_diagnostics: "auto",
          native_acquire: "missing",
          native_tools: ["pmap"],
          native_acquire_command: "install {tool}",
        },
        createProcessRunner(calls),
        { platform: "linux", proc_root: procRoot },
      ).start({
        manifest: createManifest(outputDir),
        targets: () => [{ pid: 42, label: "opencode-serve" }],
        checkpoint: async () => {},
      })

      const artifacts = await session.stop()
      expect(calls).toEqual(["which pmap", "sh -lc install pmap", "which pmap", "/usr/bin/pmap -x 42"])
      expect(artifacts).toContainEqual({ tool: "pmap", kind: "tool-status", available: true, acquired: true, path: "/usr/bin/pmap" })
      expect(artifacts.some((artifact) => artifact.tool === "procfs" && artifact.kind === "smaps_rollup" && artifact.path)).toBe(true)
      expect(artifacts.some((artifact) => artifact.tool === "pmap" && artifact.kind === "pmap-x" && artifact.path)).toBe(true)
      expect(await Bun.file(join(outputDir, "native-diagnostics", "opencode-serve-42-smaps_rollup.txt")).exists()).toBe(true)
      expect(await Bun.file(join(outputDir, "native-diagnostics", "opencode-serve-42-pmap-x.txt")).text()).toContain("mapped")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records unavailable tools without failing collection", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-native-"))
    try {
      const session = await createNativeDiagnosticsCollector(
        { ...defaultConfig(), native_diagnostics: "auto", native_tools: ["heaptrack"] },
        createProcessRunner([]),
        { platform: "linux", proc_root: join(root, "missing-proc") },
      ).start({
        manifest: createManifest(join(root, "out")),
        targets: () => [{ pid: 42, label: "opencode-serve" }],
        checkpoint: async () => {},
      })

      const artifacts = await session.stop()
      expect(artifacts).toContainEqual({ tool: "heaptrack", kind: "tool-status", available: false, acquired: false, error: "not found" })
      expect(artifacts.some((artifact) => artifact.tool === "procfs" && artifact.error)).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("bounds stalled native tool captures without blocking procfs artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-native-"))
    const procRoot = join(root, "proc")
    const outputDir = join(root, "out")
    await mkdir(join(procRoot, "42"), { recursive: true })
    await writeFile(join(procRoot, "42", "status"), "Name:\tbun\n")
    await writeFile(join(procRoot, "42", "maps"), "00400000-00452000 r-xp /usr/bin/bun\n")
    await writeFile(join(procRoot, "42", "smaps_rollup"), "Rss: 100 kB\n")

    try {
      const session = await createNativeDiagnosticsCollector(
        { ...defaultConfig(), native_diagnostics: "auto", native_tools: ["pmap"] },
        createStalledPmapRunner(),
        { platform: "linux", proc_root: procRoot, tool_timeout_ms: 25 },
      ).start({
        manifest: createManifest(outputDir),
        targets: () => [{ pid: 42, label: "opencode-serve" }],
        checkpoint: async () => {},
      })

      const artifacts = await Promise.race([
        session.stop(),
        Bun.sleep(200).then(() => {
          throw new Error("native diagnostics stop did not return before hung pmap")
        }),
      ])

      expect(artifacts.some((artifact) => artifact.tool === "procfs" && artifact.kind === "smaps_rollup" && artifact.path)).toBe(true)
      expect(artifacts).toContainEqual(
        expect.objectContaining({
          tool: "pmap",
          kind: "pmap-x",
          available: true,
          error: expect.stringContaining("native diagnostic pmap timed out after 25ms"),
        }),
      )
      expect(await Bun.file(join(outputDir, "native-diagnostics", "opencode-serve-42-pmap-x.txt")).text()).toContain(
        "native diagnostic pmap timed out after 25ms",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function createManifest(outputDir: string): RunManifest {
  return {
    id: "test",
    started_at: new Date().toISOString(),
    cwd: process.cwd(),
    repo_dir: outputDir,
    output_dir: outputDir,
    config: defaultConfig(),
    subject: { opencode_command: "bun", opencode_args: [] },
    system: {
      platform: "linux",
      arch: "x64",
      os_release: "test-release",
      os_version: "test-version",
      cpu_count: 1,
      total_memory_bytes: 1024,
      bun_version: Bun.version,
      exec_path: process.execPath,
      is_wsl: false,
    },
  }
}

function createProcessRunner(calls: string[]): ProcessRunner {
  return {
    run: async (command, args) => {
      calls.push([command, ...args].join(" "))
      if (command === "which" && args[0] === "pmap" && calls.length === 3) {
        return { command, args, exit_code: 0, stdout: "/usr/bin/pmap\n", stderr: "" }
      }
      if (command === "sh") return { command, args, exit_code: 0, stdout: "installed\n", stderr: "" }
      if (command === "/usr/bin/pmap") return { command, args, exit_code: 0, stdout: "mapped memory\n", stderr: "" }
      return { command, args, exit_code: 1, stdout: "", stderr: "missing" }
    },
    start: (command, args) => ({
      pid: 1,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}

function createStalledPmapRunner(): ProcessRunner {
  return {
    run: async (command, args) => {
      if (command === "which" && args[0] === "pmap") {
        return { command, args, exit_code: 0, stdout: "/usr/bin/pmap\n", stderr: "" }
      }
      if (command === "/usr/bin/pmap") return new Promise(() => {})
      return { command, args, exit_code: 1, stdout: "", stderr: "missing" }
    },
    start: (command, args) => ({
      pid: 1,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}
