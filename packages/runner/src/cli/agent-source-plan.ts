import { stat } from "node:fs/promises"
import { isAbsolute, join, relative, resolve } from "node:path"

type SourceAcquisitionKind = "github" | "git" | "archive" | "local"
type SourceAcquisitionStatus = "ready-to-acquire" | "available"
type SourceRetentionMode = "keep-between-runs" | "cleanup-after-run" | "force-clean-before-acquire"
type DetectiveWorkLayerId =
  | "runtime-introspection"
  | "implementation-examples"
  | "execution-tracing"
  | "diagnostic-probes"
  | "binary-inspection"
type SourceContextOption =
  | {
      order: number
      kind: "source-code"
      status: SourceAcquisitionStatus
      reason: string
    }
  | {
      order: number
      kind: "mcp-documentation"
      status: "declared-context"
      server: string
      resource_uri: string
      tool?: string
    }
  | {
      order: number
      kind: "documentation"
      status: "declared-context"
      title?: string
      url: string
    }

export type AgentReferenceSourceAcquisitionPlan = {
  schema_version: 1
  product: "performance-lab"
  purpose: "reference-source-acquisition-plan"
  mode: "repair"
  status: "ready"
  safety: {
    dry_run: true
    network_execution: false
    source_mutation: false
    provider_execution: false
    target_execution: false
    telemetry_export: false
    reference_sources_read_only: true
    reference_import_policy: "do-not-import-from-reference-source"
  }
  acquisition_policy: {
    requires_explicit_pins: true
    default_materialization_root: string
    materialization_strategy: "pinned-reference-cache"
    retention_policy: {
      default_mode: "keep-between-runs"
      requested_mode: SourceRetentionMode
      cleanup_is_opt_in: true
      force_cleanup_requires_explicit_request: true
      local_sources_owned_by_performance_lab: false
    }
  }
  context_resolution_policy: {
    strategy: "combine-available-evidence"
    preferred_order: ["source-code", "mcp-documentation", "documentation", "detective-work"]
    combines_available_layers: true
    source_code_requires_pins: true
    automatic_network_discovery: false
    documentation_fallbacks_require_declaration: true
    detective_work_when_context_missing: true
    detective_work_requires_explicit_execution: true
  }
  worktree_root: string
  declared_context: SourceContextOption[]
  sources: PlannedReferenceSource[]
  cleanup_steps: SourceCleanupStep[]
  detective_work?: DetectiveWorkPlan
  repair_context_request: {
    schema_version: 1
    worktree_root: string
    repair: SourceAcquisitionRequest["repair"]
    reference_sources: Array<{
      id: string
      path: string
      purpose?: string
      include_extensions?: string[]
    }>
    limits?: SourceAcquisitionRequest["limits"]
  }
  next_commands: string[][]
}

export type PlannedReferenceSource = {
  id: string
  kind: SourceAcquisitionKind
  status: SourceAcquisitionStatus
  materialize_path: string
  absolute_path: string
  read_only: true
  retention: {
    mode: SourceRetentionMode
    owned_by_performance_lab: boolean
    cleanup_planned: boolean
    force_cleanup: boolean
  }
  context_options: SourceContextOption[]
  provenance: {
    url?: string
    ref?: string
    commit?: string
    sha256?: string
    local_path?: string
    trust: "external-reference" | "local-reference"
  }
  acquisition_steps: Array<{
    tool: "git" | "archive" | "local"
    argv: string[]
    network_required: boolean
    writes: string[]
  }>
  cleanup_steps: SourceCleanupStep[]
}

export type SourceCleanupStep = {
  tool: "filesystem"
  action: "remove-tree"
  path: string
  absolute_path: string
  timing: "after-run" | "before-acquire"
  force: boolean
  reason: string
}

type DetectiveWorkPlan = {
  status: "planned"
  target: {
    id: string
    package?: string
    language?: string
    runtime?: string
    entrypoint?: string
    observed_from?: string[]
  }
  safety: {
    dry_run: true
    execution: false
    network_search: false
    debugger_attach: false
    binary_decompilation: false
    requires_explicit_followup: true
  }
  evidence_layers: Array<{
    order: number
    id: DetectiveWorkLayerId
    mode:
      | "requires-explicit-target-execution"
      | "requires-explicit-network-discovery"
      | "requires-explicit-debugging"
      | "requires-explicit-probe-run"
      | "requires-explicit-legal-consent"
    status: "planned"
    techniques: string[]
    guardrails: string[]
  }>
  next_actions: string[]
}

type SourceAcquisitionRequest = {
  schema_version: 1
  worktree_root: string
  materialization_root?: string
  repair: {
    task_id?: string
    topic: string
    allowed_paths: string[]
  }
  retention?: {
    mode?: SourceRetentionMode
  }
  sources: SourceAcquisitionSourceRequest[]
  context?: SourceContextLayers
  detective_work?: DetectiveWorkRequest
  limits?: {
    max_files_per_source?: number
    max_scan_files_per_source?: number
    max_bytes_per_file?: number
  }
}

type DetectiveWorkRequest = {
  id: string
  package?: string
  language?: string
  runtime?: string
  entrypoint?: string
  observed_from?: string[]
}

type SourceAcquisitionSourceRequest = {
  id: string
  kind: SourceAcquisitionKind
  purpose?: string
  include_extensions?: string[]
  context?: SourceContextLayers
  materialize_path?: string
  owner?: string
  repo?: string
  url?: string
  ref?: string
  commit?: string
  sha256?: string
  path?: string
}

type SourceContextLayers = {
  mcp_documentation?: Array<{
    server: string
    resource_uri: string
    tool?: string
  }>
  documentation?: Array<{
    title?: string
    url: string
  }>
}

export async function planReferenceSourceAcquisition(value: unknown): Promise<AgentReferenceSourceAcquisitionPlan> {
  const request = parseSourceAcquisitionRequest(value)
  const worktreeRoot = resolve(request.worktree_root)
  const materializationRoot = request.materialization_root ?? "refs"
  const retentionMode = request.retention?.mode ?? "keep-between-runs"
  const declaredContext = declaredContextOptions(request.context)
  const absoluteMaterializationRoot = resolveRelativePath(
    worktreeRoot,
    materializationRoot,
    "source acquisition materialization_root",
  )
  const allowedPaths = request.repair.allowed_paths.map((path, index) =>
    resolveRelativePath(worktreeRoot, path, `source acquisition repair.allowed_paths[${index}]`),
  )
  const sources: PlannedReferenceSource[] = []

  for (const [index, source] of request.sources.entries()) {
    sources.push(
      await planSource(
        source,
        index,
        worktreeRoot,
        materializationRoot,
        absoluteMaterializationRoot,
        allowedPaths,
        retentionMode,
      ),
    )
  }
  const cleanupSteps = sources.flatMap((source) => source.cleanup_steps)
  const detectiveWork = request.detective_work ? planDetectiveWork(request.detective_work) : undefined

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "reference-source-acquisition-plan",
    mode: "repair",
    status: "ready",
    safety: {
      dry_run: true,
      network_execution: false,
      source_mutation: false,
      provider_execution: false,
      target_execution: false,
      telemetry_export: false,
      reference_sources_read_only: true,
      reference_import_policy: "do-not-import-from-reference-source",
    },
    acquisition_policy: {
      requires_explicit_pins: true,
      default_materialization_root: materializationRoot,
      materialization_strategy: "pinned-reference-cache",
      retention_policy: {
        default_mode: "keep-between-runs",
        requested_mode: retentionMode,
        cleanup_is_opt_in: true,
        force_cleanup_requires_explicit_request: true,
        local_sources_owned_by_performance_lab: false,
      },
    },
    context_resolution_policy: {
      strategy: "combine-available-evidence",
      preferred_order: ["source-code", "mcp-documentation", "documentation", "detective-work"],
      combines_available_layers: true,
      source_code_requires_pins: true,
      automatic_network_discovery: false,
      documentation_fallbacks_require_declaration: true,
      detective_work_when_context_missing: true,
      detective_work_requires_explicit_execution: true,
    },
    worktree_root: worktreeRoot,
    declared_context: declaredContext,
    sources,
    cleanup_steps: cleanupSteps,
    ...(detectiveWork ? { detective_work: detectiveWork } : {}),
    repair_context_request: {
      schema_version: 1,
      worktree_root: worktreeRoot,
      repair: request.repair,
      reference_sources: sources.map((source) => {
        const original = request.sources.find((candidate) => candidate.id === source.id)
        return {
          id: source.id,
          path: source.materialize_path,
          ...(original?.purpose ? { purpose: original.purpose } : {}),
          ...(original?.include_extensions ? { include_extensions: [...original.include_extensions] } : {}),
        }
      }),
      ...(request.limits ? { limits: request.limits } : {}),
    },
    next_commands:
      sources.length > 0 ? [["performance-lab", "agent", "repair-context", "<repair-context-request-json-file>"]] : [],
  }
}

async function planSource(
  source: SourceAcquisitionSourceRequest,
  index: number,
  worktreeRoot: string,
  materializationRoot: string,
  absoluteMaterializationRoot: string,
  allowedPaths: string[],
  retentionMode: SourceRetentionMode,
): Promise<PlannedReferenceSource> {
  const prefix = `source acquisition sources[${index}]`
  if (source.kind === "local") {
    if (!source.path) throw new Error(`${prefix}.path is required for local sources`)
    const absolutePath = resolveRelativePath(worktreeRoot, source.path, `${prefix}.path`)
    await stat(absolutePath).catch(() => {
      throw new Error(`${prefix}.path does not exist`)
    })
    assertDoesNotOverlapRepairScope(absolutePath, allowedPaths, `${prefix}.path`)
    return {
      id: source.id,
      kind: "local",
      status: "available",
      materialize_path: normalizedRelativePath(worktreeRoot, absolutePath),
      absolute_path: absolutePath,
      read_only: true,
      retention: sourceRetention("local", retentionMode),
      context_options: contextOptions("available", source.context),
      provenance: {
        local_path: normalizedRelativePath(worktreeRoot, absolutePath),
        trust: "local-reference",
      },
      acquisition_steps: [],
      cleanup_steps: [],
    }
  }

  const materializePath = source.materialize_path ?? join(materializationRoot, slug(source.id))
  const absolutePath = resolveRelativePath(worktreeRoot, materializePath, `${prefix}.materialize_path`)
  assertContains(
    absoluteMaterializationRoot,
    absolutePath,
    `${prefix}.materialize_path must stay inside materialization_root`,
  )
  assertDoesNotOverlapRepairScope(absolutePath, allowedPaths, `${prefix}.materialize_path`)

  if (source.kind === "github") {
    const owner = requiredRepoSegment(source.owner, `${prefix}.owner`)
    const repo = requiredRepoSegment(source.repo, `${prefix}.repo`)
    const ref = requiredString(source.ref, `${prefix}.ref`)
    const commit = requiredCommit(source.commit, `${prefix}.commit`, "github")
    const url = `https://github.com/${owner}/${repo}`
    return {
      id: source.id,
      kind: "github",
      status: "ready-to-acquire",
      materialize_path: normalizedRelativePath(worktreeRoot, absolutePath),
      absolute_path: absolutePath,
      read_only: true,
      retention: sourceRetention("github", retentionMode),
      context_options: contextOptions("ready-to-acquire", source.context),
      provenance: {
        url,
        ref,
        commit,
        trust: "external-reference",
      },
      acquisition_steps: [
        {
          tool: "git",
          argv: ["git", "clone", "--filter=blob:none", `${url}.git`, absolutePath],
          network_required: true,
          writes: [normalizedRelativePath(worktreeRoot, absolutePath)],
        },
        {
          tool: "git",
          argv: ["git", "-C", absolutePath, "checkout", commit],
          network_required: false,
          writes: [normalizedRelativePath(worktreeRoot, absolutePath)],
        },
      ],
      cleanup_steps: cleanupStepsForSource("github", retentionMode, worktreeRoot, absolutePath),
    }
  }

  if (source.kind === "git") {
    const url = requiredString(source.url, `${prefix}.url`)
    const ref = requiredString(source.ref, `${prefix}.ref`)
    const commit = requiredCommit(source.commit, `${prefix}.commit`, "git")
    return {
      id: source.id,
      kind: "git",
      status: "ready-to-acquire",
      materialize_path: normalizedRelativePath(worktreeRoot, absolutePath),
      absolute_path: absolutePath,
      read_only: true,
      retention: sourceRetention("git", retentionMode),
      context_options: contextOptions("ready-to-acquire", source.context),
      provenance: {
        url,
        ref,
        commit,
        trust: "external-reference",
      },
      acquisition_steps: [
        {
          tool: "git",
          argv: ["git", "clone", "--filter=blob:none", url, absolutePath],
          network_required: true,
          writes: [normalizedRelativePath(worktreeRoot, absolutePath)],
        },
        {
          tool: "git",
          argv: ["git", "-C", absolutePath, "checkout", commit],
          network_required: false,
          writes: [normalizedRelativePath(worktreeRoot, absolutePath)],
        },
      ],
      cleanup_steps: cleanupStepsForSource("git", retentionMode, worktreeRoot, absolutePath),
    }
  }

  const url = requiredString(source.url, `${prefix}.url`)
  const sha256 = requiredSha256(source.sha256, `${prefix}.sha256`)
  return {
    id: source.id,
    kind: "archive",
    status: "ready-to-acquire",
    materialize_path: normalizedRelativePath(worktreeRoot, absolutePath),
    absolute_path: absolutePath,
    read_only: true,
    retention: sourceRetention("archive", retentionMode),
    context_options: contextOptions("ready-to-acquire", source.context),
    provenance: {
      url,
      sha256,
      trust: "external-reference",
    },
    acquisition_steps: [
      {
        tool: "archive",
        argv: ["fetch-archive", "--url", url, "--sha256", sha256, "--output", absolutePath],
        network_required: true,
        writes: [normalizedRelativePath(worktreeRoot, absolutePath)],
      },
    ],
    cleanup_steps: cleanupStepsForSource("archive", retentionMode, worktreeRoot, absolutePath),
  }
}

function parseSourceAcquisitionRequest(value: unknown): SourceAcquisitionRequest {
  if (!isObject(value)) throw new Error("source acquisition request must be an object")
  if (value.schema_version !== 1) throw new Error("source acquisition schema_version must be 1")
  const detectiveWork = value.detective_work === undefined ? undefined : parseDetectiveWork(value.detective_work)
  if (value.context !== undefined && value.fallbacks !== undefined)
    throw new Error("source acquisition must declare either context or fallbacks, not both")
  const declaredContext =
    value.context === undefined && value.fallbacks === undefined
      ? undefined
      : parseContextLayers(
          value.context === undefined ? value.fallbacks : value.context,
          value.context === undefined ? "source acquisition fallbacks" : "source acquisition context",
        )
  const hasDeclaredContext = contextLayerCount(declaredContext) > 0
  const request: SourceAcquisitionRequest = {
    schema_version: 1,
    worktree_root: requiredString(value.worktree_root, "source acquisition worktree_root"),
    repair: parseRepair(value.repair),
    sources: parseSources(value.sources, { allowEmpty: detectiveWork !== undefined || hasDeclaredContext }),
  }
  if (declaredContext) request.context = declaredContext
  if (detectiveWork) request.detective_work = detectiveWork
  if (value.materialization_root !== undefined) {
    request.materialization_root = requiredString(value.materialization_root, "source acquisition materialization_root")
  }
  if (value.retention !== undefined) request.retention = parseRetention(value.retention)
  if (value.limits !== undefined) request.limits = parseLimits(value.limits)
  return request
}

function parseRepair(value: unknown): SourceAcquisitionRequest["repair"] {
  if (!isObject(value)) throw new Error("source acquisition repair must be an object")
  return {
    ...(value.task_id === undefined
      ? {}
      : { task_id: requiredString(value.task_id, "source acquisition repair.task_id") }),
    topic: requiredString(value.topic, "source acquisition repair.topic"),
    allowed_paths: stringArray(value.allowed_paths, "source acquisition repair.allowed_paths", { nonEmpty: true }),
  }
}

function parseSources(
  value: unknown,
  options?: {
    allowEmpty?: boolean
  },
): SourceAcquisitionSourceRequest[] {
  if (value === undefined && options?.allowEmpty) return []
  if (!Array.isArray(value) || (!options?.allowEmpty && value.length === 0))
    throw new Error("source acquisition sources must be a non-empty array")
  const seen = new Set<string>()
  return value.map((source, index) => {
    const prefix = `source acquisition sources[${index}]`
    if (!isObject(source)) throw new Error(`${prefix} must be an object`)
    const id = requiredString(source.id, `${prefix}.id`)
    if (seen.has(id)) throw new Error(`${prefix}.id must be unique`)
    seen.add(id)
    const kind = parseSourceKind(source.kind, `${prefix}.kind`)
    if (source.context !== undefined && source.fallbacks !== undefined)
      throw new Error(`${prefix} must declare either context or fallbacks, not both`)
    return {
      id,
      kind,
      ...(source.purpose === undefined ? {} : { purpose: requiredString(source.purpose, `${prefix}.purpose`) }),
      ...(source.include_extensions === undefined
        ? {}
        : { include_extensions: parseIncludeExtensions(source.include_extensions, `${prefix}.include_extensions`) }),
      ...(source.context === undefined && source.fallbacks === undefined
        ? {}
        : {
            context: parseContextLayers(
              source.context === undefined ? source.fallbacks : source.context,
              source.context === undefined ? `${prefix}.fallbacks` : `${prefix}.context`,
            ),
          }),
      ...(source.materialize_path === undefined
        ? {}
        : { materialize_path: requiredString(source.materialize_path, `${prefix}.materialize_path`) }),
      ...(source.owner === undefined ? {} : { owner: requiredString(source.owner, `${prefix}.owner`) }),
      ...(source.repo === undefined ? {} : { repo: requiredString(source.repo, `${prefix}.repo`) }),
      ...(source.url === undefined ? {} : { url: requiredString(source.url, `${prefix}.url`) }),
      ...(source.ref === undefined ? {} : { ref: requiredString(source.ref, `${prefix}.ref`) }),
      ...(source.commit === undefined ? {} : { commit: requiredString(source.commit, `${prefix}.commit`) }),
      ...(source.sha256 === undefined ? {} : { sha256: requiredString(source.sha256, `${prefix}.sha256`) }),
      ...(source.path === undefined ? {} : { path: requiredString(source.path, `${prefix}.path`) }),
    }
  })
}

function parseDetectiveWork(value: unknown): DetectiveWorkRequest {
  if (!isObject(value)) throw new Error("source acquisition detective_work must be an object")
  return {
    id: requiredString(value.id, "source acquisition detective_work.id"),
    ...(value.package === undefined
      ? {}
      : { package: requiredString(value.package, "source acquisition detective_work.package") }),
    ...(value.language === undefined
      ? {}
      : { language: requiredString(value.language, "source acquisition detective_work.language") }),
    ...(value.runtime === undefined
      ? {}
      : { runtime: requiredString(value.runtime, "source acquisition detective_work.runtime") }),
    ...(value.entrypoint === undefined
      ? {}
      : { entrypoint: requiredString(value.entrypoint, "source acquisition detective_work.entrypoint") }),
    ...(value.observed_from === undefined
      ? {}
      : {
          observed_from: stringArray(value.observed_from, "source acquisition detective_work.observed_from", {
            nonEmpty: true,
          }),
        }),
  }
}

function parseRetention(value: unknown): SourceAcquisitionRequest["retention"] {
  if (!isObject(value)) throw new Error("source acquisition retention must be an object")
  return value.mode === undefined ? {} : { mode: parseRetentionMode(value.mode, "source acquisition retention.mode") }
}

function parseContextLayers(value: unknown, prefix: string): SourceContextLayers {
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  return {
    ...(value.mcp_documentation === undefined
      ? {}
      : { mcp_documentation: parseMcpDocumentationFallbacks(value.mcp_documentation, prefix) }),
    ...(value.documentation === undefined
      ? {}
      : { documentation: parseDocumentationFallbacks(value.documentation, prefix) }),
  }
}

function parseMcpDocumentationFallbacks(value: unknown, prefix: string): SourceContextLayers["mcp_documentation"] {
  if (!Array.isArray(value)) throw new Error(`${prefix}.mcp_documentation must be an array`)
  return value.map((entry, index) => {
    const entryPrefix = `${prefix}.mcp_documentation[${index}]`
    if (!isObject(entry)) throw new Error(`${entryPrefix} must be an object`)
    return {
      server: requiredString(entry.server, `${entryPrefix}.server`),
      resource_uri: requiredString(entry.resource_uri, `${entryPrefix}.resource_uri`),
      ...(entry.tool === undefined ? {} : { tool: requiredString(entry.tool, `${entryPrefix}.tool`) }),
    }
  })
}

function parseDocumentationFallbacks(value: unknown, prefix: string): SourceContextLayers["documentation"] {
  if (!Array.isArray(value)) throw new Error(`${prefix}.documentation must be an array`)
  return value.map((entry, index) => {
    const entryPrefix = `${prefix}.documentation[${index}]`
    if (!isObject(entry)) throw new Error(`${entryPrefix} must be an object`)
    const url = requiredString(entry.url, `${entryPrefix}.url`)
    if (!/^https?:\/\//i.test(url)) throw new Error(`${entryPrefix}.url must be an http(s) URL`)
    return {
      ...(entry.title === undefined ? {} : { title: requiredString(entry.title, `${entryPrefix}.title`) }),
      url,
    }
  })
}

function parseLimits(value: unknown): SourceAcquisitionRequest["limits"] {
  if (!isObject(value)) throw new Error("source acquisition limits must be an object")
  return {
    ...(value.max_files_per_source === undefined
      ? {}
      : {
          max_files_per_source: positiveInteger(
            value.max_files_per_source,
            "source acquisition limits.max_files_per_source",
          ),
        }),
    ...(value.max_scan_files_per_source === undefined
      ? {}
      : {
          max_scan_files_per_source: positiveInteger(
            value.max_scan_files_per_source,
            "source acquisition limits.max_scan_files_per_source",
          ),
        }),
    ...(value.max_bytes_per_file === undefined
      ? {}
      : {
          max_bytes_per_file: positiveInteger(value.max_bytes_per_file, "source acquisition limits.max_bytes_per_file"),
        }),
  }
}

function parseRetentionMode(value: unknown, field: string): SourceRetentionMode {
  if (value === "keep-between-runs" || value === "cleanup-after-run" || value === "force-clean-before-acquire")
    return value
  throw new Error(`${field} must be keep-between-runs, cleanup-after-run, or force-clean-before-acquire`)
}

function contextOptions(
  status: SourceAcquisitionStatus,
  context: SourceContextLayers | undefined,
): SourceContextOption[] {
  return [
    {
      order: 1,
      kind: "source-code",
      status,
      reason:
        status === "available" ? "local reference source is available" : "pinned source acquisition plan is available",
    },
    ...declaredContextOptions(context, 2),
  ]
}

function declaredContextOptions(context: SourceContextLayers | undefined, startOrder = 1): SourceContextOption[] {
  const options: SourceContextOption[] = []
  let order = startOrder
  for (const layer of context?.mcp_documentation ?? []) {
    options.push({
      order,
      kind: "mcp-documentation",
      status: "declared-context",
      server: layer.server,
      resource_uri: layer.resource_uri,
      ...(layer.tool ? { tool: layer.tool } : {}),
    })
    order += 1
  }
  for (const layer of context?.documentation ?? []) {
    options.push({
      order,
      kind: "documentation",
      status: "declared-context",
      ...(layer.title ? { title: layer.title } : {}),
      url: layer.url,
    })
    order += 1
  }
  return options
}

function contextLayerCount(context: SourceContextLayers | undefined) {
  return (context?.mcp_documentation?.length ?? 0) + (context?.documentation?.length ?? 0)
}

function planDetectiveWork(request: DetectiveWorkRequest): DetectiveWorkPlan {
  return {
    status: "planned",
    target: {
      id: request.id,
      ...(request.package ? { package: request.package } : {}),
      ...(request.language ? { language: request.language } : {}),
      ...(request.runtime ? { runtime: request.runtime } : {}),
      ...(request.entrypoint ? { entrypoint: request.entrypoint } : {}),
      ...(request.observed_from ? { observed_from: [...request.observed_from] } : {}),
    },
    safety: {
      dry_run: true,
      execution: false,
      network_search: false,
      debugger_attach: false,
      binary_decompilation: false,
      requires_explicit_followup: true,
    },
    evidence_layers: [
      {
        order: 1,
        id: "runtime-introspection",
        mode: "requires-explicit-target-execution",
        status: "planned",
        techniques: introspectionTechniques(request.language),
        guardrails: [
          "load only the declared target or dependency surface under an explicit follow-up run",
          "record exposed names, types, prototypes, arity, and error shapes without mutating target state",
        ],
      },
      {
        order: 2,
        id: "implementation-examples",
        mode: "requires-explicit-network-discovery",
        status: "planned",
        techniques: ["GitHub Code Search", "source-hosting search", "Stack Overflow", "community forum search"],
        guardrails: [
          "treat examples as hints, not authority",
          "cite observed examples before using them to shape a repair task",
        ],
      },
      {
        order: 3,
        id: "execution-tracing",
        mode: "requires-explicit-debugging",
        status: "planned",
        techniques: [
          "debugger breakpoint before library calls",
          "step into when symbols are available",
          "call tracing",
        ],
        guardrails: [
          "attach debuggers only with explicit target execution consent",
          "capture call shape and timing without leaking sensitive local state",
        ],
      },
      {
        order: 4,
        id: "diagnostic-probes",
        mode: "requires-explicit-probe-run",
        status: "planned",
        techniques: ["small input/output probes", "edge case tests", "error-shape characterization"],
        guardrails: [
          "record observed inputs, outputs, timing, errors, and side effects before proposing repairs",
          "keep probes disposable and scoped to the declared repair allowed paths",
        ],
      },
      {
        order: 5,
        id: "binary-inspection",
        mode: "requires-explicit-legal-consent",
        status: "planned",
        techniques: [
          "exported symbol inspection",
          "source maps when available",
          "decompiler use where legal and licensed",
        ],
        guardrails: [
          "do not decompile or inspect binaries without explicit legal and license consent",
          "prefer public symbols and runtime observations before binary inspection",
        ],
      },
    ],
    next_actions: [
      "declare explicit permission before running target introspection, tracing, probes, network search, or binary inspection",
      "convert observed behavior into evidence.jsonl entries before preparing a repair attempt",
    ],
  }
}

function introspectionTechniques(language: string | undefined) {
  const normalized = language?.toLowerCase()
  if (normalized === "javascript" || normalized === "typescript" || normalized === "node") {
    return ["Object.keys", "Reflect.ownKeys", "Object.getOwnPropertyNames", "prototype-chain inspection"]
  }
  if (normalized === "python") return ["dir", "inspect.getmembers", "help", "__dict__ inspection"]
  if (normalized === "java") return ["Reflection API", "getDeclaredMethods", "getDeclaredFields", "IDE autocomplete"]
  if (normalized === "c#" || normalized === "dotnet" || normalized === ".net") {
    return ["Reflection APIs", "GetMethods", "GetProperties", "IDE autocomplete"]
  }
  return ["runtime reflection", "object printing", "IDE autocomplete", "public symbol inspection"]
}

function parseSourceKind(value: unknown, field: string): SourceAcquisitionKind {
  if (value === "github" || value === "git" || value === "archive" || value === "local") return value
  throw new Error(`${field} must be github, git, archive, or local`)
}

function sourceRetention(kind: SourceAcquisitionKind, mode: SourceRetentionMode): PlannedReferenceSource["retention"] {
  const ownedByPerformanceLab = kind !== "local"
  return {
    mode: ownedByPerformanceLab ? mode : "keep-between-runs",
    owned_by_performance_lab: ownedByPerformanceLab,
    cleanup_planned: ownedByPerformanceLab && mode !== "keep-between-runs",
    force_cleanup: ownedByPerformanceLab && mode === "force-clean-before-acquire",
  }
}

function cleanupStepsForSource(
  kind: SourceAcquisitionKind,
  mode: SourceRetentionMode,
  worktreeRoot: string,
  absolutePath: string,
): SourceCleanupStep[] {
  if (kind === "local" || mode === "keep-between-runs") return []
  const materializePath = normalizedRelativePath(worktreeRoot, absolutePath)
  return [
    {
      tool: "filesystem",
      action: "remove-tree",
      path: materializePath,
      absolute_path: absolutePath,
      timing: mode === "force-clean-before-acquire" ? "before-acquire" : "after-run",
      force: mode === "force-clean-before-acquire",
      reason:
        mode === "force-clean-before-acquire"
          ? "explicit force-clean-before-acquire requested for a Performance Lab materialized reference source"
          : "explicit cleanup-after-run requested for a Performance Lab materialized reference source",
    },
  ]
}

function parseIncludeExtensions(value: unknown, field: string) {
  return stringArray(value, field, { nonEmpty: true }).map((extension, index) => {
    if (!extension.startsWith(".")) throw new Error(`${field}[${index}] must start with .`)
    return extension
  })
}

function resolveRelativePath(root: string, path: string, field: string) {
  if (isAbsolute(path) || path.includes("..")) throw new Error(`${field} must be a relative path inside worktree_root`)
  const resolved = resolve(root, path)
  assertContains(root, resolved, `${field} must stay inside worktree_root`)
  return resolved
}

function assertDoesNotOverlapRepairScope(path: string, allowedPaths: string[], field: string) {
  if (allowedPaths.some((allowedPath) => pathsOverlap(path, allowedPath)))
    throw new Error(`${field} overlaps repair.allowed_paths`)
}

function assertContains(root: string, candidate: string, message: string) {
  if (!pathContains(root, candidate)) throw new Error(message)
}

function pathsOverlap(left: string, right: string) {
  return pathContains(left, right) || pathContains(right, left)
}

function pathContains(root: string, candidate: string) {
  const relativeCandidate = relative(root, candidate)
  return relativeCandidate === "" || (!relativeCandidate.startsWith("..") && !isAbsolute(relativeCandidate))
}

function normalizedRelativePath(root: string, path: string) {
  return relative(root, path).replaceAll("\\", "/")
}

function requiredRepoSegment(value: unknown, field: string) {
  const segment = requiredString(value, field)
  if (!/^[A-Za-z0-9_.-]+$/.test(segment)) throw new Error(`${field} must be a repository path segment`)
  return segment
}

function requiredCommit(value: unknown, field: string, kind: "github" | "git") {
  if (value === undefined) throw new Error(`${field} is required for ${kind} sources`)
  const commit = requiredString(value, field)
  if (!/^[0-9a-f]{40}$/i.test(commit)) throw new Error(`${field} must be a 40-character commit SHA`)
  return commit
}

function requiredSha256(value: unknown, field: string) {
  const sha256 = requiredString(value, field)
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new Error(`${field} must be a 64-character SHA-256 digest`)
  return sha256
}

function positiveInteger(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0)
    throw new Error(`${field} must be a positive integer`)
  return value
}

function stringArray(value: unknown, field: string, options?: { nonEmpty?: boolean }) {
  if (!Array.isArray(value)) throw new Error(`${field} must be an array`)
  if (options?.nonEmpty && value.length === 0) throw new Error(`${field} must be a non-empty array`)
  return value.map((item, index) => requiredString(item, `${field}[${index}]`))
}

function requiredString(value: unknown, field: string) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${field} must be a non-empty string`)
  return value
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
