import { type MemorySampler, type ProcessRunner } from "../../../core/ports.ts"
import {
  aggregateProcessTree,
  collectProcessTree,
  type ProcessTreeProcess,
  type ProcessTreeRssUnit,
} from "../Domain/process-tree.ts"
import {
  attributeElectronProcessRoles,
  summarizeElectronProcessRoles,
} from "../../electron-pressure/PublicAPI/index.ts"

export function createProcessTreeSampler(
  processRunner: ProcessRunner,
  options?: { platform?: typeof process.platform; electron_sidecar_commands?: string[] },
): MemorySampler {
  return {
    sample: async (target) => {
      const command = getProcessTreeCommand(options?.platform ?? process.platform)
      const result = await processRunner.run(command.command, command.args)
      const processes = parseProcessTreeOutput(result.stdout, command.rss_unit)
      const aggregate = aggregateProcessTree(processes, target.pid)
      const processTree = collectProcessTree(processes, target.pid)
      const electronProcesses = attributeElectronProcessRoles({
        target_pid: target.pid,
        processes: processTree,
        sidecar_commands: options?.electron_sidecar_commands,
      })
      const electronProcessRoles = summarizeElectronProcessRoles(electronProcesses)
      const hasElectronRoles = electronProcesses.some((process) => process.role !== "unknown")
      const memory = target.pid === process.pid ? process.memoryUsage() : undefined
      return {
        time: new Date().toISOString(),
        pid: target.pid,
        label: target.label,
        source: result.exit_code === 0 ? command.source : `${command.source}.failed`,
        rss_bytes: aggregate.rss_bytes,
        root_rss_bytes: aggregate.root_rss_bytes,
        child_rss_bytes: aggregate.child_rss_bytes,
        process_count: aggregate.process_count,
        child_process_count: aggregate.child_process_count,
        heap_used_bytes: memory?.heapUsed,
        heap_total_bytes: memory?.heapTotal,
        external_bytes: memory?.external,
        array_buffers_bytes: memory?.arrayBuffers,
        ...(hasElectronRoles ? { electron_process_roles: electronProcessRoles, electron_processes: electronProcesses } : {}),
      }
    },
  }
}

export function parseProcessTreeOutput(output: string, rssUnit: ProcessTreeRssUnit): ProcessTreeProcess[] {
  return output
    .split(/\r?\n/)
    .map((line) => parseProcessTreeLine(line, rssUnit))
    .filter((process): process is ProcessTreeProcess => process !== undefined)
}

function parseProcessTreeLine(line: string, rssUnit: ProcessTreeRssUnit): ProcessTreeProcess | undefined {
  const match = line.trim().match(/^(\d+)\s+(\d+)(?:\s+(\d+))?(?:\s+(.*))?$/)
  if (!match) return undefined

  const pid = Number(match[1])
  const ppid = Number(match[2])
  const rss = Number(match[3])
  const commandLine = match[4]
  if (!Number.isInteger(pid) || !Number.isInteger(ppid)) return undefined
  if (!Number.isFinite(rss)) return { pid, ppid, ...(commandLine ? { command_line: commandLine } : {}) }
  return { pid, ppid, rss_bytes: rssUnit === "kb" ? rss * 1024 : rss, ...(commandLine ? { command_line: commandLine } : {}) }
}

function getProcessTreeCommand(platform: typeof process.platform) {
  if (platform === "win32") {
    return {
      command: "powershell",
      args: [
        "-NoProfile",
        "-Command",
        'Get-CimInstance Win32_Process | ForEach-Object { $rss = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).WorkingSet64; "$($_.ProcessId) $($_.ParentProcessId) $rss $($_.CommandLine)" }',
      ],
      rss_unit: "bytes" as const,
      source: "powershell.process-tree",
    }
  }

  return {
    command: "ps",
    args: platform === "linux" ? ["-eo", "pid=,ppid=,rss=,args="] : ["-axo", "pid=,ppid=,rss=,command="],
    rss_unit: "kb" as const,
    source: "ps.process-tree",
  }
}
