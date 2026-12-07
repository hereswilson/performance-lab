#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join } from "node:path"

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const valueAfter = (flag) => {
  const index = args.indexOf(flag)
  if (index === -1) return undefined
  return args[index + 1]
}

const workspaceRoot = process.cwd()
const outputDir =
  valueAfter("--output-dir") ??
  join("tmp", "typescript-self-profile", new Date().toISOString().replace(/[:.]/g, "-"))
const diagnosticsJson = valueAfter("--diagnostics-json")
const generateTrace = hasFlag("--generate-trace")
const dryRun = hasFlag("--dry-run")

try {
  const summary = await createTypeScriptSelfProfile({
    outputDir,
    diagnosticsJson,
    generateTrace,
    dryRun,
  })
  process.stdout.write(`typescript self-profile complete: ${summary.summary_path}\n`)
  if (summary.status !== "pass") process.exitCode = 1
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}

export async function createTypeScriptSelfProfile(input) {
  const diagnostics = input.diagnosticsJson
    ? JSON.parse(await readFile(input.diagnosticsJson, "utf8"))
    : runDiagnosticsJson()
  const output = input.outputDir
  await mkdir(output, { recursive: true })

  const targets = []
  for (const target of diagnostics.targets ?? []) {
    const traceDir = join(output, "traces", target.label)
    const trace = await maybeRunTrace({
      target,
      traceDir,
      generateTrace: input.generateTrace,
      dryRun: input.dryRun,
    })
    targets.push({
      label: target.label,
      project: target.project,
      status: target.status,
      metrics: target.metrics,
      findings: target.findings ?? [],
      budget_policy: target.budget_policy,
      trace_command: trace.command,
      trace_status: trace.status,
      ...(trace.trace_dir ? { trace_dir: trace.trace_dir } : {}),
      ...(trace.exit_code !== undefined ? { trace_exit_code: trace.exit_code } : {}),
    })
  }

  const traceFailed = targets.some((target) => target.trace_status === "failed")
  const summaryPath = join(output, "summary.json")
  const summary = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    status: diagnostics.status === "pass" && !traceFailed ? "pass" : "fail",
    diagnostics_status: diagnostics.status,
    diagnostics_policy: "trace-before-budget-increase",
    raw_trace_policy: "local-only-review-before-sharing",
    generate_trace_requested: input.generateTrace,
    dry_run: input.dryRun,
    summary_path: summaryPath,
    targets,
    recommendations: recommendations(diagnostics, input.generateTrace),
  }

  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
  return summary
}

function runDiagnosticsJson() {
  const result = spawnSync(process.execPath, ["scripts/check-typescript-diagnostics.mjs", "--json"], {
    cwd: workspaceRoot,
    encoding: "utf8",
  })
  const output = result.stdout ?? ""
  try {
    return JSON.parse(output)
  } catch {
    throw new Error(`Unable to parse TypeScript diagnostics JSON:\n${output}${result.stderr ?? ""}`)
  }
}

async function maybeRunTrace(input) {
  const command = traceCommand(input.target, input.traceDir)
  if (!input.generateTrace) return { status: "not-requested", command }
  if (input.dryRun) return { status: "planned", command, trace_dir: input.traceDir }

  await mkdir(input.traceDir, { recursive: true })
  const tsc = join(workspaceRoot, "node_modules", ".bin", process.platform === "win32" ? "tsc.exe" : "tsc")
  if (!existsSync(tsc)) return { status: "failed", command, trace_dir: input.traceDir, exit_code: 127 }

  const result = spawnSync(
    tsc,
    ["-p", input.target.project, "--noEmit", "--extendedDiagnostics", "--generateTrace", input.traceDir],
    { cwd: workspaceRoot, encoding: "utf8" },
  )
  return {
    status: result.status === 0 ? "passed" : "failed",
    command,
    trace_dir: input.traceDir,
    exit_code: result.status ?? 1,
  }
}

function traceCommand(target, traceDir) {
  return `tsc -p ${target.project} --noEmit --extendedDiagnostics --generateTrace ${traceDir}`
}

function recommendations(diagnostics, generateTrace) {
  const findings = (diagnostics.targets ?? []).flatMap((target) => target.findings ?? [])
  if (findings.length > 0 && !generateTrace) {
    return [
      "Run this command again with --generate-trace before raising TypeScript diagnostics budgets.",
      "Prefer simplification over budget increases when traces point to duplicate contracts, heavy imports, large unions, or unnamed complex mapped/conditional types.",
    ]
  }
  if (generateTrace) {
    return ["Review trace summaries locally before sharing; raw trace output may contain local paths and project structure."]
  }
  return ["No diagnostics budget drift detected."]
}
