export const runAssessmentIds = [
  "correctness",
  "resources",
  "security",
  "reliability",
  "observability",
  "supply_chain",
  "startup",
  "compatibility",
  "accessibility",
  "agent_safety",
] as const

export type RunAssessmentId = (typeof runAssessmentIds)[number]
export const runAssessmentStatuses = ["supported", "warning", "failed", "partial", "skipped", "unknown"] as const
export type RunAssessmentStatus = (typeof runAssessmentStatuses)[number]

type AssessmentDefinition = {
  id: RunAssessmentId
  title: string
  default_profile: string
  profiles: string[]
  active_requires_explicit_opt_in: boolean
  [key: string]: unknown
}

export const runAssessmentDefinitions: AssessmentDefinition[] = [
  {
    id: "correctness",
    title: "Correctness and regression",
    purpose: "Proves behavior still works before accepting performance or memory repairs.",
    default_profile: "regression",
    profiles: ["regression", "smoke", "golden"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "required-before-accepted-repair",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Map target-specific test commands from improvement_scope into assessment results."],
  },
  {
    id: "resources",
    title: "Resource footprint",
    purpose: "Tracks CPU, disk, network, handles, sockets, threads, subprocesses, and runtime pressure beyond memory.",
    default_profile: "process-counters",
    profiles: ["process-counters", "native", "runtime"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Promote platform-specific CPU, disk, and network collectors behind capability descriptors."],
  },
  {
    id: "security",
    title: "Security",
    purpose: "Checks local security posture, dependency hygiene, config risk, secrets exposure, and safe scan boundaries.",
    default_profile: "passive",
    profiles: ["passive", "dependency", "runtime", "active"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: true,
    default_enabled: false,
    deferred_work: ["Add opt-in vulnerability database and active endpoint checks without making network required."],
  },
  {
    id: "reliability",
    title: "Reliability and stability",
    purpose: "Detects crashes, timeouts, cleanup failures, open handles, flaky workloads, and long-run degradation.",
    default_profile: "passive",
    profiles: ["passive", "soak", "stress"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Add repeat-run flake and soak summarization once campaign runs carry assessment history."],
  },
  {
    id: "observability",
    title: "Observability quality",
    purpose: "Checks whether logs, metrics, traces, profiles, and structured errors are useful and safely captured.",
    default_profile: "passive",
    profiles: ["passive", "otel-signals", "structured-errors"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Add target-declared OpenTelemetry signal checks without exporting telemetry by default."],
  },
  {
    id: "supply_chain",
    title: "Supply chain",
    purpose: "Covers SBOM inventory, vulnerable dependencies, license risk, provenance, lockfile drift, and package integrity.",
    default_profile: "inventory",
    profiles: ["inventory", "sbom", "provenance", "vulnerability"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Generate CycloneDX-compatible SBOMs and optional SLSA provenance checks."],
  },
  {
    id: "startup",
    title: "Startup and responsiveness",
    purpose: "Measures cold start, warm start, time-to-ready, first useful response, frame drops, and tail latency.",
    default_profile: "cold",
    profiles: ["cold", "warm", "responsiveness"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Unify target readiness probes across CLI, desktop, web, service, and extension targets."],
  },
  {
    id: "compatibility",
    title: "Compatibility",
    purpose: "Tracks operating system, runtime, browser, engine, language, and framework version coverage.",
    default_profile: "declared",
    profiles: ["declared", "matrix", "cross-platform"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Bind ecosystem coverage catalog entries to executable compatibility smoke descriptors."],
  },
  {
    id: "accessibility",
    title: "Accessibility and UX health",
    purpose: "Covers basic accessibility, layout instability, blocked interactions, readable errors, and UI responsiveness.",
    default_profile: "static",
    profiles: ["static", "interaction", "manual"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "opt-in",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Add UI-driver adapters before claiming broad accessibility coverage."],
  },
  {
    id: "agent_safety",
    title: "Agent safety",
    purpose: "Checks prompt, log, artifact, command, sandbox, provider, and repair-scope safety for agent workflows.",
    default_profile: "policy",
    profiles: ["policy", "artifact", "provider"],
    runs_with_modes: ["memory", "speed", "combined"],
    artifact: "assessments.json",
    repair_gate: "advisory",
    active_requires_explicit_opt_in: false,
    default_enabled: false,
    deferred_work: ["Summarize existing command, artifact, telemetry, and provider gates into assessment results."],
  },
]

export type RunAssessmentEntry = {
  id: RunAssessmentId
  title: string
  profile: string
  requested: boolean
  status: RunAssessmentStatus
  summary: string
  evidence_refs: string[]
  notes: string[]
  active_checks_enabled?: boolean
}

export type RunAssessmentArtifact = {
  schema_version: 1
  product: "performance-lab"
  purpose: "run-assessments"
  run_id: string
  output_dir: string
  generated_at: string
  measurement_mode: "memory" | "speed" | "combined"
  entries: RunAssessmentEntry[]
}

export function validateRunAssessmentPlan(value: unknown): string[] {
  if (value === undefined) return []
  if (!isObject(value)) return ["assessments must be an object"]
  return Object.entries(value).flatMap(([id, config]) => validateAssessmentConfig(id, config))
}

export function createRunAssessmentPlan(value: unknown): Record<string, unknown> {
  const violations = validateRunAssessmentPlan(value)
  if (violations.length > 0) throw new Error(`invalid assessment plan: ${violations.join("; ")}`)
  return (value ?? {}) as Record<string, unknown>
}

export function validateRunAssessmentArtifact(value: unknown): string[] {
  if (!isObject(value)) return ["run assessment artifact must be an object"]
  return [
    ...literal(value.schema_version, "schema_version", 1),
    ...literal(value.product, "product", "performance-lab"),
    ...literal(value.purpose, "purpose", "run-assessments"),
    ...requiredString(value, "run_id"),
    ...requiredString(value, "output_dir"),
    ...requiredString(value, "generated_at"),
    ...oneOf(value.measurement_mode, "measurement_mode", ["memory", "speed", "combined"]),
    ...validateAssessmentEntries(value.entries),
  ]
}

export function parseRunAssessmentArtifact(value: unknown): RunAssessmentArtifact {
  const violations = validateRunAssessmentArtifact(value)
  if (violations.length > 0) throw new Error(`invalid run assessment artifact: ${violations.join("; ")}`)
  return value as RunAssessmentArtifact
}

export function enabledRunAssessmentIds(plan: unknown): string[] {
  const input = isObject(plan) ? plan : {}
  return runAssessmentIds.filter((id) => {
    const config = input[id]
    return isObject(config) && config.enabled === true
  })
}

function validateAssessmentEntries(value: unknown): string[] {
  if (!Array.isArray(value)) return ["entries must be an array"]
  const counts = new Map<RunAssessmentId, number>()
  for (const entry of value) {
    if (isObject(entry) && isRunAssessmentId(entry.id)) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1)
  }
  return [
    ...value.flatMap((entry, index) => validateAssessmentEntry(entry, index)),
    ...runAssessmentIds.filter((id) => !counts.has(id)).map((id) => `entries missing ${id}`),
    ...[...counts.entries()].filter(([, count]) => count > 1).map(([id]) => `entries duplicate ${id}`),
  ]
}

function validateAssessmentEntry(value: unknown, index: number): string[] {
  const path = `entries[${index}]`
  if (!isObject(value)) return [`${path} must be an object`]
  return [
    ...oneOf(value.id, `${path}.id`, runAssessmentIds),
    ...requiredString(value, `${path}.title`),
    ...requiredString(value, `${path}.profile`),
    ...(typeof value.requested === "boolean" ? [] : [`${path}.requested must be a boolean`]),
    ...oneOf(value.status, `${path}.status`, runAssessmentStatuses),
    ...requiredString(value, `${path}.summary`),
    ...stringArray(value.evidence_refs, `${path}.evidence_refs`),
    ...stringArray(value.notes, `${path}.notes`),
    ...(value.active_checks_enabled === undefined || typeof value.active_checks_enabled === "boolean"
      ? []
      : [`${path}.active_checks_enabled must be a boolean`]),
  ]
}

function validateAssessmentConfig(id: string, value: unknown): string[] {
  const definition = runAssessmentDefinitions.find((assessment) => assessment.id === id)
  if (!definition) return [`unsupported assessment ${id}`]
  if (!isObject(value)) return [`assessments.${id} must be an object`]
  const profile = value.profile ?? definition.default_profile
  return [
    ...unsupportedFields(value, new Set(["enabled", "profile", "active_opt_in"]), `assessments.${id}`),
    ...(typeof value.enabled === "boolean" ? [] : [`assessments.${id}.enabled must be a boolean`]),
    ...(typeof profile === "string" && definition.profiles.includes(profile)
      ? []
      : [`assessments.${id}.profile must be one of ${definition.profiles.join(", ")}`]),
    ...(definition.active_requires_explicit_opt_in && profile === "active" && value.active_opt_in !== true
      ? [`assessments.${id}.active_opt_in must be true for active profile`]
      : []),
  ]
}

function isRunAssessmentId(value: unknown): value is RunAssessmentId {
  return typeof value === "string" && runAssessmentIds.includes(value as RunAssessmentId)
}

function literal(value: unknown, path: string, expected: string | number): string[] {
  return value === expected ? [] : [`${path} must be ${expected}`]
}

function requiredString(value: Record<string, unknown>, path: string) {
  const key = path.split(".").at(-1) ?? path
  return typeof value[key] === "string" && value[key].length > 0 ? [] : [`${path} must be a string`]
}

function oneOf(value: unknown, path: string, options: readonly string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${path} must be one of ${options.join(", ")}`]
}

function stringArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((entry) => typeof entry === "string") ? [] : [`${path} must contain only strings`]
}

function unsupportedFields(value: Record<string, unknown>, fields: Set<string>, path: string) {
  return Object.keys(value)
    .filter((key) => !fields.has(key))
    .map((key) => `unsupported field ${path}.${key}`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
