import { basename, isAbsolute, join, resolve } from "node:path"
import { pathContains } from "./path-policy.ts"

type AgentCommandSummary = {
  name: string
  argv: string[]
}

type WholeAppProfileCampaignRequest = {
  schema_version: 1
  application?: {
    id?: string
    kind?: string
    entrypoints?: string[]
  }
  repo: {
    root: string
    allowed_paths: string[]
  }
  output_root?: string
  duration_ms?: number
  sample_ms?: number
  package_manager?: string
  runner?: {
    command: string
    args_prefix: string[]
  }
  package_json?: {
    name?: string
    scripts?: Record<string, string>
  }
  agent_commands?: AgentCommandSummary[]
}

type WholeAppWorkflow = {
  id: string
  kind: string
  source: "agent-command" | "package-script"
  command: string
  argv: string[]
  description: string
  included_by_default: true
  runnable_without_prior_artifacts: boolean
  required_context: string[]
}

type WholeAppApplication = {
  id: string
  kind: string
  entrypoints: string[]
}

type GeneratedOptimizationCampaignRequest = Record<string, unknown>
type GeneratedTargetAppConfig = Record<string, unknown>

type ParsedWholeAppProfileCampaignRequest = WholeAppProfileCampaignRequest & {
  repo: {
    root: string
    allowed_paths: string[]
  }
}

const DEFAULT_DURATION_MS = 60_000
const DEFAULT_SAMPLE_MS = 1_000
const DEFAULT_PEAK_RSS_BYTES = 512 * 1024 * 1024

const coldStartAgentCommands = new Set(["agent manifest", "agent readiness", "agent modes", "agent preflight", "agent tools"])
const protocolAgentCommands = new Set(["agent mcp-conformance", "agent protocol-conformance"])
const artifactReadAgentCommands = new Set([
  "agent orient",
  "agent plan-next",
  "agent summary",
  "agent tasks",
  "agent attempts",
  "agent call-tools",
  "agent adapter-scorecard",
])

export function planWholeAppProfileCampaign(value: unknown): unknown {
  const request = parseWholeAppProfileCampaignRequest(value)
  const application = applicationSummary(request)
  const workflows = uniqueWorkflows([
    ...agentCommandWorkflows(request),
    ...packageScriptWorkflows(request.package_json?.scripts ?? {}, request.package_manager ?? "bun"),
  ])
  if (workflows.length === 0) throw new Error("whole-app profile campaign requires at least one discoverable workflow")

  const targetConfigs = request.output_root
    ? workflows
        .filter((workflow) => workflow.runnable_without_prior_artifacts)
        .map((workflow) => ({
          workflow_id: workflow.id,
          target_config: targetConfigForWorkflow(request, application.id, workflow),
        }))
    : []
  const deferredWorkflows = workflows
    .filter((workflow) => !workflow.runnable_without_prior_artifacts)
    .map((workflow) => ({
      workflow_id: workflow.id,
      reason: workflow.required_context[0] ?? "requires additional workflow context",
    }))

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "whole-app-profile-campaign-plan",
    status: "ready",
    application,
    safety: {
      workflow_execution: false,
      provider_execution: false,
      repair_execution: false,
      autonomous_repair_enabled: false,
      telemetry_default: "off",
    },
    workflow_matrix: workflows,
    coverage_ledger: coverageLedgerForWorkflows(request, workflows),
    campaign_request: campaignRequestForWorkflows(request, application, workflows),
    target_configs: targetConfigs,
    deferred_workflows: deferredWorkflows,
    execution_strategy: {
      explicit_execution_required: true,
      run_each_target_config_with: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      artifact_workflows_require_completed_runs: true,
      next_step: "execute target configs, then run optimize-campaign or prepare-campaign-repair from stable evidence",
    },
  }
}

function parseWholeAppProfileCampaignRequest(value: unknown): ParsedWholeAppProfileCampaignRequest {
  if (!isObject(value)) throw new Error("whole-app profile campaign request must be an object")
  if (value.schema_version !== 1) throw new Error("whole-app profile campaign schema_version must be 1")
  if (!isObject(value.repo)) throw new Error("whole-app profile campaign repo must be an object")
  if (!isNonEmptyString(value.repo.root)) throw new Error("whole-app profile campaign repo.root is required")
  if (!isAbsolute(value.repo.root)) throw new Error("whole-app profile campaign repo.root must be an absolute path")
  const allowedPaths = stringArray(value.repo.allowed_paths, "whole-app profile campaign repo.allowed_paths", {
    nonEmpty: true,
  })
  const repoRoot = resolve(value.repo.root)
  validateAllowedPaths(repoRoot, allowedPaths)

  if (value.output_root !== undefined) {
    if (!isNonEmptyString(value.output_root)) throw new Error("whole-app profile campaign output_root must be a string")
    if (!isAbsolute(value.output_root)) throw new Error("whole-app profile campaign output_root must be an absolute path")
    if (pathContains(repoRoot, resolve(value.output_root))) {
      throw new Error("whole-app profile campaign output_root must not overlap repo.root")
    }
  }
  if (value.duration_ms !== undefined && !isNonNegativeNumber(value.duration_ms))
    throw new Error("whole-app profile campaign duration_ms must be a non-negative number")
  if (value.sample_ms !== undefined && !isNonNegativeNumber(value.sample_ms))
    throw new Error("whole-app profile campaign sample_ms must be a non-negative number")
  if (value.package_manager !== undefined && !isNonEmptyString(value.package_manager))
    throw new Error("whole-app profile campaign package_manager must be a non-empty string")
  if (value.runner !== undefined) validateRunner(value.runner)
  if (value.application !== undefined) validateApplication(value.application)
  if (value.package_json !== undefined) validatePackageJson(value.package_json)
  if (value.agent_commands !== undefined) validateAgentCommands(value.agent_commands)

  return value as ParsedWholeAppProfileCampaignRequest
}

function applicationSummary(request: ParsedWholeAppProfileCampaignRequest) {
  const packageName = safePackageName(request.package_json?.name)
  const id = request.application?.id ?? packageName ?? slug(basename(request.repo.root)) ?? "target-app"
  return {
    id,
    kind: request.application?.kind ?? "custom",
    entrypoints:
      request.application?.entrypoints ??
      (request.runner ? [[request.runner.command, ...request.runner.args_prefix].join(" ")] : packageEntrypoints(request)),
  }
}

function packageEntrypoints(request: ParsedWholeAppProfileCampaignRequest) {
  const scripts = Object.keys(request.package_json?.scripts ?? {})
  return scripts.length > 0 ? scripts.map((script) => `${request.package_manager ?? "bun"} run ${script}`) : ["unknown"]
}

function agentCommandWorkflows(request: ParsedWholeAppProfileCampaignRequest): WholeAppWorkflow[] {
  return (request.agent_commands ?? []).flatMap((command) => {
    if (coldStartAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-cold-start`,
          kind: "cold-start",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} cold start`,
          runnable_without_prior_artifacts: true,
        }),
      ]
    }
    if (protocolAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-protocol`,
          kind: "protocol",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} protocol smoke`,
          runnable_without_prior_artifacts: true,
        }),
      ]
    }
    if (artifactReadAgentCommands.has(command.name)) {
      return [
        createWorkflow({
          id: `agent-${agentCommandSlug(command.name)}-artifact-read`,
          kind: "artifact-read",
          source: "agent-command",
          argv: normalizeAgentArgv(command.argv, request),
          description: `${command.name} over completed run artifacts`,
          runnable_without_prior_artifacts: false,
          required_context: [artifactReadReason(command.name)],
        }),
      ]
    }
    return []
  })
}

function packageScriptWorkflows(scripts: Record<string, string>, packageManager: string): WholeAppWorkflow[] {
  return Object.keys(scripts)
    .sort()
    .flatMap((script) => {
      const kind = packageScriptKind(script)
      if (!kind) return []
      return [
        createWorkflow({
          id: `package-${slug(script)}`,
          kind,
          source: "package-script",
          argv: [packageManager, "run", script],
          description: `package script ${script}`,
          runnable_without_prior_artifacts: true,
        }),
      ]
    })
}

function packageScriptKind(script: string) {
  if (script === "verify") return "verify"
  if (script === "test" || script.startsWith("test:")) return "test"
  if (script === "lint" || script.startsWith("lint:")) return "validation"
  if (script === "typecheck" || script.startsWith("typecheck:")) return "validation"
  if (script === "docs:api:check") return "validation"
  return undefined
}

function createWorkflow(input: {
  id: string
  kind: string
  source: WholeAppWorkflow["source"]
  argv: string[]
  description: string
  runnable_without_prior_artifacts: boolean
  required_context?: string[]
}): WholeAppWorkflow {
  return {
    id: input.id,
    kind: input.kind,
    source: input.source,
    command: input.argv.join(" "),
    argv: input.argv,
    description: input.description,
    included_by_default: true,
    runnable_without_prior_artifacts: input.runnable_without_prior_artifacts,
    required_context: input.required_context ?? [],
  }
}

function coverageLedgerForWorkflows(
  request: ParsedWholeAppProfileCampaignRequest,
  workflows: WholeAppWorkflow[],
): Record<string, unknown> {
  const discoveredSurfaces: any[] = []
  const packageManager = request.package_manager ?? "bun"
  for (const script of Object.keys(request.package_json?.scripts ?? {}).sort()) {
    discoveredSurfaces.push({
      id: packageScriptSurfaceId(script),
      kind: "package-script",
      source: "package.json",
      name: script,
      command: `${packageManager} run ${script}`,
    })
  }
  for (const command of request.agent_commands ?? []) {
    discoveredSurfaces.push({
      id: agentCommandSurfaceId(command.name),
      kind: "agent-command",
      source: "request.agent_commands",
      name: command.name,
      command: normalizeAgentArgv(command.argv, request).join(" "),
    })
  }
  const workflowSurfaceIds = workflowSurfaceIdMap(request)
  const selectedSurfaceIds = new Set<string>()
  const selectedWorkloads: any[] = []
  for (const workflow of workflows) {
    const surfaceId = workflowSurfaceIds.get(workflow.id) ?? workflow.id
    selectedSurfaceIds.add(surfaceId)
    selectedWorkloads.push({
      surface_id: surfaceId,
      workflow_id: workflow.id,
      coverage: "planned-measurement",
      runnable_without_prior_artifacts: workflow.runnable_without_prior_artifacts,
    })
  }
  const skippedSurfaces: any[] = []
  for (const surface of discoveredSurfaces) {
    if (selectedSurfaceIds.has(surface.id)) continue
    skippedSurfaces.push({
      surface_id: surface.id,
      reason:
        surface.kind === "package-script"
          ? "package script name is not mapped to a profiling lane yet"
          : "agent command is not mapped to a profiling lane",
      follow_up:
        surface.kind === "package-script"
          ? "declare a target config or add a workload adapter for this script"
          : "add the agent command to the whole-app workflow classifier",
    })
  }

  return {
    schema_version: 1,
    status: "plan-only",
    discovered_surfaces: discoveredSurfaces,
    selected_workloads: selectedWorkloads,
    skipped_surfaces: skippedSurfaces,
    blind_spots: [
      {
        id: "runtime-source-coverage",
        status: "not-measured",
        reason: "plan-whole-app-campaign does not execute the target or collect runtime source coverage",
        follow_up: "run selected workloads, then compare loaded files, routes, spans, and source coverage where available",
      },
    ],
  }
}

function workflowSurfaceIdMap(request: ParsedWholeAppProfileCampaignRequest): Map<string, string> {
  const ids = new Map<string, string>()
  for (const script of Object.keys(request.package_json?.scripts ?? {})) {
    if (packageScriptKind(script)) ids.set(`package-${slug(script)}`, packageScriptSurfaceId(script))
  }
  for (const command of request.agent_commands ?? []) {
    const surfaceId = agentCommandSurfaceId(command.name)
    if (coldStartAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-cold-start`, surfaceId)
    } else if (protocolAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-protocol`, surfaceId)
    } else if (artifactReadAgentCommands.has(command.name)) {
      ids.set(`agent-${agentCommandSlug(command.name)}-artifact-read`, surfaceId)
    }
  }
  return ids
}

function campaignRequestForWorkflows(
  request: ParsedWholeAppProfileCampaignRequest,
  application: WholeAppApplication,
  workflows: WholeAppWorkflow[],
): GeneratedOptimizationCampaignRequest {
  const workflowIds = workflows.map((workflow) => workflow.id)
  const guardWorkloads = guardWorkloadIds(workflows)
  return {
    schema_version: 1,
    application,
    target_scope_id: "whole-app",
    scopes: [
      {
        id: "whole-app",
        level: "repo",
        description:
          "Whole application profiling sweep across CLI cold starts, protocol checks, artifact reads, tests, and verification.",
        allowed_paths: [...request.repo.allowed_paths],
        workloads: workflowIds,
        ...(guardWorkloads.length > 0 ? { guard_workloads: guardWorkloads } : {}),
      },
    ],
    objectives: [
      { metric: "duration_ms", direction: "minimize", weight: 0.4, baseline: request.duration_ms ?? DEFAULT_DURATION_MS },
      {
        metric: "peak_rss_bytes",
        direction: "minimize",
        weight: 0.35,
        baseline: DEFAULT_PEAK_RSS_BYTES,
      },
      { metric: "findings", direction: "minimize", weight: 0.25, baseline: 0, hard_max: 0 },
    ],
  }
}

function targetConfigForWorkflow(
  request: ParsedWholeAppProfileCampaignRequest,
  applicationId: string,
  workflow: WholeAppWorkflow,
): GeneratedTargetAppConfig {
  if (!request.output_root) throw new Error("whole-app profile campaign output_root is required for target configs")
  const [command, ...args] = workflow.argv
  if (!command) throw new Error(`whole-app profile workflow ${workflow.id} has no command`)
  const verificationCommand = `${request.package_manager ?? "bun"} run verify`
  return {
    schema_version: 1,
    target: {
      id: `${slug(applicationId)}-${workflow.id}`,
      kind: "self-profile",
      command,
      args,
      cwd: request.repo.root,
      env_policy: {
        mode: "allowlist",
        explicit: {},
        allowlist: ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"],
      },
    },
    measurement: {
      workload: "electron-pressure",
      mode: "combined",
      duration_ms: request.duration_ms ?? DEFAULT_DURATION_MS,
      cache_mode: "off",
      output_root: join(request.output_root, workflow.id),
      sample_ms: request.sample_ms ?? DEFAULT_SAMPLE_MS,
      cdp_metrics: false,
    },
    improvement_scope: {
      source_root: request.repo.root,
      allowed_paths: [...request.repo.allowed_paths],
      required_tests: [verificationCommand],
      verification: { command: verificationCommand },
    },
  }
}

function normalizeAgentArgv(argv: string[], request: ParsedWholeAppProfileCampaignRequest) {
  const withConcreteArgs = argv.map((part) => (part === "<repo-root>" ? request.repo.root : part))
  if (withConcreteArgs[0] !== "performance-lab" || !request.runner) return withConcreteArgs
  return [request.runner.command, ...request.runner.args_prefix, ...withConcreteArgs.slice(1)]
}

function guardWorkloadIds(workflows: WholeAppWorkflow[]) {
  const ids = workflows.map((workflow) => workflow.id)
  if (ids.includes("package-verify")) return ["package-verify"]
  if (ids.includes("package-test")) return ["package-test"]
  return []
}

function uniqueWorkflows(workflows: WholeAppWorkflow[]) {
  const seen = new Set<string>()
  return workflows.filter((workflow) => {
    if (seen.has(workflow.id)) return false
    seen.add(workflow.id)
    return true
  })
}

function artifactReadReason(commandName: string) {
  if (commandName === "agent adapter-scorecard") return "requires a completed run output directory and scorecard request"
  if (commandName === "agent call-tools") return "requires a completed run output directory and local tool script"
  return "requires a completed run output directory"
}

function agentCommandSlug(name: string) {
  return slug(name.replace(/^agent\s+/, ""))
}

function packageScriptSurfaceId(script: string) {
  return `package-script:${script}`
}

function agentCommandSurfaceId(name: string) {
  return `agent-command:${name}`
}

function slug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function safePackageName(value: unknown) {
  return typeof value === "string" && value.length > 0 ? slug(value.replace(/^@[^/]+\//, "")) : undefined
}

function validateAllowedPaths(repoRoot: string, allowedPaths: string[]) {
  for (const [index, allowedPath] of allowedPaths.entries()) {
    const resolved = resolve(repoRoot, allowedPath)
    if (!pathContains(repoRoot, resolved)) {
      throw new Error(`whole-app profile campaign repo.allowed_paths[${index}] must stay inside repo.root`)
    }
  }
}

function validateRunner(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign runner must be an object")
  if (!isNonEmptyString(value.command)) throw new Error("whole-app profile campaign runner.command is required")
  stringArray(value.args_prefix, "whole-app profile campaign runner.args_prefix")
}

function validateApplication(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign application must be an object")
  if (value.id !== undefined && !isNonEmptyString(value.id))
    throw new Error("whole-app profile campaign application.id must be a non-empty string")
  if (value.kind !== undefined && !isNonEmptyString(value.kind))
    throw new Error("whole-app profile campaign application.kind must be a non-empty string")
  if (value.entrypoints !== undefined)
    stringArray(value.entrypoints, "whole-app profile campaign application.entrypoints", { nonEmpty: true })
}

function validatePackageJson(value: unknown) {
  if (!isObject(value)) throw new Error("whole-app profile campaign package_json must be an object")
  if (value.name !== undefined && !isNonEmptyString(value.name))
    throw new Error("whole-app profile campaign package_json.name must be a non-empty string")
  if (value.scripts === undefined) return
  if (!isObject(value.scripts)) throw new Error("whole-app profile campaign package_json.scripts must be an object")
  for (const [name, script] of Object.entries(value.scripts)) {
    if (!isNonEmptyString(script)) {
      throw new Error(`whole-app profile campaign package_json.scripts.${name} must be a non-empty string`)
    }
  }
}

function validateAgentCommands(value: unknown) {
  if (!Array.isArray(value)) throw new Error("whole-app profile campaign agent_commands must be an array")
  for (const [index, command] of value.entries()) {
    if (!isObject(command)) throw new Error(`whole-app profile campaign agent_commands[${index}] must be an object`)
    if (!isNonEmptyString(command.name))
      throw new Error(`whole-app profile campaign agent_commands[${index}].name is required`)
    stringArray(command.argv, `whole-app profile campaign agent_commands[${index}].argv`, { nonEmpty: true })
  }
}

function stringArray(value: unknown, path: string, options?: { nonEmpty?: boolean }) {
  if (!Array.isArray(value)) throw new Error(`${path} must be an array`)
  if (options?.nonEmpty && value.length === 0) throw new Error(`${path} must be a non-empty array`)
  return value.map((item, index) => {
    if (!isNonEmptyString(item)) throw new Error(`${path}[${index}] must be a non-empty string`)
    return item
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}
