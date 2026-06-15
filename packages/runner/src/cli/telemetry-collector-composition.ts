import { LocalKnowledgeBaseStore } from "../modules/agent-mode/Infrastructure/local-knowledge-base-store.ts"
import { startTelemetryCollectorHttpServer } from "../modules/agent-mode/Infrastructure/telemetry-collector-http-server.ts"

export function startTelemetryCollectorFromCli(input: {
  storage_root: string
  hostname: string
  port: number
  token: string
  source_id: string
  rate_limit: number
  rate_window_ms: number
  max_body_bytes: number
}) {
  return startTelemetryCollectorHttpServer({
    hostname: input.hostname,
    port: input.port,
    store: new LocalKnowledgeBaseStore(input.storage_root),
    auth: {
      mode: "bearer",
      tokens: {
        [input.token]: { id: input.source_id, kind: "team", trust: "trusted-team" },
      },
    },
    rate_limit: {
      max_requests: input.rate_limit,
      window_ms: input.rate_window_ms,
    },
    max_body_bytes: input.max_body_bytes,
  })
}
