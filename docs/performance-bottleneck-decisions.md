# Performance Bottleneck Decisions

Performance Lab should use measurements to decide when architecture gets more
complex. A p50, p95, or p99 regression can justify batching, caching, a read
store, materialized view, or BFF-style composition, but the decision must be
recorded before the coupling is introduced.

## Decision Rule

If a module adds `cross_module_reads` to `module.json`, each entry must include
measured evidence with:

- metric name
- before value
- after value
- local source artifact
- reason for the chosen strategy

This keeps performance-oriented coupling tied to measured evidence instead of
speculation.

## Signals

| Signal | Meaning | Default action |
| --- | --- | --- |
| `p50` regression | Typical run is slower or larger. | Check the hot path before adding cache or batching. |
| `p95` regression | Most users/runs are acceptable, but tails are getting expensive. | Add a focused workload or artifact evidence row before refactoring. |
| `p99` regression | Worst-case behavior is driving risk. | Prefer reducing work or bounding fanout before raising budgets. |
| `missing-budget` | A measured workflow has no accepted threshold. | Add a threshold or explicitly defer the release claim. |
| `cross-module-read-pressure` | A caller repeatedly reads another module for one workflow. | Add `cross_module_reads` evidence before introducing shared read models. |

## Current Architecture Decisions

| Area | Current decision | Evidence requirement before change |
| --- | --- | --- |
| Baseline cache reuse | Keep cache policy module-owned and accessed through PublicAPI. | Add p50/p95/p99 or cache-hit evidence before moving cache state elsewhere. |
| Runner API artifact reads | Keep artifact listing and report export in `runner-api`. | Add `cross_module_reads` in `module.json` before creating aggregate read models. |
| Agent tool contract | Keep tools local-only and artifact-filtered. | Add measured request/response byte evidence before compressing or widening tools. |
| Opencode probe workloads | Keep probe-specific fanout in probe modules. | Add workload evidence before adding shared batching across probe modules. |

Do not raise a performance budget without a decision. A green budget means the
current evidence is acceptable, not that the path should be ignored forever.
