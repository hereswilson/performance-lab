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
]

type AssessmentDefinition = {
  id: string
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

export function enabledRunAssessmentIds(plan: unknown): string[] {
  const input = isObject(plan) ? plan : {}
  return runAssessmentIds.filter((id) => {
    const config = input[id]
    return isObject(config) && config.enabled === true
  })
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

function unsupportedFields(value: Record<string, unknown>, fields: Set<string>, path: string) {
  return Object.keys(value)
    .filter((key) => !fields.has(key))
    .map((key) => `unsupported field ${path}.${key}`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
