import { enabledRunAssessmentIds } from "./assessment.ts"
import { type TargetAppConfig } from "./target-app.ts"

export const targetCapabilitySchemaVersion = 1 as const

export const targetSupportStatuses = ["cataloged", "experimental", "supported", "blocked", "deprecated"] as const
export type TargetSupportStatus = (typeof targetSupportStatuses)[number]

export const targetCompatibilityLevels = [
  "black-box-command-process",
  "endpoint-protocol",
  "ui-device-platform",
  "runtime-deep-diagnostic",
  "white-box-repair",
  "agent-interoperability",
] as const
export type TargetCompatibilityLevel = (typeof targetCompatibilityLevels)[number]

export const targetInterfaceKinds = [
  "command-process",
  "endpoint-protocol",
  "ui-device",
  "platform-hosted-plugin",
  "runtime-deep-diagnostic",
  "data-store",
  "queue-stream",
  "infrastructure",
  "white-box-repair",
  "agent-protocol",
] as const
export type TargetInterfaceKind = (typeof targetInterfaceKinds)[number]

export const targetLaunchKinds = [
  "command",
  "attach",
  "endpoint",
  "container",
  "simulator",
  "device",
  "protocol",
  "none",
] as const
export type TargetLaunchKind = (typeof targetLaunchKinds)[number]

export const targetEndiannessValues = ["little", "big"] as const
export type TargetEndianness = (typeof targetEndiannessValues)[number]

export const targetWordSizeValues = ["8", "16", "32", "64", "128"] as const
export type TargetWordSize = (typeof targetWordSizeValues)[number]

export type TargetEcosystemDimensions = {
  language?: string
  dialect?: string
  language_version?: string
  runtime?: string
  runtime_version?: string
  compiler_or_toolchain?: string
  compiler_or_toolchain_version?: string
  intermediate_representation?: string
  target_platform?: string
  package_manager?: string
  instruction_set_architecture?: string
  isa_version?: string
  microarchitecture?: string
  accelerator_api?: string
  accelerator_architecture?: string
  binary_format?: string
  abi?: string
  symbol_format?: string
  endianness?: TargetEndianness
  word_size?: TargetWordSize
  frameworks?: Array<{ name: string; version?: string }>
  tags?: string[]
  extra?: Record<string, string | string[]>
}

export type TargetSupportEvidence = {
  test_refs: string[]
  smoke_refs: string[]
  artifact_policy_refs: string[]
  known_limitations: string[]
  proven_dimensions: string[]
}

export type TargetCapabilityDescriptor = {
  id: string
  name: string
  status: TargetSupportStatus
  compatibility_level: TargetCompatibilityLevel
  target_interfaces: TargetInterfaceKind[]
  ecosystem: TargetEcosystemDimensions
  launch: {
    kind: TargetLaunchKind
    required: boolean
  }
  measurements: string[]
  probes: string[]
  workload_shapes: string[]
  artifact_sensitivity: string[]
  support?: TargetSupportEvidence
}

export type EcosystemCatalogEntryKind =
  | "language"
  | "markup"
  | "query-language"
  | "dialect"
  | "runtime"
  | "toolchain"
  | "intermediate-representation"
  | "instruction-set-architecture"
  | "accelerator-api"
  | "binary-format"
  | "abi"
  | "symbol-format"
  | "framework"
  | "platform"
  | "data-system"
  | "infrastructure"
  | "agent-ecosystem"
  | "domain"
  | "architecture"
  | "other"

export type EcosystemCatalogSource = {
  id: string
  label: string
  url?: string
}

export type EcosystemCatalogEntry = {
  id: string
  label: string
  kind: EcosystemCatalogEntryKind
  status: TargetSupportStatus
  aliases?: string[]
  tags: string[]
  dimensions: TargetEcosystemDimensions
  source_refs: string[]
  support_descriptor_ids?: string[]
}

export type EcosystemCoverageCatalog = {
  schema_version: typeof targetCapabilitySchemaVersion
  sources: EcosystemCatalogSource[]
  entries: EcosystemCatalogEntry[]
}

export type TargetSupportMatrixRow = {
  id: string
  label: string
  kind: EcosystemCatalogEntryKind | "target-capability"
  status: TargetSupportStatus
  descriptor_id?: string
  compatibility_level?: TargetCompatibilityLevel
  dimensions: TargetEcosystemDimensions
  missing_requirements: string[]
}

export type TargetSupportMatrix = {
  rows: TargetSupportMatrixRow[]
}

export type TargetAppSupportPlan = {
  schema_version: typeof targetCapabilitySchemaVersion
  product: "performance-lab"
  purpose: "target-app-support-plan"
  status: "supported"
  scope: "any-declared-local-command-app"
  target: Record<string, unknown>
  capability: Record<string, unknown>
  measurement: Record<string, unknown>
  repair: Record<string, unknown>
  context_strategy: Record<string, unknown>
  safety: Record<string, boolean>
}

export const lowLevelDiagnosticSignals = [
  "cpu-hotspot",
  "native-crash",
  "illegal-instruction",
  "jit-deopt",
  "vectorization-regression",
  "gpu-kernel-hotspot",
  "binary-only-target",
  "symbolication-needed",
  "compiler-regression",
] as const
export type LowLevelDiagnosticSignal = (typeof lowLevelDiagnosticSignals)[number]

export type LowLevelDiagnosticEscalationDecision = "not-applicable" | "blocked" | "recommended"

export type LowLevelDiagnosticEscalationReason =
  | "no-low-level-signal"
  | "low-level-diagnostics-unavailable"
  | "supported-low-level-diagnostics-unavailable"
  | "explicit-opt-in-required"
  | "low-level-signal-with-supported-diagnostics"

export type LowLevelDiagnosticEscalationRequest = {
  finding_id: string
  target: TargetCapabilityDescriptor
  signals: LowLevelDiagnosticSignal[]
  available_descriptors: TargetCapabilityDescriptor[]
  user_opt_in: boolean
}

export type LowLevelDiagnosticEscalationPlan = {
  finding_id: string
  decision: LowLevelDiagnosticEscalationDecision
  reason: LowLevelDiagnosticEscalationReason
  candidate_descriptor_ids: string[]
  missing_requirements: string[]
  artifact_sensitivity: string[]
  required_opt_in: boolean
  safety_notes: string[]
}

export const exercismTrackLanguageSeed: string[] = [
  "8th",
  "ABAP",
  "ARM64 Assembly",
  "Arturo",
  "AWK",
  "Ballerina",
  "Bash",
  "Batch Script",
  "C",
  "C#",
  "C++",
  "Cairo",
  "CFML",
  "Clojure",
  "COBOL",
  "CoffeeScript",
  "Common Lisp",
  "Crystal",
  "D",
  "Dart",
  "Delphi Pascal",
  "Elixir",
  "Elm",
  "Emacs Lisp",
  "Erlang",
  "Euphoria",
  "F#",
  "Fortran",
  "Free Pascal",
  "Futhark",
  "Gleam",
  "Go",
  "Groovy",
  "Haskell",
  "Idris",
  "Java",
  "JavaScript",
  "jq",
  "Julia",
  "Kotlin",
  "Lean",
  "Lisp Flavoured Erlang",
  "Lua",
  "MIPS Assembly",
  "MoonScript",
  "Nim",
  "Objective-C",
  "OCaml",
  "Odin",
  "Perl",
  "Pharo",
  "PHP",
  "PowerShell",
  "Prolog",
  "PureScript",
  "Pyret",
  "Python",
  "R",
  "Racket",
  "Raku",
  "ReasonML",
  "Red",
  "Roc",
  "Ruby",
  "Rust",
  "Scala",
  "Scheme",
  "SQLite",
  "Standard ML",
  "Swift",
  "Tcl",
  "TypeScript",
  "Uiua",
  "Unison",
  "V",
  "Vim script",
  "Visual Basic",
  "WebAssembly",
  "Wren",
  "x86-64 Assembly",
  "YAMLScript",
  "Zig",
]

const ecosystemCoverageCatalogSeedInput: any = {
  schema_version: targetCapabilitySchemaVersion,
  sources: [
    { id: "exercism-tracks", label: "Exercism tracks", url: "https://exercism.org/tracks" },
    {
      id: "stackoverflow-2025",
      label: "Stack Overflow Developer Survey 2025: Technology",
      url: "https://survey.stackoverflow.co/2025/technology",
    },
    {
      id: "bairesdev-frameworks",
      label: "BairesDev Top Development Frameworks taxonomy",
      url: "https://www.bairesdev.com/blog/top-development-frameworks/",
    },
    { id: "performance-lab-catalog", label: "Performance Lab catalog maintainers" },
  ],
  entries: [
    ...exercismTrackLanguageSeed.map((language) => languageCatalogEntry(language)),
    {
      id: "markup:html-css",
      label: "HTML/CSS",
      kind: "markup",
      status: "cataloged",
      tags: ["frontend", "markup", "browser-ui"],
      dimensions: { language: "HTML/CSS" },
      source_refs: ["stackoverflow-2025"],
    },
    {
      id: "query-language:sql",
      label: "SQL",
      kind: "query-language",
      status: "cataloged",
      tags: ["query", "database", "data-store"],
      dimensions: { language: "SQL" },
      source_refs: ["stackoverflow-2025", "performance-lab-catalog"],
    },
    ...["T-SQL", "PL/SQL", "PL/pgSQL", "MySQL/MariaDB SQL", "SQLite SQL", "BigQuery Standard SQL", "Snowflake SQL"].map(
      (dialect) => sqlDialectCatalogEntry(dialect),
    ),
    {
      id: "runtime:cpython-2",
      label: "CPython 2",
      kind: "runtime",
      status: "blocked",
      tags: ["python", "legacy-runtime"],
      dimensions: { language: "Python", language_version: "2.7", runtime: "CPython", runtime_version: "2.7" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "runtime:cpython-3",
      label: "CPython 3",
      kind: "runtime",
      status: "cataloged",
      tags: ["python", "runtime"],
      dimensions: { language: "Python", language_version: "3.x", runtime: "CPython", runtime_version: "3.x" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "toolchain:llvm",
      label: "LLVM",
      kind: "toolchain",
      status: "cataloged",
      tags: ["compiler", "toolchain", "native", "ir"],
      dimensions: { compiler_or_toolchain: "LLVM", intermediate_representation: "LLVM IR" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "toolchain:clang",
      label: "Clang",
      kind: "toolchain",
      status: "cataloged",
      tags: ["compiler", "toolchain", "native", "llvm"],
      dimensions: { compiler_or_toolchain: "Clang", intermediate_representation: "LLVM IR" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "toolchain:gcc",
      label: "GCC",
      kind: "toolchain",
      status: "cataloged",
      tags: ["compiler", "toolchain", "native"],
      dimensions: { compiler_or_toolchain: "GCC" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "intermediate-representation:mlir",
      label: "MLIR",
      kind: "intermediate-representation",
      status: "cataloged",
      tags: ["compiler", "ir"],
      dimensions: { intermediate_representation: "MLIR" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "accelerator-api:cuda",
      label: "CUDA",
      kind: "accelerator-api",
      status: "cataloged",
      tags: ["gpu", "accelerator", "parallel-compute", "native"],
      dimensions: {
        language: "CUDA C++",
        accelerator_api: "CUDA",
        compiler_or_toolchain: "nvcc",
        intermediate_representation: "PTX",
      },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "accelerator-api:rocm-hip",
      label: "ROCm/HIP",
      kind: "accelerator-api",
      status: "cataloged",
      tags: ["gpu", "accelerator", "parallel-compute", "native"],
      dimensions: { language: "HIP C++", accelerator_api: "ROCm/HIP", compiler_or_toolchain: "hipcc" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "intermediate-representation:ptx",
      label: "PTX",
      kind: "intermediate-representation",
      status: "cataloged",
      tags: ["gpu", "ir", "nvidia", "machine-code-adjacent"],
      dimensions: { intermediate_representation: "PTX", accelerator_api: "CUDA", instruction_set_architecture: "PTX" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "intermediate-representation:spir-v",
      label: "SPIR-V",
      kind: "intermediate-representation",
      status: "cataloged",
      tags: ["gpu", "ir", "vulkan", "opencl"],
      dimensions: { intermediate_representation: "SPIR-V" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "instruction-set:x86-64",
      label: "x86-64",
      kind: "instruction-set-architecture",
      status: "cataloged",
      tags: ["isa", "native", "machine-code", "desktop", "server"],
      dimensions: { instruction_set_architecture: "x86-64", endianness: "little", word_size: "64" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "instruction-set:arm64",
      label: "ARM64",
      kind: "instruction-set-architecture",
      status: "cataloged",
      tags: ["isa", "native", "machine-code", "mobile", "desktop", "embedded"],
      dimensions: { instruction_set_architecture: "ARM64", endianness: "little", word_size: "64" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "instruction-set:risc-v",
      label: "RISC-V",
      kind: "instruction-set-architecture",
      status: "cataloged",
      tags: ["isa", "native", "machine-code", "embedded"],
      dimensions: { instruction_set_architecture: "RISC-V", endianness: "little" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "binary-format:elf",
      label: "ELF",
      kind: "binary-format",
      status: "cataloged",
      tags: ["binary", "linux", "native", "symbols"],
      dimensions: { binary_format: "ELF" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "binary-format:pe-coff",
      label: "PE/COFF",
      kind: "binary-format",
      status: "cataloged",
      tags: ["binary", "windows", "native", "symbols"],
      dimensions: { binary_format: "PE/COFF" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "binary-format:mach-o",
      label: "Mach-O",
      kind: "binary-format",
      status: "cataloged",
      tags: ["binary", "macos", "ios", "native", "symbols"],
      dimensions: { binary_format: "Mach-O" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "abi:sysv-amd64",
      label: "SysV AMD64",
      kind: "abi",
      status: "cataloged",
      tags: ["abi", "linux", "native", "x86-64"],
      dimensions: { abi: "SysV AMD64", instruction_set_architecture: "x86-64", word_size: "64" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "abi:windows-x64",
      label: "Windows x64",
      kind: "abi",
      status: "cataloged",
      tags: ["abi", "windows", "native", "x86-64"],
      dimensions: { abi: "Windows x64", instruction_set_architecture: "x86-64", word_size: "64" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "symbol-format:dwarf",
      label: "DWARF",
      kind: "symbol-format",
      status: "cataloged",
      tags: ["symbols", "debug-info", "native", "sensitive-artifact"],
      dimensions: { symbol_format: "DWARF" },
      source_refs: ["performance-lab-catalog"],
    },
    {
      id: "symbol-format:pdb",
      label: "PDB",
      kind: "symbol-format",
      status: "cataloged",
      tags: ["symbols", "debug-info", "windows", "sensitive-artifact"],
      dimensions: { symbol_format: "PDB" },
      source_refs: ["performance-lab-catalog"],
    },
  ],
}

export const ecosystemCoverageCatalogSeed = createEcosystemCoverageCatalog(ecosystemCoverageCatalogSeedInput)

export const targetAppLocalCommandProcessCapabilityDescriptor = createTargetCapabilityDescriptor({
  id: "target-app-local-command-process",
  name: "Local command-process target app",
  status: "supported",
  compatibility_level: "black-box-command-process",
  target_interfaces: ["command-process"],
  ecosystem: {
    extra: {
      app_scope: ["local-command", "desktop-command", "self-profile-command"],
    },
  },
  launch: { kind: "command", required: true },
  measurements: [
    "duration",
    "rss",
    "process-resources",
    "renderer-heap",
    "dom-nodes",
    "trace-spans",
    "causal-drilldown-packs",
    "resource-profiles",
    "stdout-stderr-volume",
    "artifact-read-volume",
  ],
  probes: [
    "process-tree",
    "resource-counters",
    "run-artifacts",
    "runtime-trace",
    "runtime-causal-drilldown",
    "resource-profile-matrix",
    "cdp-ui-trace",
    "ui-renderer-trace",
    "heap-snapshot-diff",
    "allocation-sampling-profile",
    "cpu-profile",
    "event-loop-delay",
    "build-tooling-trace",
    "platform-profiler",
    "local-http-loopback",
  ],
  workload_shapes: [
    "startup",
    "interactive-smoke",
    "desktop-or-self-profile",
    "ui-interaction-trace",
    "cli-trace",
    "startup-trace",
    "server-trace",
    "tui-trace",
    "ipc-trace",
    "io-artifact-trace",
    "agent-loop-trace",
  ],
  artifact_sensitivity: ["process-logs", "command-args", "env", "local-paths"],
  support: {
    test_refs: [
      "packages/runner/test/target-capabilities.test.ts",
      "packages/runner/test/memory-harness/cli-main.test.ts",
    ],
    smoke_refs: ["agent improve-target --dry-run", "agent run-target --execute"],
    artifact_policy_refs: ["AGENTS.md", "docs/artifact-access-matrix.md"],
    known_limitations: [
      "Black-box target support can measure and create bounded repair handoffs. UI trace diagnostics require a target-exposed local control endpoint such as browser or Electron CDP; deeper runtime, framework, device, datastore, or protocol diagnostics require source, MCP docs, docs, or explicit detective-work follow-up.",
    ],
    proven_dimensions: ["target_interfaces", "launch.kind", "measurements", "workload_shapes", "artifact_sensitivity"],
  },
})

export function createTargetCapabilityDescriptor(input: TargetCapabilityDescriptor): TargetCapabilityDescriptor {
  assertNonEmpty(input.id, "target capability id")
  assertNonEmpty(input.name, `target capability ${input.id} name`)
  assertKnown(input.status, targetSupportStatuses, `target capability ${input.id} status`)
  assertKnown(input.compatibility_level, targetCompatibilityLevels, `target capability ${input.id} compatibility_level`)
  assertNonEmptyArray(input.target_interfaces, `target capability ${input.id} target_interfaces`)
  for (const targetInterface of input.target_interfaces) {
    assertKnown(targetInterface, targetInterfaceKinds, `target capability ${input.id} target interface`)
  }
  assertKnown(input.launch.kind, targetLaunchKinds, `target capability ${input.id} launch.kind`)
  assertNonEmptyArray(input.measurements, `target capability ${input.id} measurements`)
  assertNonEmptyArray(input.workload_shapes, `target capability ${input.id} workload_shapes`)
  assertNonEmptyArray(input.artifact_sensitivity, `target capability ${input.id} artifact_sensitivity`)
  if (input.status === "supported") assertSupportedEvidence(input.id, input.support)
  return input
}

export function createEcosystemCoverageCatalog(input: EcosystemCoverageCatalog): EcosystemCoverageCatalog {
  if (input.schema_version !== targetCapabilitySchemaVersion)
    throw new Error("ecosystem coverage catalog schema_version must be 1")
  assertUnique(
    input.sources.map((source) => source.id),
    "ecosystem coverage catalog source ids",
  )
  assertUnique(
    input.entries.map((entry) => entry.id),
    "ecosystem coverage catalog entry ids",
  )
  const sourceIds = new Set(input.sources.map((source) => source.id))
  for (const source of input.sources) {
    assertNonEmpty(source.id, "ecosystem coverage catalog source id")
    assertNonEmpty(source.label, `ecosystem coverage catalog source ${source.id} label`)
  }
  for (const entry of input.entries) {
    assertNonEmpty(entry.id, "ecosystem coverage catalog entry id")
    assertNonEmpty(entry.label, `ecosystem coverage catalog entry ${entry.id} label`)
    assertKnown(entry.status, targetSupportStatuses, `ecosystem coverage catalog entry ${entry.id} status`)
    assertNonEmptyArray(entry.tags, `ecosystem coverage catalog entry ${entry.id} tags`)
    assertNonEmptyArray(entry.source_refs, `ecosystem coverage catalog entry ${entry.id} source_refs`)
    for (const sourceRef of entry.source_refs) {
      if (!sourceIds.has(sourceRef))
        throw new Error(`ecosystem coverage catalog entry ${entry.id} has unknown source_ref ${sourceRef}`)
    }
    if (entry.status === "supported" && (entry.support_descriptor_ids?.length ?? 0) === 0) {
      throw new Error(`supported catalog entry ${entry.id} requires support_descriptor_ids`)
    }
  }
  return input
}

export function buildTargetSupportMatrix(input: {
  catalog: EcosystemCoverageCatalog
  descriptors: TargetCapabilityDescriptor[]
}): TargetSupportMatrix {
  const catalog = createEcosystemCoverageCatalog(input.catalog)
  const descriptors = input.descriptors.map((descriptor) => createTargetCapabilityDescriptor(descriptor))
  const descriptorsById = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]))
  const describedCatalogEntries = new Set<string>()

  const rows = catalog.entries.map((entry) => {
    const descriptor = firstDescriptorForEntry(entry, descriptorsById)
    if (descriptor) describedCatalogEntries.add(descriptor.id)
    return catalogEntrySupportRow(entry, descriptor)
  })

  for (const descriptor of descriptors) {
    if (describedCatalogEntries.has(descriptor.id)) continue
    rows.push({
      id: descriptor.id,
      label: descriptor.name,
      kind: "target-capability",
      status: descriptor.status,
      descriptor_id: descriptor.id,
      compatibility_level: descriptor.compatibility_level,
      dimensions: descriptor.ecosystem,
      missing_requirements: supportMissingRequirements(descriptor),
    })
  }

  return { rows }
}

export function createTargetAppSupportPlan(config: TargetAppConfig): TargetAppSupportPlan {
  const descriptor = createTargetCapabilityDescriptor(targetAppLocalCommandProcessCapabilityDescriptor)
  return {
    schema_version: targetCapabilitySchemaVersion,
    product: "performance-lab",
    purpose: "target-app-support-plan",
    status: "supported",
    scope: "any-declared-local-command-app",
    target: {
      id: config.target.id,
      kind: config.target.kind,
      interface: "command-process",
      launch: {
        kind: "command",
        explicit_execution_required: true,
      },
    },
    capability: {
      descriptor_id: "target-app-local-command-process",
      status: descriptor.status,
      compatibility_level: "black-box-command-process",
      target_interfaces: ["command-process"],
      missing_requirements: supportMissingRequirements(descriptor),
      known_limitations: descriptor.support?.known_limitations ?? [],
    },
    measurement: {
      black_box_supported: true,
      target_execution: "explicit-only",
      workload: config.measurement.workload,
      mode: config.measurement.mode,
      assessments: enabledRunAssessmentIds(config.measurement.assessments),
      ...(config.measurement.resource_profile ? { resource_profile: config.measurement.resource_profile } : {}),
      agent_execution_command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
    },
    repair: {
      status: "available-after-run-artifacts",
      provider_execution: "policy-gated",
      autonomous_repair_enabled: false,
      source_root: config.improvement_scope.source_root,
      allowed_paths: [...config.improvement_scope.allowed_paths],
      required_tests: [...config.improvement_scope.required_tests],
      next_commands: [
        ["performance-lab", "agent", "orient", "<output-dir>"],
        ["performance-lab", "agent", "plan-next", "<output-dir>"],
      ],
    },
    context_strategy: {
      preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
      run_artifacts: {
        acquisition: "agent run-target --execute",
        reason: "Measured local artifacts are the first source of truth before source or docs expansion.",
      },
      source_code: {
        acquisition: "agent source-plan --dry-run",
        retention_default: "keep-between-runs",
        automatic_network_discovery: false,
        explicit_pins_required: true,
        combines_with_mcp_and_docs: true,
      },
      mcp_documentation: {
        status: "declared-context-only",
        combines_with_source_code: true,
      },
      documentation: {
        status: "declared-context-only",
        combines_with_source_code: true,
      },
      detective_work: {
        status: "planned-only-requires-explicit-followup",
        techniques: [
          "runtime-introspection",
          "implementation-examples",
          "execution-tracing",
          "diagnostic-probes",
          "binary-inspection",
        ],
      },
    },
    safety: {
      target_execution: false,
      provider_execution: false,
      repair_execution: false,
      telemetry_export: false,
      autonomous_repair_enabled: false,
    },
  }
}

export function planLowLevelDiagnosticEscalation(
  input: LowLevelDiagnosticEscalationRequest,
): LowLevelDiagnosticEscalationPlan {
  assertNonEmpty(input.finding_id, "low-level diagnostic escalation finding_id")
  const target = createTargetCapabilityDescriptor(input.target)
  const availableDescriptors = (input.available_descriptors as TargetCapabilityDescriptor[]).map((descriptor) =>
    createTargetCapabilityDescriptor(descriptor),
  )
  for (const signal of input.signals) {
    assertKnown(signal, lowLevelDiagnosticSignals, "low-level diagnostic signal")
  }

  if (input.signals.length === 0) {
    return lowLevelEscalationPlan(input.finding_id, "not-applicable", "no-low-level-signal", [], [], [], false, [
      "No instruction-level evidence signals were present.",
    ])
  }

  const candidates = availableDescriptors.filter(
    (descriptor) => isLowLevelDiagnosticDescriptor(descriptor) && matchesLowLevelTarget(target, descriptor),
  )
  if (candidates.length === 0) {
    return lowLevelEscalationPlan(
      input.finding_id,
      "blocked",
      "low-level-diagnostics-unavailable",
      [],
      ["target-capability-descriptor"],
      [],
      true,
      ["No matching instruction-level diagnostic descriptor is available for this target."],
    )
  }

  const supported = candidates.filter(
    (descriptor) => descriptor.status === "supported" && supportMissingRequirements(descriptor).length === 0,
  )
  if (supported.length === 0) {
    return lowLevelEscalationPlan(
      input.finding_id,
      "blocked",
      "supported-low-level-diagnostics-unavailable",
      candidates.map((descriptor) => descriptor.id),
      unique(candidates.flatMap((descriptor) => supportMissingRequirements(descriptor))),
      unique(candidates.flatMap((descriptor) => descriptor.artifact_sensitivity)),
      true,
      ["Instruction-level diagnostics exist only below supported status for this target."],
    )
  }

  if (!input.user_opt_in) {
    return lowLevelEscalationPlan(
      input.finding_id,
      "blocked",
      "explicit-opt-in-required",
      supported.map((descriptor) => descriptor.id),
      [],
      unique(supported.flatMap((descriptor) => descriptor.artifact_sensitivity)),
      true,
      ["Instruction-level diagnostics can expose disassembly, symbols, paths, and native diagnostic artifacts."],
    )
  }

  return lowLevelEscalationPlan(
    input.finding_id,
    "recommended",
    "low-level-signal-with-supported-diagnostics",
    supported.map((descriptor) => descriptor.id),
    [],
    unique(supported.flatMap((descriptor) => descriptor.artifact_sensitivity)),
    true,
    ["Run instruction-level diagnostics as an explicit follow-up; do not enable them by default."],
  )
}

function languageCatalogEntry(language: string): EcosystemCatalogEntry {
  return {
    id: `language:${slug(language)}`,
    label: language,
    kind: "language",
    status: "cataloged",
    tags: ["language"],
    dimensions: { language },
    source_refs: ["exercism-tracks"],
  }
}

function sqlDialectCatalogEntry(dialect: string): EcosystemCatalogEntry {
  return {
    id: `dialect:${slug(dialect)}`,
    label: dialect,
    kind: "dialect",
    status: "cataloged",
    tags: ["sql", "dialect", "database"],
    dimensions: { language: "SQL", dialect },
    source_refs: ["performance-lab-catalog"],
  }
}

function catalogEntrySupportRow(
  entry: EcosystemCatalogEntry,
  descriptor: TargetCapabilityDescriptor | undefined,
): TargetSupportMatrixRow {
  return {
    id: entry.id,
    label: entry.label,
    kind: entry.kind,
    status: supportStatusFor(entry, descriptor),
    descriptor_id: descriptor?.id,
    compatibility_level: descriptor?.compatibility_level,
    dimensions: { ...entry.dimensions, ...(descriptor ? descriptor.ecosystem : {}) },
    missing_requirements: descriptor ? supportMissingRequirements(descriptor) : ["target-capability-descriptor"],
  }
}

function firstDescriptorForEntry(
  entry: EcosystemCatalogEntry,
  descriptorsById: Map<string, TargetCapabilityDescriptor>,
): TargetCapabilityDescriptor | undefined {
  const descriptors = ((entry.support_descriptor_ids ?? []) as string[])
    .map((id: string) => descriptorsById.get(id))
    .filter((descriptor): descriptor is TargetCapabilityDescriptor => descriptor !== undefined)
  return (
    descriptors.find((descriptor) => descriptor.status === "supported") ??
    descriptors.find((descriptor) => descriptor.status === "experimental") ??
    descriptors[0]
  )
}

function supportStatusFor(
  entry: EcosystemCatalogEntry,
  descriptor: TargetCapabilityDescriptor | undefined,
): TargetSupportStatus {
  if (!descriptor) return entry.status
  if (descriptor.status === "supported") return "supported"
  if (descriptor.status === "experimental" && entry.status === "cataloged") return "experimental"
  return entry.status
}

function supportMissingRequirements(descriptor: TargetCapabilityDescriptor): string[] {
  if (descriptor.status === "supported") return []
  const support = descriptor.support
  const missing: string[] = []
  if ((support?.test_refs.length ?? 0) === 0) missing.push("test_refs")
  if ((support?.smoke_refs.length ?? 0) === 0) missing.push("smoke_refs")
  if ((support?.artifact_policy_refs.length ?? 0) === 0) missing.push("artifact_policy_refs")
  if ((support?.known_limitations.length ?? 0) === 0) missing.push("known_limitations")
  return missing
}

function lowLevelEscalationPlan(
  findingId: string,
  decision: LowLevelDiagnosticEscalationDecision,
  reason: LowLevelDiagnosticEscalationReason,
  candidateDescriptorIds: string[],
  missingRequirements: string[],
  artifactSensitivity: string[],
  requiredOptIn: boolean,
  safetyNotes: string[],
): LowLevelDiagnosticEscalationPlan {
  return {
    finding_id: findingId,
    decision,
    reason,
    candidate_descriptor_ids: candidateDescriptorIds,
    missing_requirements: missingRequirements,
    artifact_sensitivity: artifactSensitivity,
    required_opt_in: requiredOptIn,
    safety_notes: safetyNotes,
  }
}

function isLowLevelDiagnosticDescriptor(descriptor: TargetCapabilityDescriptor): boolean {
  return (
    descriptor.compatibility_level === "runtime-deep-diagnostic" &&
    descriptor.target_interfaces.includes("runtime-deep-diagnostic") &&
    (hasLowLevelDimension(descriptor.ecosystem) ||
      (descriptor.probes as string[]).some((probe: string) =>
        ["disassembly", "symbolication", "native-profiler", "gpu-profiler"].includes(probe),
      ))
  )
}

function hasLowLevelDimension(dimensions: TargetEcosystemDimensions): boolean {
  return [
    dimensions.instruction_set_architecture,
    dimensions.isa_version,
    dimensions.microarchitecture,
    dimensions.accelerator_api,
    dimensions.accelerator_architecture,
    dimensions.binary_format,
    dimensions.abi,
    dimensions.symbol_format,
  ].some((value) => value !== undefined && value.length > 0)
}

function matchesLowLevelTarget(target: TargetCapabilityDescriptor, descriptor: TargetCapabilityDescriptor): boolean {
  const keys: Array<keyof TargetEcosystemDimensions> = [
    "instruction_set_architecture",
    "accelerator_api",
    "intermediate_representation",
    "binary_format",
    "abi",
    "symbol_format",
  ]
  return keys.some((key) => valuesMatch(target.ecosystem[key], descriptor.ecosystem[key]))
}

function valuesMatch(left: unknown, right: unknown) {
  return typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase()
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

function assertSupportedEvidence(id: string, support: TargetSupportEvidence | undefined) {
  if (!support) throw new Error(`supported target capability ${id} requires support evidence`)
  for (const field of [
    "test_refs",
    "smoke_refs",
    "artifact_policy_refs",
    "known_limitations",
    "proven_dimensions",
  ] as const) {
    if (support[field].length === 0) throw new Error(`supported target capability ${id} requires ${field}`)
  }
}

function assertNonEmpty(value: string | undefined, field: string) {
  if (!value || value.trim().length === 0) throw new Error(`${field} must be non-empty`)
}

function assertNonEmptyArray(value: readonly unknown[] | undefined, field: string) {
  if (!value || value.length === 0) throw new Error(`${field} must be non-empty`)
}

function assertKnown(value: string, allowed: readonly string[], field: string) {
  if (!allowed.includes(value)) throw new Error(`${field} must be one of ${allowed.join(", ")}`)
}

function assertUnique(values: string[], field: string) {
  const seen = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) throw new Error(`${field} must be unique`)
    seen.add(value)
  }
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/#/g, "sharp")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}
