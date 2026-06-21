export function coverageLedgerWithRollup<T extends Record<string, unknown>>(ledger: T) {
  return {
    ...ledger,
    coverage_rollup: createCoverageLedgerRollup(ledger),
  }
}

export function createCoverageLedgerRollup(ledger: Record<string, unknown>) {
  const selectedWorkloads = arrayRecords(ledger.selected_workloads)
  const skippedSurfaces = arrayRecords(ledger.skipped_surfaces)
  const blindSpots = arrayRecords(ledger.blind_spots)
  const completedWorkloads = new Set(readCompletedWorkflowIds(ledger.completed_workloads))
  const plannedWorkflowIds = uniqueStrings(
    selectedWorkloads.map((workload) => stringValue(workload.workflow_id)).filter(Boolean),
  )
  const completedWorkflowIds = plannedWorkflowIds.filter((workflowId) => completedWorkloads.has(workflowId)).sort()
  const pendingWorkflowIds = plannedWorkflowIds.filter((workflowId) => !completedWorkloads.has(workflowId)).sort()
  const openBlindSpots = blindSpots.filter((spot) => !closedBlindSpotStatuses.has(stringValue(spot.status))).length

  return {
    schema_version: 1,
    status: rollupStatus({
      planned: plannedWorkflowIds.length,
      completed: completedWorkflowIds.length,
      pending: pendingWorkflowIds.length,
      skipped: skippedSurfaces.length,
      open_blind_spots: openBlindSpots,
    }),
    planned_workloads: {
      total: plannedWorkflowIds.length,
      completed: completedWorkflowIds.length,
      pending: pendingWorkflowIds.length,
      completion_ratio: completionRatio(completedWorkflowIds.length, plannedWorkflowIds.length),
      pending_workflow_ids: pendingWorkflowIds,
      completed_workflow_ids: completedWorkflowIds,
    },
    skipped_surfaces: {
      total: skippedSurfaces.length,
      by_reason: countBy(skippedSurfaces.map((surface) => stringValue(surface.reason) || "unspecified")),
    },
    blind_spots: {
      total: blindSpots.length,
      open: openBlindSpots,
      by_status: countBy(blindSpots.map((spot) => stringValue(spot.status) || "unknown")),
    },
    resource_profiles: resourceProfileRollup(ledger, selectedWorkloads),
  }
}

const closedBlindSpotStatuses = new Set(["closed", "covered", "measured", "resolved"])

function rollupStatus(input: {
  planned: number
  completed: number
  pending: number
  skipped: number
  open_blind_spots: number
}) {
  if (input.pending > 0 && input.completed > 0) return "in-progress"
  if (input.pending > 0) return "planned"
  if (input.skipped > 0 || input.open_blind_spots > 0) return "gaps-require-planning"
  return input.planned > 0 ? "complete" : "planned"
}

function completionRatio(completed: number, total: number) {
  if (total <= 0) return 0
  return Number((completed / total).toFixed(4))
}

function resourceProfileRollup(ledger: Record<string, unknown>, selectedWorkloads: Array<Record<string, unknown>>) {
  const ids = new Set<string>()
  for (const profile of arrayRecords(ledger.resource_profile_matrix)) {
    const id = stringValue(profile.profile_id) || stringValue(profile.id)
    if (id) ids.add(id)
  }
  for (const workload of selectedWorkloads) {
    if (!Array.isArray(workload.resource_profile_ids)) continue
    for (const id of workload.resource_profile_ids) {
      if (typeof id === "string" && id.trim()) ids.add(id)
    }
  }
  const sorted = [...ids].sort()
  return { total: sorted.length, ids: sorted }
}

function readCompletedWorkflowIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return uniqueStrings(
    value.flatMap((item) => {
      if (typeof item === "string") return [item]
      if (isRecord(item)) return [stringValue(item.workflow_id)]
      return []
    }),
  )
}

function countBy(values: string[]) {
  const counts: Record<string, number> = {}
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1
  return counts
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort()
}

function arrayRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : ""
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
