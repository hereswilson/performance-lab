import { basename, isAbsolute, join, resolve } from "node:path"
import {
  isRunnerResourceProfileId,
  normalizeRunnerResourceProfile,
  runnerResourceProfileExecutionSummary,
  runnerResourceProfileIds,
  type RunnerResourceProfile,
  type RunnerResourceProfileId,
} from "../../../contracts/resource-profile.ts"
import { pathContains } from "./path-policy.ts"
import {
  agentExecutionEnvironmentRef,
  executionEnvironmentUnavailableReason,
  parseAgentEnvironmentInventory,
  parseAgentEnvironmentPolicy,
  selectAgentExecutionEnvironment,
  type AgentEnvironmentInventory,
  type AgentEnvironmentPolicy,
  type AgentExecutionEnvironmentRef,
} from "./environment-inventory.ts"

type AgentCommandSummary = {
  name: string
  argv: string[]
}

type WholeAppProfileCampaignRequest = {
  schema_version: 1
  application?: {
    id?: string
    kind?: string
    entrypoints?: string[]
  }
  repo: {
    root: string
    allowed_paths: string[]
  }
  output_root?: string
  duration_ms?: number
  sample_ms?: number
  performance_focus?: "whole-workflow" | "runtime-app"
  package_manager?: string
  runner?: {
    command: string
    args_prefix: string[]
  }
  package_json?: {
    name?: string
    scripts?: Record<string, string>
    bin?: PackageBinSummary
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    optionalDependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
  }
  workspace_packages?: WorkspacePackageSummary[]
  agent_commands?: AgentCommandSummary[]
  environment_inventory?: AgentEnvironmentInventory
  environment_policy?: AgentEnvironmentPolicy
  resource_profiles?: RunnerResourceProfileId[]
}

type WholeAppWorkflow = {
  id: string
  kind: string
  source: "agent-command" | "package-script" | "workspace-package-script"
  surface_id?: string
  surface_family?: string
  capability_signals?: string[]
  cwd?: string
  package_path?: string
  platform?: string
  execution_environment?: AgentExecutionEnvironmentRef
  measurement_policy?: "primary" | "guard-only" | "deferred"
  command: string
  argv: string[]
  description: string
  included_by_default: true
  runnable_without_prior_artifacts: boolean
  required_context: string[]
}

type WholeAppApplication = {
  id: string
  kind: string
  entrypoints: string[]
}

type WorkspacePackageSummary = {
  path: string
  name?: string
  scripts?: Record<string, string>
  bin?: PackageBinSummary
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

type PackageBinSummary = string | Record<string, string>

type PackageScriptClassification = {
  kind: "runtime" | "validation" | "test" | "verify" | "build" | "package"
  surface_category: string
  surface_family?: string
  runnable_without_prior_artifacts: boolean
  platform?: string
  required_context?: string[]
  measurement_policy?: "primary" | "guard-only" | "deferred"
  skip_reason?: string
  skip_follow_up?: string
}

type SourcePackageContext = {
  path: string
  kind: "root-package" | "workspace-package"
  name?: string
  scripts?: Record<string, string>
  bin?: PackageBinSummary
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

type SourceSurface = {
  id: string
  kind: "root-package" | "workspace-package"
  source: string
  name?: string
  package_path?: string
  surface_families: string[]
  signals: string[]
  capability_signals: string[]
}

type SourceSurfaceFamily = {
  id: string
  source_surface_ids: string[]
  workflow_ids: string[]
  status: "planned-measurement" | "discovered-no-workflow"
}

type UiTraceCandidate = {
  surface_id: string
  source: string
  surface_families: string[]
  control_surfaces: string[]
  exploration_hints: string[]
  constraints: string[]
  workflow_ids: string[]
  capability_signals: string[]
}

type UiTraceMeasurement = {
  control: "browser-cdp" | "electron-cdp"
  trace_levels: string[]
  scenarios: string[]
  scenario_budget_ms: number
}

type GeneratedOptimizationCampaignRequest = Record<string, unknown>
type GeneratedTargetAppConfig = Record<string, unknown>

type ParsedWholeAppProfileCampaignRequest = WholeAppProfileCampaignRequest & {
  repo: {
    root: string
    allowed_paths: string[]
  }
}

const DEFAULT_DURATION_MS = 60_000
const DEFAULT_SAMPLE_MS = 1_000
const DEFAULT_UI_TRACE_START_TIMEOUT_MS = 120_000
const DEFAULT_ELECTRON_CDP_ENDPOINT = "http://127.0.0.1:9222"
const DEFAULT_PEAK_RSS_BYTES = 512 * 1024 * 1024
const TRACE_LANE_DEFINITIONS = [
  {
    lane: "ui",
    workload: "ui-trace",
    methods: ["browser-cdp", "electron-cdp", "desktop-automation-harness", "device-or-emulator-harness"],
  },
  {
    lane: "startup",
    workload: "startup-trace",
    methods: ["cold-start-boundary", "warm-start-repeat", "node-bootstrap-timing", "platform-profiler-startup"],
  },
  {
    lane: "cli",
    workload: "cli-trace",
    methods: ["command-repeat", "stdout-stderr-volume", "process-resource-sampling", "node-trace-events"],
  },
  {
    lane: "server",
    workload: "server-trace",
    methods: ["process-start-and-soak", "local-http-probe", "event-loop-delay", "otel-http-spans"],
  },
  {
    lane: "tui",
    workload: "tui-trace",
    methods: ["terminal-process-soak", "pty-frame-capture", "input-to-frame-latency"],
  },
  {
    lane: "ipc",
    workload: "ipc-trace",
    methods: ["protocol-process-soak", "message-roundtrip", "otel-messaging-spans"],
  },
  {
    lane: "io-artifact",
    workload: "io-artifact-trace",
    methods: ["artifact-read-scan", "cache-hit-probe", "filesystem-trace"],
  },
  {
    lane: "agent-loop",
    workload: "agent-loop-trace",
    methods: ["agent-command-timing", "tool-call-loop", "context-growth", "artifact-hydration"],
  },
] as const
const CAUSAL_DRILLDOWN_PACK_IDS = [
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
type CausalDrilldownPackId = (typeof CAUSAL_DRILLDOWN_PACK_IDS)[number]
const CAUSAL_DRILLDOWN_PACKS: Array<{
  id: CausalDrilldownPackId
  title: string
  surfaces: string[]
  symptoms: string[]
  primary_metrics: string[]
  neighboring_probes: string[]
  lower_level_probes: string[]
  research_refs: string[]
  known_issue_refs: string[]
}> = [
  {
    id: "process-tree",
    title: "Process tree and child lifecycle",
    surfaces: ["cli", "startup", "server", "tui", "ipc", "io-artifact", "agent-loop", "ui"],
    symptoms: ["memory-growth", "process-explosion", "mcp-process", "startup-latency"],
    primary_metrics: ["process.count", "process.rss_bytes", "process.cpu_time_ms"],
    neighboring_probes: ["child-process-count", "orphan-process-count", "duplicate-command-prefixes", "cleanup-success"],
    lower_level_probes: ["process-tree-sample", "job-or-process-group-kill-audit", "per-child-rss-cpu"],
    research_refs: ["opentelemetry-process-runtime-metrics"],
    known_issue_refs: ["opencode#29939", "opencode#31554", "opencode#30123", "opencode#32274"],
  },
  {
    id: "session-growth",
    title: "Session and prompt history growth",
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
    title: "SSE/event backpressure and listener cleanup",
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
    title: "Large repo IO, snapshot, watcher, and diff hot paths",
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
    title: "Renderer streaming, layout, syntax highlighting, and DOM growth",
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
    title: "TUI input to render latency",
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
    title: "Startup, import tree, completion, and bootstrap latency",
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
    title: "SQLite, query plan, store size, and write pressure",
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
    title: "UI renderer timeline, interaction, and framework render attribution",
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
    title: "Heap, allocation, retainer, GC, and native memory forensics",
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
    title: "CPU profile, flamegraph, async stack, and hot function attribution",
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
    title: "Server, CLI, event loop, subprocess, IPC, and IO runtime trace",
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
    title: "Build, typecheck, lint, bundle graph, and generated artifact trace",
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
    title: "Platform profiler, scheduler, native memory, and host environment comparison",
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
const CAUSAL_SYMPTOM_ROUTER: Record<string, CausalDrilldownPackId[]> = {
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
const CAUSAL_RESEARCH_BASIS = [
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
const UI_SURFACE_FAMILIES = new Set(["web", "desktop", "mobile", "tui", "plugin"])
const UI_CAPABILITY_SIGNAL_PATTERNS = [
  /(^|:)react($|[-:@])/,
  /(^|:)solid-js$/,
  /(^|:)vue($|[-:@])/,
  /(^|:)svelte($|[-:@])/,
  /(^|:)vite($|[-:@])/,
  /(^|:)next($|[-:@])/,
  /(^|:)astro($|[-:@])/,
  /(^|:)storybook($|[-:@])/,
  /(^|:)playwright($|[-:@])/,
  /(^|:)electron($|[-:@])/,
  /(^|:)electron-vite$/,
  /(^|:)tauri($|[-:@])/,
  /(^|:)react-native$/,
  /(^|:)expo($|[-:@])/,
  /(^|:)figma($|[-:@])/,
  /(^|:)ink($|[-:@])/,
  /(^|:)blessed($|[-:@])/,
]

const coldStartAgentCommands = new Set(["agent manifest", "agent readiness", "agent modes", "agent preflight", "agent tools"])
const protocolAgentCommands = new Set(["agent mcp-conformance", "agent protocol-conformance"])
const artifactReadAgentCommands = new Set([
  "agent orient",
  "agent plan-next",
  "agent summary",
  "agent tasks",
  "agent attempts",
  "agent call-tools",
  "agent adapter-scorecard",
])

export function planWholeAppProfileCampaign(value: unknown): unknown {
  const request = parseWholeAppProfileCampaignRequest(value)
  const application = applicationSummary(request)
  const workflows = routeWorkflowsToEnvironments(
    request,
    uniqueWorkflows([
      ...agentCommandWorkflows(request),
      ...packageScriptWorkflows(request, request.package_manager ?? "bun"),
      ...workspacePackageWorkflows(request),
    ]),
  )
  if (workflows.length === 0) throw new Error("whole-app profile campaign requires at least one discoverable workflow")

  const coverageLedger = coverageLedgerForWorkflows(request, workflows)
  const targetConfigs = request.output_root
    ? workflows
        .filter((workflow) => workflow.runnable_without_prior_artifacts)
        .flatMap((workflow) =>
          targetConfigProfiles(request).map((profile) => ({
            workflow_id: workflow.id,
            ...(profile ? { target_config_id: `${workflow.id}@${profile.id}`, resource_profile_id: profile.id } : {}),
            target_config: targetConfigForWorkflow(request, application.id, workflow, coverageLedger, profile),
          })),
        )
    : []
  const deferredWorkflows = workflows
    .filter((workflow) => !workflow.runnable_without_prior_artifacts)
    .map((workflow) => ({
      workflow_id: workflow.id,
      reason: workflow.required_context[0] ?? "requires additional workflow context",
    }))

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "whole-app-profile-campaign-plan",
    status: "ready",
    application,
    safety: {
      workflow_execution: false,
      provider_execution: false,
      repair_execution: false,
      autonomous_repair_enabled: false,
      telemetry_default: "off",
    },
    workflow_matrix: workflows,
    coverage_ledger: coverageLedger,
    campaign_request: campaignRequestForWorkflows(request, application, workflows),
    target_configs: targetConfigs,
    deferred_workflows: deferredWorkflows,
    execution_strategy: {
      explicit_execution_required: true,
      run_each_target_config_with: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      artifact_workflows_require_completed_runs: true,
      resource_profiles: resourceProfileExecutionSummaries(request),
      next_step: "execute target configs, then run optimize-campaign or prepare-campaign-repair from stable evidence",
    },
  }
}

function parseWholeAppProfileCampaignRequest(value: unknown): ParsedWholeAppProfileCampaignRequest {
  if (!isObject(value)) throw new Error("whole-app profile campaign request must be an object")
  if (value.schema_version !== 1) throw new Error("whole-app profile campaign schema_version must be 1")
  if (!isObject(value.repo)) throw new Error("whole-app profile campaign repo must be an object")
  if (!isNonEmptyString(value.repo.root)) throw new Error("whole-app profile campaign repo.root is required")
  if (!isAbsolute(value.repo.root)) throw new Error("whole-app profile campaign repo.root must be an absolute path")
  const allowedPaths = stringArray(value.repo.allowed_paths, "whole-app profile campaign repo.allowed_paths", {
    nonEmpty: true,
  })
  const repoRoot = resolve(value.repo.root)
  validateAllowedPaths(repoRoot, allowedPaths)

  if (value.output_root !== undefined) {
    if (!isNonEmptyString(value.output_root)) throw new Error("whole-app profile campaign output_root must be a string")
    if (!isAbsolute(value.output_root)) throw new Error("whole-app profile campaign output_root must be an absolute path")
    if (pathContains(repoRoot, resolve(value.output_root))) {
      throw new Error("whole-app profile campaign output_root must not overlap repo.root")
    }
  }
  if (value.duration_ms !== undefined && !isNonNegativeNumber(value.duration_ms))
    throw new Error("whole-app profile campaign duration_ms must be a non-negative number")
  if (value.sample_ms !== undefined && !isNonNegativeNumber(value.sample_ms))
    throw new Error("whole-app profile campaign sample_ms must be a non-negative number")
  if (
    value.performance_focus !== undefined &&
    value.performance_focus !== "whole-workflow" &&
    value.performance_focus !== "runtime-app"
  ) {
    throw new Error("whole-app profile campaign performance_focus must be one of whole-workflow, runtime-app")
  }
  if (value.package_manager !== undefined && !isNonEmptyString(value.package_manager))
    throw new Error("whole-app profile campaign package_manager must be a non-empty string")
  if (value.runner !== undefined) validateRunner(value.runner)
  if (value.application !== undefined) validateApplication(value.application)
  if (value.package_json !== undefined) validatePackageJson(value.package_json)
  if (value.workspace_packages !== undefined) validateWorkspacePackages(value.workspace_packages, repoRoot)
  if (value.agent_commands !== undefined) validateAgentCommands(value.agent_commands)
  const resourceProfiles =
    value.resource_profiles === undefined ? undefined : validateResourceProfiles(value.resource_profiles)
  const environmentInventory =
    value.environment_inventory === undefined ? undefined : parseAgentEnvironmentInventory(value.environment_inventory)
  const environmentPolicy =
    value.environment_policy === undefined ? undefined : parseAgentEnvironmentPolicy(value.environment_policy)

  return {
    ...value,
    ...(resourceProfiles ? { resource_profiles: resourceProfiles } : {}),
    ...(environmentInventory ? { environment_inventory: environmentInventory } : {}),
    ...(environmentPolicy ? { environment_policy: environmentPolicy } : {}),
  } as ParsedWholeAppProfileCampaignRequest
}

function applicationSummary(request: ParsedWholeAppProfileCampaignRequest) {
  const packageName = safePackageName(request.package_json?.name)
  const id = request.application?.id ?? packageName ?? slug(basename(request.repo.root)) ?? "target-app"
  return {
    id,
    kind: request.application?.kind ?? "custom",
    entrypoints:
      request.application?.entrypoints ??
      (request.runner ? [[request.runner.command, ...request.runner.args_prefix].join(" ")] : packageEntrypoints(request)),
  }
}

function packageEntrypoints(request: ParsedWholeAppProfileCampaignRequest) {
  const scripts = Object.keys(request.package_json?.scripts ?? {})
  return scripts.length > 0 ? scripts.map((script) => `${request.package_manager ?? "bun"} run ${script}`) : ["unknown"]
}

function agentCommandWorkflows(request: ParsedWholeAppProfileCampaignRequest): WholeAppWorkflow[] {
  return (request.agent_commands ?? []).flatMap((command) => {
    if (coldStartAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-cold-start`,
          kind: "cold-start",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} cold start`,
          runnable_without_prior_artifacts: true,
        }),
      ]
    }
    if (protocolAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-protocol`,
          kind: "protocol",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} protocol smoke`,
          runnable_without_prior_artifacts: true,
        }),
      ]
    }
    if (artifactReadAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-artifact-read`,
          kind: "artifact-read",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} over completed run artifacts`,
          runnable_without_prior_artifacts: false,
          required_context: [artifactReadReason(command.name)],
        }),
      ]
    }
    return []
  })
}

function packageScriptWorkflows(request: ParsedWholeAppProfileCampaignRequest, packageManager: string): WholeAppWorkflow[] {
  const scripts = request.package_json?.scripts ?? {}
  return Object.keys(scripts)
    .sort()
    .flatMap((script) => {
      const classification = classifyPackageScript(script, scripts[script] ?? "", rootPackageContext(request))
      if (!classification || classification.skip_reason) return []
      const routedClassification = routeClassificationForFocus(request, classification)
      return [
        createWorkflow({
          id: `package-${slug(script)}`,
          kind: routedClassification.kind,
          source: "package-script",
          surface_id: packageScriptSurfaceId(script),
          surface_family: routedClassification.surface_family,
          capability_signals: workflowCapabilitySignals(script, scripts[script] ?? "", rootPackageContext(request)),
          argv: [packageManager, "run", script],
          description: `package script ${script}`,
          runnable_without_prior_artifacts: routedClassification.runnable_without_prior_artifacts,
          required_context: routedClassification.required_context,
          platform: routedClassification.platform,
          measurement_policy: routedClassification.measurement_policy,
        }),
      ]
    })
}

function workspacePackageWorkflows(request: ParsedWholeAppProfileCampaignRequest): WholeAppWorkflow[] {
  const packageManager = request.package_manager ?? "bun"
  return (request.workspace_packages ?? []).flatMap((workspacePackage) => {
    const packageId = slug(workspacePackage.name ?? workspacePackage.path)
    return Object.keys(workspacePackage.scripts ?? {})
      .sort()
      .flatMap((script) => {
        const command = workspacePackage.scripts?.[script] ?? ""
        const classification = classifyPackageScript(script, command, workspacePackageContext(workspacePackage))
        if (!classification || classification.skip_reason) return []
        const routedClassification = routeClassificationForFocus(request, classification)
        return [
          createWorkflow({
            id: `workspace-${packageId}-${slug(script)}`,
            kind: routedClassification.kind,
            source: "workspace-package-script",
            surface_id: workspacePackageScriptSurfaceId(workspacePackage.path, script),
            surface_family: routedClassification.surface_family,
            capability_signals: workflowCapabilitySignals(script, command, workspacePackageContext(workspacePackage)),
            cwd: resolve(request.repo.root, workspacePackage.path),
            package_path: workspacePackage.path,
            argv: [packageManager, "run", script],
            description: `workspace package ${workspacePackage.name ?? workspacePackage.path} script ${script}`,
            runnable_without_prior_artifacts: routedClassification.runnable_without_prior_artifacts,
            required_context: routedClassification.required_context,
            platform: routedClassification.platform,
            measurement_policy: routedClassification.measurement_policy,
          }),
        ]
      })
  })
}

function routeClassificationForFocus(
  request: ParsedWholeAppProfileCampaignRequest,
  classification: PackageScriptClassification,
): PackageScriptClassification {
  if (request.performance_focus !== "runtime-app") return { ...classification, measurement_policy: "primary" }
  if (classification.kind === "runtime") return { ...classification, measurement_policy: "primary" }
  if (isStaticToolingKind(classification.kind)) {
    return {
      ...classification,
      runnable_without_prior_artifacts: false,
      measurement_policy: "guard-only",
      required_context: uniqueStrings([
        "excluded from runtime-app performance focus unless the tooling runs during target startup or runtime",
        ...(classification.required_context ?? []),
      ]),
    }
  }
  return { ...classification, measurement_policy: "primary" }
}

function isStaticToolingKind(kind: PackageScriptClassification["kind"]) {
  return kind === "validation" || kind === "test" || kind === "verify" || kind === "build" || kind === "package"
}

function classifyPackageScript(
  script: string,
  command: string,
  sourcePackage?: SourcePackageContext,
): PackageScriptClassification | undefined {
  const surfaceFamily = inferWorkflowSurfaceFamily(script, command, sourcePackage)
  if (isNonRunnerSentinel(command)) {
    return {
      kind: "test",
      surface_category: "test",
      ...(surfaceFamily ? { surface_family: surfaceFamily } : {}),
      runnable_without_prior_artifacts: false,
      skip_reason: "package script command is a declared non-runner sentinel",
      skip_follow_up: "declare package-level test scripts or explicit target configs instead of the root sentinel",
    }
  }
  if (requiresCloudOrRemoteContext(script, command)) {
    return deferredScript("runtime", "runtime", "requires cloud credentials or remote environment context", surfaceFamily)
  }
  if (isMobileDeviceRuntimeScript(script, command)) {
    return deferredScript(
      "runtime",
      "runtime",
      "requires explicit mobile device, emulator, or simulator harness adapter",
      surfaceFamily ?? "mobile",
    )
  }
  if (requiresInteractiveHarness(script, command)) {
    const deferredKind =
      isRuntimePackageScript(script)
        ? "runtime"
        : isBuildPackageScript(script)
          ? "build"
          : "test"
    return deferredScript(
      deferredKind,
      deferredKind,
      "interactive, watch, or report-only script requires an explicit harness adapter",
      surfaceFamily,
    )
  }
  if (isVerifyPackageScript(script)) return runnableScript("verify", "validation", surfaceFamily)
  if (isTestPackageScript(script)) return runnableScript("test", "test", surfaceFamily)
  if (isValidationPackageScript(script)) return runnableScript("validation", "validation", surfaceFamily)
  if (isRuntimePackageScript(script)) {
    return runnableScript("runtime", "runtime", surfaceFamily)
  }
  if (isBuildPackageScript(script)) return runnableScript("build", "build", surfaceFamily)
  if (isPackagePackageScript(script)) {
    return {
      ...runnableScript("package", "package", surfaceFamily),
      platform: platformForPackageScript(script),
    }
  }
  return undefined
}

function runnableScript(
  kind: PackageScriptClassification["kind"],
  surfaceCategory: string,
  surfaceFamily?: string,
): PackageScriptClassification {
  return {
    kind,
    surface_category: surfaceCategory,
    ...(surfaceFamily ? { surface_family: surfaceFamily } : {}),
    runnable_without_prior_artifacts: true,
  }
}

function deferredScript(
  kind: PackageScriptClassification["kind"],
  surfaceCategory: string,
  reason: string,
  surfaceFamily?: string,
): PackageScriptClassification {
  return {
    kind,
    surface_category: surfaceCategory,
    ...(surfaceFamily ? { surface_family: surfaceFamily } : {}),
    runnable_without_prior_artifacts: false,
    required_context: [reason],
  }
}

function isNonRunnerSentinel(command: string) {
  const normalized = command.toLowerCase()
  return normalized.includes("do not run tests from root") || normalized.includes("don't run tests from root")
}

function requiresCloudOrRemoteContext(script: string, command: string) {
  const normalized = command.toLowerCase()
  return script.endsWith(":remote") || normalized.includes("sst shell") || normalized.includes("aws sso")
}

function requiresInteractiveHarness(script: string, command: string) {
  const normalized = `${script} ${command}`.toLowerCase()
  return (
    normalized.includes(":watch") ||
    normalized.includes("--watch") ||
    normalized.endsWith(":ui") ||
    normalized.includes(" --ui") ||
    normalized.includes(":report") ||
    normalized.includes("show-report")
  )
}

function isVerifyPackageScript(script: string) {
  return script === "verify" || script.startsWith("verify:")
}

function isTestPackageScript(script: string) {
  return script === "test" || script.startsWith("test:") || script.endsWith(":test")
}

function isValidationPackageScript(script: string) {
  return (
    script === "check" ||
    script.startsWith("check:") ||
    script.endsWith(":check") ||
    script === "lint" ||
    script.startsWith("lint:") ||
    script.endsWith(":lint") ||
    script === "typecheck" ||
    script.startsWith("typecheck:") ||
    script.endsWith(":typecheck") ||
    script === "format" ||
    script.startsWith("format:") ||
    script.endsWith(":format") ||
    script === "doctor" ||
    script.startsWith("doctor:") ||
    script.endsWith(":doctor") ||
    script.includes("preflight")
  )
}

function isRuntimePackageScript(script: string) {
  return (
    script === "dev" ||
    script.startsWith("dev:") ||
    script.endsWith(":dev") ||
    script === "start" ||
    script.startsWith("start:") ||
    script === "serve" ||
    script.startsWith("serve:") ||
    script === "preview" ||
    script.startsWith("preview:") ||
    script === "web"
  )
}

function isBuildPackageScript(script: string) {
  return script === "build" || script.startsWith("build:") || script.endsWith(":build")
}

function isPackagePackageScript(script: string) {
  return script === "package" || script.startsWith("package:") || script.endsWith(":package")
}

function isMobileDeviceRuntimeScript(script: string, command: string) {
  const normalized = `${script} ${command}`.toLowerCase()
  return (
    script === "android" ||
    script === "ios" ||
    script.endsWith(":android") ||
    script.endsWith(":ios") ||
    normalized.includes("--android") ||
    normalized.includes("--ios")
  )
}

function platformForPackageScript(script: string) {
  if (script.includes(":mac")) return "macos"
  if (script.includes(":win")) return "windows"
  if (script.includes(":linux")) return "linux"
  return undefined
}

function createWorkflow(input: {
  id: string
  kind: string
  source: WholeAppWorkflow["source"]
  surface_id?: string
  surface_family?: string
  capability_signals?: string[]
  cwd?: string
  package_path?: string
  platform?: string
  execution_environment?: AgentExecutionEnvironmentRef
  measurement_policy?: WholeAppWorkflow["measurement_policy"]
  argv: string[]
  description: string
  runnable_without_prior_artifacts: boolean
  required_context?: string[]
}): WholeAppWorkflow {
  return {
    id: input.id,
    kind: input.kind,
    source: input.source,
    ...(input.surface_id ? { surface_id: input.surface_id } : {}),
    ...(input.surface_family ? { surface_family: input.surface_family } : {}),
    ...(input.capability_signals ? { capability_signals: input.capability_signals } : {}),
    ...(input.cwd ? { cwd: input.cwd } : {}),
    ...(input.package_path ? { package_path: input.package_path } : {}),
    ...(input.platform ? { platform: input.platform } : {}),
    ...(input.execution_environment ? { execution_environment: input.execution_environment } : {}),
    ...(input.measurement_policy ? { measurement_policy: input.measurement_policy } : {}),
    command: input.argv.join(" "),
    argv: input.argv,
    description: input.description,
    included_by_default: true,
    runnable_without_prior_artifacts: input.runnable_without_prior_artifacts,
    required_context: input.required_context ?? [],
  }
}

function routeWorkflowsToEnvironments(
  request: ParsedWholeAppProfileCampaignRequest,
  workflows: WholeAppWorkflow[],
): WholeAppWorkflow[] {
  if (!request.environment_inventory) return workflows
  return workflows.map((workflow) => {
    if (!workflow.platform) return workflow
    const environment = selectAgentExecutionEnvironment({
      inventory: request.environment_inventory,
      platform: workflow.platform,
      policy: request.environment_policy,
    })
    if (environment) {
      return {
        ...workflow,
        execution_environment: agentExecutionEnvironmentRef(environment),
      }
    }
    return {
      ...workflow,
      runnable_without_prior_artifacts: false,
      required_context: uniqueStrings([
        executionEnvironmentUnavailableReason(workflow.platform),
        ...workflow.required_context,
      ]),
    }
  })
}

function coverageLedgerForWorkflows(
  request: ParsedWholeAppProfileCampaignRequest,
  workflows: WholeAppWorkflow[],
): Record<string, unknown> {
  const discoveredSurfaces: any[] = []
  const sourceSurfaces = sourceSurfaceInventory(request)
  const packageManager = request.package_manager ?? "bun"
  for (const script of Object.keys(request.package_json?.scripts ?? {}).sort()) {
    discoveredSurfaces.push(
      packageScriptSurface(script, request.package_json?.scripts?.[script] ?? "", packageManager, rootPackageContext(request)),
    )
  }
  for (const workspacePackage of request.workspace_packages ?? []) {
    for (const script of Object.keys(workspacePackage.scripts ?? {}).sort()) {
      discoveredSurfaces.push(
        workspacePackageScriptSurface(
          workspacePackage,
          script,
          workspacePackage.scripts?.[script] ?? "",
          packageManager,
        ),
      )
    }
  }
  for (const command of request.agent_commands ?? []) {
    discoveredSurfaces.push({
      id: agentCommandSurfaceId(command.name),
      kind: "agent-command",
      source: "request.agent_commands",
      name: command.name,
      command: normalizeAgentArgv(command.argv, request).join(" "),
    })
  }
  const workflowSurfaceIds = workflowSurfaceIdMap(request)
  const selectedSurfaceIds = new Set<string>()
  const selectedWorkloads: any[] = []
  for (const workflow of workflows) {
    const surfaceId = workflow.surface_id ?? workflowSurfaceIds.get(workflow.id) ?? workflow.id
    selectedSurfaceIds.add(surfaceId)
    selectedWorkloads.push({
      surface_id: surfaceId,
      workflow_id: workflow.id,
      coverage: workflow.measurement_policy === "guard-only" ? "guard-only" : "planned-measurement",
      runnable_without_prior_artifacts: workflow.runnable_without_prior_artifacts,
      ...(workflow.measurement_policy ? { measurement_policy: workflow.measurement_policy } : {}),
      ...(workflow.package_path ? { package_path: workflow.package_path } : {}),
      ...(workflow.surface_family ? { surface_family: workflow.surface_family } : {}),
      ...(workflow.capability_signals ? { capability_signals: workflow.capability_signals } : {}),
      ...(workflow.platform ? { platform: workflow.platform } : {}),
      ...(workflow.execution_environment ? { execution_environment: workflow.execution_environment } : {}),
      ...(workflow.execution_environment ? { environment_id: workflow.execution_environment.id } : {}),
      ...(request.resource_profiles ? { resource_profile_ids: request.resource_profiles } : {}),
    })
  }
  const skippedSurfaces: any[] = []
  for (const surface of discoveredSurfaces) {
    if (selectedSurfaceIds.has(surface.id)) continue
    skippedSurfaces.push({
      surface_id: surface.id,
      reason: surface.skip_reason ?? skippedSurfaceReason(surface.kind),
      follow_up: surface.skip_follow_up ?? skippedSurfaceFollowUp(surface.kind),
    })
  }
  const resourceProfiles = resourceProfileMatrix(request)
  const blindSpots = [
    {
      id: "runtime-source-coverage",
      status: "not-measured",
      reason: "plan-whole-app-campaign does not execute the target or collect runtime source coverage",
      follow_up: "run selected workloads, then compare loaded files, routes, spans, and source coverage where available",
    },
    ...(uiSourceSurfaces(sourceSurfaces).length > 0
      ? [
          {
            id: "ui-interaction-coverage",
            status: "not-measured",
            reason: "plan-whole-app-campaign does not drive interactive UI workflows or collect renderer traces",
            follow_up:
              "use ui_trace_strategy to run explicit local UI control, synthesize scenarios, record traces, and drill down stable hot paths",
          },
        ]
      : []),
  ]

  return {
    schema_version: 1,
    status: "plan-only",
    source_surfaces: sourceSurfaces,
    source_surface_taxonomy: sourceSurfaceTaxonomy(sourceSurfaces, workflows),
    trace_strategy: traceStrategyForSurfaces(sourceSurfaces, workflows),
    ui_trace_strategy: uiTraceStrategyForSurfaces(sourceSurfaces, workflows),
    discovered_surfaces: discoveredSurfaces,
    selected_workloads: selectedWorkloads,
    skipped_surfaces: skippedSurfaces,
    resource_profile_matrix: resourceProfiles,
    platform_matrix: platformMatrixForWorkflows(workflows),
    blind_spots: blindSpots,
    coverage_rollup: {
      schema_version: 1,
      status: selectedWorkloads.length > 0 ? "planned" : "gaps-require-planning",
      planned_workloads: {
        total: selectedWorkloads.length,
        completed: 0,
        pending: selectedWorkloads.length,
        completion_ratio: 0,
        pending_workflow_ids: selectedWorkloads.map((workload) => workload.workflow_id).sort(),
        completed_workflow_ids: [],
      },
      skipped_surfaces: {
        total: skippedSurfaces.length,
      },
      blind_spots: {
        total: blindSpots.length,
        open: blindSpots.length,
      },
      resource_profiles: {
        total: resourceProfiles.length,
      },
    },
  }
}

function workflowSurfaceIdMap(request: ParsedWholeAppProfileCampaignRequest): Map<string, string> {
  const ids = new Map<string, string>()
  for (const script of Object.keys(request.package_json?.scripts ?? {})) {
    const classification = classifyPackageScript(script, request.package_json?.scripts?.[script] ?? "", rootPackageContext(request))
    if (classification && !classification.skip_reason) ids.set(`package-${slug(script)}`, packageScriptSurfaceId(script))
  }
  for (const workspacePackage of request.workspace_packages ?? []) {
    const packageId = slug(workspacePackage.name ?? workspacePackage.path)
    for (const script of Object.keys(workspacePackage.scripts ?? {})) {
      const classification = classifyPackageScript(
        script,
        workspacePackage.scripts?.[script] ?? "",
        workspacePackageContext(workspacePackage),
      )
      if (classification && !classification.skip_reason) {
        ids.set(`workspace-${packageId}-${slug(script)}`, workspacePackageScriptSurfaceId(workspacePackage.path, script))
      }
    }
  }
  for (const command of request.agent_commands ?? []) {
    const surfaceId = agentCommandSurfaceId(command.name)
    if (coldStartAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-cold-start`, surfaceId)
    } else if (protocolAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-protocol`, surfaceId)
    } else if (artifactReadAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-artifact-read`, surfaceId)
    }
  }
  return ids
}

function traceStrategyForSurfaces(sourceSurfaces: SourceSurface[], workflows: WholeAppWorkflow[]) {
  const lanes = TRACE_LANE_DEFINITIONS.map((definition) => {
    const candidates = traceCandidatesForLane(definition.lane, sourceSurfaces, workflows)
    return {
      lane: definition.lane,
      workload: definition.workload,
      status: candidates.length > 0 ? "planned" : "no-candidates",
      methods: definition.methods,
      causal_packs: causalPackIdsForLane(definition.lane),
      symptoms: symptomsForLane(definition.lane),
      candidates,
    }
  })
  return {
    schema_version: 1,
    status: lanes.some((lane) => lane.candidates.length > 0) ? "plan-only" : "no-trace-candidates",
    discovery_method: "generic-source-workflow-and-runtime-signals",
    safety: {
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      telemetry_export: false,
    },
    lanes,
    causal_drilldown: causalDrilldownStrategy(),
    agent_loop: [
      "classify-source-surfaces",
      "select-available-environment",
      "run-explicit-trace-workload",
      "correlate-spans-metrics-and-artifacts",
      "drill-down-stable-findings",
    ],
    next_action:
      "execute runnable target configs, then use runtime trace spans, metrics, samples, resources, and source context to drill down stable findings",
  }
}

function traceCandidatesForLane(
  lane: (typeof TRACE_LANE_DEFINITIONS)[number]["lane"],
  sourceSurfaces: SourceSurface[],
  workflows: WholeAppWorkflow[],
) {
  const workflowCandidates = workflows
    .filter((workflow) => traceLanesForWorkflow(workflow).includes(lane))
    .map((workflow) => ({
      surface_id: workflow.surface_id ?? workflow.id,
      source: workflow.source,
      surface_family: workflow.surface_family ?? "unknown",
      workflow_ids: [workflow.id],
      runnable_without_prior_artifacts: workflow.runnable_without_prior_artifacts,
      control_surfaces: traceControlsForLane(lane, workflow.surface_family),
      capability_signals: workflow.capability_signals ?? [],
      recommended_packs: causalPackIdsForWorkflow(workflow),
      symptoms: symptomsForWorkflow(workflow),
    }))
  const workflowSurfaceIds = new Set(workflowCandidates.map((candidate) => candidate.surface_id))
  const sourceOnlyCandidates = sourceSurfaces
    .filter((surface) => !workflowSurfaceIds.has(surface.id))
    .filter((surface) => sourceSurfaceTraceLanes(surface).includes(lane))
    .map((surface) => ({
      surface_id: surface.id,
      source: surface.source,
      surface_family: sourceSurfaceTraceFamily(surface, lane),
      workflow_ids: workflowIdsForSourceSurface(surface, workflows),
      runnable_without_prior_artifacts: false,
      control_surfaces: traceControlsForLane(lane, sourceSurfaceTraceFamily(surface, lane)),
      capability_signals: surface.capability_signals,
      recommended_packs: causalPackIdsForSourceSurface(surface, lane),
      symptoms: symptomsForLane(lane),
    }))
  return [...workflowCandidates, ...sourceOnlyCandidates]
}

function traceLanesForWorkflow(workflow: WholeAppWorkflow) {
  return uniqueStrings([
    primaryTraceLaneForWorkflow(workflow),
    ...(workflow.source === "agent-command" ? ["agent-loop"] : []),
  ].filter((lane): lane is string => Boolean(lane)))
}

function primaryTraceLaneForWorkflow(workflow: WholeAppWorkflow): string | undefined {
  if (uiTraceMeasurementForWorkflow(workflow)) return "ui"
  if (workflow.kind === "cold-start") return "startup"
  if (workflow.kind === "protocol") return "ipc"
  if (workflow.kind === "artifact-read") return "io-artifact"
  if (workflow.surface_family === "server" || workflow.surface_family === "serverless-worker") return "server"
  if (workflow.surface_family === "background-service") return "server"
  if (workflow.surface_family === "tui") return "tui"
  if (workflow.surface_family === "integration") return "ipc"
  if (workflow.surface_family === "cli") return "cli"
  if (["test", "verify", "validation", "build", "package"].includes(workflow.kind)) return "cli"
  if (workflow.source === "agent-command") return "agent-loop"
  return "cli"
}

function sourceSurfaceTraceLanes(surface: SourceSurface) {
  return uniqueStrings(surface.surface_families.flatMap(traceLanesForSurfaceFamily))
}

function sourceSurfaceTraceFamily(surface: SourceSurface, lane: string) {
  return surface.surface_families.find((family) => traceLanesForSurfaceFamily(family).includes(lane)) ?? "unknown"
}

function traceLanesForSurfaceFamily(family: string) {
  if (["web", "desktop", "mobile", "plugin"].includes(family)) return ["ui"]
  if (family === "tui") return ["tui", "ui"]
  if (family === "cli") return ["cli"]
  if (["server", "serverless-worker", "background-service"].includes(family)) return ["server"]
  if (family === "integration") return ["ipc"]
  if (family === "shared-library" || family === "sdk") return ["io-artifact"]
  if (family === "build-release" || family === "test-validation") return ["cli"]
  return []
}

function traceControlsForLane(lane: string, family?: string) {
  if (lane === "ui") return family ? controlSurfacesForUiFamilies([family], []) : []
  if (lane === "tui") return ["terminal-frame-capture"]
  if (lane === "server") return ["local-command-process", "local-http-loopback", "runtime-hook"]
  if (lane === "ipc") return ["local-command-process", "protocol-roundtrip"]
  if (lane === "startup") return ["local-command-process", "runtime-startup-hook"]
  if (lane === "io-artifact") return ["filesystem-scan", "artifact-reader"]
  if (lane === "agent-loop") return ["agent-command-audit", "local-command-process"]
  return ["local-command-process"]
}

function causalDrilldownStrategy() {
  return {
    schema_version: 1,
    status: "plan-only",
    packs: CAUSAL_DRILLDOWN_PACKS,
    symptom_router: Object.entries(CAUSAL_SYMPTOM_ROUTER).map(([symptom, packIds]) => ({
      symptom,
      pack_ids: packIds,
      probe_layers: probeLayersForPacks(packIds),
    })),
    research_basis: CAUSAL_RESEARCH_BASIS,
    execution_policy: {
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      telemetry_export: false,
      source_mutation: false,
    },
    loop: [
      "observe-symptom",
      "expand-neighboring-probes",
      "expand-lower-level-probes",
      "run-bounded-repeat",
      "compare-causal-candidates",
      "handoff-stable-root-cause",
    ],
  }
}

function causalPackIdsForWorkflow(workflow: WholeAppWorkflow): CausalDrilldownPackId[] {
  const lane = primaryTraceLaneForWorkflow(workflow) ?? "cli"
  return uniqueStrings([
    ...causalPackIdsForLane(lane),
    ...(workflow.kind === "build" || workflow.kind === "validation" || workflow.kind === "test" || workflow.kind === "verify"
      ? ["build-tooling-trace", "cpu-profile", "platform-profiler"]
      : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["sqlite", "database", "storage"]) ? ["sqlite-storage"] : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["mcp", "lsp", "provider"]) ? ["process-tree", "sse-event-backpressure"] : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["electron", "vite", "react", "solid", "vue", "svelte"])
      ? ["renderer-ui-streaming", "ui-renderer-trace", "large-repo-io-snapshot", "cpu-profile", "memory-forensics"]
      : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["typescript", "tsgo", "tsc", "oxlint", "eslint", "vite", "rollup", "webpack", "esbuild"])
      ? ["build-tooling-trace", "cpu-profile"]
      : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["node-pty", "ink", "terminal"]) ? ["tui-input-render"] : []),
  ]).filter((packId): packId is CausalDrilldownPackId =>
    CAUSAL_DRILLDOWN_PACK_IDS.includes(packId as CausalDrilldownPackId),
  )
}

function causalPackIdsForSourceSurface(surface: SourceSurface, lane: string): CausalDrilldownPackId[] {
  return uniqueStrings([
    ...causalPackIdsForLane(lane),
    ...(hasCapabilitySignal(surface, ["sqlite", "database", "storage"]) ? ["sqlite-storage"] : []),
    ...(hasCapabilitySignal(surface, ["mcp", "lsp", "provider"]) ? ["process-tree", "sse-event-backpressure"] : []),
    ...(hasCapabilitySignal(surface, ["electron", "vite", "react", "solid", "vue", "svelte"])
      ? ["renderer-ui-streaming", "ui-renderer-trace", "large-repo-io-snapshot", "cpu-profile", "memory-forensics"]
      : []),
    ...(hasCapabilitySignal(surface, ["typescript", "tsgo", "tsc", "oxlint", "eslint", "rollup", "webpack", "esbuild"])
      ? ["build-tooling-trace", "cpu-profile"]
      : []),
    ...(hasCapabilitySignal(surface, ["node-pty", "ink", "terminal"]) ? ["tui-input-render"] : []),
  ]).filter((packId): packId is CausalDrilldownPackId =>
    CAUSAL_DRILLDOWN_PACK_IDS.includes(packId as CausalDrilldownPackId),
  )
}

function causalPackIdsForLane(lane: string): CausalDrilldownPackId[] {
  if (lane === "ui")
    return [
      "ui-renderer-trace",
      "renderer-ui-streaming",
      "memory-forensics",
      "cpu-profile",
      "platform-profiler",
      "process-tree",
      "large-repo-io-snapshot",
      "sse-event-backpressure",
    ]
  if (lane === "server")
    return [
      "server-cli-runtime",
      "memory-forensics",
      "cpu-profile",
      "platform-profiler",
      "process-tree",
      "sse-event-backpressure",
      "sqlite-storage",
      "session-growth",
    ]
  if (lane === "tui")
    return ["tui-input-render", "memory-forensics", "cpu-profile", "platform-profiler", "session-growth", "process-tree", "large-repo-io-snapshot"]
  if (lane === "startup")
    return ["startup-import", "server-cli-runtime", "cpu-profile", "memory-forensics", "platform-profiler", "process-tree", "sqlite-storage"]
  if (lane === "ipc")
    return ["server-cli-runtime", "sse-event-backpressure", "memory-forensics", "cpu-profile", "platform-profiler", "process-tree", "session-growth"]
  if (lane === "io-artifact")
    return ["large-repo-io-snapshot", "build-tooling-trace", "memory-forensics", "platform-profiler", "sqlite-storage", "process-tree"]
  if (lane === "agent-loop")
    return [
      "server-cli-runtime",
      "memory-forensics",
      "cpu-profile",
      "platform-profiler",
      "session-growth",
      "process-tree",
      "sse-event-backpressure",
      "large-repo-io-snapshot",
    ]
  return ["server-cli-runtime", "startup-import", "process-tree", "large-repo-io-snapshot", "build-tooling-trace", "cpu-profile", "platform-profiler"]
}

function symptomsForWorkflow(workflow: WholeAppWorkflow) {
  return uniqueStrings([
    ...symptomsForLane(primaryTraceLaneForWorkflow(workflow) ?? "cli"),
    ...(workflow.kind === "build" || workflow.kind === "validation" || workflow.kind === "test" || workflow.kind === "verify"
      ? ["build-tooling-latency", "hot-cpu-path", "platform-regression"]
      : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["sqlite", "database", "storage"]) ? ["storage-scan"] : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["mcp", "lsp", "provider"]) ? ["mcp-process", "stream-backpressure"] : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["electron", "vite", "react", "solid", "vue", "svelte"])
      ? ["renderer-jank", "heap-retention", "hot-cpu-path"]
      : []),
    ...(hasAnySignal(workflow.capability_signals ?? [], ["typescript", "tsgo", "tsc", "oxlint", "eslint", "vite", "electron-vite", "rollup", "webpack", "esbuild"])
      ? ["build-tooling-latency", "hot-cpu-path"]
      : []),
  ])
}

function symptomsForLane(lane: string) {
  if (lane === "ui") return ["renderer-jank", "ui-freeze", "large-repo-lag", "heap-retention", "hot-cpu-path"]
  if (lane === "server") return ["server-cli-latency", "memory-growth", "heap-retention", "hot-cpu-path", "stream-backpressure", "storage-scan"]
  if (lane === "tui") return ["input-latency", "memory-growth", "heap-retention", "hot-cpu-path", "session-growth"]
  if (lane === "startup") return ["startup-latency", "process-explosion", "hot-cpu-path", "platform-regression"]
  if (lane === "ipc") return ["server-cli-latency", "stream-backpressure", "memory-growth", "heap-retention"]
  if (lane === "io-artifact") return ["large-repo-lag", "storage-scan", "build-tooling-latency", "io-wait"]
  if (lane === "agent-loop") return ["server-cli-latency", "memory-growth", "session-growth", "large-repo-lag", "hot-cpu-path"]
  return ["server-cli-latency", "startup-latency", "large-repo-lag", "build-tooling-latency", "hot-cpu-path"]
}

function probeLayersForPacks(packIds: CausalDrilldownPackId[]) {
  const packs = CAUSAL_DRILLDOWN_PACKS.filter((pack) => packIds.includes(pack.id))
  return uniqueStrings([...packs.flatMap((pack) => pack.neighboring_probes), ...packs.flatMap((pack) => pack.lower_level_probes)])
}

function uiTraceStrategyForSurfaces(sourceSurfaces: SourceSurface[], workflows: WholeAppWorkflow[]) {
  const candidates = uiSourceSurfaces(sourceSurfaces).map((surface) => uiTraceCandidateForSurface(surface, workflows))
  return {
    schema_version: 1,
    status: candidates.length > 0 ? "plan-only" : "no-ui-surfaces-discovered",
    discovery_method: "generic-source-and-runtime-signals",
    safety: {
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      telemetry_export: false,
    },
    agent_loop: [
      "discover-ui-surfaces",
      "start-explicit-target",
      "attach-local-ui-control",
      "map-interactive-views",
      "synthesize-safe-scenarios",
      "record-trace",
      "score-hot-paths",
      "drill-down-stable-findings",
    ],
    default_metrics: [
      "frame_time_ms",
      "long_tasks",
      "interaction_latency_ms",
      "layout_paint_time_ms",
      "renderer_js_heap_bytes",
      "dom_node_count",
      "renderer_cpu_time_ms",
      "process_tree_rss_bytes",
    ],
    trace_levels: [
      {
        level: "smoke",
        purpose: "prove the UI launches and exposes inspectable views",
        examples: ["first paint", "route or window readiness", "basic navigation"],
      },
      {
        level: "interaction",
        purpose: "measure common user actions discovered from the UI",
        examples: ["click primary controls", "type into inputs", "open menus", "navigate between views"],
      },
      {
        level: "hot-path",
        purpose: "stress repeated render, scroll, input, and append flows",
        examples: ["large list scroll", "timeline append", "diff/code rendering", "tab or view switching"],
      },
    ],
    candidates,
    next_action:
      candidates.length > 0
        ? "select a candidate, run its target config explicitly, attach the local control surface, then materialize a UI trace workload from discovered views"
        : "declare a UI target config or add package metadata with UI capability signals",
  }
}

function uiSourceSurfaces(sourceSurfaces: SourceSurface[]) {
  return sourceSurfaces.filter((surface) => {
    if (surface.surface_families.some((family) => UI_SURFACE_FAMILIES.has(family))) return true
    return surface.capability_signals.some((signal) => UI_CAPABILITY_SIGNAL_PATTERNS.some((pattern) => pattern.test(signal)))
  })
}

function uiTraceCandidateForSurface(surface: SourceSurface, workflows: WholeAppWorkflow[]): UiTraceCandidate {
  const families = uiFamiliesForSurface(surface)
  return {
    surface_id: surface.id,
    source: surface.source,
    surface_families: families,
    control_surfaces: controlSurfacesForUiFamilies(families, surface.capability_signals),
    exploration_hints: explorationHintsForUiFamilies(families),
    constraints: constraintsForUiFamilies(families),
    workflow_ids: workflowIdsForSourceSurface(surface, workflows),
    capability_signals: surface.capability_signals,
  }
}

function uiFamiliesForSurface(surface: SourceSurface) {
  const explicit = surface.surface_families.filter((family) => UI_SURFACE_FAMILIES.has(family))
  if (explicit.length > 0) return explicit
  if (hasCapabilitySignal(surface, ["electron", "electron-vite", "tauri"])) return ["desktop"]
  if (hasCapabilitySignal(surface, ["react-native", "expo"])) return ["mobile"]
  if (hasCapabilitySignal(surface, ["ink", "blessed", "opentui", "tui"])) return ["tui"]
  if (hasCapabilitySignal(surface, ["figma", "plugin", "extension"])) return ["plugin"]
  return ["web"]
}

function controlSurfacesForUiFamilies(families: string[], capabilitySignals: string[]) {
  const controls: string[] = []
  if (families.includes("web")) controls.push("browser-cdp")
  if (families.includes("desktop")) {
    controls.push(hasAnySignal(capabilitySignals, ["electron", "electron-vite"]) ? "electron-cdp" : "desktop-automation-harness")
  }
  if (families.includes("mobile")) controls.push("device-or-emulator-harness")
  if (families.includes("tui")) controls.push("terminal-frame-capture")
  if (families.includes("plugin")) controls.push("host-app-harness")
  return uniqueStrings(controls)
}

function explorationHintsForUiFamilies(families: string[]) {
  const hints: string[] = []
  if (families.includes("web")) {
    hints.push("discover routes and navigable views", "exercise scrollable regions and forms", "capture browser trace and DOM growth")
  }
  if (families.includes("desktop")) {
    hints.push("attach to renderer targets after startup", "separate startup build cost from steady UI interaction", "capture renderer trace and process tree memory")
  }
  if (families.includes("mobile")) {
    hints.push("discover available simulator or device targets", "record startup, navigation, scroll, and list rendering")
  }
  if (families.includes("tui")) {
    hints.push("capture terminal frames and input latency", "exercise navigation, scrolling, and incremental render")
  }
  if (families.includes("plugin")) {
    hints.push("launch inside the required host application", "exercise host-to-plugin messages and visible UI panels")
  }
  return uniqueStrings(hints)
}

function constraintsForUiFamilies(families: string[]) {
  const constraints: string[] = []
  if (families.includes("mobile")) constraints.push("requires explicit available mobile runtime")
  if (families.includes("plugin")) constraints.push("requires explicit host application harness")
  if (families.includes("tui")) constraints.push("requires terminal capture harness")
  return constraints
}

function workflowIdsForSourceSurface(surface: SourceSurface, workflows: WholeAppWorkflow[]) {
  return workflows
    .filter((workflow) => {
      if (surface.package_path) return workflow.package_path === surface.package_path
      return !workflow.package_path && workflow.source === "package-script"
    })
    .map((workflow) => workflow.id)
    .sort()
}

function hasCapabilitySignal(surface: SourceSurface, tokens: string[]) {
  return hasAnySignal(surface.capability_signals, tokens)
}

function hasAnySignal(signals: string[], tokens: string[]) {
  return signals.some((signal) => tokens.some((token) => signal.toLowerCase().includes(token)))
}

function campaignRequestForWorkflows(
  request: ParsedWholeAppProfileCampaignRequest,
  application: WholeAppApplication,
  workflows: WholeAppWorkflow[],
): GeneratedOptimizationCampaignRequest {
  const workflowIds = workflows.map((workflow) => workflow.id)
  const guardWorkloads = guardWorkloadIds(workflows)
  return {
    schema_version: 1,
    application,
    target_scope_id: "whole-app",
    scopes: [
      {
        id: "whole-app",
        level: "repo",
        description:
          "Whole application profiling sweep across CLI cold starts, protocol checks, artifact reads, tests, and verification.",
        allowed_paths: [...request.repo.allowed_paths],
        workloads: workflowIds,
        ...(guardWorkloads.length > 0 ? { guard_workloads: guardWorkloads } : {}),
      },
    ],
    objectives: [
      { metric: "duration_ms", direction: "minimize", weight: 0.4, baseline: request.duration_ms ?? DEFAULT_DURATION_MS },
      {
        metric: "peak_rss_bytes",
        direction: "minimize",
        weight: 0.35,
        baseline: DEFAULT_PEAK_RSS_BYTES,
      },
      { metric: "findings", direction: "minimize", weight: 0.25, baseline: 0, hard_max: 0 },
    ],
  }
}

function targetConfigProfiles(request: ParsedWholeAppProfileCampaignRequest): Array<RunnerResourceProfile | undefined> {
  if (!request.resource_profiles) return [undefined]
  return request.resource_profiles.map((id) => normalizeRunnerResourceProfile({ id }))
}

function resourceProfileExecutionSummaries(request: ParsedWholeAppProfileCampaignRequest) {
  return (request.resource_profiles ?? ["native-host"]).map((id) => ({
    ...runnerResourceProfileExecutionSummary({ id }),
    status: request.resource_profiles ? "requested" : "recommended-baseline",
  }))
}

function resourceProfileMatrix(request: ParsedWholeAppProfileCampaignRequest) {
  return resourceProfileExecutionSummaries(request).map((profile) => ({
    profile_id: profile.id,
    status: profile.status,
    constraints: profile.constraints,
    enforcement: profile.enforcement,
    ...(profile.best_hard_limit_environment
      ? { best_hard_limit_environment: profile.best_hard_limit_environment }
      : {}),
    mechanisms: profile.mechanisms,
    notes: profile.notes,
    research_refs: profile.research_refs,
  }))
}

function targetConfigForWorkflow(
  request: ParsedWholeAppProfileCampaignRequest,
  applicationId: string,
  workflow: WholeAppWorkflow,
  coverageLedger: Record<string, unknown>,
  resourceProfile?: RunnerResourceProfile,
): GeneratedTargetAppConfig {
  if (!request.output_root) throw new Error("whole-app profile campaign output_root is required for target configs")
  const [command, ...args] = workflow.argv
  if (!command) throw new Error(`whole-app profile workflow ${workflow.id} has no command`)
  const verificationCommand = verificationCommandForWorkflow(request, workflow)
  const uiTrace = uiTraceMeasurementForWorkflow(workflow)
  const workload = uiTrace ? "ui-trace" : traceWorkloadForWorkflow(workflow)
  const runtimeTrace = runtimeTraceMeasurementForWorkflow(workflow)
  const targetArgs = targetArgsForWorkflow(args, uiTrace)
  return {
    schema_version: 1,
    agent_workflow_id: workflow.id,
    ...(workflow.execution_environment ? { execution_environment: workflow.execution_environment } : {}),
    coverage_ledger: coverageLedger,
    target: {
      id: targetIdForWorkflow(applicationId, workflow, resourceProfile),
      kind: "self-profile",
      command,
      args: targetArgs,
      cwd: workflow.cwd ?? request.repo.root,
      env_policy: {
        mode: "allowlist",
        explicit: {},
        allowlist: ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"],
      },
    },
    measurement: {
      workload,
      mode: "combined",
      duration_ms: request.duration_ms ?? DEFAULT_DURATION_MS,
      cache_mode: "off",
      output_root: targetOutputRootForWorkflow(request.output_root, workflow, resourceProfile),
      sample_ms: request.sample_ms ?? DEFAULT_SAMPLE_MS,
      ...(uiTrace ? { serve_start_timeout_ms: DEFAULT_UI_TRACE_START_TIMEOUT_MS } : {}),
      cdp_metrics: uiTrace?.control === "electron-cdp",
      ...(uiTrace?.control === "electron-cdp" ? { cdp_endpoint: DEFAULT_ELECTRON_CDP_ENDPOINT } : {}),
      ...(uiTrace ? { ui_trace: uiTrace } : {}),
      ...(runtimeTrace ? { runtime_trace: runtimeTrace } : {}),
      ...(resourceProfile ? { resource_profile: targetConfigResourceProfile(resourceProfile) } : {}),
    },
    improvement_scope: {
      source_root: request.repo.root,
      allowed_paths: [...request.repo.allowed_paths],
      required_tests: [verificationCommand],
      verification: { command: verificationCommand },
    },
  }
}

function targetArgsForWorkflow(args: string[], uiTrace: UiTraceMeasurement | undefined) {
  if (uiTrace?.control !== "electron-cdp") return args
  if (isElectronVitePreviewArgs(args)) return electronVitePreviewArgsWithCdp(args, cdpEndpointPort(DEFAULT_ELECTRON_CDP_ENDPOINT))
  if (args.some((arg) => arg === "--remoteDebuggingPort" || arg.startsWith("--remoteDebuggingPort="))) return args
  if (args.some((arg) => arg === "--remote-debugging-port" || arg.startsWith("--remote-debugging-port="))) return args
  return [...args, "--remoteDebuggingPort", cdpEndpointPort(DEFAULT_ELECTRON_CDP_ENDPOINT)]
}

function isElectronVitePreviewArgs(args: string[]) {
  return args.some((arg) => arg === "preview")
}

function electronVitePreviewArgsWithCdp(args: string[], port: string) {
  if (args.some((arg) => arg === "--remote-debugging-port" || arg.startsWith("--remote-debugging-port="))) return args
  const separator = args.includes("--") ? [] : ["--", "--"]
  return [...args, ...separator, `--remote-debugging-port=${port}`]
}

function cdpEndpointPort(endpoint: string) {
  try {
    const url = new URL(endpoint)
    return url.port || "9222"
  } catch {
    return "9222"
  }
}

function targetConfigResourceProfile(resourceProfile: RunnerResourceProfile) {
  return {
    id: resourceProfile.id,
    constraints: resourceProfile.constraints,
  }
}

function targetIdForWorkflow(applicationId: string, workflow: WholeAppWorkflow, resourceProfile: RunnerResourceProfile | undefined) {
  return `${slug(applicationId)}-${workflow.id}${resourceProfile ? `-${resourceProfile.id}` : ""}`
}

function targetOutputRootForWorkflow(outputRoot: string, workflow: WholeAppWorkflow, resourceProfile: RunnerResourceProfile | undefined) {
  return resourceProfile ? join(outputRoot, resourceProfile.id, workflow.id) : join(outputRoot, workflow.id)
}

function runtimeTraceMeasurementForWorkflow(workflow: WholeAppWorkflow) {
  const packIds = causalPackIdsForWorkflow(workflow)
  if (packIds.length === 0) return undefined
  return {
    pack_ids: packIds,
    symptoms: symptomsForWorkflow(workflow),
  }
}

function traceWorkloadForWorkflow(workflow: WholeAppWorkflow) {
  const lane = primaryTraceLaneForWorkflow(workflow)
  return TRACE_LANE_DEFINITIONS.find((definition) => definition.lane === lane)?.workload ?? "cli-trace"
}

function uiTraceMeasurementForWorkflow(workflow: WholeAppWorkflow): UiTraceMeasurement | undefined {
  if (workflow.kind !== "runtime") return undefined
  const control = uiTraceControlForWorkflow(workflow)
  if (!control) return undefined
  return {
    control,
    trace_levels: ["smoke", "interaction", "hot-path"],
    scenarios: ["discover", "idle", "scroll", "click", "input"],
    scenario_budget_ms: 5_000,
  }
}

function uiTraceControlForWorkflow(workflow: WholeAppWorkflow) {
  const family = workflow.surface_family
  const signals = workflow.capability_signals ?? []
  if (family === "desktop" || hasAnySignal(signals, ["electron", "electron-vite"])) return "electron-cdp"
  if (family === "web" || hasAnySignal(signals, ["react", "vue", "svelte", "solid", "vite", "next", "astro"])) {
    return "browser-cdp"
  }
  return undefined
}

function verificationCommandForWorkflow(request: ParsedWholeAppProfileCampaignRequest, workflow: WholeAppWorkflow) {
  if (request.package_json?.scripts?.verify) return `${request.package_manager ?? "bun"} run verify`
  return workflow.command
}

function normalizeAgentArgv(argv: string[], request: ParsedWholeAppProfileCampaignRequest) {
  const withConcreteArgs = argv.map((part) => (part === "<repo-root>" ? request.repo.root : part))
  if (withConcreteArgs[0] !== "performance-lab" || !request.runner) return withConcreteArgs
  return [request.runner.command, ...request.runner.args_prefix, ...withConcreteArgs.slice(1)]
}

function guardWorkloadIds(workflows: WholeAppWorkflow[]) {
  const ids = workflows.map((workflow) => workflow.id)
  if (ids.includes("package-verify")) return ["package-verify"]
  if (ids.includes("package-test")) return ["package-test"]
  return []
}

function uniqueWorkflows(workflows: WholeAppWorkflow[]) {
  const seen = new Set<string>()
  return workflows.filter((workflow) => {
    if (seen.has(workflow.id)) return false
    seen.add(workflow.id)
    return true
  })
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

function artifactReadReason(commandName: string) {
  if (commandName === "agent adapter-scorecard") return "requires a completed run output directory and scorecard request"
  if (commandName === "agent call-tools") return "requires a completed run output directory and local tool script"
  return "requires a completed run output directory"
}

function rootPackageContext(request: ParsedWholeAppProfileCampaignRequest): SourcePackageContext | undefined {
  if (!request.package_json) return undefined
  return {
    path: ".",
    kind: "root-package",
    name: request.package_json.name,
    scripts: request.package_json.scripts,
    bin: request.package_json.bin,
    dependencies: request.package_json.dependencies,
    devDependencies: request.package_json.devDependencies,
    optionalDependencies: request.package_json.optionalDependencies,
    peerDependencies: request.package_json.peerDependencies,
  }
}

function workspacePackageContext(workspacePackage: WorkspacePackageSummary): SourcePackageContext {
  return {
    path: workspacePackage.path,
    kind: "workspace-package",
    name: workspacePackage.name,
    scripts: workspacePackage.scripts,
    bin: workspacePackage.bin,
    dependencies: workspacePackage.dependencies,
    devDependencies: workspacePackage.devDependencies,
    optionalDependencies: workspacePackage.optionalDependencies,
    peerDependencies: workspacePackage.peerDependencies,
  }
}

function sourceSurfaceInventory(request: ParsedWholeAppProfileCampaignRequest): SourceSurface[] {
  const surfaces: SourceSurface[] = []
  const rootContext = rootPackageContext(request)
  if (rootContext) surfaces.push(sourceSurfaceFromPackage(rootContext))
  for (const workspacePackage of request.workspace_packages ?? []) {
    surfaces.push(sourceSurfaceFromPackage(workspacePackageContext(workspacePackage)))
  }
  return surfaces
}

function sourceSurfaceFromPackage(sourcePackage: SourcePackageContext): SourceSurface {
  const familySignals = inferSourceSurfaceFamilySignals(sourcePackage)
  const families = [...familySignals.keys()].sort()
  const signals = [...new Set([...familySignals.values()].flat())].sort()
  const capabilitySignals = sourceCapabilitySignals(sourcePackage)
  return {
    id: sourceSurfaceId(sourcePackage.path),
    kind: sourcePackage.kind,
    source: sourcePackage.path === "." ? "package.json" : `${sourcePackage.path.replace(/\\/g, "/")}/package.json`,
    ...(sourcePackage.name ? { name: sourcePackage.name } : {}),
    ...(sourcePackage.path !== "." ? { package_path: sourcePackage.path.replace(/\\/g, "/") } : {}),
    surface_families: families,
    signals,
    capability_signals: capabilitySignals,
  }
}

function sourceSurfaceTaxonomy(sourceSurfaces: SourceSurface[], workflows: WholeAppWorkflow[]) {
  const families = new Map<string, SourceSurfaceFamily>()
  for (const surface of sourceSurfaces) {
    for (const family of surface.surface_families) {
      const entry = sourceSurfaceFamilyEntry(families, family)
      entry.source_surface_ids.push(surface.id)
    }
  }
  for (const workflow of workflows) {
    if (!workflow.surface_family) continue
    const entry = sourceSurfaceFamilyEntry(families, workflow.surface_family)
    entry.workflow_ids.push(workflow.id)
  }
  for (const entry of families.values()) {
    entry.source_surface_ids = uniqueStrings(entry.source_surface_ids).sort()
    entry.workflow_ids = uniqueStrings(entry.workflow_ids).sort()
    entry.status = entry.workflow_ids.length > 0 ? "planned-measurement" : "discovered-no-workflow"
  }
  return {
    schema_version: 1,
    status: "plan-only",
    taxonomy_version: 1,
    classification_model: {
      mode: "seeded-families-plus-open-capability-signals",
      seeded_families_exhaustive: false,
      guidance:
        "Treat surface_families as initial hints. Use capability_signals and measured artifacts to classify unknown app types without requiring a new Performance Lab release.",
    },
    drilldown_levels: ["surface-family", "source-surface", "workflow", "runtime-artifact", "source-hot-path"],
    families: [...families.values()].sort((left, right) => left.id.localeCompare(right.id)),
  }
}

function sourceSurfaceFamilyEntry(families: Map<string, SourceSurfaceFamily>, family: string) {
  const existing = families.get(family)
  if (existing) return existing
  const entry: SourceSurfaceFamily = {
    id: family,
    source_surface_ids: [],
    workflow_ids: [],
    status: "discovered-no-workflow",
  }
  families.set(family, entry)
  return entry
}

function sourceCapabilitySignals(sourcePackage: SourcePackageContext) {
  return uniqueStrings([
    "descriptor:package-json",
    `source-kind:${sourcePackage.kind}`,
    ...metadataTokenSignals("path-token", sourcePackage.path),
    ...(sourcePackage.name ? metadataTokenSignals("package-name-token", sourcePackage.name) : []),
    ...(sourcePackage.bin !== undefined ? ["package-bin"] : []),
    ...Object.keys(sourcePackage.scripts ?? {}).flatMap((script) => [
      `script:${script}`,
      ...metadataTokenSignals("script-token", script),
    ]),
    ...Object.keys(sourcePackage.dependencies ?? {}).map((dependency) => `dependency:${dependency}`),
    ...Object.keys(sourcePackage.devDependencies ?? {}).map((dependency) => `dev-dependency:${dependency}`),
    ...Object.keys(sourcePackage.optionalDependencies ?? {}).map((dependency) => `optional-dependency:${dependency}`),
    ...Object.keys(sourcePackage.peerDependencies ?? {}).map((dependency) => `peer-dependency:${dependency}`),
  ]).sort()
}

function workflowCapabilitySignals(script: string, command: string, sourcePackage?: SourcePackageContext) {
  return uniqueStrings([
    `script:${script}`,
    ...metadataTokenSignals("script-token", script),
    ...metadataTokenSignals("command-token", command),
    ...(sourcePackage?.name ? metadataTokenSignals("package-name-token", sourcePackage.name) : []),
    ...(sourcePackage?.path ? metadataTokenSignals("path-token", sourcePackage.path) : []),
  ]).sort()
}

function metadataTokenSignals(prefix: string, value: string) {
  return metadataTokens(value).map((token) => `${prefix}:${token}`)
}

function metadataTokens(value: string) {
  return value
    .toLowerCase()
    .split(/[^a-z0-9@]+/g)
    .map((token) => token.replace(/^@+/, ""))
    .filter((token) => token.length >= 2 && token.length <= 40)
}

function inferWorkflowSurfaceFamily(
  script: string,
  command: string,
  sourcePackage?: SourcePackageContext,
): string | undefined {
  const scriptFamily = inferScriptSurfaceFamily(script, command)
  const sourceFamily = sourcePackage ? primarySourceSurfaceFamily(sourcePackage) : undefined
  if (
    sourcePackage?.kind === "workspace-package" &&
    sourceFamily &&
    (!scriptFamily || scriptFamily === "build-release" || scriptFamily === "test-validation")
  ) {
    return sourceFamily
  }
  return scriptFamily ?? sourceFamily
}

function primarySourceSurfaceFamily(sourcePackage: SourcePackageContext) {
  const families = inferSourceSurfaceFamilySignals(sourcePackage)
  const priority = [
    "cli",
    "server",
    "serverless-worker",
    "tui",
    "desktop",
    "mobile",
    "web",
    "integration",
    "background-service",
    "plugin",
    "sdk",
    "shared-library",
    "build-release",
    "test-validation",
  ]
  return priority.find((family) => families.has(family))
}

function inferSourceSurfaceFamilySignals(sourcePackage: SourcePackageContext): Map<string, string[]> {
  const signals = new Map<string, string[]>()
  const nameAndPath = `${sourcePackage.name ?? ""} ${sourcePackage.path}`.toLowerCase()
  addTokenFamilySignals(signals, nameAndPath, "package-name")
  if (sourcePackage.bin !== undefined) addFamilySignal(signals, "cli", "package-bin")

  for (const dependency of dependencyNames(sourcePackage)) {
    const normalized = dependency.toLowerCase()
    for (const [family, dependencies] of Object.entries(dependencyFamilySignals)) {
      if (dependencies.includes(normalized)) addFamilySignal(signals, family, `dependency:${dependency}`)
    }
  }

  for (const [script, command] of Object.entries(sourcePackage.scripts ?? {})) {
    const family = inferScriptSurfaceFamily(script, command)
    if (family) addFamilySignal(signals, family, `script:${script}`)
  }

  return signals
}

function inferScriptSurfaceFamily(script: string, command: string): string | undefined {
  const scriptName = script.toLowerCase()
  const qualifiedFamily = inferQualifiedScriptSurfaceFamily(scriptName)
  if (qualifiedFamily) return qualifiedFamily
  if (
    scriptName === "package" ||
    scriptName.startsWith("package:") ||
    scriptName === "build" ||
    scriptName.startsWith("build:") ||
    scriptName === "release" ||
    scriptName.startsWith("release:")
  ) {
    return "build-release"
  }
  if (
    scriptName === "verify" ||
    scriptName.startsWith("verify:") ||
    scriptName === "test" ||
    scriptName.startsWith("test:") ||
    scriptName === "lint" ||
    scriptName.startsWith("lint:") ||
    scriptName === "typecheck" ||
    scriptName.startsWith("typecheck:") ||
    scriptName.endsWith(":check")
  ) {
    return "test-validation"
  }
  const normalized = `${script} ${command}`.toLowerCase()
  if (matchesAnyToken(normalized, ["android", "ios", "mobile", "expo", "expo-router", "react-native", "eas"]))
    return "mobile"
  if (matchesAnyToken(normalized, ["wrangler", "cloudflare", "serverless", "edge-function", "edge-functions", "worker"]))
    return "serverless-worker"
  if (matchesAnyToken(normalized, ["figma", "plugin", "extension"])) return "plugin"
  if (matchesAnyToken(normalized, ["desktop", "electron", "electron-vite", "tauri"])) return "desktop"
  if (matchesAnyToken(normalized, ["tui", "terminal", "ink", "blessed"])) return "tui"
  if (matchesAnyToken(normalized, ["cli", "command-line", "commander", "yargs", "cac"])) return "cli"
  if (matchesAnyToken(normalized, ["server", "api", "backend", "hono", "express", "fastify", "koa", "elysia"]))
    return "server"
  if (
    matchesAnyToken(normalized, [
      "web",
      "frontend",
      "app",
      "ui",
      "console",
      "storybook",
      "vite",
      "next",
      "astro",
      "react",
      "svelte",
      "vue",
    ])
  ) {
    return "web"
  }
  if (
    matchesAnyToken(normalized, [
      "integration",
      "integrations",
      "slack",
      "discord",
      "mcp",
      "lsp",
      "provider",
      "adapter",
      "llm",
      "http-recorder",
    ])
  ) {
    return "integration"
  }
  if (matchesAnyToken(normalized, ["core", "service", "worker", "function", "database", "storage", "sqlite", "drizzle"]))
    return "background-service"
  if (matchesAnyToken(normalized, ["sdk", "client"])) return "sdk"
  if (matchesAnyToken(normalized, ["contracts", "shared", "kernel", "library", "modules"])) return "shared-library"
  if (matchesAnyToken(normalized, ["package", "build", "bundle", "release", "dist"])) return "build-release"
  if (matchesAnyToken(normalized, ["verify", "test", "lint", "typecheck", "check"])) return "test-validation"
  return undefined
}

function inferQualifiedScriptSurfaceFamily(scriptName: string): string | undefined {
  const tokens = scriptName.split(":").filter(Boolean)
  if (tokens.some((token) => ["figma", "plugin", "extension"].includes(token))) return "plugin"
  if (tokens.some((token) => ["mobile", "android", "ios", "expo", "native"].includes(token))) return "mobile"
  if (tokens.some((token) => ["web", "ui", "frontend", "storybook", "console"].includes(token))) return "web"
  if (tokens.some((token) => ["api", "server", "backend"].includes(token))) return "server"
  if (tokens.some((token) => ["worker", "cloudflare", "serverless"].includes(token))) return "serverless-worker"
  if (tokens.some((token) => ["contracts", "shared", "kernel", "modules", "library"].includes(token)))
    return "shared-library"
  return undefined
}

function addTokenFamilySignals(signals: Map<string, string[]>, normalized: string, signalPrefix: string) {
  for (const [family, tokens] of Object.entries(tokenFamilySignals)) {
    if (matchesAnyToken(normalized, tokens)) addFamilySignal(signals, family, `${signalPrefix}:${family}`)
  }
}

function addFamilySignal(signals: Map<string, string[]>, family: string, signal: string) {
  const existing = signals.get(family) ?? []
  existing.push(signal)
  signals.set(family, existing)
}

function dependencyNames(sourcePackage: SourcePackageContext) {
  return [
    ...Object.keys(sourcePackage.dependencies ?? {}),
    ...Object.keys(sourcePackage.devDependencies ?? {}),
    ...Object.keys(sourcePackage.optionalDependencies ?? {}),
    ...Object.keys(sourcePackage.peerDependencies ?? {}),
  ]
}

const tokenFamilySignals: Record<string, string[]> = {
  cli: ["cli", "command-line"],
  server: ["server", "api", "backend"],
  "serverless-worker": ["worker", "cloudflare", "serverless", "edge-function", "edge-functions"],
  tui: ["tui", "terminal"],
  desktop: ["desktop", "electron", "tauri"],
  mobile: ["mobile", "android", "ios", "expo", "react-native", "native"],
  web: ["web", "frontend", "app", "ui", "console", "storybook"],
  integration: ["integration", "integrations", "slack", "discord", "mcp", "lsp", "provider", "adapter", "llm"],
  "background-service": ["core", "service", "function", "database", "storage"],
  plugin: ["plugin", "extension"],
  sdk: ["sdk", "client"],
  "shared-library": ["contracts", "shared", "kernel", "library", "modules"],
}

const dependencyFamilySignals: Record<string, string[]> = {
  cli: ["commander", "yargs", "cac", "meow", "clipanion"],
  server: ["hono", "express", "fastify", "koa", "elysia", "@trpc/server", "h3"],
  "serverless-worker": ["wrangler", "@cloudflare/workers-types"],
  tui: ["ink", "blessed", "react-blessed", "node-pty"],
  desktop: ["electron", "electron-vite", "@tauri-apps/api", "@tauri-apps/plugin-shell"],
  mobile: ["expo", "expo-router", "react-native", "react-native-web", "@expo/ui"],
  web: ["vite", "next", "astro", "react", "svelte", "vue", "solid-js", "@storybook/react"],
  integration: ["@slack/bolt", "@modelcontextprotocol/sdk", "openai", "@anthropic-ai/sdk"],
  "background-service": ["better-sqlite3", "sqlite3", "drizzle-orm", "@effect/sqlite", "@effect/sqlite-node"],
  plugin: ["@figma/plugin-typings"],
  sdk: [],
  "shared-library": [],
}

function matchesAnyToken(value: string, tokens: string[]) {
  return tokens.some((token) => tokenRegex(token).test(value))
}

function tokenRegex(token: string) {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`)
}

function agentCommandSlug(name: string) {
  return slug(name.replace(/^agent\s+/, ""))
}

function packageScriptSurfaceId(script: string) {
  return `package-script:${script}`
}

function workspacePackageScriptSurfaceId(path: string, script: string) {
  return `workspace-package:${path.replace(/\\/g, "/")}#${script}`
}

function sourceSurfaceId(path: string) {
  return `source-package:${path === "." ? "." : path.replace(/\\/g, "/")}`
}

function packageScriptSurface(
  script: string,
  command: string,
  packageManager: string,
  sourcePackage?: SourcePackageContext,
) {
  const classification = classifyPackageScript(script, command, sourcePackage)
  return {
    id: packageScriptSurfaceId(script),
    kind: "package-script",
    source: "package.json",
    name: script,
    command: `${packageManager} run ${script}`,
    ...(classification?.surface_category ? { surface_category: classification.surface_category } : {}),
    ...(classification?.surface_family ? { surface_family: classification.surface_family } : {}),
    ...(classification?.platform ? { platform: classification.platform } : {}),
    ...(classification?.skip_reason ? { skip_reason: classification.skip_reason } : {}),
    ...(classification?.skip_follow_up ? { skip_follow_up: classification.skip_follow_up } : {}),
  }
}

function workspacePackageScriptSurface(
  workspacePackage: WorkspacePackageSummary,
  script: string,
  command: string,
  packageManager: string,
) {
  const classification = classifyPackageScript(script, command, workspacePackageContext(workspacePackage))
  return {
    id: workspacePackageScriptSurfaceId(workspacePackage.path, script),
    kind: "workspace-package-script",
    source: `${workspacePackage.path.replace(/\\/g, "/")}/package.json`,
    name: script,
    package_name: workspacePackage.name,
    package_path: workspacePackage.path.replace(/\\/g, "/"),
    command: `${packageManager} run ${script}`,
    ...(classification?.surface_category ? { surface_category: classification.surface_category } : {}),
    ...(classification?.surface_family ? { surface_family: classification.surface_family } : {}),
    ...(classification?.platform ? { platform: classification.platform } : {}),
    ...(classification?.skip_reason ? { skip_reason: classification.skip_reason } : {}),
    ...(classification?.skip_follow_up ? { skip_follow_up: classification.skip_follow_up } : {}),
  }
}

function skippedSurfaceReason(kind: string) {
  if (kind === "agent-command") return "agent command is not mapped to a profiling lane"
  if (kind === "workspace-package-script") return "workspace package script name is not mapped to a profiling lane yet"
  return "package script name is not mapped to a profiling lane yet"
}

function skippedSurfaceFollowUp(kind: string) {
  if (kind === "agent-command") return "add the agent command to the whole-app workflow classifier"
  if (kind === "workspace-package-script") return "declare a target config or add a workspace workload adapter for this script"
  return "declare a target config or add a workload adapter for this script"
}

function platformMatrixForWorkflows(workflows: WholeAppWorkflow[]) {
  return workflows
    .filter((workflow) => workflow.platform)
    .map((workflow) => ({
      platform: workflow.platform,
      workflow_id: workflow.id,
      surface_id: workflow.surface_id ?? workflow.id,
      status: platformWorkflowStatus(workflow),
      ...(workflow.execution_environment ? { environment_id: workflow.execution_environment.id } : {}),
      ...(workflow.execution_environment ? { execution_environment: workflow.execution_environment } : {}),
    }))
}

function platformWorkflowStatus(workflow: WholeAppWorkflow) {
  if (workflow.runnable_without_prior_artifacts) return "planned-measurement"
  if (workflow.platform && workflow.required_context.includes(executionEnvironmentUnavailableReason(workflow.platform))) {
    return "unavailable"
  }
  return "requires-context"
}

function agentCommandSurfaceId(name: string) {
  return `agent-command:${name}`
}

function slug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function safePackageName(value: unknown) {
  return typeof value === "string" && value.length > 0 ? slug(value.replace(/^@[^/]+\//, "")) : undefined
}

function validateAllowedPaths(repoRoot: string, allowedPaths: string[]) {
  for (const [index, allowedPath] of allowedPaths.entries()) {
    const resolved = resolve(repoRoot, allowedPath)
    if (!pathContains(repoRoot, resolved)) {
      throw new Error(`whole-app profile campaign repo.allowed_paths[${index}] must stay inside repo.root`)
    }
  }
}

function validateRunner(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign runner must be an object")
  if (!isNonEmptyString(value.command)) throw new Error("whole-app profile campaign runner.command is required")
  stringArray(value.args_prefix, "whole-app profile campaign runner.args_prefix")
}

function validateApplication(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign application must be an object")
  if (value.id !== undefined && !isNonEmptyString(value.id))
    throw new Error("whole-app profile campaign application.id must be a non-empty string")
  if (value.kind !== undefined && !isNonEmptyString(value.kind))
    throw new Error("whole-app profile campaign application.kind must be a non-empty string")
  if (value.entrypoints !== undefined)
    stringArray(value.entrypoints, "whole-app profile campaign application.entrypoints", { nonEmpty: true })
}

function validatePackageJson(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign package_json must be an object")
  if (value.name !== undefined && !isNonEmptyString(value.name))
    throw new Error("whole-app profile campaign package_json.name must be a non-empty string")
  validatePackageMetadata(value, "whole-app profile campaign package_json")
}

function validateWorkspacePackages(value: unknown, repoRoot: string) {
  if (!Array.isArray(value)) throw new Error("whole-app profile campaign workspace_packages must be an array")
  for (const [index, workspacePackage] of value.entries()) {
    if (!isObject(workspacePackage))
      throw new Error(`whole-app profile campaign workspace_packages[${index}] must be an object`)
    if (!isNonEmptyString(workspacePackage.path))
      throw new Error(`whole-app profile campaign workspace_packages[${index}].path is required`)
    const resolved = resolve(repoRoot, workspacePackage.path)
    if (!pathContains(repoRoot, resolved)) {
      throw new Error(`whole-app profile campaign workspace_packages[${index}].path must stay inside repo.root`)
    }
    if (workspacePackage.name !== undefined && !isNonEmptyString(workspacePackage.name)) {
      throw new Error(`whole-app profile campaign workspace_packages[${index}].name must be a non-empty string`)
    }
    if (workspacePackage.scripts !== undefined && !isObject(workspacePackage.scripts)) {
      throw new Error(`whole-app profile campaign workspace_packages[${index}].scripts must be an object`)
    }
    validatePackageMetadata(workspacePackage, `whole-app profile campaign workspace_packages[${index}]`)
  }
}

function validatePackageMetadata(value: Record<string, unknown>, path: string) {
  if (value.scripts !== undefined) {
    if (!isObject(value.scripts)) throw new Error(`${path}.scripts must be an object`)
    for (const [name, script] of Object.entries(value.scripts)) {
      if (!isNonEmptyString(script)) throw new Error(`${path}.scripts.${name} must be a non-empty string`)
    }
  }
  if (value.bin !== undefined && !isNonEmptyString(value.bin) && !isStringRecord(value.bin)) {
    throw new Error(`${path}.bin must be a string or string record`)
  }
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    if (value[key] !== undefined && !isStringRecord(value[key])) throw new Error(`${path}.${key} must be a string record`)
  }
}

function validateAgentCommands(value: unknown) {
  if (!Array.isArray(value)) throw new Error("whole-app profile campaign agent_commands must be an array")
  for (const [index, command] of value.entries()) {
    if (!isObject(command)) throw new Error(`whole-app profile campaign agent_commands[${index}] must be an object`)
    if (!isNonEmptyString(command.name))
      throw new Error(`whole-app profile campaign agent_commands[${index}].name is required`)
    stringArray(command.argv, `whole-app profile campaign agent_commands[${index}].argv`, { nonEmpty: true })
  }
}

function validateResourceProfiles(value: unknown): RunnerResourceProfileId[] {
  if (!Array.isArray(value)) throw new Error("whole-app profile campaign resource_profiles must be an array")
  return value.map((profile, index) => {
    if (!isNonEmptyString(profile) || !isRunnerResourceProfileId(profile)) {
      throw new Error(
        `whole-app profile campaign resource_profiles[${index}] must be one of ${runnerResourceProfileIds.join(", ")}`,
      )
    }
    return profile
  })
}

function stringArray(value: unknown, path: string, options?: { nonEmpty?: boolean }) {
  if (!Array.isArray(value)) throw new Error(`${path} must be an array`)
  if (options?.nonEmpty && value.length === 0) throw new Error(`${path} must be a non-empty array`)
  return value.map((item, index) => {
    if (!isNonEmptyString(item)) throw new Error(`${path}[${index}] must be a non-empty string`)
    return item
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isObject(value)) return false
  return Object.values(value).every((entry) => typeof entry === "string")
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}
