# Profiler Prior Art Capability Matrix

This matrix captures what established profilers and performance tools look for
so Performance Lab can use them as a guide without cloning their product shape.

Performance Lab should not clone profiler UX. It should translate recurring
profiler capabilities into local-first, artifact-backed probes, traces,
assessment records, drilldown plans, and bounded repair handoffs.

Not exhaustive means "safe to expand." The coverage below is broad enough to
guide roadmap priorities, but new profiler families should be added when they
become popular enough, expose a materially different signal, or map to a new
target type Performance Lab should support.

## Sources And Tool Families

- Benchmark, microbenchmark, and load tools:
  [hyperfine](https://github.com/sharkdp/hyperfine),
  [BenchmarkDotNet](https://benchmarkdotnet.org/articles/configs/diagnosers.html),
  [Criterion.rs](https://bheisler.github.io/criterion.rs/book/),
  [k6](https://grafana.com/docs/k6/latest/),
  [Apache JMeter](https://jmeter.apache.org/usermanual/index.html),
  [Gatling](https://docs.gatling.io/),
  [Locust](https://docs.locust.io/), and
  [Artillery](https://www.artillery.io/docs/reference/reported-metrics).
- OS, native, and systems profilers:
  [Linux perf](https://perfwiki.github.io/main/tutorial/),
  [Windows Performance Toolkit](https://learn.microsoft.com/en-us/windows-hardware/test/wpt/),
  [PerfView](https://github.com/microsoft/perfview),
  [Apple Instruments](https://developer.apple.com/tutorials/instruments),
  [Perfetto](https://perfetto.dev/),
  [bpftrace](https://bpftrace.org/),
  [BCC](https://github.com/iovisor/bcc),
  [Valgrind Massif](https://valgrind.org/docs/manual/ms-manual.html),
  [Valgrind DHAT](https://valgrind.org/docs/manual/dh-manual.html),
  [heaptrack](https://github.com/KDE/heaptrack),
  [Intel VTune](https://www.intel.com/content/www/us/en/docs/vtune-profiler/user-guide/2024-1/overview.html),
  and [cargo-flamegraph](https://github.com/flamegraph-rs/flamegraph).
- Language and runtime diagnostics:
  [Go pprof](https://pkg.go.dev/runtime/pprof),
  [JDK Flight Recorder](https://docs.oracle.com/en/java/javase/25/troubleshoot/troubleshoot-performance-issues-using-jfr.html),
  [dotnet-trace](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-trace),
  [dotnet-counters](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-counters),
  [Python tracemalloc](https://docs.python.org/3/library/tracemalloc.html),
  and [Node.js heap snapshots](https://nodejs.org/learn/diagnostics/memory/using-heap-snapshot).
- Mobile, browser, and UI quality tools:
  [Android Studio Profiler](https://developer.android.com/studio/profile),
  [Chrome DevTools Performance](https://developer.chrome.com/docs/devtools/performance/overview)
  [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview),
  [WebPageTest](https://docs.webpagetest.org/metrics/page-metrics/), and
  [SpeedCurve](https://www.speedcurve.com/features/performance-monitoring/).
- GPU, game, and interactive media profilers:
  [NVIDIA Nsight Systems](https://docs.nvidia.com/nsight-systems/UserGuide/index.html),
  [NVIDIA Nsight Compute](https://docs.nvidia.com/nsight-compute/NsightCompute/index.html),
  [Unity Profiler](https://docs.unity3d.com/2022.3/Documentation/Manual/Profiler.html),
  [Unreal Insights](https://dev.epicgames.com/documentation/unreal-engine/unreal-insights-in-unreal-engine),
  and [Godot profiler](https://docs.godotengine.org/en/4.4/tutorials/scripting/debug/the_profiler.html).
- Continuous profiling and APM/RUM tools:
  [Pyroscope](https://grafana.com/docs/pyroscope/latest/configure-client/profile-types/),
  [Datadog Continuous Profiler](https://docs.datadoghq.com/profiler/),
  [Parca](https://parca.dev/docs/overview/),
  [Polar Signals](https://www.polarsignals.com/docs/why-polar-signals),
  [Elastic Universal Profiling](https://www.elastic.co/docs/solutions/observability/infra-and-hosts/universal-profiling),
  [Sentry Performance](https://docs.sentry.io/product/sentry-basics/performance-monitoring/),
  and
  [New Relic transaction traces](https://docs.newrelic.com/docs/apm/transactions/transaction-traces/introduction-transaction-traces/).
- Data and integration diagnostics:
  [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html),
  [SQL Server Query Store](https://learn.microsoft.com/en-us/sql/relational-databases/performance/monitoring-performance-by-using-the-query-store),
  [MySQL EXPLAIN](https://dev.mysql.com/doc/en/explain.html),
  [MongoDB database profiler](https://www.mongodb.com/docs/manual/tutorial/manage-the-database-profiler/),
  [Elasticsearch Profile API](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-profile),
  [Oracle AWR](https://docs.oracle.com/en-us/iaas/performance-hub/doc/awr-report-ui.html),
  [SQLite EXPLAIN QUERY PLAN](https://sqlite.org/eqp.html), and
  [Redis latency diagnostics](https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/).
- Interoperability standards:
  [OpenTelemetry profiles](https://opentelemetry.io/docs/concepts/signals/profiles/)
  and
  [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/concepts/semantic-conventions/).

## Source Coverage After Second Sweep

| ID | Family | Representative prior art | Status | Why it matters |
| --- | --- | --- | --- | --- |
| S-001 | Benchmark, load, and statistical gates | hyperfine, BenchmarkDotNet, Criterion.rs, k6, Apache JMeter, Gatling, Locust, Artillery | covered | Gives Performance Lab warmups, repeats, variance, thresholds, ramps, and load-shape vocabulary. |
| S-002 | OS and platform tracing | Linux perf, Windows Performance Toolkit, PerfView, Apple Instruments, Perfetto, bpftrace, BCC | covered | Covers scheduler, kernel, process, stack, ETW, ftrace, and system-wide attribution. |
| S-003 | Language and runtime diagnostics | pprof, JDK Flight Recorder, dotnet-trace, dotnet-counters, Python tracemalloc, Node.js heap snapshots | covered | Covers GC, allocations, runtime counters, exceptions, event loops, and runtime-specific trace streams. |
| S-004 | Native C/C++ and systems heap/counter profilers | Valgrind Massif, Valgrind DHAT, heaptrack, Intel VTune, Linux perf | covered | Covers native heap growth, stack/heap split, cache/counter evidence, and high-overhead deep diagnosis. |
| S-005 | Rust-specific benchmarking and profiling | Criterion.rs, cargo-flamegraph, dhat, heaptrack, Linux perf | covered | Keeps the optional Rust/native probe path honest about Rust ecosystem measurement practices. |
| S-006 | Mobile and client-device profilers | Android Studio Profiler, Perfetto, Apple Instruments, Xcode memory and energy tools | covered | Adds CPU, memory, network, graphics, battery, and smoothness evidence for real devices and simulators. |
| S-007 | Browser, UI, and web quality tools | Chrome DevTools, Lighthouse, WebPageTest, SpeedCurve | covered | Adds long tasks, rendering, web vitals, synthetic tests, RUM, and page-level waterfall evidence. |
| S-008 | GPU, ML, and HPC profilers | NVIDIA Nsight Systems, NVIDIA Nsight Compute, Intel VTune | covered | Adds CPU/GPU timelines, CUDA kernels, GPU counters, memory throughput, and accelerator attribution. |
| S-009 | Game engine profilers | Unity Profiler, Unreal Insights, Godot profiler | covered | Adds frame budgets, render/audio/network subsystems, game-thread timing, and engine-specific traces. |
| S-010 | Continuous production profiling | Pyroscope, Datadog Continuous Profiler, Parca, Polar Signals, Elastic Universal Profiling | covered | Adds always-on profile comparison, low-overhead production sampling, and regressions over time. |
| S-011 | APM, RUM, and transaction tracing | Sentry Performance, New Relic transaction traces, SpeedCurve, OpenTelemetry | covered | Connects local profiling to user-visible latency, transactions, spans, waterfalls, and real-user cohorts. |
| S-012 | Data, search, and cache diagnostics | PostgreSQL EXPLAIN, SQL Server Query Store, MySQL EXPLAIN, MongoDB database profiler, Elasticsearch Profile API, Oracle AWR, SQLite EXPLAIN QUERY PLAN, Redis latency diagnostics | covered | Expands data-layer evidence beyond SQL into search, document stores, cache latency, plan history, and workload reports. |
| S-013 | Evidence formats and interoperability | OpenTelemetry profiles, OpenTelemetry semantic conventions, speedscope, flamegraphs, Perfetto trace formats | covered | Keeps evidence portable, correlated, and cheap for agents to hydrate without inventing isolated formats. |

## Capability Matrix

| ID | Capability | Prior art | Signals | Findings | Performance Lab interpretation | Backlog |
| --- | --- | --- | --- | --- | --- | --- |
| C-001 | Benchmark statistics and baselines | hyperfine, BenchmarkDotNet, Criterion.rs, k6, Apache JMeter, Gatling, Locust, Artillery | repeated durations, warmups, variance, outliers, thresholds, ramps, exports | noisy regressions, cold-start cost, unstable measurements, threshold failures, load-shape mismatch | Keep black-box measurements repeatable, compare before/after baselines, and mark moving results inconclusive instead of patch-ready. | B-002, B-003, B-004 |
| C-002 | CPU and wall-time sampling | Linux perf, Windows Performance Toolkit, PerfView, pprof, Pyroscope, Datadog Continuous Profiler, Apple Instruments, bpftrace, BCC, cargo-flamegraph | sampled stacks, wall time, CPU time, flamegraph-compatible frames, method/file/line attribution, kernel/user split | hot functions, inefficient loops, busy waits, expensive synchronous work, unexpected kernel or runtime cost | Start with safe process timing, then promote runtime or native stack sampling only when evidence shows CPU or wall-time attribution is needed. | B-006, B-008, B-009, B-013 |
| C-003 | Memory allocation, heap, and leak analysis | Node.js heap snapshots, Python tracemalloc, pprof heap, Pyroscope memory profiles, Valgrind Massif, Valgrind DHAT, heaptrack, Apple Instruments | heap snapshots, allocation sites, retained objects, object counts, allocation deltas, in-use space, stack/heap split, allocation lifetimes | leaks, growth across phases, allocation hotspots, retained caches, native memory blind spots, excessive temporary allocations | Compare phase-scoped memory evidence before asking for snapshots; treat heap and native memory as separate surfaces with sensitivity controls. | B-004, B-006, B-009, B-013 |
| C-004 | Runtime events, GC, exceptions, and counters | JDK Flight Recorder, dotnet-trace, dotnet-counters, Node.js diagnostics, Android Studio Profiler, Perfetto, Sentry Performance | GC pauses, allocation rate, exception rate, event-loop delay, runtime counters, thread states, device counters, transaction events | GC pressure, exception storms, event-loop stalls, startup/runtime lifecycle problems, device-specific resource drain | Add runtime adapters for counters and event streams where black-box evidence cannot explain a stable symptom. | B-004, B-006, B-013, B-016 |
| C-005 | Contention, locks, blocking, and queueing | JDK Flight Recorder, Pyroscope, Datadog Continuous Profiler, Windows Performance Toolkit, Perfetto, Intel VTune, Unreal Insights, k6 | lock wait, mutex/block duration, thread blocking, scheduler slices, queue depth, latency distribution, frame waits | lock contention, thread starvation, backpressure, queue buildup, head-of-line blocking, frame pacing stalls | Represent contention as a cross-cutting finding family that can come from runtimes, queues, databases, UI/event loops, or engine frame timelines. | B-006, B-013, B-014 |
| C-006 | IO, network, storage, and process resource pressure | Linux perf, Windows Performance Toolkit, JDK Flight Recorder, dotnet-counters, Android Studio Profiler, Perfetto, Redis latency diagnostics | disk IO, socket activity, file descriptors, process tree RSS, CPU load, network latency, command latency, battery or power cost | slow IO, descriptor leaks, chatty integrations, resource saturation, external dependency latency, power-hungry work | Keep resource collection black-box first, then attach platform or integration adapters only when a run points at IO or resource pressure. | B-004, B-009, B-014 |
| C-007 | UI rendering and interaction experience | Chrome DevTools Performance, Lighthouse, WebPageTest, SpeedCurve, Android Studio Profiler, Apple Instruments | long tasks, layout shifts, interaction latency, render/layout/composite time, LCP, INP, CLS, accessibility audits, visual progress, field data | main-thread stalls, rendering churn, slow interaction, layout instability, user-facing quality regressions, lab/field mismatch | Treat UI profiling as an optional adapter lane with bounded scenarios and artifact sensitivity, not a requirement for non-UI targets. | B-004, B-007, B-015, B-018 |
| C-008 | Data-layer plans, estimates, and slow operations | PostgreSQL EXPLAIN, SQL Server Query Store, MySQL EXPLAIN, MongoDB database profiler, Elasticsearch Profile API, Oracle AWR, SQLite EXPLAIN QUERY PLAN, Redis latency diagnostics | query plans, actual vs estimated rows, plan history, runtime stats, slow commands, profile timing, workload reports, cache/pool metrics | missing indexes, bad plans, plan regressions, slow commands, pool starvation, cache misuse, search rewrite/fetch bottlenecks | Add database/cache/queue descriptors that can collect plan and latency evidence without making external services mandatory. | B-014, B-016 |
| C-009 | Load, soak, stress, and reliability behavior | k6, Apache JMeter, Gatling, Locust, Artillery, hyperfine, Lighthouse, continuous profilers | thresholds, percentiles, error rates, ramp patterns, virtual users, soak duration, cleanup failures, process lifecycle events | degradation under load, leaks over time, flaky cleanup, startup regression, reliability failure, capacity cliffs | Model workload shape and cleanup state as first-class evidence so long-run problems become stable findings before repair. | B-003, B-004, B-012, B-017 |
| C-010 | Evidence formats and cross-tool interoperability | OpenTelemetry profiles, OpenTelemetry semantic conventions, speedscope, flamegraphs, Perfetto trace formats, Parca, Elastic Universal Profiling | profile type, frame metadata, resource attributes, span correlation, export formats, tool-compatible artifacts, trace/profile linking | hard-to-correlate evidence, unportable traces, agent context bloat, unsupported import/export, cross-tool blind spots | Prefer bounded, cited artifact records with import/export paths to common profile concepts rather than inventing isolated evidence shapes. | B-011, B-016, B-017, B-020 |
| C-011 | Platform, mobile, game, and GPU timeline attribution | Perfetto, Android Studio Profiler, Apple Instruments, NVIDIA Nsight Systems, NVIDIA Nsight Compute, Unity Profiler, Unreal Insights, Godot profiler, Intel VTune | scheduler tracks, device power, frame budgets, render/audio/network tracks, GPU kernels, memory throughput, hardware counters | dropped frames, CPU/GPU imbalance, battery drain, expensive assets, kernel launch overhead, engine subsystem bottlenecks | Keep these as opt-in adapter lanes that activate only when target capabilities and evidence point below ordinary process/runtime attribution. | B-007, B-008, B-009, B-018, B-019 |
| C-012 | Production, RUM, APM, and transaction correlation | Sentry Performance, New Relic transaction traces, SpeedCurve, WebPageTest, OpenTelemetry profiles, Pyroscope | transaction segments, span waterfalls, RUM web vitals, synthetic-vs-field comparison, service labels, trace-to-profile links | local/field mismatch, slow external calls, cohort-specific regressions, incident-only bottlenecks, missing operational context | Keep remote telemetry optional and consented, but preserve artifact fields that can correlate local runs with production-style evidence later. | B-004, B-012, B-017, B-020 |

## Roadmap Integration

- B-004 should use C-001, C-003, C-004, C-006, C-007, C-009, and C-012 to
  decide which assessment layers can be generated passively from existing
  artifacts.
- B-006, B-008, B-009, and B-013 should use C-002 through C-006 plus C-011 to
  decide when deeper runtime, native, platform, or language-specific probes are
  justified.
- B-007 and B-018 should use C-007 and C-011 to keep UI, mobile, game, and
  platform-hosted profiling optional, scenario bounded, and explicit about
  partial or unavailable targets.
- B-014 should use C-005, C-006, and C-008 to define data, queue, cache, and
  storage adapter evidence before building specific integrations.
- B-016 and B-017 should use the source coverage rows plus C-010 and C-012 to
  report support and findings through evidence-backed matrices and stable
  artifact references.
- B-019 should use C-002, C-003, and C-011 before any low-level binary, ISA,
  assembly, CUDA, or machine-code lane becomes active.
- B-020 should use C-010 and C-012 to keep any hosted telemetry or pack
  distribution path compatible with local artifact evidence and explicit
  consent.

## Adoption Rules

- Start with black-box measurement and passive artifacts.
- Promote runtime-specific, platform-specific, UI, database, or low-level probes
  only when stable evidence says the extra attribution is needed.
- Treat source coverage as prior art, not support. A row marked `covered` means
  the roadmap considered that family, not that Performance Lab already supports
  that profiler or target type.
- Prefer import/export compatibility with common profile concepts over custom
  one-off evidence shapes.
- Treat profiler output as sensitive until the artifact access matrix says it is
  safe to share.
- Do not let profiler integration enable provider execution, source mutation,
  telemetry export, or autonomous repair by default.
