import { parseArgs } from "./args.ts"
import { runAgentReadinessCommand } from "./agent-readiness.ts"
import { compose, createAgentCliDependencies } from "./composition.ts"
import { runModuleCommand } from "./modules.ts"
import { type HarnessConfig } from "../core/config.ts"
import { runExperiment } from "../use-cases/run-experiment.ts"
import { type RunSummary } from "../core/run.ts"
import { createSuitePlan } from "../modules/suite-planning/PublicAPI/index.ts"
import { createRunnerApi, runnerConfigToHarnessConfig } from "../modules/runner-api/PublicAPI/index.ts"
import { type RunnerAPI, type RunnerConfig } from "../contracts/index.ts"
import { evaluateCiRegressionGate, type CiRegressionDecision } from "../modules/ci-regression/PublicAPI/index.ts"

type CliRunnerApi = Pick<RunnerAPI<HarnessConfig>, "run">
type LegacyRunCase = (config: HarnessConfig) => Promise<RunSummary>
type HeadlessRunnerConfig = HarnessConfig | RunnerConfig
export type CliRunResult = {
  summaries: RunSummary[]
  exit_code: number
  ci_regression?: CiRegressionDecision
}

export async function main() {
  const result = await runCliResult(Bun.argv.slice(2))
  if (result.exit_code !== 0) process.exitCode = result.exit_code
}

export async function runCli(
  argv: string[],
  runnerOrRunCase?: CliRunnerApi | LegacyRunCase,
  log: (message: string) => void = console.log,
) {
  return (await runCliResult(argv, runnerOrRunCase, log)).summaries
}

export async function runCliResult(
  argv: string[],
  runnerOrRunCase?: CliRunnerApi | LegacyRunCase,
  log: (message: string) => void = console.log,
): Promise<CliRunResult> {
  if (argv[0] === "agent") {
    await runAgentReadinessCommand(
      argv.slice(1),
      log,
      createAgentCliDependencies({ runTargetConfig: createAgentTargetRunner(runnerOrRunCase) }),
    )
    return { summaries: [], exit_code: 0 }
  }
  if (argv[0] === "modules") {
    await runModuleCommand(argv.slice(1), log)
    return { summaries: [], exit_code: 0 }
  }
  return runConfiguredResult(parseArgs(argv), runnerOrRunCase ?? createHeadlessRunnerApi(), log)
}

export async function runConfigured(
  config: HarnessConfig,
  runnerOrRunCase: CliRunnerApi | LegacyRunCase = createHeadlessRunnerApi(),
  log: (message: string) => void = console.log,
) {
  return (await runConfiguredResult(config, runnerOrRunCase, log)).summaries
}

export async function runConfiguredResult(
  config: HarnessConfig,
  runnerOrRunCase: CliRunnerApi | LegacyRunCase = createHeadlessRunnerApi(),
  log: (message: string) => void = console.log,
): Promise<CliRunResult> {
  const runner = normalizeRunner(runnerOrRunCase)
  if (!config.suite) {
    const summary = await runner.run(config)
    printSummary(summary, log)
    return createCliRunResult(config, [summary], log)
  }

  const plan = createSuitePlan(config)
  log(`memory harness suite: ${plan.name} (${plan.cases.length} runs)`)
  const summaries: RunSummary[] = []
  for (const [index, item] of plan.cases.entries()) {
    log(`memory harness suite case ${index + 1}/${plan.cases.length}: ${item.name}`)
    const summary = await runner.run(item.config)
    printSummary(summary, log)
    summaries.push(summary)
  }
  return createCliRunResult(config, summaries, log)
}

export function createHeadlessRunnerApi(): RunnerAPI<HeadlessRunnerConfig> {
  return createRunnerApi<HeadlessRunnerConfig>({
    run: (caseConfig) => runExperiment(compose(toHarnessConfig(caseConfig))),
    readJson: async <A>(path: string) => Bun.file(path).json() as Promise<A>,
    readJsonl,
    exists: (path) => Bun.file(path).exists(),
    writeText: (path, content) => Bun.write(path, content).then(() => undefined),
  })
}

async function readJsonl<A>(path: string) {
  return (await Bun.file(path).text())
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as A)
}

function normalizeRunner(runnerOrRunCase: CliRunnerApi | LegacyRunCase): CliRunnerApi {
  if (typeof runnerOrRunCase === "function") return { run: runnerOrRunCase }
  return runnerOrRunCase
}

function toHarnessConfig(config: HeadlessRunnerConfig): HarnessConfig {
  return "target" in config ? runnerConfigToHarnessConfig(config) : config
}

function createAgentTargetRunner(runnerOrRunCase?: CliRunnerApi | LegacyRunCase) {
  const injectedRunner = runnerOrRunCase ? normalizeRunner(runnerOrRunCase) : undefined
  let defaultRunner: RunnerAPI<HeadlessRunnerConfig> | undefined
  return async (config: RunnerConfig): Promise<RunSummary> => {
    const harnessConfig = toHarnessConfig(config)
    if (injectedRunner) return injectedRunner.run(harnessConfig)
    defaultRunner ??= createHeadlessRunnerApi()
    return defaultRunner.run(harnessConfig)
  }
}

export function printSummary(summary: RunSummary, log: (message: string) => void = console.log) {
  log(`memory harness complete: ${summary.output_dir}`)
  log(`peak RSS: ${summary.peak_rss_bytes ?? "n/a"}`)
  log(findingLine(summary))
}

function findingLine(summary: RunSummary) {
  const highest = (["critical", "warning", "info"] as const).find((severity) =>
    summary.findings.some((finding) => finding.severity === severity),
  )
  if (!highest) return `findings: ${summary.findings.length}`
  return `findings: ${summary.findings.length} (highest: ${highest})`
}

function createCliRunResult(config: HarnessConfig, summaries: RunSummary[], log: (message: string) => void): CliRunResult {
  const ciRegression = evaluateCiRegressionGate({ mode: config.ci_regression, summaries })
  printCiRegressionDecision(ciRegression, log)
  return {
    summaries,
    exit_code: ciRegression.exit_code,
    ...(ciRegression.status === "disabled" ? {} : { ci_regression: ciRegression }),
  }
}

function printCiRegressionDecision(decision: CiRegressionDecision, log: (message: string) => void) {
  if (decision.status === "disabled") return
  log(`ci regression: ${decision.status}${decision.exit_code === 0 ? "" : ` (exit ${decision.exit_code})`}`)
  for (const reason of decision.reasons) log(`ci regression reason: ${reason}`)
  for (const metric of decision.regressed_metrics) {
    log(
      [
        "ci regression metric:",
        metric.run_id,
        metric.label,
        metric.metric,
        `baseline=${formatMetricValue(metric.baseline)}`,
        `current=${formatMetricValue(metric.current)}`,
        `delta=${formatMetricValue(metric.delta)}`,
        `ratio=${formatMetricValue(metric.ratio)}`,
      ].join(" "),
    )
  }
}

function formatMetricValue(value: number | undefined) {
  return value === undefined ? "n/a" : String(value)
}
