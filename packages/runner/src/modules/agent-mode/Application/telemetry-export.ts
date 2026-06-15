import {
  createTelemetryBundle,
  validateTelemetryBundle,
  type TelemetryBundle,
} from "../Domain/telemetry-bundle.ts"
import { reviewTelemetryForExport, type TelemetryExportConsent } from "../Domain/governance.ts"
import { type TelemetryEnvelope } from "../Domain/telemetry.ts"

export type TelemetrySink = {
  id: string
  kind: string
  submit: (bundle: TelemetryBundle) => Promise<TelemetrySinkResult>
}

export type TelemetrySinkResult = {
  status: "submitted"
  sink_id: string
  location: string
}

export type TelemetryExportResult =
  | TelemetrySinkResult
  | {
      status: "rejected"
      sink_id: string
      reasons: string[]
    }

export async function exportTelemetryBundle(input: {
  id: string
  consent: TelemetryExportConsent
  sink: TelemetrySink
  envelopes: TelemetryEnvelope[]
  now?: () => Date
}): Promise<TelemetryExportResult> {
  const policyReasons = input.envelopes.flatMap((envelope) =>
    reviewTelemetryForExport({ envelope, consent: input.consent }).reasons,
  )
  if (input.consent === "none" || policyReasons.length > 0) {
    return { status: "rejected", sink_id: input.sink.id, reasons: [...new Set(policyReasons)] }
  }

  const bundle = createTelemetryBundle({
    id: input.id,
    created_at: (input.now ?? (() => new Date()))().toISOString(),
    sink: { id: input.sink.id, kind: input.sink.kind },
    consent: input.consent,
    envelopes: input.envelopes,
  })
  const validation = validateTelemetryBundle(bundle)
  if (validation.length > 0) return { status: "rejected", sink_id: input.sink.id, reasons: validation }
  return input.sink.submit(bundle)
}
