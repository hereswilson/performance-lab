import { type ProcessRunner } from "../../../core/ports.ts"
import {
  createAgentEnvironmentInventory,
  normalizeAgentPlatform,
  type AgentEnvironmentInventory,
  type AgentExecutionEnvironment,
  type AgentExecutionPlatform,
} from "../Domain/environment-inventory.ts"

export type AgentEnvironmentProbeHost = {
  platform: string
  arch: string
}

const dockerInfoArgs = ["info", "--format", "{{.OSType}} {{.Architecture}} {{.ServerVersion}}"]
const wslListArgs = ["-l", "-v"]
const defaultProbeTimeoutMs = 5_000

export async function probeAgentExecutionEnvironments(input: {
  process_runner: ProcessRunner
  host?: AgentEnvironmentProbeHost
  generated_at?: string
  probe_timeout_ms?: number
}): Promise<AgentEnvironmentInventory> {
  const host = input.host ?? { platform: process.platform, arch: process.arch }
  const timeoutMs = input.probe_timeout_ms ?? defaultProbeTimeoutMs
  const environments: AgentExecutionEnvironment[] = [hostEnvironment(host)]

  environments.push(await dockerEnvironment(input.process_runner, timeoutMs))
  if (host.platform === "win32") {
    environments.push(...(await wslEnvironments(input.process_runner, timeoutMs)))
  }

  return createAgentEnvironmentInventory({
    generated_at: input.generated_at,
    environments,
  })
}

function hostEnvironment(host: AgentEnvironmentProbeHost): AgentExecutionEnvironment {
  const platform = normalizeNodePlatform(host.platform)
  return {
    id: hostEnvironmentId(platform, host.platform),
    kind: "host",
    platform,
    arch: host.arch,
    available: true,
    source: "process",
    resource_controls: resourceControlsForKind("host", platform),
  }
}

async function dockerEnvironment(processRunner: ProcessRunner, timeoutMs: number): Promise<AgentExecutionEnvironment> {
  const result = await processRunner
    .run("docker", dockerInfoArgs, { timeout_ms: timeoutMs })
    .catch((error) => ({
      command: "docker",
      args: dockerInfoArgs,
      exit_code: 1,
      stdout: "",
      stderr: String(error),
    }))
  const [osType, architecture, version] = result.stdout.trim().split(/\s+/)
  if (result.exit_code !== 0) {
    return {
      id: "docker-linux",
      kind: "container",
      platform: "linux",
      available: false,
      source: "docker",
      reason: conciseProbeError(result.stderr || result.stdout || `docker info exited ${result.exit_code}`),
    }
  }
  if (osType !== "linux") {
    return {
      id: "docker-linux",
      kind: "container",
      platform: "linux",
      available: false,
      arch: architecture,
      version,
      source: "docker",
      resource_controls: resourceControlsForKind("container", "linux"),
      reason: `Docker engine OSType is ${osType || "unknown"}, not linux`,
    }
  }
  return {
    id: "docker-linux",
    kind: "container",
    platform: "linux",
    available: true,
    arch: architecture,
    version,
    source: "docker",
    resource_controls: resourceControlsForKind("container", "linux"),
  }
}

async function wslEnvironments(processRunner: ProcessRunner, timeoutMs: number): Promise<AgentExecutionEnvironment[]> {
  const result = await processRunner
    .run("wsl.exe", wslListArgs, { timeout_ms: timeoutMs })
    .catch((error) => ({
      command: "wsl.exe",
      args: wslListArgs,
      exit_code: 1,
      stdout: "",
      stderr: String(error),
    }))
  if (result.exit_code !== 0) {
    return [
      {
        id: "wsl",
        kind: "wsl",
        platform: "linux",
        available: false,
        source: "wsl",
        reason: conciseProbeError(result.stderr || result.stdout || `wsl.exe exited ${result.exit_code}`),
      },
    ]
  }

  const distributions = parseWslList(result.stdout)
  if (distributions.length === 0) {
    return [
      {
        id: "wsl",
        kind: "wsl",
        platform: "linux",
        available: false,
      source: "wsl",
      resource_controls: resourceControlsForKind("wsl", "linux"),
      reason: "no WSL distributions found",
    },
    ]
  }
  return distributions.map((distribution) => ({
    id: `wsl:${safeEnvironmentId(distribution.name)}`,
    kind: "wsl",
    platform: "linux",
    available: distribution.version.length > 0 && distribution.state.toLowerCase() !== "installing",
    state: distribution.state,
    version: distribution.version,
    source: "wsl",
    resource_controls: resourceControlsForKind("wsl", "linux"),
    ...(distribution.version.length === 0 ? { reason: "WSL distribution version was not reported" } : {}),
  }))
}

function resourceControlsForKind(
  kind: AgentExecutionEnvironment["kind"],
  platform: AgentExecutionEnvironment["platform"],
): AgentExecutionEnvironment["resource_controls"] {
  if (kind === "container" && platform === "linux") {
    return {
      cpu_limit: "hard",
      memory_limit: "hard",
      cpu_throttle: "unsupported",
      mechanisms: ["docker --cpus", "docker --memory"],
      notes: ["Run-scoped CPU and memory limits are available for Linux containers."],
    }
  }
  if (kind === "wsl") {
    return {
      cpu_limit: "global",
      memory_limit: "global",
      cpu_throttle: "unsupported",
      mechanisms: [".wslconfig processors", ".wslconfig memory"],
      notes: ["WSL2 CPU and memory settings are VM-global and require WSL restart, not a run-scoped target flag."],
    }
  }
  if (platform === "windows") {
    return {
      cpu_limit: "advisory",
      memory_limit: "advisory",
      cpu_throttle: "unsupported",
      mechanisms: ["process affinity or priority where available", "Windows Job Objects future adapter"],
      notes: ["Windows host runs can be selected now; hard per-run memory limits need a dedicated host adapter."],
    }
  }
  if (platform === "macos") {
    return {
      cpu_limit: "unsupported",
      memory_limit: "unsupported",
      cpu_throttle: "unsupported",
      mechanisms: [],
      notes: ["No local macOS runner is available in this workspace."],
    }
  }
  return {
    cpu_limit: "advisory",
    memory_limit: "advisory",
    cpu_throttle: "unsupported",
    mechanisms: [],
    notes: ["Resource controls depend on the registered environment adapter."],
  }
}

function parseWslList(stdout: string) {
  return stdout
    .replace(/\0/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^NAME\s+STATE\s+VERSION$/i.test(line))
    .flatMap((line) => {
      const normalized = line.replace(/^\*\s*/, "").trim()
      const parts = normalized.split(/\s+/)
      if (parts.length < 3) return []
      const version = parts.at(-1) ?? ""
      const state = parts.at(-2) ?? ""
      const name = parts.slice(0, -2).join(" ")
      return name ? [{ name, state, version }] : []
    })
}

function normalizeNodePlatform(value: string): AgentExecutionPlatform {
  return normalizeAgentPlatform(value) ?? (value === "linux" ? "linux" : "other")
}

function hostEnvironmentId(platform: AgentExecutionPlatform, nodePlatform: string) {
  if (platform === "windows") return "windows-local"
  if (platform === "linux") return "linux-local"
  if (platform === "macos") return "macos-local"
  return `${safeEnvironmentId(nodePlatform)}-local`
}

function safeEnvironmentId(value: string) {
  return value.replace(/[^a-zA-Z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "") || "environment"
}

function conciseProbeError(value: string) {
  return value.trim().split(/\r?\n/)[0]?.slice(0, 240) || "probe failed"
}
