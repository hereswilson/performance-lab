import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Cause, Effect } from "effect"
import { type HarnessConfig } from "../../../core/config.ts"
import { type NativeDiagnosticsCollector, type ProcessResult, type ProcessRunner } from "../../../core/ports.ts"
import { type MemoryTarget, type NativeDiagnosticArtifact } from "../../../core/run.ts"
import { type NativeToolStatus } from "../Domain/native-tool.ts"
import { createNativeToolResolver } from "./native-tool-resolver.ts"

export function createNativeDiagnosticsCollector(
  config: HarnessConfig,
  processRunner: ProcessRunner,
  options?: { platform?: typeof process.platform; proc_root?: string; tool_timeout_ms?: number },
): NativeDiagnosticsCollector {
  const platform = options?.platform ?? process.platform
  const toolTimeoutMs = options?.tool_timeout_ms ?? 5_000
  return {
    start: async (input) => {
      const outputDir = join(input.manifest.output_dir, "native-diagnostics")
      await mkdir(outputDir, { recursive: true })
      const tools = await Promise.all(
        [...new Set(config.native_tools)].map((tool) =>
          createNativeToolResolver(processRunner, config, { platform }).resolve(tool),
        ),
      )
      await input.checkpoint("native-diagnostics.tools", tools)
      const capture = (targets: MemoryTarget[], reason: string) =>
        collectPlatformArtifacts({
          platform,
          proc_root: options?.proc_root ?? "/proc",
          output_dir: outputDir,
          targets,
          tools,
          process_runner: processRunner,
          reason,
          tool_timeout_ms: toolTimeoutMs,
        })

      return {
        capture: (target, reason) => capture([target], reason),
        stop: async () => [...tools.map(toolStatusArtifact), ...(await capture(input.targets(), "run-stop"))],
      }
    },
  }
}

function toolStatusArtifact(status: NativeToolStatus): NativeDiagnosticArtifact {
  return {
    tool: status.tool,
    kind: "tool-status",
    available: status.available,
    acquired: status.acquired,
    path: status.path,
    error: status.error,
  }
}

async function collectPlatformArtifacts(input: {
  platform: typeof process.platform
  proc_root: string
  output_dir: string
  targets: MemoryTarget[]
  tools: NativeToolStatus[]
  process_runner: ProcessRunner
  reason: string
  tool_timeout_ms: number
}) {
  if (input.platform !== "linux") {
    return [
      {
        tool: "native-diagnostics",
        kind: "platform",
        available: false,
        error: `native diagnostics collection is not implemented for ${input.platform}`,
      },
    ]
  }

  return [
    ...(await Promise.all(input.targets.flatMap((target) => procArtifacts(input.proc_root, input.output_dir, target, input.reason)))).flat(),
    ...(await Promise.all(
      input.tools
        .filter((tool) => tool.tool === "pmap" && tool.available)
        .flatMap((tool) =>
          input.targets.map((target) =>
            pmapArtifact(input.process_runner, input.output_dir, tool, target, input.reason, input.tool_timeout_ms),
          ),
        ),
    )),
  ]
}

function procArtifacts(procRoot: string, outputDir: string, target: MemoryTarget, reason: string) {
  return ["status", "maps", "smaps_rollup"].map((kind) => copyProcArtifact(procRoot, outputDir, target, kind, reason))
}

async function copyProcArtifact(
  procRoot: string,
  outputDir: string,
  target: MemoryTarget,
  kind: string,
  reason: string,
): Promise<NativeDiagnosticArtifact> {
  const path = join(outputDir, `${safeName(target.label)}-${target.pid}-${kind}.txt`)
  return readFile(join(procRoot, String(target.pid), kind), "utf8")
    .then((content) => writeFile(path, content).then(() => ({ tool: "procfs", kind, reason, path, available: true })))
    .catch((error) => ({ tool: "procfs", kind, reason, available: false, error: String(error) }))
}

async function pmapArtifact(
  processRunner: ProcessRunner,
  outputDir: string,
  tool: NativeToolStatus,
  target: MemoryTarget,
  reason: string,
  timeoutMs: number,
): Promise<NativeDiagnosticArtifact> {
  const path = join(outputDir, `${safeName(target.label)}-${target.pid}-pmap-x.txt`)
  const command = tool.path ?? tool.tool
  const args = ["-x", String(target.pid)]
  const result = await Effect.runPromise(
    runNativeToolWithDeadline(processRunner, command, args, tool.tool, timeoutMs).pipe(
      Effect.matchCause({
        onFailure: (cause) => ({
          command,
          args,
          exit_code: 1,
          stdout: "",
          stderr: String(Cause.squash(cause)),
        }),
        onSuccess: (value) => value,
      }),
    ),
  )
  await writeFile(path, [result.stdout, result.stderr].filter((value) => value.length > 0).join("\n"))
  return {
    tool: tool.tool,
    kind: "pmap-x",
    reason,
    path,
    available: true,
    error: result.exit_code === 0 ? undefined : result.stderr || `pmap failed with exit code ${result.exit_code}`,
  }
}

function runNativeToolWithDeadline(
  processRunner: ProcessRunner,
  command: string,
  args: string[],
  tool: string,
  timeoutMs: number,
): Effect.Effect<ProcessResult, unknown> {
  return Effect.callback<ProcessResult, unknown>((resume) => {
    let settled = false
    const settle = (effect: Effect.Effect<ProcessResult, unknown>) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resume(effect)
    }
    const timeout = setTimeout(
      () => settle(Effect.fail(new Error(`native diagnostic ${tool} timed out after ${timeoutMs}ms`))),
      timeoutMs,
    )
    processRunner.run(command, args, { timeout_ms: timeoutMs }).then(
      (result) => settle(Effect.succeed(result)),
      (error) => settle(Effect.fail(error)),
    )
    return Effect.sync(() => clearTimeout(timeout))
  })
}

function safeName(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-")
}
