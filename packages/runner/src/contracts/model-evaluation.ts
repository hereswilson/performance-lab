export type ModelEvaluationArtifact = {
  id: string
  time: string
  pack_id: string
  pack_version: string
  source_attempt_ids: string[]
  report: {
    case_count: number
    cause_top1_accuracy: number
    cause_top_k_accuracy: number
    playbook_top1_accuracy: number
    mean_reciprocal_rank: number
    brier_score: number
    expected_calibration_error: number
    calibration: {
      buckets: Array<{
        range: string
        count: number
        average_confidence: number
        observed_success_rate: number
      }>
    }
  }
  comparison?: {
    passed: boolean
    failures: string[]
    deltas: Record<string, number>
  }
}

export function createModelEvaluationArtifact(input: ModelEvaluationArtifact): ModelEvaluationArtifact {
  return input
}

export function validateModelEvaluationArtifact(value: unknown): string[] {
  if (!isRecord(value)) return ["model evaluation artifact must be an object"]
  return [
    ...requiredString(value, "id"),
    ...requiredString(value, "time"),
    ...requiredString(value, "pack_id"),
    ...requiredString(value, "pack_version"),
    ...stringArray(value.source_attempt_ids, "source_attempt_ids"),
    ...validateReport(value.report),
    ...validateComparison(value.comparison),
  ]
}

export function parseModelEvaluationArtifact(value: unknown): ModelEvaluationArtifact {
  const violations = validateModelEvaluationArtifact(value)
  if (violations.length > 0) throw new Error(`invalid model evaluation artifact: ${violations.join("; ")}`)
  return value as ModelEvaluationArtifact
}

function validateReport(value: unknown): string[] {
  if (!isRecord(value)) return ["report must be an object"]
  return [
    ...finiteNumber(value.case_count, "report.case_count"),
    ...finiteNumber(value.cause_top1_accuracy, "report.cause_top1_accuracy"),
    ...finiteNumber(value.cause_top_k_accuracy, "report.cause_top_k_accuracy"),
    ...finiteNumber(value.playbook_top1_accuracy, "report.playbook_top1_accuracy"),
    ...finiteNumber(value.mean_reciprocal_rank, "report.mean_reciprocal_rank"),
    ...finiteNumber(value.brier_score, "report.brier_score"),
    ...finiteNumber(value.expected_calibration_error, "report.expected_calibration_error"),
    ...validateCalibration(value.calibration),
  ]
}

function validateCalibration(value: unknown): string[] {
  if (!isRecord(value)) return ["report.calibration must be an object"]
  if (!Array.isArray(value.buckets)) return ["report.calibration.buckets must be an array"]
  return value.buckets.flatMap((bucket, index) => {
    const path = `report.calibration.buckets[${index}]`
    if (!isRecord(bucket)) return [`${path} must be an object`]
    return [
      ...requiredString(bucket, `${path}.range`),
      ...finiteNumber(bucket.count, `${path}.count`),
      ...finiteNumber(bucket.average_confidence, `${path}.average_confidence`),
      ...finiteNumber(bucket.observed_success_rate, `${path}.observed_success_rate`),
    ]
  })
}

function validateComparison(value: unknown): string[] {
  if (value === undefined) return []
  if (!isRecord(value)) return ["comparison must be an object"]
  return [
    ...(typeof value.passed === "boolean" ? [] : ["comparison.passed must be a boolean"]),
    ...stringArray(value.failures, "comparison.failures"),
    ...numberRecord(value.deltas, "comparison.deltas"),
  ]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: Record<string, unknown>, key: string) {
  const candidate = recordValue(value, key)
  return typeof candidate === "string" && candidate.length > 0 ? [] : [`${key} is required`]
}

function recordValue(value: Record<string, unknown>, path: string) {
  if (path in value) return value[path]
  const key = path.split(".").at(-1)
  return key ? value[key] : undefined
}

function finiteNumber(value: unknown, path: string) {
  return typeof value === "number" && Number.isFinite(value) ? [] : [`${path} must be a number`]
}

function stringArray(value: unknown, path: string) {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.every((item) => typeof item === "string") ? [] : [`${path} must contain strings`]
}

function numberRecord(value: unknown, path: string) {
  if (!isRecord(value)) return [`${path} must be an object`]
  return Object.values(value).every((item) => typeof item === "number" && Number.isFinite(item))
    ? []
    : [`${path} must contain number values`]
}
