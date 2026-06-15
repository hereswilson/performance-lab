import { readFile } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import {
  addRequiredTestsToOptimizationCampaignRepairPackage,
  createOptimizationCampaignRepairPackage,
  pathContains,
  type OptimizationCampaignRepairPackage,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { createJsonlArtifactStore } from "../infrastructure/jsonl-artifact-store.ts"
import {
  parseTargetAppConfig,
  resolveTargetAppAllowedPaths,
  type RunnerConfig,
  type RunSummary,
  type TargetAppConfig,
} from "../contracts/index.ts"
import { planNextAgentWorkflow, type AgentNextPlanReport } from "./agent-next-plan.ts"
import { runTargetFromConfig, type AgentTargetRunReport } from "./agent-target-improvement.ts"

export type AgentCampaignRunRequest = {
  schema_version: 1
  target_config: unknown
  campaign_request: unknown
}

export type AgentCampaignRunReport = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-campaign-run"
  status: "completed"
  safety: {
    target_execution_explicit: true
    provider_execution: false
    repair_execution: false
    attempt_append: false
    autonomous_repair_enabled: false
    telemetry_default: "off"
  }
  target_run: AgentTargetRunReport
  repair_package: {
    appended: ["evidence.jsonl", "agent-tasks.jsonl"]
    finding_id: string
    allowed_paths: string[]
    required_tests: string[]
  }
  next_plan: AgentNextPlanReport
  next_commands: string[][]
}

export async function runCampaignFromConfig(
  value: unknown,
  runTargetConfig: (config: RunnerConfig) => Promise<RunSummary>,
): Promise<AgentCampaignRunReport> {
  const request = parseCampaignRunRequest(value)
  const targetConfig = parseTargetAppConfig(request.target_config)
  const repairPackage = addRequiredTestsToOptimizationCampaignRepairPackage(
    createOptimizationCampaignRepairPackage(request.campaign_request),
    targetConfig.improvement_scope.required_tests,
  )
  assertCampaignRepairPackageWithinTargetScope(repairPackage, targetConfig)
  const targetRun = await runTargetFromConfig(targetConfig, runTargetConfig)
  const outputDir = targetRun.run.output_dir

  await assertCompleteCampaignRunDirectory(outputDir)
  await appendCampaignRepairPackage(outputDir, repairPackage)

  const nextPlan = await planNextAgentWorkflow(outputDir)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-campaign-run",
    status: "completed",
    safety: {
      target_execution_explicit: true,
      provider_execution: false,
      repair_execution: false,
      attempt_append: false,
      autonomous_repair_enabled: false,
      telemetry_default: "off",
    },
    target_run: targetRun,
    repair_package: {
      appended: ["evidence.jsonl", "agent-tasks.jsonl"],
      finding_id: repairPackage.task.finding_id,
      allowed_paths: repairPackage.task.allowed_paths,
      required_tests: repairPackage.task.required_tests,
    },
    next_plan: nextPlan,
    next_commands: campaignNextCommands(outputDir),
  }
}

export function campaignNextCommands(outputDir: string) {
  const supportCatalogPath = join(outputDir, "agent-adapter-support.json")
  return [
    ["performance-lab", "agent", "plan-next", outputDir],
    ["performance-lab", "agent", "adapter-readiness", outputDir, "<readiness-request-json-file>"],
    ["performance-lab", "agent", "review-attempt-id", outputDir, "<attempt-id>", "--decision", "<decision>"],
    ["performance-lab", "agent", "release-gate", "--support-catalog", supportCatalogPath],
    [
      "performance-lab",
      "agent",
      "run-attempt",
      outputDir,
      "<attempt-request-json-file>",
      "--support-catalog",
      supportCatalogPath,
    ],
    ["performance-lab", "agent", "attempts", outputDir],
    ["performance-lab", "agent", "verify-attempt", "<attempt-json-file>"],
  ]
}

export async function assertCampaignRepairPackageWithinRunScope(
  outputDir: string,
  repairPackage: OptimizationCampaignRepairPackage,
) {
  const scope = await readRunImprovementScope(outputDir)
  if (!scope) return
  assertCampaignRepairPackageWithinScope(repairPackage, scope)
}

export function assertCampaignRepairPackageWithinTargetScope(
  repairPackage: OptimizationCampaignRepairPackage,
  targetConfig: TargetAppConfig,
) {
  assertCampaignRepairPackageWithinScope(repairPackage, {
    source_root: targetConfig.improvement_scope.source_root,
    allowed_paths: targetConfig.improvement_scope.allowed_paths,
  })
}

function parseCampaignRunRequest(value: unknown): AgentCampaignRunRequest {
  if (!isObject(value)) throw new Error("agent campaign run request must be an object")
  if (value.schema_version !== 1) throw new Error("agent campaign run schema_version must be 1")
  if (!isObject(value.target_config)) throw new Error("agent campaign run target_config must be an object")
  if (!isObject(value.campaign_request)) throw new Error("agent campaign run campaign_request must be an object")
  return {
    schema_version: 1,
    target_config: value.target_config,
    campaign_request: value.campaign_request,
  }
}

async function appendCampaignRepairPackage(outputDir: string, repairPackage: OptimizationCampaignRepairPackage) {
  const store = createJsonlArtifactStore(outputDir)
  await store.appendEvidence(repairPackage.evidence)
  await store.appendAgentTask(repairPackage.task)
}

async function readRunImprovementScope(
  outputDir: string,
): Promise<{ source_root: string; allowed_paths: string[] } | undefined> {
  const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8")) as unknown
  if (!isObject(manifest) || !isObject(manifest.config)) return undefined
  const scope = manifest.config.agent_improvement_scope
  if (!isObject(scope)) return undefined
  if (typeof scope.source_root !== "string" || !Array.isArray(scope.allowed_paths)) {
    throw new Error("run manifest agent_improvement_scope is malformed")
  }
  if (!scope.allowed_paths.every((path) => typeof path === "string" && path.length > 0)) {
    throw new Error("run manifest agent_improvement_scope is malformed")
  }
  return { source_root: scope.source_root, allowed_paths: scope.allowed_paths }
}

function assertCampaignRepairPackageWithinScope(
  repairPackage: OptimizationCampaignRepairPackage,
  scope: { source_root: string; allowed_paths: string[] },
) {
  const sourceRoot = resolve(scope.source_root)
  const allowedPaths = scope.allowed_paths.map((path) => resolve(sourceRoot, path))
  const outsidePaths = repairPackage.task.allowed_paths.filter((path) => {
    const resolved = resolveCampaignPath(sourceRoot, path)
    return !allowedPaths.some((allowedPath) => pathContains(allowedPath, resolved))
  })
  if (outsidePaths.length > 0) {
    throw new Error(
      `optimization campaign allowed_paths must stay inside target improvement_scope: ${outsidePaths.join(", ")}`,
    )
  }
}

function resolveCampaignPath(sourceRoot: string, path: string) {
  return isAbsolute(path) ? resolve(path) : resolve(sourceRoot, path)
}

async function assertCompleteCampaignRunDirectory(outputDir: string) {
  for (const artifact of [
    "summary.json",
    "manifest.json",
    "evidence.jsonl",
    "agent-tasks.jsonl",
    "agent-attempts.jsonl",
    "model-evaluations.jsonl",
  ]) {
    try {
      await readFile(join(outputDir, artifact), "utf8")
    } catch {
      throw new Error(`output_dir is not a complete Performance Lab run directory: missing ${artifact}`)
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
