export type ProcessTreeRssUnit = "bytes" | "kb"

export type ProcessTreeProcess = {
  pid: number
  ppid: number
  rss_bytes?: number
  command_line?: string
}

export type ProcessTreeAggregate = {
  pid: number
  process_count: number
  child_process_count: number
  rss_bytes?: number
  root_rss_bytes?: number
  child_rss_bytes?: number
}

export function aggregateProcessTree(processes: ProcessTreeProcess[], pid: number): ProcessTreeAggregate {
  const tree = collectProcessTree(processes, pid)
  const root = tree.find((process) => process.pid === pid)
  const descendants = tree.filter((process) => process.pid !== pid)
  const rssBytes = sumRss(root ? [root, ...descendants] : descendants)
  const childRssBytes = sumRss(descendants)
  return {
    pid,
    process_count: root ? descendants.length + 1 : descendants.length,
    child_process_count: descendants.length,
    ...(rssBytes === undefined ? {} : { rss_bytes: rssBytes }),
    ...(root?.rss_bytes === undefined ? {} : { root_rss_bytes: root.rss_bytes }),
    ...(childRssBytes === undefined ? {} : { child_rss_bytes: childRssBytes }),
  }
}

export function collectProcessTree<Process extends ProcessTreeProcess>(processes: Process[], pid: number) {
  const root = processes.find((process) => process.pid === pid)
  const descendants = collectDescendants(processes, pid, new Set([pid]))
  return root ? [root, ...descendants] : descendants
}

function collectDescendants<Process extends ProcessTreeProcess>(processes: Process[], pid: number, visited: Set<number>): Process[] {
  return processes
    .filter((process) => process.ppid === pid)
    .flatMap((process) => {
      if (visited.has(process.pid)) return []
      visited.add(process.pid)
      return [process, ...collectDescendants(processes, process.pid, visited)]
    })
}

function sumRss(processes: ProcessTreeProcess[]) {
  const values = processes
    .map((process) => process.rss_bytes)
    .filter((value): value is number => value !== undefined)
  if (values.length === 0) return undefined
  return values.reduce((sum, value) => sum + value, 0)
}
