import { readdir, readFile, stat } from "node:fs/promises"
import { extname, isAbsolute, relative, resolve } from "node:path"

export type AgentRepairReferenceContext = {
  schema_version: 1
  product: "performance-lab"
  purpose: "repair-reference-context"
  mode: "repair"
  status: "ready"
  safety: {
    source_mutation: false
    provider_execution: false
    target_execution: false
    telemetry_export: false
    reference_sources_read_only: true
    reference_import_policy: "do-not-import-from-reference-source"
  }
  repair: {
    task_id?: string
    topic: string
    allowed_paths: string[]
  }
  reference_sources: Array<{
    id: string
    path: string
    purpose?: string
    status: "read-only"
    files_considered: number
    files_selected: number
  }>
  pattern_artifacts: AgentRepairPatternArtifact[]
}

export type AgentRepairPatternArtifact = {
  id: string
  source_id: string
  title: string
  suggested_path: string
  evidence_refs: string[]
  observations: string[]
  excerpts: Array<{
    path: string
    line: number
    text: string
  }>
}

type RepairReferenceContextRequest = {
  schema_version: 1
  worktree_root: string
  repair: {
    task_id?: string
    topic: string
    allowed_paths: string[]
  }
  reference_sources: RepairReferenceSourceRequest[]
  limits?: {
    max_files_per_source?: number
    max_scan_files_per_source?: number
    max_bytes_per_file?: number
  }
}

type RepairReferenceSourceRequest = {
  id: string
  path: string
  purpose?: string
  topic?: string
  include_extensions?: string[]
}

type ReferenceSourcePlan = RepairReferenceSourceRequest & {
  absolute_path: string
}

type ReferenceFile = {
  path: string
  absolute_path: string
}

type ScoredReferenceFile = ReferenceFile & {
  score: number
  matched_terms: string[]
  text: string
}

const defaultReferenceExtensions = [".ts", ".tsx", ".js", ".jsx", ".md", ".mdx"]
const skippedReferenceDirs = new Set([".git", "node_modules", "dist", "build", "coverage", ".turbo"])

export async function createRepairReferenceContext(value: unknown): Promise<AgentRepairReferenceContext> {
  const request = parseRepairReferenceContextRequest(value)
  const worktreeRoot = resolve(request.worktree_root)
  const allowedPaths = request.repair.allowed_paths.map((path, index) =>
    resolveRelativePath(worktreeRoot, path, `repair context repair.allowed_paths[${index}]`),
  )
  const sources = request.reference_sources.map((source, index) =>
    planReferenceSource(worktreeRoot, allowedPaths, source, `repair context reference_sources[${index}]`),
  )
  const maxFiles = request.limits?.max_files_per_source ?? 8
  const maxScanFiles = request.limits?.max_scan_files_per_source ?? 100
  const maxBytes = request.limits?.max_bytes_per_file ?? 8_000

  const sourceResults = []
  const patternArtifacts: AgentRepairPatternArtifact[] = []
  for (const source of sources) {
    const files = await collectReferenceFiles(source, worktreeRoot, maxScanFiles)
    const selected = await selectReferenceFiles(
      files,
      source.topic ?? request.repair.topic,
      source.include_extensions ?? defaultReferenceExtensions,
      maxFiles,
      maxBytes,
    )
    sourceResults.push({
      id: source.id,
      path: source.path,
      ...(source.purpose ? { purpose: source.purpose } : {}),
      status: "read-only" as const,
      files_considered: files.length,
      files_selected: selected.length,
    })
    patternArtifacts.push(createPatternArtifact(source, request.repair.topic, selected))
  }

  return {
    schema_version: 1,
    product: "performance-lab",
    purpose: "repair-reference-context",
    mode: "repair",
    status: "ready",
    safety: {
      source_mutation: false,
      provider_execution: false,
      target_execution: false,
      telemetry_export: false,
      reference_sources_read_only: true,
      reference_import_policy: "do-not-import-from-reference-source",
    },
    repair: {
      ...(request.repair.task_id ? { task_id: request.repair.task_id } : {}),
      topic: request.repair.topic,
      allowed_paths: [...request.repair.allowed_paths],
    },
    reference_sources: sourceResults,
    pattern_artifacts: patternArtifacts,
  }
}

function parseRepairReferenceContextRequest(value: unknown): RepairReferenceContextRequest {
  if (!isObject(value)) throw new Error("repair context request must be an object")
  if (value.schema_version !== 1) throw new Error("repair context schema_version must be 1")
  if (!isString(value.worktree_root)) throw new Error("repair context worktree_root is required")
  if (!isObject(value.repair)) throw new Error("repair context repair must be an object")
  if (value.repair.task_id !== undefined && !isString(value.repair.task_id)) throw new Error("repair context repair.task_id must be a string")
  if (!isString(value.repair.topic)) throw new Error("repair context repair.topic is required")
  const repair: RepairReferenceContextRequest["repair"] = {
    ...(value.repair.task_id ? { task_id: value.repair.task_id } : {}),
    topic: value.repair.topic,
    allowed_paths: stringArray(value.repair.allowed_paths, "repair context repair.allowed_paths", { nonEmpty: true }),
  }
  if (!Array.isArray(value.reference_sources) || value.reference_sources.length === 0)
    throw new Error("repair context reference_sources must be a non-empty array")

  const request: RepairReferenceContextRequest = {
    schema_version: 1,
    worktree_root: value.worktree_root,
    repair,
    reference_sources: value.reference_sources.map((source, index) => parseReferenceSource(source, index)),
  }
  if (value.limits !== undefined) request.limits = parseLimits(value.limits)
  return request
}

function parseReferenceSource(value: unknown, index: number): RepairReferenceSourceRequest {
  const prefix = `repair context reference_sources[${index}]`
  if (!isObject(value)) throw new Error(`${prefix} must be an object`)
  if (!isString(value.id)) throw new Error(`${prefix}.id is required`)
  if (!isString(value.path)) throw new Error(`${prefix}.path is required`)
  const source: RepairReferenceSourceRequest = {
    id: value.id,
    path: value.path,
  }
  if (value.purpose !== undefined) {
    if (!isString(value.purpose)) throw new Error(`${prefix}.purpose must be a string`)
    source.purpose = value.purpose
  }
  if (value.topic !== undefined) {
    if (!isString(value.topic)) throw new Error(`${prefix}.topic must be a string`)
    source.topic = value.topic
  }
  if (value.include_extensions !== undefined) {
    source.include_extensions = stringArray(value.include_extensions, `${prefix}.include_extensions`, { nonEmpty: true }).map((extension, extensionIndex) => {
      if (!extension.startsWith(".")) throw new Error(`${prefix}.include_extensions[${extensionIndex}] must start with .`)
      return extension
    })
  }
  return source
}

function parseLimits(value: unknown): RepairReferenceContextRequest["limits"] {
  if (!isObject(value)) throw new Error("repair context limits must be an object")
  return {
    ...(value.max_files_per_source !== undefined
      ? { max_files_per_source: positiveInteger(value.max_files_per_source, "repair context limits.max_files_per_source") }
      : {}),
    ...(value.max_scan_files_per_source !== undefined
      ? { max_scan_files_per_source: positiveInteger(value.max_scan_files_per_source, "repair context limits.max_scan_files_per_source") }
      : {}),
    ...(value.max_bytes_per_file !== undefined
      ? { max_bytes_per_file: positiveInteger(value.max_bytes_per_file, "repair context limits.max_bytes_per_file") }
      : {}),
  }
}

function planReferenceSource(
  worktreeRoot: string,
  allowedPaths: string[],
  source: RepairReferenceSourceRequest,
  prefix: string,
): ReferenceSourcePlan {
  const absolutePath = resolveRelativePath(worktreeRoot, source.path, `${prefix}.path`)
  if (allowedPaths.some((allowedPath) => pathsOverlap(absolutePath, allowedPath))) {
    throw new Error(`${prefix}.path overlaps repair.allowed_paths`)
  }
  return { ...source, absolute_path: absolutePath }
}

async function collectReferenceFiles(source: ReferenceSourcePlan, worktreeRoot: string, maxScanFiles: number): Promise<ReferenceFile[]> {
  const sourceStat = await stat(source.absolute_path).catch(() => {
    throw new Error(`repair context reference source ${source.id} does not exist`)
  })
  if (sourceStat.isFile()) {
    return [{ path: relativePath(worktreeRoot, source.absolute_path), absolute_path: source.absolute_path }]
  }
  if (!sourceStat.isDirectory()) throw new Error(`repair context reference source ${source.id} must be a file or directory`)

  const files: ReferenceFile[] = []
  async function visit(directory: string) {
    if (files.length >= maxScanFiles) return
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
      if (files.length >= maxScanFiles) return
      const absolutePath = resolve(directory, entry.name)
      if (entry.isDirectory()) {
        if (!skippedReferenceDirs.has(entry.name)) await visit(absolutePath)
      } else if (entry.isFile()) {
        files.push({ path: relativePath(worktreeRoot, absolutePath), absolute_path: absolutePath })
      }
    }
  }
  await visit(source.absolute_path)
  return files
}

async function selectReferenceFiles(
  files: ReferenceFile[],
  topic: string,
  includeExtensions: string[],
  maxFiles: number,
  maxBytes: number,
): Promise<ScoredReferenceFile[]> {
  const terms = topicTerms(topic)
  const readableFiles = files.filter((file) => includeExtensions.includes(extname(file.path)))
  const scored = await Promise.all(readableFiles.map((file) => scoreReferenceFile(file, terms, maxBytes)))
  const matching = scored.filter((file) => file.score > 0)
  return (matching.length > 0 ? matching : scored)
    .toSorted((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .slice(0, maxFiles)
}

async function scoreReferenceFile(file: ReferenceFile, terms: string[], maxBytes: number): Promise<ScoredReferenceFile> {
  const text = (await readFile(file.absolute_path, "utf8")).slice(0, maxBytes)
  const lowerPath = file.path.toLowerCase()
  const lowerText = text.toLowerCase()
  const matchedTerms = terms.filter((term) => lowerPath.includes(term) || lowerText.includes(term))
  return {
    ...file,
    text,
    score: matchedTerms.reduce((score, term) => score + occurrences(lowerPath, term) * 3 + occurrences(lowerText, term), 0),
    matched_terms: matchedTerms,
  }
}

function createPatternArtifact(source: ReferenceSourcePlan, topic: string, files: ScoredReferenceFile[]): AgentRepairPatternArtifact {
  const excerpts = files.flatMap((file) => excerptLines(file, topicTerms(source.topic ?? topic)).map((excerpt) => ({ path: file.path, ...excerpt })))
  const observations = uniqueStrings(files.flatMap(observationsForFile))
  const id = `${slug(source.id)}-${slug(topic)}-patterns`
  return {
    id,
    source_id: source.id,
    title: `${source.id}: ${topic}`,
    suggested_path: `agent-patterns/${id}.md`,
    evidence_refs: excerpts.map((excerpt) => `${excerpt.path}:${excerpt.line}`),
    observations,
    excerpts,
  }
}

function excerptLines(file: ScoredReferenceFile, terms: string[]) {
  const lines = file.text.split(/\r?\n/)
  const matches = lines
    .map((text, index) => ({ line: index + 1, text: text.trim() }))
    .filter((line) => line.text.length > 0 && terms.some((term) => line.text.toLowerCase().includes(term)))
    .slice(0, 3)
  if (matches.length > 0) return matches
  const firstNonBlank = lines.findIndex((line) => line.trim().length > 0)
  return firstNonBlank === -1 ? [] : [{ line: firstNonBlank + 1, text: lines[firstNonBlank]?.trim() ?? "" }]
}

function observationsForFile(file: ScoredReferenceFile) {
  const text = file.text
  return [
    ...(text.includes("export ") ? ["shows exported API/module shape"] : []),
    ...(text.includes("import ") ? ["shows import style"] : []),
    ...(/\btest\s*\(/.test(text) || /\bit\s*\(/.test(text) ? ["uses executable tests as examples"] : []),
    ...(file.matched_terms.length > 0 ? [`matches topic terms: ${file.matched_terms.join(", ")}`] : []),
  ]
}

function resolveRelativePath(root: string, path: string, field: string) {
  if (isAbsolute(path) || path.includes("..")) throw new Error(`${field} must be a relative path inside worktree_root`)
  const resolved = resolve(root, path)
  if (!pathContains(root, resolved)) throw new Error(`${field} must stay inside worktree_root`)
  return resolved
}

function pathsOverlap(left: string, right: string) {
  return pathContains(left, right) || pathContains(right, left)
}

function pathContains(root: string, candidate: string) {
  const relativeCandidate = relative(root, candidate)
  return relativeCandidate === "" || (!relativeCandidate.startsWith("..") && !isAbsolute(relativeCandidate))
}

function relativePath(root: string, path: string) {
  return relative(root, path).replaceAll("\\", "/")
}

function topicTerms(topic: string) {
  return uniqueStrings(topic.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 2))
}

function occurrences(value: string, term: string) {
  return value.split(term).length - 1
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

function positiveInteger(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new Error(`${field} must be a positive integer`)
  return value
}

function stringArray(value: unknown, field: string, options?: { nonEmpty?: boolean }) {
  if (!Array.isArray(value)) throw new Error(`${field} must be an array`)
  if (options?.nonEmpty && value.length === 0) throw new Error(`${field} must be a non-empty array`)
  return value.map((item, index) => {
    if (!isString(item)) throw new Error(`${field}[${index}] must be a non-empty string`)
    return item
  })
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}
