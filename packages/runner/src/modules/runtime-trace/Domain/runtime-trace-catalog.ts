import {
  type RuntimeTraceMethod,
  type RuntimeTraceResearchRef,
  type RuntimeTraceSurface,
} from "./runtime-trace.ts"

export const runtimeTraceMethodCatalog: Record<RuntimeTraceSurface, RuntimeTraceMethod[]> = {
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

export const runtimeTraceResearchRefs: RuntimeTraceResearchRef[] = [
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
