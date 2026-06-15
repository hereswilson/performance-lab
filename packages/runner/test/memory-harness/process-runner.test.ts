import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createBunProcessRunner } from "../../src/infrastructure/bun-process-runner"

describe("memory harness bun process runner", () => {
  test("drains stdout and stderr from a long-running process to log files", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const marker = join(root, "ready.txt")
    const script = join(root, "writer.js")
    await Bun.write(
      script,
      [
        "const marker = process.argv[2]",
        "for (let index = 0; index < 500; index++) {",
        '  process.stdout.write("stdout-" + index + " " + "x".repeat(512) + "\\n")',
        '  process.stderr.write("stderr-" + index + " " + "y".repeat(512) + "\\n")',
        "}",
        'await Bun.write(marker, "ready")',
        "setInterval(() => {}, 1000)",
      ].join("\n"),
    )

    const proc = createBunProcessRunner().start(process.execPath, [script, marker])
    try {
      expect(typeof proc.stdout_log_path).toBe("string")
      expect(typeof proc.stderr_log_path).toBe("string")
      if (!proc.stdout_log_path || !proc.stderr_log_path) throw new Error("process log paths were not exposed")

      await waitForText(marker, "ready")
      expect(await waitForText(proc.stdout_log_path, "stdout-499")).toContain("stdout-0")
      expect(await waitForText(proc.stderr_log_path, "stderr-499")).toContain("stderr-0")
    } finally {
      await proc.stop()
      if (proc.stdout_log_path) await rm(dirname(proc.stdout_log_path), { recursive: true, force: true })
      await rm(root, { recursive: true, force: true })
    }
  })

  test("stop is safe after exit and waits for remaining output logs", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const script = join(root, "exit.js")
    await Bun.write(
      script,
      [
        'process.stdout.write("done stdout\\n")',
        'process.stderr.write("done stderr\\n")',
      ].join("\n"),
    )

    const proc = createBunProcessRunner().start(process.execPath, [script])
    try {
      expect(await proc.exited).toBe(0)
      await proc.stop()
      await proc.stop()
      if (!proc.stdout_log_path || !proc.stderr_log_path) throw new Error("process log paths were not exposed")

      expect(await Bun.file(proc.stdout_log_path).text()).toContain("done stdout")
      expect(await Bun.file(proc.stderr_log_path).text()).toContain("done stderr")
    } finally {
      await proc.stop()
      if (proc.stdout_log_path) await rm(dirname(proc.stdout_log_path), { recursive: true, force: true })
      await rm(root, { recursive: true, force: true })
    }
  })

  test("can write process logs into a caller-owned artifact directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const logDir = join(root, "process-logs")
    const script = join(root, "exit.js")
    await Bun.write(script, 'process.stdout.write("artifact stdout\\n")')

    const proc = createBunProcessRunner().start(process.execPath, [script], { log_dir: logDir, log_name: "serve log" })
    try {
      expect(await proc.exited).toBe(0)
      await proc.stop()
      expect(proc.stdout_log_path?.startsWith(logDir)).toBe(true)
      expect(proc.stdout_log_path).toContain("serve-log")
      if (!proc.stdout_log_path) throw new Error("process log path was not exposed")
      expect(await Bun.file(proc.stdout_log_path).text()).toContain("artifact stdout")
    } finally {
      await proc.stop()
      await rm(root, { recursive: true, force: true })
    }
  })

  test("can run with explicit env without inheriting parent env", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const script = join(root, "env.js")
    Bun.env.MEMORY_HARNESS_SECRET = "do-not-leak"
    await Bun.write(
      script,
      [
        "console.log(JSON.stringify({",
        "  target: process.env.TARGET_ONLY,",
        "  secret: process.env.MEMORY_HARNESS_SECRET,",
        "}))",
      ].join("\n"),
    )

    try {
      const result = await createBunProcessRunner().run(process.execPath, [script], {
        env: { TARGET_ONLY: "1" },
        inherit_env: false,
      })
      expect(result.exit_code).toBe(0)
      expect(JSON.parse(result.stdout)).toEqual({ target: "1" })
    } finally {
      delete Bun.env.MEMORY_HARNESS_SECRET
      await rm(root, { recursive: true, force: true })
    }
  })

  test("run terminates a process when its timeout expires", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const pidFile = join(root, "run-timeout.pid")
    const script = join(root, "ignore-timeout.js")
    await Bun.write(script, cancellableRunScript())

    try {
      const run = createBunProcessRunner().run(process.execPath, [script, pidFile], { timeout_ms: 100 })
      const pid = await waitForPid(pidFile)
      const result = await run

      expect(result.exit_code).not.toBe(0)
      expect(result.stdout).toContain("run-started")
      expect(result.stderr).toContain("process timed out after 100ms")
      await waitForProcessExit(pid)
      expect(await processAlive(pid)).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("run terminates a process when its abort signal fires", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const pidFile = join(root, "run-abort.pid")
    const script = join(root, "ignore-abort.js")
    await Bun.write(script, cancellableRunScript())
    const controller = new AbortController()

    try {
      const run = createBunProcessRunner().run(process.execPath, [script, pidFile], { signal: controller.signal })
      const pid = await waitForPid(pidFile)
      controller.abort()
      const result = await run

      expect(result.exit_code).not.toBe(0)
      expect(result.stdout).toContain("run-started")
      expect(result.stderr).toContain("process aborted")
      await waitForProcessExit(pid)
      expect(await processAlive(pid)).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("stop force-kills a process that ignores graceful termination", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const script = join(root, "ignore-term.js")
    await Bun.write(
      script,
      [
        "process.on('SIGTERM', () => {})",
        "process.on('SIGINT', () => {})",
        "setInterval(() => {}, 1000)",
      ].join("\n"),
    )

    const proc = createBunProcessRunner().start(process.execPath, [script])
    const started = performance.now()
    try {
      await proc.stop()
      expect(performance.now() - started).toBeLessThan(6_000)
    } finally {
      await proc.stop()
      await rm(root, { recursive: true, force: true })
    }
  })

  test("stop terminates the child process tree", async () => {
    if (!(await commandSucceeds("node", ["--version"]))) return
    const root = await mkdtemp(join(tmpdir(), "memory-harness-process-"))
    const childPidFile = join(root, "child.pid")
    const childScript = join(root, "child.cjs")
    const parentScript = join(root, "parent.cjs")
    await Bun.write(
      childScript,
      ["const fs = require('node:fs')", "fs.writeFileSync(process.argv[2], String(process.pid))", "setInterval(() => {}, 1000)"].join("\n"),
    )
    await Bun.write(
      parentScript,
      [
        "const fs = require('node:fs')",
        "const { spawn } = require('node:child_process')",
        "const child = spawn(process.execPath, [process.argv[2], process.argv[3]], { stdio: 'ignore' })",
        "fs.writeFileSync(process.argv[4], String(child.pid))",
        "setInterval(() => {}, 1000)",
      ].join("\n"),
    )

    const proc = createBunProcessRunner().start("node", [parentScript, childScript, childPidFile, join(root, "parent-child.pid")])
    const childPid = await waitForPid(childPidFile)
    try {
      expect(await processAlive(childPid)).toBe(true)
      await proc.stop()
      await waitForProcessExit(childPid)
      expect(await processAlive(childPid)).toBe(false)
    } finally {
      await proc.stop()
      killProcess(childPid)
      await rm(root, { recursive: true, force: true })
    }
  })
})

async function waitForText(file: string, text: string) {
  const started = Date.now()
  while (Date.now() - started < 5_000) {
    if (await Bun.file(file).exists()) {
      const content = await Bun.file(file).text()
      if (content.includes(text)) return content
    }
    await Bun.sleep(25)
  }
  throw new Error(`timed out waiting for ${text} in ${file}`)
}

async function waitForPid(file: string) {
  const started = Date.now()
  while (Date.now() - started < 5_000) {
    if (await Bun.file(file).exists()) {
      const text = await Bun.file(file).text()
      const pid = Number(text.trim())
      if (Number.isInteger(pid)) return pid
    }
    await Bun.sleep(25)
  }
  throw new Error(`timed out waiting for pid in ${file}`)
}

async function waitForProcessExit(pid: number) {
  const started = Date.now()
  while (Date.now() - started < 5_000) {
    if (!(await processAlive(pid))) return
    await Bun.sleep(25)
  }
}

async function processAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killProcess(pid: number) {
  try {
    process.kill(pid)
  } catch {}
}

function cancellableRunScript() {
  return [
    "const pidFile = process.argv[2]",
    'process.stdout.write("run-started\\n")',
    'process.stderr.write("run-stderr-before-cancel\\n")',
    "await Bun.write(pidFile, String(process.pid))",
    "process.on('SIGTERM', () => {})",
    "process.on('SIGINT', () => {})",
    "setInterval(() => {}, 1000)",
  ].join("\n")
}

async function commandSucceeds(command: string, args: string[]) {
  try {
    return (await Bun.spawn([command, ...args], { stdout: "ignore", stderr: "ignore" }).exited.catch(() => 1)) === 0
  } catch {
    return false
  }
}
