export type RuntimeTraceSurface =
  | "cli"
  | "startup"
  | "server"
  | "tui"
  | "ipc"
  | "io-artifact"
  | "agent-loop"

export type RuntimeTraceStatus = "completed" | "partial" | "skipped"

export type RuntimeTraceMethod = {
  id: string
  status: "active" | "available" | "planned" | "unavailable"
  source: "black-box" | "runtime-hook" | "platform-profiler" | "observability" | "agent"
  metrics: string[]
  notes?: string
}

export type RuntimeTraceDrilldownPackId =
  | "process-tree"
  | "session-growth"
  | "sse-event-backpressure"
  | "large-repo-io-snapshot"
  | "renderer-ui-streaming"
  | "tui-input-render"
  | "startup-import"
  | "sqlite-storage"
  | "ui-renderer-trace"
  | "memory-forensics"
  | "cpu-profile"
  | "server-cli-runtime"
  | "build-tooling-trace"
  | "platform-profiler"

export type RuntimeTraceDrilldownPack = {
  id: RuntimeTraceDrilldownPackId
  title: string
  surfaces: Array<RuntimeTraceSurface | "ui">
  symptoms: string[]
  primary_metrics: string[]
  neighboring_probes: string[]
  lower_level_probes: string[]
  research_refs: string[]
  known_issue_refs: string[]
}

export type RuntimeTraceSymptomExpansion = {
  symptom: string
  pack_ids: RuntimeTraceDrilldownPackId[]
  probe_layers: string[]
}

export type RuntimeTraceResearchRef = {
  id: string
  title: string
  url: string
}

export type RuntimeTraceDrilldownPlan = {
  schema_version: 1
  status: "planned" | "no-packs-selected"
  selected_packs: RuntimeTraceDrilldownPack[]
  symptom_expansion: RuntimeTraceSymptomExpansion[]
  unmatched_symptoms: string[]
  research_basis: RuntimeTraceResearchRef[]
}

export type RuntimeTracePlanArtifact = {
  schema_version: 1
  workload: string
  surface: RuntimeTraceSurface
  status: RuntimeTraceStatus
  started_at: string
  finished_at: string
  target?: {
    command: string
    args: string[]
    cwd: string
  }
  methods: RuntimeTraceMethod[]
  drilldown?: RuntimeTraceDrilldownPlan
  skipped_reason?: string
}

export type RuntimeTraceSpanArtifact = {
  time: string
  span_id: string
  surface: RuntimeTraceSurface
  name: string
  status: "passed" | "failed" | "skipped"
  duration_ms: number
  parent_span_id?: string
  error?: string
}

export type RuntimeTraceEventArtifact = {
  time: string
  surface: RuntimeTraceSurface
  name: string
  span_id?: string
  data?: Record<string, unknown>
}

export type RuntimeTraceMetricArtifact = {
  time: string
  surface: RuntimeTraceSurface
  span_id?: string
  name: string
  value: number
  unit?: string
}

export type RuntimeTraceArtifacts = {
  plan: RuntimeTracePlanArtifact
  spans: RuntimeTraceSpanArtifact[]
  events: RuntimeTraceEventArtifact[]
  metrics: RuntimeTraceMetricArtifact[]
}

export const runtimeTraceArtifactNames = [
  "runtime-trace-plan.json",
  "runtime-trace-spans.jsonl",
  "runtime-trace-events.jsonl",
  "runtime-trace-metrics.jsonl",
] as const

export const runtimeTraceDrilldownPackIds = [
  "process-tree",
  "session-growth",
  "sse-event-backpressure",
  "large-repo-io-snapshot",
  "renderer-ui-streaming",
  "tui-input-render",
  "startup-import",
  "sqlite-storage",
  "ui-renderer-trace",
  "memory-forensics",
  "cpu-profile",
  "server-cli-runtime",
  "build-tooling-trace",
  "platform-profiler",
] as const

export function runtimeTraceMethods(surface: RuntimeTraceSurface): RuntimeTraceMethod[] {
  return methodCatalog[surface]
}

export function runtimeTraceDrilldownPacks(): RuntimeTraceDrilldownPack[] {
  return drilldownPacks
}

export function runtimeTraceDrilldownPacksForSurface(surface: RuntimeTraceSurface): RuntimeTraceDrilldownPack[] {
  return drilldownPacks.filter((pack) => pack.surfaces.includes(surface))
}

export function runtimeTraceDrilldownPlan(input: {
  surface: RuntimeTraceSurface
  requested_pack_ids?: string[]
  symptoms?: string[]
}): RuntimeTraceDrilldownPlan {
  const symptomExpansion = expandRuntimeTraceSymptoms(input.symptoms ?? [])
  const requested = new Set(
    (input.requested_pack_ids ?? []).filter((id): id is RuntimeTraceDrilldownPackId =>
      runtimeTraceDrilldownPackIds.includes(id as RuntimeTraceDrilldownPackId),
    ),
  )
  for (const expansion of symptomExpansion) {
    for (const packId of expansion.pack_ids) requested.add(packId)
  }
  if (requested.size === 0) {
    for (const pack of runtimeTraceDrilldownPacksForSurface(input.surface)) requested.add(pack.id)
  }
  const selectedPacks = drilldownPacks.filter((pack) => requested.has(pack.id))
  const researchIds = uniqueStrings(selectedPacks.flatMap((pack) => pack.research_refs))
  return {
    schema_version: 1,
    status: selectedPacks.length > 0 ? "planned" : "no-packs-selected",
    selected_packs: selectedPacks,
    symptom_expansion: symptomExpansion,
    unmatched_symptoms: (input.symptoms ?? []).filter((symptom) => !symptomRouter[symptom]),
    research_basis: researchRefs.filter((ref) => researchIds.includes(ref.id)),
  }
}

export function expandRuntimeTraceSymptoms(symptoms: string[]): RuntimeTraceSymptomExpansion[] {
  return uniqueStrings(symptoms).flatMap((symptom) => {
    const packIds = symptomRouter[symptom]
    if (!packIds) return []
    const packs = drilldownPacks.filter((pack) => packIds.includes(pack.id))
    return [
      {
        symptom,
        pack_ids: packIds,
        probe_layers: uniqueStrings([
          ...packs.flatMap((pack) => pack.neighboring_probes),
          ...packs.flatMap((pack) => pack.lower_level_probes),
        ]),
      },
    ]
  })
}

const methodCatalog: Record<RuntimeTraceSurface, RuntimeTraceMethod[]> = {
  cli: [
    active("command-repeat", "black-box", ["duration_ms", "exit_code", "stdout_bytes", "stderr_bytes"]),
    available("process-resource-sampling", "black-box", ["rss_bytes", "fd_count", "socket_count"]),
    planned("node-perf-hooks", "runtime-hook", ["node_timing_ms", "event_loop_utilization"]),
    planned("node-trace-events", "runtime-hook", ["v8_cpu_time", "async_hook_events"]),
    planned("v8-cpu-profile", "runtime-hook", ["self_time_ms", "total_time_ms", "sample_count"]),
    planned("heap-allocation-sampling", "runtime-hook", ["allocated_bytes", "retained_bytes"]),
    planned("platform-profiler", "platform-profiler", ["cpu_samples", "io_wait_ms", "native_memory_bytes"]),
  ],
  startup: [
    active("cold-start-boundary", "black-box", ["start_duration_ms", "rss_after_start_bytes"]),
    available("warm-start-repeat", "black-box", ["duration_ms", "rss_delta_bytes"]),
    planned("node-bootstrap-timing", "runtime-hook", ["v8_start_ms", "bootstrap_complete_ms"]),
    planned("platform-profiler-startup", "platform-profiler", ["cpu_samples", "allocation_samples"]),
    planned("module-load-profile", "runtime-hook", ["module_load_ms", "module_count"]),
  ],
  server: [
    active("process-start-and-soak", "black-box", ["start_duration_ms", "rss_bytes", "fd_count"]),
    available("local-http-probe", "black-box", ["http_probe_duration_ms", "status_code"]),
    planned("event-loop-delay", "runtime-hook", ["event_loop_delay_p95_ms", "event_loop_utilization"]),
    planned("otel-http-spans", "observability", ["request_duration_ms", "route", "status_code"]),
    planned("heap-snapshot-diff", "runtime-hook", ["retained_bytes", "object_count_delta"]),
    planned("cpu-profile", "runtime-hook", ["self_time_ms", "sample_count"]),
  ],
  tui: [
    active("terminal-process-soak", "black-box", ["start_duration_ms", "stdout_bytes", "stderr_bytes"]),
    planned("pty-frame-capture", "platform-profiler", ["frame_bytes", "input_to_frame_ms", "render_churn"]),
    planned("terminal-scroll-hot-path", "agent", ["scroll_latency_ms", "frame_drop_count"]),
    planned("cpu-profile", "runtime-hook", ["self_time_ms", "sample_count"]),
  ],
  ipc: [
    active("protocol-process-soak", "black-box", ["start_duration_ms", "rss_bytes"]),
    planned("message-roundtrip", "runtime-hook", ["roundtrip_ms", "payload_bytes", "queue_depth"]),
    planned("otel-messaging-spans", "observability", ["message_duration_ms", "message_type"]),
    planned("ipc-message-volume", "runtime-hook", ["message_count", "payload_bytes", "queue_depth"]),
  ],
  "io-artifact": [
    active("artifact-read-scan", "black-box", ["files_scanned", "bytes_read", "duration_ms"]),
    planned("cache-hit-probe", "black-box", ["cache_hit_ratio", "repeat_duration_ms"]),
    planned("filesystem-trace", "platform-profiler", ["read_syscalls", "bytes_read"]),
    planned("build-artifact-graph", "agent", ["module_count", "bundle_bytes", "generated_artifact_count"]),
  ],
  "agent-loop": [
    active("agent-command-timing", "black-box", ["duration_ms", "exit_code"]),
    planned("tool-call-loop", "agent", ["tool_call_count", "tool_latency_ms", "retry_count"]),
    planned("context-growth", "agent", ["prompt_tokens", "artifact_hydration_bytes"]),
    planned("artifact-hydration", "agent", ["artifact_read_count", "artifact_read_ms"]),
    planned("async-span-correlation", "agent", ["span_count", "blocked_duration_ms", "tool_wait_ms"]),
  ],
}

const drilldownPacks: RuntimeTraceDrilldownPack[] = [
  {
    id: "process-tree",
    title: "Process Tree And Child Lifecycle",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["memory-growth", "process-explosion", "mcp-process", "startup-latency"],
    primary_metrics: ["process.count", "process.rss_bytes", "process.cpu_time_ms", "process.exit_code"],
    neighboring_probes: ["child-process-count", "orphan-process-count", "duplicate-command-prefixes", "cleanup-success"],
    lower_level_probes: ["process-tree-sample", "job-or-process-group-kill-audit", "per-child-rss-cpu"],
    research_refs: ["opentelemetry-process-runtime-metrics"],
    known_issue_refs: ["opencode#29939", "opencode#31554", "opencode#30123", "opencode#32274"],
  },
  {
    id: "session-growth",
    title: "Session And Prompt History Growth",
    surfaces: ["server", "tui", "ipc", "agent-loop", "ui"],
    symptoms: ["memory-growth", "session-growth", "ui-freeze"],
    primary_metrics: ["session.message_count", "session.part_count", "heap.used_bytes", "prompt.bytes"],
    neighboring_probes: ["session-count", "message-part-count", "serialized-history-bytes", "prompt-history-file-bytes"],
    lower_level_probes: ["heap-snapshot-threshold", "prompt-conversion-span", "summary-generation-span"],
    research_refs: ["node-perf-hooks", "chrome-devtools-heap-snapshots"],
    known_issue_refs: ["opencode#18136", "opencode#21761", "opencode#29730", "opencode#32486"],
  },
  {
    id: "sse-event-backpressure",
    title: "SSE/Event Backpressure And Listener Cleanup",
    surfaces: ["server", "ipc", "agent-loop", "ui"],
    symptoms: ["memory-growth", "stream-backpressure", "ui-freeze"],
    primary_metrics: ["event.rate_per_second", "stream.bytes_per_second", "listener.count", "queue.depth"],
    neighboring_probes: ["active-stream-count", "disconnect-count", "slow-consumer-delay", "socket-state-counts"],
    lower_level_probes: ["queue-depth", "listener-count", "close-wait-sockets", "stream-cleanup-audit"],
    research_refs: ["html-eventsource-sse", "opentelemetry-events"],
    known_issue_refs: ["opencode#31087", "opencode#22198", "opencode#29204"],
  },
  {
    id: "large-repo-io-snapshot",
    title: "Large Repo IO, Snapshot, Watcher, And Diff Hot Paths",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["large-repo-lag", "diff-lag", "cpu-event-loop-blocking", "storage-scan"],
    primary_metrics: ["files.scanned", "bytes.read", "git.child_process_count", "diff.duration_ms"],
    neighboring_probes: ["filesystem-kind", "ignore-rule-coverage", "watcher-event-rate", "git-subprocess-count"],
    lower_level_probes: ["per-command-git-timing", "event-loop-delay", "ripgrep-scan-scope", "diff-size-bytes"],
    research_refs: ["node-perf-hooks", "opentelemetry-process-runtime-metrics"],
    known_issue_refs: ["opencode#32441", "opencode#32409", "opencode#23302", "opencode#23804", "opencode#29762"],
  },
  {
    id: "renderer-ui-streaming",
    title: "Renderer Streaming, Layout, Syntax Highlighting, And DOM Growth",
    surfaces: ["ui"],
    symptoms: ["ui-freeze", "large-repo-lag", "memory-growth", "cpu-event-loop-blocking"],
    primary_metrics: ["frame_time_ms", "long_task_ms", "layout_duration_ms", "renderer_heap_used_bytes"],
    neighboring_probes: ["sse-delta-rate", "message-size-bytes", "diff-view-size", "dom-node-count"],
    lower_level_probes: ["cdp-tracing", "cdp-performance-metrics", "heap-snapshot", "source-map-function-attribution"],
    research_refs: ["chrome-devtools-protocol-tracing", "chrome-devtools-heap-snapshots"],
    known_issue_refs: ["opencode#31548", "opencode#28680", "opencode#30818", "opencode#32486"],
  },
  {
    id: "tui-input-render",
    title: "TUI Input To Render Latency",
    surfaces: ["tui"],
    symptoms: ["input-latency", "ui-freeze", "memory-growth"],
    primary_metrics: ["input_to_frame_ms", "terminal_frame_bytes", "render_count", "server_ack_ms"],
    neighboring_probes: ["keypress-to-visible-output", "enter-to-message-render", "server-ack-latency", "terminal-repaint-rate"],
    lower_level_probes: ["pty-frame-capture", "event-loop-delay", "render-tree-size", "session-switch-heap-delta"],
    research_refs: ["node-perf-hooks"],
    known_issue_refs: ["opencode#30994", "opencode#24445"],
  },
  {
    id: "startup-import",
    title: "Startup, Import Tree, Completion, And Bootstrap Latency",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "agent-loop", "ui"],
    symptoms: ["startup-latency", "input-latency", "cpu-event-loop-blocking"],
    primary_metrics: ["start_duration_ms", "module_load_ms", "completion_probe_ms", "event_loop_delay_ms"],
    neighboring_probes: ["cold-start-repeat", "warm-start-repeat", "no-mcp-mode", "no-skills-mode"],
    lower_level_probes: ["node-trace-events", "import-timing", "sync-child-process-detection", "skill-discovery-scan"],
    research_refs: ["node-perf-hooks", "node-trace-events"],
    known_issue_refs: ["opencode#24868", "opencode#25692", "opencode#27027", "opencode#31775"],
  },
  {
    id: "sqlite-storage",
    title: "SQLite, Query Plan, Store Size, And Write Pressure",
    surfaces: ["server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["memory-growth", "large-repo-lag", "storage-scan", "session-growth"],
    primary_metrics: ["db.file_bytes", "query.duration_ms", "query.full_scan_count", "write.bytes_per_second"],
    neighboring_probes: ["db-size-bytes", "global-store-size-bytes", "session-count", "write-burst-rate"],
    lower_level_probes: ["sqlite-explain-query-plan", "sqlite-mmap-size", "sqlite-cache-size", "per-query-timing"],
    research_refs: ["sqlite-explain-query-plan", "sqlite-pragma"],
    known_issue_refs: ["opencode#30609", "opencode#22429", "opencode#32486"],
  },
  {
    id: "ui-renderer-trace",
    title: "UI Renderer Timeline, Interaction, And Framework Render Attribution",
    surfaces: ["ui"],
    symptoms: ["renderer-jank", "ui-freeze", "input-latency", "scroll-lag", "cpu-event-loop-blocking"],
    primary_metrics: [
      "frame_time_ms",
      "interaction_latency_ms",
      "long_task_ms",
      "layout_paint_time_ms",
      "worker_time_ms",
    ],
    neighboring_probes: [
      "route-view-discovery",
      "interaction-script",
      "scroll-append-diff-scenarios",
      "worker-main-thread-split",
      "dom-node-count",
    ],
    lower_level_probes: [
      "cdp-performance-trace",
      "framework-render-marks",
      "long-task-attribution",
      "layout-paint-composite-breakdown",
      "worker-thread-timeline",
      "source-map-function-attribution",
    ],
    research_refs: [
      "chrome-devtools-protocol-tracing",
      "chrome-devtools-performance",
      "web-vitals-inp",
      "react-profiler",
    ],
    known_issue_refs: ["opencode#31548", "opencode#28680", "opencode#30818", "opencode#32486"],
  },
  {
    id: "memory-forensics",
    title: "Heap, Allocation, Retainer, GC, And Native Memory Forensics",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["memory-growth", "heap-retention", "native-memory-growth", "leak-suspect", "gc-pressure"],
    primary_metrics: [
      "heap.used_bytes",
      "rss_bytes",
      "retained_size_bytes",
      "allocation_rate_bytes_per_second",
      "gc_pause_ms",
    ],
    neighboring_probes: ["heap-vs-rss-split", "post-warmup-retention", "gc-before-after", "process-role-memory-split"],
    lower_level_probes: [
      "heap-snapshot-diff",
      "allocation-sampling-profile",
      "retainer-path-analysis",
      "gc-trace-correlation",
      "native-private-dirty-split",
    ],
    research_refs: ["chrome-devtools-heap-snapshots", "node-inspector-heap-profiler", "node-diagnostics-channel"],
    known_issue_refs: ["opencode#18136", "opencode#21761", "opencode#29730", "opencode#32486"],
  },
  {
    id: "cpu-profile",
    title: "CPU Profile, Flamegraph, Async Stack, And Hot Function Attribution",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["hot-cpu-path", "cpu-event-loop-blocking", "ui-freeze", "startup-latency", "build-tooling-latency"],
    primary_metrics: ["cpu.self_time_ms", "cpu.total_time_ms", "cpu.sample_count", "event_loop_delay_ms"],
    neighboring_probes: ["repeat-under-cpu-throttle", "phase-boundary-cpu-split", "gc-vs-js-cpu-split", "source-map-coverage"],
    lower_level_probes: [
      "v8-cpu-profile",
      "flamegraph-attribution",
      "async-stack-correlation",
      "source-map-function-attribution",
      "cpu-profile-diff",
    ],
    research_refs: ["node-cpu-profiler", "node-trace-events", "chrome-devtools-performance"],
    known_issue_refs: ["opencode#24868", "opencode#25692", "opencode#27027", "opencode#31775"],
  },
  {
    id: "server-cli-runtime",
    title: "Server, CLI, Event Loop, Subprocess, IPC, And IO Runtime Trace",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "agent-loop"],
    symptoms: ["server-cli-latency", "event-loop-delay", "stream-backpressure", "startup-latency", "hot-cpu-path"],
    primary_metrics: [
      "event_loop_delay_ms",
      "command.duration_ms",
      "request.duration_ms",
      "subprocess.duration_ms",
      "ipc.message_count",
    ],
    neighboring_probes: ["route-latency-split", "subprocess-count", "fs-cache-hit-ratio", "ipc-payload-size"],
    lower_level_probes: [
      "event-loop-delay-histogram",
      "async-span-correlation",
      "subprocess-timing",
      "filesystem-cache-timing",
      "ipc-message-volume",
    ],
    research_refs: ["node-perf-hooks", "node-diagnostics-channel", "opentelemetry-events"],
    known_issue_refs: ["opencode#31087", "opencode#22198", "opencode#29204"],
  },
  {
    id: "build-tooling-trace",
    title: "Build, Typecheck, Lint, Bundle Graph, And Generated Artifact Trace",
    surfaces: ["cli", "startup", "io-artifact", "agent-loop"],
    symptoms: ["build-tooling-latency", "typecheck-latency", "lint-latency", "bundle-bloat", "hot-cpu-path"],
    primary_metrics: [
      "checker.time_ms",
      "lint.rule_time_ms",
      "bundle.bytes",
      "module.count",
      "generated_artifact.count",
    ],
    neighboring_probes: ["package-slice-repeat", "workspace-slice-repeat", "clean-vs-warm-cache", "generated-artifact-diff"],
    lower_level_probes: [
      "typescript-generate-trace",
      "typescript-extended-diagnostics",
      "lint-rule-timing",
      "bundler-metafile-analysis",
      "generated-artifact-inclusion-check",
    ],
    research_refs: ["typescript-generate-trace", "typescript-performance", "esbuild-metafile"],
    known_issue_refs: ["opencode#32441", "opencode#32409", "opencode#29762"],
  },
  {
    id: "platform-profiler",
    title: "Platform Profiler, Scheduler, Native Memory, And Host Environment Comparison",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["platform-regression", "native-memory-growth", "hot-cpu-path", "io-wait", "scheduler-contention"],
    primary_metrics: ["cpu.samples", "io_wait_ms", "working_set_bytes", "smaps_private_dirty_bytes", "context_switch_count"],
    neighboring_probes: ["host-vs-container-repeat", "wsl2-vs-windows-repeat", "cpu-core-profile-repeat", "memory-limit-repeat"],
    lower_level_probes: [
      "windows-etw-trace",
      "linux-perf-record",
      "linux-proc-smaps-rollup",
      "container-cgroup-metrics",
      "wsl2-vs-host-comparison",
    ],
    research_refs: ["windows-etw", "linux-perf", "linux-proc-smaps", "opentelemetry-process-runtime-metrics"],
    known_issue_refs: ["opencode#29939", "opencode#31554", "opencode#30123", "opencode#32274"],
  },
]

const symptomRouter: Record<string, RuntimeTraceDrilldownPackId[]> = {
  "memory-growth": [
    "process-tree",
    "session-growth",
    "sse-event-backpressure",
    "sqlite-storage",
    "renderer-ui-streaming",
    "memory-forensics",
    "platform-profiler",
  ],
  "heap-retention": ["memory-forensics", "process-tree", "session-growth", "sqlite-storage"],
  "native-memory-growth": ["memory-forensics", "platform-profiler", "process-tree"],
  "leak-suspect": ["memory-forensics", "process-tree", "session-growth", "sse-event-backpressure"],
  "gc-pressure": ["memory-forensics", "cpu-profile"],
  "process-explosion": ["process-tree"],
  "mcp-process": ["process-tree", "sse-event-backpressure"],
  "stream-backpressure": ["sse-event-backpressure", "process-tree", "server-cli-runtime"],
  "large-repo-lag": [
    "large-repo-io-snapshot",
    "sqlite-storage",
    "renderer-ui-streaming",
    "ui-renderer-trace",
    "process-tree",
    "cpu-profile",
  ],
  "diff-lag": ["large-repo-io-snapshot", "renderer-ui-streaming", "ui-renderer-trace", "cpu-profile"],
  "ui-freeze": [
    "renderer-ui-streaming",
    "ui-renderer-trace",
    "large-repo-io-snapshot",
    "sse-event-backpressure",
    "process-tree",
    "cpu-profile",
    "memory-forensics",
  ],
  "renderer-jank": ["ui-renderer-trace", "renderer-ui-streaming", "cpu-profile", "memory-forensics"],
  "scroll-lag": ["ui-renderer-trace", "renderer-ui-streaming", "large-repo-io-snapshot", "cpu-profile"],
  "input-latency": ["tui-input-render", "ui-renderer-trace", "startup-import", "session-growth", "server-cli-runtime"],
  "startup-latency": ["startup-import", "process-tree", "server-cli-runtime", "cpu-profile"],
  "storage-scan": ["sqlite-storage", "large-repo-io-snapshot"],
  "session-growth": ["session-growth", "sqlite-storage", "renderer-ui-streaming", "memory-forensics"],
  "cpu-event-loop-blocking": [
    "startup-import",
    "large-repo-io-snapshot",
    "renderer-ui-streaming",
    "ui-renderer-trace",
    "tui-input-render",
    "cpu-profile",
    "server-cli-runtime",
  ],
  "hot-cpu-path": ["cpu-profile", "server-cli-runtime", "ui-renderer-trace", "build-tooling-trace", "platform-profiler"],
  "server-cli-latency": ["server-cli-runtime", "process-tree", "cpu-profile", "memory-forensics"],
  "event-loop-delay": ["server-cli-runtime", "cpu-profile", "startup-import"],
  "build-tooling-latency": ["build-tooling-trace", "cpu-profile", "platform-profiler", "large-repo-io-snapshot"],
  "typecheck-latency": ["build-tooling-trace", "cpu-profile", "memory-forensics"],
  "lint-latency": ["build-tooling-trace", "cpu-profile"],
  "bundle-bloat": ["build-tooling-trace", "large-repo-io-snapshot", "memory-forensics"],
  "platform-regression": ["platform-profiler", "process-tree", "cpu-profile", "memory-forensics"],
  "io-wait": ["platform-profiler", "large-repo-io-snapshot", "server-cli-runtime"],
  "scheduler-contention": ["platform-profiler", "cpu-profile", "process-tree"],
}

const researchRefs: RuntimeTraceResearchRef[] = [
  {
    id: "opentelemetry-process-runtime-metrics",
    title: "OpenTelemetry process and runtime metric conventions",
    url: "https://opentelemetry.io/docs/specs/semconv/system/process-metrics/",
  },
  {
    id: "node-perf-hooks",
    title: "Node.js perf_hooks performance measurement APIs",
    url: "https://nodejs.org/api/perf_hooks.html",
  },
  {
    id: "node-trace-events",
    title: "Node.js trace_events APIs",
    url: "https://nodejs.org/api/tracing.html",
  },
  {
    id: "chrome-devtools-protocol-tracing",
    title: "Chrome DevTools Protocol tracing and performance instrumentation",
    url: "https://chromedevtools.github.io/devtools-protocol/tot/Tracing/",
  },
  {
    id: "chrome-devtools-heap-snapshots",
    title: "Chrome DevTools heap snapshots for memory leak analysis",
    url: "https://developer.chrome.com/docs/devtools/memory-problems/heap-snapshots",
  },
  {
    id: "sqlite-explain-query-plan",
    title: "SQLite EXPLAIN QUERY PLAN",
    url: "https://sqlite.org/eqp.html",
  },
  {
    id: "sqlite-pragma",
    title: "SQLite PRAGMA statements",
    url: "https://sqlite.org/pragma.html",
  },
  {
    id: "html-eventsource-sse",
    title: "WHATWG HTML EventSource server-sent events",
    url: "https://html.spec.whatwg.org/multipage/server-sent-events.html",
  },
  {
    id: "opentelemetry-events",
    title: "OpenTelemetry event semantic conventions",
    url: "https://opentelemetry.io/docs/specs/semconv/general/events/",
  },
  {
    id: "chrome-devtools-performance",
    title: "Chrome DevTools performance analysis",
    url: "https://developer.chrome.com/docs/devtools/performance",
  },
  {
    id: "web-vitals-inp",
    title: "Interaction to Next Paint responsiveness metric",
    url: "https://web.dev/articles/inp",
  },
  {
    id: "react-profiler",
    title: "React Profiler API and DevTools profiling",
    url: "https://react.dev/reference/react/Profiler",
  },
  {
    id: "node-inspector-heap-profiler",
    title: "Node.js inspector HeapProfiler domain",
    url: "https://nodejs.org/api/inspector.html",
  },
  {
    id: "node-cpu-profiler",
    title: "Node.js inspector CPU profiler",
    url: "https://nodejs.org/api/inspector.html",
  },
  {
    id: "node-diagnostics-channel",
    title: "Node.js diagnostics_channel APIs",
    url: "https://nodejs.org/api/diagnostics_channel.html",
  },
  {
    id: "typescript-generate-trace",
    title: "TypeScript compiler performance tracing",
    url: "https://github.com/microsoft/TypeScript/wiki/Performance-Tracing",
  },
  {
    id: "typescript-performance",
    title: "TypeScript performance guidance",
    url: "https://github.com/microsoft/TypeScript/wiki/Performance",
  },
  {
    id: "esbuild-metafile",
    title: "esbuild metafile analysis",
    url: "https://esbuild.github.io/api/#metafile",
  },
  {
    id: "windows-etw",
    title: "Windows Event Tracing",
    url: "https://learn.microsoft.com/windows/win32/etw/event-tracing-portal",
  },
  {
    id: "linux-perf",
    title: "Linux perf events",
    url: "https://perf.wiki.kernel.org/index.php/Main_Page",
  },
  {
    id: "linux-proc-smaps",
    title: "Linux proc smaps memory accounting",
    url: "https://www.kernel.org/doc/Documentation/filesystems/proc.txt",
  },
]

function active(id: string, source: RuntimeTraceMethod["source"], metrics: string[]): RuntimeTraceMethod {
  return { id, status: "active", source, metrics }
}

function available(id: string, source: RuntimeTraceMethod["source"], metrics: string[]): RuntimeTraceMethod {
  return { id, status: "available", source, metrics }
}

function planned(id: string, source: RuntimeTraceMethod["source"], metrics: string[]): RuntimeTraceMethod {
  return { id, status: "planned", source, metrics }
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.filter(Boolean))]
}
