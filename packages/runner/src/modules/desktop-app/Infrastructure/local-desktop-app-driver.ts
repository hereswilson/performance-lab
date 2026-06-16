import { dirname, join, resolve } from "node:path"
import { type ProcessRunner } from "../../../core/ports.ts"
import { type DesktopAppDriver, type DesktopAppTarget } from "../Domain/desktop-app.ts"

export function createLocalDesktopAppDriver(processRunner: ProcessRunner): DesktopAppDriver {
  return {
    resolve: resolveLocalDesktopAppTarget,
    start: (input) =>
      processRunner.start(input.target.command, input.target.args, {
        cwd: input.target.cwd,
        log_dir: join(input.output_dir, "process-logs"),
        log_name: input.log_name,
        env: input.env,
        inherit_env: input.inherit_env,
      }),
  }
}

export function desktopAppHarnessEnv(input: { port: number }) {
  return {
    OPENCODE_MEMORY_HARNESS: "1",
    OPENCODE_PORT: String(input.port),
    OPENCODE_TEST_ONBOARDING: "1",
  }
}

export function desktopWarmupMs(durationMs: number) {
  if (durationMs <= 0) return 0
  return Math.min(durationMs, 10_000, Math.max(2_000, Math.floor(durationMs / 5)))
}

async function resolveLocalDesktopAppTarget(input: Parameters<DesktopAppDriver["resolve"]>[0]): Promise<DesktopAppTarget | undefined> {
  if (input.config.desktop_command)
    return {
      command: input.config.desktop_command,
      args: input.config.desktop_args,
      cwd: input.cwd,
      source: "explicit",
      prestart: [],
    }

  const repoRoot = await findDesktopRepoRoot(input.cwd)
  if (!repoRoot) return
  const desktopDir = join(repoRoot, "packages", "desktop")
  return {
    command: "node",
    args: [
      join(desktopDir, "node_modules", "electron-vite", "bin", "electron-vite.js"),
      "dev",
      ...electronRemoteDebuggingArgs(input.config),
    ],
    cwd: desktopDir,
    source: "repo-local",
    prestart: [{ command: "bun", args: ["./scripts/predev.ts"], cwd: desktopDir }],
  }
}

function electronRemoteDebuggingArgs(config: { ui_trace_control: string; cdp_endpoint?: string }) {
  if (config.ui_trace_control !== "electron-cdp" || !config.cdp_endpoint) return []
  const port = cdpEndpointPort(config.cdp_endpoint)
  return port ? ["--remoteDebuggingPort", port] : []
}

function cdpEndpointPort(endpoint: string) {
  try {
    const url = new URL(endpoint)
    return url.port || (url.protocol === "http:" ? "80" : "")
  } catch {
    return undefined
  }
}

async function findDesktopRepoRoot(cwd: string): Promise<string | undefined> {
  const current = resolve(cwd)
  if (await hasDesktopDevScript(current)) return current
  const parent = dirname(current)
  if (parent === current) return
  return findDesktopRepoRoot(parent)
}

async function hasDesktopDevScript(root: string) {
  const packagePath = join(root, "packages", "desktop", "package.json")
  if (!(await Bun.file(packagePath).exists())) return false
  return hasScript(await Bun.file(packagePath).json(), "dev")
}

function hasScript(value: unknown, script: string) {
  if (typeof value !== "object" || value === null || !("scripts" in value)) return false
  const scripts = value.scripts
  if (typeof scripts !== "object" || scripts === null || !(script in scripts)) return false
  return typeof scripts[script as keyof typeof scripts] === "string"
}
