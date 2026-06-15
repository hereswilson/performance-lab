import { reviewTelemetryForLearning } from "../Domain/governance.ts"
import {
  createKnowledgeBaseObservation,
  createQuarantinedTelemetryRecord,
  type KnowledgeBaseObservation,
  type KnowledgeBaseSource,
  type QuarantinedTelemetryRecord,
} from "../Domain/knowledge-base.ts"
import { isSafeTelemetryBundleID, type TelemetryBundle } from "../Domain/telemetry-bundle.ts"
import { validateTelemetryEnvelope } from "../Domain/telemetry.ts"

export type KnowledgeBaseStore = {
  appendObservation: (record: KnowledgeBaseObservation) => Promise<void>
  appendQuarantine: (record: QuarantinedTelemetryRecord) => Promise<void>
  readObservations: () => Promise<KnowledgeBaseObservation[]>
  readQuarantine: () => Promise<QuarantinedTelemetryRecord[]>
}

export type TelemetryIngestionResult = {
  status: "ingested"
  bundle_id: string
  accepted: number
  quarantined: number
  observation_ids: string[]
  quarantine_ids: string[]
}

type TelemetryIngestionRecord =
  | {
      kind: "observation"
      record: KnowledgeBaseObservation
    }
  | {
      kind: "quarantine"
      record: QuarantinedTelemetryRecord
    }

export async function ingestTelemetryBundle(input: {
  bundle: TelemetryBundle
  source: KnowledgeBaseSource
  store: KnowledgeBaseStore
  now?: () => Date
}): Promise<TelemetryIngestionResult> {
  const receivedAt = (input.now ?? (() => new Date()))().toISOString()
  const bundleReasons = validateBundleForIngestion(input.bundle)
  if (bundleReasons.length > 0) {
    const quarantine = createQuarantinedTelemetryRecord({
      bundle_id: input.bundle.id,
      source: input.source,
      received_at: receivedAt,
      reasons: bundleReasons,
    })
    await input.store.appendQuarantine(quarantine)
    return {
      status: "ingested",
      bundle_id: input.bundle.id,
      accepted: 0,
      quarantined: 1,
      observation_ids: [],
      quarantine_ids: [quarantine.id],
    }
  }

  const records = input.bundle.envelopes.flatMap((envelope): TelemetryIngestionRecord[] => {
    const reasons = [
      ...validateTelemetryEnvelope(envelope),
      ...reviewTelemetryForLearning({ envelope, consent: input.bundle.consent_record.consent }).reasons,
      ...(envelope.consent === input.bundle.consent_record.consent
        ? []
        : [`telemetry envelope ${envelope.id} consent does not match consent record`]),
      ...sourceTrustReasons(input.source),
      ...(envelope.metrics.length > 0 ? [] : ["telemetry envelope requires at least one metric for learning"]),
      ...(envelope.pack_id === input.bundle.consent_record.pack_id &&
      envelope.pack_version === input.bundle.consent_record.pack_version
        ? []
        : [`telemetry envelope ${envelope.id} does not match consent record pack identity`]),
    ]
    if (reasons.length > 0) {
      return [
        {
          kind: "quarantine" as const,
          record: createQuarantinedTelemetryRecord({
            bundle_id: input.bundle.id,
            envelope_id: envelope.id,
            source: input.source,
            received_at: receivedAt,
            reasons,
          }),
        },
      ]
    }
    return envelope.metrics.map((metric) => ({
      kind: "observation" as const,
      record: createKnowledgeBaseObservation({
        bundle: input.bundle,
        envelope,
        metric,
        source: input.source,
        received_at: receivedAt,
      }),
    }))
  })

  await records.reduce(async (previous, entry) => {
    await previous
    return entry.kind === "observation"
      ? input.store.appendObservation(entry.record)
      : input.store.appendQuarantine(entry.record)
  }, Promise.resolve())

  return {
    status: "ingested",
    bundle_id: input.bundle.id,
    accepted: records.filter((entry) => entry.kind === "observation").length,
    quarantined: records.filter((entry) => entry.kind === "quarantine").length,
    observation_ids: records.flatMap((entry) => (entry.kind === "observation" ? [entry.record.id] : [])),
    quarantine_ids: records.flatMap((entry) => (entry.kind === "quarantine" ? [entry.record.id] : [])),
  }
}

function validateBundleForIngestion(bundle: TelemetryBundle) {
  return [
    ...(bundle.schema_version === 1
      ? []
      : [`telemetry bundle schema version ${bundle.schema_version} is not supported`]),
    ...(bundle.id ? [] : ["telemetry bundle id is required"]),
    ...(bundle.id && !isSafeTelemetryBundleID(bundle.id) ? ["telemetry bundle id must be a safe file name"] : []),
    ...(bundle.envelopes.length > 0 ? [] : ["telemetry bundle requires at least one envelope"]),
    ...(bundle.consent_record.consent === "knowledge-pack-learning"
      ? []
      : ["knowledge-pack learning consent is required"]),
  ]
}

function sourceTrustReasons(source: KnowledgeBaseSource) {
  if (source.trust === "trusted-local" || source.trust === "trusted-team" || source.trust === "verified-github-pr")
    return []
  return ["knowledge base source must be trusted"]
}
