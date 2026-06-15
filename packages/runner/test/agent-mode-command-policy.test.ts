import { describe, expect, test } from "bun:test"
import {
  createDogfoodAgentModePlan,
  dogfoodKnowledgePack,
  createAgentCommandApprovalSession,
  agentCommandPolicyRules,
  evaluateAgentCommandPolicy,
  summarizeAgentCommandForAudit,
  runAgentRepairAttempt,
  validateAgentTaskCommandPolicy,
  type AgentRepairAdapter,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { createAgentCommandPolicy, createAgentTask, createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent command policy", () => {
  test("derives a default-deny command policy from task commands and allowed paths", () => {
    const task = createAgentTask({
      finding_id: "summary-alias-regression",
      evidence_paths: ["runs/summary/evidence.jsonl"],
      allowed_paths: ["packages/runner/src/modules/artifact-reporting", "packages/runner/test/memory-harness"],
      required_tests: ["summary alias characterization"],
      commands: ["bun test packages/runner/test/memory-harness/report.test.ts"],
      verification_workload: "opencode-memory-harness",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["verification failed"],
    })

    expect(task.command_policy.default_action).toBe("deny")
    expect(task.command_policy.allowed_paths).toEqual(task.allowed_paths)
    expect(task.command_policy.allowed_commands).toContainEqual({
      argv_prefix: ["bun", "test", "packages/runner/test/memory-harness/report.test.ts"],
      cwd: "repo-root",
      purpose: "test",
      output: "summary-and-artifact",
    })
    expect(validateAgentTaskCommandPolicy(task)).toEqual([])
  })

  test("allows only declared command prefixes in the right purpose and cwd", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-summary-alias",
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "test", "packages/runner/test/memory-harness/report.test.ts"],
        cwd: "repo-root",
        purpose: "test",
      }),
    ).toMatchObject({ status: "pass", violations: [] })
    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "run", "verify"],
        cwd: "repo-root",
        purpose: "verify",
      }).violations.map((violation) => violation.reason),
    ).toContain("command is not allowed by task policy")
  })

  test("evaluates command policy through an explicit rule chain", () => {
    expect(agentCommandPolicyRules.map((rule) => rule.id)).toEqual([
      "non-empty-command",
      "blocked-command",
      "shell-control-syntax",
      "allowed-command",
      "changed-file-scope",
      "network-scope",
    ])

    const policy = createAgentCommandPolicy({
      id: "policy-rule-chain",
      allowed_paths: ["packages/runner/src/modules/agent-mode"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
      network: { mode: "none", allowlist: [] },
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "test", "packages/runner/test/agent-mode.test.ts", "&&", "git", "reset", "--hard"],
        cwd: "repo-root",
        purpose: "test",
        changed_files: ["packages/runner/src/modules/artifact-reporting/report.ts"],
        requested_network_hosts: ["api.example.com"],
      }).violations.map((violation) => violation.code),
    ).toEqual(["command-shell-control", "path-outside-policy", "network-disabled"])
  })

  test("summarizes commands for audit without exposing full command lines", () => {
    expect(summarizeAgentCommandForAudit(["bun", "run", "verify", "--filter", "private-workload"])).toEqual({
      argv_prefix: ["bun", "run", "verify"],
      display: "bun run verify",
      omitted_args: 2,
    })
    expect(summarizeAgentCommandForAudit(["git", "checkout", "feature/private-branch"])).toEqual({
      argv_prefix: ["git", "checkout"],
      display: "git checkout",
      omitted_args: 1,
    })
    expect(summarizeAgentCommandForAudit(["C:/tools/custom-provider.exe", "--repo", "C:/Users/Wilson/dev/private"])).toEqual({
      argv_prefix: ["C:/tools/custom-provider.exe"],
      display: "C:/tools/custom-provider.exe",
      omitted_args: 2,
    })

    const policy = createAgentCommandPolicy({
      id: "policy-audit",
      allowed_paths: ["packages/runner/src"],
      allowed_commands: [
        { argv_prefix: ["bun", "run", "verify"], cwd: "repo-root", purpose: "verify", output: "summary-and-artifact" },
      ],
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "run", "verify", "--filter", "private-workload"],
        cwd: "repo-root",
        purpose: "verify",
      }).audit,
    ).toEqual({
      argv_prefix: ["bun", "run", "verify"],
      display: "bun run verify",
      omitted_args: 2,
    })
  })

  test("tracks pending command approvals without broadening command policy", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-approval",
      allowed_paths: ["packages/runner/src/modules/agent-mode"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
      network: { mode: "none", allowlist: [] },
    })
    const session = createAgentCommandApprovalSession({ policy })

    const first = session.ask({
      attempt_id: "attempt-1",
      argv: ["bun", "test", "packages/runner/test/agent-mode-command-policy.test.ts"],
      cwd: "repo-root",
      purpose: "test",
      changed_files: ["packages/runner/src/modules/agent-mode/Domain/command-policy.ts"],
    })
    const second = session.ask({
      attempt_id: "attempt-1",
      argv: ["bun", "run", "verify"],
      cwd: "repo-root",
      purpose: "verify",
    })

    expect(session.list().map((request) => request.id)).toEqual([first.id, second.id])
    expect(session.reply({ request_id: first.id, decision: "allow-always", reviewer: "human" })).toMatchObject({
      status: "approved",
      request_id: first.id,
    })
    expect(
      session.evaluate({
        attempt_id: "attempt-2",
        argv: ["bun", "test", "packages/runner/test/agent-mode.test.ts"],
        cwd: "repo-root",
        purpose: "test",
        changed_files: ["packages/runner/src/modules/agent-mode/Application/repair-loop.ts"],
      }),
    ).toMatchObject({ status: "pass", approval: "previously-approved" })

    expect(session.reply({ request_id: second.id, decision: "deny", reviewer: "human", reason: "not in task scope" })).toMatchObject({
      status: "denied",
      request_id: second.id,
    })
    expect(session.list()).toEqual([])
    expect(
      session.evaluate({
        attempt_id: "attempt-2",
        argv: ["bun", "run", "verify"],
        cwd: "repo-root",
        purpose: "verify",
      }),
    ).toMatchObject({ status: "fail", approval: "not-approved" })
  })

  test("blocks destructive and shell-composed commands even when an allowed prefix exists", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-destructive",
      allowed_paths: ["packages/runner/src"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["rm", "-rf", "packages/runner/src"],
        cwd: "repo-root",
        purpose: "patch",
      }).violations.map((violation) => violation.reason),
    ).toContain("destructive filesystem operation")
    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "test", "packages/runner/test", "&&", "git", "reset", "--hard"],
        cwd: "repo-root",
        purpose: "test",
      }).violations.map((violation) => violation.reason),
    ).toContain("command contains shell control syntax")
  })

  test("enforces network and changed-file scope", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-scope",
      allowed_paths: ["packages/runner/src/modules/agent-mode"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
      network: { mode: "local-loopback-only", allowlist: [] },
    })

    const result = evaluateAgentCommandPolicy({
      policy,
      argv: ["bun", "test", "packages/runner/test/agent-mode.test.ts"],
      cwd: "repo-root",
      purpose: "test",
      changed_files: ["packages/runner/src/modules/artifact-reporting/report.ts"],
      requested_network_hosts: ["api.example.com", "127.0.0.1"],
    })

    expect(result.status).toBe("fail")
    expect(result.violations.map((violation) => violation.reason)).toEqual([
      "changed file is outside command policy allowed paths",
      "network host is not allowed by task policy",
    ])
  })

  test("does not collapse Windows drive letters when checking changed-file scope", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-windows-drive",
      allowed_paths: ["C:/repo/app"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "test"],
        cwd: "repo-root",
        purpose: "test",
        changed_files: ["D:/repo/app/src/index.ts"],
      }).violations.map((violation) => violation.reason),
    ).toContain("changed file is outside command policy allowed paths")
  })

  test("matches Windows changed-file scope case-insensitively", () => {
    const policy = createAgentCommandPolicy({
      id: "policy-windows-case",
      allowed_paths: ["C:/Repo/App"],
      allowed_commands: [
        { argv_prefix: ["bun", "test"], cwd: "repo-root", purpose: "test", output: "summary-and-artifact" },
      ],
    })

    expect(
      evaluateAgentCommandPolicy({
        policy,
        argv: ["bun", "test"],
        cwd: "repo-root",
        purpose: "test",
        changed_files: ["c:/repo/app/src/index.ts"],
      }),
    ).toMatchObject({ status: "pass", violations: [] })
  })

  test("rejects a repair attempt before adapter calls when task policy does not allow its declared commands", async () => {
    const calls: string[] = []
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: createEvidenceRecord({
        finding_id: "summary-alias-regression",
        measured_facts: [{ metric: "failing_tests", before: 1, after: 1, unit: "count" }],
        symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
        hypotheses: [],
        repairs: [],
        verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
      }),
      evidence_paths: ["runs/summary/evidence.jsonl"],
    })
    plan.task = {
      ...plan.task,
      command_policy: {
        ...plan.task.command_policy,
        allowed_commands: [],
      },
    }

    const attempt = await runAgentRepairAttempt({
      pack: dogfoodKnowledgePack,
      plan,
      adapter: adapter(calls),
    })

    expect(calls).toEqual([])
    expect(attempt.status).toBe("rejected")
    expect(attempt.rejection_reasons).toEqual(["task command policy does not allow declared command"])
  })
})

function adapter(calls: string[]): AgentRepairAdapter {
  return {
    identity: { id: "codex-test", kind: "codex", name: "Codex test adapter" },
    characterize: async () => {
      calls.push("characterize")
      return { passed: true }
    },
    patch: async () => {
      calls.push("patch")
      return { passed: true, applied: true, changed_files: [] }
    },
    test: async () => {
      calls.push("test")
      return { passed: true }
    },
    verify: async () => {
      calls.push("verify")
      return { passed: true, metric: "failing_tests", after: 0 }
    },
  }
}
