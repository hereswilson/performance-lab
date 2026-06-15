# ADR 0001: Modular Monolith Boundaries

Status: Accepted

## Context

Performance Lab is a single local tool with CLI, runner, diagnostic, and agent-facing surfaces. Splitting it into services would add deployment and coordination cost without solving the current maintenance problem. The current problem is module coupling: diagnostic slices, runner orchestration, artifact reporting, and agent mode need to evolve independently while staying in one repository and one deployable unit.

## Decision

Performance Lab uses a TypeScript Run-Oriented Modular Monolith: a modular monolith blended with Vertical Slice use cases, Ports and Adapters, a run pipeline, and an artifact log. It runs as a single local instance alongside the application it is profiling or improving. Remote collaboration is limited to explicit, consented hub-and-spoke telemetry for heuristic improvement; the product is not a distributed application. Feature code lives under `packages/runner/src/modules/<module>` with these layers:

- `Domain`: module-owned policies, types, scoring, and pure decisions.
- `Application`: use cases and orchestration for the module.
- `Infrastructure`: adapters for filesystem, process, network, native tools, and external systems.
- `PublicAPI`: the stable import surface for other modules and host adapters.
- `Tests`: module-local test notes or fixtures.

Cross-module imports must use another module's `PublicAPI`. Direct imports into another module's `Domain`, `Application`, `Infrastructure`, or `Tests` are not allowed.

`PublicAPI` is a barrel-only contract surface. Other modules and host adapters import the `PublicAPI/index.ts` barrel rather than subpath files, and modules should keep contract names focused on what behavior is offered instead of how it is implemented. `PublicAPI` must not import another module's `PublicAPI`; composition belongs in `Application`, host adapters, or explicit read-model boundaries.

Inside a module:

- `Domain` may import its own `Domain` layer only.
- `Application` may import its own `Domain` and `Application` layers, but not `Infrastructure` or its own `PublicAPI`.
- `Infrastructure` may import its own `Domain`, `Application`, and `Infrastructure` layers, but not its own `PublicAPI`.
- `PublicAPI` may expose `Domain` and `Application` contracts, but must not export `Infrastructure`.

`contracts` is the external schema surface. `core` is a transitional shared harness primitive layer and should stay small; new feature behavior should prefer module ownership. The current shared core boundary is documented in `docs/shared-core-boundary-map.md`.

Side-effect runtimes such as Effect are allowed in `Application` and `Infrastructure` only. `Domain` and `PublicAPI` stay pure, serializable, and runtime-independent as described in `docs/side-effect-runtime-policy.md`.

Runtime resources are owned by a run scope. Workloads register deferred cleanup through the application context, and cleanup failures are recorded without hiding the primary workload failure as described in `docs/runtime-scope-policy.md`.

The experiment runner exposes a small run pipeline contract for configure, prepare, execute, cleanup, finalize, and summarize stages. This keeps the workflow explicit without introducing a generic Mediator command bus.

When a module introduces cross-module read sharing, batching, caching, read stores, materialized views, or BFF-style composition, the decision must be explicit in `module.json` under `cross_module_reads`. Each entry needs measured evidence with a metric, before/after values, and a local source artifact so performance-oriented coupling is based on observed need rather than speculation.

Artifact access and sharing rules are governed by `docs/artifact-access-matrix.md`. Performance-driven architecture changes are governed by `docs/performance-bottleneck-decisions.md`. Agent command approval, audit summaries, and protocol-neutral tool contract metadata are governed by `docs/agent-command-and-tool-contract-policy.md`. The adopted architecture blend, deferred Mediator CQRS and aggregate-first DDD patterns, and distributed-system non-goals are governed by `docs/run-oriented-architecture.md`.

## Enforcement

`bun packages/runner/src/cli/entrypoint.ts modules check <repo-root>` validates materialized module structure, the module import graph, barrel-only public APIs, PublicAPI contract independence, side-effect runtime boundaries, and measured evidence for `cross_module_reads`. `bun run verify` remains the broad verification command before claiming architecture-wide changes complete.

## Consequences

The app remains easy to run and test as one tool, while module ownership becomes explicit enough for CLI, UI, CI, and agent integrations. New modules should start with `modules scaffold` and expose only the smallest stable `PublicAPI` needed by other modules.
