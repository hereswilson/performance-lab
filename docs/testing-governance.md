# Testing Governance

Performance Lab uses testing governance to keep verification choices explicit. The goal is not to make every judgment mechanical. The goal is to make every material claim point to runnable evidence, a focused lane, or an honest manual/deferred lane.

## Test Harness Manifest

The typed manifest lives in `packages/runner/src/contracts/testing-governance.ts`. Each lane records:

- `id`
- `script`
- `command`
- `runner`
- `purpose`
- `environment`
- `cost`
- `cadence`
- deterministic status
- network and credential requirements
- implementation status
- evidence areas
- owned folder roots
- material improvement

Active lanes must map to root `package.json` scripts. `bun run verify` remains the broad completion gate, while focused lanes are for inner-loop and pre-push feedback.

## Evidence Areas

The manifest uses explicit areas so test obligations stay product-shaped instead of file-count-shaped:

- behavior
- domain
- application
- integration
- contracts
- cli
- agent-mode
- provider-adapter
- artifact
- security
- resilience
- performance
- architecture
- docs
- tooling
- manual

## Source-Test Obligation

Source-Test Obligation rules map stable architecture signals to evidence areas before new code is treated as covered. Examples:

- `Domain` paths require domain evidence.
- `Application` paths require application evidence.
- `Infrastructure` paths require integration evidence.
- `PublicAPI` and `contracts` paths require contract evidence.
- CLI paths require CLI and contract evidence.
- Provider adapter paths require provider-adapter, integration, and security evidence.
- Artifact, telemetry, JSONL, snapshot, bundle, and sink paths require artifact evidence.
- Telemetry, consent, redaction, sandbox, policy, trust, signature, secret, and credential paths require security evidence.
- Timeout, abort, cleanup, cache, diagnostics, retry, scope, and process-runner paths require resilience evidence.
- Sampling, native diagnostics, run orchestration, baseline, stats, and process-runner paths require performance evidence.
- Scripts and repo tooling require tooling evidence.

These rules are intentionally evidence prompts. They do not claim every file must have a one-to-one unit test. They do require a conscious test lane decision before behavior-bearing source grows.

## Lane Selection

`scripts/select-test-lanes.mjs` is backed by the typed manifest. It maps changed paths to focused scripts such as `bun run test:agent-mode`, `bun run test:opencode-adapter`, `bun run test:experiment-runner`, `bun run test:cli`, `bun run lint:architecture`, and `bun run docs:links`.

Lane selection is advisory. It helps pick a fast first check but does not replace `bun run verify` for broad changes.

## Manual And Deferred Evidence

Manual and deferred evidence must stay visible instead of being treated as passing local proof.

Current manual or deferred categories:

- real production telemetry sharing review
- real network isolation for command adapters
- live provider adapter canaries
- credentialed provider smoke tests
- deployed service security scans
- external penetration testing
- cross-OS desktop/runtime smoke
- long soak and load runs against real target applications
- manual review of high-sensitivity artifacts before sharing

opt-in live lanes must be explicit, local-safe by default, and separate from `bun run verify`. Missing credentials or unavailable live targets are blocked or deferred evidence, not a pass.

## Imported Patterns

This governance imports only the parts that materially fit Performance Lab:

- PVO-style typed lane metadata.
- FigOps-style evidence areas and source-test obligation rules.
- InSzn-style script/manifest alignment checks.
- opencode-style measured performance test-suite improvement discipline.

React Native, Supabase, Figma runtime, browser UI, app-store, and device lanes are future target families for Performance Lab, but they remain experimental until the repo owns a target descriptor, adapter proof, smoke lane, artifact policy, and support-matrix row for each surface.
