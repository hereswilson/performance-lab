import {
  type AgentAdapterIdentity,
  type AgentAdapterSupportLevel,
  type AgentAdapterSupportRecord,
} from "../../../contracts/index.ts"

export type AgentProviderAdapterSmokeStatus = "passed" | "failed" | "skipped"
export type AgentProviderAdapterSmokeMode = "success" | "failure-mode"
export type AgentProviderAdapterTranscriptPolicy = "redacted-local-only" | "unredacted"
export type AgentProviderAdapterSupportLevel = "blocked" | "experimental" | "supported"
export type AgentProviderAdapterConformanceReport = {
  status: "pass" | "fail"
  support_level: AgentAdapterSupportLevel
  results: unknown[]
}

export type AgentProviderAdapterSmokeTest = {
  name: string
  mode: AgentProviderAdapterSmokeMode
  status: AgentProviderAdapterSmokeStatus
  evidence_ref: string
}

export type AgentProviderAdapterSupportRecord = AgentAdapterSupportRecord & {
  adapter: AgentAdapterIdentity
  conformance: AgentProviderAdapterConformanceReport
  smoke_tests: AgentProviderAdapterSmokeTest[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  support_reasons: string[]
}

export type AgentProviderAdapterSupportCatalog = {
  schema_version: 1
  generated_at: string
  adapters: AgentProviderAdapterSupportRecord[]
  supported_real_provider_adapters: string[]
}

export type AgentProviderAdapterReviewRecord = {
  schema_version: 1
  attempt_id: string
  decision: "accept" | "reject"
  reviewer: string
  time: string
  reasons: string[]
}

export function createProviderAdapterSupportRecord(input: {
  adapter: AgentAdapterIdentity
  conformance: AgentProviderAdapterConformanceReport
  smoke_tests: AgentProviderAdapterSmokeTest[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  known_limitations: string[]
}): AgentProviderAdapterSupportRecord {
  const blockingReasons = blockingSupportReasons(input)
  const supportLevel = supportLevelFor(input, blockingReasons)
  return {
    kind: input.adapter.kind,
    surface: input.adapter.surface,
    adapter: input.adapter,
    support_level: supportLevel,
    autonomous_repair: false,
    conformance_status: input.conformance.status === "pass" ? "pass" : "fail",
    conformance: input.conformance,
    smoke_tests: input.smoke_tests,
    transcript_policy: input.transcript_policy,
    limitations: input.known_limitations,
    support_reasons: supportReasonsFor(input, supportLevel, blockingReasons),
  }
}

export function createProviderAdapterSupportCatalog(input: {
  adapters: AgentProviderAdapterSupportRecord[]
  generated_at?: string | Date
}): AgentProviderAdapterSupportCatalog {
  return {
    schema_version: 1,
    generated_at: timestamp(input.generated_at),
    adapters: input.adapters,
    supported_real_provider_adapters: supportedRealProviderAdapters(input.adapters),
  }
}

export function createAcceptedProviderAdapterReviewRecords(input: {
  attempt_ids: string[]
  reviewer: string
  reason: string
  time?: string | Date
}): AgentProviderAdapterReviewRecord[] {
  const time = timestamp(input.time)
  return input.attempt_ids.map((attemptId) => ({
    schema_version: 1,
    attempt_id: attemptId,
    decision: "accept" as const,
    reviewer: input.reviewer,
    time,
    reasons: [input.reason],
  }))
}

export function supportedRealProviderAdapters(records: AgentProviderAdapterSupportRecord[]): string[] {
  return supportedRealProviderAdapterIds(
    records.filter(isSupportedRealProviderAdapterRecord).map((record) => record.adapter.id),
  )
}

export function supportedRealProviderAdapterIds(ids: string[]): string[] {
  const reserved = reservedInterfaceAdapterIds()
  if (ids.some((id) => reserved.has(id))) return []
  return ids
}

function reservedInterfaceAdapterIds() {
  return new Set([
    "local-json-tool-gateway",
    "local-mcp-stdio-server",
    "performance-lab-mcp-server",
    "cloudflare-code-mode-mcp",
    "tanstack-code-mode-skills",
    "blended-mcp-code-mode-skills",
    "direct-mcp",
    "mcp-shadow",
    "code-mode",
    "code-mode-skills-shadow",
    "hybrid",
  ])
}

function isSupportedRealProviderAdapterRecord(record: AgentProviderAdapterSupportRecord) {
  return (
    isAdapterIdentity(record.adapter) &&
    record.support_level === "supported" &&
    record.conformance?.status === "pass" &&
    record.transcript_policy === "redacted-local-only" &&
    Array.isArray(record.limitations) &&
    record.limitations.length > 0 &&
    hasRequiredPassedSmokeEvidence(record.smoke_tests)
  )
}

function isAdapterIdentity(value: unknown): value is AgentAdapterIdentity {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { kind?: unknown }).kind === "string" &&
    typeof (value as { name?: unknown }).name === "string" &&
    ((value as { version?: unknown }).version === undefined || typeof (value as { version?: unknown }).version === "string") &&
    ((value as { surface?: unknown }).surface === undefined || typeof (value as { surface?: unknown }).surface === "string")
  )
}

function supportLevelFor(
  input: {
    conformance: AgentProviderAdapterConformanceReport
    smoke_tests: AgentProviderAdapterSmokeTest[]
    transcript_policy: AgentProviderAdapterTranscriptPolicy
    known_limitations: string[]
  },
  blockingReasons: string[],
): AgentProviderAdapterSupportLevel {
  if (blockingReasons.length > 0) return "blocked"
  if (input.smoke_tests.length === 0) return "experimental"
  if (!hasRequiredPassedSmokeEvidence(input.smoke_tests)) return "experimental"
  return "supported"
}

function supportReasonsFor(
  input: {
    smoke_tests: AgentProviderAdapterSmokeTest[]
  },
  supportLevel: AgentProviderAdapterSupportLevel,
  blockingReasons: string[],
) {
  if (supportLevel === "blocked") return blockingReasons
  if (supportLevel === "experimental" && input.smoke_tests.length === 0) {
    return ["adapter passes conformance but has no real smoke evidence"]
  }
  if (supportLevel === "experimental") return ["adapter needs passed success and failure-mode smoke evidence"]
  return ["adapter passes conformance and real smoke gates"]
}

function blockingSupportReasons(input: {
  conformance: AgentProviderAdapterConformanceReport
  smoke_tests: AgentProviderAdapterSmokeTest[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  known_limitations: string[]
}) {
  const reasons: string[] = []
  if (input.conformance.status !== "pass") reasons.push("adapter conformance did not pass")
  if (input.conformance.status === "pass" && !hasBackedConformanceEvidence(input.conformance)) {
    reasons.push("adapter conformance evidence is not artifact-backed")
  }
  if (input.transcript_policy !== "redacted-local-only") {
    reasons.push("adapter transcript policy is not local redacted")
  }
  if (input.smoke_tests.some((test) => test.status === "failed")) reasons.push("adapter real smoke evidence failed")
  if (input.known_limitations.length === 0) reasons.push("adapter must document known limitations")
  return reasons
}

function hasBackedConformanceEvidence(conformance: AgentProviderAdapterConformanceReport) {
  return conformance.results.some(
    (result) =>
      typeof result === "object" &&
      result !== null &&
      !Array.isArray(result) &&
      (result as { status?: unknown }).status === "pass" &&
      typeof (result as { evidence_ref?: unknown }).evidence_ref === "string" &&
      ((result as { evidence_ref?: string }).evidence_ref ?? "").length > 0,
  )
}

function hasRequiredPassedSmokeEvidence(smokeTests: AgentProviderAdapterSmokeTest[]) {
  return ["success", "failure-mode"].every((mode) =>
    smokeTests.some((test) => test.mode === mode && test.status === "passed" && test.evidence_ref.length > 0),
  )
}

function timestamp(value: string | Date | undefined) {
  if (value instanceof Date) return value.toISOString()
  return value ?? new Date().toISOString()
}
