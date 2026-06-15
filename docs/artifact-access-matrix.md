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
| `native-diagnostics.jsonl` | review-before-sharing | Native diagnostic status and artifact references; review tool output paths before sharing. |
| `snapshots.jsonl` | review-before-sharing | Heap snapshot trigger records and file paths; referenced snapshots may contain private data. |
| `evidence.jsonl` | review-before-sharing | Structured evidence records derived from findings; may include local paths and labels. |
| `assessments.json` | review-before-sharing | Optional assessment plan and results for correctness, resources, security, reliability, observability, supply chain, startup, compatibility, accessibility, and agent safety. |
| `diagnosis.json` | review-before-sharing | Shared advisory diagnosis read model for normal and agent mode; may include finding IDs, evidence refs, heuristic IDs, and playbook IDs. |
| `coverage-ledger.json` | review-before-sharing | Optional whole-app coverage ledger with planned workloads, completed workloads, skipped surfaces, blind spots, and next probe context. |
| `agent-tasks.jsonl` | review-before-sharing | Bounded repair task records; target runs derive allowed paths and required tests from TargetAppConfig.improvement_scope and may include local paths plus verification commands. |
| `agent-attempts.jsonl` | review-before-sharing | Agent repair attempt outcomes; may include changed-file paths and verification details. |
| `agent-patch-rejections.jsonl` | review-before-sharing | Patch rejection and rollback audit trail for non-accepted agent attempts; may include local paths, changed files, and rollback instructions. |
| `agent-rollbacks.jsonl` | review-before-sharing | Rollback instructions and review-triggered rollback audit rows for agent attempts; may include local paths, changed files, and reviewer-provided reasons. |
| `agent-adapter-support.json` | review-before-sharing | Generated provider adapter readiness/support state; may include local adapter identities and limitations. |
| `agent-adapter-scorecard.json` | review-before-sharing | Golden-corpus provider adapter scorecard with local attempt outcomes, changed-file scope, rollback status, runtime, and cost summaries. |
| `agent-reviews.jsonl` | review-before-sharing | Human review decisions for agent attempts; may include reviewer identifiers and decision reasons. |
| `model-evaluations.jsonl` | review-before-sharing | Model evaluation reports, comparison gates, and calibration results for heuristic/playbook packs. |
| `cdp-metrics.jsonl` | review-before-sharing | Opt-in Chrome DevTools Protocol renderer heap, DOM, and timing metrics. |
| `process-logs` | do-not-share-by-default | Target stdout/stderr logs; may contain prompts, source snippets, secrets, and local paths. |
| `native-diagnostics` | do-not-share-by-default | Native diagnostic files; may include process maps, command output, paths, and memory details. |
| `heap-snapshots` | do-not-share-by-default | Heap snapshot directory; may contain source, prompts, secrets, and session data. |

Agent and UI read surfaces should filter out `do-not-share-by-default` artifacts
unless a future explicit consent flow names the artifact class and destination.
