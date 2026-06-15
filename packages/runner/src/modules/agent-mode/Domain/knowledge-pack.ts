import { createAgentTask, type AgentTask, type EvidenceRecord } from "../../../contracts/index.ts"
import { type KnowledgeLearning, type LearnedHeuristicPrior, type LearnedPlaybookPrior } from "./learning.ts"

export type HeuristicSignal = {
  id: string
  weight: number
}

export type ModelApplicability = {
  runtimes: string[]
  frameworks: string[]
  platforms: string[]
  apps: string[]
}

export type CauseMetadata = {
  kind: "cause"
  tags: string[]
  applies_to: ModelApplicability
  required_evidence: string[]
  false_positive_notes: string[]
  telemetry_fields: string[]
}

export type SolutionMetadata = {
  kind: "solution"
  tags: string[]
  fixes_causes: string[]
  safe_for_agent: boolean
  applies_to: ModelApplicability
  verification: string[]
  telemetry_fields: string[]
}

export type KnownProblemHeuristic = {
  id: string
  title: string
  description: string
  base_confidence: number
  signals: HeuristicSignal[]
  contradictions?: HeuristicSignal[]
  playbook_id: string
  metadata: CauseMetadata
}

export type RepairPlaybook = {
  id: string
  title: string
  risk: "low" | "medium" | "high"
  allowed_paths: string[]
  required_tests: string[]
  commands: string[]
  verification_workload: string
  success_threshold: { metric: string; max: number }
  rollback: string[]
  metadata: SolutionMetadata
}

export type KnowledgePack = {
  schema_version: number
  id: string
  version: string
  description: string
  heuristics: KnownProblemHeuristic[]
  playbooks: RepairPlaybook[]
}

export type RankedKnownProblem = {
  id: string
  title: string
  confidence: number
  heuristic_id: string
  playbook_id: string
  matched_signals: string[]
  missing_signals: string[]
  rationale: string[]
  learning?: LearnedHeuristicPrior
}

export type RankedRepairPlaybook = {
  id: string
  title: string
  confidence: number
  cause_ids: string[]
  risk: "low" | "medium" | "high"
  metadata: SolutionMetadata
  rationale: string[]
  learning?: LearnedPlaybookPrior
}

export type AgentModePlan = {
  evidence: EvidenceRecord
  hypotheses: RankedKnownProblem[]
  selected_hypothesis: RankedKnownProblem
  selected_playbook: RepairPlaybook
  task: AgentTask
}

export type SignalQuality = {
  signal_id: string
  quality: number
  reason: string
}

const dogfoodApplicability: ModelApplicability = {
  runtimes: ["bun", "node"],
  frameworks: ["performance-lab"],
  platforms: ["windows", "linux", "macos"],
  apps: ["performance-lab", "opencode"],
}

export const dogfoodKnowledgePack: KnowledgePack = {
  schema_version: 1,
  id: "performance-lab-dogfood",
  version: "0.1.0",
  description: "Seed heuristics and TDD repair playbooks learned from extracting Performance Lab from opencode.",
  heuristics: [
    {
      id: "stale-local-file-dependency",
      title: "Local file dependency is stale",
      description: "A local Bun file dependency still points at an older package copy after the source package changed.",
      base_confidence: 0.25,
      signals: [
        { id: "file-dependency-copy-stale", weight: 0.45 },
        { id: "test-fails-after-package-change", weight: 0.25 },
        { id: "bun-install-refreshes-local-package", weight: 0.15 },
      ],
      contradictions: [{ id: "package-resolves-current-source", weight: 0.35 }],
      playbook_id: "refresh-file-dependency-and-add-wiring-test",
      metadata: causeMetadata({
        tags: ["dependency", "bun", "compatibility"],
        required_evidence: ["file-dependency-copy-stale", "test-fails-after-package-change"],
        false_positive_notes: ["A failing compatibility test may also be caused by a real API break in the extracted package."],
        telemetry_fields: ["pack_version", "heuristic_id", "dependency_kind", "refresh_outcome"],
      }),
    },
    {
      id: "summary-label-alias-regression",
      title: "Summary label compatibility alias regressed",
      description: "A collision-safe raw label fix broke older summary consumers that still read sanitized label aliases.",
      base_confidence: 0.3,
      signals: [
        { id: "legacy-alias-missing", weight: 0.4 },
        { id: "raw-label-compatibility-break", weight: 0.25 },
        { id: "label-collision-risk", weight: 0.2 },
      ],
      contradictions: [{ id: "legacy-alias-present", weight: 0.35 }],
      playbook_id: "preserve-label-aliases-with-collision-tests",
      metadata: causeMetadata({
        tags: ["reporting", "compatibility", "labels"],
        required_evidence: ["legacy-alias-missing", "label-collision-risk"],
        false_positive_notes: ["Missing aliases may be acceptable only during an explicit schema migration."],
        telemetry_fields: ["pack_version", "heuristic_id", "summary_shape", "alias_outcome"],
      }),
    },
    {
      id: "cache-hit-background-sampler",
      title: "Cache hit left background sampler running",
      description: "An incremental cache hit returned before the sampler timer was stopped or avoided.",
      base_confidence: 0.3,
      signals: [
        { id: "cache-hit-mutates-artifacts", weight: 0.35 },
        { id: "background-sampler-after-return", weight: 0.35 },
        { id: "temp-output-removed-while-sampling", weight: 0.2 },
      ],
      contradictions: [{ id: "cache-hit-no-background-writes", weight: 0.45 }],
      playbook_id: "prove-cache-hit-does-not-start-sampler",
      metadata: causeMetadata({
        tags: ["cache", "sampling", "side-effect"],
        required_evidence: ["cache-hit-mutates-artifacts", "background-sampler-after-return"],
        false_positive_notes: ["Artifact writes from another concurrent run can look like a cache-hit sampler leak."],
        telemetry_fields: ["pack_version", "heuristic_id", "cache_mode", "sampler_outcome"],
      }),
    },
    {
      id: "adapter-boundary-leak",
      title: "Adapter-specific dependency leaked into the runner",
      description: "A generic runner module imported app-specific services instead of receiving them through an adapter.",
      base_confidence: 0.25,
      signals: [
        { id: "generic-package-imports-app-service", weight: 0.45 },
        { id: "typecheck-fails-outside-source-app", weight: 0.3 },
        { id: "missing-service-injection", weight: 0.15 },
      ],
      contradictions: [{ id: "runner-typechecks-standalone", weight: 0.4 }],
      playbook_id: "move-app-service-behind-adapter-port",
      metadata: causeMetadata({
        tags: ["architecture", "adapter", "typecheck"],
        required_evidence: ["generic-package-imports-app-service", "typecheck-fails-outside-source-app"],
        false_positive_notes: ["A standalone typecheck can fail because of package export configuration rather than an adapter leak."],
        telemetry_fields: ["pack_version", "heuristic_id", "import_boundary", "typecheck_outcome"],
      }),
    },
    {
      id: "test-timeout-contract",
      title: "Harness test timeout contract is underspecified",
      description: "A test passes only when the caller remembers the longer harness timeout.",
      base_confidence: 0.2,
      signals: [
        { id: "default-timeout-hook-fails", weight: 0.4 },
        { id: "passes-with-harness-timeout", weight: 0.35 },
        { id: "long-running-fixture-cleanup", weight: 0.15 },
      ],
      contradictions: [{ id: "default-timeout-passes", weight: 0.35 }],
      playbook_id: "codify-harness-timeout-contract",
      metadata: causeMetadata({
        tags: ["tests", "timeout", "contract"],
        required_evidence: ["default-timeout-hook-fails", "passes-with-harness-timeout"],
        false_positive_notes: ["A timeout can hide a deadlock or leaked process that should be fixed instead of documented."],
        telemetry_fields: ["pack_version", "heuristic_id", "timeout_ms", "test_outcome"],
      }),
    },
    {
      id: "node-file-watcher-growth",
      title: "Node file watchers are retained across workspace churn",
      description: "File watchers, FS event handles, or workspace subscriptions keep accumulating after project switches or cleanup.",
      base_confidence: 0.24,
      signals: [
        { id: "watcher-count-grows", weight: 0.4 },
        { id: "fs-event-handles-retained", weight: 0.3 },
        { id: "workspace-switch-leaves-watchers", weight: 0.2 },
      ],
      contradictions: [{ id: "watcher-count-returns-to-baseline", weight: 0.4 }],
      playbook_id: "scope-and-dispose-file-watchers",
      metadata: causeMetadata({
        tags: ["node", "file-watchers", "memory"],
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["node", "performance-lab"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-node", "opencode"],
        },
        required_evidence: ["watcher-count-grows", "fs-event-handles-retained"],
        false_positive_notes: ["A test fixture that intentionally opens many projects can look like retained watchers."],
        telemetry_fields: ["pack_version", "heuristic_id", "watcher_count_delta", "handle_count_delta"],
      }),
    },
    {
      id: "react-renderer-dom-retention",
      title: "React renderer DOM is retained after navigation",
      description: "Renderer heap and DOM nodes grow after route churn because React roots, subscriptions, or detached nodes are not released.",
      base_confidence: 0.24,
      signals: [
        { id: "dom-nodes-grow-after-navigation", weight: 0.4 },
        { id: "react-root-not-unmounted", weight: 0.3 },
        { id: "renderer-heap-grows-with-route-churn", weight: 0.2 },
      ],
      contradictions: [{ id: "dom-nodes-return-to-baseline", weight: 0.4 }],
      playbook_id: "unmount-react-roots-and-clear-subscriptions",
      metadata: causeMetadata({
        tags: ["react", "electron", "renderer", "memory"],
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["react", "electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        required_evidence: ["dom-nodes-grow-after-navigation", "renderer-heap-grows-with-route-churn"],
        false_positive_notes: ["Virtualized lists and cached views can retain DOM intentionally; require route cleanup evidence."],
        telemetry_fields: ["pack_version", "heuristic_id", "dom_node_delta", "renderer_heap_delta"],
      }),
    },
    {
      id: "electron-ipc-listener-leak",
      title: "Electron IPC listeners survive window lifecycle",
      description: "Main or renderer IPC listeners keep accumulating when windows are recreated or closed.",
      base_confidence: 0.24,
      signals: [
        { id: "ipc-listener-count-grows", weight: 0.4 },
        { id: "window-close-retains-listeners", weight: 0.3 },
        { id: "renderer-recreated-without-ipc-dispose", weight: 0.2 },
      ],
      contradictions: [{ id: "ipc-listeners-disposed-on-close", weight: 0.4 }],
      playbook_id: "dispose-ipc-listeners-on-window-lifecycle",
      metadata: causeMetadata({
        tags: ["electron", "ipc", "memory"],
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        required_evidence: ["ipc-listener-count-grows", "window-close-retains-listeners"],
        false_positive_notes: ["Singleton app-level listeners are valid when they do not close over window or session state."],
        telemetry_fields: ["pack_version", "heuristic_id", "ipc_listener_delta", "window_churn_count"],
      }),
    },
    {
      id: "websocket-session-retention",
      title: "WebSocket or SSE sessions remain retained after close",
      description: "Closed sockets, SSE clients, or session objects remain reachable after disconnect or abrupt-close workflows.",
      base_confidence: 0.24,
      signals: [
        { id: "websocket-close-leaves-session", weight: 0.4 },
        { id: "close-wait-sockets-accumulate", weight: 0.3 },
        { id: "sse-client-count-after-close", weight: 0.2 },
      ],
      contradictions: [{ id: "sessions-disposed-after-close", weight: 0.4 }],
      playbook_id: "close-session-sockets-and-remove-listeners",
      metadata: causeMetadata({
        tags: ["websocket", "sse", "session", "memory"],
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["websocket", "http", "electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-node", "generic-electron", "opencode"],
        },
        required_evidence: ["websocket-close-leaves-session", "close-wait-sockets-accumulate"],
        false_positive_notes: ["Long-polling reconnect windows can look like leaks unless the close phase has settled."],
        telemetry_fields: ["pack_version", "heuristic_id", "socket_state_delta", "session_count_delta"],
      }),
    },
    {
      id: "startup-preload-regression",
      title: "Electron startup work moved into the critical path",
      description: "Main-process eager imports, preload work, or renderer boot tasks regress startup timing before app readiness.",
      base_confidence: 0.24,
      signals: [
        { id: "startup-duration-regressed", weight: 0.4 },
        { id: "preload-script-work-before-ready", weight: 0.25 },
        { id: "main-process-eager-imports", weight: 0.25 },
      ],
      contradictions: [{ id: "startup-regression-outside-app-code", weight: 0.4 }],
      playbook_id: "defer-startup-work-and-add-startup-budget",
      metadata: causeMetadata({
        tags: ["electron", "startup", "speed"],
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        required_evidence: ["startup-duration-regressed", "main-process-eager-imports"],
        false_positive_notes: ["Cold-cache, antivirus, or dependency install effects can masquerade as app startup regressions."],
        telemetry_fields: ["pack_version", "heuristic_id", "startup_duration_delta_ms", "preload_duration_delta_ms"],
      }),
    },
  ],
  playbooks: [
    {
      id: "refresh-file-dependency-and-add-wiring-test",
      title: "Refresh the local dependency and protect the package seam",
      risk: "low",
      allowed_paths: ["package.json", "bun.lock", "packages/opencode/package.json", "packages/opencode/test/memory-harness"],
      required_tests: ["dependency refresh characterization test", "extracted-runner wiring test"],
      commands: [
        "bun install",
        "bun test --timeout 30000 test/memory-harness/extracted-runner-wiring.test.ts",
      ],
      verification_workload: "opencode-compatibility",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["package still resolves stale source", "compatibility wiring test fails"],
      metadata: solutionMetadata({
        tags: ["dependency", "wiring-test"],
        fixes_causes: ["stale-local-file-dependency"],
        safe_for_agent: true,
        verification: ["opencode compatibility test", "package resolution smoke import"],
        telemetry_fields: ["pack_version", "playbook_id", "failing_tests_delta"],
      }),
    },
    {
      id: "preserve-label-aliases-with-collision-tests",
      title: "Preserve legacy summary aliases without reintroducing label collisions",
      risk: "medium",
      allowed_paths: ["packages/runner/src/modules/artifact-reporting", "packages/runner/test/memory-harness"],
      required_tests: ["summary label compatibility characterization", "colliding display labels stay separate"],
      commands: [
        "bun test packages/runner/test/memory-harness/report.test.ts packages/runner/test/memory-harness/stats.test.ts",
      ],
      verification_workload: "opencode-memory-harness",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["raw labels collapse into one key", "legacy sanitized alias is missing"],
      metadata: solutionMetadata({
        tags: ["reporting", "compatibility", "characterization"],
        fixes_causes: ["summary-label-alias-regression"],
        safe_for_agent: true,
        verification: ["summary alias characterization", "collision safety regression"],
        telemetry_fields: ["pack_version", "playbook_id", "summary_alias_outcome"],
      }),
    },
    {
      id: "prove-cache-hit-does-not-start-sampler",
      title: "Keep incremental cache hits side-effect free",
      risk: "medium",
      allowed_paths: ["packages/runner/src/modules/experiment-runner", "packages/runner/test/memory-harness"],
      required_tests: ["cache hit sampler characterization", "incremental cache hit does not mutate removed output"],
      commands: ["bun test packages/runner/test/memory-harness/baseline-cache-run.test.ts"],
      verification_workload: "runner-cache-hit",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["sampler starts before cache hit decision", "cache hit writes after summary"],
      metadata: solutionMetadata({
        tags: ["cache", "sampling", "lifecycle"],
        fixes_causes: ["cache-hit-background-sampler"],
        safe_for_agent: true,
        verification: ["incremental cache hit characterization", "artifact side-effect check"],
        telemetry_fields: ["pack_version", "playbook_id", "cache_hit_outcome"],
      }),
    },
    {
      id: "move-app-service-behind-adapter-port",
      title: "Move app-specific service access behind an adapter port",
      risk: "medium",
      allowed_paths: [
        "packages/runner/src/modules/opencode-server-probes",
        "packages/opencode-adapter/src",
        "packages/opencode-adapter/test",
      ],
      required_tests: ["adapter injection characterization", "runner typecheck outside opencode"],
      commands: [
        "bun test packages/opencode-adapter/test",
        "bun run --cwd packages/runner typecheck",
      ],
      verification_workload: "runner-adapter-boundary",
      success_threshold: { metric: "typecheck_errors", max: 0 },
      rollback: ["runner imports app source directly", "adapter cannot inject service"],
      metadata: solutionMetadata({
        tags: ["architecture", "adapter", "dependency-inversion"],
        fixes_causes: ["adapter-boundary-leak"],
        safe_for_agent: true,
        verification: ["adapter injection characterization", "runner standalone typecheck"],
        telemetry_fields: ["pack_version", "playbook_id", "typecheck_errors_delta"],
      }),
    },
    {
      id: "codify-harness-timeout-contract",
      title: "Make harness timeout expectations explicit",
      risk: "low",
      allowed_paths: ["packages/runner/test", "packages/opencode/test", "README.md"],
      required_tests: ["timeout contract characterization", "documented command uses harness timeout"],
      commands: ["bun test --timeout 30000 test/memory-harness"],
      verification_workload: "harness-timeout-contract",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["default timeout still fails silently", "required command is undocumented"],
      metadata: solutionMetadata({
        tags: ["tests", "timeout", "documentation"],
        fixes_causes: ["test-timeout-contract"],
        safe_for_agent: false,
        verification: ["documented command check", "timeout characterization"],
        telemetry_fields: ["pack_version", "playbook_id", "timeout_outcome"],
      }),
    },
    {
      id: "scope-and-dispose-file-watchers",
      title: "Scope file watchers and prove disposal on workspace churn",
      risk: "medium",
      allowed_paths: ["src", "packages", "test", "tests"],
      required_tests: ["watcher churn characterization", "watcher disposal regression"],
      commands: ["bun test --timeout 30000 watcher"],
      verification_workload: "file-watcher-churn",
      success_threshold: { metric: "watcher_count_delta", max: 0 },
      rollback: ["watcher count still grows", "workspace switch cleanup regresses"],
      metadata: solutionMetadata({
        tags: ["node", "file-watchers", "cleanup"],
        fixes_causes: ["node-file-watcher-growth"],
        safe_for_agent: true,
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["node", "performance-lab"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-node", "opencode"],
        },
        verification: ["repeat workspace churn", "assert watcher count returns to baseline"],
        telemetry_fields: ["pack_version", "playbook_id", "watcher_count_delta"],
      }),
    },
    {
      id: "unmount-react-roots-and-clear-subscriptions",
      title: "Unmount React roots and clear renderer subscriptions",
      risk: "medium",
      allowed_paths: ["src", "packages", "app", "test", "tests"],
      required_tests: ["route churn DOM retention characterization", "renderer cleanup regression"],
      commands: ["bun test --timeout 30000 renderer"],
      verification_workload: "react-renderer-route-churn",
      success_threshold: { metric: "dom_node_delta", max: 0 },
      rollback: ["DOM nodes still grow after route churn", "renderer heap keeps growing"],
      metadata: solutionMetadata({
        tags: ["react", "electron", "renderer-cleanup"],
        fixes_causes: ["react-renderer-dom-retention"],
        safe_for_agent: true,
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["react", "electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        verification: ["repeat navigation churn", "assert DOM and renderer heap return near baseline"],
        telemetry_fields: ["pack_version", "playbook_id", "dom_node_delta", "renderer_heap_delta"],
      }),
    },
    {
      id: "dispose-ipc-listeners-on-window-lifecycle",
      title: "Dispose Electron IPC listeners on window lifecycle boundaries",
      risk: "medium",
      allowed_paths: ["src", "packages", "app", "test", "tests"],
      required_tests: ["window churn IPC listener characterization", "IPC disposal regression"],
      commands: ["bun test --timeout 30000 ipc"],
      verification_workload: "electron-ipc-window-churn",
      success_threshold: { metric: "ipc_listener_delta", max: 0 },
      rollback: ["IPC listeners still accumulate", "window lifecycle cleanup breaks messaging"],
      metadata: solutionMetadata({
        tags: ["electron", "ipc", "lifecycle"],
        fixes_causes: ["electron-ipc-listener-leak"],
        safe_for_agent: true,
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        verification: ["repeat window create/close", "assert IPC listener count returns to baseline"],
        telemetry_fields: ["pack_version", "playbook_id", "ipc_listener_delta"],
      }),
    },
    {
      id: "close-session-sockets-and-remove-listeners",
      title: "Close session sockets and remove close listeners deterministically",
      risk: "medium",
      allowed_paths: ["src", "packages", "server", "test", "tests"],
      required_tests: ["abrupt close session retention characterization", "socket cleanup regression"],
      commands: ["bun test --timeout 30000 websocket"],
      verification_workload: "websocket-session-close-churn",
      success_threshold: { metric: "retained_session_delta", max: 0 },
      rollback: ["closed sessions remain retained", "socket cleanup drops active clients"],
      metadata: solutionMetadata({
        tags: ["websocket", "sse", "session-cleanup"],
        fixes_causes: ["websocket-session-retention"],
        safe_for_agent: true,
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["websocket", "http", "electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-node", "generic-electron", "opencode"],
        },
        verification: ["repeat abrupt close churn", "assert sessions and sockets settle after close"],
        telemetry_fields: ["pack_version", "playbook_id", "retained_session_delta"],
      }),
    },
    {
      id: "defer-startup-work-and-add-startup-budget",
      title: "Defer startup work and add a startup budget regression test",
      risk: "medium",
      allowed_paths: ["src", "packages", "app", "test", "tests"],
      required_tests: ["startup regression characterization", "startup budget regression"],
      commands: ["bun test --timeout 30000 startup"],
      verification_workload: "electron-startup-budget",
      success_threshold: { metric: "startup_duration_delta_ms", max: 0 },
      rollback: ["startup duration still regresses", "deferred work breaks readiness"],
      metadata: solutionMetadata({
        tags: ["electron", "startup", "speed"],
        fixes_causes: ["startup-preload-regression"],
        safe_for_agent: true,
        applies_to: {
          runtimes: ["node", "bun"],
          frameworks: ["electron"],
          platforms: ["windows", "linux", "macos"],
          apps: ["generic-electron", "opencode"],
        },
        verification: ["repeat cold and warm startup", "assert startup budget stays within threshold"],
        telemetry_fields: ["pack_version", "playbook_id", "startup_duration_delta_ms"],
      }),
    },
  ],
}

export type ScoringModel = {
  adjustment: (input: { heuristic_id: string; evidence: EvidenceRecord }) => number
}

export function rankKnownProblems(input: {
  pack: KnowledgePack
  evidence: EvidenceRecord
  signal_quality?: SignalQuality[]
  learning?: KnowledgeLearning
  model?: ScoringModel
}) {
  return input.pack.heuristics
    .map((heuristic) => rankHeuristic(heuristic, input.evidence, input.signal_quality, input.learning, input.model))
    .filter((problem): problem is RankedKnownProblem => problem !== undefined)
    .toSorted((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id))
}

export function rankRepairPlaybooks(input: {
  pack: KnowledgePack
  evidence: EvidenceRecord
  causes: RankedKnownProblem[]
  context?: Partial<ModelApplicability>
  learning?: KnowledgeLearning
}) {
  return input.pack.playbooks
    .map((playbook) => rankRepairPlaybook(playbook, input.causes, input.learning, input.context))
    .filter((playbook): playbook is RankedRepairPlaybook => playbook !== undefined)
    .toSorted((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id))
}

export function createDogfoodAgentModePlan(input: {
  pack?: KnowledgePack
  evidence: EvidenceRecord
  evidence_paths: string[]
  learning?: KnowledgeLearning
}): AgentModePlan {
  const pack = input.pack ?? dogfoodKnowledgePack
  const hypotheses = rankKnownProblems({ pack, evidence: input.evidence, learning: input.learning })
  const selected = hypotheses[0]
  if (!selected) throw new Error(`No dogfood heuristic matched finding ${input.evidence.finding_id}`)

  const rankedPlaybook = rankRepairPlaybooks({ pack, evidence: input.evidence, causes: hypotheses, learning: input.learning })[0]
  const playbook = pack.playbooks.find((candidate) => candidate.id === (rankedPlaybook?.id ?? selected.playbook_id))
  if (!playbook) throw new Error(`No playbook found for heuristic ${selected.id}`)

  return {
    evidence: input.evidence,
    hypotheses,
    selected_hypothesis: selected,
    selected_playbook: playbook,
    task: createAgentTask({
      finding_id: input.evidence.finding_id,
      evidence_paths: input.evidence_paths,
      allowed_paths: playbook.allowed_paths,
      required_tests: playbook.required_tests,
      commands: playbook.commands,
      verification_workload: playbook.verification_workload,
      success_threshold: playbook.success_threshold,
      rollback: playbook.rollback,
    }),
  }
}

export function createArtifactBackedAgentModePlan(input: {
  evidence: EvidenceRecord
  evidence_paths: string[]
  task: AgentTask
}): { pack: KnowledgePack; plan: AgentModePlan } {
  if (input.task.finding_id !== input.evidence.finding_id) {
    throw new Error(`agent task finding ${input.task.finding_id} does not match evidence ${input.evidence.finding_id}`)
  }

  const heuristicId = "artifact-backed-agent-task"
  const playbookId = `agent-task-${safeArtifactID(input.task.finding_id)}`
  const playbook: RepairPlaybook = {
    id: playbookId,
    title: `Run artifact task for ${input.task.finding_id}`,
    risk: "medium",
    allowed_paths: input.task.allowed_paths,
    required_tests: input.task.required_tests,
    commands: input.task.commands,
    verification_workload: input.task.verification_workload,
    success_threshold: input.task.success_threshold,
    rollback: input.task.rollback,
    metadata: solutionMetadata({
      tags: ["artifact-backed-task"],
      fixes_causes: [heuristicId],
      safe_for_agent: true,
      verification: [input.task.verification_workload, ...input.task.required_tests],
      telemetry_fields: ["pack_version", "playbook_id", "artifact_task_outcome"],
    }),
  }
  const pack: KnowledgePack = {
    schema_version: 1,
    id: "performance-lab-artifact-task",
    version: "0.1.0",
    description: "Ephemeral knowledge pack synthesized from a run-scoped agent task artifact.",
    heuristics: [
      {
        id: heuristicId,
        title: "Run artifact supplied a bounded agent task",
        description: "A completed run emitted a bounded task with explicit paths, commands, tests, and rollback criteria.",
        base_confidence: 0.99,
        signals: [{ id: "agent-task-present", weight: 1 }],
        playbook_id: playbook.id,
        metadata: causeMetadata({
          tags: ["artifact-backed-task"],
          required_evidence: ["agent-tasks.jsonl"],
          false_positive_notes: ["The artifact task is only valid for the run and output directory that produced it."],
          telemetry_fields: ["pack_version", "heuristic_id", "artifact_task_outcome"],
        }),
      },
    ],
    playbooks: [playbook],
  }
  const selected = {
    id: heuristicId,
    title: "Run artifact supplied a bounded agent task",
    confidence: 0.99,
    heuristic_id: heuristicId,
    playbook_id: playbook.id,
    matched_signals: ["agent-task-present"],
    missing_signals: [],
    rationale: ["selected from agent-tasks.jsonl"],
  }
  return {
    pack,
    plan: {
      evidence: input.evidence,
      hypotheses: [selected],
      selected_hypothesis: selected,
      selected_playbook: playbook,
      task: input.task,
    },
  }
}

export function createSeededScoringModel(input: { seed: string; jitter: number }): ScoringModel {
  return {
    adjustment: (request) => {
      const value = seededUnit(`${input.seed}:${request.heuristic_id}:${request.evidence.finding_id}`)
      return Math.round((value * 2 - 1) * input.jitter * 100) / 100
    },
  }
}

function safeArtifactID(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "agent-task"
}

function rankHeuristic(
  heuristic: KnownProblemHeuristic,
  evidence: EvidenceRecord,
  signalQuality: SignalQuality[] = [],
  learning?: KnowledgeLearning,
  model?: ScoringModel,
) {
  const matches = heuristic.signals
    .map((signal) => ({ signal, symptom: evidence.symptoms.find((symptom) => symptom.id === signal.id) }))
    .filter((match): match is { signal: HeuristicSignal; symptom: { id: string; confidence: number } } => match.symptom !== undefined)

  if (matches.length === 0) return

  const matchedConfidence = matches.reduce(
    (total, match) => total + match.signal.weight * match.symptom.confidence * qualityFor(match.signal.id, signalQuality).quality,
    0,
  )
  const contradictions = (heuristic.contradictions ?? [])
    .map((signal) => ({ signal, symptom: evidence.symptoms.find((symptom) => symptom.id === signal.id) }))
    .filter((match): match is { signal: HeuristicSignal; symptom: { id: string; confidence: number } } => match.symptom !== undefined)
  const contradictionPenalty = contradictions.reduce((total, match) => total + match.signal.weight * match.symptom.confidence, 0)
  const matchedSignals = matches.map((match) => match.signal.id)
  const prior = learning?.priors.find((candidate) => candidate.heuristic_id === heuristic.id)
  const learningAdjustment = prior?.adjustment ?? 0
  const modelAdjustment = model?.adjustment({ heuristic_id: heuristic.id, evidence }) ?? 0
  return {
    id: heuristic.id,
    title: heuristic.title,
    confidence: clampConfidence(
      heuristic.base_confidence + matchedConfidence - contradictionPenalty + learningAdjustment + modelAdjustment,
    ),
    heuristic_id: heuristic.id,
    playbook_id: heuristic.playbook_id,
    matched_signals: matchedSignals,
    missing_signals: heuristic.signals.map((signal) => signal.id).filter((signal) => !matchedSignals.includes(signal)),
    rationale: [
      ...matches.map((match) => `${match.signal.id} matched at ${match.symptom.confidence}`),
      ...matches.flatMap((match) => qualityRationale(match.signal.id, signalQuality)),
      ...contradictions.map((match) => `${match.signal.id} contradicted at ${match.symptom.confidence}`),
      ...(learningAdjustment === 0 ? [] : [`local learning adjustment ${formatAdjustment(learningAdjustment)}`]),
      ...(modelAdjustment === 0 ? [] : [`model adjustment ${formatAdjustment(modelAdjustment)}`]),
    ],
    ...(prior ? { learning: prior } : {}),
  }
}

function rankRepairPlaybook(
  playbook: RepairPlaybook,
  causes: RankedKnownProblem[],
  learning?: KnowledgeLearning,
  context?: Partial<ModelApplicability>,
) {
  const matchedCauses = causes.filter((cause) => playbook.metadata.fixes_causes.includes(cause.id))
  if (matchedCauses.length === 0) return
  const prior = learning?.playbook_priors.find((candidate) => candidate.playbook_id === playbook.id)
  const learningAdjustment = prior?.adjustment ?? 0
  const contextMatches = contextRationale(playbook.metadata.applies_to, context)
  const contextAdjustment = contextMatches.length * 0.02
  return {
    id: playbook.id,
    title: playbook.title,
    confidence: clampConfidence(
      Math.max(...matchedCauses.map((cause) => cause.confidence)) +
        safetyBonus(playbook) -
        riskPenalty(playbook) +
        learningAdjustment +
        contextAdjustment,
    ),
    cause_ids: matchedCauses.map((cause) => cause.id),
    risk: playbook.risk,
    metadata: playbook.metadata,
    rationale: [
      ...matchedCauses.map((cause) => `fixes cause ${cause.id}`),
      ...contextMatches,
      ...(learningAdjustment === 0 ? [] : [`local learning adjustment ${formatAdjustment(learningAdjustment)}`]),
    ],
    ...(prior ? { learning: prior } : {}),
  }
}

function qualityFor(signalID: string, signalQuality: SignalQuality[]) {
  const entry = signalQuality.find((candidate) => candidate.signal_id === signalID)
  return entry ?? { signal_id: signalID, quality: 1, reason: "" }
}

function qualityRationale(signalID: string, signalQuality: SignalQuality[]) {
  const entry = signalQuality.find((candidate) => candidate.signal_id === signalID)
  if (!entry || entry.quality === 1) return []
  return [`${signalID} evidence quality ${entry.quality}: ${entry.reason}`]
}

function contextRationale(applicability: ModelApplicability, context: Partial<ModelApplicability> | undefined) {
  if (!context) return []
  return [
    ...contextMatches("runtime", applicability.runtimes, context.runtimes),
    ...contextMatches("framework", applicability.frameworks, context.frameworks),
    ...contextMatches("platform", applicability.platforms, context.platforms),
    ...contextMatches("app", applicability.apps, context.apps),
  ]
}

function contextMatches(label: string, supported: string[], requested: string[] | undefined) {
  return (requested ?? [])
    .filter((value) => supported.includes(value))
    .map((value) => `context matched ${label} ${value}`)
}

function clampConfidence(value: number) {
  return Math.min(0.99, Math.max(0, Math.round(value * 100) / 100))
}

function formatAdjustment(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}`
}

function riskPenalty(playbook: RepairPlaybook) {
  if (playbook.risk === "high") return 0.12
  if (playbook.risk === "medium") return 0.04
  return 0
}

function safetyBonus(playbook: RepairPlaybook) {
  return playbook.metadata.safe_for_agent ? 0.02 : 0
}

function causeMetadata(input: Omit<CauseMetadata, "kind" | "applies_to"> & { applies_to?: ModelApplicability }): CauseMetadata {
  return {
    kind: "cause",
    applies_to: dogfoodApplicability,
    ...input,
  }
}

function solutionMetadata(input: Omit<SolutionMetadata, "kind" | "applies_to"> & { applies_to?: ModelApplicability }): SolutionMetadata {
  return {
    kind: "solution",
    applies_to: dogfoodApplicability,
    ...input,
  }
}

function seededUnit(seed: string) {
  return (
    Array.from(seed).reduce((hash, char) => {
      const value = (hash << 5) - hash + char.charCodeAt(0)
      return value | 0
    }, 0) >>> 0
  ) / 0xffffffff
}
