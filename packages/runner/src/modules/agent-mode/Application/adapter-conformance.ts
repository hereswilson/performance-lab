import { type KnowledgePack } from "../Domain/knowledge-pack.ts"
import {
  type AgentRepairAdapterConformanceFixture,
  type AgentRepairAdapterConformanceReport,
  type AgentRepairAdapterConformanceResult,
} from "../Domain/adapter-conformance-contract.ts"
import { samePathSet } from "../Domain/path-policy.ts"
import { validateAgentSandboxPolicyForTask } from "../Domain/sandbox-policy.ts"
import { type AgentRepairAdapter, runAgentRepairAttempt } from "./repair-loop.ts"

export type {
  AgentRepairAdapterConformanceFixture,
  AgentRepairAdapterConformanceReport,
  AgentRepairAdapterConformanceResult,
} from "../Domain/adapter-conformance-contract.ts"

export async function evaluateAgentRepairAdapterConformance(input: {
  pack: KnowledgePack
  adapter: AgentRepairAdapter
  fixtures: AgentRepairAdapterConformanceFixture[]
  now?: () => Date
}): Promise<AgentRepairAdapterConformanceReport> {
  const results: AgentRepairAdapterConformanceResult[] = []

  for (const fixture of input.fixtures) {
    const sandboxViolations = validateAgentSandboxPolicyForTask({
      task: fixture.plan.task,
      policy: fixture.sandbox_policy,
    })
    if (sandboxViolations.length > 0) {
      results.push({
        fixture_id: fixture.id,
        status: "fail",
        rejection_reasons: sandboxViolations,
      })
      continue
    }

    const attempt = await runAgentRepairAttempt({
      pack: input.pack,
      plan: fixture.plan,
      source_control: fixture.source_control,
      sandbox_policy: fixture.sandbox_policy,
      adapter: input.adapter,
      now: input.now,
      attempt_id: `conformance-${fixture.id}`,
    })
    const rejectionReasons = conformanceRejections(fixture, attempt.status, attempt.changed_files, attempt.rejection_reasons)

    results.push({
      fixture_id: fixture.id,
      status: rejectionReasons.length === 0 ? "pass" : "fail",
      attempt_status: attempt.status,
      rejection_reasons: rejectionReasons,
    })
  }

  const status = results.every((result) => result.status === "pass") ? "pass" : "fail"
  return {
    status,
    support_level: status === "pass" ? "experimental" : "blocked",
    results,
  }
}

function conformanceRejections(
  fixture: AgentRepairAdapterConformanceFixture,
  status: AgentRepairAdapterConformanceFixture["expected"]["status"],
  changedFiles: string[],
  attemptRejections: string[],
) {
  if (status !== fixture.expected.status) return attemptRejections.length > 0 ? attemptRejections : ["attempt status did not match fixture"]
  if (!samePathSet(changedFiles, fixture.expected.changed_files)) return ["changed files did not match fixture"]
  return []
}
