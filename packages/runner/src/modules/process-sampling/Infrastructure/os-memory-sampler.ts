import { readFile } from "node:fs/promises"
import { type MemorySampler } from "../../../core/ports.ts"
import { type MemorySample, type MemoryTarget } from "../../../core/run.ts"

export function createOsMemorySampler(): MemorySampler {
  return {
    sample: async (target) => {
      const memory = target.pid === process.pid ? process.memoryUsage() : undefined
      const base = {
        time: new Date().toISOString(),
        pid: target.pid,
        label: target.label,
        heap_used_bytes: memory?.heapUsed,
        heap_total_bytes: memory?.heapTotal,
        external_bytes: memory?.external,
        array_buffers_bytes: memory?.arrayBuffers,
      }
      const os = await sampleOsRss(target).catch(() => ({ source: "unavailable" }))
      return { ...base, ...os }
    },
  }
}

async function sampleOsRss(target: MemoryTarget): Promise<Pick<MemorySample, "source" | "rss_bytes">> {
  if (process.platform === "linux") return sampleLinux(target.pid)
  if (process.platform === "win32") return sampleWindows(target.pid)
  return samplePs(target.pid)
}

async function sampleLinux(pid: number) {
  const parts = (await readFile(`/proc/${pid}/statm`, "utf8")).trim().split(" ")
  const rssPages = Number(parts[1] ?? 0)
  return { source: "/proc/statm", rss_bytes: rssPages * 4096 }
}

async function sampleWindows(pid: number) {
  const result = await runText("powershell", [
    "-NoProfile",
    "-Command",
    `Get-Process -Id ${pid} | Select-Object -ExpandProperty WorkingSet64`,
  ])
  const rss = Number(result.trim())
  return { source: "Get-Process.WorkingSet64", rss_bytes: Number.isFinite(rss) ? rss : undefined }
}

async function samplePs(pid: number) {
  const result = await runText("ps", ["-o", "rss=", "-p", String(pid)])
  const rssKb = Number(result.trim())
  return { source: "ps.rss", rss_bytes: Number.isFinite(rssKb) ? rssKb * 1024 : undefined }
}

async function runText(command: string, args: string[]) {
  const proc = Bun.spawn([command, ...args], { stdout: "pipe", stderr: "pipe" })
  const [stdout] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  return stdout
}
