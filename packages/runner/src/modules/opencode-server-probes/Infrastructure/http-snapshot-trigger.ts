import { type SnapshotTrigger } from "../../../core/ports.ts"

export function createHttpSnapshotTrigger(options?: { timeout_ms?: number }): SnapshotTrigger {
  return {
    request: async (input) => {
      if (!input.target.snapshot_url) return { files: [] }

      const timeoutMs = options?.timeout_ms ?? 30_000
      const signal = AbortSignal.timeout(timeoutMs)
      const response = await fetch(input.target.snapshot_url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({
          reason: input.reason,
          pid: input.target.pid,
          label: input.target.label,
          rss_bytes: input.sample.rss_bytes,
        }),
      }).catch((error) => {
        if (signal.aborted) throw new Error(`snapshot trigger timed out after ${timeoutMs}ms`)
        throw error
      })
      if (!response.ok) throw new Error(`snapshot trigger failed with ${response.status}`)
      return { files: readFiles(await response.json()) }
    },
  }
}

function readFiles(value: unknown) {
  if (!value || typeof value !== "object") return []
  const files = "files" in value ? value.files : "file" in value ? [value.file] : []
  if (!Array.isArray(files)) return []
  return files.filter((file): file is string => typeof file === "string")
}
