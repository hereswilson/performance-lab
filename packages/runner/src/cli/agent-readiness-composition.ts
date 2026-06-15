import { LocalTelemetryFileSink } from "../modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts"

export function createLocalTelemetryFileSink(outputDir: string) {
  return new LocalTelemetryFileSink(outputDir)
}
