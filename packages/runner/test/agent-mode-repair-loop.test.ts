import { describe, expect, test } from "bun:test"
import {
  createDogfoodAgentModePlan,
  createModelEvaluationCase,
  dogfoodKnowledgePack,
  persistAgentRepairAttemptEvaluation,
  runAgentRepairAttempt,
  type AgentRepairAdapter,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  createAgentSandboxPolicy,
  createAgentSourceControlHandoff,
  type AgentRepairAttempt,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
  type ModelEvaluationArtifact,
} from "../src/contracts/index.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode repair loop", () => {
  test("runs characterize, patch, test, verify in order and accepts measured improvement", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [
          { id: "legacy-alias-missing", confidence: 0.9 },
          { id: "label-collision-risk", confidence: 0.7 },
        ],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        verification: { metric: "failing_tests", before: 2, after: 0 },
      }),
      now: () => new Date("2026-06-12T00:00:00.000Z"),
    })

    expect(calls).toEqual(["characterize", "patch", "test", "verify"])
    expect(attempt.status).toBe("accepted")
    expect(attempt.agent).toEqual({ id: "codex-test", kind: "codex", name: "Codex test adapter" })
    expect(attempt.source_control?.patch.changed_files).toEqual([
      "packages/runner/src/modules/artifact-reporting/Domain/report.ts",
    ])
    expect(attempt.changed_files).toEqual(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"])
    expect(attempt.verification).toMatchObject({ metric: "failing_tests", before: 2, after: 0 })
    expect(attempt.learning_observation).toMatchObject({
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      finding_id: "summary-alias-regression",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: "accepted",
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
      before: 2,
      after: 0,
    })
  })

  test("rejects before patching when characterization fails", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "adapter-boundary",
        measured_facts: [{ metric: "typecheck_errors", before: 3, after: 3, unit: "count" }],
        symptoms: [{ id: "generic-package-imports-app-service", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "runner-adapter-boundary", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/adapter/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      adapter: adapter({ calls, characterize_passed: false }),
    })

    expect(calls).toEqual(["characterize"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toContain("required characterization did not pass")
    expect(attempt.learning_observation.outcome).toBe("rejected")
  })

  test("rejects before patching when source-control handoff is missing", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      }),
    })

    expect(calls).toEqual(["characterize"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toEqual(["source-control handoff is required before agent patching"])
    expect(attempt.source_control).toBeUndefined()
  })

  test("rejects broad patches outside allowed paths before tests or verification", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/experiment-runner/Application/run-experiment.ts"]),
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/experiment-runner/Application/run-experiment.ts"],
      }),
    })

    expect(calls).toEqual(["characterize"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toEqual(["source-control handoff changed files outside allowed paths"])
    expect(attempt.learning_observation.outcome).toBe("rejected")
  })

  test("rejects when the applied patch differs from the source-control handoff", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"],
      }),
    })

    expect(calls).toEqual(["characterize", "patch"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toEqual(["patch changed files do not match source-control handoff"])
    expect(attempt.changed_files).toEqual(["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"])
  })

  test("rejects when verification misses the success threshold", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        verification: { metric: "failing_tests", before: 2, after: 1 },
      }),
    })

    expect(calls).toEqual(["characterize", "patch", "test", "verify"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toContain("verification metric did not meet success threshold")
    expect(attempt.learning_observation).toMatchObject({ outcome: "rejected", before: 2, after: 1 })
  })

  test("rejects verification that omits the measured after value", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        verification: { metric: "failing_tests", before: 2 },
      }),
    })

    expect(calls).toEqual(["characterize", "patch", "test", "verify"])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toContain("verification metric did not report an after value")
  })

  test("preserves changed files when an attempt fails after patching", async () => {
    const calls: string[] = []
    const changedFiles = ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(changedFiles),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls,
        changed_files: changedFiles,
        test_error: new Error("test runner crashed"),
      }),
    })

    expect(calls).toEqual(["characterize", "patch", "test"])
    expect(attempt.status).toBe("inconclusive")
    expect(attempt.changed_files).toEqual(changedFiles)
    expect(attempt.rejection_reasons).toEqual(["agent repair attempt failed: Error: test runner crashed"])
  })

  test("refuses playbooks that are not marked safe for agent execution", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "timeout-contract",
        measured_facts: [{ metric: "failing_tests", before: 1, after: 1, unit: "count" }],
        symptoms: [{ id: "default-timeout-hook-fails", confidence: 0.95 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "harness-timeout-contract", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/timeout/evidence.jsonl"],
    })

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      adapter: adapter({ calls }),
    })

    expect(plan.selected_hypothesis.id).toBe("test-timeout-contract")
    expect(calls).toEqual([])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toContain("selected playbook is not marked safe for agent execution")
    expect(attempt.learning_observation.playbook_id).toBe("codify-harness-timeout-contract")
  })

  test("persists repair attempts and model evaluation artifacts after verification", async () => {
    const attempts: AgentRepairAttempt[] = []
    const evaluations: ModelEvaluationArtifact[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
        symptoms: [
          { id: "legacy-alias-missing", confidence: 0.9 },
          { id: "label-collision-risk", confidence: 0.7 },
        ],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })
    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
      sandbox_policy: sandboxPolicy(plan.task.allowed_paths),
      adapter: adapter({
        calls: [],
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        verification: { metric: "failing_tests", before: 2, after: 0 },
      }),
      now: () => new Date("2026-06-12T00:00:00.000Z"),
    })

    const result = await persistAgentRepairAttemptEvaluation({
      pack: dogfoodKnowledgePack,
      attempts: [attempt],
      corpus: {
        schema_version: 1,
        id: "dogfood-corpus",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
        cases: [
          createModelEvaluationCase({
            id: "summary-alias",
            evidence: plan.evidence,
            expected_causes: ["summary-label-alias-regression"],
            expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
            accepted: true,
          }),
        ],
      },
      artifact_store: {
        appendAgentAttempt: async (value) => {
          attempts.push(value)
        },
        appendModelEvaluation: async (value) => {
          evaluations.push(value)
        },
      },
      now: () => new Date("2026-06-12T00:01:00.000Z"),
    })

    expect(attempts).toHaveLength(1)
    expect(evaluations).toHaveLength(1)
    expect(evaluations[0]).toMatchObject({
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      source_attempt_ids: [attempt.id],
      report: { case_count: 1, cause_top1_accuracy: 1, playbook_top1_accuracy: 1 },
    })
    expect(result.agent_attempts).toEqual({ total: 1, accepted: 1, rejected: 0, inconclusive: 0 })
    expect(result.model_evaluations).toBe(1)
  })
})

function sourceControlHandoff(changed_files: string[]): AgentSourceControlHandoff {
  return createAgentSourceControlHandoff({
    provider: "local-git",
    repository: {
      root: "C:/Users/Wilson/dev/repos/performance-lab",
      default_branch: "main",
    },
    base: {
      ref: "main",
      commit: "abc123",
    },
    worktree: {
      branch: "codex/agent-summary-alias",
      path: "C:/Users/Wilson/dev/repos/performance-lab",
      clean_before: true,
    },
    patch: {
      path: "runs/summary/patch.diff",
      format: "unified-diff",
      changed_files,
    },
    review_state: "not-created",
  })
}

function sandboxPolicy(allowed_paths: string[]): AgentSandboxPolicy {
  return createAgentSandboxPolicy({
    id: "sandbox-summary-alias",
    allowed_paths,
  })
}

function adapter(input: {
  calls: string[]
  characterize_passed?: boolean
  test_passed?: boolean
  test_error?: Error
  changed_files?: string[]
  verification?: { metric: string; before?: number; after?: number }
}): AgentRepairAdapter {
  return {
    identity: { id: "codex-test", kind: "codex", name: "Codex test adapter" },
    characterize: async () => {
      input.calls.push("characterize")
      return { passed: input.characterize_passed ?? true }
    },
    patch: async () => {
      input.calls.push("patch")
      return {
        passed: true,
        applied: true,
        changed_files: input.changed_files ?? [],
      }
    },
    test: async () => {
      input.calls.push("test")
      if (input.test_error) throw input.test_error
      return { passed: input.test_passed ?? true }
    },
    verify: async () => {
      input.calls.push("verify")
      const verification = input.verification ?? { metric: "failing_tests", before: 1, after: 0 }
      return {
        passed: true,
        metric: verification.metric,
        ...(typeof verification.before === "number" ? { before: verification.before } : {}),
        ...(typeof verification.after === "number" ? { after: verification.after } : {}),
      }
    },
  }
}
