import { mkdir, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { type HarnessConfig } from "../../../core/config.ts"
import { type RunningProcess, type Workload, type WorkloadContext } from "../../../core/ports.ts"
import { resolveTargetEnv } from "../../../core/target-env.ts"
import { type DesktopAppDriver, type DesktopAppTarget } from "../../desktop-app/PublicAPI/index.ts"
import {
  normalizeUiTraceControl,
  normalizeUiTraceLevels,
  normalizeUiTraceScenarios,
  type UiTraceController,
  type UiTraceControl,
  type UiTraceRunArtifacts,
} from "../Domain/ui-trace.ts"

type CreateUiTraceWorkloadInput = {
  name: string
  label: string
  createDriver: (ctx: WorkloadContext) => DesktopAppDriver
  harnessEnv: (input: { port: number }) => Record<string, string>
  warmupMs: (durationMs: number) => number
  createTraceController: (input: { endpoint: string; control: UiTraceControl; timeout_ms: number }) => UiTraceController
  probeCdpEndpoint?: (endpoint: string) => Promise<boolean>
  resolveBrowserCommand?: () => Promise<string | undefined>
  allocateBrowserCdpPort?: () => Promise<number>
}

export function createUiTraceWorkload(input: CreateUiTraceWorkloadInput): Workload {
  return {
    name: input.name,
    prepare: (ctx) => ctx.checkpoint(`${input.name}.prepare`),
    execute: async (ctx) => {
      const config = ctx.manifest.config
      const levels = normalizeUiTraceLevels(config.ui_trace_levels)
      const scenarios = normalizeUiTraceScenarios(config.ui_trace_scenarios)
      const control = normalizeUiTraceControl(config.ui_trace_control, Boolean(config.cdp_endpoint))

      if (config.dry_run) {
        await writeUiTraceArtifacts(
          ctx.manifest.output_dir,
          skippedArtifacts({ config, workloadName: input.name, control, reason: "dry-run" }),
        )
        await ctx.checkpoint(`${input.name}.dry-run`)
        return
      }

      const driver = input.createDriver(ctx)
      const target = await driver.resolve({ cwd: ctx.manifest.repo_dir, config })
      if (!target) {
        await writeUiTraceArtifacts(
          ctx.manifest.output_dir,
          skippedArtifacts({
            config,
            workloadName: input.name,
            control,
            reason: "desktop command not configured and no repo-local desktop package found",
          }),
        )
        await ctx.checkpoint(`${input.name}.skipped`, {
          reason: "desktop command not configured and no repo-local desktop package found",
        })
        return
      }

      const targetEnv = resolveTargetEnv({
        config,
        harness_env: input.harnessEnv({ port: config.port }),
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
          timeout_ms: config.serve_start_timeout_ms,
        })
        if (result.exit_code === 0) continue
        await writeUiTraceArtifacts(
          ctx.manifest.output_dir,
          skippedArtifacts({ config, workloadName: input.name, control, reason: "desktop prestart failed" }),
        )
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
        await ctx.checkpoint(`${input.name}.started`, startedCheckpoint({ target, app, config, control }))
        await ctx.sample(`${input.name}.started`)
        await ctx.measure(`${input.name}.warmup`, () => sleep(input.warmupMs(config.duration_ms)))
        await ctx.sample(`${input.name}.warmup.complete`, {
          memory_baseline_labels: [input.label],
          resource_baseline_labels: [input.label],
        })

        const artifacts = await runTrace({ input, ctx, app, control, levels, scenarios }).catch((error) =>
          failedArtifacts({
            config,
            workloadName: input.name,
            control,
            reason: `trace failed: ${String(error)}`,
          }),
        )
        await writeUiTraceArtifacts(ctx.manifest.output_dir, artifacts)
        await appendScenarioMeasurements(ctx, input.name, artifacts)
        for (const scenario of artifacts.scenarios) {
          await ctx.sample(`${input.name}.scenario.${scenario.scenario_id}.complete`)
        }
        await ctx.sample(`${input.name}.trace.complete`)
      } catch (error) {
        primaryError = error
      } finally {
        cleanupError = await cleanupTarget({
          workloadName: input.name,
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

async function runTrace(input: {
  input: CreateUiTraceWorkloadInput
  ctx: WorkloadContext
  app: RunningProcess
  control: UiTraceControl
  levels: ReturnType<typeof normalizeUiTraceLevels>
  scenarios: ReturnType<typeof normalizeUiTraceScenarios>
}) {
  const config = input.ctx.manifest.config
  let endpoint = config.cdp_endpoint
  let browserSidecar: RunningProcess | undefined

  if (input.control === "browser-cdp" && !endpoint) {
    const sidecar = await startBrowserCdpSidecar(input)
    if (!sidecar) {
      await input.ctx.checkpoint(`${input.input.name}.trace.skipped`, {
        reason: "local browser CDP sidecar unavailable",
        control: input.control,
      })
      return skippedArtifacts({
        config,
        workloadName: input.input.name,
        control: input.control,
        reason: "local browser CDP sidecar unavailable",
      })
    }
    endpoint = sidecar.endpoint
    browserSidecar = sidecar.process
  }

  try {
    if (!endpoint || !["browser-cdp", "electron-cdp"].includes(input.control)) {
      await input.ctx.checkpoint(`${input.input.name}.trace.skipped`, {
        reason: "local CDP endpoint not configured",
        control: input.control,
      })
      return skippedArtifacts({
        config,
        workloadName: input.input.name,
        control: input.control,
        reason: "local CDP endpoint not configured",
      })
    }

    endpoint = await waitForCdpEndpoint({
      endpoint,
      timeout_ms: config.serve_start_timeout_ms,
      probe: input.input.probeCdpEndpoint ?? defaultProbeCdpEndpoint,
    })
    await sleep(input.control === "browser-cdp" ? 1_000 : 500)
    const controller = input.input.createTraceController({
      endpoint,
      control: input.control,
      timeout_ms: config.cdp_timeout_ms,
    })
    await input.ctx.checkpoint(`${input.input.name}.trace.started`, {
      control: input.control,
      endpoint,
      trace_levels: input.levels,
      scenarios: input.scenarios,
    })
    const artifacts = await controller.trace({
      workload_name: input.input.name,
      trace_levels: input.levels,
      scenarios: input.scenarios,
      scenario_budget_ms: config.ui_trace_scenario_budget_ms,
    })
    await input.ctx.checkpoint(`${input.input.name}.trace.complete`, {
      targets: artifacts.targets.length,
      scenarios: artifacts.scenarios.length,
      events: artifacts.events.length,
    })
    return artifacts
  } finally {
    if (browserSidecar) {
      await cleanupBrowserSidecar({
        workloadName: input.input.name,
        process: browserSidecar,
        checkpoint: input.ctx.checkpoint,
      })
    }
  }
}

async function startBrowserCdpSidecar(input: {
  input: CreateUiTraceWorkloadInput
  ctx: WorkloadContext
  app: RunningProcess
}) {
  const targetUrl = await discoverLocalAppUrl({
    stdout_log_path: input.app.stdout_log_path,
    stderr_log_path: input.app.stderr_log_path,
    timeout_ms: input.ctx.manifest.config.serve_start_timeout_ms,
  })
  if (!targetUrl) {
    await input.ctx.checkpoint(`${input.input.name}.browser-cdp.unavailable`, {
      reason: "local app URL not discovered from target process logs",
      stdout_log_path: input.app.stdout_log_path,
      stderr_log_path: input.app.stderr_log_path,
    })
    return undefined
  }

  const command = await (input.input.resolveBrowserCommand ?? resolveBrowserCommand)()
  if (!command) {
    await input.ctx.checkpoint(`${input.input.name}.browser-cdp.unavailable`, {
      reason: "local browser command not found",
      url: targetUrl,
    })
    return undefined
  }

  const port = await (input.input.allocateBrowserCdpPort ?? allocateLocalPort)()
  const endpoint = `http://127.0.0.1:${port}`
  const profileDir = join(input.ctx.manifest.output_dir, "browser-cdp-profile")
  await mkdir(profileDir, { recursive: true })
  const process = input.ctx.process_runner.start(command, browserCdpArgs({ port, profileDir, url: targetUrl }), {
    cwd: input.ctx.manifest.repo_dir,
    log_dir: join(input.ctx.manifest.output_dir, "process-logs"),
    log_name: `${input.input.name}.browser-cdp`,
  })
  await input.ctx.checkpoint(`${input.input.name}.browser-cdp.started`, {
    pid: process.pid,
    command,
    endpoint,
    url: targetUrl,
    stdout_log_path: process.stdout_log_path,
    stderr_log_path: process.stderr_log_path,
  })
  return { endpoint, process }
}

async function discoverLocalAppUrl(input: { stdout_log_path?: string; stderr_log_path?: string; timeout_ms: number }) {
  const deadline = Date.now() + Math.max(0, input.timeout_ms)
  while (true) {
    const text = [
      await readLogTail(input.stdout_log_path),
      await readLogTail(input.stderr_log_path),
    ].join("\n")
    const url = parseLocalAppUrl(text)
    if (url) return url
    if (Date.now() >= deadline) return undefined
    await sleep(Math.min(250, Math.max(1, deadline - Date.now())))
  }
}

async function readLogTail(path: string | undefined) {
  if (!path) return ""
  try {
    if (!(await Bun.file(path).exists())) return ""
    const text = await Bun.file(path).text()
    return text.slice(-64_000)
  } catch {
    return ""
  }
}

function parseLocalAppUrl(text: string) {
  const cleaned = stripAnsi(text)
  const matches = cleaned.match(/https?:\/\/(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/[^\s'"<)]*)?/gi) ?? []
  for (const match of matches) {
    const normalized = normalizeLocalUrl(match)
    if (normalized) return normalized
  }
  return undefined
}

function normalizeLocalUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.hostname === "localhost" || url.hostname === "0.0.0.0") url.hostname = "127.0.0.1"
    return url.toString()
  } catch {
    return undefined
  }
}

function stripAnsi(text: string) {
  return text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
}

function browserCdpArgs(input: { port: number; profileDir: string; url: string }) {
  return [
    `--remote-debugging-port=${input.port}`,
    `--user-data-dir=${input.profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-background-networking",
    "--headless=new",
    input.url,
  ]
}

async function resolveBrowserCommand() {
  const explicit = Bun.env.PERFORMANCE_LAB_BROWSER_COMMAND?.trim()
  if (explicit) return explicit
  for (const candidate of browserCommandCandidates()) {
    const resolved = await resolveCommandCandidate(candidate)
    if (resolved) return resolved
  }
  return undefined
}

function browserCommandCandidates() {
  if (process.platform === "win32") {
    const roots = [Bun.env.ProgramFiles, Bun.env["ProgramFiles(x86)"]].filter((value): value is string => Boolean(value))
    return [
      ...roots.map((root) => join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
      ...roots.map((root) => join(root, "Google", "Chrome", "Application", "chrome.exe")),
      "msedge",
      "chrome",
      "chrome.exe",
    ]
  }
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "google-chrome",
      "chromium",
      "msedge",
    ]
  }
  return ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "msedge"]
}

async function resolveCommandCandidate(command: string) {
  if (command.includes("/") || command.includes("\\")) return (await Bun.file(command).exists()) ? command : undefined
  const path = Bun.env.PATH ?? Bun.env.Path ?? ""
  const extensions = process.platform === "win32" ? windowsExecutableExtensions() : [""]
  for (const dir of path.split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const name = command.toLowerCase().endsWith(extension.toLowerCase()) ? command : `${command}${extension}`
      const fullPath = join(dir, name)
      if (await Bun.file(fullPath).exists()) return fullPath
    }
  }
  return undefined
}

function windowsExecutableExtensions() {
  const raw = Bun.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM"
  return raw
    .split(";")
    .map((value) => value.trim())
    .filter(Boolean)
}

async function allocateLocalPort() {
  const netModule = "node:net"
  const { createServer } = (await import(netModule)) as any
  return new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : undefined
      server.close(() => {
        if (port) resolve(port)
        else reject(new Error("failed to allocate local browser CDP port"))
      })
    })
  })
}

async function waitForCdpEndpoint(input: {
  endpoint: string
  timeout_ms: number
  probe: (endpoint: string) => Promise<boolean>
}) {
  const endpoints = cdpEndpointCandidates(input.endpoint)
  const timeoutMs = Math.max(0, input.timeout_ms)
  const deadline = Date.now() + timeoutMs
  while (true) {
    for (const endpoint of endpoints) {
      if (await input.probe(endpoint).catch(() => false)) return endpoint
    }
    if (Date.now() >= deadline) throw new Error(`CDP endpoint ${input.endpoint} not ready after ${timeoutMs}ms`)
    await sleep(Math.min(250, Math.max(1, deadline - Date.now())))
  }
}

function cdpEndpointCandidates(endpoint: string) {
  try {
    const url = new URL(endpoint)
    if (url.hostname !== "127.0.0.1") return [endpoint]
    const ipv6 = new URL(endpoint)
    ipv6.hostname = "[::1]"
    return [endpoint, ipv6.toString().replace(/\/$/, "")]
  } catch {
    return [endpoint]
  }
}

async function defaultProbeCdpEndpoint(endpoint: string) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 1_000)
  try {
    const response = await fetch(new URL("/json/version", endpoint), { signal: controller.signal })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}

async function cleanupBrowserSidecar(input: {
  workloadName: string
  process: RunningProcess
  checkpoint: (step: string, data?: unknown) => Promise<void>
}) {
  try {
    await input.process.stop()
    await input.checkpoint(`${input.workloadName}.browser-cdp.stopped`, { pid: input.process.pid })
  } catch (error) {
    await input
      .checkpoint(`${input.workloadName}.browser-cdp.cleanup.failed`, {
        pid: input.process.pid,
        error: String(error),
      })
      .catch(() => undefined)
  }
}

async function appendScenarioMeasurements(ctx: WorkloadContext, workloadName: string, artifacts: UiTraceRunArtifacts) {
  if (ctx.manifest.config.mode === "memory") return
  await Promise.all(
    artifacts.scenarios
      .filter((scenario) => scenario.status === "passed")
      .map((scenario) =>
        ctx.artifact_store.appendMeasurement({
          time: scenario.time,
          label: `${workloadName}.scenario.${scenario.scenario_id}`,
          duration_ms: scenario.duration_ms,
        }),
      ),
  )
}

function skippedArtifacts(input: {
  config: HarnessConfig
  workloadName: string
  control: UiTraceControl
  reason: string
}): UiTraceRunArtifacts {
  const now = new Date().toISOString()
  return {
    plan: {
      schema_version: 1,
      workload: "ui-trace",
      status: "skipped",
      control: {
        kind: input.control,
        ...(input.config.cdp_endpoint ? { endpoint: input.config.cdp_endpoint } : {}),
      },
      trace_levels: normalizeUiTraceLevels(input.config.ui_trace_levels),
      scenarios: normalizeUiTraceScenarios(input.config.ui_trace_scenarios),
      started_at: now,
      finished_at: now,
      skipped_reason: input.reason,
    },
    targets: [],
    scenarios: [],
    events: [
      {
        time: now,
        source: "workload",
        name: "ui-trace.skipped",
        data: { reason: input.reason },
      },
    ],
  }
}

function failedArtifacts(input: {
  config: HarnessConfig
  workloadName: string
  control: UiTraceControl
  reason: string
}): UiTraceRunArtifacts {
  const now = new Date().toISOString()
  return {
    plan: {
      schema_version: 1,
      workload: "ui-trace",
      status: "partial",
      control: {
        kind: input.control,
        ...(input.config.cdp_endpoint ? { endpoint: input.config.cdp_endpoint } : {}),
      },
      trace_levels: normalizeUiTraceLevels(input.config.ui_trace_levels),
      scenarios: normalizeUiTraceScenarios(input.config.ui_trace_scenarios),
      started_at: now,
      finished_at: now,
      skipped_reason: input.reason,
    },
    targets: [],
    scenarios: [],
    events: [
      {
        time: now,
        source: "workload",
        name: "ui-trace.failed",
        data: { reason: input.reason },
      },
    ],
  }
}

async function writeUiTraceArtifacts(outputDir: string, artifacts: UiTraceRunArtifacts) {
  await mkdir(outputDir, { recursive: true })
  await Promise.all([
    writeFile(join(outputDir, "ui-trace-plan.json"), `${JSON.stringify(artifacts.plan, null, 2)}\n`),
    writeFile(join(outputDir, "ui-targets.jsonl"), jsonl(artifacts.targets)),
    writeFile(join(outputDir, "ui-scenarios.jsonl"), jsonl(artifacts.scenarios)),
    writeFile(join(outputDir, "ui-trace-events.jsonl"), jsonl(artifacts.events)),
  ])
}

function startedCheckpoint(input: {
  target: DesktopAppTarget
  app: { pid: number; stdout_log_path?: string; stderr_log_path?: string }
  config: HarnessConfig
  control: UiTraceControl
}) {
  return {
    pid: input.app.pid,
    source: input.target.source,
    command: input.target.command,
    args: input.target.args,
    cwd: input.target.cwd,
    stdout_log_path: input.app.stdout_log_path,
    stderr_log_path: input.app.stderr_log_path,
    control: input.control,
    cdp_endpoint_configured: Boolean(input.config.cdp_endpoint),
  }
}

async function cleanupTarget(input: {
  workloadName: string
  pid: number
  removeTarget: () => Promise<void>
  stop: () => Promise<void>
  checkpoint: (step: string, data?: unknown) => Promise<void>
}) {
  const failures: Error[] = []
  try {
    await input.removeTarget()
  } catch (error) {
    failures.push(normalizeError(error))
  }
  try {
    await input.stop()
  } catch (error) {
    failures.push(normalizeError(error))
  }
  if (failures.length === 0) {
    await input.checkpoint(`${input.workloadName}.stopped`, { pid: input.pid })
    return
  }
  await input
    .checkpoint(`${input.workloadName}.cleanup.failed`, { pid: input.pid, error: failures.map(String).join("; ") })
    .catch(() => undefined)
  return failures[0]
}

function sleep(ms: number) {
  return Bun.sleep(Math.max(0, ms))
}

function jsonl(values: unknown[]) {
  return values.map((value) => JSON.stringify(value)).join("\n") + (values.length > 0 ? "\n" : "")
}

function normalizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}
