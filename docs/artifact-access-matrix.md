# Artifact Access Matrix

Runner artifacts are local evidence first. Do not upload or share artifacts
unless the artifact catalog marks the item reviewable and a human explicitly
approves the destination.

| Artifact | Share policy | Access rule |
| --- | --- | --- |
| `manifest.json` | review-before-sharing | Run configuration and environment metadata; may include local paths, commands, and args. |
| `summary.json` | review-before-sharing | Machine-readable run summary; may include local paths and target labels. |
| `summary.md` | review-before-sharing | Human-readable run summary; may include local paths and target labels. |
| `samples.jsonl` | review-before-sharing | Process memory samples; may include process labels, PIDs, and local phase names. |
| `steps.jsonl` | review-before-sharing | Workload step markers; may include generated paths, target labels, and bounded errors. |
| `run-events.jsonl` | review-before-sharing | Agent-friendly run lifecycle and progress events derived from local execution. |
| `measurements.jsonl` | review-before-sharing | Operation timing samples used for p50, p95, and p99 speed summaries. |
| `resources.jsonl` | review-before-sharing | Resource counters such as FDs, sockets, CLOSE_WAIT, smaps, and process counts. |
| `native-diagnostics.jsonl` | review-before-sharing | Native diagnostic descriptors, status, and artifact references; review platform/tool status and output paths before sharing. |
| `snapshots.jsonl` | review-before-sharing | Heap snapshot trigger records and file paths; referenced snapshots may contain private data. |
| `evidence.jsonl` | review-before-sharing | Structured evidence records derived from findings; may include local paths and labels. |
| `assessments.json` | review-before-sharing | Optional assessment plan and results for correctness, resources, security, reliability, observability, supply chain, startup, compatibility, accessibility, and agent safety. |
| `diagnosis.json` | review-before-sharing | Shared advisory diagnosis read model for normal and agent mode; may include finding IDs, evidence refs, heuristic IDs, and playbook IDs. |
| `coverage-ledger.json` | review-before-sharing | Optional whole-app coverage ledger with generic source surfaces, non-exhaustive source-surface taxonomy, open capability signals, planned workloads, completed workloads, skipped surfaces, blind spots, drilldown levels, and next probe context. |
| `environment-inventory.json` | review-before-sharing | Optional local execution environment inventory; may include host, Docker, WSL, unavailable platform, resource-control capability, and environment details. |
| `drilldown-plan.json` | review-before-sharing | Optional adaptive finding drilldown plan; may include run paths, target config drafts, workflow IDs, and local attribution requirements. |
| `finding-lineage.json` | review-before-sharing | Optional finding lineage tree linking top-level symptoms to repeat runs, zoom targets, and attribution evidence. |
| `zoom-targets.jsonl` | review-before-sharing | Optional one-level-down target config drafts for stability repeats and zoom measurements; may include commands and local paths. |
| `stability-results.jsonl` | review-before-sharing | Optional repeat-run stability decisions for noisy, stable, and inconclusive findings with local evidence refs. |
| `agent-tasks.jsonl` | review-before-sharing | Bounded repair task records; target runs derive allowed paths and required tests from TargetAppConfig.improvement_scope and may include local paths plus verification commands. |
| `agent-attempts.jsonl` | review-before-sharing | Agent repair attempt outcomes; may include changed-file paths and verification details. |
| `agent-patch-rejections.jsonl` | review-before-sharing | Patch rejection and rollback audit trail for non-accepted agent attempts; may include local paths, changed files, and rollback instructions. |
| `agent-rollbacks.jsonl` | review-before-sharing | Rollback instructions and review-triggered rollback audit rows for agent attempts; may include local paths, changed files, and reviewer-provided reasons. |
| `agent-adapter-support.json` | review-before-sharing | Generated provider adapter readiness/support state; may include local adapter identities and limitations. |
| `agent-adapter-scorecard.json` | review-before-sharing | Golden-corpus provider adapter scorecard with local attempt outcomes, changed-file scope, rollback status, runtime, and cost summaries. |
| `agent-reviews.jsonl` | review-before-sharing | Human review decisions for agent attempts; may include reviewer identifiers and decision reasons. |
| `model-evaluations.jsonl` | review-before-sharing | Model evaluation reports, comparison gates, and calibration results for heuristic/playbook packs. |
| `cdp-metrics.jsonl` | review-before-sharing | Opt-in Chrome DevTools Protocol renderer heap, DOM, and timing metrics. |
| `runtime-trace-plan.json` | review-before-sharing | Optional runtime trace execution plan with selected surface, target command metadata, active black-box methods, causal drilldown packs, symptom expansion, and planned runtime or platform adapters. |
| `runtime-trace-spans.jsonl` | review-before-sharing | Optional runtime trace span timing rows for CLI, startup, server, TUI, IPC, artifact IO, and agent-loop workloads. |
| `runtime-trace-events.jsonl` | review-before-sharing | Optional runtime trace events such as process starts, command completions, HTTP probe results, and artifact scan summaries. |
| `runtime-trace-metrics.jsonl` | review-before-sharing | Optional runtime trace metrics such as exit codes, stdout/stderr volume, artifact read volume, process IDs, and local probe status. |
| `ui-trace-plan.json` | review-before-sharing | Optional UI trace execution plan with control surface, trace levels, scenarios, target endpoint metadata, and status. |
| `ui-targets.jsonl` | review-before-sharing | Optional discovered UI runtime targets; may include renderer titles, URLs, and local target IDs. |
| `ui-scenarios.jsonl` | review-before-sharing | Optional safe UI scenario outcomes and durations for discover, idle, scroll, click, input, and future interactions. |
| `ui-trace-events.jsonl` | review-before-sharing | Optional UI trace events from local control adapters; may include bounded DOM counts, viewport data, and renderer performance metrics. |
| `process-logs` | do-not-share-by-default | Target stdout/stderr logs; may contain prompts, source snippets, secrets, and local paths. |
| `native-diagnostics` | do-not-share-by-default | Native diagnostic files; may include process maps, command output, paths, and memory details. |
| `heap-snapshots` | do-not-share-by-default | Heap snapshot directory; may contain source, prompts, secrets, and session data. |

Agent and UI read surfaces should filter out `do-not-share-by-default` artifacts
unless a future explicit consent flow names the artifact class and destination.
