import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { createJsonlArtifactStore } from "../../src/infrastructure/jsonl-artifact-store"
import { type RunManifest, type RunSummary } from "../../src/core/run"
import {
  createAgentPatchRejectionArtifact,
  createAgentRollbackArtifact,
  createAgentTask,
  createEvidenceRecord,
  createModelEvaluationArtifact,
  type AgentRepairAttempt,
} from "../../src/contracts/index.ts"
import { createDiagnosisArtifact } from "../../src/contracts/diagnosis.ts"

describe("memory harness JSONL artifact store", () => {
  test("writes diagnostic findings to JSON and escaped Markdown", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-artifacts-"))
    const store = createJsonlArtifactStore(root)

    try {
      await store.writeManifest(manifest(root))
      await store.writeSummary({
        run_id: "run-1",
        workload: "serve-sse",
        started_at: "2026-01-01T00:00:00.000Z",
        finished_at: "2026-01-01T00:01:00.000Z",
        output_dir: root,
        repo_dir: join(root, "repo"),
        samples: 2,
        steps: 1,
        measurements: 0,
        resource_samples: 0,
        native_artifacts: 0,
        snapshot_triggers: 0,
        findings: [
          {
            id: "memory.rss-growth",
            severity: "warning",
            title: "RSS | grew\nfast",
            detail: "Process | retained\nmemory",
            next_action: "Inspect | samples\nand snapshots",
          },
        ],
        heap_snapshots: [],
      } satisfies RunSummary)

      expect(JSON.parse(await readFile(join(root, "summary.json"), "utf8")).findings[0].title).toBe("RSS | grew\nfast")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain(
        "| warning | memory.rss-growth | RSS \\| grew<br>fast | Process \\| retained<br>memory | Inspect \\| samples<br>and snapshots |",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps concurrent sample appends parseable", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-artifacts-"))
    const store = createJsonlArtifactStore(root)

    try {
      await store.writeManifest(manifest(root))
      await Promise.all(
        Array.from({ length: 200 }, (_, index) =>
          store.appendSample({
            time: "2026-01-01T00:00:00.000Z",
            pid: index,
            label: `target-${index}`,
            source: `test-${"x".repeat(4096)}`,
            rss_bytes: index,
          }),
        ),
      )

      expect((await store.readSamples()).map((sample) => sample.pid)).toEqual(
        Array.from({ length: 200 }, (_, index) => index),
      )
      expect((await readFile(join(root, "samples.jsonl"), "utf8")).trim().split("\n")).toHaveLength(200)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("writes evidence records and agent tasks as first-class run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-artifacts-"))
    const store = createJsonlArtifactStore(root)

    try {
      await store.writeManifest(manifest(root))
      await store.appendEvidence(
        createEvidenceRecord({
          finding_id: "memory.rss-growth",
          measured_facts: [{ metric: "rss_bytes", before: 100, after: 200, unit: "bytes" }],
          symptoms: [{ id: "rss-grew-after-warmup", confidence: 0.8 }],
          hypotheses: [],
          repairs: [],
          verification: { workload: "electron-pressure", minimum_improvement_ratio: 0.2 },
        }),
      )
      await store.appendAgentTask(
        createAgentTask({
          finding_id: "memory.rss-growth",
          evidence_paths: [join(root, "evidence.jsonl")],
          allowed_paths: [join(root, "repo")],
          required_tests: ["memory characterization"],
          commands: [],
          verification_workload: "electron-pressure",
          success_threshold: { metric: "delta_rss_bytes", max: 80 },
          rollback: ["metric did not improve"],
        }),
      )
      await store.writeDiagnosis(
        createDiagnosisArtifact({
          schema_version: 1,
          product: "performance-lab",
          purpose: "shared-diagnosis",
          generated_at: "2026-06-14T00:00:00.000Z",
          output_dir: root,
          knowledge_pack: { id: "performance-lab-dogfood", version: "0.1.0" },
          policy: {
            normal_mode: "advisory-only",
            agent_mode: "explicit-agent-mode-required",
            autonomous_repair: false,
          },
          entries: [
            {
              finding_id: "memory.rss-growth",
              evidence_ref: `${root}/evidence.jsonl#memory.rss-growth`,
              recommendation: "prepare-agent-plan",
            },
          ],
        }),
      )
      await store.appendAgentAttempt(agentAttempt({ outputRoot: root, status: "accepted" }))
      await store.appendAgentPatchRejection(
        createAgentPatchRejectionArtifact({
          attempt: {
            ...agentAttempt({ outputRoot: root, status: "rejected" }),
            rejection_reasons: ["verification workload did not pass"],
            learning_observation: {
              ...agentAttempt({ outputRoot: root, status: "rejected" }).learning_observation,
              outcome: "rejected",
            },
          },
          task: createAgentTask({
            finding_id: "memory.rss-growth",
            evidence_paths: [join(root, "evidence.jsonl")],
            allowed_paths: [join(root, "repo", "src")],
            required_tests: ["memory characterization"],
            commands: [],
            verification_workload: "electron-pressure",
            success_threshold: { metric: "delta_rss_bytes", max: 80 },
            rollback: ["metric did not improve"],
          }),
        }),
      )
      await store.appendAgentRollback(
        createAgentRollbackArtifact({
          attempt: {
            ...agentAttempt({ outputRoot: root, status: "rejected" }),
            rejection_reasons: ["verification workload did not pass"],
            learning_observation: {
              ...agentAttempt({ outputRoot: root, status: "rejected" }).learning_observation,
              outcome: "rejected",
            },
          },
          task: createAgentTask({
            finding_id: "memory.rss-growth",
            evidence_paths: [join(root, "evidence.jsonl")],
            allowed_paths: [join(root, "repo", "src")],
            required_tests: ["memory characterization"],
            commands: [],
            verification_workload: "electron-pressure",
            success_threshold: { metric: "delta_rss_bytes", max: 80 },
            rollback: ["metric did not improve"],
          }),
          trigger: "patch-rejected",
        }),
      )
      await store.appendModelEvaluation(
        createModelEvaluationArtifact({
          id: "model-eval-1",
          time: "2026-01-01T00:00:00.000Z",
          pack_id: "electron-renderer-memory",
          pack_version: "0.1.0",
          source_attempt_ids: ["agent-attempt-1"],
          report: {
            case_count: 1,
            cause_top1_accuracy: 1,
            cause_top_k_accuracy: 1,
            playbook_top1_accuracy: 1,
            mean_reciprocal_rank: 1,
            brier_score: 0,
            expected_calibration_error: 0,
            calibration: { buckets: [] },
          },
        }),
      )
      await store.appendCdpMetric({
        time: "2026-01-01T00:00:00.000Z",
        source: "cdp",
        phase: "electron-pressure.warmup.complete",
        target_id: "renderer-1",
        target_type: "page",
        renderer_heap_used_bytes: 2048,
        renderer_heap_total_bytes: 8192,
        dom_nodes: 77,
      })
      await store.appendRunEvent({
        time: "2026-01-01T00:00:00.000Z",
        event: "run.started",
        step: "run.started",
        data: { workload: "electron-pressure" },
      })
      await store.writeSummary({
        run_id: "run-1",
        workload: "electron-pressure",
        started_at: "2026-01-01T00:00:00.000Z",
        finished_at: "2026-01-01T00:01:00.000Z",
        output_dir: root,
        repo_dir: join(root, "repo"),
        samples: 2,
        steps: 1,
        measurements: 0,
        resource_samples: 0,
        native_artifacts: 0,
        snapshot_triggers: 0,
        evidence_records: 1,
        agent_tasks: 1,
        agent_attempts: { total: 1, accepted: 1, rejected: 0, inconclusive: 0 },
        model_evaluations: 1,
        cdp_metrics: 1,
        agent_patch_rejections: 1,
        agent_rollbacks: 1,
        findings: [],
        heap_snapshots: [],
      } satisfies RunSummary)

      expect((await store.readEvidence())[0]?.finding_id).toBe("memory.rss-growth")
      expect((await store.readAgentTasks())[0]?.process).toEqual(["characterize", "patch", "test", "verify"])
      const diagnosis = (await store.readDiagnosis()) as { entries: Array<{ finding_id?: string }> } | undefined
      expect(diagnosis?.entries[0]?.finding_id).toBe("memory.rss-growth")
      expect((await store.readAgentAttempts())[0]?.agent.kind).toBe("codex")
      expect((await store.readAgentPatchRejections())[0]).toMatchObject({
        attempt_id: "agent-attempt-1",
        stage: "post-patch-verification",
        rollback: ["metric did not improve"],
      })
      expect((await store.readAgentRollbacks())[0]).toMatchObject({
        attempt_id: "agent-attempt-1",
        trigger: "patch-rejected",
        rollback_required: true,
      })
      expect((await store.readModelEvaluations())[0]?.report.case_count).toBe(1)
      expect((await store.readCdpMetrics())[0]?.target_id).toBe("renderer-1")
      expect((await store.readRunEvents())[0]).toMatchObject({
        event: "run.started",
        step: "run.started",
      })
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- evidence records: 1")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `run-events.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `diagnosis.json`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `agent-tasks.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain(
        "- agent attempts: 1 (accepted 1, rejected 0, inconclusive 0)",
      )
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `agent-attempts.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `agent-patch-rejections.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `agent-rollbacks.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- model evaluations: 1")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `model-evaluations.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- CDP metrics: 1")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("- `cdp-metrics.jsonl`")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain("Artifact Sensitivity:")
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain(
        "| `summary.md` | medium | review-before-sharing | Human-readable run summary; may include local paths and target labels. |",
      )
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain(
        "| `diagnosis.json` | medium | review-before-sharing | Shared advisory diagnosis read model for normal and agent mode; may include finding IDs, evidence refs, heuristic IDs, and playbook IDs. |",
      )
      expect(await readFile(join(root, "summary.md"), "utf8")).toContain(
        "| `heap-snapshots` | high | do-not-share-by-default | Heap snapshot directory; may contain source, prompts, secrets, and session data. |",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function agentAttempt(input: { outputRoot: string; status: AgentRepairAttempt["status"] }): AgentRepairAttempt {
  return {
    id: "agent-attempt-1",
    status: input.status,
    agent: { id: "codex-test", kind: "codex", name: "Codex test adapter" },
    finding_id: "memory.rss-growth",
    heuristic_id: "renderer-memory-growth",
    playbook_id: "cleanup-renderer-memory",
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: true },
      { name: "test", passed: true },
      { name: "verify", passed: true },
    ],
    changed_files: [join(input.outputRoot, "repo", "src", "renderer.ts")],
    verification: { passed: true, metric: "delta_rss_bytes", before: 200, after: 80 },
    rejection_reasons: [],
    learning_observation: {
      id: "agent-attempt-1",
      time: "2026-01-01T00:00:00.000Z",
      pack_id: "electron-renderer-memory",
      pack_version: "0.1.0",
      finding_id: "memory.rss-growth",
      heuristic_id: "renderer-memory-growth",
      playbook_id: "cleanup-renderer-memory",
      actor: "agent",
      outcome: input.status,
      verification_workload: "electron-pressure",
      metric: "delta_rss_bytes",
      before: 200,
      after: 80,
    },
  }
}

function manifest(root: string): RunManifest {
  return {
    id: "run-1",
    started_at: "2026-01-01T00:00:00.000Z",
    cwd: root,
    repo_dir: join(root, "repo"),
    output_dir: root,
    config: { ...defaultConfig(), output_root: root, repo_dir: join(root, "repo") },
    subject: {
      opencode_command: "opencode",
      opencode_args: [],
    },
    system: {
      platform: "test",
      arch: "x64",
      os_release: "test-release",
      os_version: "test-version",
      cpu_count: 1,
      total_memory_bytes: 1024,
      bun_version: "1.0.0",
      exec_path: "bun",
      is_wsl: false,
    },
  }
}
