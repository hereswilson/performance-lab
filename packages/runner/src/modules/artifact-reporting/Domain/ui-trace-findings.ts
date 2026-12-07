import { type DiagnosticFinding } from "../../../contracts/run.ts"

export type UiTraceDiagnosticInput = {
  plan?: { status?: string; skipped_reason?: string }
  scenarios?: Array<{ scenario_id?: string; target_id?: string; status?: string; duration_ms?: number; error?: string }>
}

export function uiTraceFindings(trace: UiTraceDiagnosticInput | undefined): DiagnosticFinding[] {
  if (!trace) return []
  const planFindings =
    trace.plan?.status === "partial"
      ? [
          {
            id: "ui.trace-incomplete",
            severity: "warning" as const,
            title: "UI trace completed with partial evidence",
            detail: "The UI trace launched but did not collect a complete scenario set.",
            evidence: {
              artifact: "ui-trace-plan.json",
              status: trace.plan.status,
              skipped_reason: trace.plan.skipped_reason ?? "unknown",
            },
            next_action:
              "Inspect ui-trace-plan.json and ui-trace-events.jsonl; verify the app exposes a local control surface and renderer targets.",
          },
        ]
      : []
  const failedScenarios = (trace.scenarios ?? []).filter((scenario) => scenario.status === "failed")
  const slowScenarioFindings = uiTraceSlowScenarioFindings(trace)
  if (failedScenarios.length === 0) return [...planFindings, ...slowScenarioFindings]
  return [
    ...planFindings,
    ...slowScenarioFindings,
    {
      id: "ui.trace-scenario-failed",
      severity: "warning",
      title: `UI trace recorded ${failedScenarios.length} failed scenario${failedScenarios.length === 1 ? "" : "s"}`,
      detail: "One or more UI scenarios failed during local control execution.",
      evidence: {
        artifact: "ui-scenarios.jsonl",
        failed_count: failedScenarios.length,
        first_scenario_id: failedScenarios[0]?.scenario_id ?? "unknown",
      },
      next_action: "Inspect ui-scenarios.jsonl and ui-trace-events.jsonl for the failed scenario error and target ID.",
    },
  ]
}

function uiTraceSlowScenarioFindings(trace: UiTraceDiagnosticInput): DiagnosticFinding[] {
  const thresholdMs = 500
  return (trace.scenarios ?? [])
    .filter((scenario) => scenario.status === "passed")
    .filter((scenario) => typeof scenario.duration_ms === "number" && scenario.duration_ms >= thresholdMs)
    .map((scenario) => ({
      id: "ui.trace-scenario-slow",
      severity: scenario.duration_ms! >= thresholdMs * 4 ? ("critical" as const) : ("warning" as const),
      title: `UI scenario ${scenario.scenario_id ?? "unknown"} took ${formatMs(scenario.duration_ms!)}`,
      detail: "A bounded UI interaction scenario exceeded the local responsiveness threshold.",
      evidence: {
        artifact: "ui-scenarios.jsonl",
        scenario_id: scenario.scenario_id ?? "unknown",
        target_id: scenario.target_id ?? "unknown",
        duration_ms: scenario.duration_ms!,
        threshold_ms: thresholdMs,
      },
      next_action:
        "Inspect ui-scenarios.jsonl, ui-trace-events.jsonl, and cdp-metrics.jsonl; drill down to the slow scenario before repairing UI code.",
    }))
}

function formatMs(value: number) {
  return `${value.toFixed(1)} ms`
}
