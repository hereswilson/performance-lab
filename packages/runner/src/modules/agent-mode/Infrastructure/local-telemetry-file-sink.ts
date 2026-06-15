import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { type TelemetrySink } from "../Application/telemetry-export.ts"
import { validateTelemetryBundle } from "../Domain/telemetry-bundle.ts"

export class LocalTelemetryFileSink implements TelemetrySink {
  readonly id = "local-file"
  readonly kind = "local-file"

  constructor(private readonly outputDir: string) {}

  async submit(bundle: Parameters<TelemetrySink["submit"]>[0]) {
    const validation = validateTelemetryBundle(bundle)
    if (validation.length > 0) throw new Error(`telemetry bundle validation failed: ${validation.join("; ")}`)
    await mkdir(this.outputDir, { recursive: true })
    await Bun.write(join(this.outputDir, `${bundle.id}.json`), `${JSON.stringify(bundle, null, 2)}\n`)
    await Bun.write(
      join(this.outputDir, `${bundle.id}.consent.json`),
      `${JSON.stringify(bundle.consent_record, null, 2)}\n`,
    )
    return {
      status: "submitted" as const,
      sink_id: this.id,
      location: join(this.outputDir, `${bundle.id}.json`),
    }
  }
}
