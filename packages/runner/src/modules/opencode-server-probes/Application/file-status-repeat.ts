import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Workload } from "../../../core/ports.ts"

export const fileStatusRepeatWorkload: Workload = {
  name: "file-status-repeat",
  prepare: async (ctx) => {
    await Promise.all(
      workspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index),
      ),
    )
    await ctx.checkpoint("file-status-repeat.prepare", { workspaces: ctx.manifest.config.workspace_count })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("file-status-repeat.dry-run")
      return
    }

    const server = await ctx.opencode.startServe({
      repo_dir: ctx.manifest.repo_dir,
      port: ctx.manifest.config.port,
      output_dir: ctx.manifest.output_dir,
    })
    ctx.addTarget({ pid: server.pid, label: "opencode-serve", snapshot_url: server.snapshot_url })

    try {
      await ctx.checkpoint("file-status-repeat.server.started", { pid: server.pid, port: ctx.manifest.config.port })
      await ctx.sample("file-status-repeat.server.started")
      const dirs = workspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        await Promise.all(dirs.map((dir) => readFileStatus(ctx, dir, step)))
        await ctx.sample(`file-status-repeat.pass.${step}`)
      }
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
    } finally {
      await ctx.removeTarget(server.pid)
      await server.stop()
      await ctx.checkpoint("file-status-repeat.server.stopped", { pid: server.pid })
    }
  },
}

async function readFileStatus(ctx: Parameters<Workload["execute"]>[0], dir: string, step: number) {
  await ctx.measure("file-status-repeat.file.status", async () => {
    const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/file/status`, {
      headers: { "x-opencode-directory": dir },
    })
    const body = await response.json().catch(() => undefined)
    await ctx.checkpoint("file-status-repeat.file.status", {
      step,
      dir,
      status: response.status,
      entries: Array.isArray(body) ? body.length : undefined,
    })
  })
}

function workspaceDirs(repoDir: string, count: number) {
  return Array.from({ length: count }, (_, index) => join(repoDir, `workspace-${String(index).padStart(3, "0")}`))
}

async function writeWorkspace(dir: string, index: number) {
  await mkdir(join(dir, "src"), { recursive: true })
  await writeFile(join(dir, "src", "index.ts"), `export const workspace${index} = ${index}\n`)
}
