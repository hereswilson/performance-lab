import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type McpServer } from "@agentclientprotocol/sdk"
import { Effect } from "effect"
import { type HarnessConfig } from "../../../core/config.ts"
import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const acpMcpLifecycleVariants = ["before-control", "after-close", "directory-cache-cardinality"] as const
type AcpMcpLifecycleVariant = (typeof acpMcpLifecycleVariants)[number]
type AcpLifecycleService = {
  newSession: (input: { cwd: string; mcpServers: McpServer[] }) => Effect.Effect<{ sessionId: string }, unknown>
  cancel: (input: { sessionId: string }) => Effect.Effect<unknown, unknown>
  closeSession: (input: { sessionId: string }) => Effect.Effect<unknown, unknown>
}

export function createAcpMcpLifecycleWorkload(input?: {
  createService?: (baseUrl: string) => AcpLifecycleService
}): Workload {
  return {
    name: "acp-mcp-lifecycle",
    prepare: async (ctx) => {
      const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
      await writeFixture(ctx.manifest.repo_dir)
      if (selectedVariants.includes("directory-cache-cardinality")) {
        await Promise.all(
          fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
            writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
          ),
        )
      }
      await ctx.checkpoint("acp-mcp-lifecycle.prepare", {
        workspaces: ctx.manifest.config.workspace_count,
        mcp_servers: ctx.manifest.config.mcp_count,
        mcp_tool_count: ctx.manifest.config.mcp_tool_count,
        mcp_tool_payload_kb: ctx.manifest.config.mcp_tool_payload_kb,
        mcp_child_heap_mb: ctx.manifest.config.mcp_child_heap_mb,
        variants: selectedVariants,
      })
    },
    execute: async (ctx) => {
      const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
      if (ctx.manifest.config.dry_run) {
        await ctx.checkpoint("acp-mcp-lifecycle.dry-run")
        return
      }

      for (const variant of selectedVariants) {
        await runVariant(ctx, variant, input?.createService ?? defaultCreateService)
      }
    },
  }
}

export const acpMcpLifecycleWorkload = createAcpMcpLifecycleWorkload()

async function runVariant(
  ctx: Parameters<Workload["execute"]>[0],
  variant: AcpMcpLifecycleVariant,
  createService: (baseUrl: string) => AcpLifecycleService,
) {
  const server = await ctx.opencode.startServe({
    repo_dir: ctx.manifest.repo_dir,
    port: ctx.manifest.config.port,
    output_dir: ctx.manifest.output_dir,
  })
  const label = `opencode-serve-acp-${variant}`
  const name = (suffix: string) => `acp-mcp-lifecycle.${variant}.${suffix}`
  ctx.addTarget({ pid: server.pid, label, snapshot_url: server.snapshot_url })

  try {
    await ctx.checkpoint(name("server.started"), { pid: server.pid, port: ctx.manifest.config.port, variant })
    await ctx.sample(name("server.started"))

    const service = createService(`http://127.0.0.1:${ctx.manifest.config.port}`)
    const repetitions = Math.max(1, ctx.manifest.config.steps)

    if (variant === "directory-cache-cardinality") {
      const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
      for (const step of Array.from({ length: repetitions }, (_, item) => item + 1)) {
        await Promise.all(dirs.map((dir) => closeDirectorySession(ctx, service, dir, name)))
        await ctx.sample(name(`pass.${step}`), step === repetitions ? baseline(label) : undefined)
      }
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      return
    }

    for (const index of Array.from({ length: repetitions }, (_, item) => item)) {
      const finalIteration = index === repetitions - 1
      const session = await ctx.measure(name("session.new"), () =>
        Effect.runPromise(
          service.newSession({
            cwd: ctx.manifest.repo_dir,
            mcpServers: acpMcpServers(ctx.manifest.repo_dir, ctx.manifest.config),
          }),
        ),
      )
      await ctx.sample(name("session.ready"))

      if (variant === "before-control") {
        await ctx.measure(name("session.cancel"), () =>
          Effect.runPromise(service.cancel({ sessionId: session.sessionId })),
        )
        if (index === 0) {
          await ctx.checkpoint(name("old-close-proxy"), {
            reason: "session/cancel aborts backing work but intentionally keeps ACP session MCP ownership; old session/close had the same MCP retention shape.",
            repetitions,
          })
        }
        await ctx.sample(name("session.cancelled"))
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, name)
        continue
      }

      await ctx.measure(name("session.close"), () =>
        Effect.runPromise(service.closeSession({ sessionId: session.sessionId })),
      )
      if (ctx.manifest.config.force_gc) {
        await ctx.sample(name("session.closed"))
        await requestGc(ctx, server, name, finalIteration ? label : undefined)
        continue
      }

      await ctx.sample(name("session.closed"), finalIteration ? baseline(label) : undefined)
    }

    await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
  } finally {
    await ctx.removeTarget(server.pid)
    await server.stop()
    await ctx.checkpoint(name("server.stopped"), { pid: server.pid, variant })
  }
}

async function closeDirectorySession(
  ctx: Parameters<Workload["execute"]>[0],
  service: AcpLifecycleService,
  cwd: string,
  name: (suffix: string) => string,
) {
  const session = await ctx.measure(name("directory.session.new"), () =>
    Effect.runPromise(service.newSession({ cwd, mcpServers: [] })),
  )
  await ctx.measure(name("directory.session.close"), () =>
    Effect.runPromise(service.closeSession({ sessionId: session.sessionId })),
  )
}

function defaultCreateService(baseUrl: string): AcpLifecycleService {
  throw new Error(`acp-mcp-lifecycle requires an injected ACP service for ${baseUrl}`)
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  name: (suffix: string) => string,
  baselineLabel?: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(name("gc.missing"))
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(name("gc"), { status: response.status })
  await ctx.sample(name("gc"), baselineLabel ? baseline(baselineLabel) : undefined)
}

function baseline(label: string) {
  return { memory_baseline_labels: [label], resource_baseline_labels: [label] }
}

function readSelectedVariants(values: string[]): AcpMcpLifecycleVariant[] {
  if (values.length === 0) return ["before-control", "after-close"]
  const unknown = values.filter((value) => !acpMcpLifecycleVariants.includes(value as AcpMcpLifecycleVariant))
  if (unknown.length > 0) throw new Error(`unknown acp-mcp-lifecycle variant ${unknown.join(", ")}`)
  return values as AcpMcpLifecycleVariant[]
}

async function writeFixture(repoDir: string) {
  await mkdir(join(repoDir, ".opencode"), { recursive: true })
  await writeFile(join(repoDir, ".opencode", "mcp-server.js"), mcpServerSource())
  await writeFile(join(repoDir, ".opencode", "opencode.json"), JSON.stringify(providerConfig(), null, 2))
}

function acpMcpServers(repoDir: string, config: HarnessConfig): McpServer[] {
  return Array.from({ length: config.mcp_count }, (_, index) => ({
    name: `memory-harness-${index}`,
    command: process.execPath,
    args: [join(repoDir, ".opencode", "mcp-server.js")],
    env: Object.entries(mcpServerEnvironment(config, index)).map((entry) => ({ name: entry[0], value: entry[1] })),
  }))
}

function mcpServerEnvironment(config: HarnessConfig, index: number) {
  return {
    MEMORY_HARNESS_MCP_INDEX: String(index),
    MEMORY_HARNESS_MCP_TOOL_COUNT: String(config.mcp_tool_count),
    MEMORY_HARNESS_MCP_TOOL_PAYLOAD_KB: String(config.mcp_tool_payload_kb),
    MEMORY_HARNESS_MCP_CHILD_HEAP_MB: String(config.mcp_child_heap_mb),
  }
}

function providerConfig() {
  return {
    formatter: false,
    lsp: false,
    model: "test/test-model",
    provider: {
      test: {
        name: "Test",
        id: "test",
        env: [],
        npm: "@ai-sdk/openai-compatible",
        models: {
          "test-model": {
            id: "test-model",
            name: "Test Model",
            attachment: false,
            reasoning: false,
            temperature: false,
            tool_call: true,
            release_date: "2025-01-01",
            limit: { context: 100_000, output: 10_000 },
            cost: { input: 0, output: 0 },
            options: {},
          },
        },
        options: { apiKey: "test-key", baseURL: "http://127.0.0.1:1" },
      },
    },
  }
}

function mcpServerSource() {
  return [
    'const index = process.env.MEMORY_HARNESS_MCP_INDEX ?? "0"',
    'const toolCount = Math.max(1, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_TOOL_COUNT ?? "1") || 1))',
    'const toolPayloadKb = Math.max(0, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_TOOL_PAYLOAD_KB ?? "0") || 0))',
    'const childHeapMb = Math.max(0, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_CHILD_HEAP_MB ?? "0") || 0))',
    'globalThis.__memoryHarnessRetainedHeap = Array.from({ length: childHeapMb }, (_, item) => Buffer.alloc(1024 * 1024, (Number(index) + item) % 255))',
    'const payload = "x".repeat(toolPayloadKb * 1024)',
    'const tools = Array.from({ length: toolCount }, (_, toolIndex) => ({ name: `memory-harness-${index}-tool-${toolIndex}`, description: `Synthetic ACP lifecycle MCP tool ${toolIndex} ${payload}`, inputSchema: { type: "object", properties: { text: { type: "string" }, payload: { type: "string", description: payload } } } }))',
    'let buffer = ""',
    'function send(message) { process.stdout.write(JSON.stringify(message) + "\\n") }',
    'function respond(id, result) { if (id !== undefined) send({ jsonrpc: "2.0", id, result }) }',
    'function handle(message) {',
    '  if (!message || typeof message !== "object") return',
    '  if (message.method === "initialize") return respond(message.id, { protocolVersion: message.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: `memory-harness-${index}`, version: "1.0.0" } })',
    '  if (message.method === "tools/list") return respond(message.id, { tools })',
    '  if (message.method === "tools/call") return respond(message.id, { content: [{ type: "text", text: "ok" }] })',
    '  if (message.method === "resources/list") return respond(message.id, { resources: [] })',
    '  if (message.method === "prompts/list") return respond(message.id, { prompts: [] })',
    '  if (message.method === "ping") return respond(message.id, {})',
    '  if (message.method === "shutdown") return respond(message.id, null)',
    '  if (message.id !== undefined) return respond(message.id, {})',
    '}',
    'process.stdin.setEncoding("utf8")',
    'process.stdin.on("data", (chunk) => {',
    '  buffer += chunk',
    '  const lines = buffer.split(/\\r?\\n/)',
    '  buffer = lines.pop() ?? ""',
    '  for (const line of lines.filter(Boolean)) handle(JSON.parse(line))',
    '})',
    'process.stdin.resume()',
    "",
  ].join("\n")
}
