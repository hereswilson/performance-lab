import { defaultConfig } from "../../src/core/config"
import { type ArtifactStore, type ProcessRunner, type WorkloadContext } from "../../src/core/ports"

export function createContext(root: string, repo: string): WorkloadContext {
  return {
    manifest: {
      id: "test",
      started_at: new Date().toISOString(),
      cwd: process.cwd(),
      repo_dir: repo,
      output_dir: root,
      config: defaultConfig(),
      subject: { opencode_command: "bun", opencode_args: [] },
      system: {
        platform: process.platform,
        arch: process.arch,
        os_release: "test-release",
        os_version: "test-version",
        cpu_count: 1,
        total_memory_bytes: 1024,
        bun_version: Bun.version,
        exec_path: process.execPath,
        is_wsl: false,
      },
    },
    process_runner: createNoopProcessRunner(),
    opencode: { startServe: async () => createNoopProcessRunner().start("opencode", []) },
    artifact_store: createNoopArtifactStore(),
    checkpoint: async () => {},
    measure: async (_label, run) => run(),
    deferCleanup: () => {},
    addTarget: () => {},
    removeTarget: async () => {},
    sample: async () => {},
  }
}

export function createNoopProcessRunner(): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
    start: (command, args) => ({
      pid: 1,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}

export function createRecordingProcessRunner(runs: string[], operations: string[] = []): ProcessRunner {
  const noop = createNoopProcessRunner()
  return {
    run: async (command, args, options) => {
      runs.push([options?.cwd ?? "", command, ...args].join(" ").trim())
      operations.push("RUN")
      return { command, args, exit_code: 0, stdout: "", stderr: "" }
    },
    start: noop.start,
  }
}

export function createNoopArtifactStore(): ArtifactStore {
  return {
    writeManifest: async () => {},
    appendSample: async () => {},
    appendStep: async () => {},
    appendMeasurement: async () => {},
    appendResource: async () => {},
    appendNative: async () => {},
    appendCdpMetric: async () => {},
    appendSnapshot: async () => {},
    appendRunEvent: async () => {},
    appendEvidence: async () => {},
    appendAgentTask: async () => {},
    appendAgentAttempt: async () => {},
    appendAgentPatchRejection: async () => {},
    appendAgentRollback: async () => {},
    appendModelEvaluation: async () => {},
    writeDiagnosis: async () => {},
    writeAssessments: async () => {},
    writeSummary: async () => {},
    readSamples: async () => [],
    readSteps: async () => [],
    readMeasurements: async () => [],
    readResources: async () => [],
    readNative: async () => [],
    readCdpMetrics: async () => [],
    readSnapshots: async () => [],
    readRunEvents: async () => [],
    readEvidence: async () => [],
    readAgentTasks: async () => [],
    readAgentAttempts: async () => [],
    readAgentPatchRejections: async () => [],
    readAgentRollbacks: async () => [],
    readModelEvaluations: async () => [],
    readDiagnosis: async () => undefined,
  }
}

export async function withFetch(
  fake: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>,
  run: () => Promise<void>,
) {
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(fake, { preconnect: original.preconnect })
  try {
    await run()
  } finally {
    globalThis.fetch = original
  }
}

export function readUrl(input: Parameters<typeof fetch>[0]) {
  if (typeof input === "string") return input
  if (input instanceof URL) return input.toString()
  return input.url
}

export function readHeader(headers: HeadersInit | undefined, name: string) {
  if (!headers) return ""
  if (headers instanceof Headers) return headers.get(name) ?? ""
  if (Array.isArray(headers)) return headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? ""
  return headers[name] ?? ""
}

export function firstIndex(values: string[], prefix: string) {
  return values.findIndex((value) => value.startsWith(prefix))
}

export function lastIndex(values: string[], prefix: string) {
  return values.findLastIndex((value) => value.startsWith(prefix))
}
