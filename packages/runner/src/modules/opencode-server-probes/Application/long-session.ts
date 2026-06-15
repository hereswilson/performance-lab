import { type Workload } from "../../../core/ports.ts"

export const longSessionWorkload: Workload = {
  name: "long-session",
  prepare: (ctx) => ctx.checkpoint("long-session.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("long-session.dry-run")
      return
    }

    const server = await ctx.opencode.startServe({
      repo_dir: ctx.manifest.repo_dir,
      port: ctx.manifest.config.port,
      output_dir: ctx.manifest.output_dir,
    })
    ctx.addTarget({ pid: server.pid, label: "opencode-serve", snapshot_url: server.snapshot_url })

    try {
      await ctx.checkpoint("long-session.server.started", {
        pid: server.pid,
        port: ctx.manifest.config.port,
        stdout_log_path: server.stdout_log_path,
        stderr_log_path: server.stderr_log_path,
      })
      await ctx.sample("long-session.server.started")

      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        await ctx.measure("long-session.session.create", async () => {
          const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
            method: "POST",
            headers: { "x-opencode-directory": ctx.manifest.repo_dir },
          })
          await ctx.checkpoint("long-session.session.create", { step, status: response.status })
        })
        await ctx.sample(`long-session.session.${step}`)
        await Bun.sleep(100)
      }
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      await ctx.sample("long-session.soak.complete")
    } finally {
      await ctx.removeTarget(server.pid)
      await server.stop()
      await ctx.checkpoint("long-session.server.stopped", { pid: server.pid })
    }
  },
}
