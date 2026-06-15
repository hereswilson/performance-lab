export type ElectronProcessRole = "main" | "renderer" | "gpu" | "utility" | "crashpad" | "sidecar" | "unknown"
export type ElectronProcessRoleEvidence =
  | "electron-root"
  | "electron-type-arg"
  | "crashpad-command"
  | "configured-sidecar-command"
  | "none"

export type ElectronProcessInput = {
  pid: number
  ppid: number
  rss_bytes?: number
  command_line?: string
}

export type ElectronProcessAttribution = {
  pid: number
  ppid: number
  rss_bytes?: number
  role: ElectronProcessRole
  evidence: ElectronProcessRoleEvidence
  confidence: number
}

export type ElectronProcessRoleSummary = {
  role: ElectronProcessRole
  count: number
  rss_bytes: number
}

const roleOrder: ElectronProcessRole[] = ["main", "renderer", "gpu", "utility", "crashpad", "sidecar", "unknown"]

export function attributeElectronProcessRoles(input: {
  target_pid: number
  sidecar_commands?: string[]
  processes: ElectronProcessInput[]
}): ElectronProcessAttribution[] {
  const root = input.processes.find((process) => process.pid === input.target_pid)
  const hasElectronRoot = root ? looksLikeElectronRoot(root.command_line) : false
  return input.processes.map((process) =>
    attributeProcess({ ...input, sidecar_commands: input.sidecar_commands ?? [], process, hasElectronRoot }),
  )
}

export function summarizeElectronProcessRoles(
  processes: ElectronProcessAttribution[],
): ElectronProcessRoleSummary[] {
  return roleOrder.flatMap((role) => {
    const matching = processes.filter((process) => process.role === role)
    if (matching.length === 0) return []
    return [
      {
        role,
        count: matching.length,
        rss_bytes: matching.reduce((sum, process) => sum + (process.rss_bytes ?? 0), 0),
      },
    ]
  })
}

function attributeProcess(input: {
  target_pid: number
  sidecar_commands: string[]
  processes: ElectronProcessInput[]
  process: ElectronProcessInput
  hasElectronRoot: boolean
}): ElectronProcessAttribution {
  if (!input.hasElectronRoot) return withRole(input.process, "unknown", "none")
  if (input.process.pid === input.target_pid) return withRole(input.process, "main", "electron-root")

  const commandLine = input.process.command_line ?? ""
  const chromiumType = readChromiumType(commandLine)
  if (chromiumType === "renderer") return withRole(input.process, "renderer", "electron-type-arg")
  if (chromiumType === "gpu-process") return withRole(input.process, "gpu", "electron-type-arg")
  if (chromiumType === "utility") return withRole(input.process, "utility", "electron-type-arg")
  if (/\bcrashpad(?:_handler)?\b/i.test(commandLine)) return withRole(input.process, "crashpad", "crashpad-command")
  if (matchesSidecarCommand(commandLine, input.sidecar_commands ?? [])) {
    return withRole(input.process, "sidecar", "configured-sidecar-command")
  }
  return withRole(input.process, "unknown", "none")
}

function withRole(
  process: ElectronProcessInput,
  role: ElectronProcessRole,
  evidence: ElectronProcessRoleEvidence,
): ElectronProcessAttribution {
  return {
    pid: process.pid,
    ppid: process.ppid,
    ...(process.rss_bytes === undefined ? {} : { rss_bytes: process.rss_bytes }),
    role,
    evidence,
    confidence: evidence === "none" ? 0 : 1,
  }
}

function looksLikeElectronRoot(commandLine: string | undefined) {
  return commandLine !== undefined && /\belectron(?:\.exe)?\b/i.test(commandLine)
}

function readChromiumType(commandLine: string) {
  return commandLine.match(/--type=([^\s]+)/)?.[1]
}

function matchesSidecarCommand(commandLine: string, sidecarCommands: string[]) {
  const executable = commandLine.trim().split(/\s+/)[0]?.toLowerCase()
  if (!executable) return false
  return sidecarCommands.some((command) => executable === command.toLowerCase())
}
