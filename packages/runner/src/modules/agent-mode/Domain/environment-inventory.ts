export type AgentExecutionPlatform = "windows" | "linux" | "macos" | "other"
export type AgentExecutionEnvironmentKind = "host" | "container" | "wsl" | "remote" | "registered"

export type AgentExecutionEnvironment = {
  id: string
  kind: AgentExecutionEnvironmentKind
  platform: AgentExecutionPlatform
  available: boolean
  arch?: string
  version?: string
  state?: string
  source?: string
  reason?: string
  resource_controls?: AgentExecutionResourceControls
}

export type AgentExecutionResourceControls = {
  cpu_limit: "hard" | "global" | "advisory" | "unsupported"
  memory_limit: "hard" | "global" | "advisory" | "unsupported"
  cpu_throttle: "hard" | "global" | "advisory" | "unsupported"
  mechanisms: string[]
  notes: string[]
}

export type AgentEnvironmentInventory = {
  schema_version: 1
  product: "performance-lab"
  purpose: "agent-environment-inventory"
  generated_at: string
  safety: {
    local_probe_only: true
    target_execution: false
    provider_execution: false
    repair_execution: false
    telemetry_export: false
  }
  environments: AgentExecutionEnvironment[]
}

export type AgentEnvironmentPolicy = {
  allowed_environment_ids?: string[]
  preferred_environment_ids?: string[]
  platform_preferences?: Partial<Record<AgentExecutionPlatform, string[]>>
}

export type AgentExecutionEnvironmentRef = Pick<AgentExecutionEnvironment, "id" | "kind" | "platform"> & {
  arch?: string
}

export function createAgentEnvironmentInventory(input: {
  generated_at?: string
  environments: AgentExecutionEnvironment[]
}): AgentEnvironmentInventory {
  const environments = uniqueEnvironments([...input.environments])
  if (!environments.some((environment) => environment.platform === "macos")) {
    environments.push({
      id: "macos",
      kind: "remote",
      platform: "macos",
      available: false,
      reason: "no local or registered macOS runner",
      resource_controls: {
        cpu_limit: "unsupported",
        memory_limit: "unsupported",
        cpu_throttle: "unsupported",
        mechanisms: [],
        notes: ["No local or registered macOS runner is available."],
      },
    })
  }

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "agent-environment-inventory",
    generated_at: input.generated_at ?? new Date().toISOString(),
    safety: {
      local_probe_only: true,
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      telemetry_export: false,
    },
    environments,
  }
}

export function parseAgentEnvironmentInventory(value: unknown): AgentEnvironmentInventory {
  const violations = validateAgentEnvironmentInventory(value)
  if (violations.length > 0) throw new Error(`invalid agent environment inventory: ${violations.join("; ")}`)
  return value as AgentEnvironmentInventory
}

export function parseAgentEnvironmentPolicy(value: unknown): AgentEnvironmentPolicy {
  const violations = validateAgentEnvironmentPolicy(value)
  if (violations.length > 0) throw new Error(`invalid agent environment policy: ${violations.join("; ")}`)
  return (value ?? {}) as AgentEnvironmentPolicy
}

export function selectAgentExecutionEnvironment(input: {
  inventory?: AgentEnvironmentInventory
  platform?: string
  policy?: AgentEnvironmentPolicy
}): AgentExecutionEnvironment | undefined {
  const platform = normalizeAgentPlatform(input.platform)
  if (!input.inventory || !platform) return undefined
  const available = input.inventory.environments.filter(
    (environment) =>
      environment.available && environment.platform === platform && environmentAllowed(environment, input.policy),
  )
  if (available.length === 0) return undefined

  const rankedIds = [
    ...(input.policy?.platform_preferences?.[platform] ?? []),
    ...(input.policy?.preferred_environment_ids ?? []),
  ]
  for (const id of rankedIds) {
    const environment = available.find((candidate) => candidate.id === id)
    if (environment) return environment
  }
  return available[0]
}

export function agentExecutionEnvironmentRef(
  environment: AgentExecutionEnvironment,
): AgentExecutionEnvironmentRef {
  return {
    id: environment.id,
    kind: environment.kind,
    platform: environment.platform,
    ...(environment.arch ? { arch: environment.arch } : {}),
  }
}

export function executionEnvironmentUnavailableReason(platform: string) {
  return `requires available ${platform} execution environment`
}

export function normalizeAgentPlatform(value: unknown): AgentExecutionPlatform | undefined {
  if (value === "windows" || value === "linux" || value === "macos" || value === "other") return value
  if (value === "win32") return "windows"
  if (value === "darwin") return "macos"
  return undefined
}

function validateAgentEnvironmentInventory(value: unknown): string[] {
  if (!isRecord(value)) return ["request must be an object"]
  return [
    ...(value.schema_version === 1 ? [] : ["schema_version must be 1"]),
    ...(value.product === "performance-lab" ? [] : ["product must be performance-lab"]),
    ...(value.purpose === "agent-environment-inventory" ? [] : ["purpose must be agent-environment-inventory"]),
    ...requiredString(value.generated_at, "generated_at"),
    ...validateEnvironmentSafety(value.safety),
    ...validateEnvironments(value.environments),
  ]
}

function validateAgentEnvironmentPolicy(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["policy must be an object"]
  const platformPreferences = value.platform_preferences
  return [
    ...optionalStringArray(value.allowed_environment_ids, "allowed_environment_ids"),
    ...optionalStringArray(value.preferred_environment_ids, "preferred_environment_ids"),
    ...(platformPreferences === undefined ? [] : validatePlatformPreferences(platformPreferences)),
  ]
}

function validateEnvironmentSafety(value: unknown): string[] {
  if (!isRecord(value)) return ["safety must be an object"]
  return [
    ...(value.local_probe_only === true ? [] : ["safety.local_probe_only must be true"]),
    ...(value.target_execution === false ? [] : ["safety.target_execution must be false"]),
    ...(value.provider_execution === false ? [] : ["safety.provider_execution must be false"]),
    ...(value.repair_execution === false ? [] : ["safety.repair_execution must be false"]),
    ...(value.telemetry_export === false ? [] : ["safety.telemetry_export must be false"]),
  ]
}

function validateEnvironments(value: unknown): string[] {
  if (!Array.isArray(value)) return ["environments must be an array"]
  return value.flatMap((environment, index) => validateEnvironment(environment, `environments[${index}]`))
}

function validateEnvironment(value: unknown, path: string): string[] {
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...requiredMetadataId(value.id, `${path}.id`),
    ...oneOf(value.kind, `${path}.kind`, ["host", "container", "wsl", "remote", "registered"]),
    ...oneOf(value.platform, `${path}.platform`, ["windows", "linux", "macos", "other"]),
    ...(typeof value.available === "boolean" ? [] : [`${path}.available must be a boolean`]),
    ...optionalString(value.arch, `${path}.arch`),
    ...optionalString(value.version, `${path}.version`),
    ...optionalString(value.state, `${path}.state`),
    ...optionalString(value.source, `${path}.source`),
    ...optionalString(value.reason, `${path}.reason`),
    ...validateResourceControls(value.resource_controls, `${path}.resource_controls`),
  ]
}

function validateResourceControls(value: unknown, path: string): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return [`${path} must be an object`]
  return [
    ...oneOf(value.cpu_limit, `${path}.cpu_limit`, ["hard", "global", "advisory", "unsupported"]),
    ...oneOf(value.memory_limit, `${path}.memory_limit`, ["hard", "global", "advisory", "unsupported"]),
    ...oneOf(value.cpu_throttle, `${path}.cpu_throttle`, ["hard", "global", "advisory", "unsupported"]),
    ...optionalStringArray(value.mechanisms, `${path}.mechanisms`),
    ...optionalStringArray(value.notes, `${path}.notes`),
  ]
}

function validatePlatformPreferences(value: unknown): string[] {
  if (!isRecord(value)) return ["platform_preferences must be an object"]
  const violations: string[] = []
  for (const [platform, ids] of Object.entries(value)) {
    if (!normalizeAgentPlatform(platform)) {
      violations.push(`platform_preferences.${platform} must be a known platform`)
      continue
    }
    violations.push(...optionalStringArray(ids, `platform_preferences.${platform}`))
  }
  return violations
}

function environmentAllowed(environment: AgentExecutionEnvironment, policy: AgentEnvironmentPolicy | undefined) {
  if (!policy?.allowed_environment_ids) return true
  return policy.allowed_environment_ids.includes(environment.id)
}

function uniqueEnvironments(environments: AgentExecutionEnvironment[]) {
  const seen = new Set<string>()
  return environments.filter((environment) => {
    if (seen.has(environment.id)) return false
    seen.add(environment.id)
    return true
  })
}

function requiredMetadataId(value: unknown, path: string) {
  if (typeof value !== "string" || value.length === 0) return [`${path} is required`]
  return /^[a-zA-Z0-9_.:-]+$/.test(value) ? [] : [`${path} must be a metadata-safe id`]
}

function requiredString(value: unknown, path: string) {
  return typeof value === "string" && value.length > 0 ? [] : [`${path} is required`]
}

function optionalString(value: unknown, path: string) {
  return value === undefined || typeof value === "string" ? [] : [`${path} must be a string`]
}

function optionalStringArray(value: unknown, path: string) {
  if (value === undefined) return []
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((entry) => typeof entry === "string" && entry.length > 0)
    ? []
    : [`${path} must contain non-empty strings`]
}

function oneOf(value: unknown, path: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${path} must be one of ${options.join(", ")}`]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
