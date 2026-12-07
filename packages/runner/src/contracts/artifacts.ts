import {
  type AgentRepairAttempt,
  type AgentPatchRejectionArtifact,
  type AgentRollbackArtifact,
  type AgentTask,
  type EvidenceRecord,
} from "./agent.ts"
import { type RunAssessmentArtifact } from "./assessment.ts"
import { type ModelEvaluationArtifact } from "./model-evaluation.ts"
import { type CdpMetricArtifact, type RunManifest, type RunSummary } from "./run.ts"

export type RunnerArtifactKind = "json" | "jsonl" | "markdown" | "directory" | "other"
export type ArtifactSensitivity = "low" | "medium" | "high"
export type ArtifactSharePolicy = "safe-to-share" | "review-before-sharing" | "do-not-share-by-default"

export type RunnerArtifactRef = {
  name: string
  path: string
  kind: RunnerArtifactKind
  required: boolean
  sensitivity: ArtifactSensitivity
  share_policy: ArtifactSharePolicy
  description: string
}

export type RunnerArtifactCatalogItem = Omit<RunnerArtifactRef, "path">

export type ArtifactAccessMatrixRow = {
  artifact: string
  share_policy: ArtifactSharePolicy
  access_rule: string
}

export function runArtifactCatalog(): RunnerArtifactCatalogItem[] {
  return [
    {
      name: "manifest.json",
      kind: "json",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Run configuration and environment metadata; may include local paths, commands, and args.",
    },
    {
      name: "summary.json",
      kind: "json",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Machine-readable run summary; may include local paths and target labels.",
    },
    {
      name: "summary.md",
      kind: "markdown",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Human-readable run summary; may include local paths and target labels.",
    },
    {
      name: "samples.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Process memory samples; may include process labels, PIDs, and local phase names.",
    },
    {
      name: "steps.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Workload step markers; may include generated paths, target labels, and bounded errors.",
    },
    {
      name: "run-events.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Agent-friendly run lifecycle and progress events derived from local execution.",
    },
    {
      name: "measurements.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "low",
      share_policy: "review-before-sharing",
      description: "Operation timing samples used for p50, p95, and p99 speed summaries.",
    },
    {
      name: "resources.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Resource counters such as FDs, sockets, CLOSE_WAIT, smaps, and process counts.",
    },
    {
      name: "native-diagnostics.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "high",
      share_policy: "review-before-sharing",
      description:
        "Native diagnostic descriptors, status, and artifact references; review platform/tool status and output paths before sharing.",
    },
    {
      name: "snapshots.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "high",
      share_policy: "review-before-sharing",
      description: "Heap snapshot trigger records and file paths; referenced snapshots may contain private data.",
    },
    {
      name: "evidence.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Structured evidence records derived from findings; may include local paths and labels.",
    },
    {
      name: "assessments.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional assessment plan and results for correctness, resources, security, reliability, observability, supply chain, startup, compatibility, accessibility, and agent safety.",
    },
    {
      name: "diagnosis.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Shared advisory diagnosis read model for normal and agent mode; may include finding IDs, evidence refs, heuristic IDs, and playbook IDs.",
    },
    {
      name: "coverage-ledger.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional whole-app coverage ledger with generic source surfaces, non-exhaustive source-surface taxonomy, open capability signals, planned workloads, completed workloads, skipped surfaces, blind spots, drilldown levels, and next probe context.",
    },
    {
      name: "environment-inventory.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional local execution environment inventory; may include host, Docker, WSL, unavailable platform, resource-control capability, and environment details.",
    },
    {
      name: "drilldown-plan.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional adaptive finding drilldown plan; may include run paths, target config drafts, workflow IDs, and local attribution requirements.",
    },
    {
      name: "finding-lineage.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional finding lineage tree linking top-level symptoms to repeat runs, zoom targets, and attribution evidence.",
    },
    {
      name: "zoom-targets.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional one-level-down target config drafts for stability repeats and zoom measurements; may include commands and local paths.",
    },
    {
      name: "stability-results.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional repeat-run stability decisions for noisy, stable, and inconclusive findings with local evidence refs.",
    },
    {
      name: "agent-tasks.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Bounded repair task records; target runs derive allowed paths and required tests from TargetAppConfig.improvement_scope and may include local paths plus verification commands.",
    },
    {
      name: "agent-attempts.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Agent repair attempt outcomes; may include changed-file paths and verification details.",
    },
    {
      name: "agent-patch-rejections.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Patch rejection and rollback audit trail for non-accepted agent attempts; may include local paths, changed files, and rollback instructions.",
    },
    {
      name: "agent-rollbacks.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Rollback instructions and review-triggered rollback audit rows for agent attempts; may include local paths, changed files, and reviewer-provided reasons.",
    },
    {
      name: "agent-adapter-support.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Generated provider adapter readiness/support state; may include local adapter identities and limitations.",
    },
    {
      name: "agent-adapter-scorecard.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Golden-corpus provider adapter scorecard with local attempt outcomes, changed-file scope, rollback status, runtime, and cost summaries.",
    },
    {
      name: "agent-reviews.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Human review decisions for agent attempts; may include reviewer identifiers and decision reasons.",
    },
    {
      name: "model-evaluations.jsonl",
      kind: "jsonl",
      required: true,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Model evaluation reports, comparison gates, and calibration results for heuristic/playbook packs.",
    },
    {
      name: "cdp-metrics.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Opt-in Chrome DevTools Protocol renderer heap, DOM, and timing metrics.",
    },
    {
      name: "runtime-trace-plan.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional runtime trace execution plan with selected surface, target command metadata, active black-box methods, causal drilldown packs, symptom expansion, and planned runtime or platform adapters.",
    },
    {
      name: "runtime-trace-spans.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional runtime trace span timing rows for CLI, startup, server, TUI, IPC, artifact IO, and agent-loop workloads.",
    },
    {
      name: "runtime-trace-events.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional runtime trace events such as process starts, command completions, HTTP probe results, and artifact scan summaries.",
    },
    {
      name: "runtime-trace-metrics.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional runtime trace metrics such as exit codes, stdout/stderr volume, artifact read volume, process IDs, and local probe status.",
    },
    {
      name: "ui-trace-plan.json",
      kind: "json",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional UI trace execution plan with control surface, trace levels, scenarios, target endpoint metadata, and status.",
    },
    {
      name: "ui-targets.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description: "Optional discovered UI runtime targets; may include renderer titles, URLs, and local target IDs.",
    },
    {
      name: "ui-scenarios.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional safe UI scenario outcomes and durations for discover, idle, scroll, click, input, and future interactions.",
    },
    {
      name: "ui-trace-events.jsonl",
      kind: "jsonl",
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
      description:
        "Optional UI trace events from local control adapters; may include bounded DOM counts, viewport data, and renderer performance metrics.",
    },
    {
      name: "process-logs",
      kind: "directory",
      required: false,
      sensitivity: "high",
      share_policy: "do-not-share-by-default",
      description: "Target stdout/stderr logs; may contain prompts, source snippets, secrets, and local paths.",
    },
    {
      name: "native-diagnostics",
      kind: "directory",
      required: false,
      sensitivity: "high",
      share_policy: "do-not-share-by-default",
      description: "Native diagnostic files; may include process maps, command output, paths, and memory details.",
    },
    {
      name: "heap-snapshots",
      kind: "directory",
      required: false,
      sensitivity: "high",
      share_policy: "do-not-share-by-default",
      description: "Heap snapshot directory; may contain source, prompts, secrets, and session data.",
    },
  ]
}

export function artifactAccessMatrixRows(): ArtifactAccessMatrixRow[] {
  return runArtifactCatalog().map((artifact) => ({
    artifact: artifact.name,
    share_policy: artifact.share_policy,
    access_rule: artifact.description,
  }))
}

export type RunArtifactSchema = {
  manifest: RunManifest
  summary: RunSummary
  evidence: EvidenceRecord[]
  assessments?: RunAssessmentArtifact
  diagnosis?: unknown
  agent_tasks: AgentTask[]
  agent_attempts: AgentRepairAttempt[]
  agent_patch_rejections?: AgentPatchRejectionArtifact[]
  agent_rollbacks?: AgentRollbackArtifact[]
  model_evaluations: ModelEvaluationArtifact[]
  cdp_metrics: CdpMetricArtifact[]
  artifacts: RunnerArtifactRef[]
}

export function createRunArtifactSchema(input: RunArtifactSchema): RunArtifactSchema {
  return input
}
