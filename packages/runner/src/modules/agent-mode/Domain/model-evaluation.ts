import { type EvidenceRecord } from "../../../contracts/index.ts"
import { type KnowledgePack, rankKnownProblems, rankRepairPlaybooks } from "./knowledge-pack.ts"
import { type KnowledgeLearning, type LearningObservation } from "./learning.ts"
import { type ModelCorpus } from "./corpus.ts"

export type ModelEvaluationCase = {
  id: string
  evidence: EvidenceRecord
  expected_causes: string[]
  expected_playbooks: string[]
  accepted: boolean
  metadata?: {
    runtimes: string[]
    frameworks: string[]
    platforms: string[]
    apps: string[]
    techniques: string[]
  }
}

export type ModelEvaluationReport = {
  case_count: number
  cause_top1_accuracy: number
  cause_top_k_accuracy: number
  playbook_top1_accuracy: number
  mean_reciprocal_rank: number
  brier_score: number
  expected_calibration_error: number
  calibration: {
    buckets: Array<{
      range: string
      count: number
      average_confidence: number
      observed_success_rate: number
    }>
  }
}

export type KnowledgeModelLinkageAudit = {
  known: boolean
  pack: {
    id: string
    version: string
    heuristic_count: number
    playbook_count: number
    heuristics_with_default_playbook: number
    playbooks_with_known_causes: number
  }
  corpus?: {
    id: string
    case_count: number
    expected_causes: string[]
    expected_playbooks: string[]
  }
  learning?: {
    observation_count: number
    heuristic_prior_count: number
    playbook_prior_count: number
  }
  violations: string[]
}

export function createModelEvaluationCase(input: ModelEvaluationCase): ModelEvaluationCase {
  return input
}

export function assertKnowledgePackMetadata(pack: KnowledgePack) {
  return [
    ...pack.heuristics.flatMap((heuristic) => {
      const missing = []
      if (heuristic.metadata.kind !== "cause") missing.push(`${heuristic.id} metadata kind must be cause`)
      if (heuristic.metadata.required_evidence.length === 0)
        missing.push(`${heuristic.id} must declare required evidence`)
      if (heuristic.metadata.false_positive_notes.length === 0)
        missing.push(`${heuristic.id} must declare false-positive notes`)
      if (heuristic.metadata.tags.length === 0) missing.push(`${heuristic.id} must declare tags`)
      if (heuristic.metadata.telemetry_fields.length === 0)
        missing.push(`${heuristic.id} must declare telemetry fields`)
      return missing
    }),
    ...pack.playbooks.flatMap((playbook) => {
      const missing = []
      if (playbook.metadata.kind !== "solution") missing.push(`${playbook.id} metadata kind must be solution`)
      if (playbook.metadata.fixes_causes.length === 0) missing.push(`${playbook.id} must declare fixed causes`)
      if (playbook.metadata.verification.length === 0) missing.push(`${playbook.id} must declare verification`)
      if (playbook.metadata.tags.length === 0) missing.push(`${playbook.id} must declare tags`)
      if (playbook.metadata.telemetry_fields.length === 0) missing.push(`${playbook.id} must declare telemetry fields`)
      return missing
    }),
  ]
}

export function assertKnowledgePackSchema(input: { pack: KnowledgePack; expected_schema_version: number }) {
  return [
    ...(input.pack.schema_version === input.expected_schema_version
      ? []
      : [
          `${input.pack.id} schema version ${input.pack.schema_version} is not compatible with expected version ${input.expected_schema_version}`,
        ]),
    ...assertKnowledgePackMetadata(input.pack),
    ...duplicateIDs(
      input.pack.heuristics.map((heuristic) => heuristic.id),
      "heuristic",
    ),
    ...duplicateIDs(
      input.pack.playbooks.map((playbook) => playbook.id),
      "playbook",
    ),
    ...referentialIntegrity(input.pack),
    ...rangeViolations(input.pack),
  ]
}

export function auditKnowledgeModelLinkage(input: {
  pack: KnowledgePack
  expected_schema_version?: number
  corpus?: ModelCorpus
  observations?: LearningObservation[]
  learning?: KnowledgeLearning
}): KnowledgeModelLinkageAudit {
  const heuristicIDs = new Set(input.pack.heuristics.map((heuristic) => heuristic.id))
  const playbooksByID = new Map(input.pack.playbooks.map((playbook) => [playbook.id, playbook]))
  const violations = [
    ...assertKnowledgePackSchema({
      pack: input.pack,
      expected_schema_version: input.expected_schema_version ?? input.pack.schema_version,
    }),
    ...(input.corpus ? corpusLinkageViolations(input.pack, input.corpus, heuristicIDs, playbooksByID) : []),
    ...learningObservationViolations(input.pack, input.observations ?? [], heuristicIDs, playbooksByID),
    ...learningSummaryViolations(input.pack, input.learning, heuristicIDs, playbooksByID),
  ]

  return {
    known: violations.length === 0,
    pack: {
      id: input.pack.id,
      version: input.pack.version,
      heuristic_count: input.pack.heuristics.length,
      playbook_count: input.pack.playbooks.length,
      heuristics_with_default_playbook: input.pack.heuristics.filter((heuristic) =>
        playbooksByID.has(heuristic.playbook_id),
      ).length,
      playbooks_with_known_causes: input.pack.playbooks.filter((playbook) =>
        playbook.metadata.fixes_causes.every((causeID) => heuristicIDs.has(causeID)),
      ).length,
    },
    ...(input.corpus
      ? {
          corpus: {
            id: input.corpus.id,
            case_count: input.corpus.cases.length,
            expected_causes: unique(input.corpus.cases.flatMap((item) => item.expected_causes)),
            expected_playbooks: unique(input.corpus.cases.flatMap((item) => item.expected_playbooks)),
          },
        }
      : {}),
    ...(input.observations || input.learning
      ? {
          learning: {
            observation_count: input.observations?.length ?? 0,
            heuristic_prior_count: input.learning?.priors.length ?? 0,
            playbook_prior_count: input.learning?.playbook_priors.length ?? 0,
          },
        }
      : {}),
    violations,
  }
}

export type ModelComparisonThresholds = {
  minimum_cause_top1_accuracy: number
  maximum_cause_top1_regression: number
  minimum_playbook_top1_accuracy: number
  maximum_calibration_error: number
}

export function compareModelEvaluations(input: {
  baseline: ModelEvaluationReport
  candidate: ModelEvaluationReport
  thresholds: ModelComparisonThresholds
}) {
  const causeRegression = round2(input.baseline.cause_top1_accuracy - input.candidate.cause_top1_accuracy)
  const calibrationError = calibrationErrorFor(input.candidate)
  const failures = [
    ...(input.candidate.cause_top1_accuracy >= input.thresholds.minimum_cause_top1_accuracy
      ? []
      : [
          `candidate cause top1 accuracy ${input.candidate.cause_top1_accuracy} is below minimum ${input.thresholds.minimum_cause_top1_accuracy}`,
        ]),
    ...(causeRegression <= input.thresholds.maximum_cause_top1_regression
      ? []
      : [
          `candidate cause top1 accuracy regressed by ${causeRegression}, above allowed ${input.thresholds.maximum_cause_top1_regression}`,
        ]),
    ...(input.candidate.playbook_top1_accuracy >= input.thresholds.minimum_playbook_top1_accuracy
      ? []
      : [
          `candidate playbook top1 accuracy ${input.candidate.playbook_top1_accuracy} is below minimum ${input.thresholds.minimum_playbook_top1_accuracy}`,
        ]),
    ...(calibrationError <= input.thresholds.maximum_calibration_error
      ? []
      : [
          `candidate calibration error ${calibrationError} is above allowed ${input.thresholds.maximum_calibration_error}`,
        ]),
  ]
  return {
    passed: failures.length === 0,
    failures,
    deltas: {
      cause_top1_accuracy: round2(input.candidate.cause_top1_accuracy - input.baseline.cause_top1_accuracy),
      playbook_top1_accuracy: round2(input.candidate.playbook_top1_accuracy - input.baseline.playbook_top1_accuracy),
      calibration_error: calibrationError,
    },
  }
}

export function evaluateModel(input: {
  pack: KnowledgePack
  top_k: number
  cases: ModelEvaluationCase[]
}): ModelEvaluationReport {
  const evaluated = input.cases.map((item) => evaluateCase(input.pack, input.top_k, item))
  const calibration = { buckets: calibrationBuckets(evaluated) }
  return {
    case_count: input.cases.length,
    cause_top1_accuracy: average(evaluated.map((item) => item.cause_top1)),
    cause_top_k_accuracy: average(evaluated.map((item) => item.cause_top_k)),
    playbook_top1_accuracy: average(evaluated.map((item) => item.playbook_top1)),
    mean_reciprocal_rank: average(evaluated.map((item) => item.reciprocal_rank)),
    brier_score: brierScore(evaluated),
    expected_calibration_error: expectedCalibrationError(calibration.buckets, evaluated.length),
    calibration,
  }
}

function evaluateCase(pack: KnowledgePack, topK: number, item: ModelEvaluationCase) {
  const causes = rankKnownProblems({ pack, evidence: item.evidence })
  const playbooks = rankRepairPlaybooks({ pack, evidence: item.evidence, causes })
  const causeRank = firstExpectedRank(causes, item.expected_causes)
  const playbookRank = firstExpectedRank(playbooks, item.expected_playbooks)
  return {
    cause_top1: score(causeRank === 1),
    cause_top_k: score(causeRank !== undefined && causeRank <= topK),
    playbook_top1: score(playbookRank === 1),
    reciprocal_rank: reciprocalRank([causeRank, playbookRank]),
    confidence: calibrationConfidence(causes[0], playbooks[0]),
    accepted: item.accepted,
  }
}

function firstExpectedRank(values: Array<{ id: string }>, expected: string[]) {
  const index = values.findIndex((value) => expected.includes(value.id))
  return index === -1 ? undefined : index + 1
}

function reciprocalRank(ranks: Array<number | undefined>) {
  const present = ranks.filter((rank): rank is number => rank !== undefined)
  if (present.length === 0) return 0
  return 1 / Math.min(...present)
}

function calibrationConfidence(
  cause: ReturnType<typeof rankKnownProblems>[number] | undefined,
  playbook: ReturnType<typeof rankRepairPlaybooks>[number] | undefined,
) {
  return cause?.confidence ?? playbook?.confidence ?? 0
}

function calibrationBuckets(values: Array<{ confidence: number; accepted: boolean }>) {
  return ["0.0-0.2", "0.2-0.4", "0.4-0.6", "0.6-0.8", "0.8-1.0"]
    .map((range) => {
      const bucket = values.filter((value) => bucketFor(value.confidence) === range)
      return {
        range,
        count: bucket.length,
        average_confidence: round2(average(bucket.map((value) => value.confidence))),
        observed_success_rate: round2(average(bucket.map((value) => score(value.accepted)))),
      }
    })
    .filter((bucket) => bucket.count > 0)
}

function bucketFor(confidence: number) {
  if (confidence < 0.2) return "0.0-0.2"
  if (confidence < 0.4) return "0.2-0.4"
  if (confidence < 0.6) return "0.4-0.6"
  if (confidence < 0.8) return "0.6-0.8"
  return "0.8-1.0"
}

function average(values: number[]) {
  if (values.length === 0) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function score(value: boolean) {
  return value ? 1 : 0
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}

function duplicateIDs(ids: string[], label: string) {
  return ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `duplicate ${label} id ${id}`)
}

function referentialIntegrity(pack: KnowledgePack) {
  const heuristicIDs = new Set(pack.heuristics.map((heuristic) => heuristic.id))
  const playbookIDs = new Set(pack.playbooks.map((playbook) => playbook.id))
  return [
    ...pack.heuristics.flatMap((heuristic) =>
      playbookIDs.has(heuristic.playbook_id)
        ? []
        : [`${heuristic.id} references unknown playbook ${heuristic.playbook_id}`],
    ),
    ...pack.playbooks.flatMap((playbook) =>
      playbook.metadata.fixes_causes
        .filter((causeID) => !heuristicIDs.has(causeID))
        .map((causeID) => `${playbook.id} fixes unknown cause ${causeID}`),
    ),
  ]
}

function rangeViolations(pack: KnowledgePack) {
  return pack.heuristics.flatMap((heuristic) => [
    ...(betweenZeroAndOne(heuristic.base_confidence)
      ? []
      : [`${heuristic.id} base confidence must be between 0 and 1`]),
    ...heuristic.signals.flatMap((signal) =>
      betweenZeroAndOne(signal.weight) ? [] : [`${heuristic.id} signal ${signal.id} weight must be between 0 and 1`],
    ),
    ...(heuristic.contradictions ?? []).flatMap((signal) =>
      betweenZeroAndOne(signal.weight)
        ? []
        : [`${heuristic.id} contradiction ${signal.id} weight must be between 0 and 1`],
    ),
  ])
}

function betweenZeroAndOne(value: number) {
  return value >= 0 && value <= 1
}

function calibrationErrorFor(report: ModelEvaluationReport) {
  return report.expected_calibration_error
}

function corpusLinkageViolations(
  pack: KnowledgePack,
  corpus: ModelCorpus,
  heuristicIDs: Set<string>,
  playbooksByID: Map<string, KnowledgePack["playbooks"][number]>,
) {
  return [
    ...(corpus.pack_id === pack.id && corpus.pack_version === pack.version
      ? []
      : [
          `model corpus ${corpus.id} pack ${corpus.pack_id}@${corpus.pack_version} does not match pack ${pack.id}@${pack.version}`,
        ]),
    ...corpus.cases.flatMap((item) => [
      ...item.expected_causes
        .filter((causeID) => !heuristicIDs.has(causeID))
        .map((causeID) => `model corpus expects unknown cause ${causeID}`),
      ...item.expected_playbooks
        .filter((playbookID) => !playbooksByID.has(playbookID))
        .map((playbookID) => `model corpus expects unknown playbook ${playbookID}`),
      ...item.expected_playbooks.flatMap((playbookID) => {
        const playbook = playbooksByID.get(playbookID)
        if (!playbook) return []
        return item.expected_causes.some((causeID) => playbook.metadata.fixes_causes.includes(causeID))
          ? []
          : [`model corpus case ${item.id} expected playbook ${playbookID} does not fix any expected cause`]
      }),
    ]),
  ]
}

function learningObservationViolations(
  pack: KnowledgePack,
  observations: LearningObservation[],
  heuristicIDs: Set<string>,
  playbooksByID: Map<string, KnowledgePack["playbooks"][number]>,
) {
  return observations.flatMap((observation) => {
    const playbook = playbooksByID.get(observation.playbook_id)
    return [
      ...(observation.pack_id === pack.id && observation.pack_version === pack.version
        ? []
        : [
            `learning observation ${observation.id} pack ${observation.pack_id}@${observation.pack_version} does not match pack ${pack.id}@${pack.version}`,
          ]),
      ...(heuristicIDs.has(observation.heuristic_id)
        ? []
        : [`learning observation ${observation.id} references unknown heuristic ${observation.heuristic_id}`]),
      ...(playbook
        ? []
        : [`learning observation ${observation.id} references unknown playbook ${observation.playbook_id}`]),
      ...(playbook?.metadata.fixes_causes.includes(observation.heuristic_id)
        ? []
        : [
            `learning observation ${observation.id} playbook ${observation.playbook_id} does not fix heuristic ${observation.heuristic_id}`,
          ]),
    ]
  })
}

function learningSummaryViolations(
  pack: KnowledgePack,
  learning: KnowledgeLearning | undefined,
  heuristicIDs: Set<string>,
  playbooksByID: Map<string, KnowledgePack["playbooks"][number]>,
) {
  if (!learning) return []
  return [
    ...(learning.pack_id === undefined || learning.pack_id === pack.id
      ? []
      : [`learning summary pack ${learning.pack_id} does not match pack ${pack.id}`]),
    ...learning.priors
      .filter((prior) => !heuristicIDs.has(prior.heuristic_id))
      .map((prior) => `learning prior references unknown heuristic ${prior.heuristic_id}`),
    ...learning.playbook_priors
      .filter((prior) => !playbooksByID.has(prior.playbook_id))
      .map((prior) => `learning playbook prior references unknown playbook ${prior.playbook_id}`),
  ]
}

function unique(values: string[]) {
  return [...new Set(values)]
}

function brierScore(values: Array<{ confidence: number; accepted: boolean }>) {
  return round2(average(values.map((value) => (value.confidence - score(value.accepted)) ** 2)))
}

function expectedCalibrationError(buckets: ModelEvaluationReport["calibration"]["buckets"], caseCount: number) {
  if (caseCount === 0) return 0
  return round2(
    buckets.reduce(
      (total, bucket) =>
        total + (bucket.count / caseCount) * Math.abs(bucket.average_confidence - bucket.observed_success_rate),
      0,
    ),
  )
}
