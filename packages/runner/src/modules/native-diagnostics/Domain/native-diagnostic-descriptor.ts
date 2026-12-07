import { type NativeToolStatus } from "./native-tool.ts"

export const nativeDiagnosticStatuses = ["available", "partial", "unavailable"] as const
export type NativeDiagnosticStatus = (typeof nativeDiagnosticStatuses)[number]

export const nativeDiagnosticPlatforms = ["linux", "darwin", "win32", "unknown"] as const
export type NativeDiagnosticPlatform = (typeof nativeDiagnosticPlatforms)[number]

export type NativeDiagnosticCollectorDescriptor = {
  id: string
  status: NativeDiagnosticStatus
  built_in: boolean
  required_tools: string[]
  resource_counters: string[]
  artifacts: string[]
  reason?: string
}

export type NativeDiagnosticPlatformDescriptor = {
  platform: NativeDiagnosticPlatform
  status: NativeDiagnosticStatus
  reason: string
  collectors: NativeDiagnosticCollectorDescriptor[]
  resource_counters: string[]
  jsonl_share_policy: "review-before-sharing"
  file_share_policy: "do-not-share-by-default"
  cleanup_scope: "run-scoped"
}

export function describeNativeDiagnosticsPlatform(input: {
  platform: string
  tools: NativeToolStatus[]
  configured_tools: string[]
}): NativeDiagnosticPlatformDescriptor {
  const platform = normalizeNativeDiagnosticPlatform(input.platform)
  if (platform === "unknown") {
    return platformDescriptor({
      platform,
      collectors: [],
      reason: `Native diagnostics are unavailable for unsupported platform ${input.platform}.`,
    })
  }

  if (platform === "linux") {
    const collectors = [
      procfsDescriptor(),
      ...[...new Set(input.configured_tools)].map((tool) => externalToolDescriptor(tool, input.tools)),
    ]
    return platformDescriptor({
      platform,
      collectors,
      reason:
        summarizeCollectorStatus(collectors) === "available"
          ? "Linux native diagnostics can collect procfs resources and configured native tools."
          : "Linux native diagnostics are partial because one or more configured native tools are unavailable.",
    })
  }

  if (platform === "win32") {
    return platformDescriptor({
      platform,
      collectors: [
        {
          id: "windows-process-counters",
          status: "unavailable",
          built_in: true,
          required_tools: [],
          resource_counters: ["process_count", "thread_count", "handle_count", "cpu_time", "disk_io"],
          artifacts: ["native-diagnostics.jsonl"],
          reason: "Windows process counter collection is described but not implemented by this collector yet.",
        },
        {
          id: "windows-native-tools",
          status: "unavailable",
          built_in: false,
          required_tools: ["typeperf", "wpr", "xperf"],
          resource_counters: ["cpu_samples", "heap_or_commit", "disk_io"],
          artifacts: ["native-diagnostics"],
          reason: "Windows native tool capture requires a future explicit adapter and is not executed by this collector.",
        },
      ],
      reason: "Windows native diagnostics have descriptors, but active collection is not implemented yet.",
    })
  }

  return platformDescriptor({
    platform,
    collectors: [
      {
        id: "macos-process-counters",
        status: "unavailable",
        built_in: true,
        required_tools: [],
        resource_counters: ["process_count", "thread_count", "open_file_count", "cpu_time", "disk_io"],
        artifacts: ["native-diagnostics.jsonl"],
        reason: "macOS process counter collection is described but not implemented by this collector yet.",
      },
      {
        id: "macos-native-tools",
        status: "unavailable",
        built_in: false,
        required_tools: ["vmmap", "sample", "fs_usage"],
        resource_counters: ["memory_regions", "cpu_samples", "file_io"],
        artifacts: ["native-diagnostics"],
        reason: "macOS native tool capture requires a future explicit adapter and is not executed by this collector.",
      },
    ],
    reason: "macOS native diagnostics have descriptors, but active collection is not implemented yet.",
  })
}

function normalizeNativeDiagnosticPlatform(platform: string): NativeDiagnosticPlatform {
  if (platform === "linux" || platform === "darwin" || platform === "win32") return platform
  return "unknown"
}

function procfsDescriptor(): NativeDiagnosticCollectorDescriptor {
  return {
    id: "procfs",
    status: "available",
    built_in: true,
    required_tools: [],
    resource_counters: [
      "process_count",
      "fd_count",
      "socket_count",
      "thread_count",
      "vm_size_bytes",
      "vm_rss_bytes",
      "smaps_rss_bytes",
      "smaps_pss_bytes",
      "smaps_private_dirty_bytes",
      "smaps_anonymous_bytes",
    ],
    artifacts: ["native-diagnostics.jsonl", "native-diagnostics"],
  }
}

function externalToolDescriptor(tool: string, tools: NativeToolStatus[]): NativeDiagnosticCollectorDescriptor {
  const status = tools.find((entry) => entry.tool === tool)
  const available = status?.available === true
  return {
    id: tool,
    status: available ? "available" : "unavailable",
    built_in: false,
    required_tools: [tool],
    resource_counters: externalToolCounters(tool),
    artifacts: ["native-diagnostics.jsonl", "native-diagnostics"],
    reason: available ? undefined : (status?.error ?? "not found"),
  }
}

function externalToolCounters(tool: string): string[] {
  if (tool === "pmap") return ["native_memory_map"]
  if (tool === "heaptrack") return ["heap_allocations"]
  return ["native_tool_output"]
}

function platformDescriptor(input: {
  platform: NativeDiagnosticPlatform
  collectors: NativeDiagnosticCollectorDescriptor[]
  reason: string
}): NativeDiagnosticPlatformDescriptor {
  return {
    platform: input.platform,
    status: summarizeCollectorStatus(input.collectors),
    reason: input.reason,
    collectors: input.collectors,
    resource_counters: [...new Set(input.collectors.flatMap((collector) => collector.resource_counters))],
    jsonl_share_policy: "review-before-sharing",
    file_share_policy: "do-not-share-by-default",
    cleanup_scope: "run-scoped",
  }
}

function summarizeCollectorStatus(collectors: NativeDiagnosticCollectorDescriptor[]): NativeDiagnosticStatus {
  if (collectors.length === 0) return "unavailable"
  if (collectors.every((collector) => collector.status === "available")) return "available"
  return "partial"
}
