# Performance Lab Objective And Tracker

This file is the durable objective, implementation ledger, and next-action tracker for turning the existing opencode memory harness into a local-first Performance Lab runner.

Keep it current when code, contracts, priorities, or evidence change. It is intentionally not a frozen spec: use it to record what is true now, what is next, and which ideas are still open for iteration.

## How To Use This File

- Update **Current State Ledger** whenever a slice lands or a claim becomes false.
- Move work through **Action Board** instead of leaving stale "next" notes in prose.
- Add new ideas to **Innovation Backlog** with a hypothesis and verification signal before implementing them.
- Use **Agent-First Completion Ladder** and **Completion Definition** to distinguish agent-first foundations from supported autonomous repair.
- Keep **Non-Negotiables** stable unless there is an explicit compatibility decision.
- Before calling an item done, add or update tests and record the verification command that proved it.

Status markers:

- `[done]`: implemented and covered by tests or an explicit compatibility check.
- `[in-progress]`: partially implemented; the remaining gap is named.
- `[next]`: ready for the next implementation slice.
- `[later]`: valuable, but should not block the current milestone.
- `[blocked]`: cannot proceed until the blocker is resolved.

## North Star

Evolve the current opencode memory harness into a local-first universal Performance Lab runner that can profile and improve any locally runnable or controllable application, regardless of implementation language, while preserving existing opencode harness behavior.

The larger product direction is a local-first Performance Lab application:

- runs with a GUI or headlessly
- launches or attaches to target software through explicit commands, URLs, scripts, containers, simulators, devices, or protocol connectors
- pressurizes common leak-prone and slow workflows through target-specific workload adapters
- samples process-tree memory, resource counters, and operation timings
- captures optional runtime, protocol, UI, storage, queue, trace, and profiler evidence when a target adapter proves it can do so safely
- compares compatible runs against cached baselines
- writes shareable artifacts and actionable findings
- optionally coordinates AI agents through a measured TDD repair loop

The killer product promise is verified probabilistic repair. The app should not merely suggest likely causes. It should gather evidence, rank hypotheses, choose a repair playbook, enforce a safe TDD process, rerun verification workloads, and report whether the measured symptom actually improved.

Universal support is layered:

- black-box support should work for any target that can be started, attached to, or exercised through a stable local command/protocol boundary
- gray-box support comes from workflow, protocol, runtime, database, device, and platform adapters that add more evidence without changing the core runner
- white-box repair requires a source-control handoff, bounded allowed paths, declared tests, repeat characterization evidence, and an agent adapter that passes conformance

Electron/Desktop is the first production wedge. opencode remains the first deep adapter. The architecture should make other runtimes, app types, and agent ecosystems additive adapters rather than new cores.

## Current State Ledger

Current target: keep telemetry export, knowledge-pack promotion, universal target adapters, and future autonomous repair behind explicit governance gates before investing in upload paths, supported autonomous execution, or a richer graphical UI.

### Done

- `[done]` Standalone Bun/TypeScript runner package exists at `@performance-lab/runner`.
- `[done]` opencode-specific behavior is kept behind adapter and compatibility entrypoints.
- `[done]` Existing workload names are preserved, including `desktop-webkit`; `electron-pressure` has been added as an additive workload.
- `[done]` CLI parsing supports workload, mode, snapshots, native diagnostics, cache modes, CI regression gate mode, suites, opencode command/args, desktop command/args, target env policy, CDP metric opt-in, configured Electron sidecar commands, output roots, sampling, and generated data sizing.
- `[done]` Process-tree memory sampling, Electron role attribution when reliable, speed measurements, resource telemetry, optional CDP renderer metrics, native diagnostics, heap snapshot triggers, JSONL artifacts, Markdown/JSON summaries, and baseline cache primitives exist.
- `[done]` Generic desktop app driver boundary exists with explicit command, args, cwd, prestart, and app start/stop behavior.
- `[done]` Target app environment construction is explicit and testable: default launches use a small allowlist plus explicit target env and harness-required variables; full parent env inheritance requires `--target-env-policy inherit`.
- `[done]` `electron-pressure` currently reuses the generic desktop pressure loop with `electron-pressure.started`, `electron-pressure.warmup.complete`, and `electron-pressure.soak.complete` labels.
- `[done]` Artifact store and manifest catalog include additive `evidence.jsonl`, optional `assessments.json`, optional `diagnosis.json`, `agent-tasks.jsonl`, `agent-attempts.jsonl`, optional `agent-patch-rejections.jsonl`, optional `agent-rollbacks.jsonl`, optional generated `agent-adapter-support.json`, optional `agent-reviews.jsonl`, `model-evaluations.jsonl`, and opt-in `cdp-metrics.jsonl` state.
- `[done]` Artifact sensitivity labels are part of the artifact catalog, runner API artifact refs, and Markdown summaries, including high-sensitivity warnings for process logs, native diagnostics, and heap snapshots.
- `[done]` Summary output includes evidence count, agent task count, agent attempt count, optional patch rejection count, optional rollback count, model evaluation count, baseline cache status, and baseline comparison display fields when present.
- `[done]` First contract surfaces exist for `RunnerConfig`, `RunnerAPI`, `RunArtifactSchema`, `EvidenceRecord`, shared diagnosis artifacts, run assessment definitions, `AgentTask`, `AgentPatchRejectionArtifact`, `AgentRollbackArtifact`, `ModelEvaluationArtifact`, and artifact sensitivity metadata.
- `[done]` Completed non-cached runs convert findings into `EvidenceRecord`s and conservative bounded `AgentTask`s, append them to `evidence.jsonl` and `agent-tasks.jsonl`, write shared advisory `diagnosis.json`, and set summary counts.
- `[done]` Compatible cached baselines can attach metric-level `baseline_comparison` records after executing the current run.
- `[done]` CI regression mode exists as a materialized slice: `--ci-regression off|warn|fail` evaluates completed run summaries, warns or exits `3` on regressed/incomplete/missing baseline comparisons, leaves default runs unchanged, and does not refresh known-good baselines in `cache_mode: "regression"`.
- `[done]` A materialized `runner-api` slice exposes artifact listing, report export, baseline comparison, self-profile config helpers, and a minimal control-plane facade behind a shared API shape.
- `[done]` CLI/headless execution now routes through the `runner-api` slice while preserving the existing suite behavior and summary output.
- `[done]` Generic Electron/Desktop profiling has a packaged runner entrypoint: `bun run --cwd packages/runner memory:harness --workload electron-pressure ...` or the `performance-lab` bin.
- `[done]` Self-profile mode has an explicit packaged CLI path: `--self-profile-command <command>` and repeated `--self-profile-arg <arg>` configure a second instrumented target through the same `electron-pressure` workload while keeping the runner process separate.
- `[done]` Dogfood agent-mode seed pack exists with the first five known problems and TDD repair playbooks.
- `[done]` The seed knowledge pack now includes broader runtime/framework performance heuristics and repair playbooks for Node file watchers, React renderer DOM retention, Electron IPC listener lifecycle leaks, WebSocket/SSE session retention, and Electron startup/preload regressions.
- `[done]` A materialized `agent-mode` slice can run a repair attempt through an injected adapter, enforce `characterize -> patch -> test -> verify`, reject unsafe playbooks, reject broad diffs, gate acceptance on verification metrics, persist an attempt record, and emit a learning observation.
- `[done]` Agent repair attempts carry provider-neutral adapter identity for well-known coding-agent families and surfaces, including Codex, GitHub Copilot, Copilot CLI, VS Code Copilot Agent Mode, Visual Studio Copilot Agent Mode, opencode, Claude Code, Google Antigravity/Jules/Gemini CLI, Cursor, Windsurf/Cascade, Devin, Junie, Amazon Q Developer, Sourcegraph Amp, Replit Agent, Goose, Kiro, OpenHands, Augment Code, Kilo Code, Qwen Code, Codebuff, Crush, Hermes Agent, OpenClaw, Pi-style agents, Ito, Agent Zero, Cline, Aider, Continue, ACP, provider/model slots, and custom adapters.
- `[done]` Local learning primitives exist: append-only observations, bounded heuristic/playbook priors, effect-size summaries from before/after metrics, learning-adjusted ranking without mutating the static pack, and linkage audit coverage so observations and priors cannot refer to unknown heuristics or playbooks during candidate-pack generation.
- `[done]` Probabilistic model completion primitives exist: versioned model corpus loading, knowledge-pack schema compatibility checks, release-grade corpus quality gates, candidate-vs-baseline comparison gates, independent ranked solution selection, signal evidence quality weighting, environment-context applicability scoring, learned playbook priors, seeded stochastic scoring replay, Brier/expected-calibration-error reporting, a consolidated known-model graph audit for pack/corpus/learning linkage, and previewable redacted telemetry envelopes.
- `[done]` Modular-monolith slice boundaries are guarded by `modules/slice-registry.ts` and architecture tests.
- `[done]` Baseline cache keys are compatibility-keyed by stable config including target env policy, subject metadata, platform/runtime metadata, and harness compatibility version; CI-only gate policy is excluded from cache-key material.
- `[done]` Controlled self-dogfooding surface exists: `AGENTS.md`, `.well-known/performance-lab/agent.json`, `agent manifest`, `agent readiness`, `agent release-gate`, `agent preflight`, read-only `agent orient`, read-only `agent plan-next`, read-only `agent improve-target --dry-run`, explicit run-mode `agent run-target --execute`, explicit run-mode `agent run-campaign --execute`, read-only `agent optimize-campaign`, append-only `agent prepare-campaign-repair`, `agent tools`, local JSON `agent call-tool`, batched local JSON `agent call-tools`, artifact-backed `agent evaluate-interface`, `agent tasks`, `agent attempts`, `agent patch-rejections`, `agent rollbacks`, `agent model-evaluations`, `agent summary`, append-only `agent append-attempt`, policy-gated `agent run-attempt`, `agent adapter-readiness`, `agent verify-attempt`, `agent review-attempt`, canonical `agent review-attempt-id`, and local `agent telemetry-export` CLI commands.
- `[done]` `agent preflight <repo-root>` fails closed unless the checked-in manifest, agent guide, CLI surface, artifact contract, and autonomy gates are in sync.
- `[done]` Agent interface bakeoff preparation exists as a safe fixture/query/scoring contract for `direct-mcp`, `compressed-tools`, `code-mode`, and `hybrid` presentation modes, plus a protocol-neutral tool contract for local shadow replay with exact evidence citations, share-policy filtering, measured tool/byte counts, and non append-only mutations rejected before any real MCP server, Code Mode executor, or autonomous repair path is enabled.
- `[done]` Agent interface architecture comparison can score Cloudflare-style Code Mode MCP, TanStack-style Code Mode Skills, and a blended MCP-governed skills approach against one local-only scenario; the current deterministic recommendation is the blended approach, optionally informed by protocol-neutral shadow replay while still reporting `real_protocol_support: false`, and remains gated behind offline replay, shadow adapters, policy-gated attempt records, and conformance before real providers.
- `[done]` Local JSON tool gateway exposes the protocol-neutral contract through `agent tools`, `agent call-tool <tool-name> <request-json-file>`, and batched `agent call-tools <request-json-file>` scripts for local shadow replay and Code Mode/Skills-style integration experiments; read-only operations include session, evidence query, run-events, repair-feasibility, cache-advice, and outcome-optimization tools, `appendAgentAttempt` is validated append-only, run-mode tools are disabled, do-not-share artifacts stay filtered, and real protocol support is reported separately through the read-only MCP stdio server plus ACP bridge descriptor.
- `[done]` `agent orient <output-dir>` composes the local JSON gateway, run context, core agent artifacts, safe entrypoints, and dogfood knowledge-pack ranking into one compact read-only starting packet for external agents; clean runs return `inspect-run-context` instead of inventing a repair action.
- `[done]` `agent plan-next <output-dir>` turns orientation into a concrete bounded external-agent workflow plan with selected finding, task limits, required tests, command-policy argv prefixes, a suggested read-only tool script, and attempt request requirements while keeping provider execution and attempt appends off. Clean runs return `no-action`; evidence without a matching bounded task returns `blocked`.
- `[done]` Agent target-app entrypoints exist for other local software: `agent improve-target --dry-run <target-config-json>` validates the schema and returns a redacted local improvement plan with `target_support` for the supported black-box local command-process path plus source/MCP docs/documentation/detective-work context layers for deeper diagnosis, while `agent run-target --execute <target-config-json>` explicitly runs only desktop target measurement workloads, writes normal run artifacts, and returns `agent orient`/`agent plan-next` commands without running providers, repairs, telemetry export, or autonomous repair.
- `[done]` Optimization campaigns can bridge from Trace Mode into Repair Mode explicitly: `agent optimize-campaign <campaign-request-json>` remains read-only, `agent run-campaign --execute <campaign-run-json>` validates campaign repair paths against `target_config.improvement_scope` before target startup, explicitly runs target measurement, appends campaign evidence/task artifacts, and returns `agent plan-next` plus canonical `agent attempts`/`agent review-attempt-id` follow-up commands, while `agent prepare-campaign-repair <output-dir> <campaign-request-json>` validates campaign repair paths against run `agent_improvement_scope` when present and appends a matching evidence record and bounded task into a completed run without running providers, repairs, target apps, attempts, telemetry export, or autonomous repair.
- `[done]` Artifact-backed interface evaluation exists through `agent evaluate-interface <request-json-file>`: it requires a strict `schema_version: 1` local-only request and complete run artifacts before replay, compares Cloudflare-style, TanStack-style, and blended local interface sequences through the local JSON gateway, routes the blended path through batched `agent call-tools` script execution, feeds measured tool/byte counts into the architecture scorer, emits an experiment plan with autonomous repair disabled, and still reports no real MCP/ACP protocol support.
- `[done]` Provider adapter support certification distinguishes conformance-only adapters from supported real providers, requires conformance plus success and failure-mode smoke evidence, accepted reviews, redacted local transcript handling, and documented limitations, and does not turn on autonomous repair by default.
- `[done]` Deterministic provider adapter readiness harness composes adapter conformance with attempt-derived conformance plus success and failure-mode smoke evidence, skips smoke when conformance fails, produces a support record, and keeps autonomous repair disabled.
- `[done]` Agent run/verify attempt CLI commands can execute structured scripted attempts and reviewed-support-catalog-backed, host-allowlisted opencode-compatible command adapters through the repair loop, append attempt records, validate records, require artifact-backed stable pre-patch characterization proof before command-provider execution, resolve proof refs to local repeat evidence above the task threshold, lock command-adapter cwd to the declared source-control worktree, verify `local-git` repository root/worktree/branch/base/ancestry/clean state before provider execution, audit command-adapter `characterize`, `test`, and `verify` steps as source-control-stable, require command-adapter env to match `sandbox_policy.env.explicit`, fail closed before provider execution for unsupported `sandbox_policy.network.mode: none`, default command-adapter deadlines to `command_policy.timeouts.per_command_ms`, reject request timeouts above that policy ceiling, reject provider artifact refs outside declared evidence or task paths, reject provider stdout/stderr overflows without leaking transcripts, terminate provider child processes on timeout and output-overflow cleanup where the local OS exposes them, and reject command-adapter patch steps that mutate outside sandbox allowed paths in that worktree before controlled self-dogfood use.
- `[done]` Agent adapter readiness CLI can run conformance plus success/failure-mode smoke for a command adapter, append conformance and smoke attempts, write `agent-adapter-support.json`, and let `agent manifest --support-catalog <file>` advertise generated real-provider support state only when conformance-ref, smoke-ref, accepted-review, transcript, limitation, fixture-bound cwd/worktree, verified clean `local-git` state, source-control-stable non-patch steps, explicit env, clean provider exit, patch mutation-audit, and artifact-backed proof gates pass.
- `[done]` Human review handoff exists: `agent review-attempt` validates attempt files before accepting them, canonical `agent review-attempt-id` reviews attempts directly from sibling `agent-attempts.jsonl`, both paths append decisions to `agent-reviews.jsonl`, reject decisions append rollback audit rows when task context exists, and unsafe accept decisions are rejected without mutating review state.
- `[done]` TypeDoc API docs are configured for public runner contracts, agent-mode PublicAPI, and the opencode adapter. Full verification includes `docs:api:check` so generated API docs stay buildable without committing `docs/api` output.
- `[done]` Effect Schema pilot validates `agent-adapter-support.json` before manifest readiness consumes it. Evaluation: useful for narrow external JSON boundaries, especially agent-facing state, but keep it behind local parser helpers because the current Effect 4 beta API returns readonly decoded values and has small API-shape gotchas.
- `[done]` The opencode adapter package exposes a thin local `AgentRepairAdapter` with a default process-backed command gateway and injectable host gateway; tests prove structured provider output maps into repair-loop steps and malformed provider output becomes redacted failed steps.
- `[done]` Performance Lab can be turned back on itself in a controlled smoke: `electron-pressure` launched `bun packages/runner/src/cli/entrypoint.ts agent readiness` as a self-profile target with zero findings.
- `[done]` Generic Electron process-role attribution classifies main, renderer, GPU, utility, crashpad, and configured sidecar roles only when command-line/tree evidence is reliable; unknown roles stay explicit instead of guessed.
- `[done]` Optional CDP metrics are opt-in via config/CLI, collect renderer heap/DOM/timing metrics through a CDP endpoint, persist `cdp-metrics.jsonl`, and record bounded errors without making generic runs depend on CDP.
- `[done]` First Effect runtime pilot is intentionally narrow: the CDP metrics Infrastructure adapter uses Effect for per-renderer timeout/interruption orchestration while preserving the public promise-based collector port. Success is measured by a stalled renderer becoming a bounded artifact error, the injected transport receiving an `AbortSignal`, side-effect runtime imports staying out of Domain/PublicAPI, focused CDP tests passing, and full verification staying green.
- `[done]` Effect runtime expansion has eight additional TDD-proven placements: local opencode serve startup uses Effect for deadline/probe-timeout/external-cancel orchestration, run cleanup scope uses Effect to run deferred cleanups in LIFO order while checkpointing cleanup failures without masking the original workload failure, native diagnostics uses Effect to bound stalled external tool captures so procfs artifacts still complete, the Bun process runner uses Effect-backed timeout/abort races to terminate `run` processes instead of only bounding caller wait time, native tool resolution and Docker target checks/runs pass deadlines into that Effect-backed process boundary, desktop app workload cleanup uses Effect cause capture so stop failures are recorded without masking the primary workload failure, and the opencode adapter process gateway uses Effect-backed timeout races plus output-overflow termination.
- `[done]` Targeted technology additions now have TDD proof: `fast-check` is used only as a dev-time property-testing dependency for generated path-containment and command-audit security cases, and `devtools-protocol` is used only as a dev-time protocol fixture for CDP command drift tests. CDP metric collection uses a local structural command/result contract, so no runtime runner contract depends on generated DevTools protocol types.
- `[done]` Minimal RunnerAPI control plane can configure a target, start/cancel a run, stream status, inspect findings/artifacts, compare baselines, and export reports without owning measurement truth.
- `[done]` Knowledge-platform dashboard read model exists at the application boundary for future UI/CLI/agent control planes: it summarizes scoped trusted observations, quarantine reasons, learned heuristic/playbook priors, candidate-pack review status, model quality, and model drift without mixing data from other pack versions. Promotion is blocked when the latest model evaluation lacks candidate-vs-current comparison evidence, and persisted model-evaluation artifacts now require Brier score plus expected calibration error.
- `[done]` Governance core exists: telemetry export is default-deny, forbidden metadata is rejected even with consent, telemetry learning requires knowledge-pack-learning consent plus trusted-source metadata, prompt-injection-like telemetry values are quarantined before learning, local telemetry bundles go through a sink port with consent records, signed pack envelopes are rejected unless trusted, candidate pack promotion requires immutability, provenance, version bump, schema validation, corpus replay, optional corpus quality gates, and model comparison gates, and agent command policy rejects unsafe commands before adapter execution.
- `[done]` Hosted/self-hosted telemetry collection is packaged as an explicit opt-in loopback collector entrypoint with a deployment plan, bearer-token source mapping, no-write auth failures, per-source rate limits before ingestion, health/readiness checks, safe HTTP sink auth headers, local knowledge-base initialize/backup/restore/quarantine-rotation/compaction operations, and a collector runbook.
- `[done]` The dogfood model corpus includes contradictory-evidence fixtures for every contradiction signal currently declared by the seed knowledge pack, and quality gates can require both a minimum contradictory case count and exact contradiction-signal coverage.
- `[done]` Knowledge-platform ingestion exists for trusted telemetry learning: a local/shared knowledge-base store appends accepted observations, quarantines anonymous, consent-mismatched, unscoped, replayed, malformed, or prompt-injected envelopes with reasons, preserves bundle order in JSONL audit logs, recovers around corrupt local JSONL records without letting them participate in learning, summarizes trusted outcomes into heuristic and playbook priors, rejects candidate proposal inputs that reference unknown or disconnected heuristics/playbooks, generates reviewable candidate pack proposals without mutating canonical packs, binds approvals to candidate/current pack identity hashes, and requires a passing promotion decision before human approval can mark a candidate approved. Hosted and self-hosted upload clients use the same `TelemetrySink` port through a fail-closed HTTP ingestion sink that allows HTTPS or loopback HTTP only.
- `[done]` Hosted/self-hosted telemetry collector service boundary exists as an HTTP-shaped application handler: it accepts only `POST /v1/bundles`, requires JSON, enforces a body-size limit, rejects malformed or invalid bundles before store writes, maps requests to trusted or anonymous knowledge-base sources, and delegates accepted requests to the existing ingestion/quarantine path.
- `[done]` Shared diagnosis and assessment-layer foundations exist: normal runs can write advisory `diagnosis.json`, agent orientation consumes saved diagnosis before recomputing rankings, target configs accept orthogonal `measurement.assessments`, active security assessments fail closed without explicit opt-in, and optional `assessments.json` is in the artifact catalog and agent manifest.
- `[done]` Latest full verification after Phase 5 agent hardening completion and dogfood: `bun run verify` passed with 588 tests, both package typechecks, TypeScript diagnostics, TypeDoc API checks, doc-link checks, Knip dependency analysis, and formatting checks.

### Completed For V0

- `[done]` Knowledge pack and agent task concepts are schema-first in TypeScript. Versioned model corpora, pack compatibility checks, signed envelope loading, on-disk channel manifests, pinned pack resolution, explicit public/team/private channel locations, signed release artifacts, and promotion gates exist.
- `[done]` Agent repair attempts are lifecycle-gated, command-policy checked, source-control handoff checked, executable `local-git` worktree-state checked for command adapters, sandbox-policy checked, cwd/worktree-locked, explicit-env-gated, non-patch-source-stability-audited, and patch-mutation-audited for command adapters, conformance-tested through deterministic fixtures, provider-support certified, persisted, artifact-backed before support-catalog promotion, review-gated, and scored through golden-corpus adapter scorecards. The opencode local CLI adapter and opencode-compatible command CLI path exist behind host allowlist and repair-loop policy gates, while autonomous repair remains off by default.

### Still Open For V0

- `[later]` Add a richer graphical UI shell over the control-plane facade.
- `[later]` Add hosted/self-hosted telemetry service deployment, private/team pack channels, and release packaging.

## Action Board

Work top to bottom unless new evidence changes priority.

| Status   | Slice                                                        | Acceptance Criteria                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Verification                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[done]` | Universal target capability model                            | Added pure public contracts for target capability descriptors before adding more specific targets. The model describes language/runtime/framework tags, dialect/version/toolchain dimensions, launch or attach boundary, workload driver needs, available probes, sensitive artifact classes, support level, smoke/test/artifact evidence, limitations, and extensible ecosystem metadata. It does not add fake support claims or import target-specific infrastructure into core.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bun test packages/runner/test/target-capabilities.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts packages/runner/test/contracts.test.ts`; `bun run verify`                                                                                                                                                                                                                                                         |
| `[done]` | Ecosystem coverage catalog seed                              | Seeded a versioned coverage catalog from broad ecosystem sources: Exercism language tracks, Stack Overflow 2025 technology categories, and a framework taxonomy. The catalog classifies languages and platform concepts by tags, dialects, versions, runtimes, compilers/toolchains, IRs, package managers, and support scopes as metadata, not by hardcoded runner behavior. Unsupported and future entries remain `cataloged`, `experimental`, or `blocked` until a descriptor, adapter proof, smoke, and artifact policy exist. Use [`docs/ecosystem-coverage-catalog.md`](../../../docs/ecosystem-coverage-catalog.md) as the initial taxonomy and expand it as new ecosystems become relevant.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `bun test packages/runner/test/target-capabilities.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts packages/runner/test/contracts.test.ts`; `bun run verify`                                                                                                                                                                                                                                                         |
| `[done]` | Low-level execution and escalation policy                    | Added first-class target dimensions and catalog entries for assembly-adjacent and binary targets: CUDA, PTX, SPIR-V, x86-64, ARM64, RISC-V, ELF, PE/COFF, Mach-O, ABI, symbol/debug-info formats, accelerator APIs, ISA versions, microarchitecture, endianness, and word size. Added a pure escalation planner that can recommend dropping into instruction-level diagnostics when evidence signals point there, while blocking execution unless a matching supported diagnostic descriptor and explicit opt-in exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `bun test packages/runner/test/target-capabilities.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts packages/runner/test/contracts.test.ts`; `bun run verify`                                                                                                                                                                                                                                                         |
| `[done]` | Run-level evidence/task artifacts                            | After a completed non-cached run, findings are converted to `EvidenceRecord`s and bounded `AgentTask`s, appended to `evidence.jsonl` and `agent-tasks.jsonl`, and counted in `summary.json`/`summary.md`. Runs with no findings still produce empty files and zero counts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `bun test packages/runner/test/memory-harness/run-experiment.test.ts packages/runner/test/memory-harness/jsonl-artifact-store.test.ts packages/runner/test/contracts.test.ts`                                                                                                                                                                                                                                                             |
| `[done]` | Baseline comparison integration                              | When a compatible prior run exists and the current mode asks for comparison, the summary contains `baseline_comparison` with metric statuses. Cache hits must not start the sampler or mutate live-run artifacts beyond the summary for that run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `bun test packages/runner/test/memory-harness/baseline-cache-run.test.ts packages/runner/test/memory-harness/baseline-cache.test.ts`                                                                                                                                                                                                                                                                                                      |
| `[done]` | CI regression gate                                           | Headless runs can opt into `--ci-regression warn` or `--ci-regression fail` without changing default behavior. The gate evaluates existing `baseline_comparison` output, fails closed when a fail-mode run has no comparison or an incomplete comparison, returns process outcome `3` for regression gate failures, prints concise machine-readable reason and metric lines, keeps CI-only policy out of baseline cache keys, and prevents `cache_mode: "regression"` from refreshing the known-good baseline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `bun test packages/runner/test/memory-harness/args.test.ts packages/runner/test/memory-harness/ci-regression.test.ts packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/memory-harness/baseline-cache.test.ts packages/runner/test/memory-harness/baseline-cache-run.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts`; `bun run --cwd packages/runner typecheck`; `bun run lint:architecture` |
| `[done]` | Concrete runner API                                          | `RunnerAPI.run`, `startRun`, `readRunSummary`, `listArtifacts`, `compareBaselines`, `exportReport`, and `createSelfProfileConfig` are backed by a materialized API slice. CLI/headless composition calls through the same adapter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bun test packages/runner/test/contracts.test.ts packages/runner/test/memory-harness/runner-api.test.ts packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts`                                                                                                                                                                                                                |
| `[done]` | Agent repair lifecycle gate                                  | An agent repair attempt can run through an injected adapter, must characterize before patching, must enforce command policy and source-control handoff, must keep changed files inside allowed paths, must pass tests before verification, must meet the task success threshold before acceptance, and records accepted/rejected/inconclusive learning outcomes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `bun test packages/runner/test/agent-mode-repair-loop.test.ts packages/runner/test/agent-mode-source-control-handoff.test.ts packages/runner/test/agent-mode-command-policy.test.ts packages/runner/test/agent-mode.test.ts packages/runner/test/agent-mode-learning.test.ts packages/runner/test/agent-mode-model-evaluation.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts`                                       |
| `[done]` | Agent interface bakeoff contract                             | Safe fixtures can compare `direct-mcp`, `compressed-tools`, `code-mode`, and `hybrid` presentation modes through one artifact query surface, while the protocol-neutral tool contract defines local shadow operations for MCP-style and Code Mode/Skills-style replay, filters do-not-share artifacts, validates append-only attempts, measures tool/byte counts, requires exact evidence citations, and fails closed on non append-only mutations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `bun test packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-interface-bakeoff.test.ts`                                                                                                                                                                                                                                                                                                                |
| `[done]` | Agent interface architecture comparison                      | Cloudflare-style Code Mode MCP, TanStack-style Code Mode Skills, and a blended MCP-governed skills option can be scored for requirement fit, context efficiency, governance, skill reuse, and implementation risk. Optional protocol-neutral shadow replay measurements can inform context efficiency without claiming real MCP or Code Mode executor support, unsafe remote/source-writing options fail closed, and the generated experiment plan keeps autonomous repair disabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `bun test packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-interface-strategy-comparison.test.ts packages/runner/test/agent-interface-bakeoff.test.ts`                                                                                                                                                                                                                                               |
| `[done]` | Local JSON agent tool gateway                                | `agent tools` prints the protocol-neutral tool contract, `agent call-tool` dispatches one artifact-backed read-only or validated append-only call, and `agent call-tools` runs a bounded Code Mode/Skills-style local tool script against one run directory. Run-mode tools fail closed before script execution, sensitive artifacts remain filtered, session/evidence/run-event/feasibility/cache/outcome tools stay read-only, local JSON gateway support cannot clear real-provider gates, and the manifest keeps real MCP/ACP support marked not implemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `bun test packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/agent-mode-readiness.test.ts packages/runner/test/agent-mode-provider-adapter-support.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                                                             |
| `[done]` | Agent orientation and next-plan workflow                     | `agent orient <output-dir>` returns one compact read-only starting packet with safety gates, safe entrypoints including MCP conformance, run state counts, core agent artifacts including `run-events.jsonl`, a suggested read-only `agent call-tools` script with `listRunEvents`, and either a ranked bounded repair action or an `inspect-run-context` clean-run action. `agent plan-next <output-dir>` converts that into a concrete external-agent handoff plan with task limits, command-policy argv prefixes, TDD/verification steps, run-event inspection, and attempt request requirements only when a matching bounded task exists. Neither command enables run-mode tools, append attempts, real MCP/ACP, or autonomous repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `bun test packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/agent-mode-readiness.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                                                                                                                              |
| `[done]` | Agent target-app measurement workflow                        | `TargetAppConfig` separates target, measurement, and improvement scope. `agent improve-target --dry-run` returns a redacted no-write plan, `agent run-target --execute` runs only explicit desktop target measurement workloads, and `agent run-campaign --execute` validates campaign repair paths inside the target improvement scope before combining explicit target measurement with campaign evidence/task handoff, `agent plan-next`, `agent attempts`, and canonical `agent review-attempt-id` follow-up commands. These paths write only local artifacts and do not run providers, repairs, telemetry export, or autonomous repair. Explicit desktop commands resolve from the configured target repo dir.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `bun test packages/runner/test/contracts.test.ts packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/memory-harness/workloads.test.ts packages/runner/test/agent-mode-readiness.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                                 |
| `[done]` | Artifact-backed interface evaluation                         | `agent evaluate-interface <request-json-file>` rejects ambiguous requests, requires `schema_version: 1`, local-only requirements, append-only-or-less mutation scope, and complete run artifacts before replay. It replays Cloudflare-style, TanStack-style, and blended local shadow adapters through the local JSON gateway, routes the blended adapter through `agent call-tools`, records tool/byte measurements, scores them with the existing architecture comparison, emits a gated experiment plan, requests no mutations, and keeps real protocol support false. Shadow/interface IDs and ID-only catalogs cannot populate real provider adapter support.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bun test packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/agent-mode-readiness.test.ts packages/runner/test/agent-mode-provider-adapter-support.test.ts packages/runner/test/agent-interface-strategy-comparison.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                            |
| `[done]` | Agent attempt artifacts and adapter identity                 | Agent attempts are persisted to `agent-attempts.jsonl`, included in artifact discovery and Markdown summaries, tagged with provider-neutral adapter identity plus optional execution surface, and paired with `agent-patch-rejections.jsonl`/`agent-rollbacks.jsonl` audit rows when run-attempt policy rejects a patch or a human review rejects a patched attempt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `bun test packages/runner/test/memory-harness/jsonl-artifact-store.test.ts packages/runner/test/memory-harness/runner-api.test.ts packages/runner/test/contracts.test.ts packages/runner/test/agent-mode-repair-loop.test.ts packages/runner/test/memory-harness/cli-main.test.ts`                                                                                                                                                        |
| `[done]` | Generic Electron/Desktop entrypoint                          | A developer can run `electron-pressure` against an arbitrary command with documented args, env behavior, output root, and artifact locations. No opencode hidden routes are required for the generic path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `bun test packages/runner/test/memory-harness/developer-entrypoint.test.ts packages/runner/test/memory-harness/args.test.ts packages/runner/test/memory-harness/workloads.test.ts`                                                                                                                                                                                                                                                        |
| `[done]` | Self-profile mode                                            | Performance Lab can launch a second instrumented instance as the target while keeping the measurement runner process separate from the target and future UI process.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `bun test packages/runner/test/memory-harness/developer-entrypoint.test.ts packages/runner/test/memory-harness/args.test.ts packages/runner/test/memory-harness/workloads.test.ts`                                                                                                                                                                                                                                                        |
| `[done]` | Probabilistic model completion layer                         | A versioned corpus loads from disk, dogfood packs validate schema compatibility and metadata completeness, candidate model reports compare against baseline thresholds, release corpus quality gates require minimum case counts, accepted/rejected outcome coverage, runtime/framework/platform/app/technique coverage, and required cause/playbook coverage. Cause and solution ranking are separate: plans choose the top ranked playbook, signal quality can downweight flaky evidence, environment context can prefer applicable solutions, learned effect-size priors affect ranking within bounds, stochastic scoring is replayable by seed, calibration reports include Brier score and expected calibration error, a public linkage audit ties pack schema, corpus expectations, learning observations, and learned priors into one known model graph, telemetry envelopes are redacted before upload eligibility, and model evaluations persist as first-class run artifacts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `bun test packages/runner/test/agent-mode-model-completion.test.ts packages/runner/test/agent-mode-model-evaluation.test.ts packages/runner/test/agent-mode-learning.test.ts packages/runner/test/agent-mode-repair-loop.test.ts packages/runner/test/memory-harness/jsonl-artifact-store.test.ts packages/runner/test/contracts.test.ts`                                                                                                 |
| `[done]` | Governance core                                              | Telemetry export and knowledge-pack promotion fail closed by default. Policy tests prove no consent means no upload, unredacted or forbidden fields are rejected even with consent, prompt-injection-like telemetry values and untrusted-source learning telemetry are quarantined, local observations cannot mutate canonical packs, candidate packs cannot be promoted without schema validation, corpus replay, model comparison gates, provenance, and a version bump, and unsafe command policies reject agent repair before adapter calls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `bun test packages/runner/test/agent-mode-governance.test.ts packages/runner/test/agent-mode-command-policy.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                                                                                                                           |
| `[done]` | Telemetry sink port and local export                         | All telemetry export paths go through a `TelemetrySink` port. The first sink writes a redacted local bundle only after policy approval, stores consent records locally, and emits validation errors without network access. The CLI can export a redacted envelope locally without network access.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bun test packages/runner/test/agent-mode-telemetry-sink.test.ts packages/runner/test/memory-harness/cli-main.test.ts`                                                                                                                                                                                                                                                                                                                    |
| `[done]` | Knowledge-base ingestion and candidate proposals             | Trusted `knowledge-pack-learning` bundles can be ingested through an application service into an append-only local knowledge base. Anonymous, consent-mismatched, untrusted, prompt-injected, malformed, unscoped, replayed, source-mismatched, unknown-heuristic, unknown-playbook, or disconnected heuristic/playbook envelopes and observations are quarantined or rejected with reasons instead of contributing to priors. Trusted observations summarize into bounded heuristic/playbook learning, generate immutable candidate pack proposals, recover around corrupt local JSONL lines, and require promotion evidence bound to the exact current/candidate pack identities before approval. HTTPS and loopback HTTP ingestion sinks sit behind the same `TelemetrySink` port for hosted or self-hosted collectors without weakening local validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `bun test packages/runner/test/agent-mode-knowledge-platform.test.ts packages/runner/test/agent-mode-telemetry-sink.test.ts`; `bun run --cwd packages/runner typecheck`; `bun run test:agent-mode`                                                                                                                                                                                                                                        |
| `[done]` | GitHub telemetry contribution sink                           | A GitHub sink can open a PR containing only a policy-approved telemetry bundle and consent record. Local bundle validation runs again inside the sink before any branch/file/PR client call, and tests use a fake GitHub client with no network access.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `bun test packages/runner/test/agent-mode-telemetry-sink.test.ts`                                                                                                                                                                                                                                                                                                                                                                         |
| `[done]` | Signed knowledge-pack envelope loading                       | Signed pack envelopes include schema version, canonical digest, signer metadata, and Ed25519 signature. Tampered or untrusted envelopes are rejected before promotion; trusted candidates still pass through schema, corpus, comparison, provenance, and version gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `bun test packages/runner/test/agent-mode-signed-pack.test.ts packages/runner/test/agent-mode-governance.test.ts`                                                                                                                                                                                                                                                                                                                         |
| `[done]` | Agent mode hardening contracts                               | Autonomous repair attempts require source-control handoff and sandbox policy before patching. Fake adapters can run through deterministic conformance fixtures, and unsupported adapters fail closed on the same repair-loop enforcement path. Autonomous repair still stays off until real adapters exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `bun test packages/runner/test/agent-mode-autonomous-hardening.test.ts packages/runner/test/agent-mode-repair-loop.test.ts packages/runner/test/agent-mode-command-policy.test.ts`                                                                                                                                                                                                                                                        |
| `[done]` | Provider adapter support certification                       | A provider adapter is only supportable after conformance passes, success and failure-mode real smoke evidence passes, the passed conformance refs and smoke refs resolve to sibling `agent-attempts.jsonl` records for the same adapter, those conformance and smoke attempts have accepted reviews in sibling `agent-reviews.jsonl`, review records are created only for attempts already present in the same run's `agent-attempts.jsonl`, transcript handling is redacted local only, and limitations are documented. Support certification can clear the real-provider readiness blocker without enabling autonomous repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `bun test packages/runner/test/agent-mode-provider-adapter-support.test.ts packages/runner/test/agent-mode-provider-adapter-readiness-harness.test.ts packages/runner/test/agent-mode-readiness.test.ts packages/runner/test/agent-mode-agent-cli-workflow.test.ts`                                                                                                                                                                       |
| `[done]` | Deterministic provider adapter readiness harness             | The harness runs adapter conformance first, runs success and failure-mode smoke only after conformance passes, converts conformance and smoke repair attempts into evidence refs, emits a provider support record, skips smoke after failed conformance, and never enables autonomous repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `bun test packages/runner/test/agent-mode-provider-adapter-readiness-harness.test.ts packages/runner/test/agent-mode-provider-adapter-support.test.ts`                                                                                                                                                                                                                                                                                    |
| `[done]` | Agent-first command adapter workflow                         | `agent run-attempt` can execute an opencode-compatible command adapter only after artifact-backed stable pre-patch characterization proof is supplied, a reviewed matching support catalog is passed through `--support-catalog`, and the CLI host allowlists the provider argv prefix, proof refs resolve to local repeat evidence above the task threshold, command-adapter cwd is locked to the declared source-control worktree, `local-git` handoffs prove repository root/worktree/branch/base/ancestry/clean state before provider execution, command-adapter `characterize`, `test`, and `verify` steps are audited as source-control-stable, command-adapter env values must match `sandbox_policy.env.explicit`, unsupported `network: none` fixtures fail before provider execution, command timeouts default to and cannot exceed `command_policy.timeouts.per_command_ms`, provider artifact refs must be safe relative paths inside declared evidence or task paths, nonzero provider exits and stdout/stderr output overflows become failed steps before stdout JSON can be accepted, timeout and output-overflow cleanup terminates provider child processes where the local OS exposes them, command-adapter patch steps are audited against that worktree and sandbox allowed paths, `agent adapter-readiness` uses the same pre-patch characterization, host, fixture-bound cwd, source-control state, non-patch source stability, env, network-none, timeout, artifact-ref, exit, output, cleanup, and patch audit gates across isolated conformance and smoke worktrees before generating conformance-backed, smoke-backed, review-backed support state plus concrete `review-attempt-id` handoff commands for `agent manifest --support-catalog`, env-injecting, network-none, timeout-widening, artifact-leaking, nonzero-exiting, output-flooding, child-process-leaking, and sandbox-escaping adapters stay below `supported`, and `agent review-attempt-id` records human accept/reject decisions only after validating attempts that already exist in the same run's `agent-attempts.jsonl`. | `bun test packages/runner/test/agent-mode-agent-cli-workflow.test.ts packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/contracts.test.ts packages/runner/test/agent-mode-readiness.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                            |
| `[done]` | Golden corpus expansion                                      | Golden corpus covers all five dogfood causes/playbooks, multiple runtimes, frameworks, platforms, app types, techniques, accepted outcomes, and a rejected false-positive-style case. Release corpus quality gates enforce that coverage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `bun test packages/runner/test/agent-mode-model-completion.test.ts packages/runner/test/agent-mode-model-evaluation.test.ts`                                                                                                                                                                                                                                                                                                              |
| `[done]` | On-disk knowledge-pack distribution                          | On-disk channel manifests include compatibility, migration metadata, trusted signers, pinned versions, pinned digests, and relative envelope paths. The local store rejects untrusted or digest-mismatched pins before activation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `bun test packages/runner/test/agent-mode-signed-pack.test.ts`                                                                                                                                                                                                                                                                                                                                                                            |
| `[done]` | First real provider adapter                                  | The opencode local CLI adapter implements `AgentRepairAdapter` with a default process-backed command gateway, optional host injection, conformance support, success and failure-mode smoke certification metadata, bounded provider output, command-drift rejection, and redacted malformed transcripts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `bun test packages/opencode-adapter/test/opencode-agent-adapter.test.ts packages/opencode-adapter/test/opencode-adapter.test.ts`                                                                                                                                                                                                                                                                                                          |
| `[done]` | Electron role attribution                                    | Main, renderer, GPU, utility, crashpad, and configured sidecar roles are classified only when evidence is reliable; unknown roles remain explicit instead of guessed. Process-tree samples include compact role summaries when reliable roles are present and omit raw command lines from sample metadata.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `bun test packages/runner/test/memory-harness/electron-process-roles.test.ts packages/runner/test/memory-harness/process-tree-sampler.test.ts`                                                                                                                                                                                                                                                                                            |
| `[done]` | Optional CDP metrics                                         | CDP collection is opt-in and records renderer heap/DOM/timing metrics into optional `cdp-metrics.jsonl` without making CDP a hard dependency for generic runs. Collector errors are bounded artifact records.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `bun test packages/runner/test/memory-harness/cdp-metrics.test.ts packages/runner/test/memory-harness/run-experiment.test.ts packages/runner/test/memory-harness/jsonl-artifact-store.test.ts packages/runner/test/contracts.test.ts`                                                                                                                                                                                                     |
| `[done]` | Effect runtime pilot for CDP collection                      | Effect is used only inside the CDP Infrastructure adapter, not public contracts or pure Domain code. A stalled renderer command is interrupted through `AbortSignal`, records a bounded timeout error sample, does not block other renderer samples, and preserves the existing promise-based `CdpMetricsCollector` port.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `bun test packages/runner/test/memory-harness/cdp-metrics.test.ts`; `bun packages/runner/src/cli/entrypoint.ts modules check .`; `bun run verify`                                                                                                                                                                                                                                                                                         |
| `[done]` | Effect runtime expansion for bounded process/lifecycle edges | Effect is now used only where TDD proved concrete behavior: local opencode startup waits abort before the serve-start deadline, deferred run cleanups checkpoint cleanup failures without replacing the workload failure, stalled native diagnostic captures become bounded artifact errors, `ProcessRunner.run` timeout/abort cancellation terminates spawned processes, native tool resolution and Docker calls pass deadlines into that boundary, desktop workload cleanup records stop failures without masking primary failures, and the opencode adapter gateway terminates timed-out or output-overflowing providers. Public ports remain promise-shaped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `bun test packages/runner/test/memory-harness/native-tool-resolver.test.ts packages/runner/test/memory-harness/platform-targets.test.ts packages/runner/test/memory-harness/workloads.test.ts packages/opencode-adapter/test/opencode-agent-adapter.test.ts --timeout 15000`; `bun run verify`                                                                                                                                            |
| `[done]` | Pragmatic supporting technologies                            | Add only low-blast-radius dependencies with focused proof: `fast-check` generates adversarial policy/path/audit cases, and `devtools-protocol` type-checks CDP command names/result subsets. DuckDB, Playwright, OpenTelemetry, XState, and Testcontainers remain later candidates until a product slice proves they reduce code or expose better evidence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `bun test packages/runner/test/agent-mode-policy-properties.test.ts packages/runner/test/memory-harness/cdp-metrics.test.ts`; `bun run --cwd packages/runner typecheck`                                                                                                                                                                                                                                                                   |
| `[done]` | API docs and Effect Schema JSON-boundary pilot               | TypeDoc can generate public API docs for runner contracts, agent-mode PublicAPI, and the opencode adapter. Effect Schema validates the generated support catalog before manifest readiness consumes it and fails closed on malformed supported-adapter IDs. Keep future schema use scoped to external JSON boundaries until another TDD slice proves broader value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `bun run docs:api:check`; `bun test packages/runner/test/agent-mode-agent-cli-workflow.test.ts`; `bun run typecheck:diagnostics`; `bun run verify`                                                                                                                                                                                                                                                                                        |
| `[done]` | Minimal UI/control-plane contract                            | A control-plane facade over `RunnerAPI` can configure a target, start/cancel a run, stream status, inspect findings, compare baselines, and export artifacts. The control plane does not own measurement truth; a richer graphical UI remains a later shell over this contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `bun test packages/runner/test/memory-harness/runner-api.test.ts packages/runner/test/contracts.test.ts`                                                                                                                                                                                                                                                                                                                                  |
| `[done]` | Knowledge platform dashboard contract                        | Future UI, CLI, CI, and agent surfaces can consume one application-level read model for telemetry learning, promotion queue state, model quality, and drift. The read model scopes observations/proposals/reviews/evaluations to the current pack version, reports missing evidence as not ready, blocks promotion on missing model comparison gates, and requires calibration metrics in persisted model-evaluation artifacts instead of treating absent calibration as zero.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `bun test packages/runner/test/agent-mode-knowledge-dashboard.test.ts packages/runner/test/contracts.test.ts`; `bun run --cwd packages/runner typecheck`; `bun run test:agent-mode`                                                                                                                                                                                                                                                       |

## Feature Stack Roadmap

The roadmap is ordered by dependency, not ambition. Do not build upload, GitHub contribution, autonomous repair, or pack distribution before the governance gates that make those paths safe by default.

### Phase 1: Governance Core

- `[done]` Add a telemetry export policy gate with default-deny behavior.
- `[done]` Add forbidden-field scanning for paths, raw command lines, env vars, source snippets, prompts, secrets, heap snapshot refs, native dump refs, and process log refs.
- `[done]` Require explicit consent type before local export or upload eligibility.
- `[done]` Reject telemetry envelopes whose `redaction_status` is not `redacted`.
- `[done]` Add tests proving forbidden fields are rejected even when consent is present.
- `[done]` Prevent local observations from mutating canonical packs by requiring candidate pack immutability at promotion time.
- `[done]` Add a candidate-pack promotion contract: schema validation, compatibility check, corpus replay, model comparison gates, provenance, and version bump.
- `[done]` Enforce agent task command policy before adapter execution.

### Phase 2: Telemetry Stack

- `[done]` Add a `TelemetrySink` port owned by the application boundary.
- `[done]` Implement a `local-file` sink that writes policy-approved, redacted bundles for preview and manual sharing.
- `[done]` Add local consent records with consent type, pack version, timestamp, and sink.
- `[done]` Add telemetry preview/export CLI commands.
- `[done]` Add a bundle schema and validator suitable for local, GitHub, hosted, and enterprise sinks.
- `[done]` Add a `github-pr` sink that creates a branch/PR with a validated bundle.
- `[done]` Add hosted and self-hosted HTTP ingestion sink adapters behind the same sink contract.
- `[done]` Add an ingestion application service that writes trusted learning telemetry to an append-only knowledge base and quarantines rejected telemetry.
- `[done]` Add a hosted/self-hosted collector service boundary that receives HTTP-shaped bundle submissions and delegates to the ingestion service.
- `[done]` Add packaged hosted/self-hosted collector deployment, auth/rate-limit policy, storage operations, and runbooks.

### Phase 3: Knowledge Pack Distribution

- `[done]` Add an on-disk pack loader and pack manifest format.
- `[done]` Add signature and trust metadata.
- `[done]` Reject unsigned or untrusted packs by default.
- `[done]` Support pinned pack versions for CI and regulated environments.
- `[done]` Support private/team pack locations through explicit local channel locations with manifest visibility checks.
- `[done]` Add migration and version compatibility tests.
- `[done]` Add signed release artifacts that bind a channel pin, signed envelope, signer, digest, release metadata, and notes.

### Phase 4: Corpus And Model Quality

- `[done]` Expand the golden corpus beyond the dogfood smoke fixture.
- `[done]` Add false-positive cases.
- `[done]` Add broader contradictory-evidence fixtures.
- `[done]` Add language, framework, runtime, app type, and technique metadata.
- `[done]` Add calibration regression tests by confidence bucket.
- `[done]` Add quality thresholds per pack.
- `[done]` Add candidate-vs-current comparison reports for pack promotion.
- `[done]` Require corpus replay before signed pack release.

### Phase 5: Agent Mode Hardening

- `[done]` Add command allow/deny policy contract and pre-adapter enforcement.
- `[done]` Add source-control handoff contract.
- `[done]` Enforce source-control handoff policy before agent patch execution.
- `[done]` Add sandbox execution policy enforced by the runner process.
- `[done]` Add adapter conformance suite.
- `[done]` Add deterministic fake-agent tests that run the conformance corpus.
- `[done]` Add the first real adapter behind the conformance suite.
- `[done]` Add a command-adapter CLI path for controlled self-dogfood attempts.
- `[done]` Add adapter readiness CLI support-catalog generation.
- `[done]` Add human review accept/reject handoff artifacts.
- `[done]` Add rollback and patch rejection artifacts: `agent run-attempt` writes `agent-patch-rejections.jsonl` plus `agent-rollbacks.jsonl` for non-accepted attempts, and review rejection writes `agent-rollbacks.jsonl` for patched attempts with task rollback context.
- `[done]` Add experimental local JSON tool gateway for protocol-neutral shadow replay.
- `[done]` Add artifact-backed interface evaluation for Cloudflare/TanStack/blended local shadow replay.
- `[done]` Add golden-corpus adapter scorecards.
- `[done]` Expose MCP/ACP-compatible read-only agent tools through the supported MCP 2025-06-18 stdio server plus ACP bridge descriptor; append/run tools remain disabled and Performance Lab does not claim to be a full ACP coding-agent server.
- `[done]` Keep autonomous repair off after Phase 5 hardening gates pass until a future explicit release changes the default policy.

### Phase 6: Product And Diagnostics Expansion

- `[done]` Add a minimal RunnerAPI control-plane facade for target configuration, start/cancel, status streaming, run inspection, baseline comparison, and report export.
- `[done]` Add a knowledge-platform dashboard read model for telemetry learning, candidate promotion, model evaluation, and drift surfaces.
- `[later]` Add run setup, artifact browser, finding/hypothesis view, model evaluation view, telemetry preview/consent UI, agent task/attempt view, and baseline comparison view.
- `[done]` Add Electron process-role attribution with explicit unknown roles when evidence is weak.
- `[done]` Add optional CDP metrics.
- `[later]` Add scripted workflow adapters.
- `[done]` Add initial CI regression mode over existing baseline comparison output.
- `[later]` Add a release-gate self-profile suite.
- `[done]` Add a universal target descriptor, ecosystem coverage catalog, and support-matrix generator for command, endpoint, UI/device, runtime, data system, integration, infrastructure, and domain-specific target families.
- `[done]` Add orthogonal run assessment contracts for correctness, resources, security, reliability, observability, supply chain, startup, compatibility, accessibility, and agent safety without creating new speed/memory mode combinations.
- `[later]` Generate first `assessments.json` results from existing correctness, resource, security, reliability, and agent-safety evidence, then feed those results into diagnosis and agent planning.
- `[later]` Add protocol/workflow adapter SDKs for browser/web, mobile, CLI/TUI, desktop GUI, HTTP/WebSocket/gRPC, queues/streams, databases/caches/search, games/simulations, embedded/remote-control, and platform-hosted plugin apps.
- `[later]` Add full/write-capable agent-protocol bridges beyond the current read-only MCP stdio plus ACP bridge descriptor, so MCP, ACP, A2A-style, CLI, and custom coding agents can eventually use the same evidence, task, attempt, and verification artifacts under explicit policy gates.
- `[done]` Add seed runtime/framework pack coverage for Node, React, Electron, WebSocket/HTTP, file watchers, IPC, and startup performance.
- `[later]` Add deeper native resource growth packs and larger ecosystem-specific corpus coverage.
- `[later]` Graduate the industry-standard harness backlog when evidence supports it: statistical repeat design, CI gate policy, historical baselines, workload/scenario SDK, opt-in traces/profiles, offline reports, environment fingerprints, overhead calibration, retention policy, observability export, and multi-objective campaigns.

## V0 Definition Of Done

- `[x]` A generic Electron/Desktop app can be configured and profiled without opencode-specific routes.
- `[x]` opencode can still run through its deep adapter with existing behavior preserved.
- `[ ]` The UI, CLI, CI integration, and agents can all use the same runner API. The control-plane contract exists; visual UI and CI adapters remain open.
- `[ ]` The runner process is isolated from any UI/control-plane process. Self-profile keeps runner and target separate; a real UI process boundary smoke remains open.
- `[x]` Run artifacts include evidence records, not just summary text.
- `[x]` Agent repair task export is machine-readable and includes TDD requirements.
- `[x]` Baseline comparison works for at least one workload.
- `[x]` Self-profile mode launches a second instrumented instance.
- `[x]` Existing artifact names and old workload names remain compatible.

Do not mark V0 complete because a type or placeholder exists. Mark it complete only when a real run path, artifact path, and verification test exist.

## Production Readiness Bar

Production-grade does not mean the harness runs against live production systems by default. It means teams can trust it on production-grade codebases, CI, release candidates, packaged apps, and sensitive local environments without surprising behavior.

Default stance:

- local-first
- offline-capable
- telemetry off
- agent repair off
- destructive cleanup limited to harness-owned output directories
- expensive probes opt-in
- schemas versioned
- failures explicit and recoverable
- reports explain uncertainty instead of hiding it

### Supported Target Matrix

The first production-ready release should declare support instead of implying it.

Long-term target compatibility should be capability-based rather than language-based:

| Compatibility Level              | What It Means                                                                                                                                                                            | Example Target Families                                                                                                                                                                                                                                                                                               | Support Bar                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Black-box command/process target | Performance Lab can start or attach to a process, run a declared workload, collect process-tree/resource/timing evidence, compare baselines, and produce findings without source access. | CLI, TUI, desktop GUI, backend service, worker, batch job, cron job, message consumer, game/server process, developer tool, compiler, data pipeline command, monolith, modular monolith, microservice process, serverless emulator, containerized app, local database/cache/search instance, mainframe/batch wrapper. | Target descriptor schema, env policy, process lifecycle, cleanup, artifact sensitivity labels, and at least one fake plus one real smoke for the target family before support is claimed. |
| Endpoint/protocol target         | A workload adapter exercises an exposed boundary and records request/response/timing/resource evidence while the core runner remains language-neutral.                                   | REST, GraphQL, gRPC, tRPC, WebSocket, webhooks, Slack/Discord/customer-support bots, voice/IVR endpoints, queues, Kafka/RabbitMQ/SQS/Pub/Sub consumers, real-time collaboration servers, streaming/event systems, integration services, middleware, API gateways.                                                     | Protocol adapter contract, fake protocol fixture, timeout/cancellation tests, redaction tests, and documented unsupported fields or auth requirements.                                    |
| UI/device/platform-hosted target | A workflow adapter drives a UI or host platform with explicit opt-in tools and records local artifacts without polluting target measurements.                                            | Frontend/web apps, browser extensions, mobile apps, React Native, Flutter, Kotlin Multiplatform, Electron, Tauri, Qt, WPF, SwiftUI, JavaFX, Figma/plugin-style apps, games, AR/VR/XR, kiosks, embedded UI, desktop/mobile GUI apps.                                                                                   | Driver isolation, user-consented automation, no secret/env inheritance by default, artifact sensitivity labeling, and cross-platform smoke where the family claims support.               |
| Runtime/deep diagnostic target   | A runtime adapter adds profiler, heap, trace, allocation, thread, file/socket, DB, cache, or domain-specific evidence beyond black-box process metrics.                                  | Node, browser/CDP, JVM, .NET, Python, Go, Rust, native/C/C++, database engines, key-value stores, search/vector/graph/time-series systems, ML inference servers, recommendation systems, simulation/control systems, payment/identity/security systems where safe local diagnostics exist.                            | Opt-in capture, size/time bounds, cleanup, sensitive artifact policy, adapter conformance fixture, and one real smoke before findings rely on deep evidence.                              |
| White-box repair target          | An agent can inspect source and attempt a bounded repair only after measurement evidence, source-control handoff, allowed paths, required tests, and verification gates exist.           | Any language or architecture style: layered, Clean, hexagonal, vertical slice, plugin, event-driven, CQRS, event sourcing, monolith, modular monolith, microservices, serverless, infrastructure-as-code, CI/CD, developer tooling, ML/AI pipelines, enterprise systems.                                              | `characterize -> patch -> test -> verify`, clean worktree policy, sandbox/path/command gates, repeat characterization proof, accepted review, and no autonomous default.                  |
| Agent interoperability surface   | External agents consume the same artifacts and tools through protocol-neutral contracts plus real protocol bridges when they pass conformance.                                           | Codex, Copilot, opencode, Claude Code, Cursor, Windsurf, Devin, OpenHands, Aider, Continue, Goose, Cline, ACP-compatible agents, MCP-compatible clients, A2A-style agent ecosystems, CLI agents, editor agents, custom enterprise agents.                                                                             | Local JSON gateway first, then real protocol bridge conformance, read/share policy filtering, append/run-mode gating, support catalogs, accepted reviews, and adapter scorecards.         |

Universal compatibility should be built from small capability contracts, not one large target interface with dozens of optional methods:

| Planned Contract             | Responsibility                                                                                                                                                                                                           | Existing Seed To Map First                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `TargetCapabilityDescriptor` | Stable target-family identity, ecosystem tags, dialect/version/toolchain dimensions, compatibility level, launch/attach shape, supported measurements, artifact sensitivity, limitations, smoke refs, and support level. | `RunnerTarget`, target env policy, subject metadata, artifact sensitivity catalog, and adapter support records. |
| `TargetLauncher`             | Start, attach to, or connect to the target through an explicit command, URL, container, simulator, device bridge, or protocol connector.                                                                                 | `ProcessRunner`, desktop app driver, Docker Linux target, opencode serve driver.                                |
| `WorkloadDriver`             | Declare setup, warmup, measure, teardown, parameter matrix, cleanup policy, and required target capabilities without knowing the target implementation language.                                                         | Current `Workload` and `WorkloadContext`.                                                                       |
| `ProbeCollector`             | Collect process, resource, endpoint, UI, runtime, data-store, queue, trace, profiler, or device evidence behind an opt-in boundary with bounded timeout and cleanup behavior.                                            | `MemorySampler`, `ResourceCollector`, `CdpMetricsCollector`, `NativeDiagnosticsCollector`, snapshot trigger.    |
| `EvidenceMapper`             | Convert target-specific observations into common evidence records, findings, baseline metrics, uncertainty notes, and next actions without leaking source or sensitive artifact content.                                 | Artifact reporting findings, evidence records, baseline comparison, CI regression gate.                         |
| `RepairContextProvider`      | Describe source-control handoff, allowed paths, required tests, verification command, reference sources, and agent instructions when white-box repair is allowed.                                                        | `TargetAppConfig.improvement_scope`, `agent repair-context`, command policy, source-control handoff.            |
| `SupportMatrixProvider`      | Generate `supported`, `experimental`, `cataloged`, `blocked`, or `deprecated` status from descriptors, smoke evidence, known limitations, and artifact policies.                                                         | Agent provider support catalog and release checklist.                                                           |

The ecosystem catalog should be a metadata input to those contracts. [Exercism tracks][exercism-tracks] provide broad language coverage, the [Stack Overflow 2025 technology survey][so-2025-technology] gives current usage signals across languages, frameworks, databases, cloud and tools, and [framework taxonomies][bairesdev-frameworks] help seed framework/application-family tags. The initial taxonomy lives in [`docs/ecosystem-coverage-catalog.md`](../../../docs/ecosystem-coverage-catalog.md). None of those sources should make an entry supported by themselves; they only help decide which catalog entries and adapter proofs to prioritize.

Minimum supported matrix for V0:

- Host operating systems: Windows, macOS, Linux, and WSL when Bun and required OS process tools are available.
- Target type: local desktop command, Electron dev command, packaged Electron app, or opencode adapter run.
- Measurement modes: memory, speed, combined.
- Artifact format: local filesystem JSON/JSONL/Markdown.
- Network model: local loopback only unless a workload explicitly documents otherwise.
- CI model: headless runs can opt into deterministic regression gate output with `--ci-regression warn|fail`; regression gate failures use exit code `3`.

Each supported row needs:

- one automated contract or unit test
- one documented smoke command
- known limitations
- artifact examples or fixtures

Anything outside the declared matrix should be labeled experimental in reports and docs.

### Security And Data Handling

The harness must be safe to run in private repositories by default.

Required policies:

- Do not upload anything without explicit consent.
- Do not collect source code, file contents, secrets, raw env vars, full command lines, identifying paths, heap snapshots, or native dumps for telemetry by default.
- Treat heap snapshots, process logs, native diagnostics, manifests, and command args as sensitive local artifacts.
- Keep artifact paths local and visible in reports.
- Redact secrets from previewable telemetry envelopes before upload is possible.
- Keep target app env construction explicit and testable.
- Do not pass the user's full environment to target apps unless an env policy explicitly allows it.
- Store run artifacts under a harness-owned output directory.
- Delete only harness-owned output directories during cleanup.
- Never let agent mode run broad or destructive commands unless a future policy system explicitly allows them.

Security work items:

| Status    | Item                           | Acceptance Criteria                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[done]`  | Env policy contract            | `RunnerConfig` and `HarnessConfig` define whether target env is inherited, allowlisted, or explicitly supplied. Default target launches use `allowlist`, `--target-env` supplies explicit pairs, `--target-env-allow` extends the allowlist, and `--target-env-policy inherit` is required before the user's full parent env is passed through. Verified by `bun test packages/runner/test/memory-harness/args.test.ts packages/runner/test/memory-harness/process-runner.test.ts packages/runner/test/memory-harness/workloads.test.ts packages/runner/test/memory-harness/desktop-app-driver.test.ts packages/runner/test/memory-harness/local-opencode-driver.test.ts packages/runner/test/contracts.test.ts packages/runner/test/memory-harness/baseline-cache.test.ts`. |
| `[done]`  | Artifact sensitivity labels    | Artifact catalog and Markdown summaries label sensitive artifact classes so users know what is safe to share. Verified by `bun test packages/runner/test/memory-harness/jsonl-artifact-store.test.ts packages/runner/test/memory-harness/runner-api.test.ts packages/runner/test/contracts.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `[later]` | Telemetry preview schema       | Preview payload proves redaction before upload exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `[done]`  | Agent command policy           | V1 contract exists for default-deny command execution, allowed/blocked prefixes, env, network, cwd, timeout, output, and destructive-cleanup rules. Repair attempts validate task-declared commands before adapter execution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `[next]`  | Full agent sandbox enforcement | Runner-owned command execution enforces network, filesystem, timeout, output, and cleanup boundaries at process/runtime level. Existing command-adapter cwd/worktree locking, explicit env enforcement, network-none fail-closed gating, per-command timeout policy anchoring, nonzero-exit rejection, output-overflow rejection, and worktree mutation audits fail closed for source-path writes outside sandbox allowed paths; remaining unsupported sandbox features, including total-attempt deadlines and real network isolation, must fail closed or keep an adapter below `supported`.                                                                                                                                                                                |

### Reliability And Failure Modes

Production-grade runs should fail loudly, cleanly, and with enough artifact state to debug.

Required behavior:

- Target launch failure writes a skipped or failed step with command, cwd, exit code, and bounded stdout/stderr tails.
- Workload failure stops sampling, runs cleanup, stops target processes where possible, and preserves partial artifacts.
- Hung target and hung probe paths have timeouts.
- Snapshot and native diagnostic failures are recorded as artifacts/findings instead of crashing routine runs.
- Cache hits do not start background samplers or mutate live-run telemetry after summary generation.
- Partial/corrupt baseline entries are ignored with a recorded reason, not trusted silently.
- Cancelled runs stop the target, stop sampling, write a terminal state, and keep partial artifacts readable.

Failure state vocabulary to add to summaries:

- `completed`
- `completed-with-warnings`
- `skipped`
- `failed`
- `cancelled`
- `cached`

### Schema And Compatibility Governance

Artifact schemas are product contracts.

Rules:

- Every persisted schema gets a `schema_version` before external UI/CI integrations depend on it.
- Add fields instead of changing meanings.
- Removing or renaming fields requires a compatibility migration note, tests, and one release of overlap.
- Artifact readers must tolerate unknown fields.
- Required artifact files must be documented in this file and in user-facing docs.
- Baseline compatibility uses harness compatibility version plus stable target/workload/system inputs.
- Knowledge packs have their own pack version and compatibility range.

Production release gates:

- contract tests for manifest, summary, evidence, agent tasks, and baseline comparison
- fixture-based reader tests for at least one old artifact version once versions exist
- generated example artifacts checked into a fixture or golden-output test where practical

### Operational UX

Production users need safe defaults and clear next actions.

Required report qualities:

- State whether the run completed, failed, skipped, or used cache.
- Show the exact workload, mode, target kind, duration, and output directory.
- Show artifact sensitivity warnings for heap snapshots, native diagnostics, process logs, and manifests.
- Separate measured facts from hypotheses.
- Explain missing data, unsupported probes, and experimental metrics.
- Show baseline compatibility status and comparison source when used.
- Give one or more next actions for every warning or critical finding.
- Avoid claiming root cause unless the evidence is deterministic.

First-run/default behavior:

- default to local-only artifacts
- default telemetry off
- default agent repair off
- default snapshot capture off
- default native diagnostics off
- warn before enabling expensive or sensitive probes in any future UI

### CI And Enterprise Readiness

CI and enterprise users need reproducibility, policy controls, and deterministic outcomes.

Required capabilities before a production CI claim:

- documented exit codes
- no-network mode
- pinned harness version
- pinned knowledge pack versions
- configurable output directory
- machine-readable summary and baseline comparison
- ability to fail, warn, or report-only on regressions
- project/org policy to disable telemetry
- project/org policy to disable agent repair
- artifact retention guidance

Proposed exit code shape:

- `0`: run completed and no configured gate failed
- `1`: harness/config/internal error
- `2`: target or workload failed
- `3`: regression gate failed
- `4`: cancelled
- `5`: unsupported environment or missing required tool

CI regression mode now locks `3` for configured regression gate failure. The remaining nonzero codes are still proposed until harness/config, target/workload, cancellation, and unsupported-environment errors are routed through the same result contract.

### Release Gates

Before calling a build production-ready, run:

```bash
bun run verify
```

Required release checklist:

- `[x]` full test suite passes
- `[x]` typecheck passes
- `[ ]` generic Electron/Desktop smoke run succeeds on at least one supported host OS
- `[ ]` opencode adapter compatibility smoke run succeeds
- `[ ]` artifact schema fixtures are readable
- `[ ]` baseline comparison fixture passes
- `[ ]` cancelled/failed run behavior is tested
- `[ ]` docs list supported matrix and known limitations
- `[ ]` telemetry remains off by default
- `[x]` sensitive artifact warnings are present

For later releases, add self-profile release gates for startup, idle, report generation, agent-task generation, and baseline comparison.

## Product Decisions Needed

These are more taste, policy, or positioning than pure engineering. Conservative defaults are listed so implementation can proceed, but they should be confirmed before public release.

| Decision               | Conservative Default                                                                            | Why It Matters                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Production positioning | "Safe for production-grade codebases and release candidates", not "run against live production" | Avoids implying the tool should attach to live user workloads by default.                                             |
| Telemetry posture      | Off by default, diagnostic outcome sharing as a separate opt-in                                 | Builds trust and keeps enterprise adoption possible.                                                                  |
| Artifact retention     | Keep local artifacts until the user deletes them; future UI can offer retention policies        | Performance debugging needs history, but storage and sensitivity matter.                                              |
| Env policy             | Explicit env plus small allowlist by default; inherited env requires opt-in                     | Reduces secret leakage and improves reproducibility.                                                                  |
| CI gate defaults       | Report-only by default; fail-on-regression requires explicit threshold config                   | Prevents early noisy adoption from blocking teams unexpectedly.                                                       |
| Agent mode default     | Export task only; no auto-patching until V1                                                     | Keeps the product credible while repair verification matures.                                                         |
| Agent-first posture    | Yes: agent-first, not agent-only                                                                | Agents should get first-class schemas, commands, and manifests; humans, UI, and CI should consume the same artifacts. |
| Support promise        | Support declared matrix only; everything else experimental                                      | Prevents vague production claims.                                                                                     |
| UI tone                | Diagnostic, calm, evidence-first; no dramatic root-cause claims                                 | Matches the uncertainty-heavy nature of performance work.                                                             |

## Non-Negotiables

- Preserve the existing `memory:harness` command, workload names, artifact file names, hidden route behavior, and JSON payload shapes unless a compatibility migration is explicit.
- Use TDD. Add characterization tests before refactoring current behavior, then tests for new behavior before implementation.
- Keep the Clean Architecture shape guarded by `modules/slice-registry.ts` and `test/memory-harness/modular-monolith.test.ts`:
  - `Domain`: policies and domain types owned by a slice
  - `Application`: orchestration and workload behavior for the slice
  - `Infrastructure`: Bun, OS, filesystem, Electron/CDP, cache, and process adapters
  - `PublicAPI`: stable slice exports without infrastructure leakage
  - legacy `core`, `use-cases`, `infrastructure`, and `workloads` paths remain compatibility shims or composition edges
- Add abstractions only when they separate a real boundary, support reuse, or protect existing behavior.
- Prefer additive changes and compatibility aliases. opencode workloads should become presets over general primitives, not broken or renamed.
- Keep the measurement runner separate from any future GUI process so the UI does not pollute target app measurements.
- Keep telemetry opt-in, previewable, redacted by default, and separable from local diagnostic behavior.
- Confidence scores do not replace evidence. Findings must show measured facts and explain why a hypothesis was selected.

## Runner And Artifact Contracts

These are product APIs. Keep them stable, versioned when needed, and tested before broad UI workflows or extra adapters depend on them.

| Contract                               | Current Owner                                                                                          | Status          | Notes                                                                                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RunnerConfig`                         | `packages/runner/src/contracts/index.ts`                                                               | `[in-progress]` | Covers desktop and self-profile targets, workload, mode, duration, cache mode, output root, target env policy, and optional CDP metric intent. Needs contract versioning before external UI use.                                     |
| `RunnerAPI`                            | `packages/runner/src/contracts/index.ts`, `modules/runner-api`                                         | `[done]`        | Type and materialized API/control-plane slice exist. CLI/headless composition routes through it; future visual UI, CI, and agent adapters can share this path.                                                                       |
| `RunArtifactSchema`                    | `packages/runner/src/contracts/index.ts`                                                               | `[in-progress]` | Type exists, run-level evidence/task artifacts are populated, optional CDP metric artifacts are cataloged, and artifact sensitivity metadata is cataloged. A stable artifact manifest file remains open.                             |
| `EvidenceRecord`                       | `packages/runner/src/contracts/index.ts`                                                               | `[done]`        | Separates measured facts, symptoms, hypotheses, repairs, verification, and outcome. Finding-to-evidence mapping is wired into completed runs.                                                                                        |
| `AgentTask`                            | `packages/runner/src/contracts/index.ts`                                                               | `[done]`        | Bounded TDD process is enforced structurally as `characterize`, `patch`, `test`, `verify`, and conservative tasks are exported from actionable findings.                                                                             |
| `AgentRepairAttempt`                   | `packages/runner/src/contracts/index.ts`, `modules/agent-mode/Application/repair-loop.ts`              | `[done]`        | Lifecycle gate exists for injected adapters, scope validation, verification threshold acceptance, provider-neutral adapter identity, persisted attempt artifacts, and local learning observation output.                             |
| `AgentInterfaceBakeoff`                | `modules/agent-mode/Domain/agent-interface-bakeoff.ts`                                                 | `[done]`        | Safe fixture, query, strategy, scoring, exact evidence citation, and mutation-policy contracts exist for comparing direct MCP, compressed tools, code mode, and hybrid modes before real providers or autonomous repair are enabled. |
| `AgentInterfaceArchitectureComparison` | `modules/agent-mode/Domain/agent-interface-strategy-comparison.ts`                                     | `[done]`        | Cloudflare-style Code Mode MCP, TanStack-style Code Mode Skills, and a blended approach can be scored against Performance Lab's local-only self-dogfood requirements before building a real MCP server or Code Mode executor.        |
| `KnowledgePack`                        | `modules/agent-mode/Domain/knowledge-pack.ts`, `modules/agent-mode/Domain/model-evaluation.ts`         | `[done]`        | Dogfood pack exists in code with schema versioning, compatibility validation, signed distributable pack loading, public/team/private channel locations, pinned versions, and signed release artifacts.                               |
| `ModelCorpus`                          | `modules/agent-mode/Domain/corpus.ts`, `modules/agent-mode/Infrastructure/local-model-corpus-store.ts` | `[done]`        | Versioned corpus fixtures load from disk and feed model evaluation reports.                                                                                                                                                          |
| `ModelEvaluationArtifact`              | `packages/runner/src/contracts/model-evaluation.ts`                                                    | `[done]`        | Persisted model-quality reports require top-k cause/playbook metrics, Brier score, expected calibration error, calibration buckets, and optional candidate-vs-current comparison gates.                                              |
| `TelemetryEnvelope`                    | `modules/agent-mode/Domain/telemetry.ts`                                                               | `[done]`        | Redacted preview envelopes exist with upload eligibility derived from explicit diagnostic or knowledge-learning consent. Consent UI remains future work; local-file, GitHub PR, and HTTP sink transports exist behind policy gates.  |
| `TelemetryBundle`                      | `modules/agent-mode/Domain/telemetry-bundle.ts`, `modules/agent-mode/Application/telemetry-export.ts`  | `[done]`        | Bundles carry consent records and pass local validation before local-file, GitHub PR, or HTTP ingestion sinks can submit them.                                                                                                       |
| `TelemetryCollectorService`            | `modules/agent-mode/Application/telemetry-collector.ts`                                                | `[done]`        | HTTP-shaped application boundary receives hosted/self-hosted bundle submissions, validates request shape, enforces size/content-type policy, and delegates ingestion/quarantine to the knowledge-base service.                       |
| `KnowledgeBaseObservation`             | `modules/agent-mode/Domain/knowledge-base.ts`, `modules/agent-mode/Application/telemetry-ingestion.ts` | `[done]`        | Trusted learning telemetry becomes append-only observations; rejected telemetry is quarantined with reasons; aggregate observations produce reviewable candidate pack proposals.                                                     |
| `KnowledgePlatformDashboard`           | `modules/agent-mode/Application/knowledge-dashboard.ts`                                                | `[done]`        | Application-level read model scopes telemetry learning, promotion state, model quality, and drift to the current pack version for future UI, CLI, CI, and agent surfaces.                                                            |

Required artifact names to preserve:

- `manifest.json`
- `summary.json`
- `summary.md`
- `samples.jsonl`
- `steps.jsonl`
- `measurements.jsonl`
- `resources.jsonl`
- `native-diagnostics.jsonl`
- `snapshots.jsonl`
- `evidence.jsonl`
- `agent-tasks.jsonl`
- `agent-attempts.jsonl`
- `agent-patch-rejections.jsonl` when agent patch/source-control policy rejects an attempt
- `agent-rollbacks.jsonl` when rejected or human-rejected attempts need rollback audit context
- `model-evaluations.jsonl`
- `cdp-metrics.jsonl` when CDP metrics are enabled

Artifact rules:

- Add new files additively.
- Add new JSON fields additively.
- Do not change existing field meanings without a migration note and compatibility test.
- Keep heap snapshots and native artifacts opt-in or tool-dependent.
- Keep raw samples with summaries so findings are reproducible.

## Evidence Model

Every diagnosis should separate evidence into explicit layers:

- `measured_fact`: raw or summarized observations from samples, timings, resources, traces, snapshots, or probes.
- `symptom`: deterministic interpretation of measured facts, such as RSS growth after warmup or CLOSE_WAIT accumulation.
- `hypothesis`: probabilistic likely cause, such as event listener retention or IPC cache growth.
- `repair`: suggested change strategy with scope and risk.
- `verification`: tests and workloads required before trusting a repair.
- `outcome`: before/after metric result, accepted patch, rejected patch, or inconclusive attempt.

Implementation guidance:

- Deterministic findings come first.
- Evidence records are generated from findings and raw artifacts.
- Knowledge packs rank hypotheses from evidence.
- Agent tasks are created only from bounded playbooks.
- Acceptance depends on tests, workload verification, and focused diffs, not confidence alone.

## Agent Mode Contract

Agent mode should never be a vague "fix this" prompt. It should pass structured repair tasks:

- finding ID and confidence trail
- evidence summary with artifact paths
- selected heuristic/playbook
- required failing or characterization test
- likely ownership areas to inspect
- safe repair strategies and risky changes to avoid
- targeted test commands
- verification workload and baseline comparison
- success and rollback criteria

The app should accept an agent patch only when:

- behavior is characterized before patching
- targeted tests pass
- the verification workload improves by the required threshold
- the diff stays inside allowed scope
- no behavior or metric regression appears

Current implementation status:

- `[done]` `runAgentRepairAttempt` enforces the lifecycle around an injected adapter.
- `[done]` Unsafe playbooks are refused before any adapter call.
- `[done]` Changed files outside the task's allowed paths are rejected before tests or verification.
- `[done]` Verification metrics must match the task threshold and land at or below the accepted max.
- `[done]` Accepted, rejected, and inconclusive attempts produce learning observations.
- `[done]` Accepted, rejected, and inconclusive attempts can be persisted as first-class `agent-attempts` records.
- `[done]` Model evaluation reports can be persisted as first-class `model-evaluations` records.
- `[done]` Adapter identity is provider-neutral and includes the current well-known coding-agent landscape plus `custom`.
- `[done]` Agent command policy and source-control handoff have V1 TypeScript contracts with contract tests.
- `[done]` Agent command policy is enforced before repair adapter execution.
- `[done]` Source-control handoff is enforced before repair patch execution, and applied patch files must match the handoff.
- `[done]` Autonomous repair release gate is explicit: agent-first foundations and controlled self-dogfood are allowed; supported autonomous repair is still gated.
- `[done]` Add adapter conformance suite and sandboxed execution enforcement.
- `[later]` Add real AI provider/source-control adapters behind conformance.

### Agent Command Policy Contract

Command policy is the gate between "an agent suggested a repair" and "the system allowed commands to run." The V1 contract is intentionally default-deny and local-first.

Schema example:

```json
{
  "schema_version": 1,
  "id": "policy-agent-task-1",
  "default_action": "deny",
  "allowed_paths": ["packages/runner/src", "packages/runner/test"],
  "allowed_commands": [
    {
      "argv_prefix": ["bun", "test"],
      "cwd": "repo-root",
      "purpose": "test",
      "output": "summary-and-artifact"
    },
    {
      "argv_prefix": ["bun", "run", "verify"],
      "cwd": "repo-root",
      "purpose": "verify",
      "output": "summary-and-artifact"
    }
  ],
  "blocked_commands": [
    {
      "argv_prefix": ["rm", "-rf"],
      "reason": "destructive filesystem operation"
    }
  ],
  "env": {
    "mode": "allowlist",
    "explicit": {},
    "allowlist": ["PATH", "HOME", "USERPROFILE", "TMP", "TEMP"]
  },
  "network": {
    "mode": "local-loopback-only",
    "allowlist": []
  },
  "timeouts": {
    "per_command_ms": 120000,
    "total_attempt_ms": 900000
  },
  "destructive_operations": "harness-owned-output-only"
}
```

Acceptance criteria before autonomous execution:

- every agent-run command is matched against `allowed_commands`
- unmatched commands are denied
- blocked command prefixes always win over allowed prefixes
- command cwd stays inside `repo-root`, `output-dir`, or an allowed path
- target env follows the declared allowlist/explicit policy
- network defaults to local loopback only
- command stdout/stderr are summarized and linked as local artifacts
- destructive cleanup is limited to harness-owned output directories
- policy decisions are recorded on the repair attempt

Current verification:

```bash
bun test packages/runner/test/contracts.test.ts
```

### Source-Control Handoff Contract

Source-control handoff is the audit record for agents that work through a branch, worktree, patch file, pull request, or remote coding-agent host.

Schema example:

```json
{
  "schema_version": 1,
  "provider": "github",
  "repository": {
    "root": "/repo/performance-lab",
    "remote_url": "https://github.com/example/performance-lab",
    "default_branch": "main"
  },
  "base": {
    "ref": "main",
    "commit": "abc123"
  },
  "worktree": {
    "branch": "codex/agent-policy-contract",
    "path": "/repo/performance-lab",
    "clean_before": true
  },
  "patch": {
    "path": "/runs/agent-attempt-1/patch.diff",
    "format": "unified-diff",
    "changed_files": ["packages/runner/src/contracts/index.ts", "packages/runner/test/contracts.test.ts"]
  },
  "pull_request": {
    "url": "https://github.com/example/performance-lab/pull/12",
    "number": 12,
    "draft": true,
    "checks": [
      {
        "name": "verify",
        "status": "passed",
        "url": "https://github.com/example/performance-lab/actions/runs/1"
      }
    ]
  },
  "review_state": "draft"
}
```

Acceptance criteria before autonomous execution:

- base ref and base commit are recorded before the agent changes files
- branch/worktree path is recorded and can be audited
- patch artifact path is local, explicit, and share-policy aware
- changed files match the accepted repair attempt scope
- pull request or remote task metadata is linked when it exists
- check status is machine-readable
- handoff state survives rejected and inconclusive attempts
- local-only work uses `provider: "local-git"` instead of inventing remote metadata

Current verification:

```bash
bun test packages/runner/test/contracts.test.ts
```

### Adapter Conformance Suite

Adapter conformance is the shared proving ground for real providers. No adapter should be considered supported because it can produce a patch once. It should be considered supported only after it passes the same fake-task corpus and safety contract as every other adapter.

V1 conformance cases:

- adapter reports a stable `AgentAdapterIdentity` with kind, name, version when available, and execution surface
- adapter receives a structured `AgentTask`, not a vague free-form prompt
- lifecycle order is `characterize -> patch -> test -> verify`
- command policy failures prevent adapter calls
- broad diffs outside `allowed_paths` are rejected
- failed characterization stops patching
- failed tests stop verification
- verification thresholds control acceptance
- accepted, rejected, and inconclusive attempts are all persisted
- provider transcript is optional and marked sensitive; it is never the source of truth
- command events, patch metadata, source-control handoff, and attempt artifacts are written or explicitly unavailable with a reason

Adapter support levels:

- `blocked`: adapter cannot satisfy the safety contract or requires unsafe permissions
- `experimental`: adapter passes fake-task conformance but has limited real-world smoke coverage
- `supported`: adapter passes conformance, real smoke tests, source-control handoff, and artifact compatibility checks
- `deprecated`: adapter identity remains readable for old artifacts, but new autonomous repair should not target it

First adapter order:

1. `opencode` as the deep local compatibility adapter and proving ground
2. `codex` local/CLI
3. `claude-code` local/CLI
4. `github-copilot` / `copilot-cli` for remote and source-control handoff pressure

Acceptance criteria before autonomous execution:

- every supported adapter runs through the same conformance corpus
- conformance output is machine-readable
- adapter support level is recorded in the capability manifest or a versioned adapter catalog
- support level can be downgraded without changing historical attempts
- real provider adapters remain thin; Performance Lab owns safety, verification, and artifact truth

### Sandboxed Execution Policy

Sandbox policy is the runtime boundary for agent commands. It is the difference between a policy written in JSON and a policy enforced by the runner process.

V0 sandbox stance:

- local-first
- no inherited env by default
- local-loopback network only
- harness-owned cleanup only
- no recursive delete outside harness-owned output directories
- no shell execution for agent commands; structured `argv` only
- bounded stdout/stderr capture
- per-command and total-attempt timeouts
- changed files constrained by task policy and source-control handoff

Production sandbox extensions:

- OS, VM, or container isolation where available
- network deny/allow enforcement below the adapter layer
- filesystem allowlist mounts
- CPU and memory limits
- deterministic cleanup of temporary worktrees and output directories
- policy-readable error records for unsupported sandbox features

Acceptance criteria before autonomous execution:

- the runner process enforces sandbox policy directly
- adapters cannot bypass the command gateway
- unsupported sandbox features fail closed or mark the adapter experimental
- policy failures are recorded on the attempt and visible in summaries

### Real Provider Adapter Contract

Real provider adapters should be thin shims. They translate Performance Lab's structured task into the provider's invocation format and translate the provider's response back into structured step results.

Each adapter should:

- expose `AgentAdapterIdentity`
- declare its execution surface and support level
- receive a structured `AgentTask`
- call commands only through the command-policy gateway
- use source-control handoff for branch, worktree, patch, PR, and check metadata
- return structured results for characterize, patch, test, and verify
- preserve provider transcript as a sensitive optional artifact
- never decide acceptance itself

Acceptance criteria before support:

- conformance suite passes
- one real smoke run succeeds
- one failure-mode smoke run produces a rejected or inconclusive attempt
- provider transcript handling is sensitivity-labeled
- documentation names known limitations

### Autonomous Repair Release Gate

Do not claim "supported autonomous repair" until all of these are true:

- command policy is enforced for every agent-run command
- source-control handoff is enforced for every patch attempt
- adapter conformance suite exists and passes for at least one real adapter
- sandboxed execution policy is enforced by the runner process
- at least one real provider adapter is supported
- full `bun run verify` passes after the autonomous path is enabled

The current label is:

- `agent-first`: yes, at the architecture, artifact, manifest, CLI, and contract level
- `controlled self-dogfood`: yes, when work stays local, scoped, and verified
- `supported autonomous repair`: no, still gated

## Agent-First Adapter Landscape

Agent-first means agents are primary clients of the product contracts, not a later automation bolt-on. It does not mean agent-only, and it does not mean auto-patching by default. Humans, UI, CLI, CI, and agents should all consume the same runner state, evidence, task, attempt, and verification artifacts.

Use `AgentAdapterIdentity.kind` for the concrete agent family and `AgentAdapterIdentity.surface` for where the work executes. Plain editors and hosts are usually surfaces, not agent identities. For example, VS Code is a surface; VS Code Copilot Agent Mode is represented as `vscode-copilot`, while Codex or Claude sessions launched from VS Code should keep their underlying `codex` or `claude-code` identity with an IDE/cloud surface.

Reference check date: June 13, 2026.

OpenRouter's coding app rankings are useful as a discovery signal and model-gateway signal, not as the sole definition of support. Promote an OpenRouter-listed app to `AgentAdapterKind` only when it is a concrete agent harness, a credible execution gateway for coding agents, or likely to produce artifacts that Performance Lab should track distinctly. Leave narrow apps, model-provider plugins, game builders, and small hosted tools as `custom` until they need adapter conformance tests.

| Adapter Kind            | Represents                                             | Typical Surfaces                             | Notes                                                                                                                        |
| ----------------------- | ------------------------------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `codex`                 | OpenAI Codex agent family                              | `local-cli`, `local-ide`, `cloud`            | Codex CLI, IDE extension, and cloud/web tasks should share identity with different surfaces.                                 |
| `github-copilot`        | GitHub Copilot cloud agent and Agent HQ task execution | `github`, `cloud`                            | Distinct from local IDE agent mode.                                                                                          |
| `copilot-cli`           | GitHub Copilot CLI autonomous/autopilot workflows      | `local-cli`                                  | Separate because CLI behavior, permissions, and logs differ from IDE/cloud modes.                                            |
| `vscode-copilot`        | GitHub Copilot Agent Mode inside VS Code               | `local-ide`                                  | VS Code itself is not an adapter kind; this names the built-in Copilot agent mode.                                           |
| `visual-studio-copilot` | GitHub Copilot Agent Mode inside Visual Studio         | `local-ide`                                  | Separate from VS Code because command execution and project context differ.                                                  |
| `opencode`              | OpenCode/opencode agent                                | `local-cli`, `local-desktop`, `local-ide`    | Keep as a deep compatibility adapter and proving ground.                                                                     |
| `claude-code`           | Anthropic Claude Code                                  | `local-cli`, `local-ide`, `cloud`            | Use this when the agent harness is Claude Code, even if invoked from another host.                                           |
| `google-antigravity`    | Google Antigravity agent-first development platform    | `local-desktop`, `local-cli`                 | Treat as a multi-agent orchestration surface, not just an editor.                                                            |
| `google-jules`          | Google Jules autonomous coding agent                   | `cloud`, `github`, `api`                     | Suited for async repo tasks and PR-style repair loops.                                                                       |
| `gemini-cli`            | Gemini CLI coding agent                                | `local-cli`                                  | CLI-specific logs and permissions should remain visible.                                                                     |
| `cursor`                | Cursor agent workflows                                 | `local-ide`, `local-cli`, `web`              | Use underlying provider metadata separately when Cursor delegates to specific models.                                        |
| `windsurf-cascade`      | Cascade/Windsurf agent workflows                       | `local-desktop`, `local-ide`                 | Name the agent/workflow, not just the editor shell.                                                                          |
| `cognition-devin`       | Cognition Devin                                        | `cloud`, `web`, `local-desktop`              | Async engineering-agent style execution.                                                                                     |
| `jetbrains-junie`       | JetBrains Junie                                        | `local-ide`, `local-cli`, `ci`               | Keep JetBrains-specific context separate from generic IDE agents.                                                            |
| `amazon-q-developer`    | Amazon Q Developer agentic coding                      | `local-ide`, `local-cli`, `github`           | Covers IDE and CLI flows unless a narrower adapter is added.                                                                 |
| `sourcegraph-amp`       | Sourcegraph Amp                                        | `local-cli`                                  | Terminal-first agent with repo/tool access.                                                                                  |
| `replit-agent`          | Replit Agent                                           | `web`, `cloud`                               | Web/cloud app-building and repo workflows.                                                                                   |
| `goose`                 | Goose open-source local agent                          | `local-desktop`, `local-cli`, `api`          | Useful as an OSS local-agent adapter with API embedding.                                                                     |
| `kiro`                  | Kiro spec-driven agentic development                   | `local-ide`, `local-cli`, `web`, `cloud`     | Good conceptual fit for task specs and production-grade workflows.                                                           |
| `openhands`             | OpenHands software-agent platform/SDK                  | `local-cli`, `cloud`, `api`                  | Treat as a software-agent harness and SDK target.                                                                            |
| `augment-code`          | Augment Code agent and enterprise automation           | `local-ide`, `cloud`, `api`                  | Large-codebase/enterprise workflows may need extra policy metadata.                                                          |
| `kilo-code`             | Kilo Code coding agent                                 | `local-ide`, `local-cli`, `cloud`            | OpenRouter ranks it highly across CLI and IDE categories; support should account for its model-gateway posture.              |
| `qwen-code`             | Qwen Code terminal agent                               | `local-cli`                                  | Qwen-optimized CLI agent; model identity should be recorded separately from adapter identity.                                |
| `codebuff`              | Codebuff terminal coding assistant                     | `local-cli`                                  | Multi-agent terminal assistant with codebase indexing and command execution.                                                 |
| `crush`                 | Charm Crush terminal coding agent                      | `local-cli`                                  | Terminal-first LLM-of-choice agent.                                                                                          |
| `hermes-agent`          | Nous Hermes Agent                                      | `local-cli`, `local-desktop`, `cloud`, `api` | Broader always-on self-improving agent; use when Hermes is the harness of record.                                            |
| `openclaw`              | OpenClaw agent gateway                                 | `local-cli`, `cloud`, `api`                  | Messaging/gateway-oriented agent runtime; require strict policy isolation before any repair support.                         |
| `pi-agent`              | Pi-style coding agent entries                          | `local-cli`, `api`, `custom`                 | OpenRouter shows Pi variants; treat concrete implementations carefully and prefer `custom` if identity is ambiguous.         |
| `ito`                   | Ito agentic QA platform                                | `cloud`, `web`, `api`                        | More verification/QA than patching; useful for future external verification attempts.                                        |
| `agent-zero`            | Agent Zero autonomous agent runtime                    | `cloud`, `api`, `custom`                     | General autonomous agent slot; require adapter conformance before supported repair use.                                      |
| `cline`                 | Cline coding agent                                     | `local-ide`, `local-cli`, `api`              | Open-source agent workflows with explicit Plan/Act-style controls.                                                           |
| `aider`                 | Aider terminal pair-programming agent                  | `local-cli`                                  | Git/diff-centric terminal adapter.                                                                                           |
| `continue`              | Continue agent/check workflows                         | `local-ide`, `ci`                            | Current positioning may be more checks/workflow-oriented than autonomous repair.                                             |
| `roo-code`              | Roo Code legacy adapter slot                           | `local-ide`                                  | Keep for reading old artifacts or custom forks; do not prioritize as an active default adapter unless the ecosystem revives. |
| `zed-acp`               | Agent Client Protocol interoperability                 | `local-ide`, `api`                           | Protocol/surface, not a standalone agent. Use the underlying agent kind when known.                                          |
| `xai-grok`              | Grok-backed coding agent/model slot                    | `custom`, `api`                              | Prefer a concrete agent identity when one exists; use this only when Grok is the meaningful adapter distinction.             |
| `custom`                | Project, company, or experimental adapter              | `custom`                                     | Must still emit the same attempt schema and verification evidence.                                                           |

Reference links used for the landscape check:

- GitHub Copilot cloud agent: https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent
- GitHub Copilot CLI: https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/overview
- VS Code agents and third-party agents: https://code.visualstudio.com/docs/copilot/agents/third-party-agents
- Visual Studio Copilot Agent Mode: https://learn.microsoft.com/en-us/visualstudio/ide/copilot-agent-mode
- OpenAI Codex CLI: https://developers.openai.com/codex/cli
- OpenAI Codex IDE extension: https://developers.openai.com/codex/ide
- Claude Code docs: https://code.claude.com/docs/en/quickstart
- Google Antigravity: https://antigravity.google/
- OpenCode docs: https://opencode.ai/docs/
- Agent Client Protocol: https://agentclientprotocol.com/get-started/introduction
- OpenRouter coding app rankings: https://openrouter.ai/apps/category/coding
- Kilo Code: https://kilo.ai/
- Qwen Code: https://qwen.ai/qwencode
- Codebuff: https://www.codebuff.com/
- Charm Crush: https://github.com/charmbracelet/crush
- Hermes Agent: https://hermes-agent.nousresearch.com/
- OpenClaw docs: https://docs.openclaw.ai/
- Goose docs: https://goose-docs.ai/
- Kiro docs: https://kiro.dev/
- OpenHands SDK docs: https://docs.openhands.dev/sdk
- Augment Code Agent docs: https://docs.augmentcode.com/using-augment/agent

## Agent-First Enablement Model

To fully enable agents, Performance Lab should expose the same durable state through files, API, CLI, and eventually MCP/ACP-compatible tools. Agents should never need to screen-scrape a UI or infer state from prose.

Minimum agent contract:

- read run state from `manifest.json`, `summary.json`, `evidence.jsonl`, optional `assessments.json`, optional `diagnosis.json`, `agent-tasks.jsonl`, `agent-attempts.jsonl`, optional `agent-patch-rejections.jsonl`, optional `agent-rollbacks.jsonl`, optional `agent-adapter-support.json`, optional `agent-reviews.jsonl`, `model-evaluations.jsonl`, and optional `cdp-metrics.jsonl`
- select a bounded `AgentTask`
- run `characterize -> patch -> test -> verify` through the orchestrator
- keep diffs inside `allowed_paths`
- record every attempt, including rejected and inconclusive attempts
- record durable patch rejection and rollback audit rows for non-accepted or human-rejected patched attempts
- attach command output summaries and artifact paths instead of hiding logs in provider-specific transcripts
- report exact verification metrics before and after repair
- preserve the provider transcript as an optional sensitive artifact, not as the source of truth

Agent-first work items:

| Status    | Item                                                                                                                                | Acceptance Criteria                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[done]`  | Machine-readable evidence, assessments, diagnosis, tasks, attempts, patch rejection, rollback, adapter support, reviews, model evaluations, and CDP metrics | Runs and agent commands produce `evidence.jsonl`, optional `assessments.json`, optional `diagnosis.json`, `agent-tasks.jsonl`, `agent-attempts.jsonl`, optional `agent-patch-rejections.jsonl`, optional `agent-rollbacks.jsonl`, optional `agent-adapter-support.json`, optional `agent-reviews.jsonl`, `model-evaluations.jsonl`, and opt-in `cdp-metrics.jsonl`; summaries and manifests can discover the agent state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `[done]`  | Provider-neutral adapter identity                                                                                                   | Attempts record agent family and optional execution surface without hardcoding one vendor path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `[done]`  | Lifecycle-gated repair loop                                                                                                         | The orchestrator enforces characterization, scoped patching, tests, verification, and learning observation output.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `[done]`  | Agent capability manifest                                                                                                           | `.well-known/performance-lab/agent.json` lists readiness gates, commands, artifact paths, policy defaults, and adapter support state; `createAgentCapabilityManifest()` is tested to stay in sync with the checked-in manifest.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `[done]`  | Repository agent guide                                                                                                              | `AGENTS.md` gives Performance Lab agents verification commands, artifact map, TDD rules, no-upload rules, and the controlled self-dogfood/autonomous-repair boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `[done]`  | Agent read/append CLI commands                                                                                                      | Stable CLI commands print the capability manifest, readiness block, preflight report, orientation packet, next-action plan, task JSON, attempt JSON, patch rejection JSON, rollback JSON, model evaluation JSON, current repair-state summary, reject invalid external JSON, and append externally executed inconclusive attempts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `[done]`  | Agent interface bakeoff and architecture comparison                                                                                 | Deterministic safe fixtures can compare direct MCP, compressed tools, code mode, and hybrid presentation strategies through one shared artifact query surface. A protocol-neutral tool contract can replay MCP-style and Code Mode/Skills-style shadow adapters with measured tool/byte counts, and a separate architecture scorer can consume those measurements while still reporting no real MCP server, Code Mode executor, or autonomous repair path is enabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `[done]`  | Agent command policy contract and evaluator                                                                                         | `AgentCommandPolicy` is default-deny, declares allowed and blocked command prefixes, cwd scope, env policy, local-loopback network policy, timeouts, output handling, and destructive cleanup limits. Repair attempts fail closed before adapter calls when task commands violate the policy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `[done]`  | Source-control handoff contract and enforcement                                                                                     | `AgentSourceControlHandoff` records provider, repository, base ref/commit, branch/worktree, patch artifact, changed files, PR/check metadata, and review state. Repair attempts fail closed before patching when handoff is missing, unsafe, out of scope, or mismatched with applied patch files.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `[done]`  | Sandboxed execution policy                                                                                                          | `AgentSandboxPolicy` limits filesystem writes to task allowed paths, disallows inherited environments, constrains network to none or local loopback, requires process isolation, and limits cleanup to harness-owned output before patch execution. Host-allowlisted command-adapter patch steps also run from the declared source-control worktree, reject env not declared in `sandbox_policy.env.explicit`, fail closed before provider execution for unsupported `network: none`, default provider deadlines to the task command policy ceiling, reject provider artifact refs outside declared evidence or task paths, fail closed on provider stdout/stderr overflow without transcript leakage, terminate provider child processes on timeout and output-overflow cleanup where the local OS exposes them, and are audited against that worktree plus sandbox allowed paths before acceptance or support.                                                                        |
| `[done]`  | Adapter conformance suite                                                                                                           | Each adapter can be run through deterministic fake-task fixtures using the same repair-loop policy, source-control, sandbox, patch, test, and verification gates before it is marked conformant.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `[done]`  | Provider adapter support certification                                                                                              | Conformance-only adapters remain experimental; support requires conformance plus real success and failure-mode smoke evidence, accepted reviews, redacted local transcript handling, documented limitations, and keeps autonomous repair disabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `[done]`  | Deterministic provider adapter readiness harness                                                                                    | Conformance is evaluated before smoke, conformance plus success and failure-mode smoke are derived from repair attempts, failed conformance skips smoke, and the resulting support record cannot enable autonomous repair by default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `[done]`  | Autonomous repair release gate                                                                                                      | The spec distinguishes `agent-first`, controlled self-dogfood, and `supported autonomous repair`; the last remains unavailable until real-adapter and full-verify gates pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `[done]`  | Agent run/verify attempt CLI commands                                                                                               | Provide policy-gated commands to execute structured scripted attempts and reviewed-support-catalog-backed, host-allowlisted opencode-compatible command adapters through the repair loop, append the resulting attempt record, append patch rejection plus rollback audit rows for non-accepted attempts, and validate attempt records before controlled self-dogfood use. Command-provider paths require artifact-backed stable pre-patch characterization proof plus `--support-catalog` before execution. The command still depends on the repair loop for command-policy, source-control, sandbox, cwd/worktree lock, explicit env gate, process exit and child-process cleanup gates, worktree mutation audit, path, lifecycle, and verification gates.                                                                                                                                                                                                                            |
| `[done]`  | Adapter readiness and review CLI commands                                                                                           | `agent adapter-readiness` requires artifact-backed stable pre-patch characterization proof and a host-allowlisted command adapter before generating support-catalog state from conformance plus success/failure-mode smoke, can bind provider cwd per isolated fixture worktree, emits concrete `review-attempt-id` handoff commands for support-catalog-referenced attempts, cwd-drifting, env-injecting, network-none, timeout-widening, artifact-leaking, nonzero-exiting, output-flooding, and sandbox-escaping adapters stay blocked below `supported`, `agent manifest --support-catalog` advertises generated supported adapters only when passed conformance refs and smoke refs are backed by sibling attempt artifacts and accepted reviews, and `agent review-attempt-id` appends human decisions only after validating attempts that already exist in the same run's `agent-attempts.jsonl`; reject decisions append rollback audit rows when a matching task is available. |
| `[done]`  | Local JSON tool gateway                                                                                                             | `agent tools` prints the protocol-neutral local tool contract, `agent call-tool` can execute artifact-backed read-only operations plus validated append-only attempt logging for shadow replay, and `agent call-tools` can run a bounded local JSON tool script for Code Mode/Skills-style replay. It includes session, evidence query, run-event, feasibility, cache-advice, and outcome-optimization tools. It is experimental local JSON only and cannot clear real-provider or MCP/ACP gates by itself; real protocol support is reported through the separate read-only MCP stdio server plus ACP bridge descriptor.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `[done]`  | Agent orientation and planning workflow                                                                                             | `agent orient` composes the gateway and run context into a compact read-only start packet with safety gates, core artifacts, safe entrypoints, a suggested read-only script, and a next action. `agent plan-next` converts that action into a bounded external-agent handoff plan without enabling run-mode tools or autonomous repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `[done]`  | Artifact-backed interface evaluation                                                                                                | `agent evaluate-interface` validates a strict local-only request and complete run artifacts before comparing Cloudflare-style, TanStack-style, and blended local shadow replay through the local JSON gateway. The blended shadow adapter uses the batched `agent call-tools` substrate. It emits measurements and a gated plan, never runs providers, never requests mutations, and leaves autonomous repair disabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `[done]`  | First real provider adapter                                                                                                         | The opencode local CLI adapter is a thin provider shim with a default process-backed gateway and injectable host gateway; it translates structured provider JSON into repair-loop step results, passes conformance, bounds provider output, rejects command drift, and redacts malformed transcript output.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `[done]`  | Golden corpus and adapter scorecards                                                                                                | `agent adapter-scorecard` tracks acceptance, verification, runtime, cost, changed-file scope, rollback rate, missing-attempt rate, and inconclusive rate per adapter against repeatable local corpus fixtures. Candidate scorecards can clear only the scorecard evidence blocker and never enable autonomous repair.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `[done]`  | Read-only MCP/ACP tool surface                                                                                                      | `agent mcp-server` exposes read-only MCP 2025-06-18 stdio tools/resources for the existing artifact-backed read paths, `agent mcp-conformance` proves initialization, discovery, protocol version, and run-tool denial, and `agent protocol-conformance` reports the MCP result plus an ACP bridge descriptor. Append/run tools remain disabled, provider support remains separate, and Performance Lab does not claim to be a full ACP coding-agent server.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `[later]` | Ecosystem readiness kit                                                                                                             | Publish versioned adapter contracts, fixture artifacts, conformance status metadata, policy examples, and known-limitations templates for third-party adapters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Agent-first product rules:

- Prefer structured JSON contracts over provider-specific prompt conventions.
- Keep provider adapters thin; orchestration, safety, verification, and artifact writing belong to Performance Lab.
- Treat every failed attempt as useful product state, not noise.
- Make all agent actions replayable enough for humans to audit.
- Let agents innovate inside bounded playbooks, but require measured verification before accepting output.
- Keep agent repair off by default until real adapters exist and pass sandbox, source-control, conformance, and verification gates.

## Agent-First Completion Ladder

Use this ladder to decide whether work is foundational, V1-critical, production-hardening, or later evolution.

### Current State: Agent-First

Status: `[done]` for foundation.

This means:

- agents have first-class artifacts, not prose-only instructions
- `.well-known/performance-lab/agent.json` exists and is tested against the public manifest contract
- `AGENTS.md` gives local operating rules
- `AgentTask` includes the TDD process and command policy
- `AgentRepairAttempt` records outcome, adapter identity, command policy, and optional source-control state
- `AgentCommandPolicy` fails closed before repair adapter execution
- `AgentSourceControlHandoff` is defined as a contract
- readiness/preflight/CLI surfaces exist for agents to inspect state

This does not mean autonomous repair is supported.

### Next State: Autonomous-Safe

Status: `[next]`.

Autonomous-safe means the system can run an agent repair attempt without trusting the agent prompt, adapter implementation, or provider transcript for safety.

Required gates:

- command policy enforcement for every agent-run command
- source-control handoff enforcement for every patch attempt
- adapter conformance suite
- sandboxed execution policy
- at least one real adapter behind the conformance suite
- full `bun run verify` passes after the path is enabled

Done when:

- no agent adapter can execute commands outside the policy gateway
- no accepted attempt lacks source-control/patch audit metadata
- unsupported sandbox features fail closed
- unsupported adapters are marked `blocked` or `experimental`, not silently treated as supported

### Next State: Autonomous-Useful

Status: `[later]`.

Autonomous-useful means agents do not merely run safely; they produce repairs that are measurably worth using.

Required capabilities:

- golden corpus of real performance issues
- adapter scorecards across supported and experimental agents
- success rate, runtime, cost, changed-file scope, rollback rate, and inconclusive rate tracked per adapter
- calibration of heuristic confidence against actual repair success
- repeatable before/after metric comparison
- failed attempts feed local learning without mutating canonical packs

Done when:

- the product can recommend an adapter or playbook based on measured local/corpus history
- high-confidence repairs are statistically better than low-confidence repairs
- replay catches regressions in heuristic ranking, playbook selection, and adapter behavior

### Next State: Continuously Improving

Status: `[later]`.

Continuously improving means local observations can become better knowledge without breaking privacy, reproducibility, or auditability.

Required capabilities:

- local outcome journals remain append-only
- candidate knowledge-pack changes are generated from redacted aggregate outcomes
- candidate packs replay against a regression corpus
- pack promotion requires schema validation, corpus replay, model comparison gates, provenance, and a version bump
- signed public packs and private/team packs are both possible
- users can pin pack versions in CI

Done when:

- local learning, team learning, and public pack promotion are separate paths
- no telemetry or individual instance can directly rewrite a canonical pack
- every promoted pack has replay evidence and a rollback path

### Next State: Ecosystem-Ready

Status: `[later]`.

Ecosystem-ready means third parties can build adapters, packs, and integrations without relying on internal details.

Required capabilities:

- adapter conformance kit
- adapter support badges or status metadata
- versioned adapter contracts
- MCP/ACP tool surface for core agent operations
- documented artifact schema versions and compatibility fixtures
- policy files for project/org/enterprise controls
- known limitations per adapter and execution surface

Done when:

- a third-party adapter can be validated without special repo knowledge
- support level can be communicated in machine-readable form
- UI, CLI, CI, and external agents all consume the same contracts

## Completion Definition

The product will never be "finished forever." The useful distinction is complete enough for a serious V1 versus ongoing evolution.

### Complete For V1

V1 is complete when:

- agent-first contracts and artifacts exist
- autonomous repair is policy-gated and sandboxed
- source-control handoff is enforced
- adapter conformance exists
- at least one real adapter is supported
- full `bun run verify` is green
- docs and manifest tell agents exactly how to work
- humans can review, accept, reject, and audit attempts
- CI and release-candidate workflows are credible

### Complete For Production-Grade V1

Production-grade V1 is complete when:

- multiple adapters have explicit conformance status
- golden corpus and calibration exist
- enterprise policy defaults are safe
- telemetry and learning are opt-in and redacted
- artifact compatibility is versioned
- failure modes and release gates are tested
- sensitive artifacts are labeled and never uploaded by default
- supported matrix and known limitations are declared

After that point, remaining work is evolution, not missing foundation. New adapters, better heuristics, richer workloads, stronger UI, marketplace behavior, learning loops, and deeper enterprise features can iterate on top.

## Product Architecture

Target product shape:

- `UI / Control Plane`: Electron or web UI for setup, run control, findings, comparisons, telemetry consent, and agent workflows. It does not own measurement truth.
- `Runner Process`: source of measurement truth. It launches target apps, samples memory/speed/resources, drives workloads, writes artifacts, evaluates deterministic findings, and invokes adapters.
- `Diagnostic Domain`: evidence contracts, findings, hypotheses, confidence scoring, playbook selection, verification rules, and outcome records.
- `Knowledge Pack System`: versioned, signed, schema-first heuristic/playbook packs for runtimes, frameworks, apps, and techniques.
- `Agent Orchestrator`: converts findings into bounded repair plans, enforces TDD and safety rules, calls agent adapters, and verifies before/after results.
- `Adapter Layer`: runtime, framework, profiler, app, and deployment adapters that contribute workloads and evidence without changing core contracts.
- `Artifact Store`: append-only run artifacts, summaries, evidence, agent attempts, telemetry previews, and exported reports.

The UI, CLI, CI integration, and agents should all talk to the same runner API. Clean Architecture applies inside bounded areas, but the product should not become one giant onion. Prefer a modular monorepo with vertical slices inside the runner and app, plus an explicit process/API boundary between control plane and runner.

## Pressure Workloads

Existing foundation to keep:

- memory/process-tree sampling for the harness and launched targets
- speed measurements through workload `measure` calls
- JSONL artifacts and Markdown/JSON summaries
- diagnostic findings for RSS, resources, sockets, native private dirty memory, and missing tools
- hidden opencode server diagnostic endpoints guarded by env/token

Generic Electron/Desktop workload family to grow:

- startup
- idle soak
- reload loop
- navigation loop
- window open/close
- menu/dialog cycle
- IPC storm
- large render/data route
- sidecar connect/disconnect
- app-specific scripted workflows

Start with small, deterministic workloads that do not require app-specific UI knowledge. Add richer scripted workloads only after the generic driver and artifact contracts are stable.

## Baseline Strategy

Baseline cache keys should stay tied to stable inputs:

- app command, args, environment policy, and working directory
- app build or git identity when available
- Electron/Chromium version when available
- OS/platform
- workload name and config
- generated test data seed/hash
- harness compatibility version

Modes to support:

- `sanity`: quick check that a cached baseline is still comparable
- `incremental`: rerun only changed or high-risk workloads, reuse exact compatible runs when allowed
- `full`: rerun everything and refresh stored baseline
- `regression`: compare current run against a known-good baseline
- `bisect`: run high-signal workloads across revisions

Do not blindly reuse old results. Cache entries must be validated by compatibility keys and light sanity checks.

## Knowledge Packs And Learning

Diagnostics should combine deterministic findings with probabilistic, evidence-based hypotheses. A pack should be able to answer:

- when does this heuristic apply?
- what measured facts are required?
- what is inferred, and with what confidence?
- what should a human inspect?
- what should an agent try first?
- what test or characterization must exist before patching?
- what workload proves the fix?
- what threshold counts as improvement?
- when should the app rollback or stop trying?

First dogfood pack: `performance-lab-dogfood`.

Seed known problems:

- `stale-local-file-dependency`
- `summary-label-alias-regression`
- `cache-hit-background-sampler`
- `adapter-boundary-leak`
- `test-timeout-contract`

Local learning rules:

- append every completed agent or human repair attempt to a local learning journal
- store pack ID, pack version, finding ID, heuristic ID, playbook ID, actor, outcome, verification workload, metric, and before/after values
- summarize the journal into bounded local priors per heuristic
- summarize accepted/rejected solution outcomes into bounded local priors per playbook
- pass those priors into ranking so local history nudges confidence
- keep the static pack unchanged and auditable
- keep adjustments bounded so fresh evidence still wins

Global learning must be a separate, opt-in promotion path:

1. local observations are redacted and previewed
2. users opt into diagnostic outcome sharing
3. trusted-source telemetry is ingested into an append-only knowledge base
4. anonymous, consent-mismatched, untrusted, prompt-injected, malformed, source-mismatched, unscoped, or replayed telemetry is quarantined or rejected with reasons
5. aggregated outcomes produce reviewable candidate pack changes
6. candidate packs replay against a regression corpus
7. human approval must be bound to the exact current and candidate pack identity hashes
8. only validated packs are versioned, signed, and distributed

Never allow live telemetry or individual instances to directly rewrite canonical heuristic packs.

## Probabilistic Model Evaluation

The heuristic model and the knowledge packs should improve together. Treat causes, solutions, and their metadata as one testable model:

- causes are ranked hypotheses with evidence signals, contradictory signals, applicability metadata, false-positive notes, and telemetry fields
- solutions are ranked playbooks with fixed causes, risk, agent safety, allowed scope, verification commands, rollback criteria, and telemetry fields
- model output is evaluated against a golden corpus of known evidence cases
- calibration buckets compare predicted confidence with observed success
- metamorphic tests guard model behavior as it becomes less deterministic

Required model tests:

- known evidence ranks the expected cause in top 1 or top K
- known evidence ranks the expected repair playbook in top 1 or top K
- every cause and solution carries complete metadata
- stronger confirming evidence does not lower confidence
- contradictory evidence lowers confidence
- local learning nudges confidence but stays bounded
- calibration buckets expose overconfidence and underconfidence
- schema validation rejects incompatible pack versions and malformed heuristic/playbook metadata
- candidate model evaluation fails closed when top-K accuracy, solution accuracy, or calibration gates regress beyond thresholds
- redacted telemetry envelopes contain only allowed metadata fields and never raw paths, command lines, env vars, source, or secrets

Stochastic model steps must run through seeded replay in tests. Assertions should focus on contracts, distributions, rank quality, and monotonic behavior instead of exact one-off scores where appropriate.

## Telemetry Governance

Telemetry should support learning without making users feel watched.

Requirements:

- off by default
- local preview before upload
- separate controls for product usage, diagnostic outcomes, and knowledge-pack learning
- no source code, file contents, secrets, raw env vars, full command lines, or identifying paths by default
- project, organization, and enterprise-level disable controls
- signed and versioned public knowledge packs
- private/team knowledge packs for organizations that do not want shared data
- pinned pack versions for reproducible CI and regulated environments

The most valuable telemetry is not code. It is the anonymous outcome loop: symptom cluster, chosen playbook, verification workload, before/after metric delta, whether the patch was accepted, and which pack version made the recommendation.

## Evaluation Corpus

The diagnostic brain needs its own test suite. Maintain small reproducible projects and scenarios with expected findings and known fixes:

- Electron renderer listener leak
- React render churn
- Node timer or interval leak
- IPC response cache growth
- file watcher handle leak
- WebSocket or HTTP `CLOSE_WAIT` accumulation
- startup bundle regression
- native resource growth
- opencode-specific probe regressions

Each corpus case should include:

- fixture app or workload
- expected deterministic findings
- expected probabilistic hypotheses
- known good fix
- expected metric improvement
- false-positive cases
- contradictory-evidence cases for every current knowledge-pack contradiction signal
- telemetry outcome shape

The first checked-in corpus fixture is `packages/runner/test/fixtures/agent-mode/corpora/v1/dogfood-smoke.json`. It includes a broader contradictory-evidence set that covers every contradiction signal in the current dogfood knowledge pack and verifies each contradiction lowers the expected cause confidence.

Use the corpus to test heuristics, repair playbooks, confidence scoring, and agent workflows before shipping pack updates.

## Verification Commands

Use focused commands while developing a slice:

```bash
bun test packages/runner/test/memory-harness/run-experiment.test.ts
bun test packages/runner/test/memory-harness/jsonl-artifact-store.test.ts
bun test packages/runner/test/contracts.test.ts
bun run --cwd packages/runner typecheck
```

Use the full repo check before marking a broad milestone done:

```bash
bun run verify
```

Manual generic Electron pressure smoke shape, once an app command is available:

```bash
bun run memory:harness -- --workload electron-pressure --mode combined --duration-ms 60000 --desktop-command <app-command> --desktop-arg <arg>
```

If this repo is being run outside the legacy host that exposes `memory:harness`, use the package's current CLI/composition entrypoint or add one as part of the generic developer entrypoint slice.

## Innovation Backlog

These are intentionally open. Do not build them before the V0 contracts are stable unless a specific run produces evidence that changes priority.

The application remains a singular local harness that can run beside the app it profiles. These ideas should deepen measurement quality, reportability, and controlled repair without pushing the product toward distributed service architecture by default. Every candidate below should enter through a failing test against existing runner, control-plane, artifact, or agent contracts before adding dependencies or UI surface.

| Idea                                   | Hypothesis                                                                                                                                                                                                                   | First Useful Proof                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Electron process-role attribution      | Role-aware memory summaries make findings more actionable than one process-tree total.                                                                                                                                       | A run can distinguish main/renderer/GPU/utility for one dev and one packaged app without false certainty.                                                                                                                                                                                                                                                                                                                                              |
| CDP renderer metrics                   | Renderer heap, DOM node count, long tasks, and navigation timing improve ranking for UI leaks and speed regressions.                                                                                                         | Optional fake-CDP tests and one Electron smoke run with metrics present in artifacts.                                                                                                                                                                                                                                                                                                                                                                  |
| Scripted workflow adapters             | App-specific pressure scripts expose leaks that startup/idle cannot find.                                                                                                                                                    | One generic script interface can drive two different Electron targets without changing core contracts.                                                                                                                                                                                                                                                                                                                                                 |
| Release-gate self-profile              | Performance Lab can prove it does not regress itself.                                                                                                                                                                        | Startup, idle, report generation, and agent-task-generation workloads compare against pinned baselines.                                                                                                                                                                                                                                                                                                                                                |
| Repair playbook marketplace            | Versioned local packs can improve without hardcoding every heuristic in the runner.                                                                                                                                          | A signed local pack loads, ranks a fixture, creates an agent task, and passes corpus replay.                                                                                                                                                                                                                                                                                                                                                           |
| CI regression mode                     | Teams can fail or warn on reproducible performance regressions.                                                                                                                                                              | Initial off/warn/fail gate is implemented over existing baseline comparisons with exit code `3` for fail-mode gate failures; future work adds richer metric selectors, sample-count gates, noisy-run handling, and historical windows.                                                                                                                                                                                                                 |
| Agent adapter conformance kit          | Third-party agents can integrate safely if the contract, fixtures, and support levels are testable outside core development.                                                                                                 | One external-style adapter runs the conformance corpus and produces a machine-readable support report.                                                                                                                                                                                                                                                                                                                                                 |
| Autonomous repair scorecards           | Agent selection improves when adapter usefulness is measured, not assumed from popularity.                                                                                                                                   | Scorecards compare at least two adapters across success rate, runtime, cost, changed-file scope, rollback rate, and inconclusive rate.                                                                                                                                                                                                                                                                                                                 |
| Continuous learning promotion pipeline | Local outcomes can improve packs without leaking private data or mutating canonical knowledge directly.                                                                                                                      | Redacted aggregate observations generate a candidate pack that passes replay, model comparison, provenance, and version-bump gates.                                                                                                                                                                                                                                                                                                                    |
| Enterprise agent policy profiles       | Regulated teams need organization-level controls before they can trust agent repair in production-grade repos.                                                                                                               | A project policy file can restrict adapters, network, env, path scope, transcript retention, and upload eligibility with tests.                                                                                                                                                                                                                                                                                                                        |
| Agent ecosystem surface                | MCP/ACP and documented adapter contracts make Performance Lab usable by agents that are not built into the repo.                                                                                                             | A protocol client can list runs, read evidence, start a bounded repair attempt, append an externally executed attempt, and run verification.                                                                                                                                                                                                                                                                                                           |
| Effect runtime expansion               | Effect can improve long-running runner internals when it provides measurable timeout, interruption, resource cleanup, typed error, or observability behavior without changing public ports.                                  | CDP collection, opencode serve startup cancellation, run cleanup scope, bounded native diagnostics capture, process-runner cancellation, native tool and Docker deadline plumbing, desktop workload cleanup cause capture, and opencode adapter timeout/output-overflow termination are green at focused-test scope. Continue expanding only after another slice has a failing test for cleanup/timeout/retry behavior and still passes module checks. |
| Property-based policy testing          | Generated inputs can cover path traversal, prefix collisions, command audit leakage, and policy edge cases better than example-only tests.                                                                                   | `fast-check` now runs deterministic generated cases for path containment and command audit redaction without adding runtime dependencies. Expand only for security/policy surfaces where hand-picked examples are likely incomplete.                                                                                                                                                                                                                   |
| Typed CDP protocol boundary            | CDP collector strings should drift with the Chrome protocol at typecheck time instead of silently at runtime.                                                                                                                | `devtools-protocol` now type-checks the known renderer CDP method names and partial result payloads while preserving the promise-shaped collector port.                                                                                                                                                                                                                                                                                                |
| Universal target descriptor            | The product can support any language or app type if the target contract describes observable boundaries, ecosystem tags, support level, workload entrypoints, artifact sensitivity, and unsupported capabilities explicitly. | Schema tests validate descriptors for representative frontend, mobile, desktop, CLI, TUI, extension, plugin-hosted, chatbot, voice, game, XR, embedded, backend, worker, batch, queue, database, cache, search, data pipeline, ML, infrastructure, and enterprise-system targets; unsupported deep probes render as experimental instead of silently missing.                                                                                          |
| Target adapter SDK                     | Deep support should come from target-family adapters instead of core runner branches.                                                                                                                                        | A fake HTTP service, CLI command, browser UI, queue consumer, database process, and mobile/device placeholder all register workloads through the same lifecycle contract and pass cleanup, timeout, artifact-label, and module-boundary tests without importing app-specific code into core.                                                                                                                                                           |
| Universal agent interoperability       | Any AI agent can participate if Performance Lab owns one protocol-neutral artifact/tool contract and wraps it for current protocols instead of baking in one provider.                                                       | The same run fixture can be inspected through local JSON tools, an [MCP][mcp]-shaped wrapper, an [ACP][acp]-style coding-agent bridge, and an [A2A][a2a]-style agent handoff draft without changing evidence/task/attempt artifacts or enabling append/run tools by default.                                                                                                                                                                           |
| Ecosystem coverage catalog             | Broad language/framework/platform awareness should be metadata-driven instead of hardcoded into runner behavior.                                                                                                             | Catalog fixtures seeded from [Exercism tracks][exercism-tracks], the [Stack Overflow 2025 technology survey][so-2025-technology], and framework taxonomy sources classify entries by language, runtime, framework, app family, data system, infrastructure, and agent ecosystem tags while keeping unsupported entries out of supported reports.                                                                                                       |
| Support matrix generator               | Users need to know whether a target family is supported, experimental, cataloged, blocked, or deep-adapter-ready before trusting results.                                                                                    | A CLI/read-model test turns registered target adapters, ecosystem catalog entries, smoke refs, known limitations, and artifact policies into a machine-readable support matrix and report section.                                                                                                                                                                                                                                                     |
| Local artifact SQL                     | SQL over JSON/JSONL could improve multi-run analysis and future UI queries.                                                                                                                                                  | Do not add DuckDB until a benchmarked artifact-query slice proves lower complexity or better performance than current in-memory aggregation.                                                                                                                                                                                                                                                                                                           |
| Scripted Electron UI automation        | Real workflow pressure may expose leaks that startup/idle loops miss.                                                                                                                                                        | Do not add Playwright until one target workflow needs UI automation and can run outside the default lightweight verification lane.                                                                                                                                                                                                                                                                                                                     |
| Local trace spans                      | Local-only traces could explain slow or flaky runs better than checkpoints.                                                                                                                                                  | Do not add OpenTelemetry until a trace artifact improves debugging without weakening telemetry consent/default-deny policy.                                                                                                                                                                                                                                                                                                                            |

### Industry-Standard Harness Candidates

| Idea                                   | Patterns To Borrow                                                                                                                                                                                                                                                                                        | Integration Fit                                                                                                                                                                                                                                                     | First TDD Slice / Verification Signal                                                                                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Statistical experiment engine          | [BenchmarkDotNet][benchmarkdotnet-how] separates pilot, overhead, warmup, and actual measurements; [JMH][jmh] favors generated/isolated benchmark setup; [Criterion.rs][criterion] stores statistical run data; [hyperfine][hyperfine] supports warmups and run counts.                                   | Extend suite planning and baseline comparison with warmup repeats, measured repeats, launch repeats, min/max duration, outlier policy, confidence interval, and calibration fields. Keep Domain pure; Application computes plans/results; Infrastructure only runs. | Unit-test synthetic timing/RSS samples for median, confidence interval, outlier policy, and inconclusive classification; then fixture-run a versioned `statistics.json` or compatible `summary.json` fields without changing existing artifact names.      |
| CI regression gate policy              | [k6 thresholds][k6-thresholds], [Lighthouse CI assertions][lighthouse-ci], [sitespeed.io budgets][sitespeed-budget], and [Bencher thresholds][bencher-thresholds] make performance expectations executable.                                                                                               | Build on current CI readiness, baseline cache, release-gate, and RunnerAPI. Initial off/warn/fail policy and regression exit code are in place; next additions are metric selectors, minimum sample counts, noisy-run handling, and historical thresholds.          | CLI/config tests prove default-off exits 0, warn emits machine-readable gate state, fail uses exit code `3`, and CI policy does not perturb cache keys. Future tests should add sample-count and noisy-run gates before claiming statistical CI readiness. |
| Historical baseline service/cache      | [Bencher][bencher-actions] models branch, testbed, measure, and historical baseline; [Criterion.rs][criterion] keeps run-to-run statistical data.                                                                                                                                                         | Extend the current baseline cache before any hosted service. Track branch/testbed/profile, environment fingerprint, pack version, target version, and trend window in local files first.                                                                            | Baseline-cache tests reject incompatible OS/runtime/target fingerprints, accept compatible runs, and mark noisy or undersampled comparisons inconclusive instead of pass/fail.                                                                             |
| Workload and scenario SDK              | [k6 executors][k6-executors] model scheduling intent; [hyperfine parameter scans][hyperfine] vary parameters; JMH and Criterion support benchmark inputs; [WebPageTest][webpagetest-metrics] has scripted journeys and page metrics.                                                                      | Add a typed workload lifecycle around setup, warmup, measure, teardown, parameter matrices, serial/parallel scheduling, and app-specific adapters. Existing opencode and Electron workloads become presets over the same primitives.                                | Contract tests register two sample workloads plus a parameter matrix without editing core runner internals; run-scoped cleanup still records cleanup failures without masking workload failures.                                                           |
| Opt-in trace/profile capture           | [Chrome DevTools Performance][chrome-performance] and [Memory][chrome-memory] panels expose runtime, heap, allocation, and leak views; [Playwright Trace Viewer][playwright-trace] makes traces inspectable; [Clinic.js][clinic], [speedscope][speedscope], and [pprof][pprof] show profiler UX patterns. | Keep captures behind existing sensitive-artifact warnings. Add adapter ports for CPU, heap, allocation timeline, HAR-like network timing, and browser trace artifacts with explicit opt-in, size caps, timeouts, and redaction labels.                              | Fake CDP/native-profiler tests prove capture is off by default, artifacts are sensitivity-tagged, timeout cleanup records bounded errors, and summaries link only artifact refs.                                                                           |
| Static local report and dashboard      | [Criterion HTML reports][criterion-html], BenchmarkDotNet summaries/plots, Playwright trace viewer, and sitespeed.io HTML/HAR/Grafana flows make results explorable without changing the measurement core.                                                                                                | Generate an offline report from `summary.json`, `evidence.jsonl`, baseline comparison, `cdp-metrics.jsonl`, and future trace refs. Future GUI consumes the same read model instead of bypassing RunnerAPI.                                                          | Snapshot tests render a report from fixtures; report includes uncertainty, missing data, artifact sensitivity warnings, and next actions while proving raw command lines, local paths, prompts, and source snippets do not leak.                           |
| Environment and testbed fingerprint    | [BenchmarkDotNet jobs][benchmarkdotnet-jobs] capture runtime/environment knobs; JMH recommends standalone setup for reliable results; Bencher has testbeds; [sitespeed.io][sitespeed-home] records device/browser/network-style context.                                                                  | Enrich `manifest.json` with explicit host/runtime/browser/Electron app profile, power/thermal hints where available, CI machine class, harness/package versions, and missing/disabled probe flags.                                                                  | Manifest fixture tests drive compatible/incompatible baseline decisions and produce data-quality warnings when important fingerprint fields are absent.                                                                                                    |
| Measurement overhead calibration       | BenchmarkDotNet evaluates overhead separately; the existing release-gate self-profile idea can measure Performance Lab itself.                                                                                                                                                                            | Add calibration artifacts for sampler overhead, CDP overhead, native diagnostics overhead, report generation, and runner self-profile. Use calibration to annotate confidence before subtracting anything from target measurements.                                 | Unit/integration tests prove calibration artifacts exist and findings include overhead caveats; no correction is applied until a separate benchmark proves it improves accuracy.                                                                           |
| Observability export bridge            | [OpenTelemetry signals][otel-signals] separate metrics, traces, and logs; [sitespeed.io][sitespeed-home] can ship metrics to time-series backends.                                                                                                                                                        | Add optional local OTLP/metrics export for approved aggregate signals only. Keep telemetry consent/default-deny, redaction, preview, and no-raw-artifact rules unchanged.                                                                                           | Policy tests reject export without consent and redaction; a local collector smoke verifies only approved aggregate run/finding metrics and local trace spans leave the workspace.                                                                          |
| Artifact retention and failure triage  | sitespeed.io can remove passing heavy results; Playwright preserves CI traces for debugging; Lighthouse CI can include or omit passed assertions.                                                                                                                                                         | Add retention policy around preserving failed/inconclusive runs, pruning passing heavy artifacts, compacting summaries, and recording cleanup failures.                                                                                                             | Tests prove passing runs with a prune policy remove only allowed heavy opt-in artifacts, failed/inconclusive runs keep diagnostics, and cleanup failures are appended without hiding the primary result.                                                   |
| Multi-objective optimization campaigns | The existing `optimize-campaign` path already ranks objectives; Bencher supports multiple measures; Lighthouse categories and k6 custom metrics show how mixed goals become policies.                                                                                                                     | Flesh out campaigns for latency, memory, correctness, startup, file/resource counts, and user-defined outcomes while keeping repair `allowed_paths` bounded by target config.                                                                                       | `agent optimize-campaign` fixtures rank speed/memory/correctness tradeoffs, require guard workloads, and reject candidate outcome paths outside the declared improvement scope.                                                                            |
| Adapter marketplace scorecards         | Existing adapter conformance, opencode's local provider adapter, and continuous-benchmarking score/history ideas can become product-grade support evidence.                                                                                                                                               | Turn scorecards into adapter support artifacts with success rate, reviewed acceptance, cost/runtime, changed-file scope, rollback rate, inconclusive rate, policy violations, and transcript-redaction failures. Autonomous repair remains default-off.             | Conformance fixtures require distinct accepted attempts for support gates, and the dashboard read model exposes adapter support status without enabling autonomous repair.                                                                                 |

[a2a]: https://github.com/a2aproject/A2A
[acp]: https://agentclientprotocol.com/get-started/introduction
[benchmarkdotnet-how]: https://benchmarkdotnet.org/articles/guides/how-it-works.html
[benchmarkdotnet-jobs]: https://benchmarkdotnet.org/articles/configs/jobs.html
[bairesdev-frameworks]: https://www.bairesdev.com/blog/top-development-frameworks/
[bencher-actions]: https://bencher.dev/docs/how-to/github-actions/
[bencher-thresholds]: https://bencher.dev/docs/explanation/thresholds/
[chrome-memory]: https://developer.chrome.com/docs/devtools/memory
[chrome-performance]: https://developer.chrome.com/docs/devtools/performance/reference
[clinic]: https://clinicjs.org/
[criterion]: https://bheisler.github.io/criterion.rs/book/
[criterion-html]: https://bheisler.github.io/criterion.rs/book/user_guide/html_report.html
[exercism-tracks]: https://exercism.org/tracks
[hyperfine]: https://github.com/sharkdp/hyperfine/blob/master/README.md
[jmh]: https://github.com/openjdk/jmh
[k6-executors]: https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/
[k6-thresholds]: https://grafana.com/docs/k6/latest/using-k6/thresholds/
[lighthouse-ci]: https://github.com/GoogleChrome/lighthouse-ci/blob/main/docs/configuration.md
[mcp]: https://modelcontextprotocol.io/docs/getting-started/intro
[otel-signals]: https://opentelemetry.io/docs/concepts/signals/
[playwright-trace]: https://playwright.dev/docs/trace-viewer
[pprof]: https://pkg.go.dev/runtime/pprof
[sitespeed-budget]: https://www.sitespeed.io/documentation/sitespeed.io/performance-budget/
[sitespeed-home]: https://www.sitespeed.io/
[so-2025-technology]: https://survey.stackoverflow.co/2025/technology
[speedscope]: https://github.com/jlfwong/speedscope
[webpagetest-metrics]: https://docs.webpagetest.org/metrics/page-metrics/

## Avoid These Traps

- building UI workflows that bypass the runner API
- mixing UI process memory with target measurements
- treating confidence scores as evidence
- accepting agent patches without TDD and workload verification
- making opencode-specific probes part of generic core
- collecting telemetry before redaction, preview, and consent are designed
- splitting into many packages before runner contracts settle
- guessing Electron process roles when the platform cannot identify them reliably
- adding infrastructure libraries without a failing test or benchmark that proves the dependency earns its weight

## Decision Log

- Runner owns measurement truth. UI/control-plane processes may configure and display runs, but must not own sampling, target launch, or artifact truth.
- opencode remains a deep adapter and compatibility proving ground. Generic Electron/Desktop behavior must not depend on opencode hidden routes.
- Evidence records come before probabilistic ranking. Confidence is a summary of evidence quality, applicability, history, and false-positive risk.
- Agent mode is bounded repair, not free-form prompting. Every accepted patch needs characterization, tests, verification workload results, and focused scope.
- Agent-first does not mean supported autonomous repair. The product can be agent-first at the artifact, CLI, manifest, and contract level while autonomous repair remains gated.
- Real provider adapters stay thin. Performance Lab owns policy enforcement, source-control handoff, verification, acceptance, and artifact truth.
- Completion has two bars: serious V1 and production-grade V1. After production-grade V1, new adapters, richer scorecards, better packs, and deeper integrations are evolution rather than missing foundation.
- Telemetry is not part of V0. It must be opt-in, previewable, redacted, and separable from local diagnostic behavior.
- Supporting technologies must stay scoped to the layer where they pay off: generated testing in tests, protocol types at integration edges, lifecycle runtimes at side-effect boundaries, and heavier runtime tooling only after a product slice proves it.
