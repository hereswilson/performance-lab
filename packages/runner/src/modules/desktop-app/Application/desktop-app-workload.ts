import { Cause, Effect } from "effect"
import { type Workload } from "../../../core/ports.ts"
import { resolveTargetEnv } from "../../../core/target-env.ts"
import { type DesktopAppDriver } from "../Domain/desktop-app.ts"

export function createDesktopAppWorkload(input: {
  name: string
  label: string
  createDriver: (ctx: Parameters<Workload["execute"]>[0]) => DesktopAppDriver
  harnessEnv: (input: { port: number }) => Record<string, string>
  warmupMs: (durationMs: number) => number
}): Workload {
  return {
    name: input.name,
    prepare: (ctx) => ctx.checkpoint(`${input.name}.prepare`),
    execute: async (ctx) => {
      if (ctx.manifest.config.dry_run) {
        await ctx.checkpoint(`${input.name}.dry-run`)
        return
      }
      const driver = input.createDriver(ctx)
      const target = await driver.resolve({ cwd: ctx.manifest.repo_dir, config: ctx.manifest.config })
      if (!target) {
        await ctx.checkpoint(`${input.name}.skipped`, {
          reason: "desktop command not configured and no repo-local desktop package found",
        })
        return
      }
      const durationMs = Math.max(0, ctx.manifest.config.duration_ms)
      const warmupMs = input.warmupMs(durationMs)
      const targetEnv = resolveTargetEnv({
        config: ctx.manifest.config,
        harness_env: input.harnessEnv({ port: ctx.manifest.config.port }),
        source_env: Bun.env,
      })
      for (const prestart of target.prestart) {
        await ctx.checkpoint(`${input.name}.prestart`, {
          command: prestart.command,
          args: prestart.args,
          cwd: prestart.cwd,
        })
        const result = await ctx.process_runner.run(prestart.command, prestart.args, {
          cwd: prestart.cwd,
          env: targetEnv.env,
          inherit_env: targetEnv.inherit_env,
          timeout_ms: ctx.manifest.config.serve_start_timeout_ms,
        })
        if (result.exit_code === 0) continue
        await ctx.checkpoint(`${input.name}.skipped`, {
          reason: "desktop prestart failed",
          command: result.command,
          args: result.args,
          exit_code: result.exit_code,
          stdout_tail: result.stdout.slice(-4_000),
          stderr_tail: result.stderr.slice(-4_000),
        })
        return
      }

      const app = await ctx.measure(`${input.name}.start`, async () =>
        driver.start({
          target,
          output_dir: ctx.manifest.output_dir,
          log_name: input.name,
          env: targetEnv.env,
          inherit_env: targetEnv.inherit_env,
        }),
      )

      let primaryError: unknown
      let cleanupError: Error | undefined
      try {
        ctx.addTarget({ pid: app.pid, label: input.label })
        await ctx.checkpoint(`${input.name}.started`, {
          pid: app.pid,
          source: target.source,
          command: target.command,
          args: target.args,
          cwd: target.cwd,
          stdout_log_path: app.stdout_log_path,
          stderr_log_path: app.stderr_log_path,
          warmup_ms: warmupMs,
          soak_ms: Math.max(0, durationMs - warmupMs),
        })
        await ctx.sample(`${input.name}.started`)
        await ctx.measure(`${input.name}.warmup`, () => sleep(warmupMs))
        await ctx.sample(`${input.name}.warmup.complete`, {
          memory_baseline_labels: [input.label],
          resource_baseline_labels: [input.label],
        })
        await ctx.measure(`${input.name}.soak`, () => sleep(Math.max(0, durationMs - warmupMs)))
        await ctx.sample(`${input.name}.soak.complete`)
      } catch (error) {
        primaryError = error
      } finally {
        cleanupError = await cleanupDesktopApp({
          workload_name: input.name,
          pid: app.pid,
          removeTarget: () => ctx.removeTarget(app.pid),
          stop: () => app.stop(),
          checkpoint: ctx.checkpoint,
        })
      }
      if (primaryError !== undefined) throw primaryError
      if (cleanupError) throw cleanupError
    },
  }
}

function sleep(ms: number) {
  return Effect.runPromise(Effect.sleep(Math.max(0, ms)))
}

async function cleanupDesktopApp(input: {
  workload_name: string
  pid: number
  removeTarget: () => Promise<void>
  stop: () => Promise<void>
  checkpoint: (step: string, data?: unknown) => Promise<void>
}) {
  const failures: Array<{ action: string; error: Error }> = []
  const removeTargetFailure = await cleanupAction("remove-target", input.removeTarget)
  if (removeTargetFailure) failures.push(removeTargetFailure)
  const stopFailure = await cleanupAction("stop", input.stop)
  if (stopFailure) failures.push(stopFailure)

  if (failures.length === 0) {
    await input.checkpoint(`${input.workload_name}.stopped`, { pid: input.pid })
    return
  }

  for (const failure of failures) {
    await input
      .checkpoint(`${input.workload_name}.cleanup.failed`, {
        action: failure.action,
        pid: input.pid,
        error: String(failure.error),
      })
      .catch(() => undefined)
  }
  return failures[0]?.error
}

async function cleanupAction(action: string, run: () => Promise<void>) {
  return Effect.runPromise(
    Effect.tryPromise({
      try: run,
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }).pipe(
      Effect.matchCause({
        onFailure: (cause) => ({
          action,
          error: normalizeError(Cause.squash(cause)),
        }),
        onSuccess: () => undefined,
      }),
    ),
  )
}

function normalizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}
