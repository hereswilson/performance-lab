import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const variants = [
  "pty-shells",
  "pty-list",
  "pty-create-remove",
  "pty-dispose",
  "pty-websocket-abrupt-close",
  "pty-proxy-churn",
] as const
type Variant = (typeof variants)[number]

export const ptyLifecycleWorkload: Workload = {
  name: "pty-lifecycle",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("pty-lifecycle.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      variants: selectedVariants,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("pty-lifecycle.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of readSelectedVariants(ctx.manifest.config.slice_variants)) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      const label = `opencode-serve-pty-${variant}`
      ctx.addTarget({ pid: server.pid, label, snapshot_url: server.snapshot_url })

      try {
        await ctx.checkpoint(`pty-lifecycle.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`pty-lifecycle.${variant}.server.started`)
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await Promise.all(dirs.map((dir) => runVariantStep(ctx, variant, dir, step)))
          await ctx.sample(`pty-lifecycle.${variant}.pass.${step}`)
        }
        await Promise.all(dirs.map((dir) => disposeInstance(ctx, variant, dir)))
        await ctx.sample(`pty-lifecycle.${variant}.disposed`)
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant, label)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`pty-lifecycle.${variant}.server.stopped`, { pid: server.pid, variant })
      }
    }
  },
}

async function runVariantStep(ctx: Parameters<Workload["execute"]>[0], variant: Variant, dir: string, step: number) {
  await ctx.measure(`pty-lifecycle.${variant}`, async () => {
    if (variant === "pty-shells") return readRoute(ctx, variant, dir, step, "GET", "pty/shells")
    if (variant === "pty-list") return readRoute(ctx, variant, dir, step, "GET", "pty")
    const created = await readRoute(ctx, variant, dir, step, "POST", "pty", createPayload(dir, variant))
    const id = readPtyID(created.body)
    if (!id) return
    if (variant === "pty-websocket-abrupt-close" || variant === "pty-proxy-churn") {
      await Promise.all(
        Array.from({ length: variant === "pty-proxy-churn" ? Math.max(1, ctx.manifest.config.stalled_clients) : 1 }, () =>
          openAndClosePtyWebSocket(ctx, variant, dir, step, id),
        ),
      )
      return
    }
    if (variant === "pty-create-remove") {
      await readRoute(ctx, variant, dir, step, "GET", `pty/${id}`)
      await readRoute(ctx, variant, dir, step, "DELETE", `pty/${id}`)
    }
  })
}

async function openAndClosePtyWebSocket(
  ctx: Parameters<Workload["execute"]>[0],
  variant: Variant,
  dir: string,
  step: number,
  id: string,
) {
  const url = new URL(`ws://127.0.0.1:${ctx.manifest.config.port}/pty/${id}/connect`)
  url.searchParams.set("directory", dir)
  await new Promise<void>((resolve) => {
    const socket = new WebSocket(url.toString())
    const finish = () => resolve()
    const timer = setTimeout(() => {
      socket.close()
      finish()
    }, 250)
    socket.onopen = () => {
      clearTimeout(timer)
      socket.close(1000, "memory harness abrupt close")
      finish()
    }
    socket.onerror = () => {
      clearTimeout(timer)
      finish()
    }
  })
  await ctx.checkpoint(`pty-lifecycle.${variant}.websocket.closed`, { variant, step, dir, id })
}

async function readRoute(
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
  await ctx.checkpoint(`pty-lifecycle.${variant}.request`, {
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
  await ctx.checkpoint(`pty-lifecycle.${variant}.dispose`, { variant, dir, status: response.status })
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  label: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(`pty-lifecycle.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`pty-lifecycle.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`pty-lifecycle.${variant}.gc`, {
    memory_baseline_labels: [label],
    resource_baseline_labels: [label],
  })
}

function createPayload(dir: string, variant: Variant) {
  return {
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    cwd: dir,
    title: `memory-harness-${variant}`,
  }
}

function readPtyID(body: unknown) {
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
  if (unknown.length > 0) throw new Error(`unknown pty-lifecycle variant ${unknown.join(", ")}`)
  return input as Variant[]
}
