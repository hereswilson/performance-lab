# Shared Core Boundary Map

`packages/runner/src/core` is a small shared primitive boundary for runner-wide
types, ports, and deterministic helpers. It is not a place for new feature
behavior; new feature behavior belongs in modules unless repeated use proves the
concept is stable enough to share.

## Boundary Rules

- Core must not import from `packages/runner/src/modules`.
- Core should stay dependency-light and free of provider-specific policy.
- Module-owned behavior starts in `Domain` or `Application`, then graduates to
  core only when at least two modules need the same primitive with the same
  meaning.
- Infrastructure details stay in module `Infrastructure` or top-level
  composition, not in shared core primitives.

## Current Allowlist

| File | Role |
| --- | --- |
| `core/baseline-cache.ts` | Transitional baseline cache contract shared while cache orchestration is modularized. |
| `core/config.ts` | Runner configuration and workload option types. |
| `core/desktop-app.ts` | Desktop target contracts shared by launch and workload composition. |
| `core/findings.ts` | Diagnostic finding primitives. |
| `core/json.ts` | JSON value helpers for artifact boundaries. |
| `core/ports.ts` | Runner ports for processes, artifacts, sampling, and workload execution. |
| `core/process-tree.ts` | Process-tree model shared by sampling and reporting. |
| `core/report.ts` | Transitional report summary contracts. |
| `core/run.ts` | Run manifest, summary, metric, and artifact model types. |
| `core/snapshot-policy.ts` | Snapshot trigger policy primitives. |
| `core/stats.ts` | Deterministic percentile and summary helpers. |
| `core/target-env.ts` | Target environment policy resolution. |

Adding a new file under `core` requires a failing architecture or behavior test
that proves module ownership is the wrong boundary.
