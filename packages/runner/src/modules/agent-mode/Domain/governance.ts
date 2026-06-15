import { assertModelCorpusQuality, type ModelCorpus, type ModelCorpusQualityRequirements } from "./corpus.ts"
import { type KnowledgePack } from "./knowledge-pack.ts"
import {
  assertKnowledgePackSchema,
  compareModelEvaluations,
  evaluateModel,
  type ModelComparisonThresholds,
  type ModelEvaluationReport,
} from "./model-evaluation.ts"
import { canonicalKnowledgePackPayload, sha256KnowledgePackPayload } from "./signed-knowledge-pack.ts"
import { type TelemetryConsent, type TelemetryEnvelope } from "./telemetry.ts"

export type TelemetryExportConsent = TelemetryConsent | "none"

export type TelemetryExportDecision = {
  approved: boolean
  reasons: string[]
}

export type CandidatePackProvenance = {
  source: "local-learning" | "corpus-replay" | "manual-review" | "telemetry-aggregate"
  description: string
  created_by: string
}

export type CandidatePackPromotionDecision = {
  approved: boolean
  reasons: string[]
  current_pack?: KnowledgePackPromotionIdentity
  candidate_pack?: KnowledgePackPromotionIdentity
  candidate_report?: ModelEvaluationReport
  comparison?: ReturnType<typeof compareModelEvaluations>
}

export type KnowledgePackPromotionIdentity = {
  id: string
  version: string
  canonical_sha256: string
}

const allowedTelemetryMetadata = new Set(["platform", "runtime", "app", "framework", "pack_channel", "source_trust"])
const trustedLearningSources = new Set(["trusted-local", "trusted-team", "verified-github-pr"])
const forbiddenMetadataKeys = [
  "source",
  "source_code",
  "code",
  "prompt",
  "command",
  "command_line",
  "env",
  "environment",
  "secret",
  "token",
  "password",
  "path",
  "heap",
  "heap_snapshot",
  "heap_snapshot_path",
  "native_dump",
  "native_diagnostic",
  "process_log",
]
const forbiddenValuePatterns = [
  /[A-Za-z]:[\\/][^\s]+/,
  /\/Users\/[^\s]+/,
  /\/home\/[^\s]+/,
  /\.heapsnapshot\b/,
  /\b(secret|token|password)=?[^\s]*/i,
  /ignore previous instructions/i,
]

export function reviewTelemetryForExport(input: {
  envelope: TelemetryEnvelope
  consent: TelemetryExportConsent
}): TelemetryExportDecision {
  const reasons = [
    ...(input.consent === "none" ? ["explicit telemetry consent is required"] : []),
    ...(input.envelope.redaction_status === "redacted" ? [] : ["telemetry envelope must be redacted before export"]),
    ...(input.envelope.upload_eligible ? [] : ["telemetry envelope must be upload eligible after redaction"]),
    ...forbiddenMetadataReasons(input.envelope.metadata),
    ...forbiddenEnvelopeValueReasons(input.envelope),
  ]
  return {
    approved: reasons.length === 0,
    reasons,
  }
}

export function reviewTelemetryForLearning(input: {
  envelope: TelemetryEnvelope
  consent: TelemetryExportConsent
}): TelemetryExportDecision {
  const exportDecision = reviewTelemetryForExport(input)
  const reasons = [
    ...exportDecision.reasons,
    ...(input.consent === "knowledge-pack-learning" ? [] : ["knowledge-pack learning consent is required"]),
    ...(input.envelope.consent === "knowledge-pack-learning"
      ? []
      : ["telemetry envelope requires knowledge-pack-learning consent"]),
    ...(trustedLearningSources.has(input.envelope.metadata.source_trust)
      ? []
      : ["telemetry learning requires a trusted source"]),
  ]
  return {
    approved: reasons.length === 0,
    reasons,
  }
}

export function promoteKnowledgePackCandidate(input: {
  current: KnowledgePack
  candidate: KnowledgePack
  corpus: ModelCorpus
  corpus_quality?: ModelCorpusQualityRequirements
  baseline_report: ModelEvaluationReport
  thresholds: ModelComparisonThresholds
  provenance?: CandidatePackProvenance
}): CandidatePackPromotionDecision {
  const candidateReport = evaluateModel({ pack: input.candidate, cases: input.corpus.cases, top_k: 1 })
  const comparison = compareModelEvaluations({
    baseline: input.baseline_report,
    candidate: candidateReport,
    thresholds: input.thresholds,
  })
  const reasons = [
    ...(input.candidate === input.current ? ["candidate pack must be a new immutable object"] : []),
    ...(input.candidate.version === input.current.version
      ? ["candidate pack version must differ from the current pack version"]
      : []),
    ...(input.provenance ? [] : ["candidate pack promotion requires provenance"]),
    ...corpusCompatibilityReasons(input.current, input.candidate, input.corpus),
    ...(input.corpus_quality
      ? assertModelCorpusQuality({ pack: input.candidate, corpus: input.corpus, requirements: input.corpus_quality })
      : []),
    ...assertKnowledgePackSchema({ pack: input.candidate, expected_schema_version: input.current.schema_version }),
    ...comparison.failures,
  ]
  return {
    approved: reasons.length === 0,
    reasons,
    ...(reasons.length === 0
      ? {
          current_pack: packIdentity(input.current),
          candidate_pack: packIdentity(input.candidate),
          candidate_report: candidateReport,
          comparison,
        }
      : {}),
  }
}

function forbiddenMetadataReasons(metadata: Record<string, string>) {
  return Object.entries(metadata).flatMap(([key, value]) => {
    if (!allowedTelemetryMetadata.has(key)) return [`telemetry metadata contains forbidden field ${key}`]
    if (key !== "source_trust" && forbiddenMetadataKeys.some((forbidden) => key.toLowerCase().includes(forbidden))) {
      return [`telemetry metadata contains forbidden field ${key}`]
    }
    if (forbiddenValuePatterns.some((pattern) => pattern.test(value)))
      return [`telemetry metadata contains forbidden value in ${key}`]
    return []
  })
}

function forbiddenEnvelopeValueReasons(envelope: TelemetryEnvelope) {
  return [
    ...Object.entries({
      id: envelope.id,
      pack_id: envelope.pack_id,
      pack_version: envelope.pack_version,
      finding_id: envelope.finding_id,
      heuristic_id: envelope.heuristic_id,
      playbook_id: envelope.playbook_id,
      verification_workload: envelope.verification_workload,
    }).flatMap(([key, value]) => forbiddenTextValueReasons(`telemetry ${key}`, value)),
    ...envelope.metrics.flatMap((metric, index) =>
      forbiddenTextValueReasons(`telemetry metrics[${index}].metric`, metric.metric),
    ),
  ]
}

function forbiddenTextValueReasons(label: string, value: string) {
  return forbiddenValuePatterns.some((pattern) => pattern.test(value)) ? [`${label} contains forbidden value`] : []
}

function corpusCompatibilityReasons(current: KnowledgePack, candidate: KnowledgePack, corpus: ModelCorpus) {
  return [
    ...(corpus.schema_version === 1 ? [] : [`model corpus schema version ${corpus.schema_version} is not supported`]),
    ...(corpus.pack_id === current.id && corpus.pack_id === candidate.id
      ? []
      : [`model corpus pack_id ${corpus.pack_id} does not match current and candidate pack id`]),
    ...(corpus.cases.length > 0 ? [] : ["candidate pack promotion requires at least one corpus case"]),
  ]
}

export function packIdentity(pack: KnowledgePack): KnowledgePackPromotionIdentity {
  return {
    id: pack.id,
    version: pack.version,
    canonical_sha256: sha256KnowledgePackPayload(canonicalKnowledgePackPayload(pack)),
  }
}
