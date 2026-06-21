import {
  createRunAssessmentPlan,
  runAssessmentDefinitions,
  type RunAssessmentArtifact,
  type RunAssessmentEntry,
  type RunAssessmentId,
  type RunAssessmentStatus,
} from "../../../contracts/assessment.ts"
import { type EvidenceRecord } from "../../../contracts/index.ts"
import { type HarnessConfig } from "../../../core/config.ts"
import { type ResourceSample, type RunEvent, type RunManifest, type RunSummary } from "../../../core/run.ts"

export function createPassiveRunAssessments(input: {
  config: HarnessConfig
  manifest: RunManifest
  summary: RunSummary
  generated_at: string
  evidence: EvidenceRecord[]
  resources: ResourceSample[]
  run_events: RunEvent[]
}): RunAssessmentArtifact {
  const plan = createRunAssessmentPlan(input.config.assessments)
  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "run-assessments",
    run_id: input.summary.run_id,
    output_dir: input.summary.output_dir,
    generated_at: input.generated_at,
    measurement_mode: input.config.mode,
    entries: runAssessmentDefinitions.map((definition) =>
      assessmentEntry({
        id: definition.id,
        title: definition.title,
        default_profile: definition.default_profile,
        active_requires_explicit_opt_in: definition.active_requires_explicit_opt_in,
        request: requestedAssessment(plan[definition.id]),
        input,
      }),
    ),
  }
}

function assessmentEntry(input: {
  id: RunAssessmentId
  title: string
  default_profile: string
  active_requires_explicit_opt_in: boolean
  request: AssessmentRequest
  input: Parameters<typeof createPassiveRunAssessments>[0]
}): RunAssessmentEntry {
  const profile = input.request.profile ?? input.default_profile
  const activeChecksEnabled =
    input.active_requires_explicit_opt_in && profile === "active" && input.request.active_opt_in === true
  const common = {
    id: input.id,
    title: input.title,
    profile,
    requested: input.request.enabled,
  }

  switch (input.id) {
    case "correctness":
      return {
        ...common,
        ...correctnessAssessment(input.input),
      }
    case "resources":
      return {
        ...common,
        ...resourceAssessment(input.input),
      }
    case "security":
      return {
        ...common,
        active_checks_enabled: activeChecksEnabled,
        ...securityAssessment(input.request.enabled, activeChecksEnabled),
      }
    case "reliability":
      return {
        ...common,
        ...reliabilityAssessment(input.input),
      }
    case "observability":
      return {
        ...common,
        ...observabilityAssessment(input.input),
      }
    case "supply_chain":
      return {
        ...common,
        ...plannedOnlyAssessment(input.request.enabled, "Supply-chain checks have not run in this passive assessment."),
      }
    case "startup":
      return {
        ...common,
        ...startupAssessment(input.input),
      }
    case "compatibility":
      return {
        ...common,
        ...compatibilityAssessment(input.input),
      }
    case "accessibility":
      return {
        ...common,
        ...accessibilityAssessment(input.input),
      }
    case "agent_safety":
      return {
        ...common,
        ...agentSafetyAssessment(input.input),
      }
  }
}

function correctnessAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  if (input.config.agent_improvement_scope) {
    return result(
      "partial",
      "Verification commands are declared for repair handoff, but this passive assessment did not execute them.",
      ["manifest.json#agent_improvement_scope"],
      ["Run Repair Mode or explicit verification before accepting a source change."],
    )
  }
  return result("unknown", "No target-specific correctness gate was declared for this run.", [], [
    "Declare improvement_scope.required_tests to make correctness assessable.",
  ])
}

function resourceAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  if (input.resources.length > 0 || input.summary.resource_samples > 0) {
    return result("supported", "The run captured process resource counters.", [
      "resources.jsonl",
      "summary.json#resource_samples",
    ])
  }
  if (input.summary.samples > 0) {
    return result("partial", "The run captured memory samples but no broader resource counters.", [
      "samples.jsonl",
      "summary.json#samples",
    ])
  }
  return result("skipped", "Resource assessment was skipped because the run produced no resource or memory samples.")
}

function securityAssessment(requested: boolean, activeChecksEnabled: boolean) {
  if (activeChecksEnabled) {
    return result(
      "unknown",
      "Active security checks were explicitly requested, but no active scanner ran in this passive assessment.",
      [],
      ["Active checks require a separate explicit execution path."],
    )
  }
  if (requested) {
    return result("unknown", "Passive security assessment was requested, but passive checks are not implemented yet.", [], [
      "Telemetry and network export remain off by default.",
    ])
  }
  return result("skipped", "Security assessment was not requested; no active checks ran.", [], [
    "Active security checks require explicit opt-in.",
  ])
}

function reliabilityAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  const failureEvent = input.run_events.find((event) => event.event === "run.failed" || event.event === "cleanup.failed")
  if (failureEvent) {
    return result("failed", "The run recorded a failure event.", ["run-events.jsonl"], [
      `Failure event: ${failureEvent.event}`,
    ])
  }
  const highestFinding = highestFindingSeverity(input.summary)
  if (highestFinding === "critical") {
    return result("failed", "Critical findings were recorded for this run.", ["summary.json#findings", "evidence.jsonl"])
  }
  if (highestFinding === "warning") {
    return result("warning", "Warning findings were recorded for this run.", ["summary.json#findings", "evidence.jsonl"])
  }
  return result("supported", "The run completed and recorded lifecycle events without diagnostic findings.", [
    "run-events.jsonl",
    "summary.json#findings",
  ])
}

function observabilityAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  if (input.run_events.length > 0 && input.evidence.length > 0) {
    return result("supported", "The run produced lifecycle events and structured evidence records.", [
      "run-events.jsonl",
      "evidence.jsonl",
    ])
  }
  if (input.run_events.length > 0) {
    return result("partial", "The run produced lifecycle events but no structured evidence records.", ["run-events.jsonl"])
  }
  return result("unknown", "No run events were available to assess observability quality.")
}

function startupAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  const hasStartupMeasurement = Object.keys(input.summary.speed ?? {}).some((label) => /startup|cold|ready/i.test(label))
  if (hasStartupMeasurement) {
    return result("supported", "Startup or readiness timing was captured in speed measurements.", [
      "measurements.jsonl",
      "summary.json#speed",
    ])
  }
  return result("skipped", "Startup assessment was skipped because this workload did not emit startup timing.")
}

function compatibilityAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  return result(
    "partial",
    "The run recorded the current host and subject metadata, but no compatibility matrix was executed.",
    ["manifest.json#system", "manifest.json#subject"],
    [`Current platform: ${input.manifest.system.platform}/${input.manifest.system.arch}`],
  )
}

function accessibilityAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  if (input.summary.workload === "ui-trace") {
    return result("partial", "UI trace artifacts can inform UX health, but no accessibility adapter ran.", [
      "ui-trace-events.jsonl",
    ])
  }
  return result("skipped", "Accessibility assessment was skipped because this was not a UI trace workload.")
}

function agentSafetyAssessment(input: Parameters<typeof createPassiveRunAssessments>[0]) {
  const refs = ["manifest.json#config", "run-events.jsonl"]
  return result(
    "supported",
    "Agent safety policy is represented by local-only artifacts, default-off telemetry, and bounded repair metadata.",
    input.config.agent_improvement_scope ? [...refs, "manifest.json#agent_improvement_scope"] : refs,
    ["Autonomous repair remains disabled by default."],
  )
}

function plannedOnlyAssessment(requested: boolean, message: string) {
  return result(requested ? "unknown" : "skipped", message)
}

function result(
  status: RunAssessmentStatus,
  summary: string,
  evidence_refs: string[] = [],
  notes: string[] = [],
): Pick<RunAssessmentEntry, "status" | "summary" | "evidence_refs" | "notes"> {
  return { status, summary, evidence_refs, notes }
}

function highestFindingSeverity(summary: RunSummary) {
  if (summary.findings.some((finding) => finding.severity === "critical")) return "critical"
  if (summary.findings.some((finding) => finding.severity === "warning")) return "warning"
  return "info"
}

type AssessmentRequest = {
  enabled: boolean
  profile?: string
  active_opt_in?: boolean
}

function requestedAssessment(value: unknown): AssessmentRequest {
  if (!isObject(value)) return { enabled: false }
  return {
    enabled: value.enabled === true,
    ...(typeof value.profile === "string" ? { profile: value.profile } : {}),
    ...(value.active_opt_in === true ? { active_opt_in: true } : {}),
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
