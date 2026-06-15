import { type RunningProcess, type Workload, type WorkloadContext } from "../../../core/ports.ts"

export const sessionResumeWorkload: Workload = {
  name: "session-resume",
  prepare: (ctx) => ctx.checkpoint("session-resume.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("session-resume.dry-run")
      return
    }

    const seedServer = await startServer(ctx, "seed")
    let seedStopped = false

    try {
      const sessions = await Promise.all(
        Array.from({ length: ctx.manifest.config.steps }, (_, index) =>
          ctx.measure("session-resume.session.create", async () => {
            const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
              method: "POST",
              headers: { "x-opencode-directory": ctx.manifest.repo_dir },
            })
            const body = await response.json().catch(() => undefined)
            await ctx.checkpoint("session-resume.session.create", { index, status: response.status, body })
            return typeof body === "object" && body && "id" in body && typeof body.id === "string" ? body.id : undefined
          }),
        ),
      )
      await ctx.sample("session-resume.seed.complete", baseline("opencode-serve-seed"))

      await stopServer(ctx, seedServer, "seed")
      seedStopped = true
      const replayServer = await startServer(ctx, "replay")
      try {
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          await ctx.measure("session-resume.session.list", async () => {
            const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
              headers: { "x-opencode-directory": ctx.manifest.repo_dir },
            })
            await ctx.checkpoint("session-resume.session.list", { step, status: response.status })
          })
          await Promise.all(
            sessions
              .filter((session): session is string => session !== undefined)
              .map((session) =>
                ctx.measure("session-resume.session.messages", async () => {
                  const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session/${session}/message`, {
                    headers: { "x-opencode-directory": ctx.manifest.repo_dir },
                  })
                  await ctx.checkpoint("session-resume.session.messages", { step, session, status: response.status })
                }),
              ),
          )
          await ctx.sample(
            `session-resume.replay.pass.${step}`,
            step === 1 ? baseline("opencode-serve-replay") : undefined,
          )
        }
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await stopServer(ctx, replayServer, "replay")
      }
    } finally {
      if (!seedStopped) await stopServer(ctx, seedServer, "seed")
    }
  },
}

async function startServer(ctx: WorkloadContext, phase: string) {
  const server = await ctx.opencode.startServe({
    repo_dir: ctx.manifest.repo_dir,
    port: ctx.manifest.config.port,
    output_dir: ctx.manifest.output_dir,
  })
  ctx.addTarget({ pid: server.pid, label: `opencode-serve-${phase}`, snapshot_url: server.snapshot_url })
  await ctx.checkpoint("session-resume.server.started", { phase, pid: server.pid, port: ctx.manifest.config.port })
  await ctx.sample(`session-resume.${phase}.server.started`)
  return server
}

async function stopServer(ctx: WorkloadContext, server: RunningProcess, phase: string) {
  await ctx.removeTarget(server.pid)
  await server.stop()
  await ctx.checkpoint("session-resume.server.stopped", { phase, pid: server.pid })
}

function baseline(label: string) {
  return { memory_baseline_labels: [label], resource_baseline_labels: [label] }
}
