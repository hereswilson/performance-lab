import { mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Cause, Effect } from "effect"
import { type ProcessRunOptions, type ProcessRunner, type RunningProcess } from "../core/ports.ts"
import {
  abortSignalEffect,
  timeoutFailureEffect,
} from "./effect-async.ts"

type ProcessStartOptions = Parameters<ProcessRunner["start"]>[2]

export function createBunProcessRunner(): ProcessRunner {
  return {
    run: async (command: string, args: string[], options?: ProcessRunOptions) => {
      const proc = Bun.spawn([command, ...args], {
        cwd: options?.cwd,
        env: processEnv(options),
        stdout: "pipe",
        stderr: "pipe",
      })
      const exited = proc.exited.catch(() => 1)
      const stdout = collectText(proc.stdout)
      const stderr = collectText(proc.stderr)
      const outcome = await Effect.runPromise(
        waitForRunExit(exited, options).pipe(
          Effect.matchCause({
            onFailure: (cause) => ({ status: "cancelled" as const, message: String(Cause.squash(cause)) }),
            onSuccess: (exitCode) => ({ status: "exited" as const, exit_code: exitCode }),
          }),
        ),
      )
      let exitCode: number
      let cancellationMessage: string | undefined
      if (outcome.status === "cancelled") {
        cancellationMessage = outcome.message
        await stopBunProcessTree(proc, exited, { graceful_timeout_ms: 100, force_timeout_ms: 1_000 })
        exitCode = proc.exitCode ?? 1
      } else {
        exitCode = outcome.exit_code
      }
      const [stdoutText, stderrText] = await Promise.all([finishCollectedText(stdout), finishCollectedText(stderr)])
      return { command, args, exit_code: exitCode, stdout: stdoutText, stderr: appendStderr(stderrText, cancellationMessage) }
    },
    start: (command: string, args: string[], options?: ProcessStartOptions): RunningProcess => {
      const proc = Bun.spawn([command, ...args], {
        cwd: options?.cwd,
        env: processEnv(options),
        stdout: "pipe",
        stderr: "pipe",
      })
      const logDir = options?.log_dir ?? join(tmpdir(), "opencode-memory-harness", `${Date.now()}-${proc.pid}`)
      mkdirSync(logDir, { recursive: true })
      const logName = (options?.log_name ?? "process").replace(/[^a-zA-Z0-9._-]+/g, "-")
      const stdoutLogPath = join(logDir, `${logName}-${proc.pid}.stdout.log`)
      const stderrLogPath = join(logDir, `${logName}-${proc.pid}.stderr.log`)
      const exited = proc.exited.catch(() => 0)
      const drained = Promise.allSettled([drainToFile(proc.stdout, stdoutLogPath), drainToFile(proc.stderr, stderrLogPath)]).then(
        () => undefined,
      )
      return {
        pid: proc.pid,
        command,
        args,
        stdout_log_path: stdoutLogPath,
        stderr_log_path: stderrLogPath,
        exited: proc.exited,
        stop: async () => {
          await stopBunProcessTree(proc, exited)
          await Promise.race([drained, Bun.sleep(1_000)])
        },
      }
    },
  }
}

function processEnv(options?: { env?: Record<string, string>; inherit_env?: boolean }) {
  if (options?.inherit_env === false) return options.env ?? {}
  return options?.env ? { ...Bun.env, ...options.env } : Bun.env
}

function appendStderr(stderr: string, message?: string) {
  if (!message) return stderr
  const separator = stderr.length === 0 || stderr.endsWith("\n") ? "" : "\n"
  return `${stderr}${separator}${message}\n`
}

type RunExitOutcome =
  | {
      status: "exited"
      exit_code: number
    }
  | {
      status: "cancelled"
      message: string
    }

function waitForRunExit(exited: Promise<number>, options?: ProcessRunOptions): Effect.Effect<number, Error> {
  return Effect.raceFirst(
    Effect.tryPromise({
      try: () => exited,
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
    Effect.raceFirst(
      timeoutFailureEffect(options?.timeout_ms, () => new Error(`process timed out after ${options?.timeout_ms}ms`)),
      abortSignalEffect(options?.signal, () => new Error("process aborted")),
    ),
  )
}

type TextCollector = {
  done: Promise<string>
  cancel: () => Promise<string>
}

function collectText(stream: ReadableStream<Uint8Array>): TextCollector {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ""
  const done = (async () => {
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        text += decoder.decode(chunk.value, { stream: true })
      }
      text += decoder.decode()
    } catch {
      text += decoder.decode()
    } finally {
      reader.releaseLock()
    }
    return text
  })()
  return {
    done,
    cancel: async () => {
      await reader.cancel().catch(() => undefined)
      return done.catch(() => text)
    },
  }
}

function finishCollectedText(collector: TextCollector) {
  return Promise.race([collector.done, Bun.sleep(1_000).then(() => collector.cancel())])
}

export async function stopBunProcessTree(
  proc: ReturnType<typeof Bun.spawn>,
  exited: Promise<number>,
  options?: { graceful_timeout_ms?: number; force_timeout_ms?: number },
) {
  if (proc.exitCode !== null) {
    await exited
    return
  }

  await terminateDescendants(proc.pid)
  proc.kill()
  if (await waitForExit(exited, options?.graceful_timeout_ms ?? 2_000)) return

  await terminateDescendants(proc.pid, process.platform === "win32" ? undefined : "SIGKILL")
  if (proc.exitCode === null) proc.kill(process.platform === "win32" ? undefined : "SIGKILL")
  await Promise.race([exited, Bun.sleep(options?.force_timeout_ms ?? 2_000)])
}

async function waitForExit(exited: Promise<number>, timeoutMs: number) {
  return Promise.race([exited.then(() => true), Bun.sleep(timeoutMs).then(() => false)])
}

async function terminateDescendants(rootPid: number, signal?: Parameters<typeof process.kill>[1]) {
  const descendants = await collectDescendantPids(rootPid)
  for (const pid of descendants.reverse()) {
    killPid(pid, signal)
  }
  if (descendants.length > 0) await Bun.sleep(25)
}

async function collectDescendantPids(rootPid: number) {
  const processes = await readProcessParents()
  const childrenByParent = new Map<number, number[]>()
  for (const process of processes) {
    const children = childrenByParent.get(process.ppid) ?? []
    children.push(process.pid)
    childrenByParent.set(process.ppid, children)
  }

  const descendants: number[] = []
  const visited = new Set([rootPid])
  const stack = [...(childrenByParent.get(rootPid) ?? [])]
  while (stack.length > 0) {
    const pid = stack.pop()
    if (pid === undefined || visited.has(pid)) continue
    visited.add(pid)
    descendants.push(pid)
    stack.push(...(childrenByParent.get(pid) ?? []))
  }
  return descendants
}

async function readProcessParents() {
  const command = processParentCommand()
  const proc = Bun.spawn([command.command, ...command.args], {
    stdout: "pipe",
    stderr: "ignore",
  })
  const stdout = collectText(proc.stdout)
  const exitCode = await Promise.race([
    proc.exited.catch(() => 1),
    Bun.sleep(1_000).then(() => {
      proc.kill()
      return 1
    }),
  ])
  const output = await finishCollectedText(stdout)
  if (exitCode !== 0) return []
  return parseProcessParentLines(output)
}

function processParentCommand() {
  if (process.platform === "win32") {
    return {
      command: "powershell",
      args: [
        "-NoProfile",
        "-Command",
        'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
      ],
    }
  }

  return {
    command: "ps",
    args: process.platform === "linux" ? ["-eo", "pid=,ppid="] : ["-axo", "pid=,ppid="],
  }
}

function parseProcessParentLines(output: string) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => ({ pid: Number(match[1]), ppid: Number(match[2]) }))
    .filter((process) => Number.isInteger(process.pid) && Number.isInteger(process.ppid))
}

function killPid(pid: number, signal?: Parameters<typeof process.kill>[1]) {
  try {
    process.kill(pid, signal)
  } catch {}
}

async function drainToFile(stream: ReadableStream<Uint8Array>, file: string) {
  const reader = stream.getReader()
  const writer = Bun.file(file).writer()
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    writer.write(chunk.value)
  }
  await writer.end()
}
