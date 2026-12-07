export type NativeProbeCapability =
  | "process-tree"
  | "resource-counters"
  | "platform-diagnostics"
  | "large-artifact-parsing"

export type NativeProbeStatus = "available" | "unavailable" | "unsupported"

export type NativeProbeObservation = {
  capabilities: NativeProbeCapability[]
  metrics: Record<string, number>
  artifact_refs?: string[]
}

export type NativeProbeSampler = {
  id: string
  status?: NativeProbeStatus
  sample: () => Promise<NativeProbeObservation>
}

export type NativeProbeBenchmarkInput = {
  current_collector_id: string
  candidate_probe_id: string
  candidate_status?: NativeProbeStatus
  current_sample_durations_ms: number[]
  candidate_sample_durations_ms: number[]
  required_capabilities: NativeProbeCapability[]
  candidate_capabilities: NativeProbeCapability[]
  required_metrics: string[]
  candidate_metrics: string[]
  max_overhead_ratio?: number
}

export type NativeProbeBenchmarkDecision = {
  status: "prefer-native" | "fallback-current"
  current_collector_id: string
  candidate_probe_id: string
  current_median_ms: number
  candidate_median_ms: number
  overhead_ratio: number
  default_enabled: false
  required_capabilities: NativeProbeCapability[]
  required_metrics: string[]
  reasons: string[]
}

export async function benchmarkNativeProbeCandidate(input: {
  current: NativeProbeSampler
  candidate: NativeProbeSampler
  iterations: number
  required_capabilities: NativeProbeCapability[]
  required_metrics: string[]
  max_overhead_ratio?: number
  now?: () => number
}): Promise<NativeProbeBenchmarkDecision> {
  const now = input.now ?? (() => performance.now())
  const iterations = Math.max(1, Math.floor(input.iterations))
  const currentDurations: number[] = []
  const candidateDurations: number[] = []
  const candidateCapabilities = new Set<NativeProbeCapability>()
  const candidateMetrics = new Set<string>()

  for (let index = 0; index < iterations; index++) {
    currentDurations.push(await timedSample(input.current, now))
  }
  for (let index = 0; index < iterations; index++) {
    const sample = await timedObservation(input.candidate, now)
    candidateDurations.push(sample.duration_ms)
    for (const capability of sample.observation.capabilities) candidateCapabilities.add(capability)
    for (const metric of Object.keys(sample.observation.metrics)) candidateMetrics.add(metric)
  }

  return evaluateNativeProbeBenchmark({
    current_collector_id: input.current.id,
    candidate_probe_id: input.candidate.id,
    candidate_status: input.candidate.status ?? "available",
    current_sample_durations_ms: currentDurations,
    candidate_sample_durations_ms: candidateDurations,
    required_capabilities: input.required_capabilities,
    candidate_capabilities: [...candidateCapabilities],
    required_metrics: input.required_metrics,
    candidate_metrics: [...candidateMetrics],
    max_overhead_ratio: input.max_overhead_ratio,
  })
}

export function evaluateNativeProbeBenchmark(input: NativeProbeBenchmarkInput): NativeProbeBenchmarkDecision {
  const maxOverheadRatio = input.max_overhead_ratio ?? 0.75
  const currentMedian = median(input.current_sample_durations_ms)
  const candidateMedian = median(input.candidate_sample_durations_ms)
  const overheadRatio = currentMedian > 0 ? candidateMedian / currentMedian : Number.POSITIVE_INFINITY
  const missingCapabilities = missingValues(input.required_capabilities, input.candidate_capabilities)
  const missingMetrics = missingValues(input.required_metrics, input.candidate_metrics)
  const reasons = [
    ...(input.candidate_status && input.candidate_status !== "available" ? ["candidate-unavailable"] : []),
    ...(missingCapabilities.length > 0 ? [`missing-capabilities:${missingCapabilities.join(",")}`] : []),
    ...(missingMetrics.length > 0 ? [`missing-metrics:${missingMetrics.join(",")}`] : []),
    ...(overheadRatio > maxOverheadRatio ? ["overhead-not-improved"] : []),
  ]

  return {
    status: reasons.length === 0 ? "prefer-native" : "fallback-current",
    current_collector_id: input.current_collector_id,
    candidate_probe_id: input.candidate_probe_id,
    current_median_ms: currentMedian,
    candidate_median_ms: candidateMedian,
    overhead_ratio: overheadRatio,
    default_enabled: false,
    required_capabilities: input.required_capabilities,
    required_metrics: input.required_metrics,
    reasons,
  }
}

async function timedSample(sampler: NativeProbeSampler, now: () => number) {
  return (await timedObservation(sampler, now)).duration_ms
}

async function timedObservation(sampler: NativeProbeSampler, now: () => number) {
  const started = now()
  const observation = await sampler.sample()
  return { duration_ms: now() - started, observation }
}

function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b)
  if (sorted.length === 0) return 0
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

function missingValues<Value extends string>(required: Value[], actual: Value[] | string[]) {
  const actualSet = new Set(actual)
  return required.filter((value) => !actualSet.has(value))
}
