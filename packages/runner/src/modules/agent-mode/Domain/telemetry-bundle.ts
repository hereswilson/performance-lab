import { reviewTelemetryForExport, type TelemetryExportConsent } from "./governance.ts"
import { type TelemetryConsent, type TelemetryEnvelope } from "./telemetry.ts"

export type TelemetryConsentRecord = {
  schema_version: 1
  id: string
  time: string
  consent: TelemetryConsent
  sink_id: string
  pack_id: string
  pack_version: string
}

export type TelemetryBundle = {
  schema_version: 1
  id: string
  created_at: string
  sink: {
    id: string
    kind: string
  }
  consent_record: TelemetryConsentRecord
  envelopes: TelemetryEnvelope[]
}

export function createTelemetryBundle(input: {
  id: string
  created_at: string
  sink: TelemetryBundle["sink"]
  consent: TelemetryConsent
  envelopes: TelemetryEnvelope[]
}): TelemetryBundle {
  const first = input.envelopes[0]
  return {
    schema_version: 1,
    id: input.id,
    created_at: input.created_at,
    sink: input.sink,
    consent_record: {
      schema_version: 1,
      id: `consent-${input.id}`,
      time: input.created_at,
      consent: input.consent,
      sink_id: input.sink.id,
      pack_id: first?.pack_id ?? "",
      pack_version: first?.pack_version ?? "",
    },
    envelopes: input.envelopes,
  }
}

export function validateTelemetryBundle(bundle: TelemetryBundle): string[] {
  return [
    ...(bundle.schema_version === 1 ? [] : [`telemetry bundle schema version ${bundle.schema_version} is not supported`]),
    ...(bundle.id ? [] : ["telemetry bundle id is required"]),
    ...(bundle.id && !isSafeTelemetryBundleID(bundle.id) ? ["telemetry bundle id must be a safe file name"] : []),
    ...(bundle.envelopes.length > 0 ? [] : ["telemetry bundle requires at least one envelope"]),
    ...bundle.envelopes.flatMap((envelope) =>
      reviewTelemetryForExport({
        envelope,
        consent: bundle.consent_record.consent as TelemetryExportConsent,
      }).reasons,
    ),
    ...bundle.envelopes.flatMap((envelope) =>
      envelope.consent === bundle.consent_record.consent
        ? []
        : [`telemetry envelope ${envelope.id} consent does not match consent record`],
    ),
    ...bundle.envelopes.flatMap((envelope) =>
      envelope.pack_id === bundle.consent_record.pack_id && envelope.pack_version === bundle.consent_record.pack_version
        ? []
        : [`telemetry envelope ${envelope.id} does not match consent record pack identity`],
    ),
  ]
}

export function isSafeTelemetryBundleID(value: string) {
  return /^[a-zA-Z0-9_.-]+$/.test(value) && value !== "." && value !== ".."
}
