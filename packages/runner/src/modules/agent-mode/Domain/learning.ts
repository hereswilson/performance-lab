export type LearningObservation = {
  id: string
  time: string
  pack_id: string
  pack_version: string
  finding_id: string
  heuristic_id: string
  playbook_id: string
  actor: "human" | "agent"
  outcome: "accepted" | "rejected" | "inconclusive"
  verification_workload: string
  metric: string
  before?: number
  after?: number
}

export type LearnedHeuristicPrior = {
  heuristic_id: string
  attempts: number
  accepted: number
  rejected: number
  inconclusive: number
  success_rate: number
  mean_improvement_ratio: number
  mean_accepted_improvement_ratio: number
  adjustment: number
  latest_at: string
}

export type LearnedPlaybookPrior = {
  playbook_id: string
  attempts: number
  accepted: number
  rejected: number
  inconclusive: number
  success_rate: number
  mean_improvement_ratio: number
  mean_accepted_improvement_ratio: number
  adjustment: number
  latest_at: string
}

export type KnowledgeLearning = {
  pack_id?: string
  priors: LearnedHeuristicPrior[]
  playbook_priors: LearnedPlaybookPrior[]
}

export function createLearningObservation(input: LearningObservation): LearningObservation {
  return input
}

export function summarizeLearning(observations: LearningObservation[]): KnowledgeLearning {
  const groups = observations.reduce<Record<string, LearningObservation[]>>(
    (result, observation) => ({
      ...result,
      [observation.heuristic_id]: [...(result[observation.heuristic_id] ?? []), observation],
    }),
    {},
  )

  return {
    pack_id: observations[0]?.pack_id,
    priors: Object.entries(groups)
      .map(([heuristicID, values]) => createPrior(heuristicID, values))
      .toSorted((a, b) => a.heuristic_id.localeCompare(b.heuristic_id)),
    playbook_priors: Object.entries(playbookGroups(observations))
      .map(([playbookID, values]) => createPlaybookPrior(playbookID, values))
      .toSorted((a, b) => a.playbook_id.localeCompare(b.playbook_id)),
  }
}

function createPrior(heuristicID: string, observations: LearningObservation[]): LearnedHeuristicPrior {
  const accepted = observations.filter((observation) => observation.outcome === "accepted").length
  const rejected = observations.filter((observation) => observation.outcome === "rejected").length
  const inconclusive = observations.filter((observation) => observation.outcome === "inconclusive").length
  return {
    heuristic_id: heuristicID,
    attempts: observations.length,
    accepted,
    rejected,
    inconclusive,
    success_rate: observations.length === 0 ? 0 : accepted / observations.length,
    mean_improvement_ratio: meanImprovementRatio(observations),
    mean_accepted_improvement_ratio: meanImprovementRatio(observations.filter((observation) => observation.outcome === "accepted")),
    adjustment: boundedAdjustment(accepted, rejected),
    latest_at: observations.map((observation) => observation.time).toSorted().at(-1) ?? "",
  }
}

function boundedAdjustment(accepted: number, rejected: number) {
  return Math.min(0.16, Math.max(-0.16, Math.round((accepted * 0.06 - rejected * 0.04) * 100) / 100))
}

function playbookGroups(observations: LearningObservation[]) {
  return observations.reduce<Record<string, LearningObservation[]>>(
    (result, observation) => ({
      ...result,
      [observation.playbook_id]: [...(result[observation.playbook_id] ?? []), observation],
    }),
    {},
  )
}

function createPlaybookPrior(playbookID: string, observations: LearningObservation[]): LearnedPlaybookPrior {
  const accepted = observations.filter((observation) => observation.outcome === "accepted").length
  const rejected = observations.filter((observation) => observation.outcome === "rejected").length
  const inconclusive = observations.filter((observation) => observation.outcome === "inconclusive").length
  return {
    playbook_id: playbookID,
    attempts: observations.length,
    accepted,
    rejected,
    inconclusive,
    success_rate: observations.length === 0 ? 0 : accepted / observations.length,
    mean_improvement_ratio: meanImprovementRatio(observations),
    mean_accepted_improvement_ratio: meanImprovementRatio(observations.filter((observation) => observation.outcome === "accepted")),
    adjustment: boundedPlaybookAdjustment(accepted, rejected),
    latest_at: observations.map((observation) => observation.time).toSorted().at(-1) ?? "",
  }
}

function boundedPlaybookAdjustment(accepted: number, rejected: number) {
  return Math.min(0.15, Math.max(-0.15, Math.round((accepted * 0.05 - rejected * 0.05) * 100) / 100))
}

function meanImprovementRatio(observations: LearningObservation[]) {
  const ratios = observations
    .map(improvementRatio)
    .filter((value): value is number => value !== undefined)
  if (ratios.length === 0) return 0
  return round2(ratios.reduce((sum, value) => sum + value, 0) / ratios.length)
}

function improvementRatio(observation: LearningObservation) {
  if (typeof observation.before !== "number" || typeof observation.after !== "number") return
  if (!Number.isFinite(observation.before) || !Number.isFinite(observation.after)) return
  if (observation.before === 0) return observation.after === 0 ? 0 : -1
  return Math.max(-1, Math.min(1, (observation.before - observation.after) / Math.abs(observation.before)))
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}
