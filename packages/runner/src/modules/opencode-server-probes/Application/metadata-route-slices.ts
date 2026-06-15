import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const variants = [
  "agent",
  "command",
  "skill",
  "lsp",
  "formatter",
  "provider",
  "provider-auth",
  "experimental-tool-ids",
  "experimental-tool",
  "experimental-resource",
] as const
type Variant = (typeof variants)[number]

export const metadataRouteSlicesWorkload: Workload = {
  name: "metadata-route-slices",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map(async (dir, index) => {
        await writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb)
        await writeMetadataConfig(dir)
      }),
    )
    await ctx.checkpoint("metadata-route-slices.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      variants: selectedVariants,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("metadata-route-slices.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of readSelectedVariants(ctx.manifest.config.slice_variants)) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      const label = `opencode-serve-metadata-${variant}`
      ctx.addTarget({ pid: server.pid, label, snapshot_url: server.snapshot_url })

      try {
        await ctx.checkpoint(`metadata-route-slices.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`metadata-route-slices.${variant}.server.started`)
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await Promise.all(dirs.map((dir) => readVariant(ctx, server, variant, dir, step)))
          await ctx.sample(`metadata-route-slices.${variant}.pass.${step}`)
        }
        await Promise.all(dirs.map((dir) => disposeInstance(ctx, variant, dir)))
        await ctx.sample(`metadata-route-slices.${variant}.disposed`)
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant, label)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`metadata-route-slices.${variant}.server.stopped`, { pid: server.pid, variant })
      }
    }
  },
}

async function readVariant(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  dir: string,
  step: number,
) {
  await ctx.measure(`metadata-route-slices.${variant}`, async () => {
    const response = await fetch(variantUrl(ctx, variant), {
      headers: { "x-opencode-directory": dir },
    })
    await ctx.checkpoint(`metadata-route-slices.${variant}.read`, {
      variant,
      step,
      dir,
      status: response.status,
      entries: responseEntries(await response.json().catch(() => undefined)),
    })
  })
}

async function disposeInstance(
  ctx: Parameters<Workload["execute"]>[0],
  variant: Variant,
  dir: string,
) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/instance/dispose`, {
    method: "POST",
    headers: { "x-opencode-directory": dir },
  })
  await ctx.checkpoint(`metadata-route-slices.${variant}.dispose`, { variant, dir, status: response.status })
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  label: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(`metadata-route-slices.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`metadata-route-slices.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`metadata-route-slices.${variant}.gc`, {
    memory_baseline_labels: [label],
    resource_baseline_labels: [label],
  })
}

function variantUrl(ctx: Parameters<Workload["execute"]>[0], variant: Variant) {
  const url = new URL(`http://127.0.0.1:${ctx.manifest.config.port}/${variantPath(variant)}`)
  for (const [key, value] of Object.entries(variantQuery(variant))) url.searchParams.set(key, value)
  return url.toString()
}

function variantPath(variant: Variant) {
  if (variant === "provider-auth") return "provider/auth"
  if (variant === "experimental-tool-ids") return "experimental/tool/ids"
  if (variant === "experimental-tool") return "experimental/tool"
  if (variant === "experimental-resource") return "experimental/resource"
  return variant
}

function variantQuery(variant: Variant) {
  if (variant === "experimental-tool") return { provider: "test", model: "test-model" }
  return {}
}

function responseEntries(body: unknown) {
  if (Array.isArray(body)) return body.length
  if (body && typeof body === "object") return Object.keys(body).length
}

function readSelectedVariants(input: string[]): Variant[] {
  if (input.length === 0) return [...variants]
  const valid = new Set<string>(variants)
  const unknown = input.filter((variant) => !valid.has(variant))
  if (unknown.length > 0) throw new Error(`unknown metadata-route-slices variant ${unknown.join(", ")}`)
  return input as Variant[]
}

async function writeMetadataConfig(dir: string) {
  await mkdir(join(dir, ".opencode"), { recursive: true })
  await Bun.write(join(dir, ".opencode", "opencode.json"), JSON.stringify(providerConfig(), null, 2))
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
