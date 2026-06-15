import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { FEATURE_LAYERS, featureSlices, type FeatureLayer } from "../modules/slice-registry.ts"

export type ModuleCheckReport = {
  status: "pass" | "fail"
  violations: string[]
}

type ModuleMetadata = {
  unused_layers: FeatureLayer[]
  cross_module_reads?: unknown
}

type ModuleImportTarget = {
  slice: string
  layer: FeatureLayer
  subpath: string
}

const sharedCoreAllowlist: readonly string[] = [
  "baseline-cache.ts",
  "config.ts",
  "desktop-app.ts",
  "findings.ts",
  "json.ts",
  "ports.ts",
  "process-tree.ts",
  "report.ts",
  "run.ts",
  "snapshot-policy.ts",
  "stats.ts",
  "target-env.ts",
] as const
const sharedCoreAllowlistSet = new Set<string>(sharedCoreAllowlist)
const crossModuleReadStrategies = ["batch-fetch", "server-cache", "read-store", "materialized-view", "bff-composition"] as const

export async function runModuleCommand(argv: string[], log: (message: string) => void = console.log) {
  const command = argv[0]
  if (command === "check") {
    logJson(await checkModules(argv[1] ?? process.cwd()), log)
    return
  }
  if (command === "scaffold") {
    const name = argv[1]
    const modulesRoot = argv[2] ?? join(process.cwd(), "packages", "runner", "src", "modules")
    if (!name) throw new Error("missing module name")
    logJson(await scaffoldModule({ name, modules_root: modulesRoot, unused_layers: readUnusedLayers(argv.slice(3)) }), log)
    return
  }
  throw new Error(`unknown modules command ${command ?? ""}`.trim())
}

export async function checkModules(repoRoot: string): Promise<ModuleCheckReport> {
  const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")
  const violations: string[] = []
  for (const slice of featureSlices.filter((entry) => entry.status === "materialized")) {
    const moduleRoot = join(modulesRoot, slice.name)
    const metadata = await readModuleMetadata(moduleRoot)
    violations.push(...validateUnusedLayers(slice.name, metadata.unused_layers))
    violations.push(...validateCrossModuleReads(slice.name, metadata.cross_module_reads))
    for (const layer of FEATURE_LAYERS) {
      const layerPath = join(moduleRoot, layer)
      if (!(await isDirectory(layerPath)) && !metadata.unused_layers.includes(layer)) violations.push(`${slice.name}/${layer} missing`)
    }
    const publicApi = join(moduleRoot, "PublicAPI", "index.ts")
    if (!(await exists(publicApi))) violations.push(`${slice.name}/PublicAPI/index.ts missing`)
    violations.push(...(await checkPublicApiSurface(moduleRoot, slice.name)))
    violations.push(...(await checkModuleImports({ modules_root: modulesRoot, module_root: moduleRoot, slice_name: slice.name })))
  }
  violations.push(...(await checkMetadataModules(modulesRoot)))
  violations.push(...(await checkSharedCoreAllowlist(repoRoot)))
  violations.push(...(await checkInfrastructureImportBoundaries(repoRoot)))
  return { status: violations.length === 0 ? "pass" : "fail", violations }
}

export async function scaffoldModule(input: { name: string; modules_root: string; unused_layers?: FeatureLayer[] }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.name)) throw new Error(`invalid module name ${input.name}`)
  const unusedLayers = input.unused_layers ?? []
  const unusedLayerViolations = validateUnusedLayers(input.name, unusedLayers)
  if (unusedLayerViolations.length > 0) throw new Error(unusedLayerViolations.join("; "))
  const moduleRoot = join(input.modules_root, input.name)
  for (const layer of FEATURE_LAYERS) {
    if (unusedLayers.includes(layer)) continue
    const layerRoot = join(moduleRoot, layer)
    await mkdir(layerRoot, { recursive: true })
    if (layer === "PublicAPI") {
      await writeFile(join(layerRoot, "index.ts"), "export {}\n", { flag: "wx" }).catch(ignoreExists)
    } else {
      await writeFile(join(layerRoot, "README.md"), `# ${input.name} ${layer}\n`, { flag: "wx" }).catch(ignoreExists)
    }
  }
  if (unusedLayers.length > 0) {
    await writeFile(
      join(moduleRoot, "module.json"),
      `${JSON.stringify({ unused_layers: unusedLayers, reason: "Thin module scaffolded with explicitly unused layers." }, null, 2)}\n`,
      { flag: "wx" },
    ).catch(ignoreExists)
  }
  return { scaffolded: input.name, module_root: moduleRoot, unused_layers: unusedLayers }
}

async function exists(path: string) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function isDirectory(path: string) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function ignoreExists(error: unknown) {
  if ((error as { code?: string }).code !== "EEXIST") throw error
}

async function checkModuleImports(input: { modules_root: string; module_root: string; slice_name: string }) {
  const violations: string[] = []
  for (const layer of FEATURE_LAYERS.filter((entry) => entry !== "Tests")) {
    const layerRoot = join(input.module_root, layer)
    if (!(await isDirectory(layerRoot))) continue
    for (const file of await files(layerRoot)) {
      if (!file.endsWith(".ts")) continue
      const source = await readFile(file, "utf8")
      const label = moduleFileLabel(input.module_root, input.slice_name, file)
      for (const specifier of importSpecifiers(source)) {
        const sideEffectViolation = sideEffectRuntimeImportViolation(layer, specifier)
        if (sideEffectViolation) violations.push(`${label} imports ${specifier} (${sideEffectViolation})`)
        const violation = moduleImportViolation({
          modules_root: input.modules_root,
          from_file: file,
          from_slice: input.slice_name,
          from_layer: layer,
          specifier,
        })
        if (violation) violations.push(`${label} imports ${specifier} (${violation})`)
      }
    }
  }
  return violations
}

async function checkMetadataModules(modulesRoot: string) {
  if (!(await isDirectory(modulesRoot))) return []
  const registered = new Set(featureSlices.map((slice) => slice.name))
  const violations: string[] = []
  for (const entry of await readdir(modulesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (registered.has(entry.name)) continue
    const moduleRoot = join(modulesRoot, entry.name)
    if (!(await exists(join(moduleRoot, "module.json")))) continue
    const metadata = await readModuleMetadata(moduleRoot)
    violations.push(...validateUnusedLayers(entry.name, metadata.unused_layers))
    violations.push(...validateCrossModuleReads(entry.name, metadata.cross_module_reads))
    for (const layer of FEATURE_LAYERS) {
      const layerPath = join(moduleRoot, layer)
      if (!(await isDirectory(layerPath)) && !metadata.unused_layers.includes(layer)) violations.push(`${entry.name}/${layer} missing`)
    }
    const publicApi = join(moduleRoot, "PublicAPI", "index.ts")
    if (!(await exists(publicApi))) violations.push(`${entry.name}/PublicAPI/index.ts missing`)
    violations.push(...(await checkPublicApiSurface(moduleRoot, entry.name)))
    violations.push(...(await checkModuleImports({ modules_root: modulesRoot, module_root: moduleRoot, slice_name: entry.name })))
  }
  return violations
}

async function checkPublicApiSurface(moduleRoot: string, sliceName: string) {
  const publicApiRoot = join(moduleRoot, "PublicAPI")
  if (!(await isDirectory(publicApiRoot))) return []
  return (await files(publicApiRoot))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => normalizePath(relative(publicApiRoot, file)))
    .filter((file) => file !== "index.ts")
    .map((file) => `${sliceName}/PublicAPI/${file} is not allowed; PublicAPI must be a barrel-only contract surface`)
}

async function checkSharedCoreAllowlist(repoRoot: string) {
  const coreRoot = join(repoRoot, "packages", "runner", "src", "core")
  if (!(await isDirectory(coreRoot))) return []
  return (await files(coreRoot))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => normalizePath(relative(coreRoot, file)))
    .filter((file) => !sharedCoreAllowlistSet.has(file))
    .map((file) => `core/${file} is not in the shared core allowlist`)
}

async function checkInfrastructureImportBoundaries(repoRoot: string) {
  const srcRoot = join(repoRoot, "packages", "runner", "src")
  const modulesRoot = join(srcRoot, "modules")
  if (!(await isDirectory(srcRoot))) return []
  const violations: string[] = []
  for (const file of await files(srcRoot)) {
    if (!file.endsWith(".ts")) continue
    const label = normalizePath(relative(srcRoot, file))
    if (label.startsWith("modules/")) continue
    const source = await readFile(file, "utf8")
    for (const specifier of importSpecifiers(source)) {
      const target = moduleImportTarget(modulesRoot, file, specifier)
      if (target?.layer === "Infrastructure" && !infrastructureImportBoundaryAllowed(label)) {
        violations.push(
          `${label} imports ${specifier} (Infrastructure imports are only allowed in Infrastructure, CLI composition, use-case composition, and workload compatibility boundaries)`,
        )
      }
      if (target?.layer === "PublicAPI" && !isPublicApiBarrelTarget(target)) {
        violations.push(`${label} imports ${specifier} (PublicAPI imports must use index barrel)`)
      }
    }
  }
  return violations
}

async function readModuleMetadata(moduleRoot: string): Promise<ModuleMetadata> {
  const file = join(moduleRoot, "module.json")
  if (!(await exists(file))) return { unused_layers: [] }
  const value = JSON.parse(await readFile(file, "utf8")) as unknown
  if (!isRecord(value)) return { unused_layers: [] }
  return {
    unused_layers: Array.isArray(value.unused_layers) ? value.unused_layers.filter(isFeatureLayer) : [],
    cross_module_reads: value.cross_module_reads,
  }
}

function validateUnusedLayers(sliceName: string, unusedLayers: FeatureLayer[]) {
  return unusedLayers
    .filter((layer) => layer === "Domain" || layer === "PublicAPI")
    .map((layer) => `${sliceName}/${layer} cannot be marked unused`)
}

function validateCrossModuleReads(sliceName: string, value: unknown) {
  if (value === undefined) return []
  if (!Array.isArray(value)) return [`${sliceName}/module.json cross_module_reads must be an array`]
  return value.flatMap((entry, index) => validateCrossModuleRead(sliceName, entry, index))
}

function validateCrossModuleRead(sliceName: string, value: unknown, index: number) {
  const prefix = `${sliceName}/module.json cross_module_reads[${index}]`
  if (!isRecord(value)) return [`${prefix} must be an object`]

  const violations: string[] = []
  if (typeof value.module !== "string" || value.module.trim().length === 0) {
    violations.push(`${prefix}.module is required`)
  } else if (value.module === sliceName) {
    violations.push(`${prefix}.module must reference another module`)
  }
  if (!isCrossModuleReadStrategy(value.strategy)) {
    violations.push(`${prefix}.strategy must be one of ${crossModuleReadStrategies.join(", ")}`)
  }
  if (typeof value.reason !== "string" || value.reason.trim().length === 0) {
    violations.push(`${prefix}.reason is required`)
  }
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) {
    violations.push(`${prefix} must include measured evidence before introducing cross-module read sharing`)
    return violations
  }

  value.evidence.forEach((entry, evidenceIndex) => {
    const evidencePrefix = `${prefix}.evidence[${evidenceIndex}]`
    if (!isRecord(entry)) {
      violations.push(`${evidencePrefix} must be an object`)
      return
    }
    if (typeof entry.metric !== "string" || entry.metric.trim().length === 0) {
      violations.push(`${evidencePrefix}.metric is required`)
    }
    if (!isFiniteNumber(entry.before)) violations.push(`${evidencePrefix}.before must be a finite number`)
    if (!isFiniteNumber(entry.after)) violations.push(`${evidencePrefix}.after must be a finite number`)
    if (typeof entry.source !== "string" || entry.source.trim().length === 0) {
      violations.push(`${evidencePrefix}.source is required`)
    }
  })

  return violations
}

function readUnusedLayers(argv: string[]) {
  const layers: FeatureLayer[] = []
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== "--unused-layer") continue
    const layer = argv[index + 1]
    if (!layer) throw new Error("missing layer after --unused-layer")
    if (!isFeatureLayer(layer)) throw new Error(`invalid unused layer ${layer}`)
    layers.push(layer)
    index += 1
  }
  return [...new Set(layers)]
}

function infrastructureImportBoundaryAllowed(label: string) {
  if (label.startsWith("infrastructure/")) return true
  if (label.startsWith("workloads/")) return true
  if (label.startsWith("use-cases/")) return true
  return label === "cli/composition.ts" || (label.startsWith("cli/") && label.includes("composition"))
}

function isPublicApiBarrelTarget(target: ModuleImportTarget) {
  return target.subpath === "" || target.subpath === "index" || target.subpath === "index.ts"
}

async function files(dir: string): Promise<string[]> {
  return (
    await Promise.all(
      (await readdir(dir, { withFileTypes: true })).map((entry) => {
        const path = join(dir, entry.name)
        return entry.isDirectory() ? files(path) : [path]
      }),
    )
  ).flat()
}

function importSpecifiers(source: string) {
  return [...source.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'";]+?\s+from\s+)?["']([^"']+)["']/g)].map(
    (match) => match[1],
  )
}

function moduleImportViolation(input: {
  modules_root: string
  from_file: string
  from_slice: string
  from_layer: FeatureLayer
  specifier: string
}) {
  const target = moduleImportTarget(input.modules_root, input.from_file, input.specifier)
  if (!target) return undefined

  if (target.slice !== input.from_slice) {
    if (target.layer !== "PublicAPI") return "cross-module imports must use PublicAPI"
    if (input.from_layer === "PublicAPI") return "PublicAPI may not import cross-module PublicAPI"
    return isPublicApiBarrelTarget(target) ? undefined : "cross-module PublicAPI imports must use index barrel"
  }
  if (input.from_layer === "Domain" && target.layer !== "Domain") {
    return "Domain may only import its own Domain layer"
  }
  if (input.from_layer === "Application" && target.layer === "Infrastructure") {
    return "Application may not import Infrastructure"
  }
  if (input.from_layer === "Application" && target.layer === "PublicAPI") {
    return "Application may not import its own PublicAPI"
  }
  if (input.from_layer === "Infrastructure" && target.layer === "PublicAPI") {
    return "Infrastructure may not import its own PublicAPI"
  }
  if (input.from_layer === "PublicAPI" && target.layer === "Infrastructure") {
    return "PublicAPI may not export Infrastructure"
  }
  if (target.layer === "Tests") {
    return `${input.from_layer} may not import Tests`
  }
  return undefined
}

function moduleImportTarget(modulesRoot: string, fromFile: string, specifier: string): ModuleImportTarget | undefined {
  const target = specifier.startsWith(".")
    ? moduleRelativeTarget(modulesRoot, fromFile, specifier)
    : moduleSpecifierTarget(specifier)
  if (!target) return undefined
  if (!isFeatureLayer(target.layer)) return undefined
  return { slice: target.slice, layer: target.layer, subpath: target.subpath }
}

function moduleRelativeTarget(modulesRoot: string, fromFile: string, specifier: string) {
  const targetPath = resolve(dirname(fromFile), specifier)
  const relativeTarget = normalizePath(relative(modulesRoot, targetPath))
  if (relativeTarget.startsWith("../") || relativeTarget === "..") return undefined
  const [slice, layer, ...subpath] = relativeTarget.split("/")
  if (!slice || !layer) return undefined
  return { slice, layer, subpath: subpath.join("/") }
}

function moduleSpecifierTarget(specifier: string) {
  const match = /(?:^|\/)modules\/([^/]+)\/([^/]+)(?:\/(.+))?$/.exec(specifier)
  if (!match) return undefined
  return { slice: match[1], layer: match[2], subpath: match[3] ?? "" }
}

function isFeatureLayer(value: string): value is FeatureLayer {
  return FEATURE_LAYERS.includes(value as FeatureLayer)
}

function isCrossModuleReadStrategy(value: unknown): value is (typeof crossModuleReadStrategies)[number] {
  return typeof value === "string" && crossModuleReadStrategies.includes(value as (typeof crossModuleReadStrategies)[number])
}

function sideEffectRuntimeImportViolation(layer: FeatureLayer, specifier: string) {
  if (!isEffectRuntimeSpecifier(specifier)) return undefined
  return layer === "Application" || layer === "Infrastructure"
    ? undefined
    : "Effect runtime is only allowed in Application and Infrastructure"
}

function isEffectRuntimeSpecifier(specifier: string) {
  return specifier === "effect" || specifier.startsWith("effect/")
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function moduleFileLabel(moduleRoot: string, sliceName: string, file: string) {
  return normalizePath(join(sliceName, relative(moduleRoot, file)))
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}

function logJson(value: unknown, log: (message: string) => void) {
  log(JSON.stringify(value, null, 2))
}
