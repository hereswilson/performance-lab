import { type HarnessConfig } from "../../../core/config.ts"
import { type ProcessRunner } from "../../../core/ports.ts"
import { type NativeToolStatus } from "../Domain/native-tool.ts"

export function createNativeToolResolver(
  processRunner: ProcessRunner,
  config: HarnessConfig,
  options?: { platform?: typeof process.platform; tool_timeout_ms?: number },
) {
  const platform = options?.platform ?? process.platform
  const toolTimeoutMs = options?.tool_timeout_ms ?? 5_000
  return {
    resolve: async (tool: string): Promise<NativeToolStatus> => {
      const found = await checkTool(processRunner, tool, platform, toolTimeoutMs)
      if (found.available) return { ...found, acquired: false }
      if (config.native_acquire !== "missing" || !config.native_acquire_command) return found

      const acquire = shellCommand(config.native_acquire_command.replaceAll("{tool}", tool), platform)
      const result = await processRunner.run(acquire.command, acquire.args, { timeout_ms: toolTimeoutMs }).catch((error) => ({
        command: acquire.command,
        args: acquire.args,
        exit_code: 1,
        stdout: "",
        stderr: String(error),
      }))
      const after = await checkTool(processRunner, tool, platform, toolTimeoutMs)
      if (after.available) return { ...after, acquired: true }
      return {
        ...after,
        error: result.stderr.trim() || result.stdout.trim() || `acquire failed with exit code ${result.exit_code}`,
      }
    },
  }
}

async function checkTool(
  processRunner: ProcessRunner,
  tool: string,
  platform: typeof process.platform,
  timeoutMs: number,
): Promise<NativeToolStatus> {
  const command = platform === "win32" ? { command: "where", args: [tool] } : { command: "which", args: [tool] }
  const result = await processRunner.run(command.command, command.args, { timeout_ms: timeoutMs }).catch(() => undefined)
  const path = result?.stdout.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim()
  if (result?.exit_code === 0 && path) return { tool, available: true, path, acquired: false }
  return { tool, available: false, acquired: false, error: "not found" }
}

function shellCommand(command: string, platform: typeof process.platform) {
  if (platform === "win32") return { command: "powershell", args: ["-NoProfile", "-Command", command] }
  return { command: "sh", args: ["-lc", command] }
}
