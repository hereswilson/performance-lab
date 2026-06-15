import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Workload } from "../../../core/ports.ts"

export const fileReadRepeatWorkload: Workload = {
  name: "file-read-repeat",
  prepare: async (ctx) => {
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("file-read-repeat.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      files: ctx.manifest.config.file_count,
      file_size_kb: ctx.manifest.config.file_size_kb,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("file-read-repeat.dry-run")
      return
    }

    const server = await ctx.opencode.startServe({
      repo_dir: ctx.manifest.repo_dir,
      port: ctx.manifest.config.port,
      output_dir: ctx.manifest.output_dir,
    })
    ctx.addTarget({ pid: server.pid, label: "opencode-serve", snapshot_url: server.snapshot_url })

    try {
      await ctx.checkpoint("file-read-repeat.server.started", { pid: server.pid, port: ctx.manifest.config.port })
      await ctx.sample("file-read-repeat.server.started")
      const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        const file = `src/file-${String((step - 1) % ctx.manifest.config.file_count).padStart(3, "0")}.ts`
        await Promise.all(dirs.map((dir) => readFileContent(ctx, dir, file, step)))
        await ctx.sample(`file-read-repeat.pass.${step}`)
      }
      await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
    } finally {
      await ctx.removeTarget(server.pid)
      await server.stop()
      await ctx.checkpoint("file-read-repeat.server.stopped", { pid: server.pid })
    }
  },
}

async function readFileContent(ctx: Parameters<Workload["execute"]>[0], dir: string, file: string, step: number) {
  await ctx.measure("file-read-repeat.file.read", async () => {
    const response = await fetch(`http://127.0.0.1:${ctx.manifest.config.port}/file/content?path=${file}`, {
      headers: { "x-opencode-directory": dir },
    })
    const body = await response.json().catch(() => undefined)
    await ctx.checkpoint("file-read-repeat.file.read", {
      step,
      dir,
      file,
      status: response.status,
      content_bytes:
        typeof body === "object" && body && "content" in body && typeof body.content === "string"
          ? body.content.length
          : undefined,
    })
  })
}

export function fileWorkspaceDirs(repoDir: string, count: number) {
  return Array.from({ length: count }, (_, index) => join(repoDir, `workspace-${String(index).padStart(3, "0")}`))
}

export async function writeWorkspace(dir: string, workspace: number, fileCount: number, fileSizeKb: number) {
  await mkdir(join(dir, "src"), { recursive: true })
  await Promise.all(
    Array.from({ length: fileCount }, (_, index) =>
      writeFile(
        join(dir, "src", `file-${String(index).padStart(3, "0")}.ts`),
        fileSource(workspace, index, fileSizeKb),
      ),
    ),
  )
}

function fileSource(workspace: number, file: number, sizeKb: number) {
  const header = `export const workspace${workspace}File${file} = ${workspace + file}\n`
  return `${header}// ${"x".repeat(Math.max(0, sizeKb * 1024 - header.length - 3))}\n`
}
