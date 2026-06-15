import { type Workload } from "../../../core/ports.ts"

export const shellOutputControlWorkload: Workload = {
  name: "shell-output-control",
  prepare: (ctx) => ctx.checkpoint("shell-output-control.prepare"),
  execute: async (ctx) => {
    for (const step of Array.from({ length: ctx.manifest.config.steps }, (_, index) => index + 1)) {
      await ctx.measure("shell-output-control.step", async () => {
        const result = await ctx.process_runner.run(process.execPath, [
          "-e",
          `for (let i = 0; i < 5000; i++) console.log("MEMTEST", ${step}, i, "x".repeat(200))`,
        ])
        await ctx.checkpoint("shell-output-control.step", {
          step,
          exit_code: result.exit_code,
          stdout_bytes: result.stdout.length,
          stderr_bytes: result.stderr.length,
        })
      })
    }
  },
}
