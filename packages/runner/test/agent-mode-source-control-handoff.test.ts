import { describe, expect, test } from "bun:test"
import {
  validateAgentSourceControlHandoff,
  validateAgentSourceControlPatchResult,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  createAgentSourceControlHandoff,
  createAgentTask,
  type AgentAdapterIdentity,
  type AgentSourceControlHandoff,
  type AgentTask,
} from "../src/contracts/index.ts"

describe("agent source-control handoff policy", () => {
  test("accepts a clean repo-relative handoff and matching patch result", () => {
    const task = agentTask()
    const handoff = sourceControlHandoff({
      changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
    })

    expect(validateAgentSourceControlHandoff({ task, source_control: handoff, adapter: adapterIdentity() })).toEqual([])
    expect(
      validateAgentSourceControlPatchResult({
        task,
        source_control: handoff,
        changed_files: ["packages\\runner\\src\\modules\\artifact-reporting\\Domain\\report.ts"],
      }),
    ).toEqual([])
  })

  test("accepts repo-relative target files under absolute target task paths", () => {
    const task = agentTask({
      allowed_paths: ["C:/Users/Wilson/AppData/Local/Temp/target-app/src"],
    })
    const handoff = sourceControlHandoff({
      repository_root: "C:/Users/Wilson/AppData/Local/Temp/target-app",
      worktree_path: "C:/Users/Wilson/AppData/Local/Temp/target-app",
      changed_files: ["src/memory.ts"],
    })

    expect(validateAgentSourceControlHandoff({ task, source_control: handoff, adapter: adapterIdentity() })).toEqual([])
    expect(
      validateAgentSourceControlPatchResult({
        task,
        source_control: handoff,
        changed_files: ["src\\memory.ts"],
      }),
    ).toEqual([])
  })

  test("rejects missing handoff, unclean worktrees, and adapter identity drift", () => {
    const task = agentTask()

    expect(validateAgentSourceControlHandoff({ task })).toEqual([
      "source-control handoff is required before agent patching",
    ])
    expect(
      validateAgentSourceControlHandoff({
        task,
        source_control: sourceControlHandoff({ clean_before: false }),
      }),
    ).toContain("source-control handoff requires a clean worktree before patching")
    expect(
      validateAgentSourceControlHandoff({
        task,
        source_control: sourceControlHandoff({
          agent_run: {
            id: "remote-run",
            agent: { id: "other", kind: "custom", name: "Other" },
            started_at: "2026-06-13T00:00:00.000Z",
          },
        }),
        adapter: adapterIdentity(),
      }),
    ).toContain("source-control handoff agent identity does not match repair adapter")
  })

  test("rejects changed-file path escapes and out-of-scope files before patching", () => {
    const task = agentTask()

    expect(
      validateAgentSourceControlHandoff({
        task,
        source_control: sourceControlHandoff({ changed_files: ["../outside.ts"] }),
      }),
    ).toContain("source-control handoff changed files must be repo-relative paths")
    expect(
      validateAgentSourceControlHandoff({
        task,
        source_control: sourceControlHandoff({ changed_files: ["C:/repo/packages/runner/src/index.ts"] }),
      }),
    ).toContain("source-control handoff changed files must be repo-relative paths")
    expect(
      validateAgentSourceControlHandoff({
        task,
        source_control: sourceControlHandoff({
          changed_files: ["packages/runner/src/modules/experiment-runner/Application/run-experiment.ts"],
        }),
      }),
    ).toContain("source-control handoff changed files outside allowed paths")
  })

  test("rejects patch results that diverge from the handoff or escape task scope", () => {
    const task = agentTask()
    const handoff = sourceControlHandoff({
      changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
    })

    expect(
      validateAgentSourceControlPatchResult({
        task,
        source_control: handoff,
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/summary.ts"],
      }),
    ).toEqual(["patch changed files do not match source-control handoff"])
    expect(
      validateAgentSourceControlPatchResult({
        task,
        source_control: handoff,
        changed_files: ["../outside.ts"],
      }),
    ).toEqual(["patch changed files do not match source-control handoff", "patch changed files must be repo-relative paths"])
  })

  test("does not treat escaped changed-file paths as matching safe handoff paths", () => {
    const task = agentTask()
    const handoff = sourceControlHandoff({ changed_files: ["outside.ts"] })

    expect(
      validateAgentSourceControlPatchResult({
        task,
        source_control: handoff,
        changed_files: ["../outside.ts"],
      }),
    ).toEqual(["patch changed files do not match source-control handoff", "patch changed files must be repo-relative paths"])
  })
})

function agentTask(input: { allowed_paths?: string[] } = {}): AgentTask {
  return createAgentTask({
    finding_id: "summary-alias-regression",
    evidence_paths: ["runs/summary/evidence.jsonl"],
    allowed_paths: input.allowed_paths ?? ["packages/runner/src/modules/artifact-reporting"],
    required_tests: ["bun test packages/runner/test/memory-harness/report.test.ts"],
    commands: ["bun test packages/runner/test/memory-harness/report.test.ts"],
    verification_workload: "opencode-memory-harness",
    success_threshold: { metric: "failing_tests", max: 0 },
    rollback: ["verification failed"],
  })
}

function sourceControlHandoff(
  input: {
    changed_files?: string[]
    clean_before?: boolean
    agent_run?: AgentSourceControlHandoff["agent_run"]
    repository_root?: string
    worktree_path?: string
  } = {},
): AgentSourceControlHandoff {
  return createAgentSourceControlHandoff({
    provider: "local-git",
    repository: {
      root: input.repository_root ?? "C:/Users/Wilson/dev/repos/performance-lab",
      default_branch: "main",
    },
    base: {
      ref: "main",
      commit: "abc123",
    },
    worktree: {
      branch: "codex/source-control-gate",
      path: input.worktree_path ?? "C:/Users/Wilson/dev/repos/performance-lab",
      clean_before: input.clean_before ?? true,
    },
    patch: {
      path: "runs/summary/patch.diff",
      format: "unified-diff",
      changed_files: input.changed_files ?? ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
    },
    ...(input.agent_run ? { agent_run: input.agent_run } : {}),
    review_state: "not-created",
  })
}

function adapterIdentity(): AgentAdapterIdentity {
  return { id: "codex-test", kind: "codex", name: "Codex test adapter" }
}
