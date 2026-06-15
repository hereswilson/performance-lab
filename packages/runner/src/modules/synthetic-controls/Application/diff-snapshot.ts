import { type Workload } from "../../../core/ports.ts"

export function createDiffSnapshotWorkload(input: {
  mutateSyntheticFile: (input: {
    repo_dir: string
    seed: string
    step: number
    file_count: number
    file_size_kb: number
  }) => Promise<void>
}): Workload {
  return {
    name: "diff-snapshot",
    prepare: (ctx) => ctx.checkpoint("diff-snapshot.prepare"),
    execute: async (ctx) => {
      for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
        await ctx.measure("diff-snapshot.step", async () => {
          await input.mutateSyntheticFile({
            repo_dir: ctx.manifest.repo_dir,
            seed: ctx.manifest.config.seed,
            step,
            file_count: ctx.manifest.config.file_count,
            file_size_kb: ctx.manifest.config.file_size_kb,
          })
          const stat = await ctx.process_runner.run("git", ["diff", "--stat"], { cwd: ctx.manifest.repo_dir })
          const patch = await ctx.process_runner.run(
            "git",
            ["diff", "--", `file-${String(step % ctx.manifest.config.file_count).padStart(4, "0")}.txt`],
            {
              cwd: ctx.manifest.repo_dir,
            },
          )
          await ctx.checkpoint("diff-snapshot.step", {
            step,
            stat_bytes: stat.stdout.length,
            patch_bytes: patch.stdout.length,
          })
        })
      }
    },
  }
}
