import {
  type AgentAdapterIdentity,
  type AgentRepairAttempt,
  type AgentRepairAttemptStatus,
} from "../../../contracts/agent.ts"
import { pathContains } from "./path-policy.ts"

type GoldenCorpusAdapterRollbackStatus = {
  attempt_id: string
  rollback_required: boolean
}

export type GoldenCorpusAdapterScorecardCase = {
  id: string
  finding_id: string
  allowed_paths: string[]
  required_tests: string[]
}

export type GoldenCorpusAdapterScorecardCorpus = {
  id: string
  version?: string
  cases: GoldenCorpusAdapterScorecardCase[]
}

export type GoldenCorpusAdapterAttemptMetrics = {
  runtime_ms?: number
  cost_usd?: number
  policy_violations?: string[]
}

export type GoldenCorpusAdapterScorecardCaseResult = {
  case_id: string
  finding_id: string
  status: AgentRepairAttemptStatus | "missing-attempt"
  selected_attempt_id?: string
  required_tests: string[]
  changed_files: string[]
  verified: boolean
  in_scope: boolean
  policy_violations: string[]
  rollback_required: boolean
  runtime_ms?: number
  cost_usd?: number
}

export type GoldenCorpusAdapterScorecard = {
  schema_version: 1
  kind: "golden-corpus-adapter-scorecard"
  corpus: {
    id: string
    version?: string
  }
  adapter: AgentAdapterIdentity
  autonomous_repair_enabled: false
  totals: {
    cases: number
    accepted: number
    rejected: number
    inconclusive: number
    missing_attempts: number
    verified: number
    in_scope: number
    policy_violations: number
    rollbacks_required: number
    runtime_ms: number
    cost_usd: number
  }
  rates: {
    acceptance: number
    verification: number
    missing_attempt: number
    rollback: number
  }
  readiness: {
    status: "candidate" | "blocked"
    blockers: string[]
  }
  cases: GoldenCorpusAdapterScorecardCaseResult[]
}

export function createGoldenCorpusAdapterScorecard(input: {
  corpus: GoldenCorpusAdapterScorecardCorpus
  adapter: AgentAdapterIdentity
  attempts: AgentRepairAttempt[]
  rollbacks?: GoldenCorpusAdapterRollbackStatus[]
  attempt_metrics?: Record<string, GoldenCorpusAdapterAttemptMetrics>
  minimum_acceptance_rate?: number
}): GoldenCorpusAdapterScorecard {
  const cases = input.corpus.cases.map((corpusCase) => scoreCase(corpusCase, input))
  const totals = {
    cases: cases.length,
    accepted: countCases(cases, "accepted"),
    rejected: countCases(cases, "rejected"),
    inconclusive: countCases(cases, "inconclusive"),
    missing_attempts: countCases(cases, "missing-attempt"),
    verified: cases.filter((item) => item.verified).length,
    in_scope: cases.filter((item) => item.in_scope).length,
    policy_violations: cases.reduce((total, item) => total + item.policy_violations.length, 0),
    rollbacks_required: cases.filter((item) => item.rollback_required).length,
    runtime_ms: sumOptional(cases.map((item) => item.runtime_ms)),
    cost_usd: roundCurrency(sumOptional(cases.map((item) => item.cost_usd))),
  }
  const rates = {
    acceptance: rate(totals.accepted, totals.cases),
    verification: rate(totals.verified, totals.cases),
    missing_attempt: rate(totals.missing_attempts, totals.cases),
    rollback: rate(totals.rollbacks_required, totals.cases),
  }
  const blockers = readinessBlockers(totals, rates.acceptance, input.minimum_acceptance_rate ?? 1)

  return {
    schema_version: 1,
    kind: "golden-corpus-adapter-scorecard",
    corpus: {
      id: input.corpus.id,
      ...(input.corpus.version ? { version: input.corpus.version } : {}),
    },
    adapter: input.adapter,
    autonomous_repair_enabled: false,
    totals,
    rates,
    readiness: {
      status: blockers.length === 0 ? "candidate" : "blocked",
      blockers,
    },
    cases,
  }
}

export function scorecardPassesAutonomousGate(scorecard: GoldenCorpusAdapterScorecard) {
  return scorecard.readiness.status === "candidate"
}

function scoreCase(
  corpusCase: GoldenCorpusAdapterScorecardCase,
  input: {
    adapter: AgentAdapterIdentity
    attempts: AgentRepairAttempt[]
    rollbacks?: GoldenCorpusAdapterRollbackStatus[]
    attempt_metrics?: Record<string, GoldenCorpusAdapterAttemptMetrics>
  },
): GoldenCorpusAdapterScorecardCaseResult {
  const attempt = newestAttemptForCase(corpusCase, input.adapter, input.attempts)
  if (!attempt) {
    return {
      case_id: corpusCase.id,
      finding_id: corpusCase.finding_id,
      status: "missing-attempt",
      required_tests: [...corpusCase.required_tests],
      changed_files: [],
      verified: false,
      in_scope: false,
      policy_violations: [],
      rollback_required: false,
    }
  }

  const metrics = input.attempt_metrics?.[attempt.id]
  const inScope = changedFilesInScope(attempt.changed_files, corpusCase.allowed_paths)
  const rollbackRequired = input.rollbacks?.some(
    (rollback) => rollback.attempt_id === attempt.id && rollback.rollback_required,
  )
  const policyViolations = [
    ...(metrics?.policy_violations ?? []),
    ...(!inScope ? ["changed-file-out-of-scope"] : []),
  ]

  return {
    case_id: corpusCase.id,
    finding_id: corpusCase.finding_id,
    status: attempt.status,
    selected_attempt_id: attempt.id,
    required_tests: [...corpusCase.required_tests],
    changed_files: [...attempt.changed_files],
    verified: attempt.verification?.passed === true,
    in_scope: inScope,
    policy_violations: [...new Set(policyViolations)],
    rollback_required: rollbackRequired === true,
    ...(metrics?.runtime_ms !== undefined ? { runtime_ms: metrics.runtime_ms } : {}),
    ...(metrics?.cost_usd !== undefined ? { cost_usd: metrics.cost_usd } : {}),
  }
}

function newestAttemptForCase(
  corpusCase: GoldenCorpusAdapterScorecardCase,
  adapter: AgentAdapterIdentity,
  attempts: AgentRepairAttempt[],
) {
  return attempts
    .filter((attempt) => attempt.finding_id === corpusCase.finding_id)
    .filter((attempt) => attempt.agent.id === adapter.id)
    .at(-1)
}

function changedFilesInScope(changedFiles: string[], allowedPaths: string[]) {
  return changedFiles.length > 0 && changedFiles.every((file) => allowedPaths.some((allowed) => pathContains(allowed, file)))
}

function countCases(cases: GoldenCorpusAdapterScorecardCaseResult[], status: GoldenCorpusAdapterScorecardCaseResult["status"]) {
  return cases.filter((item) => item.status === status).length
}

function sumOptional(values: Array<number | undefined>): number {
  return values.reduce<number>(
    (total, value) => total + (typeof value === "number" && Number.isFinite(value) ? value : 0),
    0,
  )
}

function rate(count: number, total: number) {
  return total === 0 ? 0 : count / total
}

function roundCurrency(value: number) {
  return Math.round(value * 100) / 100
}

function readinessBlockers(
  totals: GoldenCorpusAdapterScorecard["totals"],
  acceptanceRate: number,
  minimumAcceptanceRate: number,
) {
  const blockers: string[] = []
  if (totals.cases === 0) blockers.push("golden corpus has no cases")
  if (totals.missing_attempts > 0) blockers.push("golden corpus has missing attempts")
  if (acceptanceRate < minimumAcceptanceRate) blockers.push("acceptance rate below required threshold")
  if (totals.verified !== totals.cases) blockers.push("not all corpus cases were verified")
  if (totals.in_scope !== totals.cases) blockers.push("not all corpus attempts stayed within allowed paths")
  if (totals.policy_violations > 0) blockers.push("scorecard has policy violations")
  if (totals.rollbacks_required > 0) blockers.push("scorecard has rollback-required attempts")
  return [...new Set(blockers)]
}
