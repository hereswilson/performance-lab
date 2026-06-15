# Performance Lab Agent Guide

Performance Lab is agent-first, not agent-only. Agents may help inspect, test, and propose repairs, but the runner artifacts and verification results remain the source of truth.

## Operating Rules

- Use `bun run verify` before claiming a broad change is complete.
- Follow `characterize -> patch -> test -> verify` for repair work.
- Do not enable autonomous repair by default.
- Do not upload artifacts, heap snapshots, native diagnostics, process logs, prompts, command lines, paths, or environment details without explicit user consent.
- Keep telemetry off unless a future explicit consent flow says otherwise.
- Keep changes inside the task's `allowed_paths`.
- Treat failed, rejected, and inconclusive attempts as useful state.
- Use run-scoped cleanup for started processes, local servers, CDP sessions, snapshot triggers, and native diagnostics; cleanup failures should be recorded without hiding the primary workload failure.
- Summarize command audit records by argv prefix only. Do not expose full command lines unless a human explicitly asks for that artifact.

## Agent Artifacts

- `manifest.json`: run configuration and environment metadata.
- `summary.json` and `summary.md`: machine and human run summaries.
- `evidence.jsonl`: measured facts, symptoms, hypotheses, repairs, and verification requirements.
- `diagnosis.json`: optional shared advisory diagnosis read model for normal mode and agent mode.
- `coverage-ledger.json`: optional whole-app coverage loop state with planned workloads, completed workloads, skipped surfaces, blind spots, and next probe context.
- `agent-tasks.jsonl`: bounded repair tasks with required tests, rollback criteria, and target-scoped allowed paths when a run comes from `TargetAppConfig.improvement_scope`.
- `agent-tasks.jsonl` tasks may include a compact `context_strategy` for Code Mode handoff: prefer artifact refs first, then source code, MCP documentation, documentation, and detective work only as explicitly planned follow-up context.
- `agent-attempts.jsonl`: accepted, rejected, and inconclusive agent repair outcomes.
- `agent-patch-rejections.jsonl`: patch/source-control/sandbox rejection audit rows linked by `attempt_id`.
- `agent-rollbacks.jsonl`: rollback instructions and review-triggered rollback audit rows linked by `attempt_id`.
- `agent-adapter-scorecard.json`: golden-corpus adapter scorecard with attempt outcomes, changed-file scope, rollback status, runtime, and cost summaries.
- `model-evaluations.jsonl`: heuristic/playbook evaluation reports and calibration data.
- `run-events.jsonl`: agent-friendly local run lifecycle, measurement, and progress events.
- `cdp-metrics.jsonl`: optional renderer heap, DOM, and timing metrics from opt-in CDP collection.

## Readiness

The checked-in capability manifest lives at `.well-known/performance-lab/agent.json`.

Controlled self-dogfooding is allowed when work remains local, scoped, and verified. Autonomous repair is not ready until real provider adapters are implemented and pass the conformance, sandbox, source-control, verification, and golden-corpus adapter scorecard gates.

Run `bun packages/runner/src/cli/entrypoint.ts agent release-gate` when an external agent needs the autonomous repair release gate. The report separates missing real-provider and scorecard evidence from the default-off autonomous repair policy. A supported real provider adapter may clear the provider prerequisite, and a candidate golden-corpus adapter scorecard may clear scorecard evidence, but autonomous repair must remain blocked until an explicit release changes the default policy after all gates pass.

## Agent Modes

- Probe Mode is black-box measurement. It can start explicit target apps, run workloads, write run artifacts, and compare measurements without requiring source code. It must not mutate source, run providers, apply repairs, or export telemetry.
- Trace Mode is gray-box diagnosis. It can inspect run artifacts, logs, traces, metrics, snapshots, source maps, symbols, and runtime metadata to summarize findings and plan zoom scopes. It remains read-only and must not patch source code.
- Repair Mode is white-box source work. It requires a source-control worktree, characterized evidence, bounded allowed paths, tests, verification, and review. Autonomous repair remains off by default, and patches require clean source-control handoff. Repair Mode may use read-only reference sources such as subtree-vendored repositories or dependency source for idioms, APIs, examples, tests, and pattern artifacts, but they are reference material, not mutable repair worktrees or target code. Do not edit reference sources or import application code from them unless explicitly asked.

Run `bun packages/runner/src/cli/entrypoint.ts agent modes` when an external agent needs the Probe, Trace, and Repair mode capability contract.

Run `bun packages/runner/src/cli/entrypoint.ts agent repair-context <request-json-file>` when Repair Mode needs read-only ecosystem or dependency source context. The request must use `schema_version: 1`, declare a local worktree root, bounded repair allowed paths, and one or more reference source paths inside that worktree. The command may read reference source files and return cited pattern artifact drafts, but it must not edit reference sources, import application code from them, start targets, run providers, apply repairs, write telemetry, or enable autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent source-plan --dry-run <source-request-json>` when Repair Mode needs GitHub, git, archive, or local reference sources planned before `agent repair-context`, or when no reference source is available and the agent needs bounded detective-work planning. The request must use `schema_version: 1`, declare a local worktree root, bounded repair allowed paths, and pinned external sources when sources are declared. GitHub and git sources must include a concrete commit SHA, archives must include a SHA-256 digest, and materialized reference paths must stay inside the declared worktree and outside repair `allowed_paths`. Context resolution uses combined source/MCP/docs evidence layers: pinned or local source code, declared MCP documentation resources, and declared documentation URLs may all guide understanding together. When none of those are available, `detective_work` may plan runtime introspection, implementation-example search, execution tracing, diagnostic probes, and binary inspection, but only as a dry-run plan requiring explicit follow-up execution or consent. Materialized reference sources are retained between runs by default; cleanup is opt-in through the request retention mode, and force cleanup must be explicit. This command may return planned acquisition and cleanup commands, context options, bounded detective-work planning, and a follow-up `repair-context` request when reference sources exist, but it must not fetch sources, remove sources, contact MCP servers, read documentation URLs, run detective probes, start targets, run providers, apply repairs, write telemetry, or enable autonomous repair.

Deterministic provider adapter readiness may exercise conformance plus success and failure-mode smoke locally, but passing that harness does not enable autonomous repair or make any adapter default-supported. A support catalog can only promote a real provider adapter when its passed conformance refs and smoke refs use sibling `agent-attempts.jsonl#<attempt-id>` refs backed by sibling `agent-attempts.jsonl` records with unique attempt IDs for the same adapter and latest accepted reviews in sibling `agent-reviews.jsonl`. Passed conformance and smoke gates must cite distinct attempt IDs; one attempt cannot satisfy multiple support gates. Support catalogs must keep `autonomous_repair: false`; autonomous readiness cannot be claimed through provider support evidence. Passed conformance refs must resolve to accepted, verified attempts. Review records must be created against attempts that already exist in the same run's `agent-attempts.jsonl`; prefer `agent review-attempt-id` when reviewing canonical run attempts by ID. In the append-only review log, the latest review decision for a support-catalog-referenced attempt controls promotion.

A local JSON tool gateway may wrap the protocol-neutral agent tool contract for shadow replay and local integration experiments. The supported read-only MCP stdio server exposes read-only protocol-neutral tools and resources through MCP 2025-06-18 JSON-RPC while append-mode and run-mode tools remain disabled. The ACP bridge descriptor gives ACP clients a `session/new` MCP server configuration that can attach Performance Lab's MCP server; Performance Lab is not an ACP coding-agent server and does not process ACP prompt turns.

The protocol-neutral tool contract must include input/result schema names and local JSON gateway availability for every tool. Run-mode tools remain disabled in the local JSON gateway. Run-mode and append-mode tools remain disabled through `agent mcp-server`.

Run `bun packages/runner/src/cli/entrypoint.ts agent adapter-scorecard <output-dir> <scorecard-request-json>` when an external agent needs a local golden-corpus adapter scorecard. The request must use `schema_version: 1`, declare the adapter identity and corpus cases with bounded allowed paths and required tests, and read attempts from the output directory. This command must not run providers, mutate source, append artifacts, export telemetry, or enable autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent protocol-conformance` when an external agent needs the read-only MCP stdio plus ACP bridge descriptor conformance report. This checks the MCP server and ACP bridge descriptor without starting targets, running providers, writing artifacts, or enabling autonomous repair.

`agent evaluate-interface` runs artifact-backed, local-only protocol-neutral shadow replay for Cloudflare-style, TanStack-style, and blended interface options. It requires a strict `schema_version: 1` local-only request and a complete run artifact directory before replay. The blended path is the first-class Code Mode dogfood workflow: it returns a read-only `agent call-tools` script using session, evidence query, repair feasibility, run events, evidence, and baseline tools, and it may compose optional `source_plan_request` source/MCP/docs/detective context planning plus read-only repair reference context when local reference sources are available. It does not run providers, does not call real MCP or ACP protocols, does not run detective probes, does not mutate source, and does not enable autonomous repair.

`agent run-attempt` and `agent verify-attempt` are explicit local, policy-gated commands. `agent run-attempt` uses the matching run-scoped `agent-tasks.jsonl` task when present, including target-app allowed paths and command policy. Scripted runs replay structured step results through the repair loop. Command-adapter runs are default-deny and require artifact-backed stable pre-patch characterization proof plus a reviewed support catalog supplied as `--support-catalog <agent-adapter-support.json>` before provider execution, including `agent adapter-readiness` conformance and smoke fixtures that can reach patch. `pre_patch_characterization.evidence_refs` must resolve inside the run output directory to at least two distinct local evidence records that match the finding and metric and remain above the task success threshold in separate repeats. Command-adapter runs also require the CLI host to set `PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST` to an explicit JSON allowlist of provider argv prefixes; request JSON must not authorize its own provider command or support catalog. For `local-git` handoffs, the CLI verifies the declared repository root, worktree path, branch, base ref/commit, ancestry, and clean worktree state before provider execution. Command-adapter `characterize`, `test`, and `verify` steps are audited as source-control-stable; only `patch` may mutate source, and patch writes are audited against the declared worktree plus sandbox allowed paths before an attempt or support catalog can be accepted. Command-adapter steps run from the declared source-control worktree. `agent adapter-readiness` fixtures may use separate clean worktrees for conformance and smoke; when fixture worktrees differ, request `command.cwd` must be omitted and host allowlist cwd rules are checked against each fixture-bound worktree. Command env must match `sandbox_policy.env.explicit`, unsupported `sandbox_policy.network.mode: none` requests fail before provider execution, command timeouts default to and cannot exceed `command_policy.timeouts.per_command_ms`, provider artifact refs must stay relative and inside declared evidence or task paths, provider stdout/stderr overflows become failed steps without transcript leakage, and timeout and output-overflow cleanup terminates provider child processes where the local OS exposes them. These commands do not make autonomous repair default-supported.

`agent adapter-readiness` returns a `review_handoff` with concrete `agent review-attempt-id` commands for support-catalog-referenced conformance and smoke attempts. Use those commands after inspecting the generated attempts, then run `agent release-gate --support-catalog <agent-adapter-support.json>`.

Run `bun packages/runner/src/cli/entrypoint.ts agent preflight <repo-root>` before self-dogfooding to verify that the manifest, guide, CLI surface, artifact map, and autonomy gates are all in sync.

Run `bun packages/runner/src/cli/entrypoint.ts agent orient <output-dir>` when an external agent needs one compact read-only starting point for a completed run. The orientation packet may summarize safe entrypoints, readable artifacts, run state, a suggested read-only tool script, and the next bounded action. It also returns a refs-first Code Mode handoff packet with artifact refs, a bounded `agent call-tools` script, token-saving progressive disclosure steps, agent compatibility profiles, and the source/MCP/docs/detective context strategy. Compatibility profiles let agents choose among local JSON Code Mode, experimental MCP read-only clients, filesystem artifact reads, stdout JSON CLI, or low-context summary handoffs according to the capabilities they actually have. It must not enable run-mode tools or autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent plan-next <output-dir>` when an external agent needs a concrete bounded workflow plan for the selected finding or the next whole-app coverage probe from `coverage-ledger.json`. The plan may include task limits, required tests, command-policy argv prefixes, a pre-patch characterization gate, a provider gate, a coverage-followup section, a refs-first Code Mode handoff packet, a read-only tool script, attempt request requirements, agent compatibility profiles, and local-only draft scripted/command attempt request templates. The Code Mode packet should be the preferred low-token handoff surface when the agent can run local JSON tool scripts; otherwise choose the advertised MCP, filesystem, stdout JSON, or low-context summary profile that matches the agent host. Start from artifact refs and use follow-up tools to hydrate only selected evidence, tasks, run events, baseline details, and coverage ledger details. The characterization gate requires repeat local evidence before patching, routes memory findings to sample artifacts and speed findings to timing artifacts, and should mark moving/noisy findings inconclusive. The provider gate points to `agent adapter-readiness`, `agent run-attempt --support-catalog`, `agent attempts`, canonical `agent review-attempt-id`, the local support catalog, and `agent release-gate --support-catalog` so command-provider use remains explicit, host-allowlisted, conformance-backed, smoke-backed, review-backed, and default autonomous repair remains off. Draft command templates include placeholder pre-patch characterization proof that must be replaced with stable local repeat evidence before provider execution. Draft templates must remain invalid until placeholder fields are replaced, must redact explicit environment values, and must not execute providers, append attempts, or authorize their own command adapter or support catalog.

Run `bun packages/runner/src/cli/entrypoint.ts agent improve-target --dry-run <target-config-json>` before applying Performance Lab to another local app. The target config must use `schema_version: 1`, separate target, measurement, and improvement-scope blocks, avoid inherited target env, keep repair paths inside the declared source root, and produce only a local dry-run plan. The plan includes `target_support`, which advertises the supported black-box local command-process path for any declared local app and the source/MCP docs/documentation/detective-work context layers needed for deeper app-specific diagnosis. This command must not start the target app, run providers, write artifacts, export telemetry, or enable autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent run-target --execute <target-config-json>` only when target measurement execution is explicit. This command may start the target and write normal run artifacts, but it must not run providers, apply repairs, append agent attempts, export telemetry, or enable autonomous repair. After it completes, use `agent orient <output-dir>` and `agent plan-next <output-dir>` on the returned run directory.

Run `bun packages/runner/src/cli/entrypoint.ts agent run-campaign --execute <campaign-run-json>` only when target measurement execution and campaign handoff materialization are both explicit. The request must use `schema_version: 1` with separate `target_config` and `campaign_request` blocks. Campaign repair `allowed_paths` must stay inside `target_config.improvement_scope`; the command validates that scope before starting the target or appending repair artifacts. This command may start the target, write normal run artifacts, append one campaign evidence record, append one bounded agent task, and return the next plan plus canonical `agent adapter-readiness`, `agent review-attempt-id`, `agent release-gate --support-catalog`, `agent run-attempt --support-catalog`, and `agent attempts` follow-up commands. It must not run providers, apply repairs, append attempts, export telemetry, or enable autonomous repair. Inspect the returned `next_plan` before any `agent run-attempt`.

Run `bun packages/runner/src/cli/entrypoint.ts agent optimize-campaign <campaign-request-json>` when an external agent needs a read-only high-to-low optimization campaign plan. The request must use `schema_version: 1`, name the target application entrypoints, declare nested scopes, objectives, and optional outcome/cache signals. Cache signals must cite declared scopes, and outcome candidate paths must remain contained in the selected mutation scope after policy path normalization. The plan may rank multi-objective speed/memory/correctness tradeoffs, recommend cache policies only from evidence, and define blast-radius guard workloads. It must not run providers, repairs, target apps, telemetry export, or autonomous optimization.

Run `bun packages/runner/src/cli/entrypoint.ts agent plan-whole-app-campaign <whole-app-campaign-json>` when an external agent needs a read-only full-app profiling sweep plan before executing individual target measurements. The request must use `schema_version: 1`, declare a local repo root and bounded allowed paths, and may declare an output root, package manager, runner command prefix, application metadata, package scripts, and explicit agent commands. When package scripts are omitted, the CLI reads only `name` and `scripts` from local `package.json`; when agent commands are omitted, no self-dogfood agent-command lanes are added. The plan expands the app into representative cold-start, protocol, artifact-read, test, verification, and validation workflow lanes, includes a coverage ledger of discovered surfaces, selected workloads, skipped surfaces, and plan-time blind spots, generates explicit `agent run-target --execute` target configs for workflows that have enough concrete context, defers artifact-heavy workflows until a completed run directory exists, and returns an `optimize-campaign` request over the workflow matrix. This command must not start targets, write run artifacts, run providers, apply repairs, export telemetry, or enable autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent prepare-campaign-repair <output-dir> <campaign-request-json>` only after a completed local run directory exists and a human or agent explicitly wants the campaign handoff materialized for Repair Mode. When the run manifest has `agent_improvement_scope`, campaign repair `allowed_paths` must stay inside that scope before any evidence or task artifact is appended. This command appends one matching `evidence.jsonl` record and one bounded `agent-tasks.jsonl` task, then returns canonical `agent plan-next`, `agent attempts`, and `agent review-attempt-id` follow-up commands, but it must not run providers, repairs, target apps, append attempts, export telemetry, or enable autonomous repair. After it completes, use `agent plan-next <output-dir>` to inspect the bounded task before any `agent run-attempt`.

Run `bun packages/runner/src/cli/entrypoint.ts agent mcp-server --describe` when an external agent needs the supported read-only MCP stdio server descriptor. Use `--request <json-rpc-request-file>` for one local JSON-RPC call or `--stdio` for newline-delimited stdio. This server may list/read resources and call read-only tools, but it must not expose append/run tools, export telemetry, or enable autonomous repair.

Run `bun packages/runner/src/cli/entrypoint.ts agent mcp-conformance` when an external agent needs an MCP 2025-06-18 conformance smoke for the read-only MCP stdio server. This checks initialization, tool discovery, resource discovery, protocol version, and run-tool denial without starting targets, writing artifacts, enabling telemetry, or enabling append/run tools.

Target runs derive `agent-tasks.jsonl` allowed paths and required tests from `TargetAppConfig.improvement_scope`, so external agents can inspect evidence and pick up a bounded target-app repair without guessing repository scope.

## CLI Commands

- `bun packages/runner/src/cli/entrypoint.ts agent manifest`
- `bun packages/runner/src/cli/entrypoint.ts agent readiness`
- `bun packages/runner/src/cli/entrypoint.ts agent release-gate`
- `bun packages/runner/src/cli/entrypoint.ts agent modes`
- `bun packages/runner/src/cli/entrypoint.ts agent repair-context <request-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent source-plan --dry-run <source-request-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent preflight <repo-root>`
- `bun packages/runner/src/cli/entrypoint.ts agent orient <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent plan-next <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent improve-target --dry-run <target-config-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent run-target --execute <target-config-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent run-campaign --execute <campaign-run-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent optimize-campaign <campaign-request-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent plan-whole-app-campaign <whole-app-campaign-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent prepare-campaign-repair <output-dir> <campaign-request-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent tools`
- `bun packages/runner/src/cli/entrypoint.ts agent adapter-scorecard <output-dir> <scorecard-request-json>`
- `bun packages/runner/src/cli/entrypoint.ts agent mcp-server --describe|--request|--stdio`
- `bun packages/runner/src/cli/entrypoint.ts agent mcp-conformance`
- `bun packages/runner/src/cli/entrypoint.ts agent protocol-conformance`
- `bun packages/runner/src/cli/entrypoint.ts agent call-tool <tool-name> <request-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent call-tools <request-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent evaluate-interface <request-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent tasks <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent attempts <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent patch-rejections <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent rollbacks <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent model-evaluations <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent summary <output-dir>`
- `bun packages/runner/src/cli/entrypoint.ts agent append-attempt <output-dir> <attempt-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent run-attempt <output-dir> <attempt-request-json-file> [--support-catalog <agent-adapter-support.json>]`
- `bun packages/runner/src/cli/entrypoint.ts agent adapter-readiness <output-dir> <readiness-request-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent verify-attempt <attempt-json-file>`
- `bun packages/runner/src/cli/entrypoint.ts agent review-attempt <output-dir> <attempt-json-file> --decision <decision>`
- `bun packages/runner/src/cli/entrypoint.ts agent review-attempt-id <output-dir> <attempt-id> --decision <decision>`
- `bun packages/runner/src/cli/entrypoint.ts agent telemetry-export <envelope-json-file> <output-dir> --consent <consent>`
