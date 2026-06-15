import { type Workload } from "../../../core/ports.ts"

export const sseCloseWaitWorkload: Workload = {
  name: "sse-close-wait",
  prepare: (ctx) => ctx.checkpoint("sse-close-wait.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("sse-close-wait.dry-run")
      return
    }

    const server = await ctx.opencode.startServe({
      repo_dir: ctx.manifest.repo_dir,
      port: ctx.manifest.config.port,
      output_dir: ctx.manifest.output_dir,
    })
    ctx.addTarget({ pid: server.pid, label: "opencode-serve", snapshot_url: server.snapshot_url })
    const controllers = Array.from({ length: ctx.manifest.config.stalled_clients }, () => new AbortController())

    try {
      await ctx.checkpoint("sse-close-wait.server.started", { pid: server.pid, port: ctx.manifest.config.port })
      await ctx.sample("sse-close-wait.server.started")
      await Promise.all(
        controllers.map((controller, index) =>
          fetch(`http://127.0.0.1:${ctx.manifest.config.port}/event`, {
            signal: controller.signal,
            headers: { "x-opencode-directory": ctx.manifest.repo_dir },
          }).then(
            (response) => ctx.checkpoint("sse-close-wait.client.opened", { index, status: response.status }),
            (error) => ctx.checkpoint("sse-close-wait.client.failed", { index, error: String(error) }),
          ),
        ),
      )
      await ctx.sample("sse-close-wait.clients.opened")

      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        await ctx.measure("sse-close-wait.session.create", async () => {
          const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
            method: "POST",
            headers: { "x-opencode-directory": ctx.manifest.repo_dir },
          })
          await ctx.checkpoint("sse-close-wait.session.create", { step, status: response.status })
        })
      }

      await ctx.sample("sse-close-wait.before-abort")
      controllers.forEach((controller) => controller.abort())
      await ctx.sample("sse-close-wait.clients.aborted", baseline("opencode-serve"))
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
    } finally {
      controllers.forEach((controller) => controller.abort())
      await ctx.removeTarget(server.pid)
      await server.stop()
      await ctx.checkpoint("sse-close-wait.server.stopped", { pid: server.pid })
    }
  },
}

function baseline(label: string) {
  return { memory_baseline_labels: [label], resource_baseline_labels: [label] }
}
