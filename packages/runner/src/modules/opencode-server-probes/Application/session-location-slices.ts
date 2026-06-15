import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const variants = [
  "session-list",
  "session-create-read",
  "prompt-no-reply",
  "prompt-async-no-reply",
  "session-dispose",
] as const
type Variant = (typeof variants)[number]

export const sessionLocationSlicesWorkload: Workload = {
  name: "session-location-slices",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("session-location-slices.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      variants: selectedVariants,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("session-location-slices.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of readSelectedVariants(ctx.manifest.config.slice_variants)) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      const label = `opencode-serve-session-${variant}`
      ctx.addTarget({ pid: server.pid, label, snapshot_url: server.snapshot_url })

      try {
        await ctx.checkpoint(`session-location-slices.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`session-location-slices.${variant}.server.started`)
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await Promise.all(dirs.map((dir) => runVariantStep(ctx, variant, dir, step)))
          await ctx.sample(`session-location-slices.${variant}.pass.${step}`)
        }
        await Promise.all(dirs.map((dir) => disposeInstance(ctx, variant, dir)))
        await ctx.sample(`session-location-slices.${variant}.disposed`)
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant, label)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`session-location-slices.${variant}.server.stopped`, { pid: server.pid, variant })
      }
    }
  },
}

async function runVariantStep(ctx: Parameters<Workload["execute"]>[0], variant: Variant, dir: string, step: number) {
  await ctx.measure(`session-location-slices.${variant}`, async () => {
    if (variant === "session-list") {
      await request(ctx, variant, dir, step, "GET", "session")
      await request(ctx, variant, dir, step, "GET", "session/status")
      return
    }

    const created = await request(ctx, variant, dir, step, "POST", "session")
    const sessionID = readSessionID(created.body)
    if (!sessionID) return
    if (variant === "session-create-read") {
      await request(ctx, variant, dir, step, "GET", `session/${sessionID}`)
      await request(ctx, variant, dir, step, "GET", `session/${sessionID}/message`)
      return
    }
    if (variant === "prompt-no-reply") {
      await request(ctx, variant, dir, step, "POST", `session/${sessionID}/message`, promptPayload(step))
      return
    }
    if (variant === "prompt-async-no-reply") {
      await request(ctx, variant, dir, step, "POST", `session/${sessionID}/prompt_async`, promptPayload(step))
    }
  })
}

async function request(
  ctx: Parameters<Workload["execute"]>[0],
  variant: Variant,
  dir: string,
  step: number,
  method: string,
  path: string,
  payload?: unknown,
) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-opencode-directory": dir,
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
  const body = await response.json().catch(() => undefined)
  await ctx.checkpoint(`session-location-slices.${variant}.request`, {
    variant,
    step,
    dir,
    method,
    path,
    status: response.status,
    entries: responseEntries(body),
  })
  return { status: response.status, body }
}

async function disposeInstance(ctx: Parameters<Workload["execute"]>[0], variant: Variant, dir: string) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/instance/dispose`, {
    method: "POST",
    headers: { "x-opencode-directory": dir },
  })
  await ctx.checkpoint(`session-location-slices.${variant}.dispose`, { variant, dir, status: response.status })
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  label: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(`session-location-slices.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`session-location-slices.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`session-location-slices.${variant}.gc`, {
    memory_baseline_labels: [label],
    resource_baseline_labels: [label],
  })
}

function promptPayload(step: number) {
  return {
    noReply: true,
    parts: [{ type: "text", text: `memory harness prompt ${step}` }],
  }
}

function readSessionID(body: unknown) {
  if (!body || typeof body !== "object") return undefined
  if (!("id" in body) || typeof body.id !== "string") return undefined
  return body.id
}

function responseEntries(body: unknown) {
  if (Array.isArray(body)) return body.length
  if (body && typeof body === "object") return Object.keys(body).length
}

function readSelectedVariants(input: string[]): Variant[] {
  if (input.length === 0) return [...variants]
  const valid = new Set<string>(variants)
  const unknown = input.filter((variant) => !valid.has(variant))
  if (unknown.length > 0) throw new Error(`unknown session-location-slices variant ${unknown.join(", ")}`)
  return input as Variant[]
}
