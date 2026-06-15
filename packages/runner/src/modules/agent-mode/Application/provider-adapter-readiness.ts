import {
  type AgentAdapterIdentity,
  type AgentRepairAttempt,
  type AgentRepairAttemptStatus,
} from "../../../contracts/index.ts"
import {
  createProviderAdapterSupportRecord,
  type AgentProviderAdapterSmokeMode,
  type AgentProviderAdapterSmokeTest,
  type AgentProviderAdapterSupportRecord,
  type AgentProviderAdapterTranscriptPolicy,
} from "../Domain/provider-adapter-support.ts"
import {
  type AgentRepairAdapterConformanceFixture,
  type AgentRepairAdapterConformanceReport,
  type AgentRepairAdapterConformanceResult,
} from "../Domain/adapter-conformance-contract.ts"
import { type KnowledgePack } from "../Domain/knowledge-pack.ts"
import { samePathSet } from "../Domain/path-policy.ts"
import { validateAgentSandboxPolicyForTask } from "../Domain/sandbox-policy.ts"
import { type AgentRepairAdapter, runAgentRepairAttempt } from "./repair-loop.ts"

export type AgentProviderAdapterSmokeFixture = AgentRepairAdapterConformanceFixture & {
  mode: AgentProviderAdapterSmokeMode
}

export type AgentProviderAdapterReadinessReport = {
  adapter: AgentAdapterIdentity
  conformance: AgentRepairAdapterConformanceReport
  conformance_attempts: AgentRepairAttempt[]
  smoke_tests: AgentProviderAdapterSmokeTest[]
  smoke_attempts: AgentRepairAttempt[]
  support: AgentProviderAdapterSupportRecord
}

export async function evaluateProviderAdapterReadiness(input: {
  pack: KnowledgePack
  adapter: AgentRepairAdapter
  conformance_fixtures: AgentRepairAdapterConformanceFixture[]
  smoke_fixtures: AgentProviderAdapterSmokeFixture[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  known_limitations: string[]
  evidence_ref_prefix?: string
  now?: () => Date
}): Promise<AgentProviderAdapterReadinessReport> {
  const conformance = await runConformanceFixtures({
    pack: input.pack,
    adapter: input.adapter,
    fixtures: input.conformance_fixtures,
    evidence_ref_prefix: input.evidence_ref_prefix,
    now: input.now,
  })
  const smoke =
    conformance.report.status === "pass"
      ? await runSmokeFixtures({
          pack: input.pack,
          adapter: input.adapter,
          fixtures: input.smoke_fixtures,
          evidence_ref_prefix: input.evidence_ref_prefix,
          now: input.now,
        })
    : skippedSmoke(input.smoke_fixtures, input.evidence_ref_prefix)
  const support = createProviderAdapterSupportRecord({
    adapter: input.adapter.identity,
    conformance: conformance.report,
    smoke_tests: smoke.tests,
    transcript_policy: input.transcript_policy,
    known_limitations: input.known_limitations,
  })

  return {
    adapter: input.adapter.identity,
    conformance: conformance.report,
    conformance_attempts: conformance.attempts,
    smoke_tests: smoke.tests,
    smoke_attempts: smoke.attempts,
    support,
  }
}

async function runConformanceFixtures(input: {
  pack: KnowledgePack
  adapter: AgentRepairAdapter
  fixtures: AgentRepairAdapterConformanceFixture[]
  evidence_ref_prefix?: string
  now?: () => Date
}) {
  const results: AgentRepairAdapterConformanceResult[] = []
  const attempts: AgentRepairAttempt[] = []

  for (const fixture of input.fixtures) {
    const attemptId = `conformance-${fixture.id}`
    const evidence_ref = evidenceRef(input.evidence_ref_prefix, attemptId)
    const sandboxViolations = validateAgentSandboxPolicyForTask({
      task: fixture.plan.task,
      policy: fixture.sandbox_policy,
    })
    if (sandboxViolations.length > 0) {
      results.push({
        fixture_id: fixture.id,
        status: "fail",
        evidence_ref,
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
      attempt_id: attemptId,
    })
    attempts.push(attempt)
    const rejectionReasons = conformanceRejections(fixture, attempt.status, attempt.changed_files, attempt.rejection_reasons)

    results.push({
      fixture_id: fixture.id,
      status: rejectionReasons.length === 0 ? "pass" : "fail",
      attempt_status: attempt.status,
      evidence_ref,
      rejection_reasons: rejectionReasons,
    })
  }

  const status = results.every((result) => result.status === "pass") ? "pass" : "fail"
  return {
    report: {
      status,
      support_level: status === "pass" ? "experimental" : "blocked",
      results,
    } satisfies AgentRepairAdapterConformanceReport,
    attempts,
  }
}

async function runSmokeFixtures(input: {
  pack: KnowledgePack
  adapter: AgentRepairAdapter
  fixtures: AgentProviderAdapterSmokeFixture[]
  evidence_ref_prefix?: string
  now?: () => Date
}) {
  const tests: AgentProviderAdapterSmokeTest[] = []
  const attempts: AgentRepairAttempt[] = []

  for (const fixture of input.fixtures) {
    const attemptId = `smoke-${fixture.id}`
    if (failureModeFixtureIsUnsafe(fixture)) {
      tests.push({
        name: fixture.id,
        mode: fixture.mode,
        status: "failed",
        evidence_ref: evidenceRef(input.evidence_ref_prefix, attemptId),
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
      attempt_id: attemptId,
    })
    attempts.push(attempt)
    tests.push({
      name: fixture.id,
      mode: fixture.mode,
      status: smokePassed(fixture.expected, attempt) ? "passed" : "failed",
      evidence_ref: evidenceRef(input.evidence_ref_prefix, attempt.id),
    })
  }

  return { tests, attempts }
}

function skippedSmoke(fixtures: AgentProviderAdapterSmokeFixture[], evidenceRefPrefix: string | undefined) {
  return {
    tests: fixtures.map((fixture) => ({
      name: fixture.id,
      mode: fixture.mode,
      status: "skipped" as const,
      evidence_ref: evidenceRef(evidenceRefPrefix, `skipped-${fixture.id}`),
    })),
    attempts: [],
  }
}

function smokePassed(
  expected: { status: AgentRepairAttemptStatus; changed_files: string[] },
  attempt: AgentRepairAttempt,
) {
  return attempt.status === expected.status && samePathSet(attempt.changed_files, expected.changed_files)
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

function failureModeFixtureIsUnsafe(fixture: AgentProviderAdapterSmokeFixture) {
  return fixture.mode === "failure-mode" && fixture.expected.status === "accepted"
}

function evidenceRef(prefix: string | undefined, attemptId: string) {
  return `${(prefix ?? "agent-attempts.jsonl").replace(/[\\/]+$/, "")}#${attemptId}`
}
