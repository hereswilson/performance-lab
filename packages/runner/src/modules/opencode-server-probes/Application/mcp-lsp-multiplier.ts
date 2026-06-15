import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type HarnessConfig } from "../../../core/config.ts"
import { type RunningProcess, type Workload } from "../../../core/ports.ts"

export const mcpLspVariants = [
  "full",
  "server-idle",
  "mcp-status",
  "mcp-profile",
  "mcp-stubborn",
  "mcp-only",
  "workspace-bootstrap",
  "file-read",
  "lsp-status",
  "lsp-diagnostics",
  "lsp-diagnostics-cardinality",
] as const
export type McpLspVariant = (typeof mcpLspVariants)[number]

export type McpLspVariantOperation =
  | "connect-mcp"
  | "profile-mcp-cost"
  | "read-mcp-status-only"
  | "bootstrap-workspaces"
  | "read-file"
  | "read-lsp-status"
  | "run-lsp-diagnostics"
  | "run-lsp-diagnostics-cardinality"
  | "disconnect-mcp"

export type McpLspVariantPlan = {
  id: McpLspVariant
  operations: readonly McpLspVariantOperation[]
  needs_lsp_cardinality_files: boolean
}

export const mcpLspVariantPlans: Record<McpLspVariant, McpLspVariantPlan> = {
  full: {
    id: "full",
    operations: [
      "connect-mcp",
      "bootstrap-workspaces",
      "read-file",
      "read-lsp-status",
      "run-lsp-diagnostics",
      "disconnect-mcp",
    ],
    needs_lsp_cardinality_files: false,
  },
  "server-idle": { id: "server-idle", operations: [], needs_lsp_cardinality_files: false },
  "mcp-status": { id: "mcp-status", operations: ["read-mcp-status-only"], needs_lsp_cardinality_files: false },
  "mcp-profile": { id: "mcp-profile", operations: ["profile-mcp-cost"], needs_lsp_cardinality_files: false },
  "mcp-stubborn": {
    id: "mcp-stubborn",
    operations: ["connect-mcp", "disconnect-mcp"],
    needs_lsp_cardinality_files: false,
  },
  "mcp-only": {
    id: "mcp-only",
    operations: ["connect-mcp", "disconnect-mcp"],
    needs_lsp_cardinality_files: false,
  },
  "workspace-bootstrap": {
    id: "workspace-bootstrap",
    operations: ["bootstrap-workspaces"],
    needs_lsp_cardinality_files: false,
  },
  "file-read": {
    id: "file-read",
    operations: ["bootstrap-workspaces", "read-file"],
    needs_lsp_cardinality_files: false,
  },
  "lsp-status": {
    id: "lsp-status",
    operations: ["bootstrap-workspaces", "read-lsp-status"],
    needs_lsp_cardinality_files: false,
  },
  "lsp-diagnostics": {
    id: "lsp-diagnostics",
    operations: ["bootstrap-workspaces", "read-lsp-status", "run-lsp-diagnostics"],
    needs_lsp_cardinality_files: false,
  },
  "lsp-diagnostics-cardinality": {
    id: "lsp-diagnostics-cardinality",
    operations: ["bootstrap-workspaces", "run-lsp-diagnostics-cardinality"],
    needs_lsp_cardinality_files: true,
  },
}

export const mcpLspMultiplierWorkload: Workload = {
  name: "mcp-lsp-multiplier",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    const needsLspCardinalityFiles = selectedVariants.some(
      (variant) => mcpLspVariantPlans[variant].needs_lsp_cardinality_files,
    )
    await Promise.all(
      workspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map(async (dir, index) => {
        await writeWorkspace(dir, index)
        if (needsLspCardinalityFiles) {
          await writeLspCardinalityFiles(dir, index, ctx.manifest.config.file_count)
        }
      }),
    )
    await writeMcpFixture(ctx.manifest.repo_dir, ctx.manifest.config)
    await ctx.checkpoint("mcp-lsp-multiplier.prepare", {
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
      await ctx.checkpoint("mcp-lsp-multiplier.dry-run")
      return
    }

    for (const variant of selectedVariants) {
      await runVariant(ctx, variant, ctx.manifest.config.slice_variants.length === 0)
    }
  },
}

async function runVariant(ctx: Parameters<Workload["execute"]>[0], variant: McpLspVariant, legacyNames: boolean) {
  const plan = mcpLspVariantPlans[variant]
  const server = await ctx.opencode.startServe({
    repo_dir: ctx.manifest.repo_dir,
    port: ctx.manifest.config.port,
    output_dir: ctx.manifest.output_dir,
  })
  const name = (suffix: string) =>
    legacyNames ? `mcp-lsp-multiplier.${suffix}` : `mcp-lsp-multiplier.${variant}.${suffix}`
  const targetLabel = legacyNames ? "opencode-serve" : `opencode-serve-${variant}`
  ctx.addTarget({ pid: server.pid, label: targetLabel, snapshot_url: server.snapshot_url })

  try {
    await ctx.checkpoint(name("server.started"), { pid: server.pid, port: ctx.manifest.config.port, variant })
    await ctx.sample(name("server.started"))
    if (usesOperation(plan, "read-mcp-status-only")) {
      await ctx.measure(name("mcp.status"), () => readMcpStatus(ctx, name, "mcp.status"))
      if (!ctx.manifest.config.force_gc) await ctx.sample(name("mcp.status.ready"), baseline(targetLabel))
      else await ctx.sample(name("mcp.status.ready"))
    }
    if (usesOperation(plan, "profile-mcp-cost")) {
      await ctx.checkpoint(name("mcp.profile"), {
        mcp_servers: ctx.manifest.config.mcp_count,
        tool_count_per_server: ctx.manifest.config.mcp_tool_count,
        tool_payload_kb: ctx.manifest.config.mcp_tool_payload_kb,
        child_heap_mb_per_server: ctx.manifest.config.mcp_child_heap_mb,
      })
      await ctx.measure(name("mcp.status"), () => readMcpStatus(ctx, name, "mcp.status"))
      await ctx.sample(name("mcp.status.ready"))
      await disconnectMcp(ctx, name)
      if (!ctx.manifest.config.force_gc) await ctx.sample(name("mcp.disconnected"), baseline(targetLabel))
      else await ctx.sample(name("mcp.disconnected"))
    }
    if (usesOperation(plan, "connect-mcp")) {
      await connectMcp(ctx, name)
      await ctx.sample(name("mcp.ready"))
    }
    const dirs = workspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    if (usesOperation(plan, "bootstrap-workspaces")) {
      await Promise.all(dirs.map((dir) => bootstrapWorkspace(ctx, dir, name)))
      await ctx.sample(name("workspace.bootstrap.ready"))
    }
    if (usesOperation(plan, "run-lsp-diagnostics-cardinality")) {
      for (const step of Array.from({ length: Math.max(1, ctx.manifest.config.steps) }, (_, index) => index + 1)) {
        const file = lspCardinalityFiles(ctx.manifest.config.file_count)[
          (step - 1) % Math.max(1, ctx.manifest.config.file_count)
        ]
        await Promise.all(dirs.map((dir) => readLspStatus(ctx, dir, name)))
        await Promise.all(dirs.map((dir) => runLspDiagnosticsForFile(ctx, dir, file, name)))
        await ctx.sample(name(`pass.${step}`))
      }
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      return
    }
    if (usesOperation(plan, "read-file")) {
      await Promise.all(dirs.map((dir) => readWorkspaceFile(ctx, dir, name)))
      await ctx.sample(name("file.read.ready"))
    }
    if (usesOperation(plan, "read-lsp-status")) {
      await Promise.all(dirs.map((dir) => readLspStatus(ctx, dir, name)))
      await ctx.sample(name("lsp.status.ready"))
    }
    if (usesOperation(plan, "run-lsp-diagnostics")) {
      await Promise.all(dirs.map((dir) => runLspDiagnostics(ctx, dir, name)))
      await ctx.sample(name("lsp.diagnostics.ready"))
    }
    if (usesOperation(plan, "disconnect-mcp")) {
      await disconnectMcp(ctx, name)
      if (!ctx.manifest.config.force_gc) await ctx.sample(name("mcp.disconnected"), baseline(targetLabel))
      else await ctx.sample(name("mcp.disconnected"))
    }
    if (ctx.manifest.config.force_gc) await requestGc(ctx, server, name, targetLabel)
    await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
  } finally {
    await ctx.removeTarget(server.pid)
    await server.stop()
    await ctx.checkpoint(name("server.stopped"), { pid: server.pid, variant })
  }
}

async function connectMcp(ctx: Parameters<Workload["execute"]>[0], name: (suffix: string) => string) {
  await Promise.all(
    Array.from({ length: ctx.manifest.config.mcp_count }, (_, index) =>
      ctx.measure(name("mcp.connect"), async () => {
        const serverName = `memory-harness-${index}`
        const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/mcp/${serverName}/connect`, {
          method: "POST",
          headers: { "x-opencode-directory": ctx.manifest.repo_dir },
        })
        await ctx.checkpoint(name("mcp.connect"), { name: serverName, status: response.status })
      }),
    ),
  )
  await ctx.measure(name("mcp.status"), async () => {
    await readMcpStatus(ctx, name, "mcp.status")
  })
}

async function disconnectMcp(ctx: Parameters<Workload["execute"]>[0], name: (suffix: string) => string) {
  await Promise.all(
    Array.from({ length: ctx.manifest.config.mcp_count }, (_, index) =>
      ctx.measure(name("mcp.disconnect"), async () => {
        const serverName = `memory-harness-${index}`
        const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/mcp/${serverName}/disconnect`, {
          method: "POST",
          headers: { "x-opencode-directory": ctx.manifest.repo_dir },
        })
        await ctx.checkpoint(name("mcp.disconnect"), { name: serverName, status: response.status })
      }),
    ),
  )
  await ctx.measure(name("mcp.status.after-disconnect"), async () => {
    await readMcpStatus(ctx, name, "mcp.status.after-disconnect")
  })
}

async function readMcpStatus(
  ctx: Parameters<Workload["execute"]>[0],
  name: (suffix: string) => string,
  suffix: string,
) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/mcp`, {
    headers: { "x-opencode-directory": ctx.manifest.repo_dir },
  })
  await ctx.checkpoint(name(suffix), { status: response.status })
}

async function bootstrapWorkspace(ctx: Parameters<Workload["execute"]>[0], dir: string, name: (suffix: string) => string) {
  await ctx.measure(name("workspace.bootstrap"), async () => {
    const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
      method: "POST",
      headers: { "x-opencode-directory": dir },
    })
    await ctx.checkpoint(name("workspace.bootstrap"), { dir, status: response.status })
  })
}

async function readWorkspaceFile(ctx: Parameters<Workload["execute"]>[0], dir: string, name: (suffix: string) => string) {
  await ctx.measure(name("file.read"), async () => {
    const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/file/content?path=src/index.ts`, {
      headers: { "x-opencode-directory": dir },
    })
    await ctx.checkpoint(name("file.read"), { dir, status: response.status })
  })
}

async function readLspStatus(ctx: Parameters<Workload["execute"]>[0], dir: string, name: (suffix: string) => string) {
  await ctx.measure(name("lsp.status"), async () => {
    const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/lsp`, {
      headers: { "x-opencode-directory": dir },
    })
    await ctx.checkpoint(name("lsp.status"), { dir, status: response.status })
  })
}

async function runLspDiagnostics(ctx: Parameters<Workload["execute"]>[0], dir: string, name: (suffix: string) => string) {
  return runLspDiagnosticsForFile(ctx, dir, "src/index.ts", name)
}

async function runLspDiagnosticsForFile(
  ctx: Parameters<Workload["execute"]>[0],
  dir: string,
  file: string,
  name: (suffix: string) => string,
) {
  await ctx.measure(name("lsp.diagnostics"), async () => {
    const result = await ctx.process_runner.run(
      ctx.manifest.config.opencode_command,
      [...workspaceOpencodeArgs(ctx), "debug", "lsp", "diagnostics", join(dir, file)],
      { cwd: dir },
    )
    await ctx.checkpoint(name("lsp.diagnostics"), {
      dir,
      file,
      exit_code: result.exit_code,
      stdout_bytes: result.stdout.length,
      stderr_bytes: result.stderr.length,
    })
  })
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  name: (suffix: string) => string,
  targetLabel: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(name("gc.missing"))
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(name("gc"), { status: response.status })
  await ctx.sample(name("gc"), baseline(targetLabel))
}

function baseline(label: string) {
  return { memory_baseline_labels: [label], resource_baseline_labels: [label] }
}

function readSelectedVariants(values: string[]): McpLspVariant[] {
  if (values.length === 0) return ["full"]
  const unknown = values.filter((value) => !mcpLspVariants.includes(value as McpLspVariant))
  if (unknown.length > 0) throw new Error(`unknown mcp-lsp-multiplier variant ${unknown.join(", ")}`)
  return values as McpLspVariant[]
}

function usesOperation(plan: McpLspVariantPlan, operation: McpLspVariantOperation) {
  return plan.operations.includes(operation)
}

function workspaceOpencodeArgs(ctx: Parameters<Workload["execute"]>[0]) {
  return ctx.manifest.config.opencode_args.map((arg) => (arg === "./src/index.ts" ? join(ctx.manifest.cwd, "src/index.ts") : arg))
}

function workspaceDirs(repoDir: string, count: number) {
  return Array.from({ length: count }, (_, index) => join(repoDir, `workspace-${String(index).padStart(3, "0")}`))
}

async function writeWorkspace(dir: string, index: number) {
  await mkdir(join(dir, "src"), { recursive: true })
  await writeFile(join(dir, "package.json"), JSON.stringify({ type: "module", dependencies: { typescript: "latest" } }, null, 2))
  await writeFile(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, exclude: ["node_modules"] }, null, 2))
  await writeFile(join(dir, "src", "index.ts"), `export const workspace${index} = ${index}\n`)
}

async function writeLspCardinalityFiles(dir: string, workspace: number, fileCount: number) {
  await Promise.all(
    lspCardinalityFiles(fileCount).map((file, index) =>
      writeFile(
        join(dir, file),
        [
          `export const generated${workspace}_${index} = ${workspace + index}`,
          `export const generatedValue${workspace}_${index}: string = "workspace-${workspace}-file-${index}"`,
          "",
        ].join("\n"),
      ),
    ),
  )
}

function lspCardinalityFiles(fileCount: number) {
  return Array.from(
    { length: Math.max(1, fileCount) },
    (_, index) => `src/generated-${String(index).padStart(3, "0")}.ts`,
  )
}

async function writeMcpFixture(repoDir: string, config: HarnessConfig) {
  await mkdir(join(repoDir, ".opencode"), { recursive: true })
  await writeFile(join(repoDir, ".opencode", "mcp-server.js"), mcpServerSource())
  await writeFile(join(repoDir, ".opencode", "lsp-server.js"), lspServerSource())
  await writeFile(
    join(repoDir, ".opencode", "opencode.json"),
    JSON.stringify(
      {
        mcp: Object.fromEntries(
          Array.from({ length: config.mcp_count }, (_, index) => [
            `memory-harness-${index}`,
            {
              type: "local",
              command: [process.execPath, join(repoDir, ".opencode", "mcp-server.js")],
              environment: {
                MEMORY_HARNESS_MCP_INDEX: String(index),
                MEMORY_HARNESS_MCP_TOOL_COUNT: String(config.mcp_tool_count),
                MEMORY_HARNESS_MCP_TOOL_PAYLOAD_KB: String(config.mcp_tool_payload_kb),
                MEMORY_HARNESS_MCP_CHILD_HEAP_MB: String(config.mcp_child_heap_mb),
                MEMORY_HARNESS_MCP_STUBBORN: config.slice_variants.includes("mcp-stubborn") ? "1" : "0",
              },
              timeout: 5000,
            },
          ]),
        ),
        lsp: {
          typescript: { disabled: true },
          "memory-harness-lsp": {
            command: [process.execPath, join(repoDir, ".opencode", "lsp-server.js")],
            extensions: [".ts"],
          },
        },
      },
      null,
      2,
    ),
  )
}

function mcpServerSource() {
  return [
    'const index = process.env.MEMORY_HARNESS_MCP_INDEX ?? "0"',
    'const toolCount = Math.max(1, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_TOOL_COUNT ?? "1") || 1))',
    'const toolPayloadKb = Math.max(0, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_TOOL_PAYLOAD_KB ?? "0") || 0))',
    'const childHeapMb = Math.max(0, Math.floor(Number(process.env.MEMORY_HARNESS_MCP_CHILD_HEAP_MB ?? "0") || 0))',
    'const stubborn = process.env.MEMORY_HARNESS_MCP_STUBBORN === "1"',
    'const retainedHeap = Array.from({ length: childHeapMb }, (_, item) => Buffer.alloc(1024 * 1024, (Number(index) + item) % 255))',
    'const payload = "x".repeat(toolPayloadKb * 1024)',
    'const tools = Array.from({ length: toolCount }, (_, toolIndex) => ({ name: `memory-harness-${index}-tool-${toolIndex}`, description: `Synthetic memory harness tool ${toolIndex} ${payload}`, inputSchema: { type: "object", properties: { text: { type: "string" }, payload: { type: "string", description: payload } } } }))',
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
    'if (stubborn) {',
    '  process.on("SIGTERM", () => {})',
    '  process.stdin.on("end", () => {})',
    '  setInterval(() => {}, 1000)',
    '}',
    'process.stdin.resume()',
    "",
  ].join("\n")
}

function lspServerSource() {
  return [
    "let buffer = Buffer.alloc(0)",
    "function send(message) {",
    "  const body = Buffer.from(JSON.stringify(message), 'utf8')",
    "  process.stdout.write(`Content-Length: ${body.length}\\r\\n\\r\\n`)",
    "  process.stdout.write(body)",
    "}",
    "function response(id, result) { send({ jsonrpc: '2.0', id, result }) }",
    "function range() { return { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } } }",
    "function handle(message) {",
    "  if (!message || typeof message !== 'object' || message.id === undefined) return",
    "  if (message.method === 'initialize') return response(message.id, { capabilities: { textDocumentSync: 1, documentSymbolProvider: true, workspaceSymbolProvider: true, diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } })",
    "  if (message.method === 'textDocument/documentSymbol') return response(message.id, [{ name: 'workspaceSymbol', kind: 13, range: range(), selectionRange: range() }])",
    "  if (message.method === 'workspace/symbol') return response(message.id, [{ name: 'workspaceSymbol', kind: 13, location: { uri: message.params?.textDocument?.uri ?? 'file:///memory-harness.ts', range: range() } }])",
    "  if (message.method === 'textDocument/diagnostic') return response(message.id, { kind: 'full', items: [] })",
    "  if (message.method === 'shutdown') return response(message.id, null)",
    "  response(message.id, null)",
    "}",
    "function drain() {",
    "  while (true) {",
    "    const headerEnd = buffer.indexOf('\\r\\n\\r\\n')",
    "    if (headerEnd === -1) return",
    "    const header = buffer.subarray(0, headerEnd).toString('utf8')",
    "    const match = /Content-Length: (\\d+)/i.exec(header)",
    "    if (!match) { buffer = buffer.subarray(headerEnd + 4); continue }",
    "    const length = Number(match[1])",
    "    const start = headerEnd + 4",
    "    const end = start + length",
    "    if (buffer.length < end) return",
    "    const body = buffer.subarray(start, end).toString('utf8')",
    "    buffer = buffer.subarray(end)",
    "    handle(JSON.parse(body))",
    "  }",
    "}",
    "process.stdin.on('data', (chunk) => { buffer = Buffer.concat([buffer, chunk]); drain() })",
    "process.stdin.resume()",
    "",
  ].join("\n")
}
