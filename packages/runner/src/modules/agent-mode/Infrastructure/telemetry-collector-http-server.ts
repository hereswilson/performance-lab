import {
  createTelemetryCollectorService,
  type TelemetryCollectorAuthPolicy,
  type TelemetryCollectorRateLimitPolicy,
} from "../Application/telemetry-collector.ts"
import { type KnowledgeBaseStore } from "../Application/telemetry-ingestion.ts"

export type TelemetryCollectorHttpServerConfig = {
  hostname: string
  port: number
  store: KnowledgeBaseStore
  auth: TelemetryCollectorAuthPolicy
  rate_limit: TelemetryCollectorRateLimitPolicy
  max_body_bytes?: number
  now?: () => Date
}

export type TelemetryCollectorHttpServer = {
  url: URL
  stop: (closeActiveConnections?: boolean) => void
}

type TelemetryCollectorServe = (input: {
  hostname: string
  port: number
  fetch: (request: Request) => Response | Promise<Response>
}) => TelemetryCollectorHttpServer

export function startTelemetryCollectorHttpServer(input: TelemetryCollectorHttpServerConfig): TelemetryCollectorHttpServer {
  const violations = validateTelemetryCollectorHttpServerConfig(input)
  if (violations.length > 0) throw new Error(`telemetry collector config invalid: ${violations.join("; ")}`)

  const collector = createTelemetryCollectorService({
    store: input.store,
    auth: input.auth,
    rate_limit: input.rate_limit,
    ...(input.max_body_bytes !== undefined ? { max_body_bytes: input.max_body_bytes } : {}),
    ...(input.now ? { now: input.now } : {}),
  })

  const serve = Bun.serve as unknown as TelemetryCollectorServe
  return serve({
    hostname: input.hostname,
    port: input.port,
    fetch: async (request) => {
      const url = new URL(request.url)
      if (request.method === "GET" && (url.pathname === "/healthz" || url.pathname === "/readyz")) {
        return Response.json({
          status: "ok",
          service: "performance-lab-telemetry-collector",
        })
      }
      const response = await collector.handle({
        method: request.method,
        path: url.pathname,
        headers: headersToRecord(request.headers),
        body: await request.text(),
      })
      return new Response(response.body, {
        status: response.status,
        headers: response.headers,
      })
    },
  })
}

export function validateTelemetryCollectorHttpServerConfig(input: TelemetryCollectorHttpServerConfig) {
  return [
    ...(isLoopbackHost(input.hostname) ? [] : ["telemetry collector hostname must be loopback"]),
    ...(input.auth.mode === "bearer" && Object.keys(input.auth.tokens).length > 0
      ? []
      : ["telemetry collector requires bearer auth before ingestion"]),
    ...(input.rate_limit.max_requests > 0 ? [] : ["telemetry collector rate limit max_requests must be positive"]),
    ...(input.rate_limit.window_ms > 0 ? [] : ["telemetry collector rate limit window_ms must be positive"]),
    ...(input.max_body_bytes === undefined || input.max_body_bytes > 0
      ? []
      : ["telemetry collector max_body_bytes must be positive"]),
  ]
}

function headersToRecord(headers: Headers): Record<string, string> {
  return Object.fromEntries(headers.entries())
}

function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]"
}
