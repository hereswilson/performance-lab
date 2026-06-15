import { join } from "node:path"
import { type HarnessConfig } from "../core/config.ts"
import { type ProcessRunner, type VersionProbe } from "../core/ports.ts"

export function createVersionProbe(
  processRunner: ProcessRunner,
  options?: { read_package_version?: (cwd?: string) => Promise<string | undefined> },
): VersionProbe {
  return {
    read: async (config: HarnessConfig) => {
      const node = await resolveCommand(processRunner, "node")
      const nodeVersion = node ? await readNodeVersion(processRunner, node) : undefined
      const repoCwd = config.repo_dir
      return {
        label: config.version_label,
        package_version: await (options?.read_package_version ?? readPackageVersion)(repoCwd),
        git_branch: await runText(processRunner, "git", ["branch", "--show-current"], repoCwd),
        git_head: await runText(processRunner, "git", ["rev-parse", "HEAD"], repoCwd),
        git_describe: await runText(processRunner, "git", ["describe", "--tags", "--always", "--dirty"], repoCwd),
        opencode_version_output: await runText(processRunner, config.opencode_command, [
          ...config.opencode_args,
          "--version",
        ]),
        opencode_runtime_version_output: await runText(processRunner, config.opencode_command, ["--version"]),
        opencode_runtime_revision_output: await runText(processRunner, config.opencode_command, ["--revision"]),
        opencode_runtime_exec_path_output: await runText(processRunner, config.opencode_command, [
          "-e",
          "console.log(process.execPath)",
        ]),
        node_version_output: nodeVersion,
        node_exec_path_output: node && nodeVersion ? await runText(processRunner, node, ["-p", "process.execPath"]) : undefined,
        opencode_command: config.opencode_command,
        opencode_args: config.opencode_args,
      }
    },
  }
}

async function readPackageVersion(cwd?: string) {
  const path = cwd ? join(cwd, "package.json") : "package.json"
  return (await Bun.file(path).json().catch(() => undefined))?.version as string | undefined
}

async function runText(processRunner: ProcessRunner, command: string, args: string[], cwd?: string) {
  const result = await processRunner.run(command, args, cwd ? { cwd } : undefined).catch(() => undefined)
  if (!result || result.exit_code !== 0) return undefined
  const value = result.stdout.trim()
  if (value.length === 0) return undefined
  return value
}

async function resolveCommand(processRunner: ProcessRunner, command: string) {
  const resolved = await runText(processRunner, process.platform === "win32" ? "where.exe" : "which", [command])
  return resolved?.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim()
}

async function readNodeVersion(processRunner: ProcessRunner, node: string) {
  const version = await runText(processRunner, node, ["--version"])
  if (!version?.startsWith("v")) return undefined
  return version
}
