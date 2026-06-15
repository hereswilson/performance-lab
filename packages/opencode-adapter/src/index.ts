import { type McpServer } from "@agentclientprotocol/sdk"
import { type Workload } from "@performance-lab/runner/core/ports"
import { createAcpMcpLifecycleWorkload } from "@performance-lab/runner/workloads/acp-mcp-lifecycle"
import { fileContentSlicesWorkload } from "@performance-lab/runner/workloads/file-content-slices"
import { fileReadRepeatWorkload } from "@performance-lab/runner/workloads/file-read-repeat"
import { fileRouteSlicesWorkload } from "@performance-lab/runner/workloads/file-route-slices"
import { fileStatusRepeatWorkload } from "@performance-lab/runner/workloads/file-status-repeat"
import { longSessionWorkload } from "@performance-lab/runner/workloads/long-session"
import { metadataRouteSlicesWorkload } from "@performance-lab/runner/workloads/metadata-route-slices"
import { mcpLspMultiplierWorkload } from "@performance-lab/runner/workloads/mcp-lsp-multiplier"
import { opencodeRunRssWorkload } from "@performance-lab/runner/workloads/opencode-run-rss"
import { ptyLifecycleWorkload } from "@performance-lab/runner/workloads/pty-lifecycle"
import { serveSseWorkload } from "@performance-lab/runner/workloads/serve-sse"
import { sessionLocationSlicesWorkload } from "@performance-lab/runner/workloads/session-location-slices"
import { sessionResumeWorkload } from "@performance-lab/runner/workloads/session-resume"
import { sseCloseWaitWorkload } from "@performance-lab/runner/workloads/sse-close-wait"
import { syncEventSlicesWorkload } from "@performance-lab/runner/workloads/sync-event-slices"
import {
  type AgentPatchResult,
  type AgentRepairAdapter,
  type AgentRepairAdapterInput,
  type AgentRepairStepResult,
} from "@performance-lab/runner/modules/agent-mode/PublicAPI/index"
import {
  type AgentCommandPurpose,
  type AgentVerificationResult,
} from "@performance-lab/runner/contracts/index"
import { Cause, Effect } from "effect"

export type AcpLifecycleService = {
  newSession: (input: { cwd: string; mcpServers: McpServer[] }) => Effect.Effect<{ sessionId: string }, unknown>
  cancel: (input: { sessionId: string }) => Effect.Effect<unknown, unknown>
  closeSession: (input: { sessionId: string }) => Effect.Effect<unknown, unknown>
}

export function createOpencodeAdapterWorkloads(input: {
  createAcpService: (baseUrl: string) => AcpLifecycleService
}): Record<string, Workload> {
  return {
    "acp-mcp-lifecycle": createAcpMcpLifecycleWorkload({ createService: input.createAcpService }),
    "file-content-slices": fileContentSlicesWorkload,
    "file-read-repeat": fileReadRepeatWorkload,
    "file-route-slices": fileRouteSlicesWorkload,
    "file-status-repeat": fileStatusRepeatWorkload,
    "long-session": longSessionWorkload,
    "metadata-route-slices": metadataRouteSlicesWorkload,
    "mcp-lsp-multiplier": mcpLspMultiplierWorkload,
    "opencode-run-rss": opencodeRunRssWorkload,
    "pty-lifecycle": ptyLifecycleWorkload,
    "serve-sse": serveSseWorkload,
    "session-location-slices": sessionLocationSlicesWorkload,
    "session-resume": sessionResumeWorkload,
    "sse-close-wait": sseCloseWaitWorkload,
    "sync-event-slices": syncEventSlicesWorkload,
  }
}

export type OpencodeAgentStep = AgentRepairAdapterInput["task"]["process"][number]

export type OpencodeAgentCommandGatewayResult = {
  exit_code: number
  stdout: string
  stderr?: string
}

export type OpencodeAgentCommandGateway = {
  run: (input: {
    command: string
    argv: string[]
    stdin: string
    step: OpencodeAgentStep
    purpose: AgentCommandPurpose
  }) => Promise<OpencodeAgentCommandGatewayResult>
}

export type BunOpencodeAgentCommandGatewayOptions = {
  cwd?: string
  env?: Record<string, string>
  timeout_ms?: number
  max_output_bytes?: number
}

export function createBunOpencodeAgentCommandGateway(
  options: BunOpencodeAgentCommandGatewayOptions = {},
): OpencodeAgentCommandGateway {
  return {
    run: (input) => runBunCommandGateway(input, options),
  }
}

export function createOpencodeLocalAgentAdapter(input: {
  command: string
  args?: string[]
  gateway?: OpencodeAgentCommandGateway
  version?: string
}): AgentRepairAdapter {
  const adapter = {
    ...input,
    gateway: input.gateway ?? createBunOpencodeAgentCommandGateway(),
  }
  return {
    identity: {
      id: "opencode-local",
      kind: "opencode",
      name: "opencode local CLI adapter",
      ...(input.version ? { version: input.version } : {}),
      surface: "local-cli",
    },
    characterize: async (request) => repairStep(adapter, request, "characterize"),
    patch: async (request) => patchStep(adapter, request),
    test: async (request) => repairStep(adapter, request, "test"),
    verify: async (request) => verifyStep(adapter, request),
  }
}

async function runBunCommandGateway(
  input: Parameters<OpencodeAgentCommandGateway["run"]>[0],
  options: BunOpencodeAgentCommandGatewayOptions,
): Promise<OpencodeAgentCommandGatewayResult> {
  if (input.argv[0] !== input.command) {
    return {
      exit_code: 126,
      stdout: "",
      stderr: "opencode command gateway rejected argv command mismatch",
    }
  }

  const proc = Bun.spawn(input.argv, {
    cwd: options.cwd,
    env: options.env ?? {},
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  proc.stdin.write(input.stdin)
  proc.stdin.end()

  const maxOutputBytes = options.max_output_bytes ?? 64_000
  const cancellationMessages = new Set<string>()
  const cancelProcess = (message: string) => {
    cancellationMessages.add(message)
    if (proc.exitCode === null) proc.kill()
  }
  const stdout = readBoundedText(proc.stdout, maxOutputBytes, () =>
    cancelProcess(`opencode command gateway stdout exceeded ${maxOutputBytes} bytes`),
  )
  const stderr = readBoundedText(proc.stderr, maxOutputBytes, () =>
    cancelProcess(`opencode command gateway stderr exceeded ${maxOutputBytes} bytes`),
  )
  const exit = await Effect.runPromise(
    waitForGatewayExit(proc.exited, options.timeout_ms).pipe(
      Effect.matchCause({
        onFailure: (cause) => ({ status: "cancelled" as const, message: String(Cause.squash(cause)) }),
        onSuccess: (exitCode) => ({ status: "exited" as const, exit_code: exitCode }),
      }),
    ),
  )
  const exitCode =
    exit.status === "cancelled"
      ? await stopGatewayProcess(proc, proc.exited.catch(() => 1))
      : exit.exit_code
  if (exit.status === "cancelled") cancellationMessages.add(exit.message)

  const [stdoutResult, stderrResult] = await Promise.all([stdout, stderr])
  const stderrText = appendGatewayStderr(stderrResult.text, [...cancellationMessages])
  return {
    exit_code: cancellationMessages.size > 0 && exitCode === 0 ? 1 : exitCode,
    stdout: stdoutResult.text,
    ...(stderrText ? { stderr: stderrText } : {}),
  }
}

function waitForGatewayExit(exited: Promise<number>, timeoutMs?: number): Effect.Effect<number, Error> {
  return Effect.raceFirst(
    Effect.tryPromise({
      try: () => exited,
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
    gatewayTimeoutEffect(timeoutMs),
  )
}

function gatewayTimeoutEffect(timeoutMs?: number): Effect.Effect<never, Error> {
  if (timeoutMs === undefined) return Effect.never
  return Effect.sleep(Math.max(0, timeoutMs)).pipe(
    Effect.flatMap(() => Effect.fail(new Error(`opencode command gateway timed out after ${timeoutMs}ms`))),
  )
}

async function stopGatewayProcess(proc: ReturnType<typeof Bun.spawn>, exited: Promise<number>) {
  if (proc.exitCode === null) proc.kill()
  return Promise.race([exited, Bun.sleep(1_000).then(() => proc.exitCode ?? 1)]).catch(() => {
    if (proc.exitCode === null) proc.kill()
    return proc.exitCode ?? 1
  })
}

function appendGatewayStderr(stderr: string, messages: string[]) {
  if (messages.length === 0) return stderr
  const suffix = messages.join("\n")
  if (!stderr) return `${suffix}\n`
  const separator = stderr.endsWith("\n") ? "" : "\n"
  return `${stderr}${separator}${suffix}\n`
}

async function repairStep(
  adapter: { command: string; args?: string[]; gateway: OpencodeAgentCommandGateway },
  request: AgentRepairAdapterInput,
  step: "characterize" | "test",
): Promise<AgentRepairStepResult> {
  const response = await providerStep(adapter, request, step)
  const value = parseProviderObject(response.stdout)
  if (!value) return invalidProviderOutput()
  return {
    passed: readBoolean(value.passed, response.exit_code === 0),
    ...(isString(value.summary) ? { summary: value.summary } : {}),
    ...(isStringArray(value.artifacts) ? { artifacts: value.artifacts } : {}),
  }
}

async function patchStep(
  adapter: { command: string; args?: string[]; gateway: OpencodeAgentCommandGateway },
  request: AgentRepairAdapterInput,
): Promise<AgentPatchResult> {
  const response = await providerStep(adapter, request, "patch")
  const value = parseProviderObject(response.stdout)
  if (!value) return { ...invalidProviderOutput(), applied: false, changed_files: [] }
  return {
    passed: readBoolean(value.passed, response.exit_code === 0),
    applied: readBoolean(value.applied, false),
    changed_files: isStringArray(value.changed_files) ? value.changed_files : [],
    ...(isString(value.summary) ? { summary: value.summary } : {}),
    ...(isStringArray(value.artifacts) ? { artifacts: value.artifacts } : {}),
  }
}

async function verifyStep(
  adapter: { command: string; args?: string[]; gateway: OpencodeAgentCommandGateway },
  request: AgentRepairAdapterInput,
): Promise<AgentVerificationResult> {
  const response = await providerStep(adapter, request, "verify")
  const value = parseProviderObject(response.stdout)
  if (!value) {
    return {
      passed: false,
      metric: request.task.success_threshold.metric,
      summary: "opencode provider output was not valid JSON",
      artifacts: ["opencode-local-transcript-redacted"],
    }
  }
  return {
    passed: readBoolean(value.passed, response.exit_code === 0),
    metric: isString(value.metric) ? value.metric : request.task.success_threshold.metric,
    ...(typeof value.before === "number" ? { before: value.before } : {}),
    ...(typeof value.after === "number" ? { after: value.after } : {}),
    ...(isString(value.summary) ? { summary: value.summary } : {}),
    ...(isStringArray(value.artifacts) ? { artifacts: value.artifacts } : {}),
  }
}

function providerStep(
  adapter: { command: string; args?: string[]; gateway: OpencodeAgentCommandGateway },
  request: AgentRepairAdapterInput,
  step: OpencodeAgentStep,
) {
  return adapter.gateway.run({
    command: adapter.command,
    argv: [adapter.command, ...(adapter.args ?? []), "agent", "run-step", step],
    stdin: JSON.stringify({
      schema_version: 1,
      step,
      finding_id: request.plan.evidence.finding_id,
      heuristic_id: request.plan.selected_hypothesis.heuristic_id,
      playbook_id: request.playbook.id,
      allowed_paths: request.task.allowed_paths,
      required_tests: request.task.required_tests,
      commands: request.task.commands,
      verification_workload: request.task.verification_workload,
      success_threshold: request.task.success_threshold,
    }),
    step,
    purpose: purposeFor(step),
  })
}

async function readBoundedText(
  stream: ReadableStream<Uint8Array>,
  maxBytes = 64_000,
  onOverflow?: () => void,
): Promise<{ text: string; overflow: boolean }> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let remaining = Math.max(0, Math.floor(maxBytes))

  try {
    while (remaining > 0) {
      const chunk = await reader.read()
      if (chunk.done) return { text: decodeUtf8Prefix(concatBytes(chunks)), overflow: false }
      if (chunk.value.byteLength <= remaining) {
        chunks.push(chunk.value)
        remaining -= chunk.value.byteLength
        continue
      }
      chunks.push(chunk.value.slice(0, remaining))
      onOverflow?.()
      await reader.cancel().catch(() => undefined)
      return { text: decodeUtf8Prefix(concatBytes(chunks)), overflow: true }
    }
    onOverflow?.()
    await reader.cancel().catch(() => undefined)
    return { text: decodeUtf8Prefix(concatBytes(chunks)), overflow: true }
  } finally {
    reader.releaseLock()
  }
}

function concatBytes(chunks: Uint8Array[]) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0)
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function decodeUtf8Prefix(bytes: Uint8Array) {
  for (let end = bytes.byteLength; end >= Math.max(0, bytes.byteLength - 3); end -= 1) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end))
    } catch {
      // A byte limit can cut through a multi-byte code point; drop the partial suffix.
    }
  }
  return ""
}

function invalidProviderOutput(): AgentRepairStepResult {
  return {
    passed: false,
    summary: "opencode provider output was not valid JSON",
    artifacts: ["opencode-local-transcript-redacted"],
  }
}

function parseProviderObject(text: string) {
  try {
    const value = JSON.parse(text)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

function purposeFor(step: OpencodeAgentStep): AgentCommandPurpose {
  if (step === "characterize") return "characterize"
  if (step === "patch") return "patch"
  if (step === "verify") return "verify"
  return "test"
}

function readBoolean(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null
}

function isString(input: unknown): input is string {
  return typeof input === "string"
}

function isStringArray(input: unknown): input is string[] {
  return Array.isArray(input) && input.every(isString)
}
