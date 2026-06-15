import { type KnowledgeBaseSource } from "../Domain/knowledge-base.ts"
import { validateTelemetryBundle, type TelemetryBundle } from "../Domain/telemetry-bundle.ts"
import { ingestTelemetryBundle, type KnowledgeBaseStore } from "./telemetry-ingestion.ts"

export type TelemetryCollectorRequest = {
  method: string
  path: string
  headers: Record<string, string | undefined>
  body: string
}

export type TelemetryCollectorResponse = {
  status: number
  headers: Record<string, string>
  body: string
}

export type TelemetryCollectorService = {
  handle: (request: TelemetryCollectorRequest) => Promise<TelemetryCollectorResponse>
}

export type TelemetryCollectorAuthPolicy =
  | { mode: "none" }
  | {
      mode: "bearer"
      tokens: Record<string, KnowledgeBaseSource>
    }

export type TelemetryCollectorRateLimitPolicy = {
  max_requests: number
  window_ms: number
}

export function createTelemetryCollectorService(input: {
  store: KnowledgeBaseStore
  source_for_request?: (request: TelemetryCollectorRequest) => KnowledgeBaseSource
  now?: () => Date
  max_body_bytes?: number
  auth?: TelemetryCollectorAuthPolicy
  rate_limit?: TelemetryCollectorRateLimitPolicy
}): TelemetryCollectorService {
  const requestCounts = new Map<string, { window_started_ms: number; count: number }>()
  return {
    handle: async (request) => {
      if (request.method !== "POST") return json(405, { error: "telemetry collector only accepts POST" })
      if (request.path !== "/v1/bundles") return json(404, { error: "telemetry collector route was not found" })
      const authorized = authorizeCollectorRequest(request, input.auth)
      if (!authorized.ok) return json(authorized.status, { error: authorized.error })
      const source = authorized.source ?? (input.source_for_request ?? anonymousHostedSource)(request)
      if (input.rate_limit && rateLimitExceeded(requestCounts, source.id, nowMs(input.now), input.rate_limit)) {
        return json(429, { error: "telemetry collector rate limit exceeded" })
      }
      if (!contentType(request.headers).startsWith("application/json")) {
        return json(415, { error: "telemetry collector requires application/json" })
      }
      if (new TextEncoder().encode(request.body).length > (input.max_body_bytes ?? 1_000_000)) {
        return json(413, { error: "telemetry bundle body exceeds collector limit" })
      }

      const bundle = parseTelemetryBundle(request.body)
      if (!bundle.ok) return json(400, { error: bundle.error })

      const validation = validateTelemetryBundle(bundle.value)
      if (validation.length > 0) return json(400, { error: `telemetry bundle validation failed: ${validation.join("; ")}` })

      return json(
        202,
        await ingestTelemetryBundle({
          bundle: bundle.value,
          source,
          store: input.store,
          ...(input.now ? { now: input.now } : {}),
        }),
      )
    },
  }
}

export function createTelemetryCollectorDeploymentPlan() {
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "telemetry-collector-deployment-plan",
    deployment_modes: ["hosted", "self-hosted"],
    default_network_policy: "https-or-loopback-http-only",
    auth: {
      required: true,
      supported: ["bearer-token"],
      source_mapping: "token-to-knowledge-base-source",
    },
    rate_limit: {
      required: true,
      default_window_ms: 60_000,
      default_max_requests: 60,
      key: "authorized-source-id",
    },
    storage_operations: [
      "initialize-append-only-knowledge-base",
      "backup-observations-and-quarantine",
      "restore-from-backup",
      "rotate-quarantine-log",
      "compact-trusted-observations",
    ],
    runbook_steps: [
      "provision-storage",
      "configure-auth-token-map",
      "set-rate-limit-policy",
      "run-local-json-smoke",
      "review-quarantine-before-promotion",
      "backup-before-upgrade",
    ],
    safety: {
      telemetry_default: "off",
      accepts_only_redacted_bundles: true,
      autonomous_repair_enabled: false,
    },
  }
}

function authorizeCollectorRequest(
  request: TelemetryCollectorRequest,
  policy: TelemetryCollectorAuthPolicy | undefined,
):
  | { ok: true; source?: KnowledgeBaseSource }
  | { ok: false; status: 401 | 403; error: string } {
  if (!policy || policy.mode === "none") return { ok: true }
  const authorization = headerValue(request.headers, "authorization")
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return { ok: false, status: 401, error: "telemetry collector requires bearer authorization" }
  const source = policy.tokens[token]
  if (!source) return { ok: false, status: 403, error: "telemetry collector token is not authorized" }
  return { ok: true, source }
}

function rateLimitExceeded(
  requestCounts: Map<string, { window_started_ms: number; count: number }>,
  key: string,
  now: number,
  policy: TelemetryCollectorRateLimitPolicy,
) {
  const current = requestCounts.get(key)
  if (!current || now - current.window_started_ms >= policy.window_ms) {
    requestCounts.set(key, { window_started_ms: now, count: 1 })
    return false
  }
  if (current.count >= policy.max_requests) return true
  current.count += 1
  return false
}

function nowMs(now: (() => Date) | undefined) {
  return (now ? now() : new Date()).getTime()
}

function parseTelemetryBundle(body: string): { ok: true; value: TelemetryBundle } | { ok: false; error: string } {
  try {
    const value = JSON.parse(body)
    const shapeError = telemetryBundleShapeError(value)
    if (shapeError) return { ok: false, error: shapeError }
    return { ok: true, value }
  } catch {
    return { ok: false, error: "telemetry bundle body must be valid JSON" }
  }
}

function telemetryBundleShapeError(value: unknown) {
  if (!isRecord(value)) return "telemetry bundle body must be an object"
  if (!Array.isArray(value.envelopes)) return "telemetry bundle envelopes must be an array"
  if (!isRecord(value.consent_record)) return "telemetry bundle consent_record must be an object"
  if (!isRecord(value.sink)) return "telemetry bundle sink must be an object"
  return undefined
}

function contentType(headers: Record<string, string | undefined>) {
  return headerValue(headers, "content-type").toLowerCase()
}

function headerValue(headers: Record<string, string | undefined>, name: string) {
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1] ?? ""
}

function anonymousHostedSource(): KnowledgeBaseSource {
  return {
    id: "anonymous",
    kind: "hosted",
    trust: "anonymous",
  }
}

function json(status: number, body: unknown): TelemetryCollectorResponse {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
