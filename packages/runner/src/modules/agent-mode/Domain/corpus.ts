import { type EvidenceRecord } from "../../../contracts/index.ts"
import { type KnowledgePack } from "./knowledge-pack.ts"
import { type ModelEvaluationCase, createModelEvaluationCase } from "./model-evaluation.ts"

export type ModelCorpus = {
  schema_version: number
  id: string
  pack_id: string
  pack_version: string
  cases: ModelEvaluationCase[]
}

export function createModelCorpus(input: ModelCorpus): ModelCorpus {
  return input
}

export type ModelCorpusQualityRequirements = {
  minimum_cases?: number
  minimum_contradictory_cases?: number
  require_accepted_and_rejected?: boolean
  required_causes?: string[]
  required_playbooks?: string[]
  required_contradiction_signals?: string[]
  required_runtimes?: string[]
  required_frameworks?: string[]
  required_platforms?: string[]
  required_apps?: string[]
  required_techniques?: string[]
}

export function assertModelCorpusQuality(input: {
  pack: KnowledgePack
  corpus: ModelCorpus
  requirements: ModelCorpusQualityRequirements
}) {
  const expectedCauses = input.corpus.cases.flatMap((item) => item.expected_causes)
  const expectedPlaybooks = input.corpus.cases.flatMap((item) => item.expected_playbooks)
  const metadata = input.corpus.cases.flatMap((item) => item.metadata ? [item.metadata] : [])
  const causeIDs = new Set(input.pack.heuristics.map((heuristic) => heuristic.id))
  const playbookIDs = new Set(input.pack.playbooks.map((playbook) => playbook.id))
  const contradictionSignals = corpusContradictionSignals(input.pack, input.corpus)
  return [
    ...minimumCaseReasons(input.corpus, input.requirements),
    ...minimumContradictoryCaseReasons(input.pack, input.corpus, input.requirements),
    ...expectedCauses
      .filter((causeID) => !causeIDs.has(causeID))
      .map((causeID) => `model corpus expects unknown cause ${causeID}`),
    ...expectedPlaybooks
      .filter((playbookID) => !playbookIDs.has(playbookID))
      .map((playbookID) => `model corpus expects unknown playbook ${playbookID}`),
    ...(input.requirements.required_causes ?? [])
      .filter((causeID) => !expectedCauses.includes(causeID))
      .map((causeID) => `model corpus is missing expected cause coverage for ${causeID}`),
    ...(input.requirements.required_playbooks ?? [])
      .filter((playbookID) => !expectedPlaybooks.includes(playbookID))
      .map((playbookID) => `model corpus is missing expected playbook coverage for ${playbookID}`),
    ...(input.requirements.required_contradiction_signals ?? [])
      .filter((signalID) => !contradictionSignals.includes(signalID))
      .map((signalID) => `model corpus is missing contradiction signal coverage for ${signalID}`),
    ...coverageReasons("runtime", metadata.flatMap((item) => item.runtimes), input.requirements.required_runtimes),
    ...coverageReasons("framework", metadata.flatMap((item) => item.frameworks), input.requirements.required_frameworks),
    ...coverageReasons("platform", metadata.flatMap((item) => item.platforms), input.requirements.required_platforms),
    ...coverageReasons("app", metadata.flatMap((item) => item.apps), input.requirements.required_apps),
    ...coverageReasons("technique", metadata.flatMap((item) => item.techniques), input.requirements.required_techniques),
  ]
}

function minimumContradictoryCaseReasons(
  pack: KnowledgePack,
  corpus: ModelCorpus,
  requirements: ModelCorpusQualityRequirements,
) {
  if (requirements.minimum_contradictory_cases === undefined) return []
  const count = contradictoryCases(pack, corpus).length
  return count >= requirements.minimum_contradictory_cases
    ? []
    : [`model corpus requires at least ${requirements.minimum_contradictory_cases} contradictory-evidence cases`]
}

function corpusContradictionSignals(pack: KnowledgePack, corpus: ModelCorpus) {
  return unique(contradictoryCases(pack, corpus).flatMap((item) => item.signals))
}

function contradictoryCases(pack: KnowledgePack, corpus: ModelCorpus) {
  const heuristics = new Map(pack.heuristics.map((heuristic) => [heuristic.id, heuristic]))
  return corpus.cases.flatMap((item) => {
    const symptomIDs = new Set(item.evidence.symptoms.map((symptom) => symptom.id))
    const signals = item.expected_causes.flatMap((causeID) =>
      (heuristics.get(causeID)?.contradictions ?? [])
        .map((signal) => signal.id)
        .filter((signalID) => symptomIDs.has(signalID)),
    )
    return signals.length > 0 ? [{ id: item.id, signals }] : []
  })
}

export function requireModelCorpus(input: unknown): ModelCorpus {
  if (!isRecord(input)) throw new Error("model corpus must be an object")
  if (input.schema_version !== 1) throw new Error(`model corpus schema version ${String(input.schema_version)} is not supported`)
  if (!isString(input.id)) throw new Error("model corpus id must be a string")
  if (!isString(input.pack_id)) throw new Error("model corpus pack_id must be a string")
  if (!isString(input.pack_version)) throw new Error("model corpus pack_version must be a string")
  if (!Array.isArray(input.cases)) throw new Error("model corpus cases must be an array")
  return createModelCorpus({
    schema_version: input.schema_version,
    id: input.id,
    pack_id: input.pack_id,
    pack_version: input.pack_version,
    cases: input.cases.map(requireModelEvaluationCase),
  })
}

function requireModelEvaluationCase(input: unknown): ModelEvaluationCase {
  if (!isRecord(input)) throw new Error("model evaluation case must be an object")
  if (!isString(input.id)) throw new Error("model evaluation case id must be a string")
  if (!isEvidenceRecord(input.evidence)) throw new Error(`model evaluation case ${input.id} evidence is invalid`)
  if (!isStringArray(input.expected_causes)) throw new Error(`model evaluation case ${input.id} expected_causes must be strings`)
  if (!isStringArray(input.expected_playbooks)) throw new Error(`model evaluation case ${input.id} expected_playbooks must be strings`)
  if (typeof input.accepted !== "boolean") throw new Error(`model evaluation case ${input.id} accepted must be boolean`)
  return createModelEvaluationCase({
    id: input.id,
    evidence: input.evidence,
    expected_causes: input.expected_causes,
    expected_playbooks: input.expected_playbooks,
    accepted: input.accepted,
    ...(input.metadata !== undefined ? { metadata: requireModelEvaluationCaseMetadata(input.id, input.metadata) } : {}),
  })
}

function requireModelEvaluationCaseMetadata(id: string, input: unknown): NonNullable<ModelEvaluationCase["metadata"]> {
  if (!isRecord(input)) throw new Error(`model evaluation case ${id} metadata must be an object`)
  if (!isStringArray(input.runtimes)) throw new Error(`model evaluation case ${id} metadata runtimes must be strings`)
  if (!isStringArray(input.frameworks)) throw new Error(`model evaluation case ${id} metadata frameworks must be strings`)
  if (!isStringArray(input.platforms)) throw new Error(`model evaluation case ${id} metadata platforms must be strings`)
  if (!isStringArray(input.apps)) throw new Error(`model evaluation case ${id} metadata apps must be strings`)
  if (!isStringArray(input.techniques)) throw new Error(`model evaluation case ${id} metadata techniques must be strings`)
  return {
    runtimes: input.runtimes,
    frameworks: input.frameworks,
    platforms: input.platforms,
    apps: input.apps,
    techniques: input.techniques,
  }
}

function minimumCaseReasons(corpus: ModelCorpus, requirements: ModelCorpusQualityRequirements) {
  return [
    ...(corpus.cases.length >= (requirements.minimum_cases ?? 0)
      ? []
      : [`model corpus requires at least ${requirements.minimum_cases} cases`]),
    ...(requirements.require_accepted_and_rejected && !corpus.cases.some((item) => item.accepted)
      ? ["model corpus requires at least one accepted case"]
      : []),
    ...(requirements.require_accepted_and_rejected && !corpus.cases.some((item) => !item.accepted)
      ? ["model corpus requires at least one rejected or false-positive case"]
      : []),
  ]
}

function coverageReasons(label: string, covered: string[], required: string[] = []) {
  return required
    .filter((value) => !covered.includes(value))
    .map((value) => `model corpus is missing ${label} coverage for ${value}`)
}

function unique(values: string[]) {
  return [...new Set(values)]
}

function isEvidenceRecord(input: unknown): input is EvidenceRecord {
  return (
    isRecord(input) &&
    isString(input.finding_id) &&
    Array.isArray(input.measured_facts) &&
    Array.isArray(input.symptoms) &&
    Array.isArray(input.hypotheses) &&
    Array.isArray(input.repairs) &&
    isRecord(input.verification) &&
    isString(input.verification.workload) &&
    typeof input.verification.minimum_improvement_ratio === "number"
  )
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null
}

function isString(input: unknown): input is string {
  return typeof input === "string"
}

function isStringArray(input: unknown): input is string[] {
  return Array.isArray(input) && input.every(isString)
}
