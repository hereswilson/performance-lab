#!/usr/bin/env bun
import { createTelemetryCollectorDeploymentPlan } from "../modules/agent-mode/Application/telemetry-collector.ts"
import { startTelemetryCollectorFromCli } from "./telemetry-collector-composition.ts"

export async function runTelemetryCollectorCli(argv: string[], log: (message: string) => void = console.log) {
  if (argv.includes("--describe")) {
    log(JSON.stringify(createTelemetryCollectorDeploymentPlan(), null, 2))
    return
  }

  const storageRoot = readOption(argv, "--storage-root")
  const token = readOption(argv, "--token") ?? process.env.PERFORMANCE_LAB_TELEMETRY_COLLECTOR_TOKEN
  const sourceId = readOption(argv, "--source-id") ?? "hosted-collector"
  if (!storageRoot) throw new Error("missing --storage-root")
  if (!token) throw new Error("missing --token or PERFORMANCE_LAB_TELEMETRY_COLLECTOR_TOKEN")

  const server = startTelemetryCollectorFromCli({
    storage_root: storageRoot,
    hostname: readOption(argv, "--host") ?? "127.0.0.1",
    port: Number(readOption(argv, "--port") ?? 4318),
    token,
    source_id: sourceId,
    rate_limit: Number(readOption(argv, "--rate-limit") ?? 60),
    rate_window_ms: Number(readOption(argv, "--rate-window-ms") ?? 60_000),
    max_body_bytes: Number(readOption(argv, "--max-body-bytes") ?? 1_000_000),
  })

  log(
    JSON.stringify({
      status: "started",
      service: "performance-lab-telemetry-collector",
      url: server.url.toString(),
    }),
  )
  await waitForShutdown(server)
}

if (import.meta.main) await runTelemetryCollectorCli(Bun.argv.slice(2))

function readOption(argv: string[], name: string) {
  const index = argv.indexOf(name)
  return index === -1 ? undefined : argv[index + 1]
}

async function waitForShutdown(server: ReturnType<typeof startTelemetryCollectorFromCli>) {
  await new Promise<void>((resolve) => {
    const stop = () => {
      server.stop(true)
      resolve()
    }
    process.once("SIGINT", stop)
    process.once("SIGTERM", stop)
  })
}
