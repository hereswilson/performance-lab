# Agent Command And Tool Contract Policy

Agent-facing command and tool surfaces stay local, auditable, and contract-first.

Command policy remains default-deny. Command approvals may track pending
requests and remembered approvals, but approvals do not broaden the underlying
command, path, network, or cwd policy. A command must still pass policy
evaluation before a remembered approval can apply.

Command audit records use argv-prefix summaries rather than full command lines.
This keeps local paths, prompts, branch names, and provider arguments out of
routine policy summaries.

The protocol-neutral agent tool contract must declare schema names and full
local JSON schema objects for every tool input and result. It must also state
whether the local JSON gateway can run the tool. The local JSON gateway remains
protocol-neutral and cannot clear MCP/ACP protocol gates by itself.
`agent mcp-server` is the supported read-only MCP stdio bridge for those same
artifact-backed read paths. Append-mode and run-mode tools remain disabled
through the MCP server and the local JSON gateway unless a future explicit
release adds separate policy-gated support.

The first-class read-only agent tools include `readAgentSession`,
`queryEvidence`, `listRunEvents`, `assessRepairFeasibility`, `adviseCache`, and
`optimizeOutcomes`. They are first-class through `agent tools`, `agent
call-tool`, `agent call-tools`, and the supported read-only MCP stdio server
rather than separate one-off CLI aliases. `readAgentSession` is also exposed as
the MCP resource template `performance-lab://session{?output_dir}`. The base
`performance-lab://session` resource returns descriptor guidance so clients can
read every listed resource safely.

`agent evaluate-interface <request-json-file>` is the first-class blended Code
Mode dogfood workflow. It still compares Cloudflare-style, TanStack-style, and
blended options, but the blended result now returns a read-only `agent
call-tools` script that combines session orientation, evidence query, repair
feasibility, run-event inspection, evidence reads, and baseline comparison. A
request may include `source_plan_request` so the same workflow can layer source
code, MCP documentation, documentation URLs, and bounded detective-work planning
before repair. If local reference sources are already available, the workflow
may also include a read-only repair reference context. It does not fetch sources,
contact MCP servers, read documentation URLs, run detective probes, start
targets, run providers, mutate source, export telemetry, or enable autonomous
repair.

`run-events.jsonl` is the agent-friendly lifecycle and progress artifact for a
run. `RunnerAPI.readRunEvents(output_dir)` reads that artifact, and
`RunnerRunHandle.subscribeEvents(...)` gives hosts a live lifecycle event stream
for active runs. Control-plane run inspection includes events, and
`subscribeRunEvents(...)` forwards active-run events to UI or agent shells.

`agent modes` prints the product-level agent mode contract. Probe Mode is
black-box target measurement without source mutation. Trace Mode is read-only
gray-box diagnosis from run artifacts and runtime metadata. Repair Mode is
white-box bounded source work after characterization, allowed paths, tests,
verification, and review. Repair Mode may use read-only reference sources for
idioms, APIs, examples, tests, and pattern artifacts; vendored repositories
remain reference material and must not be edited or imported from by application
code unless explicitly requested.

`agent repair-context <request-json-file>` is the read-only Repair Mode
reference-source workflow. It validates `schema_version: 1`, a local worktree
root, bounded repair allowed paths, and local reference source paths that stay
inside the worktree and do not overlap the repair mutation scope. It may read
reference source files and return cited pattern artifact drafts. It does not
start targets, run providers, apply repairs, edit reference sources, write
telemetry, or enable autonomous repair.

`agent source-plan --dry-run <source-request-json>` is the read-only source
acquisition planning workflow for Repair Mode reference sources. It validates
`schema_version: 1`, a local worktree root, bounded repair allowed paths, a
materialization root, and pinned GitHub, git, archive, or local sources.
GitHub/git sources require concrete commit SHAs, archive sources require
SHA-256 digests, and planned materialization paths must stay inside the
worktree and outside the repair mutation scope. Materialized reference sources
are retained between runs by default. Cleanup is opt-in through the request
retention mode, force cleanup must be explicit, and local reference sources are
not owned by Performance Lab. Context resolution uses combined
source/MCP/docs evidence layers: pinned or local source code, declared MCP
documentation resources, and declared documentation URLs may all guide the same
repair context. When no source or documentation context is available, the
request may declare `detective_work` so the command can return bounded
detective-work planning for runtime introspection, implementation-example
search, execution tracing, diagnostic probes, and binary inspection. Detective
work is still dry-run planning and requires explicit follow-up execution or
legal consent where applicable. The command may return planned acquisition and
cleanup argv, context options, bounded detective-work planning, and a follow-up
`repair-context` request when reference sources exist. It does not fetch or
remove sources, contact MCP servers, read documentation URLs, run detective
probes, start targets, run providers, apply repairs, write telemetry, or enable
autonomous repair.

`agent improve-target --dry-run <target-config-json>` is the read-only planning
surface for another local app. Its `target_support` section advertises the
supported black-box local command-process path for any declared local app, then
points deeper diagnosis to run artifacts, source code, MCP documentation,
documentation URLs, and bounded detective-work planning. `agent run-target
--execute <target-config-json>` is a separate CLI run-mode surface that may
start the declared target and write normal local run artifacts. It is not a
local JSON gateway tool, does not run providers or repairs, does not append
agent attempts, and does not enable autonomous repair. Target-run
`agent-tasks.jsonl` records derive allowed paths and required tests from
`TargetAppConfig.improvement_scope`.

`agent run-campaign --execute <campaign-run-json>` is a separate CLI run-mode
surface that combines explicit target measurement with campaign repair package
materialization. The request separates `target_config` from `campaign_request`;
campaign repair `allowed_paths` must stay inside `target_config.improvement_scope`
before the target starts. The command may start the target, write normal run
artifacts, append one campaign evidence record and one bounded task, and return
`agent plan-next`. It does not run providers or repairs, does not append
attempts, does not export telemetry, and does not enable autonomous repair. Its
next commands route through `agent attempts` and canonical `agent
review-attempt-id` after a bounded attempt exists, avoiding temporary attempt
JSON files for review.

`agent release-gate` is a read-only autonomous repair gate report. It separates
missing prerequisites, such as real-provider smoke evidence and a candidate
golden-corpus adapter scorecard, from the deliberate default-off autonomous
repair policy. Clearing provider and scorecard readiness does not make
autonomous repair supported until an explicit release changes the default after
all gates pass. Support catalogs are trusted only when passed conformance refs
and smoke refs resolve to sibling `agent-attempts.jsonl` records and those
conformance and smoke attempts have accepted reviews in sibling
`agent-reviews.jsonl`. `agent review-attempt` records those reviews only for
attempts that already exist in the same run's
`agent-attempts.jsonl`. `agent review-attempt-id` is the canonical artifact
review path when the reviewer already has an attempt ID from
`agent-attempts.jsonl`, avoiding temporary attempt JSON files.

`agent adapter-scorecard <output-dir> <scorecard-request-json>` reads local
attempt and rollback artifacts to produce a golden-corpus adapter scorecard. A
candidate scorecard can clear the scorecard evidence blocker only when every
case has a matching accepted, verified, in-scope attempt with no policy
violations or rollback requirements. Scorecards never enable autonomous repair.

`agent orient <output-dir>` returns a compact, read-only starting packet plus a
refs-first Code Mode handoff packet. The packet includes artifact refs, a
bounded `agent call-tools` script, token-saving progressive disclosure steps,
agent compatibility profiles, and the source/MCP/docs/detective context
strategy. The recommended profile is local JSON Code Mode when the agent can run
the CLI, but the packet also advertises supported read-only MCP clients,
filesystem artifact readers, stdout JSON CLI agents, and low-context summary
agents so each host can choose the cheapest effective read path. It must not
enable run-mode tools, providers, source mutation, telemetry export, or
autonomous repair.

`agent plan-next <output-dir>` may return a pre-patch characterization gate, a
provider gate, plus draft scripted and command attempt request templates for the
selected task. It also returns a refs-first Code Mode handoff packet that should
be the preferred low-token agent surface when the host can run local JSON tool
scripts. Hosts that cannot use that substrate should select the advertised MCP,
filesystem, stdout JSON, or low-context summary compatibility profile. Start
from artifact refs and use follow-up tools to hydrate only selected evidence,
tasks, run events, baseline comparisons, and source context plans. The
characterization gate requires repeat
local evidence before patching, routes memory findings to sample artifacts and
speed findings to timing artifacts, and treats moving or non-reproduced findings
as inconclusive state rather than a patch target. The provider gate points to
`agent adapter-readiness`, `agent run-attempt --support-catalog`,
`agent attempts`, `agent review-attempt-id`, the local support catalog, and
`agent release-gate --support-catalog` so
command-provider use remains explicit, host-allowlisted, conformance-backed,
smoke-backed, review-backed, and default autonomous repair remains off. Draft
templates are local, artifact backed
scaffolds for agents to fill in; they remain invalid until placeholder fields
are replaced, redact explicit environment values, and use `manifest.json` target
improvement scope when selecting a repair worktree root. They do not execute
providers, append attempt records, or authorize command adapters. Command
templates include placeholder pre-patch characterization proof that must be
replaced with stable local repeat evidence before provider execution. Command
templates still require both the CLI host allowlist and a reviewed support
catalog supplied as the `--support-catalog` CLI argument before
`agent run-attempt` can execute a provider, and are omitted when the task network
policy cannot be executed by command adapters.

`agent adapter-readiness` returns a `review_handoff` with concrete
`review-attempt-id` commands for support-catalog-referenced conformance and
smoke attempts. Release-gate consumers still require the resulting accepted
reviews in sibling `agent-reviews.jsonl`. Support-catalog conformance and smoke
evidence refs must use the sibling form `agent-attempts.jsonl#<attempt-id>` so
the catalog cannot cite another run while borrowing local attempt IDs. Sibling
attempt IDs must be unique before a catalog can use them as support evidence.
Passed conformance and smoke gates must cite distinct attempt IDs; one reviewed
attempt cannot satisfy multiple support gates.
Support catalogs must keep `autonomous_repair: false`; provider support
evidence cannot claim autonomous readiness.
Passed conformance refs must resolve to accepted, verified attempts. The latest
append-only review decision for each referenced attempt is authoritative; a
later `reject` prevents promotion until a later accepted review is appended.

`agent run-attempt <output-dir> <attempt-request-json-file>
[--support-catalog <agent-adapter-support.json>]` binds execution to the
matching run-scoped `agent-tasks.jsonl` record when one exists. Target-app
attempts keep changed files repo-relative to the declared source-control
worktree while policy checks resolve those files against the task's absolute
allowed paths. Command-adapter attempts, including `agent adapter-readiness`
conformance and smoke fixtures that can reach patch, require artifact-backed
stable pre-patch characterization proof and a reviewed matching support catalog
before provider execution. For `local-git` handoffs, the CLI verifies the
declared repository root, worktree path, branch, base ref/commit, ancestry, and
clean worktree state before provider execution. Command-adapter `characterize`,
`test`, and `verify` steps are audited as source-control-stable; only `patch`
may mutate source, and patch writes are audited against the declared worktree
plus sandbox allowed paths. Command-adapter steps run from the declared
source-control worktree. `agent adapter-readiness` fixtures may use separate
clean worktrees for conformance and smoke; when fixture worktrees differ,
request `command.cwd` must be omitted and host allowlist cwd rules are checked
against each fixture-bound worktree. The
`pre_patch_characterization.evidence_refs` entries must resolve inside the run
output directory to local `EvidenceRecord` JSONL records that match the finding
and metric and remain above the task success threshold in at least two distinct
repeats.

`agent optimize-campaign <campaign-request-json>` is a read-only planning
surface for repo-wide or target-app optimization campaigns. It can start from
whole-application scopes, zoom toward bounded repair scopes, define
blast-radius guard workloads, rank candidate outcomes with constraint-aware
multi-objective utility, and recommend cache policies from explicit evidence
signals. Cache signals must cite declared campaign scopes, and outcome
candidate paths must stay inside the selected mutation scope after policy path
normalization. It does not run target apps, providers, repairs, telemetry
export, or autonomous optimization.

`agent prepare-campaign-repair <output-dir> <campaign-request-json>` is the
explicit append-only bridge from Trace Mode campaign planning into Repair Mode.
It requires a completed local run directory, appends a matching evidence record
and bounded `agent-tasks.jsonl` task, and leaves provider execution, target
execution, attempt appends, telemetry export, and autonomous repair off. When
the run manifest includes `agent_improvement_scope`, campaign repair
`allowed_paths` must stay inside that scope before any append occurs. Agents must
still inspect the resulting task through `agent plan-next` before any
policy-gated `agent run-attempt`. Campaign handoffs should route command
providers through `agent adapter-readiness`, canonical `agent review-attempt-id`,
`agent release-gate --support-catalog`, and only then
`agent run-attempt --support-catalog`, followed by `agent attempts` and
verification/review commands.

`agent mcp-server --describe|--request|--stdio` is the supported read-only MCP
stdio integration surface for external tools that speak MCP 2025-06-18
JSON-RPC. It lists read-only tools, exposes the manifest/modes/tools resources,
and delegates calls to the same artifact-backed gateway and read-only planning
workflows used by the CLI. It does not advertise append/run tools and does not
make a provider adapter supported.

`agent mcp-conformance` runs a local smoke against the supported read-only MCP
stdio server. A passing result proves initialization, tool discovery, resource
discovery, protocol version handling, and run-tool denial for this read-only
surface; it does not satisfy provider adapter gates.

`agent protocol-conformance` combines the MCP conformance result with the ACP
bridge descriptor. The ACP bridge descriptor lets ACP clients attach the
Performance Lab MCP server, but it is not a Performance Lab ACP coding-agent
server.
