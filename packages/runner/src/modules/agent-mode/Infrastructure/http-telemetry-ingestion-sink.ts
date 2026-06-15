import { type TelemetrySink } from "../Application/telemetry-export.ts"
import { validateTelemetryBundle, type TelemetryBundle } from "../Domain/telemetry-bundle.ts"

export type HttpTelemetryIngestionFetch = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "ok" | "status" | "text">>

export class HttpTelemetryIngestionSink implements TelemetrySink {
  readonly id = "http-ingestion"
  readonly kind = "http-ingestion"

  constructor(
    private readonly input: {
      endpoint: string
      bearer_token?: string
      fetch?: HttpTelemetryIngestionFetch
    },
  ) {}

  async submit(bundle: TelemetryBundle) {
    const validation = validateTelemetryBundle(bundle)
    if (validation.length > 0) throw new Error(`telemetry bundle validation failed: ${validation.join("; ")}`)
    assertSafeEndpoint(this.input.endpoint)

    const response = await (this.input.fetch ?? fetch)(this.input.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.input.bearer_token ? { authorization: `Bearer ${this.input.bearer_token}` } : {}),
      },
      body: JSON.stringify(bundle),
    })
    if (!response.ok) throw new Error(`telemetry ingestion endpoint rejected bundle with status ${response.status}`)
    return {
      status: "submitted" as const,
      sink_id: this.id,
      location: this.input.endpoint,
    }
  }
}

function assertSafeEndpoint(endpoint: string) {
  const url = new URL(endpoint)
  if (url.protocol === "https:") return
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return
  throw new Error("telemetry ingestion endpoint must use https or loopback http")
}

function isLoopbackHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]"
}
