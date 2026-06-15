export type TelemetryConsent = "diagnostic-outcomes" | "knowledge-pack-learning"

export type TelemetryEnvelope = {
  id: string
  time: string
  consent: TelemetryConsent
  pack_id: string
  pack_version: string
  finding_id: string
  heuristic_id: string
  playbook_id: string
  verification_workload: string
  outcome: "accepted" | "rejected" | "inconclusive"
  metrics: Array<{ metric: string; before?: number; after?: number }>
  metadata: Record<string, string>
  redaction_status: "raw" | "redacted"
  upload_eligible: boolean
}

export function createTelemetryEnvelope(input: Omit<TelemetryEnvelope, "redaction_status" | "upload_eligible">): TelemetryEnvelope {
  return {
    ...input,
    redaction_status: "raw",
    upload_eligible: false,
  }
}

export function redactTelemetryEnvelope(envelope: TelemetryEnvelope): TelemetryEnvelope {
  return {
    ...envelope,
    metadata: Object.fromEntries(
      ["platform", "runtime", "app", "framework", "pack_channel", "source_trust"]
        .map((key) => [key, envelope.metadata[key]] as const)
        .filter((entry): entry is readonly [string, string] => typeof entry[1] === "string"),
    ),
    redaction_status: "redacted",
    upload_eligible: envelope.consent === "diagnostic-outcomes" || envelope.consent === "knowledge-pack-learning",
  }
}

export function validateTelemetryEnvelope(value: unknown): string[] {
  if (!isRecord(value)) return ["telemetry envelope must be an object"]
  return [
    ...requiredString(value, "id"),
    ...requiredString(value, "time"),
    ...oneOf(value.consent, "consent", ["diagnostic-outcomes", "knowledge-pack-learning"]),
    ...requiredString(value, "pack_id"),
    ...requiredString(value, "pack_version"),
    ...requiredString(value, "finding_id"),
    ...requiredString(value, "heuristic_id"),
    ...requiredString(value, "playbook_id"),
    ...requiredString(value, "verification_workload"),
    ...oneOf(value.outcome, "outcome", ["accepted", "rejected", "inconclusive"]),
    ...requiredArray(value, "metrics"),
    ...requiredRecord(value, "metadata"),
    ...validateMetrics(value.metrics),
    ...validateMetadata(value.metadata),
    ...oneOf(value.redaction_status, "redaction_status", ["raw", "redacted"]),
    ...(typeof value.upload_eligible === "boolean" ? [] : ["upload_eligible must be a boolean"]),
  ]
}

export function parseTelemetryEnvelope(value: unknown): TelemetryEnvelope {
  const violations = validateTelemetryEnvelope(value)
  if (violations.length > 0) throw new Error(`invalid telemetry envelope: ${violations.join("; ")}`)
  return value as TelemetryEnvelope
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: Record<string, unknown>, key: string) {
  return typeof value[key] === "string" && value[key].length > 0 ? [] : [`${key} is required`]
}

function requiredArray(value: Record<string, unknown>, key: string) {
  return Array.isArray(value[key]) ? [] : [`${key} must be an array`]
}

function requiredRecord(value: Record<string, unknown>, key: string) {
  return isRecord(value[key]) ? [] : [`${key} must be an object`]
}

function oneOf(value: unknown, key: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${key} must be one of ${options.join(", ")}`]
}

function validateMetrics(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.flatMap((metric, index) => {
    const path = `metrics[${index}]`
    if (!isRecord(metric)) return [`${path} must be an object`]
    return [
      ...(typeof metric.metric === "string" && metric.metric.length > 0 ? [] : [`${path}.metric is required`]),
      ...optionalNumber(metric.before, `${path}.before`),
      ...optionalNumber(metric.after, `${path}.after`),
    ]
  })
}

function validateMetadata(value: unknown) {
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, metadataValue]) =>
    typeof metadataValue === "string" ? [] : [`metadata.${key} must be a string`],
  )
}

function optionalNumber(value: unknown, key: string) {
  if (value === undefined) return []
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${key} must be a number`]
}
