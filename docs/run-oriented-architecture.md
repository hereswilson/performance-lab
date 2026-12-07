# Run-Oriented Modular Monolith

Performance Lab uses a run-oriented modular monolith because its core job is to
execute local diagnostic runs, collect measurements, write artifacts, and expose
bounded agent workflows. It runs as a single local instance and runs alongside the application
it is profiling or improving. It is not a distributed application.

## Adopted Blend

- Modular Monolith: modules own diagnostic capabilities and expose a small
  `PublicAPI`.
- Vertical Slice: workloads and agent flows stay close to the use case that
  changes them.
- Ports and Adapters: process runners, artifact stores, native tools, CDP, and
  provider adapters stay behind ports.
- Pipes and Filters: a run follows a pipeline from configure through summarize.
- artifact log: `steps.jsonl`, `samples.jsonl`, `evidence.jsonl`, and agent
  artifacts are durable run facts.
- Optional Native Probes: native collectors stay behind benchmarked contracts
  and are preferred only when they beat the TypeScript control-plane collector
  while preserving required capabilities and fallback behavior.

## Runtime Topology

Performance Lab is local-first sidecar software. It coordinates a profiled
application, local diagnostics, local artifacts, and policy-gated agent work in
one process boundary. Module boundaries exist for maintainability, testability,
and policy enforcement, not future service extraction.

Remote communication is limited to explicit, consented hub-and-spoke telemetry
for heuristic improvement. The local runner can send redacted outcomes to a
central heuristic hub when consent allows it, but the local app does not become
part of a point-to-point distributed system.

The opt-in telemetry collector is the hub boundary for that model. It runs as a
packaged loopback service behind hosted or self-hosted infrastructure, requires
bearer-token source mapping and per-source rate limits before ingestion, and
stores accepted/quarantined learning data in append-only local knowledge-base
files.

## Selective Patterns

Clean Architecture is used inside modules where dependency direction matters.
CQRS is limited to explicit read surfaces and append/run surfaces, such as the
runner API and agent tool contract. There is no generic Mediator.

## Deferred Patterns

Mediator CQRS is deferred until command/query dispatch needs cross-cutting
behaviors that explicit functions cannot handle cleanly.

Aggregate-first DDD is deferred because current domains are run workflows,
diagnostic policies, artifact contracts, and agent safety rules rather than
long-lived entity graphs with transactional invariants.

## Non-Goals

Microservices are not a goal. Performance Lab is expected to remain one local
deployable unit that runs beside the application under test.

Distributed integration events are not a goal. Artifacts are the durable event
log, and `PublicAPI` remains the module integration boundary.

API gateways, service discovery, and point-to-point agent networks are not goals.
Telemetry, when enabled, follows a hub-and-spoke telemetry model with explicit
consent and redaction gates.
