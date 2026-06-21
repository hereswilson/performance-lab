# Roadmap Backlog

This is the current prioritized backlog for Performance Lab. It is the place to
track major product directions, whether they are implemented, and what proof is
needed before claiming support.

The older implementation ledger in
[`packages/runner/src/ELECTRON-PRESSURE-HARNESS.md`](../packages/runner/src/ELECTRON-PRESSURE-HARNESS.md)
still contains useful historical detail. This document is the current planning
surface.

## Product Goal

Performance Lab should be a local-first sidecar that can profile and improve any
locally runnable or controllable application, regardless of implementation
language. It should choose probes by declared capabilities and measured evidence,
not by assuming one language, framework, or runtime.

The core flow remains:

1. discover target capabilities
2. plan safe measurements
3. run black-box probes first
4. collect artifacts and evidence
5. drill down only where evidence says to
6. package bounded repair tasks when findings are stable
7. verify repairs against tests and measured baselines

The profiler prior-art guide in
[profiler-prior-art-capability-matrix.md](profiler-prior-art-capability-matrix.md)
defines the recurring capabilities Performance Lab should learn from existing
profilers: benchmark baselines, CPU and wall-time sampling, memory snapshots,
runtime events, contention, IO/resource pressure, UI experience, data plans,
load/soak behavior, and interoperable evidence formats.

## Priority Vocabulary

- `P0`: current foundations that must stay healthy before new surface area grows.
- `P1`: next product slices with the highest leverage toward universal support.
- `P2`: important expansion once the P1 path is usable.
- `P3`: exploratory or specialized work that should not block the main path.

## Status Vocabulary

- `supported`: implemented with tests, docs or artifact policy, and a known
  support boundary.
- `partial`: implemented in part, but support is limited by named gaps.
- `planned`: designed well enough to start a TDD slice.
- `deferred`: useful, but not on the near-term critical path.
- `blocked`: cannot be claimed until an explicit dependency or safety gate clears.

## Backlog

| ID | Priority | Status | Theme | Outcome | Evidence | Next validation |
| --- | --- | --- | --- | --- | --- | --- |
| B-001 | P0 | supported | Run-oriented modular monolith | Keep the single local sidecar architecture stable: modular slices, ports/adapters, artifact log, Probe/Trace/Repair modes, and no accidental distributed architecture. | [run-oriented-architecture.md](run-oriented-architecture.md), [ADR 0001](adr/0001-modular-monolith-boundaries.md), `bun packages/runner/src/cli/entrypoint.ts agent preflight .` | Continue enforcing module checks, Effect boundary checks, public API size checks, and `bun run verify`. |
| B-002 | P0 | supported | Universal black-box target path | Any declared local command app can be dry-run planned, explicitly executed, measured, and handed off to `orient`/`plan-next` without providers or repairs running by default. | [target-capabilities.ts](../packages/runner/src/contracts/target-capabilities.ts), [agent-target-improvement.ts](../packages/runner/src/cli/agent-target-improvement.ts), [cli-main.test.ts](../packages/runner/test/memory-harness/cli-main.test.ts) | Keep the cross-language fixture campaign covered in `bun run verify`; add required fixtures only when new target families become popular enough or need app-specific adapters. |
| B-003 | P0 | supported | Whole-app campaign planning | Generate workflow matrices, coverage ledgers, resource profile matrices, target configs, skipped surfaces, blind spots, next-probe context, and coverage rollups from local repo metadata and completed runs. | [whole-app-profile-campaign.ts](../packages/runner/src/modules/agent-mode/Domain/whole-app-profile-campaign.ts), [coverage-ledger-rollup.ts](../packages/runner/src/cli/coverage-ledger-rollup.ts), [agent-next-plan.ts](../packages/runner/src/cli/agent-next-plan.ts), [cli-main.test.ts](../packages/runner/test/memory-harness/cli-main.test.ts), [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md) | Keep `coverage_rollup` covered in `bun run verify`; expand rollup history only when multi-run campaign dashboards or richer resource-profile comparisons need it. |
| B-004 | P0 | supported | Assessment results | Keep assessment layers separate from memory/speed modes and write useful passive `assessments.json` evidence for correctness, resources, security, reliability, observability, supply chain, startup, compatibility, accessibility, and agent safety. | [run-assessment-layers.md](run-assessment-layers.md), [assessment.ts](../packages/runner/src/contracts/assessment.ts), [assessments.ts](../packages/runner/src/modules/artifact-reporting/Domain/assessments.ts), [run-experiment.test.ts](../packages/runner/test/memory-harness/run-experiment.test.ts) | Keep passive assessment generation covered by `bun run verify`; expand deeper security, supply-chain, compatibility, and accessibility checks through B-015/B-016/B-017 rather than widening measurement modes. |
| B-005 | P0 | partial | TypeScript architecture overhead | Keep TypeScript type counts and instantiations from becoming a hidden architecture smell while preserving useful contracts. | [check-typescript-diagnostics.mjs](../scripts/check-typescript-diagnostics.mjs), [modular-monolith.test.ts](../packages/runner/test/memory-harness/modular-monolith.test.ts) | Track type diagnostics in recurring self-profile runs and reduce hotspots only when they simplify code or remove accidental heavy imports. |
| B-006 | P1 | partial | Runtime trace drilldown | Expand active trace surfaces from black-box command/span/resource evidence into runtime hooks and platform profilers where evidence justifies it. | [runtime-trace.ts](../packages/runner/src/modules/runtime-trace/Domain/runtime-trace.ts), [runtime-trace-catalog.ts](../packages/runner/src/modules/runtime-trace/Domain/runtime-trace-catalog.ts) | Promote one planned method per surface to active behind tests, starting with server event-loop delay or platform profiler evidence. |
| B-007 | P1 | partial | UI trace and desktop/browser control | Use browser/Electron CDP where available, keep UI interactions bounded, and record trace artifacts without making UI control mandatory for non-UI targets. | [ui-trace-workload.ts](../packages/runner/src/modules/ui-trace/Application/ui-trace-workload.ts), [cdp-ui-trace.ts](../packages/runner/src/modules/ui-trace/Infrastructure/cdp-ui-trace.ts) | Add scenario scripting beyond discover/idle/scroll and connect UI trace findings to drilldown/repair tasks. |
| B-008 | P1 | planned | Rust/native probe host | Add an optional low-overhead native probe package for process tree sampling, resource counters, platform diagnostics, and large trace/profile parsing while keeping the TypeScript runner as the control plane. | [run-oriented-architecture.md](run-oriented-architecture.md), [runtime-scope-policy.md](runtime-scope-policy.md) | TDD a native probe contract first, then benchmark observer overhead against the current TypeScript/Linux proc collector before moving more work. |
| B-009 | P1 | partial | Native diagnostics and resource collectors | Improve platform-specific process, memory, FD/socket/thread, CPU, disk, and native diagnostic collection without leaking sensitive artifacts. | [native-diagnostics-collector.ts](../packages/runner/src/modules/native-diagnostics/Infrastructure/native-diagnostics-collector.ts), [artifact-access-matrix.md](artifact-access-matrix.md) | Add Windows and macOS collector descriptors, then prove unavailable platforms return explicit partial artifacts rather than false success. |
| B-010 | P1 | blocked | Real provider adapters and autonomous repair gate | Promote real coding-agent provider adapters only after conformance, smoke, review, sandbox, source-control, verification, and golden-corpus scorecard gates pass. Autonomous repair remains default-off. | [agent.json](../.well-known/performance-lab/agent.json), [agent-command-and-tool-contract-policy.md](agent-command-and-tool-contract-policy.md) | Clear a real provider support catalog plus golden-corpus adapter scorecard, then keep `autonomous_repair_default: false` until a separate release decision. |
| B-011 | P1 | partial | Agent interoperability | Keep read-only MCP stdio, ACP bridge descriptor, local JSON gateway, Code Mode handoff, and artifact-backed interface evaluation aligned around the same tool contract. | [agent-command-and-tool-contract-policy.md](agent-command-and-tool-contract-policy.md), [testing-governance.md](testing-governance.md) | Add compatibility smoke fixtures for at least one external agent client consuming the read-only MCP descriptor. |
| B-012 | P1 | partial | Knowledge and heuristic improvement loop | Learn from local outcomes and optional redacted telemetry without making upload or pack promotion automatic. | [telemetry-collector-runbook.md](telemetry-collector-runbook.md), [testing-governance.md](testing-governance.md) | Add dashboard/report links that show pack quality, corpus quality, drift, and promotion blockers from real run artifacts. |
| B-013 | P1 | planned | First ecosystem runtime adapters | Add concrete runtime adapters where they unlock evidence that black-box runs cannot see: Node inspector, JVM/JFR, .NET EventPipe, Go pprof, Python profiler, and native symbol/perf import. | [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md), [target-capabilities.ts](../packages/runner/src/contracts/target-capabilities.ts) | For each adapter, require a target descriptor, local fixture, artifact policy, smoke run, and support-matrix row before marking beyond experimental. |
| B-021 | P1 | planned | Agentic runtime hardening | Harden the existing Code Mode/Skills surface from B-011 with a first-class agent run state machine, trajectory traces, loop and tool-call budgets, idempotency keys, per-tool guardrail declarations, context hydration budgets, durable pause/resume semantics, and packaged skill docs or compact helper APIs for external agents. | [agent-command-and-tool-contract-policy.md](agent-command-and-tool-contract-policy.md), [agent-tool-gateway.ts](../packages/runner/src/cli/agent-tool-gateway.ts), [agent-next-plan.ts](../packages/runner/src/cli/agent-next-plan.ts) | TDD an agent-runtime contract that records trajectory events, enforces max tool calls and artifact hydration budgets, pauses side-effecting tools for approval, proves retry/idempotency behavior, and verifies packaged skill docs stay aligned with the local JSON Code Mode handoff. |
| B-014 | P2 | planned | Database, queue, and storage adapters | Add query-plan, pool/cache, queue-lag, stream-backpressure, and storage IO probes for common data and integration systems. | [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md), [runtime-trace.ts](../packages/runner/src/modules/runtime-trace/Domain/runtime-trace.ts) | Start with SQLite/Postgres query-plan fixtures and one queue/backpressure fixture that produces stable findings. |
| B-015 | P2 | planned | Security and supply-chain checks | Turn assessment contracts into passive local checks first, then opt-in active scans, vulnerability databases, SBOM, provenance, and dependency risk. | [security-testing.md](security-testing.md), [run-assessment-layers.md](run-assessment-layers.md) | Produce passive local `assessments.json` entries without network access, then add opt-in vulnerability database checks behind explicit consent/config. |
| B-016 | P2 | planned | Compatibility matrix and ecosystem scorecards | Track runtime, framework, OS, browser, architecture, package manager, and adapter version coverage as evidence, not as docs-only claims. | [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md), [target-capabilities.test.ts](../packages/runner/test/target-capabilities.test.ts) | Generate a support matrix report from catalog entries plus descriptors and fail supported rows that lack smoke evidence. |
| B-017 | P2 | planned | Reporting and control-plane UX | Build richer UI/CLI reporting over the existing runner API and control-plane facade without changing the artifact source of truth. | [README.md](../README.md), [run-oriented-architecture.md](run-oriented-architecture.md) | Add a run/campaign dashboard read model that shows findings, blind spots, assessments, tasks, attempts, and verification state. |
| B-018 | P2 | deferred | Mobile, game, plugin, and platform-hosted targets | Support simulators, devices, browser extensions, Figma/plugin hosts, Unity/Unreal/Godot, mobile app surfaces, and embedded UI through adapters, not core rewrites. | [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md) | Pick one representative host with local-safe automation and create a descriptor, fixture, artifact policy, and smoke lane. |
| B-019 | P3 | deferred | Low-level binary, ISA, GPU, and machine-code diagnosis | Drop into assembly, machine code, LLVM/IR, symbol files, CUDA/GPU, and platform profiler evidence only when higher-level findings point there. | [ecosystem-coverage-catalog.md](ecosystem-coverage-catalog.md), [runtime-trace-catalog.ts](../packages/runner/src/modules/runtime-trace/Domain/runtime-trace-catalog.ts) | Start with read-only symbol/profile import and one native fixture before considering active low-level probes. |
| B-020 | P3 | deferred | Long-run hosted telemetry and pack distribution | Keep telemetry hub, hosted collector, pack signing, and distribution paths explicit and consented; do not let them become required for local profiling. | [telemetry-collector-runbook.md](telemetry-collector-runbook.md), [testing-governance.md](testing-governance.md) | Exercise a redacted local-file telemetry bundle and signed pack promotion path before any hosted default or automatic upload path. |

## Roadmap Goals

Each backlog item has an explicit goal and done criteria. The table above is
the tracking surface; this section explains what each item is trying to make
true for the product.

### B-001 Run-Oriented Modular Monolith

- Goal: Preserve Performance Lab as one local sidecar with modular slices,
  ports/adapters, artifact-backed modes, and no accidental distributed
  architecture.
- Done when: Module checks, Effect boundary checks, public API size checks,
  artifact policy checks, `agent preflight .`, and `bun run verify` pass after
  broad changes.

### B-002 Universal Black-Box Target Path

- Goal: Let any locally runnable command application be planned, executed,
  measured, oriented, and handed off without knowing its implementation
  language.
- Done when: The cross-language fixture proves the dry-run, execute, `orient`,
  and `plan-next` flow across JavaScript command targets, local HTTP servers,
  and available Node/Python/Go native CLI toolchains without providers,
  repairs, telemetry export, or autonomous mutation.

### B-003 Whole-App Campaign Planning

- Goal: Turn a repository into a representative workflow matrix with coverage
  ledgers, resource profiles, runnable target configs, skipped surfaces, blind
  spots, and next-probe context.
- Done when: Completed campaign runs report `coverage_rollup` status for
  planned, completed, pending, skipped, blind-spot, and resource-profile
  coverage, and `agent plan-next` includes that rollup when planning the next
  probe.

### B-004 Assessment Results

- Goal: Produce assessment evidence alongside speed and memory evidence without
  blending assessment layers into workload modes.
- Done when: `assessments.json` can be generated from local run artifacts and
  configured verification commands, with explicit supported, warning, failed,
  partial, skipped, or unknown status for correctness, resources, security,
  reliability, observability, supply chain, startup, compatibility,
  accessibility, and agent safety.

### B-005 TypeScript Architecture Overhead

- Goal: Keep TypeScript type counts and instantiations visible enough that they
  catch architecture drift without pressuring useful contracts out of the code.
- Done when: Diagnostics budgets pass in verification, recurring self-profile
  runs track type overhead, and any reduction work removes real duplication or
  accidental heavy imports rather than chasing a vanity cap.

### B-006 Runtime Trace Drilldown

- Goal: Promote runtime trace surfaces only when black-box command, span, or
  resource evidence shows that deeper runtime attribution is needed.
- Done when: At least one active runtime hook or platform profiler writes
  bounded trace artifacts, records attribution evidence, and can feed
  drilldown or repair planning from a stable finding.

### B-007 UI Trace And Desktop/Browser Control

- Goal: Make browser, Electron, and desktop UI tracing useful for UI targets
  while keeping UI control optional for non-UI targets.
- Done when: Scenario scripts safely discover and interact with CDP targets,
  record bounded trace artifacts, handle partial/unavailable targets
  explicitly, and connect UI findings to drilldown or repair tasks.

### B-008 Rust/Native Probe Host

- Goal: Add an optional native probe host only where it lowers observer overhead
  or unlocks platform diagnostics that the TypeScript control plane should not
  own.
- Done when: A native probe contract is TDDed, benchmarked against the current
  TypeScript/Linux proc collector, and integrated as an optional capability with
  graceful fallback.

### B-009 Native Diagnostics And Resource Collectors

- Goal: Improve platform-specific process, memory, file descriptor, socket,
  thread, CPU, disk, and native diagnostic collection without leaking sensitive
  artifacts.
- Done when: Windows, macOS, and Linux collector descriptors produce explicit
  available, partial, or unavailable artifacts, use run-scoped cleanup, and obey
  the artifact access matrix.

### B-010 Real Provider Adapters And Autonomous Repair Gate

- Goal: Make real coding-agent provider adapters promotable through evidence
  gates while keeping autonomous repair default-off.
- Done when: One real provider support catalog has accepted conformance and
  smoke attempts, review-backed support evidence, a golden-corpus adapter
  scorecard, sandbox/source-control/verification proof, and a release-gate
  report that still blocks autonomous repair by policy.

### B-011 Agent Interoperability

- Goal: Keep read-only MCP stdio, ACP bridge descriptors, local JSON gateway,
  Code Mode handoff, and artifact-backed interface evaluation aligned around
  one protocol-neutral tool contract.
- Done when: Tool schemas, gateway availability, MCP resources, ACP descriptors,
  Code Mode packets, and interface evaluation stay in parity, and at least one
  external agent client passes a read-only compatibility smoke.

### B-012 Knowledge And Heuristic Improvement Loop

- Goal: Learn from local outcomes and optional redacted telemetry without
  automatically uploading data or promoting new packs.
- Done when: Reports show pack quality, corpus quality, drift, promotion
  blockers, trusted observations, quarantined observations, and model
  evaluations from real artifacts, while candidate packs require reviewable
  provenance and versioned promotion gates.

### B-013 First Ecosystem Runtime Adapters

- Goal: Add runtime-specific adapters only where they reveal evidence that the
  universal black-box path cannot see.
- Done when: Node inspector, JVM/JFR, .NET EventPipe, Go pprof, Python profiler,
  and native symbol/perf import each require a descriptor, fixture, artifact
  policy, smoke run, and support-matrix row before support is claimed.

### B-021 Agentic Runtime Hardening

- Goal: Harden the existing Code Mode/Skills surface from B-011 into a
  trustworthy agent loop backbone.
- Done when: A first-class runtime contract records observe, plan, act, verify,
  pause, complete, and fail state; emits trajectory events; enforces tool-call
  and context hydration budgets; proves idempotent retry behavior; declares
  per-tool guardrails; supports durable pause/resume; and verifies packaged
  skill docs or helper APIs stay aligned with local JSON Code Mode handoffs.

### B-014 Database, Queue, And Storage Adapters

- Goal: Extend evidence collection into data and integration systems without
  making those systems mandatory for ordinary app profiling.
- Done when: Database, queue, stream, cache, and storage descriptors can capture
  query-plan, pool, cache, queue-lag, backpressure, and IO findings through
  stable local fixtures and bounded artifact policies.

### B-015 Security And Supply-Chain Checks

- Goal: Add security and supply-chain assessment as local passive evidence
  first, with active or network-backed checks only behind explicit opt-in.
- Done when: Passive `assessments.json` entries can be produced without network
  access, and vulnerability database, SBOM, provenance, and dependency-risk
  checks require explicit consent and configuration.

### B-016 Compatibility Matrix And Ecosystem Scorecards

- Goal: Turn ecosystem support into evidence-backed scorecards rather than
  documentation claims.
- Done when: Runtime, framework, OS, browser, architecture, package manager, and
  adapter-version support rows are generated from descriptors and smoke
  evidence, and unsupported or unproven rows fail closed.

### B-017 Reporting And Control-Plane UX

- Goal: Build richer CLI/UI reporting over the runner API while keeping
  artifacts as the source of truth.
- Done when: A run and campaign dashboard read model shows findings, blind
  spots, assessments, tasks, attempts, verification state, and next actions
  without bypassing artifact-backed contracts.

### B-018 Mobile, Game, Plugin, And Platform-Hosted Targets

- Goal: Support simulators, devices, browser extensions, Figma/plugin hosts,
  game engines, mobile app surfaces, and embedded UI through adapters instead
  of core rewrites.
- Done when: One representative platform-hosted target has a descriptor,
  local-safe automation, artifact policy, smoke lane, and explicit limitations.

### B-019 Low-Level Binary, ISA, GPU, And Machine-Code Diagnosis

- Goal: Drop into assembly, machine code, LLVM/IR, symbol files, CUDA/GPU, and
  platform profiler evidence only when higher-level findings point there.
- Done when: Read-only symbol/profile import and one native fixture can produce
  useful attribution without active low-level probes, source mutation, or
  sensitive artifact leakage by default.

### B-020 Long-Run Hosted Telemetry And Pack Distribution

- Goal: Keep telemetry hub, hosted collection, pack signing, and distribution
  optional, explicit, and consented.
- Done when: A redacted local-file telemetry bundle and signed pack promotion
  path are exercised, with no hosted default, automatic upload path, or local
  profiling dependency on remote services.

## Near-Term Cut

The next useful implementation sequence is:

1. B-006: promote one planned runtime trace method to active.
2. B-008: define and benchmark an optional Rust/native probe contract.
3. B-010: clear one real provider adapter support path without enabling
   autonomous repair.
4. B-021: harden the existing Code Mode/Skills runtime semantics before deeper
   autonomous or adapter paths grow.
5. B-013: add the first non-TypeScript runtime adapter fixture.

## Completion Rules

- Do not mark an item `supported` without tests or smoke evidence, artifact
  policy, known limitations, and a verification command.
- Do not add a new adapter family without a target descriptor and artifact
  sensitivity review.
- Do not enable active security, telemetry export, provider execution, target
  mutation, or autonomous repair by default.
- Broad code changes must still pass `bun run verify`.
