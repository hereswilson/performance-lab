import { type RunningProcess, type Workload } from "../../../core/ports.ts"
import { fileWorkspaceDirs, writeWorkspace } from "./file-read-repeat.ts"

const probeVariants = [
  "read-discard",
  "decode-discard",
  "filesystem-discard",
  "filesystem-json",
  "synthetic-json",
  "synthetic-text",
  "file-json",
  "file-text",
] as const
const typedProbeVariants = ["typed-synthetic-json", "typed-file-json", "typed-filesystem-json"] as const
const typedRawProbeVariants = ["typed-raw-file-json"] as const
const productionProbeVariants = [
  "production-context-json",
  "production-filesystem-discard",
  "production-json-typed",
] as const
const productionRawProbeVariants = ["production-json-raw"] as const
const productionNewProbeVariants = ["production-new-filesystem-discard", "production-new-json-typed"] as const
const productionNewRawProbeVariants = ["production-new-json-raw"] as const
const variants = [
  ...probeVariants,
  ...typedProbeVariants,
  ...typedRawProbeVariants,
  ...productionProbeVariants,
  ...productionRawProbeVariants,
  ...productionNewProbeVariants,
  ...productionNewRawProbeVariants,
  "production-json",
] as const
type Variant = (typeof variants)[number]

export const fileContentSlicesWorkload: Workload = {
  name: "file-content-slices",
  prepare: async (ctx) => {
    const selectedVariants = readSelectedVariants(ctx.manifest.config.slice_variants)
    await Promise.all(
      fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count).map((dir, index) =>
        writeWorkspace(dir, index, ctx.manifest.config.file_count, ctx.manifest.config.file_size_kb),
      ),
    )
    await ctx.checkpoint("file-content-slices.prepare", {
      workspaces: ctx.manifest.config.workspace_count,
      files: ctx.manifest.config.file_count,
      file_size_kb: ctx.manifest.config.file_size_kb,
      variants: selectedVariants,
      sample_every_steps: ctx.manifest.config.sample_every_steps,
    })
  },
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("file-content-slices.dry-run")
      return
    }

    const dirs = fileWorkspaceDirs(ctx.manifest.repo_dir, ctx.manifest.config.workspace_count)
    for (const variant of readSelectedVariants(ctx.manifest.config.slice_variants)) {
      const server = await ctx.opencode.startServe({
        repo_dir: ctx.manifest.repo_dir,
        port: ctx.manifest.config.port,
        output_dir: ctx.manifest.output_dir,
      })
      ctx.addTarget({ pid: server.pid, label: `opencode-serve-${variant}`, snapshot_url: server.snapshot_url })

      try {
        await ctx.checkpoint(`file-content-slices.${variant}.server.started`, {
          pid: server.pid,
          port: ctx.manifest.config.port,
          variant,
        })
        await ctx.sample(`file-content-slices.${variant}.server.started`)
        for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
          const file = `src/file-${String((step - 1) % ctx.manifest.config.file_count).padStart(3, "0")}.ts`
          await Promise.all(dirs.map((dir) => readVariant(ctx, server, variant, dir, file, step)))
          if (shouldSampleStep(step, ctx.manifest.config.steps, ctx.manifest.config.sample_every_steps))
            await ctx.sample(`file-content-slices.${variant}.pass.${step}`)
        }
        if (ctx.manifest.config.force_gc) await requestGc(ctx, server, variant)
        await Bun.sleep(Math.max(0, ctx.manifest.config.duration_ms))
      } finally {
        await ctx.removeTarget(server.pid)
        await server.stop()
        await ctx.checkpoint(`file-content-slices.${variant}.server.stopped`, { pid: server.pid, variant })
      }
    }
  },
}

function readSelectedVariants(input: string[]): Variant[] {
  if (input.length === 0) return [...variants]
  const valid = new Set<string>(variants)
  const unknown = input.filter((variant) => !valid.has(variant))
  if (unknown.length > 0) throw new Error(`unknown file-content-slices variant ${unknown.join(", ")}`)
  return input as Variant[]
}

function shouldSampleStep(step: number, steps: number, sampleEverySteps: number) {
  const interval = Math.max(1, Math.floor(sampleEverySteps))
  return step === steps || step % interval === 0
}

async function readVariant(
  ctx: Parameters<Workload["execute"]>[0],
  server: RunningProcess,
  variant: Variant,
  dir: string,
  file: string,
  step: number,
) {
  await ctx.measure(`file-content-slices.${variant}`, async () => {
    const response = await fetch(variantUrl(ctx, server, variant, file), {
      headers: { "x-opencode-directory": dir },
    })
    const contentBytes = await contentLength(response, variant)
    await ctx.checkpoint(`file-content-slices.${variant}.read`, {
      variant,
      step,
      dir,
      file,
      status: response.status,
      content_bytes: contentBytes,
    })
  })
}

async function requestGc(ctx: Parameters<Workload["execute"]>[0], server: RunningProcess, variant: Variant) {
  if (!server.gc_url) {
    await ctx.checkpoint(`file-content-slices.${variant}.gc.missing`)
    return
  }
  const response = await fetch(server.gc_url, { method: "POST" })
  await ctx.checkpoint(`file-content-slices.${variant}.gc`, { variant, status: response.status })
  await ctx.sample(`file-content-slices.${variant}.gc`)
}

function variantUrl(ctx: Parameters<Workload["execute"]>[0], server: RunningProcess, variant: Variant, file: string) {
  if (variant === "production-json") return `http://127.0.0.1:${ctx.manifest.config.port}/file/content?path=${file}`
  if (typedProbeVariants.includes(variant as (typeof typedProbeVariants)[number])) {
    if (!server.typed_file_probe_url) throw new Error("opencode serve did not expose the memory harness typed file probe URL")
    return probeUrl(server.typed_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (typedRawProbeVariants.includes(variant as (typeof typedRawProbeVariants)[number])) {
    if (!server.typed_raw_file_probe_url) {
      throw new Error("opencode serve did not expose the memory harness typed raw file probe URL")
    }
    return probeUrl(server.typed_raw_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (productionProbeVariants.includes(variant as (typeof productionProbeVariants)[number])) {
    if (!server.production_file_probe_url) {
      throw new Error("opencode serve did not expose the memory harness production file probe URL")
    }
    return probeUrl(server.production_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (productionRawProbeVariants.includes(variant as (typeof productionRawProbeVariants)[number])) {
    if (!server.production_raw_file_probe_url) {
      throw new Error("opencode serve did not expose the memory harness production raw file probe URL")
    }
    return probeUrl(server.production_raw_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (productionNewProbeVariants.includes(variant as (typeof productionNewProbeVariants)[number])) {
    if (!server.production_file_probe_url) {
      throw new Error("opencode serve did not expose the memory harness production file probe URL")
    }
    return probeUrl(server.production_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (productionNewRawProbeVariants.includes(variant as (typeof productionNewRawProbeVariants)[number])) {
    if (!server.production_raw_file_probe_url) {
      throw new Error("opencode serve did not expose the memory harness production raw file probe URL")
    }
    return probeUrl(server.production_raw_file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
  }
  if (!server.file_probe_url) throw new Error("opencode serve did not expose the memory harness file probe URL")
  return probeUrl(server.file_probe_url, variant, file, ctx.manifest.config.file_size_kb * 1024)
}

function probeUrl(base: string, variant: Variant, file: string, sizeBytes: number) {
  const url = new URL(base)
  url.searchParams.set("variant", variant)
  url.searchParams.set("path", file)
  url.searchParams.set("size_bytes", String(sizeBytes))
  return url.toString()
}

async function contentLength(response: Response, variant: Variant) {
  if (variant === "synthetic-text" || variant === "file-text") return (await response.text()).length
  const body = await response.json().catch(() => undefined)
  if (typeof body !== "object" || !body) return undefined
  if ("content" in body && typeof body.content === "string") return body.content.length
  if ("content_bytes" in body && typeof body.content_bytes === "number") return body.content_bytes
  if ("bytes" in body && typeof body.bytes === "number") return body.bytes
}
