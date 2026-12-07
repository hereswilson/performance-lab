export type UiTraceControl =
  | "auto"
  | "browser-cdp"
  | "electron-cdp"
  | "desktop-automation-harness"
  | "device-or-emulator-harness"
  | "terminal-frame-capture"
  | "host-app-harness"

export type UiTraceLevel = "smoke" | "interaction" | "hot-path"

export type UiTraceScenarioName = "discover" | "idle" | "scroll" | "click" | "input"

export type UiTracePlanArtifact = {
  schema_version: 1
  workload: "ui-trace"
  status: "completed" | "partial" | "skipped"
  control: {
    kind: UiTraceControl
    endpoint?: string
  }
  trace_levels: UiTraceLevel[]
  scenarios: UiTraceScenarioName[]
  started_at: string
  finished_at: string
  skipped_reason?: string
}

export type UiTraceTargetArtifact = {
  time: string
  target_id: string
  target_type: string
  title?: string
  url?: string
}

export type UiTraceScenarioArtifact = {
  time: string
  scenario_id: UiTraceScenarioName
  target_id?: string
  status: "passed" | "failed" | "skipped"
  duration_ms: number
  error?: string
}

export type UiTraceEventArtifact = {
  time: string
  source: "cdp" | "workload"
  name: string
  scenario_id?: UiTraceScenarioName
  target_id?: string
  data?: Record<string, unknown>
}

export type UiTraceRunArtifacts = {
  plan: UiTracePlanArtifact
  targets: UiTraceTargetArtifact[]
  scenarios: UiTraceScenarioArtifact[]
  events: UiTraceEventArtifact[]
}

export type UiTraceController = {
  trace: (input: {
    workload_name: string
    trace_levels: UiTraceLevel[]
    scenarios: UiTraceScenarioName[]
    scenario_budget_ms: number
  }) => Promise<UiTraceRunArtifacts>
}

export const uiTraceArtifactNames = [
  "ui-trace-plan.json",
  "ui-targets.jsonl",
  "ui-scenarios.jsonl",
  "ui-trace-events.jsonl",
] as const

export function normalizeUiTraceControl(value: string | undefined, hasEndpoint: boolean): UiTraceControl {
  if (value === "auto" || value === undefined) return hasEndpoint ? "electron-cdp" : "desktop-automation-harness"
  if (isUiTraceControl(value)) return value
  return hasEndpoint ? "electron-cdp" : "desktop-automation-harness"
}

export function normalizeUiTraceLevels(values: string[]): UiTraceLevel[] {
  const levels = values.filter(isUiTraceLevel)
  return unique(levels.length > 0 ? levels : ["smoke", "interaction"])
}

export function normalizeUiTraceScenarios(values: string[]): UiTraceScenarioName[] {
  const scenarios = values.filter(isUiTraceScenarioName)
  return unique(scenarios.length > 0 ? scenarios : ["discover", "idle", "scroll"])
}

function isUiTraceControl(value: string): value is UiTraceControl {
  return [
    "auto",
    "browser-cdp",
    "electron-cdp",
    "desktop-automation-harness",
    "device-or-emulator-harness",
    "terminal-frame-capture",
    "host-app-harness",
  ].includes(value)
}

function isUiTraceLevel(value: string): value is UiTraceLevel {
  return ["smoke", "interaction", "hot-path"].includes(value)
}

function isUiTraceScenarioName(value: string): value is UiTraceScenarioName {
  return ["discover", "idle", "scroll", "click", "input"].includes(value)
}

function unique<Value extends string>(values: Value[]): Value[] {
  return [...new Set(values)]
}
