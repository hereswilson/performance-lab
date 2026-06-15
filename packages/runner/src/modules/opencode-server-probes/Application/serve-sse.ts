import { type Workload } from "../../../core/ports.ts"

export const serveSseWorkload: Workload = {
  name: "serve-sse",
  prepare: (ctx) => ctx.checkpoint("serve-sse.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("serve-sse.dry-run")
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
      await ctx.checkpoint("serve-sse.server.started", {
        pid: server.pid,
        port: ctx.manifest.config.port,
        stdout_log_path: server.stdout_log_path,
        stderr_log_path: server.stderr_log_path,
      })

      await Promise.all(
        controllers.map((controller, index) =>
          fetch(`http://127.0.0.1:${ctx.manifest.config.port}/event`, {
            signal: controller.signal,
            headers: { "x-opencode-directory": ctx.manifest.repo_dir },
          }).then(
            (response) => ctx.checkpoint("serve-sse.client.opened", { index, status: response.status }),
            (error) => ctx.checkpoint("serve-sse.client.failed", { index, error: String(error) }),
          ),
        ),
      )

      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        await ctx.measure("serve-sse.session.create", () =>
          fetch(`http://127.0.0.1:${ctx.manifest.config.port}/session`, {
            method: "POST",
            headers: { "x-opencode-directory": ctx.manifest.repo_dir },
          }).then(
            (response) => ctx.checkpoint("serve-sse.session.create", { step, status: response.status }),
            (error) => ctx.checkpoint("serve-sse.session.failed", { step, error: String(error) }),
          ),
        )
        await Bun.sleep(250)
      }
    } finally {
      controllers.forEach((controller) => controller.abort())
      await ctx.removeTarget(server.pid)
      await server.stop()
      await ctx.checkpoint("serve-sse.server.stopped", { pid: server.pid })
    }
  },
}
