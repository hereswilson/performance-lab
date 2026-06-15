import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const variants = ["file-list", "find-file", "find-text", "file-status"] as const
type Variant = (typeof variants)[number]

export const fileRouteSlicesWorkload: Workload = {
  name: "file-route-slices",
  prepare: async (ctx) => {
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("file-route-slices.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      files: ctx.manifest.config.file_count,
      file_size_kb: ctx.manifest.config.file_size_kb,
      variants,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("file-route-slices.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of variants) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      ctx.addTarget({ pid: server.pid, label: `opencode-serve-${variant}`, snapshot_url: server.snapshot_url })

      try {
        await ctx.checkpoint(`file-route-slices.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`file-route-slices.${variant}.server.started`)
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await Promise.all(dirs.map((dir) => readVariant(ctx, server, variant, dir, step)))
          await ctx.sample(`file-route-slices.${variant}.pass.${step}`)
        }
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`file-route-slices.${variant}.server.stopped`, { pid: server.pid, variant })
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
  await ctx.measure(`file-route-slices.${variant}`, async () => {
    const response = await fetch(variantUrl(ctx, variant), {
      headers: { "x-opencode-directory": dir },
    })
    const body = await response.json().catch(() => undefined)
    await ctx.checkpoint(`file-route-slices.${variant}.read`, {
      variant,
      step,
      dir,
      status: response.status,
      entries: Array.isArray(body) ? body.length : undefined,
    })
  })
}

async function requestGc(ctx: Parameters<Workload["execute"]>[0], server: RunningProcess, variant: Variant) {
  if (!server.gc_url) {
    await ctx.checkpoint(`file-route-slices.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`file-route-slices.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`file-route-slices.${variant}.gc`)
}

function variantUrl(ctx: Parameters<Workload["execute"]>[0], variant: Variant) {
  const url = new URL(`http://127.0.0.1:${ctx.manifest.config.port}/${variantPath(variant)}`)
  for (const [key, value] of Object.entries(variantQuery(variant))) url.searchParams.set(key, value)
  return url.toString()
}

function variantPath(variant: Variant) {
  if (variant === "file-list") return "file"
  if (variant === "find-file") return "find/file"
  if (variant === "find-text") return "find"
  return "file/status"
}

function variantQuery(variant: Variant) {
  if (variant === "file-list") return { path: "src" }
  if (variant === "find-file") return { query: "file", type: "file", limit: "20" }
  if (variant === "find-text") return { pattern: "workspace" }
  return {}
}
