# Memory Harness

Local diagnostic harness for reproducing opencode memory growth with generated data only.

This is intentionally a thin Steve Smith / Ardalis-style Clean Architecture shape:

- `core`: run models and ports
- `use-cases`: experiment orchestration
- `infrastructure`: Bun, OS process, filesystem, and HTTP adapters
- `workloads`: isolated leak hypotheses
- `cli`: composition root

Start with local runs and share the generated `summary.md`, `manifest.json`, and telemetry. Do not upload heap snapshots from real work repos.

## Run

From this repository, the standalone runner entrypoint is:

```bash
bun run --cwd packages/runner memory:harness -- --workload electron-pressure --mode combined --desktop-command <app-command>
```

With Bun's script argument forwarding, this also works without the separator:

```bash
bun run --cwd packages/runner memory:harness --workload electron-pressure --mode combined --desktop-command <app-command>
```

Target app environments are explicit and reproducible by default. The default `--target-env-policy allowlist` passes a small command-runtime allowlist, explicit `--target-env KEY=VALUE` pairs, and harness-required variables; it does not forward the user's full environment. Use `--target-env-policy explicit` to pass only explicit and harness-required variables, or `--target-env-policy inherit` when a target intentionally needs the full parent environment. Add extra allowlist keys with repeated `--target-env-allow NAME`.

Resource profiles make native versus constrained runs explicit in the run config:

- `--resource-profile native-host`: current machine baseline with no artificial limits
- `--resource-profile low-spec-2c-8gb`: 2 CPU and 8192 MB target
- `--resource-profile tight-memory-2c-4gb`: 2 CPU and 4096 MB target
- `--resource-profile cpu-bound-2c-4x`: 2 CPU target plus 4x slowdown hint for CPU-bound probes
- `--resource-profile ui-cpu-4x`: 4x browser/Electron renderer CPU slowdown when CDP is available
- `--resource-profile large-workspace`: larger synthetic workspace inputs for scan, diff, watcher, and storage pressure

Use `--limit-cpus <n>`, `--limit-memory-mb <mb>`, and `--cpu-throttle <factor>` to override a selected profile for a single run. Docker Linux harness runs can apply `--cpus` and `--memory` as hard run-scoped limits. WSL2 CPU and memory settings are global `.wslconfig` settings that require a WSL restart, so the agent inventory reports them as global rather than run-scoped. Browser and Electron UI CPU slowdown is applied through Chrome DevTools Protocol CPU throttling when a local CDP endpoint is available. The profile setup follows the primary platform docs for Docker resource constraints, Microsoft WSL advanced settings, and CDP `Emulation.setCPUThrottlingRate`.

From `packages/opencode`:

```bash
bun run memory:harness -- --workload diff-snapshot --steps 20
```

Choose the measurement mode explicitly when comparing runs:

- `--mode memory`: RSS/process-tree sampling only
- `--mode speed`: workload measurements only
- `--mode combined`: both memory and speed telemetry

Use `--cache-mode incremental` to reuse an exact prior run when the compatibility key matches the workload, subject metadata, platform, and stable config. The default `--cache-mode off` preserves current behavior, and `--cache-mode full` refreshes the stored baseline after a complete run. Use `--cache-mode regression` to compare the current run against the stored baseline without refreshing that known-good baseline.

For CI-style gating, add `--ci-regression warn` or `--ci-regression fail` to evaluate the run's `baseline_comparison` after execution. `warn` prints gate reasons and exits `0`; `fail` exits `3` when a run regresses or lacks a usable baseline comparison. Leave it unset, or pass `--ci-regression off`, for normal local runs.

Use `--force-gc` with workloads that support harness GC phase markers, such as `file-content-slices`, to request a server-side `Bun.gc(true)` before the post-phase sample.

For long file-content stress runs, use `--slice-variant <name>` to run only selected variants and `--sample-every-steps <n>` to force phase samples every N passes plus the final pass. The MCP/LSP workload also accepts `--slice-variant` to split the broad scenario into fresh-server phases. Omitting slice flags keeps each workload's default behavior.

For repeatable multi-run proof ladders, use `--suite <name>`. The first suite is `ring1-file-ladder`; it expands to the focused old/new production file-content variants at `steps=50` and `steps=100`, `workspace-count=12`, `file-size-kb=128`, and repeats each setting with `--suite-repeat`.

Snapshot capture is opt-in:

- `--snapshot never`: default; collect telemetry but do not write heap snapshots
- `--snapshot opencode-auto`: set `OPENCODE_AUTO_HEAP_SNAPSHOT=1` for server workloads
- `--snapshot on-threshold`: enable a harness-only authenticated snapshot endpoint and trigger it when process-tree RSS crosses `--snapshot-rss-mb` or grows by `--snapshot-growth-mb` after `--snapshot-min-age-ms`
- `--snapshot-timeout-ms`: bound an individual threshold snapshot request so sampling can continue even if heap capture stalls

Example threshold run:

```bash
bun run memory:harness -- --workload serve-sse --mode combined --snapshot on-threshold --snapshot-rss-mb 2048
```

Native diagnostics are also opt-in:

- `--native-diagnostics off`: default; no native tool probing or artifact capture
- `--native-diagnostics auto`: capture built-in native artifacts where supported
- `--native-tool <tool>`: request an external tool such as `pmap`, `heaptrack`, or `perf`
- `--native-acquire never`: default; report missing tools but do not try to install/acquire them
- `--native-acquire missing --native-acquire-command "<command>"`: run an explicit command when a requested tool is missing, then probe again

Use `{tool}` inside the acquire command to substitute the missing tool name:

```bash
bun run memory:harness -- --workload mcp-lsp-multiplier --mode combined --native-diagnostics auto --native-tool heaptrack --native-acquire missing --native-acquire-command "sudo -n apt-get install -y {tool}"
```

CDP renderer metrics are opt-in for Electron targets that expose a Chrome DevTools Protocol endpoint:

- `--cdp-metrics`: enable CDP collection for sample phase boundaries
- `--cdp-endpoint <url>`: HTTP endpoint such as `http://127.0.0.1:9222`
- `--cdp-timeout-ms <ms>`: bound CDP command collection

When enabled, renderer heap, DOM, and timing metrics are written to `cdp-metrics.jsonl`. CDP connection failures are recorded as bounded artifact rows instead of failing generic runs.

UI trace runs launch the declared app command and, when a local CDP endpoint is available, drive safe renderer scenarios:

- `--workload ui-trace`: run the executable UI trace workload
- `--ui-trace-control electron-cdp|browser-cdp`: choose the local control adapter; `auto` falls back from CDP to a skipped plan when no endpoint is declared
- `--ui-trace-level smoke|interaction|hot-path`: select trace depth
- `--ui-trace-scenario discover|idle|scroll|click|input`: select safe scenarios
- `--ui-trace-scenario-budget-ms <ms>`: bound each scenario

UI trace writes `ui-trace-plan.json`, `ui-targets.jsonl`, `ui-scenarios.jsonl`, and `ui-trace-events.jsonl`. With `--cdp-metrics`, renderer heap and DOM growth become normal findings and agent tasks.

Runtime trace workloads cover non-UI surfaces with the same artifact and finding loop:

- `--workload cli-trace`: command timing, exit status, and stdout/stderr volume
- `--workload startup-trace`: cold-start boundary timing with process-tree sampling
- `--workload server-trace`: local service startup, soak sampling, and best-effort loopback HTTP probe
- `--workload tui-trace`: terminal process startup/soak, with PTY frame capture reserved for a deeper adapter
- `--workload ipc-trace`: protocol or message-loop process timing with future roundtrip adapters
- `--workload io-artifact-trace`: local artifact/source scan timing and read volume
- `--workload agent-loop-trace`: agent command timing with future tool-loop/context-growth adapters

Runtime trace writes `runtime-trace-plan.json`, `runtime-trace-spans.jsonl`, `runtime-trace-events.jsonl`, and `runtime-trace-metrics.jsonl`. Slow spans and failed or incomplete traces become normal findings and agent tasks.

Runtime traces can also carry causal drilldown packs through repeated `--runtime-trace-pack <id>` and `--runtime-trace-symptom <symptom>` flags. When no pack is specified, each runtime surface selects conservative defaults; when symptoms are specified, the planner expands them into neighboring probes and lower-level probes so a run can distinguish the loud symptom from the likely source. Supported packs are:

- `process-tree`: child process counts, duplicate command prefixes, orphan cleanup, and per-child RSS/CPU for MCP, sidecar, and process explosion symptoms
- `session-growth`: message/part counts, prompt-history size, heap snapshot thresholds, prompt conversion, and summary generation for long-session memory growth
- `sse-event-backpressure`: active streams, disconnect cleanup, slow consumers, queue depth, listener count, and socket state for SSE or event-stream growth
- `large-repo-io-snapshot`: file scan scope, watcher event rate, git snapshot subprocesses, diff size, and event-loop delay for large repo lag
- `renderer-ui-streaming`: CDP tracing, renderer heap, DOM growth, layout work, long tasks, streaming deltas, syntax highlighting, and source-map attribution for UI freezes
- `tui-input-render`: PTY frame capture, keypress-to-visible-output, Enter-to-message-render, server acknowledgment, repaint cadence, and TUI session-switch growth
- `startup-import`: cold/warm start repeats, completion probes, import timing, sync child process detection, and skill discovery scans
- `sqlite-storage`: DB/store size, per-query timing, `EXPLAIN QUERY PLAN`, mmap/cache pragmas, full scans, and write bursts
- `ui-renderer-trace`: browser/Electron performance timelines, INP-style interaction latency, long-task attribution, layout/paint/composite splits, framework render marks, worker timing, and source-map attribution
- `memory-forensics`: heap snapshots, allocation sampling, retainer paths, GC correlation, heap-vs-RSS splits, process-role memory splits, and native private-dirty attribution
- `cpu-profile`: V8/Chromium CPU profiles, flamegraph attribution, async stack correlation, source-map function attribution, profile diffs, and CPU-throttled repeats
- `server-cli-runtime`: event-loop delay histograms, async span correlation, subprocess timing, filesystem/cache timing, IPC/message volume, and route or command phase splits
- `build-tooling-trace`: TypeScript traces/extended diagnostics, lint rule timing, bundler metafiles, generated artifact inclusion checks, package slices, and clean-vs-warm cache repeats
- `platform-profiler`: Windows ETW, Linux perf, `/proc` smaps rollups, cgroup/container metrics, WSL2-vs-host comparisons, CPU-core profiles, and memory-limit repeats

The pack catalog is based on current OpenCode open issue patterns plus primary references: OpenTelemetry process/runtime metrics, Node/Bun performance timing and trace events, Node inspector and diagnostics channel APIs, Chrome DevTools Protocol tracing, Chrome performance and heap snapshot workflows, Web Vitals INP, React profiling, TypeScript performance tracing, bundler metafiles, WHATWG/MDN server-sent events, SQLite query-plan/PRAGMA documentation, Windows ETW, Linux perf, and Linux `/proc` memory accounting. The catalog is plan-first: deeper adapters such as PTY frame capture, Node trace-event ingestion, OpenTelemetry import, heap/profile collection, or native profilers remain explicit follow-up probes unless the current workload can collect them locally.

Whole-app campaign planning supports `performance_focus: "runtime-app"` when the objective is application runtime speed and memory rather than CI/tooling speed. In that mode, standalone `lint`, `typecheck`, `build`, `test`, `verify`, and packaging scripts are retained as guard-only context and do not become target measurements. Build-tooling probes still attach to runtime app workflows when build or bundle work happens during startup, such as Vite or Electron dev-server compilation.

Electron process role attribution is automatic when the process tree exposes reliable Electron/Chromium command-line evidence. Descendants without reliable evidence stay `unknown`. Use repeated `--electron-sidecar-command <command>` for known non-Electron helper executables that should be attributed as sidecars.

Useful workloads:

- `acp-mcp-lifecycle`: starts fresh `opencode serve` phases and drives repeated ACP lifecycle steps against that server to compare a retained MCP control (`session/cancel`) with the fixed `session/close` cleanup path; `directory-cache-cardinality` stresses ACP sessions across many workspace directories without MCP payload
- `desktop-webkit`: starts the repo-local desktop wrapper when available, or a configured desktop host command, and samples the desktop process tree
- `diff-snapshot`: generated files plus repeated edits and diffs
- `electron-pressure`: generic desktop/Electron startup, warmup, and soak pressure loop using `--desktop-command`/`--desktop-arg` or the repo-local Electron dev wrapper; process-tree samples include Electron role summaries when reliable command-line evidence is present
- `file-content-slices`: starts a fresh `opencode serve` phase for each file-content variant: read and discard bytes, decode and discard text, core filesystem read with small JSON, core filesystem read with raw JSON, same-size synthetic JSON, same-size synthetic text, file raw JSON, file text/plain, and the production `/file/content` JSON route
- `file-read-repeat`: starts `opencode serve` and repeatedly reads generated files through `/file/content` across one or more workspaces
- `file-route-slices`: starts a fresh `opencode serve` phase for adjacent file API routes: `/file`, `/find/file`, `/find`, and `/file/status`
- `file-status-repeat`: starts `opencode serve` and repeatedly calls `/file/status` across one or more workspaces to isolate workspace routing without reading file contents
- `metadata-route-slices`: starts fresh `opencode serve` phases for location-scoped metadata routes such as `/agent`, `/command`, `/skill`, `/lsp`, `/formatter`, `/provider`, `/experimental/tool`, and `/experimental/resource`, then disposes each workspace instance
- `mcp-lsp-multiplier`: creates multiple generated workspaces, protocol-speaking local MCP/LSP fixtures, connects MCP servers, and runs LSP diagnostics across workspaces. With `--slice-variant`, supported diagnostic slices are `full`, `server-idle`, `mcp-status`, `mcp-profile`, `mcp-stubborn`, `mcp-only`, `workspace-bootstrap`, `file-read`, `lsp-status`, `lsp-diagnostics`, and `lsp-diagnostics-cardinality`.
- `opencode-run-rss`: starts an isolated local fake LLM and repeatedly runs the opencode CLI `run` command so RSS can be sampled around short CLI invocations without calling a real model provider
- `pty-lifecycle`: starts fresh `opencode serve` phases for PTY route lifecycle slices such as shell discovery, list, create/get/remove, create/dispose cleanup, websocket abrupt-close, and proxy churn across workspaces
- `shell-output-control`: large shell output control workload
- `serve-sse`: starts `opencode serve`, opens stalled `/event` clients, and records memory
- `long-session`: starts `opencode serve` and creates synthetic sessions without prompting an LLM
- `session-location-slices`: starts fresh `opencode serve` phases for session list/status, create/read/message, no-reply prompt admission, prompt_async admission, and explicit disposal
- `session-resume`: seeds sessions, restarts `opencode serve`, and repeatedly reloads session/message state
- `sse-close-wait`: opens stalled SSE clients, creates activity, aborts clients, and samples socket state
- `sync-event-slices`: starts fresh `opencode serve` phases for sync replay, sync history JSON materialization, SSE backlog, local SSE fanout/close, and global SSE fanout/close behavior
- `ui-trace`: launches a declared UI target command, attaches to a local browser/Electron CDP endpoint when configured, runs bounded discover/idle/scroll/click/input scenarios, and records renderer trace artifacts plus CDP-backed heap/DOM findings
- `cli-trace`, `startup-trace`, `server-trace`, `tui-trace`, `ipc-trace`, `io-artifact-trace`, `agent-loop-trace`: generic runtime trace family for command, startup, service, terminal, protocol, artifact IO, and agent-loop surfaces
- `webkit-gtk-smoke`: on Linux/WSLg, launches a generated GTK/WebKit2 smoke window and samples the WebKitGTK process tree; if GI/WebKitGTK packages are missing it records an install hint instead of failing

Outputs are written under `tmp/memory-harness/<run-id>` by default:

- `manifest.json`
- `summary.json`
- `samples.jsonl`
- `resources.jsonl`
- `native-diagnostics.jsonl`
- `steps.jsonl`
- `measurements.jsonl`
- `snapshots.jsonl`
- `evidence.jsonl`
- `agent-tasks.jsonl`
- `agent-attempts.jsonl`
- `agent-patch-rejections.jsonl` when agent patch/source-control policy rejects an attempt
- `agent-rollbacks.jsonl` when rejected or human-rejected attempts need rollback audit context
- `model-evaluations.jsonl`
- `cdp-metrics.jsonl` when CDP metrics are enabled
- `runtime-trace-plan.json`, `runtime-trace-spans.jsonl`, `runtime-trace-events.jsonl`, and `runtime-trace-metrics.jsonl` when a non-UI trace workload runs
- `ui-trace-plan.json`, `ui-targets.jsonl`, `ui-scenarios.jsonl`, and `ui-trace-events.jsonl` when `ui-trace` runs
- `summary.md`
- `process-logs/` for workloads that start `opencode serve`
- `native-diagnostics/` when native diagnostics are enabled
- `heap-snapshots/` when threshold snapshots are enabled and triggered
- `baseline-cache/` when cache modes are enabled
- `repo/`

`summary.json` and `summary.md` include diagnostic findings for repeatable symptoms such as RSS growth, FD/socket growth, CLOSE_WAIT sockets, slow runtime trace spans, high event-loop delay, incomplete trace runs, slow UI scenarios, renderer heap/DOM growth, child native private-dirty growth, and unavailable native tools. Runs also emit structured `evidence.jsonl`, bounded `agent-tasks.jsonl`, provider-tagged `agent-attempts.jsonl`, optional `agent-patch-rejections.jsonl`, optional `agent-rollbacks.jsonl`, optional `cdp-metrics.jsonl`, optional runtime/UI trace artifacts, and `model-evaluations.jsonl` when model evaluation artifacts are recorded. Treat findings as triage pointers: keep the raw JSONL telemetry with the summary so the signal is reproducible and fixable. Workloads can mark post-warmup memory and resource baselines; growth findings then compare from those markers forward so startup allocation is separated from ongoing retention.

## Diagnostic Slices

Use one narrow workload first, then repeat the same command across versions or platforms:

- Desktop wrapper retention: use `--workload desktop-webkit --mode combined --duration-ms 60000 --native-diagnostics auto`. In this repo the workload runs `packages/desktop/scripts/predev.ts`, starts the local `electron-vite dev` wrapper directly, isolates desktop state with `OPENCODE_TEST_ONBOARDING=1`, and records `desktop-webkit.warmup.complete` as the resource baseline. Use `--desktop-command <app-command>` plus `--desktop-arg` only for installed builds or non-repo wrappers.
- Generic Electron pressure: use `--workload electron-pressure --mode combined --duration-ms 60000 --desktop-command <app-command>` to run the same startup, warmup, and soak pressure loop with additive `electron-pressure.*` labels. Add `--cdp-metrics --cdp-endpoint http://127.0.0.1:9222` when the target exposes a local debugging endpoint.
- UI renderer trace: use `--workload ui-trace --mode combined --duration-ms 60000 --desktop-command <app-command> --cdp-metrics --cdp-endpoint http://127.0.0.1:9222 --ui-trace-control electron-cdp` to discover renderer targets, run safe discover/idle/scroll/click/input scenarios, and turn renderer heap or DOM growth into normal findings for drilldown.
- Generic runtime traces: use `--workload cli-trace|startup-trace|server-trace|tui-trace|ipc-trace|io-artifact-trace|agent-loop-trace --mode combined --desktop-command <app-command>` to produce shared runtime trace spans, events, metrics, and speed findings for non-UI surfaces.
- WebKitGTK smoke target: use `--workload webkit-gtk-smoke --mode combined --duration-ms 60000 --native-diagnostics auto` under Linux/WSLg. On Ubuntu/WSL, the target needs `python3-gi`, `gir1.2-gtk-3.0`, and `gir1.2-webkit2-4.1`. This workload records `webkit-gtk-smoke.warmup.complete` as the resource baseline, so startup FD/process growth does not mask continued WebKit retention.
- File content route isolation: use `--workload file-read-repeat --workspace-count 1 --steps 60` and compare it with `--workspace-count 6 --steps 10` to separate repeated reads from multi-workspace fan-out.
- Workspace routing isolation: compare `file-read-repeat` with `file-status-repeat` using the same workspace and step counts. Status calls exercise the same workspace routing middleware but do not read file contents.
- File content phase isolation: use `--workload file-content-slices --mode combined --workspace-count 6 --steps 10 --duration-ms 0 --force-gc` to compare fresh-server phases for file IO, decode, core filesystem read, raw JSON serialization, text transport, and the production typed route. Each phase is labeled `opencode-serve-<variant>` in `summary.json`. For deeper Ring 1 stress, focus the important comparison set with repeated `--slice-variant` flags, for example `production-filesystem-discard`, `production-json-typed`, `production-json-raw`, `production-new-filesystem-discard`, `production-new-json-typed`, `production-new-json-raw`, and `production-json`.
- File content Ring 1 ladder: use `--suite ring1-file-ladder --suite-repeat 3 --cache-mode full` to run fresh measured executions for the focused `steps=50/100`, `workspace-count=12`, `file-size-kb=128` ladder while refreshing the stored comparison artifacts. Use `--cache-mode incremental` only when intentionally reusing exact prior runs. The suite assigns deterministic `version-label` values and increments the port per case.
- Adjacent file route isolation: use `--workload file-route-slices --mode combined --workspace-count 6 --steps 10 --duration-ms 0 --force-gc` to compare `/file`, `/find/file`, `/find`, and `/file/status` with the same generated workspaces and fresh-server phase boundaries.
- Metadata route isolation: use `--workload metadata-route-slices --mode combined --workspace-count 8 --steps 10 --duration-ms 0 --force-gc` to compare location-scoped route families and verify explicit `/instance/dispose` plus GC leaves the server near its post-dispose baseline. Use `--slice-variant agent`, `command`, `skill`, `lsp`, `formatter`, `provider`, `provider-auth`, `experimental-tool-ids`, `experimental-tool`, or `experimental-resource` for narrower attribution.
- PTY lifecycle isolation: use `--workload pty-lifecycle --mode combined --workspace-count 4 --steps 5 --duration-ms 0 --force-gc` to compare `/pty/shells`, `/pty`, create/get/remove, create-then-dispose cleanup, websocket abrupt-close, and proxy churn. Use `--slice-variant pty-shells`, `pty-list`, `pty-create-remove`, `pty-dispose`, `pty-websocket-abrupt-close`, or `pty-proxy-churn` for narrower attribution.
- ACP MCP lifecycle before/after: use `--workload acp-mcp-lifecycle --mode combined --steps 10 --mcp-count 2 --mcp-tool-count 10 --mcp-tool-payload-kb 1 --mcp-child-heap-mb 16 --duration-ms 0 --force-gc` to compare a retained control phase against the fixed ACP `session/close` path. The retained control uses `session/cancel` because old `session/close` aborted backing work but did not remove ACP-owned dynamic MCP servers. Compare `opencode-serve-acp-before-control` with `opencode-serve-acp-after-close` in `summary.json` and `samples.jsonl`; repeated labels in `measurements.jsonl` aggregate lifecycle p50/p95/p99 in `summary.speed`. Use `--slice-variant directory-cache-cardinality --workspace-count 12 --steps 20 --force-gc` to isolate ACP directory/session cache cardinality without MCP child payload.
- Session location isolation: use `--workload session-location-slices --mode combined --workspace-count 4 --steps 10 --duration-ms 0 --force-gc` to compare session list/status, create/read/message, no-reply prompt admission, prompt_async admission, and create/dispose behavior. Use `--slice-variant session-list`, `session-create-read`, `prompt-no-reply`, `prompt-async-no-reply`, or `session-dispose` for narrower attribution.
- MCP/LSP multiplication: use `--workload mcp-lsp-multiplier --workspace-count 8 --mcp-count 4` to stress project fan-out, local MCP clients/processes, file reads, and LSP startup/diagnostics. The default workload runs those phases in order and forces `run.sample` checkpoints after each phase. For sharper attribution, repeat `--slice-variant` with `server-idle`, `mcp-status`, `mcp-profile`, `mcp-stubborn`, `mcp-only`, `workspace-bootstrap`, `file-read`, `lsp-status`, `lsp-diagnostics`, and `lsp-diagnostics-cardinality`; each selected slice starts a fresh server and appears as `opencode-serve-<slice>` in `summary.json`. Use `server-idle` to capture baseline serve memory, `mcp-status` to measure first `/mcp` status warmup without explicit reconnect calls, `mcp-profile` to measure MCP autoload cost, disconnect cleanup, and root versus child RSS, `mcp-stubborn` to exercise local MCP children that ignore graceful shutdown, and `lsp-diagnostics-cardinality` to repeat diagnostics across generated file cardinality.
- CLI run RSS: use `--workload opencode-run-rss --mode combined --steps 20 --duration-ms 0` to launch an isolated fake provider and repeatedly sample real `opencode run --format json` subprocesses. This is the process-level RSS companion to focused `opencode run` unit tests.
- MCP server cost shape: use `mcp-profile` with `--mcp-tool-count`, `--mcp-tool-payload-kb`, and `--mcp-child-heap-mb` to distinguish large tool definition retention in the opencode root process from intentionally large local MCP child processes. Child heap should appear in `peak_child_rss_bytes`; tool definition growth should mostly affect `peak_root_rss_bytes`.
- Long-lived resume: use `--workload session-resume --steps 200 --duration-ms 300000` for a seeded restart/resume projection test, or `long-session` for steady session creation.
- Socket and FD leaks: on Linux/WSL, inspect `resources.jsonl` for `fd_count`, `socket_count`, `tcp_established`, and `tcp_close_wait`. Root and child splits are also recorded, for example `root_fd_count` and `child_fd_count`.
- Sync and SSE event pressure: use `--workload sync-event-slices --mode combined --workspace-count 4 --file-count 100 --steps 5 --stalled-clients 8 --duration-ms 0 --force-gc` to compare replay-only, `/sync/history` materialization, SSE backlog, local fanout/close, and `/global/event` fanout/close behavior. Use `--slice-variant sync-replay-discard`, `sync-history-json`, `sse-backlog`, `sse-fanout-close`, or `global-sse-fanout-close` for narrower attribution.
- Native bmalloc/JSC retention symptoms: compare `samples.jsonl` process-tree RSS with Linux `resources.jsonl` fields such as `smaps_rss_bytes`, `smaps_pss_bytes`, `smaps_private_dirty_bytes`, and `smaps_anonymous_bytes`. Child splits such as `child_smaps_private_dirty_bytes` help identify retention in MCP/LSP/WebKit descendants. Use `--native-diagnostics auto` to also write `/proc/<pid>/status`, `maps`, `smaps_rollup`, and external tool output such as `pmap -x` when available.

Useful broad run:

```bash
bun run memory:harness -- --workload mcp-lsp-multiplier --mode combined --workspace-count 8 --mcp-count 4 --steps 20 --duration-ms 60000 --snapshot on-threshold --snapshot-growth-mb 512
```

Useful MCP/LSP slice run:

```bash
bun run memory:harness -- --workload mcp-lsp-multiplier --mode combined --workspace-count 8 --mcp-count 4 --duration-ms 60000 --force-gc --slice-variant server-idle --slice-variant mcp-status --slice-variant mcp-profile --slice-variant mcp-only --slice-variant workspace-bootstrap --slice-variant file-read --slice-variant lsp-status --slice-variant lsp-diagnostics
```

Useful MCP server cost run:

```bash
bun run memory:harness -- --workload mcp-lsp-multiplier --mode combined --workspace-count 0 --mcp-count 4 --mcp-tool-count 50 --mcp-tool-payload-kb 4 --mcp-child-heap-mb 32 --duration-ms 60000 --force-gc --slice-variant mcp-profile
```

## Version and Platform Matrix

Each `manifest.json` records `subject` metadata: package version, git branch/head/describe, `opencode --version` output, and the command used for the run. Add `--version-label` to make comparisons easier:

```bash
bun run memory:harness -- --version-label windows-dev --workload serve-sse --mode combined
```

To compare other versions or application builds, point the harness at the exact command under test:

```bash
bun run memory:harness -- --version-label release-0.9.0 --opencode-command opencode --workload session-resume --mode combined
```

Run the same workload/options on Windows, WSL/Linux, macOS, or against a desktop wrapper and compare `summary.json`, `manifest.json`, `samples.jsonl`, and `resources.jsonl`. Identical generated repo inputs plus explicit subject metadata make cross-version and cross-application results reproducible enough to bisect.

For a Linux container target from a non-Linux host, run `bun run memory:harness:linux-container -- <normal harness args>`. This launches the whole harness inside the Docker Linux container, so process IDs, `/proc` resources, native diagnostics, and manifest system metadata come from the Linux target runtime instead of the host wrapper. The default image is `oven/bun:1.3.14`; pass `--image <image>` before `--` to override it.

## Notes

- The process-tree sampler records RSS or working set for the target process plus children where possible. That is deliberate because Bun/JSC memory can diverge from `process.memoryUsage()`, and server workloads can move work into child processes.
- Linux runs also collect root plus descendant `/proc` resource telemetry into `resources.jsonl`; non-Linux runs write an unavailable source record so summaries remain structurally comparable.
- Native tool acquisition is explicit. The harness only runs `--native-acquire-command` when `--native-acquire missing` is set, and missing/acquisition failures are recorded in `native-diagnostics.jsonl` instead of failing the workload.
- Memory sampling is non-overlapping. If an OS process-tree snapshot is slow, interval ticks join the in-flight sample instead of launching more sampler processes.
- Heap snapshots can freeze the target process and may contain private source/session data. Keep snapshot capture disabled for routine runs, and review artifacts before sharing them.
- Workloads should stay narrow. If one produces a repeatable signal, promote only that mechanism into a focused issue comment, regression test, or PR.
