#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const workspaceRoot = process.cwd()
const tsc = join(workspaceRoot, "node_modules", ".bin", process.platform === "win32" ? "tsc.exe" : "tsc")
const budgetPolicy = {
  id: "trace-before-budget-increase",
  doc: "docs/typescript-performance-policy.md",
  traceFlag: "--generateTrace",
}

const targets = [
  {
    label: "runner",
    project: "packages/runner/tsconfig.json",
    budgets: {
      files: 750,
      types: 80000,
      instantiations: 85000,
      memoryUsedK: 450000,
      checkTimeMs: 12000,
      totalTimeMs: 25000,
    },
    budgetPolicy,
    namedTypeDeclarations: {
      root: "packages/runner/src",
      defaultBudget: 20,
      fileBudgets: {
        "cli/agent-next-plan.ts": 25,
        "cli/agent-readiness.ts": 45,
        "contracts/agent.ts": 40,
        "contracts/target-capabilities.ts": 25,
        "core/ports.ts": 40,
        "modules/agent-mode/Domain/agent-interface-bakeoff.ts": 45,
        "modules/experiment-runner/Application/run-experiment.ts": 30,
      },
    },
  },
  {
    label: "opencode-adapter",
    project: "packages/opencode-adapter/tsconfig.json",
    budgets: {
      files: 600,
      // The opencode adapter gets modest headroom above the current count so one-digit
      // TypeScript noise does not block scoped work; keep it tight enough to catch drift.
      types: 26500,
      instantiations: 30000,
      memoryUsedK: 350000,
      checkTimeMs: 10000,
      totalTimeMs: 20000,
    },
    budgetPolicy,
  },
]

if (!existsSync(tsc)) {
  process.stderr.write(`TypeScript binary not found at ${tsc}\n`)
  process.exit(1)
}

const reports = targets.map(runTarget)
const failed = reports.some((report) => report.status === "fail")

if (hasFlag("--json")) {
  process.stdout.write(`${JSON.stringify({ status: failed ? "fail" : "pass", targets: reports }, null, 2)}\n`)
} else {
  for (const report of reports) {
    process.stdout.write(`${report.label}: ${report.status}\n`)
    process.stdout.write(
      `  files=${report.metrics.files} types=${report.metrics.types} instantiations=${report.metrics.instantiations} memoryK=${report.metrics.memoryUsedK} checkMs=${report.metrics.checkTimeMs} totalMs=${report.metrics.totalTimeMs}\n`,
    )
    for (const finding of report.findings) {
      process.stdout.write(`  - ${finding.metric}: ${finding.actual} > ${finding.budget}\n`)
    }
    if (report.findings.length > 0) {
      process.stdout.write(
        `  policy=${report.budget_policy.id} doc=${report.budget_policy.doc} trace="${report.trace_command}"\n`,
      )
    }
  }
}

if (failed) process.exitCode = 1

function runTarget(target) {
  const result = spawnSync(tsc, ["-p", target.project, "--noEmit", "--extendedDiagnostics"], {
    cwd: workspaceRoot,
    encoding: "utf8",
  })
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`
  if (result.status !== 0) {
    process.stderr.write(output)
    return {
      label: target.label,
      project: target.project,
      status: "fail",
      metrics: parseTypeScriptExtendedDiagnostics(output),
      findings: [{ metric: "typecheck", actual: result.status ?? 1, budget: 0 }],
      budget_policy: target.budgetPolicy,
      trace_command: traceCommand(target),
    }
  }
  const metrics = parseTypeScriptExtendedDiagnostics(output)
  const findings = Object.entries(target.budgets).flatMap(([metric, budget]) => {
    const actual = metrics[metric]
    if (typeof actual !== "number") return [{ metric, actual: "missing", budget }]
    return actual > budget ? [{ metric, actual, budget }] : []
  })
  findings.push(...namedTypeDeclarationFindings(target.namedTypeDeclarations))
  return {
    label: target.label,
    project: target.project,
    status: findings.length === 0 ? "pass" : "fail",
    metrics,
    findings,
    budget_policy: target.budgetPolicy,
    trace_command: traceCommand(target),
  }
}

function traceCommand(target) {
  return `tsc -p ${target.project} --noEmit ${target.budgetPolicy.traceFlag} tmp/typescript-traces/${target.label}`
}

function parseTypeScriptExtendedDiagnostics(output) {
  const parsers = [
    ["files", /^Files:\s+([\d,]+)/m, "count"],
    ["types", /^Types:\s+([\d,]+)/m, "count"],
    ["instantiations", /^Instantiations:\s+([\d,]+)/m, "count"],
    ["memoryUsedK", /^Memory used:\s+([\d,]+)K/m, "count"],
    ["checkTimeMs", /^Check time:\s+([\d.]+)s/m, "seconds"],
    ["totalTimeMs", /^Total time:\s+([\d.]+)s/m, "seconds"],
  ]
  return Object.fromEntries(
    parsers.flatMap(([key, pattern, unit]) => {
      const match = output.match(pattern)
      if (!match) return []
      const value = Number(match[1].replace(/,/g, ""))
      return [[key, unit === "seconds" ? Math.round(value * 1000) : value]]
    }),
  )
}

function namedTypeDeclarationFindings(policy) {
  if (!policy) return []
  const root = join(workspaceRoot, policy.root)
  return files(root)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => {
      const relativePath = normalizePath(relative(root, file))
      const count = namedTypeDeclarationCount(readFileSync(file, "utf8"))
      const budget = policy.fileBudgets[relativePath] ?? policy.defaultBudget
      return count > budget ? [{ metric: `namedTypes:${relativePath}`, actual: count, budget }] : []
    })
}

function files(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

function namedTypeDeclarationCount(source) {
  const pattern =
    /^(?:export\s+)?(?:type\s+\w+(?:<[^=]+>)?\s*=|interface\s+\w+(?:<[^>{]+>)?\s*(?:extends\b|{)|enum\s+\w+\s*{)/
  let count = 0
  for (const line of source.split(/\r?\n/)) {
    if (pattern.test(line.trim())) count += 1
  }
  return count
}

function normalizePath(path) {
  return path.replace(/\\/g, "/")
}
