import { readdir, readFile, readlink } from "node:fs/promises"
import { join } from "node:path"
import { type ResourceCollector } from "../../../core/ports.ts"
import { type MemoryTarget, type ResourceSample } from "../../../core/run.ts"
import { collectProcessTree, type ProcessTreeProcess } from "../Domain/process-tree.ts"

type TcpCounts = { socket_count: number; tcp_established: number; tcp_close_wait: number }
type ResourceMetricKey =
  | "fd_count"
  | "socket_count"
  | "tcp_established"
  | "tcp_close_wait"
  | "thread_count"
  | "vm_size_bytes"
  | "vm_rss_bytes"
  | "smaps_rss_bytes"
  | "smaps_pss_bytes"
  | "smaps_private_dirty_bytes"
  | "smaps_anonymous_bytes"
type ProcResource = ProcessTreeProcess & Partial<Pick<ResourceSample, ResourceMetricKey>>

const metricKeys = [
  "fd_count",
  "socket_count",
  "tcp_established",
  "tcp_close_wait",
  "thread_count",
  "vm_size_bytes",
  "vm_rss_bytes",
  "smaps_rss_bytes",
  "smaps_pss_bytes",
  "smaps_private_dirty_bytes",
  "smaps_anonymous_bytes",
] as const

export function createLinuxProcResourceCollector(options?: { platform?: typeof process.platform }): ResourceCollector {
  return {
    sample: async (target) => {
      if ((options?.platform ?? process.platform) !== "linux") {
        return base(target, "linux-proc.unavailable")
      }

      return readLinuxProc(target).catch((error) => ({
        ...base(target, "linux-proc.failed"),
        error: String(error),
      }))
    },
  }
}

async function readLinuxProc(target: MemoryTarget): Promise<ResourceSample> {
  const netTcp = await Promise.all([
    readFile("/proc/net/tcp", "utf8").catch(() => ""),
    readFile("/proc/net/tcp6", "utf8").catch(() => ""),
  ]).then((values) => values.join("\n"))
  const tree = collectProcessTree(await readProcParents(), target.pid)
  const resources = (
    await Promise.all(tree.map((process) => readPidResource(process, netTcp).catch(() => undefined)))
  ).filter((resource): resource is ProcResource => resource !== undefined)

  return {
    ...base(target, "linux-proc"),
    ...aggregateProcResources(target.pid, resources),
  }
}

function base(target: MemoryTarget, source: string): ResourceSample {
  return {
    time: new Date().toISOString(),
    pid: target.pid,
    label: target.label,
    source,
  }
}

async function readProcParents() {
  return (
    await Promise.all(
      (await readdir("/proc"))
        .filter((entry) => /^\d+$/.test(entry))
        .map(async (entry) => {
          const ppid = parseProcStatParentPid(await readFile(join("/proc", entry, "stat"), "utf8").catch(() => ""))
          if (ppid === undefined) return undefined
          return { pid: Number(entry), ppid }
        }),
    )
  ).filter((process): process is ProcessTreeProcess => process !== undefined)
}

async function readPidResource(process: ProcessTreeProcess, netTcp: string): Promise<ProcResource> {
  const procDir = join("/proc", String(process.pid))
  const fd = await readSocketInodes(join(procDir, "fd"))
  return {
    pid: process.pid,
    ppid: process.ppid,
    fd_count: fd.fd_count,
    ...parseProcNetTcp(netTcp, fd.socket_inodes),
    ...parseProcStatus(await readFile(join(procDir, "status"), "utf8")),
    ...parseSmapsRollup(await readFile(join(procDir, "smaps_rollup"), "utf8").catch(() => "")),
  }
}

async function readSocketInodes(fdDir: string) {
  const links = await Promise.all((await readdir(fdDir)).map((entry) => readlink(join(fdDir, entry)).catch(() => "")))
  return {
    fd_count: links.length,
    socket_inodes: new Set(
      links
        .map((link) => /^socket:\[(\d+)\]$/.exec(link)?.[1])
        .filter((inode): inode is string => inode !== undefined),
    ),
  }
}

export function parseProcStatParentPid(input: string) {
  const match = /\)\s+\S+\s+(\d+)/.exec(input)
  if (!match) return undefined
  const ppid = Number(match[1])
  if (!Number.isInteger(ppid)) return undefined
  return ppid
}

export function parseProcStatus(input: string): Partial<Pick<ResourceSample, ResourceMetricKey>> {
  return Object.fromEntries(
    input
      .split(/\r?\n/)
      .map((line) => parseStatusLine(line))
      .filter((entry): entry is [string, number] => entry !== undefined),
  )
}

function parseStatusLine(line: string): [string, number] | undefined {
  const match = /^([^:]+):\s+(\d+)/.exec(line)
  if (!match) return undefined
  const value = Number(match[2])
  if (!Number.isFinite(value)) return undefined
  if (match[1] === "VmSize") return ["vm_size_bytes", value * 1024]
  if (match[1] === "VmRSS") return ["vm_rss_bytes", value * 1024]
  if (match[1] === "Threads") return ["thread_count", value]
  return undefined
}

export function parseSmapsRollup(input: string): Partial<Pick<ResourceSample, ResourceMetricKey>> {
  return Object.fromEntries(
    input
      .split(/\r?\n/)
      .map((line) => parseSmapsLine(line))
      .filter((entry): entry is [string, number] => entry !== undefined),
  )
}

function parseSmapsLine(line: string): [string, number] | undefined {
  const match = /^([^:]+):\s+(\d+)\s+kB/.exec(line)
  if (!match) return undefined
  const value = Number(match[2]) * 1024
  if (match[1] === "Rss") return ["smaps_rss_bytes", value]
  if (match[1] === "Pss") return ["smaps_pss_bytes", value]
  if (match[1] === "Private_Dirty") return ["smaps_private_dirty_bytes", value]
  if (match[1] === "Anonymous") return ["smaps_anonymous_bytes", value]
  return undefined
}

export function parseProcNetTcp(input: string, socketInodes: Set<string>) {
  return socketCounts(
    input
      .split(/\r?\n/)
      .map((line) => parseTcpLine(line, socketInodes))
      .filter((entry): entry is TcpCounts => entry !== undefined),
  )
}

function parseTcpLine(line: string, socketInodes: Set<string>): TcpCounts | undefined {
  const columns = line.trim().split(/\s+/)
  if (columns.length < 10) return undefined
  if (!socketInodes.has(columns[9])) return undefined
  return {
    socket_count: 1,
    tcp_established: columns[3] === "01" ? 1 : 0,
    tcp_close_wait: columns[3] === "08" ? 1 : 0,
  }
}

function socketCounts(values: TcpCounts[]) {
  return {
    socket_count: values.reduce((sum, value) => sum + value.socket_count, 0),
    tcp_established: values.reduce((sum, value) => sum + value.tcp_established, 0),
    tcp_close_wait: values.reduce((sum, value) => sum + value.tcp_close_wait, 0),
  }
}

export function aggregateProcResources(pid: number, resources: ProcResource[]): Partial<ResourceSample> {
  const tree = collectProcessTree(resources, pid)
  const root = tree.find((process) => process.pid === pid)
  const children = tree.filter((process) => process.pid !== pid)
  return {
    process_count: tree.length,
    child_process_count: children.length,
    ...(Object.fromEntries(
      metricKeys.flatMap((key) => [
        ...entry(key, sumMetric(tree, key)),
        ...entry(`root_${key}`, root?.[key]),
        ...entry(`child_${key}`, sumMetric(children, key)),
      ]),
    ) as Partial<ResourceSample>),
  }
}

function entry(key: string, value: number | undefined): Array<[string, number]> {
  if (value === undefined) return []
  return [[key, value]]
}

function sumMetric(resources: ProcResource[], key: ResourceMetricKey) {
  const values = resources
    .map((resource) => resource[key])
    .filter((value): value is number => value !== undefined)
  if (values.length === 0) return undefined
  return values.reduce((sum, value) => sum + value, 0)
}
