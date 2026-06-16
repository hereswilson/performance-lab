export const runnerResourceProfileIds = [
  "native-host",
  "low-spec-2c-8gb",
  "tight-memory-2c-4gb",
  "cpu-bound-2c-4x",
  "ui-cpu-4x",
  "large-workspace",
] as const

export type RunnerResourceProfileId = (typeof runnerResourceProfileIds)[number]

export type RunnerResourceProfileConstraints = {
  cpu_count?: number
  memory_mb?: number
  cpu_throttle?: number
  synthetic_file_count?: number
  synthetic_file_size_kb?: number
  cold_cache?: boolean
}

export type RunnerResourceProfile = {
  id: RunnerResourceProfileId
  title: string
  intent: string
  constraints: RunnerResourceProfileConstraints
  enforcement: "baseline" | "hard-where-supported" | "ui-throttle" | "workload-scale"
  notes: string[]
  research_refs: string[]
}

export type RunnerResourceProfileInput = {
  id: RunnerResourceProfileId
  constraints?: RunnerResourceProfileConstraints
}

export type RunnerResourceProfileExecutionSummary = {
  id: RunnerResourceProfileId
  title: string
  constraints: RunnerResourceProfileConstraints
  enforcement: RunnerResourceProfile["enforcement"]
  best_hard_limit_environment?: string
  mechanisms: string[]
  notes: string[]
  research_refs: string[]
}

export const runnerResourceProfileCatalog: RunnerResourceProfile[] = [
  {
    id: "native-host",
    title: "Native host baseline",
    intent: "Measure the target on the current machine without artificial CPU, memory, or workload scaling.",
    constraints: {},
    enforcement: "baseline",
    notes: ["Use as the first comparison point before constrained runs."],
    research_refs: ["host-system-metadata"],
  },
  {
    id: "low-spec-2c-8gb",
    title: "Low-spec 2 CPU / 8 GB",
    intent: "Expose performance problems that users see on common constrained development machines.",
    constraints: {
      cpu_count: 2,
      memory_mb: 8192,
    },
    enforcement: "hard-where-supported",
    notes: ["Docker Linux can hard-limit this with --cpus and --memory; WSL2 requires a global .wslconfig change."],
    research_refs: ["docker-resource-constraints", "microsoft-wslconfig"],
  },
  {
    id: "tight-memory-2c-4gb",
    title: "Tight-memory 2 CPU / 4 GB",
    intent: "Stress memory growth, cache pressure, and swap/pagefile behavior.",
    constraints: {
      cpu_count: 2,
      memory_mb: 4096,
    },
    enforcement: "hard-where-supported",
    notes: ["Use after a native baseline because paging can amplify otherwise small regressions."],
    research_refs: ["docker-resource-constraints", "microsoft-wslconfig"],
  },
  {
    id: "cpu-bound-2c-4x",
    title: "CPU-bound 2 CPU / 4x slowdown",
    intent: "Find event-loop stalls, parser hot paths, subprocess churn, and startup bottlenecks.",
    constraints: {
      cpu_count: 2,
      cpu_throttle: 4,
    },
    enforcement: "hard-where-supported",
    notes: ["CPU count can be constrained in Docker; renderer slowdown is handled through CDP when available."],
    research_refs: ["docker-resource-constraints", "chrome-cdp-cpu-throttling"],
  },
  {
    id: "ui-cpu-4x",
    title: "UI CPU 4x slowdown",
    intent: "Expose renderer jank, long tasks, layout churn, and syntax-highlighting hot paths.",
    constraints: {
      cpu_throttle: 4,
    },
    enforcement: "ui-throttle",
    notes: ["Applies best through browser or Electron CDP Emulation.setCPUThrottlingRate."],
    research_refs: ["chrome-cdp-cpu-throttling"],
  },
  {
    id: "large-workspace",
    title: "Large workspace",
    intent: "Stress repo scan, diff, watcher, storage, and artifact-read behavior with larger synthetic inputs.",
    constraints: {
      synthetic_file_count: 5000,
      synthetic_file_size_kb: 32,
      cold_cache: true,
    },
    enforcement: "workload-scale",
    notes: ["This profile scales workload inputs rather than machine resources."],
    research_refs: ["performance-lab-large-repo-probes"],
  },
]

const profilesById = new Map(runnerResourceProfileCatalog.map((profile) => [profile.id, profile]))

export function isRunnerResourceProfileId(value: string): value is RunnerResourceProfileId {
  return runnerResourceProfileIds.includes(value as RunnerResourceProfileId)
}

export function runnerResourceProfileById(id: RunnerResourceProfileId): RunnerResourceProfile {
  const profile = profilesById.get(id)
  if (!profile) throw new Error(`unknown resource profile ${id}`)
  return profile
}

export function normalizeRunnerResourceProfile(input: RunnerResourceProfileInput): RunnerResourceProfile {
  const profile = runnerResourceProfileById(input.id)
  return {
    ...profile,
    constraints: {
      ...profile.constraints,
      ...input.constraints,
    },
  }
}

export function runnerResourceProfileExecutionSummary(
  input: RunnerResourceProfileInput,
): RunnerResourceProfileExecutionSummary {
  const profile = normalizeRunnerResourceProfile(input)
  return {
    id: profile.id,
    title: profile.title,
    constraints: profile.constraints,
    enforcement: profile.enforcement,
    ...(bestHardLimitEnvironment(profile) ? { best_hard_limit_environment: bestHardLimitEnvironment(profile) } : {}),
    mechanisms: resourceProfileMechanisms(profile),
    notes: profile.notes,
    research_refs: profile.research_refs,
  }
}

function bestHardLimitEnvironment(profile: RunnerResourceProfile) {
  if (profile.id === "native-host") return undefined
  if (profile.id === "ui-cpu-4x") return "browser-cdp-or-electron-cdp"
  if (profile.enforcement === "workload-scale") return "workload-inputs"
  return "docker-linux"
}

function resourceProfileMechanisms(profile: RunnerResourceProfile) {
  if (profile.id === "native-host") return ["host-system-metadata"]
  const mechanisms: string[] = []
  if (profile.constraints.cpu_count !== undefined) mechanisms.push("docker --cpus", "wsl2 processors")
  if (profile.constraints.memory_mb !== undefined) mechanisms.push("docker --memory", "wsl2 memory")
  if (profile.constraints.cpu_throttle !== undefined) mechanisms.push("cdp Emulation.setCPUThrottlingRate")
  if (profile.constraints.synthetic_file_count !== undefined) mechanisms.push("synthetic workspace scale")
  return [...new Set(mechanisms)]
}
