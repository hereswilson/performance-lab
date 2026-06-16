export const FEATURE_LAYERS = ["Domain", "Application", "Infrastructure", "PublicAPI", "Tests"] as const

export type FeatureLayer = (typeof FEATURE_LAYERS)[number]

export type FeatureSliceDefinition = {
  name: string
  status: "materialized" | "planned"
  owns: string[]
  doesNotOwn: string[]
  firstTest: string
}

export const runnerArchitecture = {
  name: "run-oriented modular monolith",
  primary_patterns: ["modular-monolith", "vertical-slice", "ports-and-adapters", "run-pipeline", "artifact-log"],
  selective_patterns: ["clean-architecture", "cqrs-read-models"],
  deferred_patterns: ["mediator-cqrs", "aggregate-first-ddd"],
  runtime_model: {
    deployment: "single-local-instance",
    runs_alongside: "profiled-application",
    distributed_application: false,
    remote_collaboration: "consented-hub-and-spoke-telemetry",
  },
  rejected_patterns: [
    "microservices",
    "api-gateway",
    "service-discovery",
    "distributed-integration-event-bus",
    "point-to-point-agent-network",
  ],
} as const

export const featureSlices: FeatureSliceDefinition[] = [
  {
    name: "platform-targets",
    status: "materialized",
    owns: ["outer runtime target launch", "Docker/WSL command construction", "target runtime preflight"],
    doesNotOwn: ["workload behavior", "in-runtime process sampling", "artifact reporting"],
    firstTest: "builds a Docker Linux command that runs the same harness inside the mounted repo",
  },
  {
    name: "suite-planning",
    status: "materialized",
    owns: ["diagnostic suite definitions", "suite case expansion", "repeatable stress matrix labels"],
    doesNotOwn: ["individual workload execution", "artifact storage", "process sampling"],
    firstTest: "expands the Ring 1 file-content ladder into repeatable stress cases",
  },
  {
    name: "baseline-cache",
    status: "materialized",
    owns: ["compatibility cache keys", "baseline cache entries", "cache hit policy"],
    doesNotOwn: ["workload execution", "artifact summary rendering"],
    firstTest: "incremental mode reuses an exact cached run",
  },
  {
    name: "ci-regression",
    status: "materialized",
    owns: ["CI regression gate policy", "run-summary exit-code decisions", "baseline comparison failure reporting"],
    doesNotOwn: ["baseline metric calculation", "workload execution", "process termination mechanics"],
    firstTest: "fails when a comparison-capable run regresses",
  },
  {
    name: "desktop-app",
    status: "materialized",
    owns: ["desktop app target resolution", "desktop launch environment", "startup warmup soak loop"],
    doesNotOwn: ["Electron CDP metrics", "opencode server routes", "native diagnostics"],
    firstTest: "desktop app driver resolves explicit and repo-local targets",
  },
  {
    name: "electron-pressure",
    status: "materialized",
    owns: ["Electron-specific pressure scenarios", "future CDP renderer metrics"],
    doesNotOwn: ["generic desktop launch", "opencode server probes"],
    firstTest: "electron-pressure runs the generic desktop pressure loop",
  },
  {
    name: "ui-trace",
    status: "materialized",
    owns: ["UI control adapters", "safe renderer interaction scenarios", "UI trace artifacts"],
    doesNotOwn: ["desktop app target resolution", "browser installation", "source repair"],
    firstTest: "drives safe CDP renderer scenarios and records trace artifacts",
  },
  {
    name: "runtime-trace",
    status: "materialized",
    owns: ["generic runtime trace workloads", "surface trace method catalog", "runtime trace artifacts"],
    doesNotOwn: ["UI renderer control", "opencode-specific server routes", "source repair"],
    firstTest: "runs a command trace and writes shared runtime trace artifacts",
  },
  {
    name: "experiment-runner",
    status: "materialized",
    owns: ["run orchestration", "target sampling lifecycle", "cache mode orchestration"],
    doesNotOwn: ["individual workload behavior", "OS process sampling implementation"],
    firstTest: "records memory samples and measured durations for combined mode",
  },
  {
    name: "artifact-reporting",
    status: "materialized",
    owns: ["JSONL artifact writing", "summary rendering", "diagnostic finding presentation"],
    doesNotOwn: ["diagnostic sampling", "workload execution"],
    firstTest: "writes diagnostic findings to JSON and escaped Markdown",
  },
  {
    name: "runner-api",
    status: "materialized",
    owns: ["control-plane runner contract", "artifact listing", "report export", "self-profile config"],
    doesNotOwn: ["workload execution internals", "UI rendering", "transport authentication"],
    firstTest: "exposes one runner API for headless, UI, CI, and agents",
  },
  {
    name: "agent-mode",
    status: "materialized",
    owns: ["known-problem ranking", "repair playbook planning", "agent repair lifecycle gates", "local learning priors"],
    doesNotOwn: ["AI provider integration", "source control operations", "workload execution internals"],
    firstTest: "creates a bounded TDD agent task from the top dogfood hypothesis",
  },
  {
    name: "process-sampling",
    status: "materialized",
    owns: ["process-tree aggregation", "RSS sampling", "resource collection"],
    doesNotOwn: ["workload phase selection", "baseline cache storage"],
    firstTest: "samples a target process tree through the process runner",
  },
  {
    name: "synthetic-controls",
    status: "materialized",
    owns: ["synthetic repository generation", "synthetic mutation workloads", "shell output controls"],
    doesNotOwn: ["opencode server probe routes", "native diagnostics"],
    firstTest: "diff-snapshot measures each workload step",
  },
  {
    name: "native-diagnostics",
    status: "materialized",
    owns: ["native diagnostic tool probing", "native artifact capture"],
    doesNotOwn: ["generic memory summary", "Electron renderer metrics"],
    firstTest: "records unavailable tools without failing collection",
  },
  {
    name: "opencode-server-probes",
    status: "materialized",
    owns: ["opencode serve harness hooks", "file content probe variants"],
    doesNotOwn: ["generic Electron app launch", "desktop pressure workload policy"],
    firstTest: "hides typed diagnostic routes unless the harness is enabled",
  },
  {
    name: "opencode-cli-probes",
    status: "materialized",
    owns: ["opencode CLI process workloads", "isolated fake provider targets", "CLI RSS phase sampling"],
    doesNotOwn: ["opencode serve routes", "desktop app launch", "provider correctness testing"],
    firstTest: "opencode-run-rss launches an isolated fake LLM and samples CLI runs",
  },
]
