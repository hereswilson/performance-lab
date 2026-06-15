import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { Effect } from "effect"
import { type HarnessConfig } from "../../../core/config.ts"
import { type OpencodeDriver, type ProcessRunner } from "../../../core/ports.ts"
import { resolveTargetEnv } from "../../../core/target-env.ts"
import {
  abortSignalEffect,
  pollUntilEffect,
} from "../../../infrastructure/effect-async.ts"

export function createLocalOpencodeDriver(config: HarnessConfig, processRunner: ProcessRunner): OpencodeDriver {
  return {
    startServe: async (input) => {
      const harnessToken = randomUUID()
      const targetEnv = resolveTargetEnv({
        config,
        source_env: Bun.env,
        harness_env: {
          OPENCODE_DISABLE_CLAUDE_CODE: "1",
          OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
          OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
          OPENCODE_MEMORY_HARNESS: "1",
          OPENCODE_MEMORY_HARNESS_TOKEN: harnessToken,
          ...(config.snapshot_mode === "never" ? {} : { OPENCODE_AUTO_HEAP_SNAPSHOT: "1" }),
          ...(config.snapshot_mode !== "never"
            ? {
                OPENCODE_MEMORY_HARNESS_SNAPSHOT_DIR: join(input.output_dir, "heap-snapshots"),
              }
            : {}),
        },
      })
      const proc = processRunner.start(
        config.opencode_command,
        [...config.opencode_args, "serve", "--hostname", "127.0.0.1", "--port", String(input.port)],
        {
          cwd: process.cwd(),
          log_dir: join(input.output_dir, "process-logs"),
          log_name: "opencode-serve",
          env: targetEnv.env,
          inherit_env: targetEnv.inherit_env,
        },
      )
      try {
        await waitForServer(input.port, serveStartWaitOptions(config))
      } catch (error) {
        await proc.stop().catch(() => undefined)
        throw error
      }
      return {
        ...proc,
        snapshot_url:
          config.snapshot_mode === "on-threshold"
            ? `http://127.0.0.1:${input.port}/__memory-harness/snapshot?token=${encodeURIComponent(harnessToken)}`
            : undefined,
        file_probe_url: `http://127.0.0.1:${input.port}/__memory-harness/file-content?token=${encodeURIComponent(harnessToken)}`,
        typed_file_probe_url: `http://127.0.0.1:${input.port}/__memory-harness/file-content-typed?token=${encodeURIComponent(harnessToken)}`,
        typed_raw_file_probe_url: `http://127.0.0.1:${input.port}/__memory-harness/file-content-typed-raw?token=${encodeURIComponent(harnessToken)}`,
        production_file_probe_url: `http://127.0.0.1:${input.port}/__memory-harness/file-content-production?token=${encodeURIComponent(harnessToken)}`,
        production_raw_file_probe_url: `http://127.0.0.1:${input.port}/__memory-harness/file-content-production-raw?token=${encodeURIComponent(harnessToken)}`,
        gc_url: `http://127.0.0.1:${input.port}/__memory-harness/gc?token=${encodeURIComponent(harnessToken)}`,
      }
    },
  }
}

export function serveStartWaitOptions(config: HarnessConfig) {
  return { deadline_ms: config.serve_start_timeout_ms }
}

export type ServeStartWaitOptions = {
  deadline_ms?: number
  interval_ms?: number
  probe_timeout_ms?: number
  signal?: AbortSignal
}

export async function waitForServer(port: number, options?: ServeStartWaitOptions) {
  return Effect.runPromise(waitForServerEffect(port, options))
}

function waitForServerEffect(port: number, options?: ServeStartWaitOptions): Effect.Effect<void, Error> {
  return Effect.raceFirst(
    pollUntilEffect(() => probeServer(port, options), { interval_ms: options?.interval_ms ?? 250 }),
    abortSignalEffect(options?.signal, startupAbortedError),
  ).pipe(
    Effect.timeoutOrElse({
      duration: options?.deadline_ms ?? 15_000,
      orElse: () => Effect.fail(new Error(`opencode serve did not start on port ${port}`)),
    }),
  )
}

function probeServer(port: number, options?: ServeStartWaitOptions): Effect.Effect<boolean> {
  return Effect.tryPromise({
    try: (signal) => fetch(`http://127.0.0.1:${port}/status`, { signal }).then((response) => response.ok),
    catch: () => false,
  }).pipe(
    Effect.timeoutOrElse({
      duration: options?.probe_timeout_ms ?? 1_000,
      orElse: () => Effect.fail(false),
    }),
    Effect.matchCause({
      onFailure: () => false,
      onSuccess: (ok) => ok,
    }),
  )
}

function startupAbortedError() {
  return new Error("opencode serve startup aborted")
}
