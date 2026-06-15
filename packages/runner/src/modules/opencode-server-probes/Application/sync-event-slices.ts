import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const variants = [
  "sync-replay-discard",
  "sync-history-json",
  "sse-backlog",
  "sse-fanout-close",
  "global-sse-fanout-close",
] as const
type Variant = (typeof variants)[number]

export const syncEventSlicesWorkload: Workload = {
  name: "sync-event-slices",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("sync-event-slices.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      events_per_replay: ctx.manifest.config.file_count,
      variants: selectedVariants,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("sync-event-slices.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of readSelectedVariants(ctx.manifest.config.slice_variants)) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      const label = `opencode-serve-${variant}`
      ctx.addTarget({ pid: server.pid, label, snapshot_url: server.snapshot_url })
      const controllers: AbortController[] = []

      try {
        await ctx.checkpoint(`sync-event-slices.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`sync-event-slices.${variant}.server.started`)
        if (isSseVariant(variant)) {
          controllers.push(...Array.from({ length: ctx.manifest.config.stalled_clients }, () => new AbortController()))
          await openSseClients(ctx, variant, dirs, controllers)
          await ctx.sample(`sync-event-slices.${variant}.clients.opened`)
        }

        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await Promise.all(dirs.map((dir) => runVariantStep(ctx, server, variant, dir, step)))
          await ctx.sample(`sync-event-slices.${variant}.pass.${step}`)
        }

        if (variant === "sse-fanout-close") {
          await Promise.all(dirs.map((dir) => disposeInstance(ctx, variant, dir)))
          await ctx.sample(`sync-event-slices.${variant}.disposed`)
        }
        if (isSseVariant(variant)) {
          await ctx.sample(`sync-event-slices.${variant}.before-abort`)
          controllers.forEach((controller) => controller.abort())
          await ctx.sample(`sync-event-slices.${variant}.clients.aborted`)
        } else {
          await Promise.all(dirs.map((dir) => disposeInstance(ctx, variant, dir)))
          await ctx.sample(`sync-event-slices.${variant}.disposed`)
        }
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant, label)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        controllers.forEach((controller) => controller.abort())
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`sync-event-slices.${variant}.server.stopped`, { pid: server.pid, variant })
      }
    }
  },
}

async function runVariantStep(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  dir: string,
  step: number,
) {
  if (variant === "sync-replay-discard" || variant === "sync-history-json") {
    const sessionID = sessionIDFor(dir, step)
    await ctx.measure(`sync-event-slices.${variant}.replay`, async () => {
      await postJson(ctx, variant, dir, step, "sync/replay", {
        directory: dir,
        events: syntheticEvents(sessionID, dir, step, Math.max(1, ctx.manifest.config.file_count)),
      })
    })
    if (variant === "sync-history-json") {
      await ctx.measure(`sync-event-slices.${variant}.history`, async () => {
        await postJson(ctx, variant, dir, step, "sync/history", {})
      })
    }
    return
  }

  await ctx.measure(`sync-event-slices.${variant}.session`, async () => {
    if (variant === "global-sse-fanout-close") {
      await emitGlobalEvents(ctx, server, variant)
      return
    }
    await postJson(ctx, variant, dir, step, "session", undefined)
  })
}

async function openSseClients(
  ctx: Parameters<Workload["execute"]>[0],
  variant: Variant,
  dirs: string[],
  controllers: AbortController[],
) {
  await Promise.all(
    controllers.map((controller, index) =>
      fetch(`http://127.0.0.1:${ctx.manifest.config.port}/${variant === "global-sse-fanout-close" ? "global/event" : "event"}`, {
        signal: controller.signal,
        headers: { "x-opencode-directory": dirs[index % dirs.length] ?? ctx.manifest.repo_dir },
      }).then(
        (response) => ctx.checkpoint(`sync-event-slices.${variant}.client.opened`, { index, status: response.status }),
        (error) => ctx.checkpoint(`sync-event-slices.${variant}.client.failed`, { index, error: String(error) }),
      ),
    ),
  )
}

async function emitGlobalEvents(ctx: Parameters<Workload["execute"]>[0], server: RunningProcess, variant: Variant) {
  const sizeBytes = Math.max(1, ctx.manifest.config.file_size_kb) * 1024
  const token = server.gc_url ? new URL(server.gc_url).searchParams.get("token") : "test"
  const response = await fetch(
    `http://127.0.0.1:${ctx.manifest.config.port}/__memory-harness/global-event?token=${encodeURIComponent(token ?? "")}&count=${ctx.manifest.config.file_count}&size_bytes=${sizeBytes}`,
    { method: "POST" },
  )
  const body = await response.json().catch(() => undefined)
  await ctx.checkpoint(`sync-event-slices.${variant}.global-event`, {
    variant,
    status: response.status,
    entries: responseEntries(body),
  })
}

async function postJson(
  ctx: Parameters<Workload["execute"]>[0],
  variant: Variant,
  dir: string,
  step: number,
  path: string,
  payload: unknown,
) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-opencode-directory": dir,
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
  const body = await response.json().catch(() => undefined)
  await ctx.checkpoint(`sync-event-slices.${variant}.request`, {
    variant,
    step,
    dir,
    path,
    status: response.status,
    entries: responseEntries(body),
  })
}

async function disposeInstance(ctx: Parameters<Workload["execute"]>[0], variant: Variant, dir: string) {
  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/instance/dispose`, {
    method: "POST",
    headers: { "x-opencode-directory": dir },
  })
  await ctx.checkpoint(`sync-event-slices.${variant}.dispose`, { variant, dir, status: response.status })
}

async function requestGc(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  label: string,
) {
  if (!server.gc_url) {
    await ctx.checkpoint(`sync-event-slices.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`sync-event-slices.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`sync-event-slices.${variant}.gc`, {
    memory_baseline_labels: [label],
    resource_baseline_labels: [label],
  })
}

function syntheticEvents(sessionID: string, dir: string, step: number, count: number) {
  const source = safeID(dir)
  return Array.from({ length: count }, (_, index) => ({
    id: `evt_memory_harness_${source}_${step}_${index}`,
    aggregateID: sessionID,
    seq: index + 1,
    type: "session.next.synthetic.1",
    data: {
      timestamp: Date.now() + index,
      sessionID,
      messageID: `msg_memory_harness_${step}_${index}`,
      text: `memory harness sync event ${step}/${index}`,
    },
  }))
}

function sessionIDFor(dir: string, step: number) {
  return `ses_memory_harness_${safeID(dir)}_${step}`
}

function safeID(value: string) {
  return value.replace(/[^a-zA-Z0-9]+/g, "_").slice(-80)
}

function isSseVariant(variant: Variant) {
  return variant === "sse-backlog" || variant === "sse-fanout-close" || variant === "global-sse-fanout-close"
}

function responseEntries(body: unknown) {
  if (Array.isArray(body)) return body.length
  if (body && typeof body === "object") return Object.keys(body).length
}

function readSelectedVariants(input: string[]): Variant[] {
  if (input.length === 0) return [...variants]
  const valid = new Set<string>(variants)
  const unknown = input.filter((variant) => !valid.has(variant))
  if (unknown.length > 0) throw new Error(`unknown sync-event-slices variant ${unknown.join(", ")}`)
  return input as Variant[]
}
