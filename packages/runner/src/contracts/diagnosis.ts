export type DiagnosisArtifact = {
  entries: Array<
    {
      finding_id: string
      selected_cause?: Record<string, unknown>
      selected_playbook?: Record<string, unknown>
    }
  >
}

export function createDiagnosisArtifact(input: unknown): DiagnosisArtifact {
  if (!isObject(input)) throw new Error("diagnosis artifact must be an object")
  if (input.schema_version !== 1) throw new Error("diagnosis schema_version must be 1")
  if (input.product !== "performance-lab") throw new Error("diagnosis product must be performance-lab")
  if (input.purpose !== "shared-diagnosis") throw new Error("diagnosis purpose must be shared-diagnosis")
  if (typeof input.generated_at !== "string" || !input.generated_at) throw new Error("diagnosis generated_at is required")
  if (typeof input.output_dir !== "string" || !input.output_dir) throw new Error("diagnosis output_dir is required")
  if (!isObject(input.knowledge_pack)) throw new Error("diagnosis knowledge_pack must be an object")
  if (typeof input.knowledge_pack.id !== "string" || typeof input.knowledge_pack.version !== "string") {
    throw new Error("diagnosis knowledge_pack id and version are required")
  }
  if (!isObject(input.policy)) throw new Error("diagnosis policy must be an object")
  if (input.policy.normal_mode !== "advisory-only") throw new Error("diagnosis normal_mode must be advisory-only")
  if (input.policy.agent_mode !== "explicit-agent-mode-required") {
    throw new Error("diagnosis agent_mode must be explicit-agent-mode-required")
  }
  if (input.policy.autonomous_repair !== false) throw new Error("diagnosis autonomous_repair must be false")
  if (!Array.isArray(input.entries)) throw new Error("diagnosis entries must be an array")
  for (const [index, entry] of input.entries.entries()) {
    if (!isObject(entry)) throw new Error(`diagnosis entries[${index}] must be an object`)
    if (typeof entry.finding_id !== "string" || !entry.finding_id) {
      throw new Error(`diagnosis entries[${index}].finding_id is required`)
    }
    if (typeof entry.evidence_ref !== "string" || !entry.evidence_ref) {
      throw new Error(`diagnosis entries[${index}].evidence_ref is required`)
    }
    if (!["prepare-agent-plan", "collect-more-evidence", "inspect-run-context"].includes(String(entry.recommendation))) {
      throw new Error(`diagnosis entries[${index}].recommendation is invalid`)
    }
  }
  return input as DiagnosisArtifact
}

export function parseDiagnosisArtifact(value: unknown): DiagnosisArtifact {
  return createDiagnosisArtifact(value)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
