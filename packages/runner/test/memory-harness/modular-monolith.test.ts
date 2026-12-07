import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  artifactAccessMatrixRows,
  runArtifactCatalog,
} from "../../src/contracts/index"
import {
  FEATURE_LAYERS,
  featureSlices,
  runnerArchitecture,
} from "../../src/modules/slice-registry"

const harnessRoot = join(import.meta.dir, "..", "..", "src")
const modulesRoot = join(harnessRoot, "modules")
const coreRoot = join(harnessRoot, "core")
const repoRoot = join(import.meta.dir, "..", "..", "..", "..")
const largeFileLineBudget = 600
const justifiedLargeFiles = new Map<string, string>([
  ["cli/agent-interface-evaluation.ts", "protocol-neutral interface replay and scoring orchestration"],
  ["cli/agent-next-plan.ts", "bounded external-agent workflow planning and template materialization"],
  ["cli/agent-readiness.ts", "temporary CLI router while command families are extracted"],
  ["cli/agent-source-plan.ts", "reference source planning and detective-work policy surface"],
  ["contracts/agent.ts", "public agent artifact and policy contract catalog"],
  ["contracts/target-capabilities.ts", "public target capability and ecosystem catalog"],
  ["contracts/testing-governance.ts", "test-lane policy catalog"],
  ["modules/agent-mode/Application/drilldown-campaign.ts", "artifact-backed drilldown campaign planning"],
  ["modules/agent-mode/Domain/agent-interface-bakeoff.ts", "agent tool contract and bakeoff catalog"],
  ["modules/agent-mode/Domain/knowledge-pack.ts", "seed knowledge pack and scoring policy"],
  ["modules/agent-mode/Domain/optimization-campaign.ts", "multi-objective optimization campaign planning"],
  ["modules/agent-mode/Domain/readiness.ts", "agent capability manifest and release-gate catalog"],
  ["modules/agent-mode/Domain/whole-app-profile-campaign.ts", "whole-app workflow discovery and campaign planning"],
  ["modules/experiment-runner/Application/run-experiment.ts", "run orchestration pipeline"],
  ["modules/ui-trace/Application/ui-trace-workload.ts", "UI trace workload orchestration"],
])
const coreFileAllowlist = [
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
]
const defaultPublicApiBudget = { exportStatements: 8, typeExports: 30 }
const publicApiBudgets = new Map<string, { exportStatements: number; typeExports: number }>([
  ["agent-mode", { exportStatements: 40, typeExports: 190 }],
  ["opencode-server-probes", { exportStatements: 16, typeExports: 10 }],
])

describe("memory harness modular monolith", () => {
  test("records the vertical slice layers and first migrated slices", () => {
    expect(FEATURE_LAYERS).toEqual(["Domain", "Application", "Infrastructure", "PublicAPI", "Tests"])
    expect(featureSlices.map((slice) => slice.name)).toEqual([
      "platform-targets",
      "suite-planning",
      "baseline-cache",
      "ci-regression",
      "desktop-app",
      "electron-pressure",
      "ui-trace",
      "runtime-trace",
      "experiment-runner",
      "artifact-reporting",
      "runner-api",
      "agent-mode",
      "process-sampling",
      "synthetic-controls",
      "native-diagnostics",
      "opencode-server-probes",
      "opencode-cli-probes",
    ])
    expect(featureSlices.every((slice) => slice.firstTest.length > 0)).toBe(true)
  })

  test("codifies the run-oriented architecture blend for this use case", () => {
    expect(runnerArchitecture.name).toBe("run-oriented modular monolith")
    expect(runnerArchitecture.primary_patterns).toEqual([
      "modular-monolith",
      "vertical-slice",
      "ports-and-adapters",
      "run-pipeline",
      "artifact-log",
    ])
    expect(runnerArchitecture.selective_patterns).toEqual(["clean-architecture", "cqrs-read-models"])
    expect(runnerArchitecture.deferred_patterns).toEqual(["mediator-cqrs", "aggregate-first-ddd"])
    expect(runnerArchitecture.runtime_model).toEqual({
      deployment: "single-local-instance",
      runs_alongside: "profiled-application",
      distributed_application: false,
      remote_collaboration: "consented-hub-and-spoke-telemetry",
    })
    expect(runnerArchitecture.rejected_patterns).toEqual([
      "microservices",
      "api-gateway",
      "service-discovery",
      "distributed-integration-event-bus",
      "point-to-point-agent-network",
    ])
  })

  test("materializes migrated slices with Clean Architecture layers and public API barrels", () => {
    const violations = featureSlices
      .filter((slice) => slice.status === "materialized")
      .flatMap((slice) => [
        ...FEATURE_LAYERS.map((layer) => join(modulesRoot, slice.name, layer))
          .filter((path) => !existsSync(path) || !statSync(path).isDirectory())
          .map((path) => path.replace(harnessRoot, "memory-harness")),
        ...(!existsSync(join(modulesRoot, slice.name, "PublicAPI", "index.ts"))
          ? [`modules/${slice.name}/PublicAPI/index.ts missing`]
          : []),
      ])

    expect(violations).toEqual([])
  })

  test("keeps materialized PublicAPI barrels free of infrastructure exports", () => {
    const violations = featureSlices
      .filter((slice) => slice.status === "materialized")
      .map((slice) => ({
        slice,
        source: readFileSync(join(modulesRoot, slice.name, "PublicAPI", "index.ts"), "utf8"),
      }))
      .filter((entry) => exportsInfrastructure(entry.source))
      .map((entry) => `${entry.slice.name}/PublicAPI/index.ts exports infrastructure`)

    expect(violations).toEqual([])
  })

  test("keeps materialized inner layers independent from outer implementation details", () => {
    const violations = featureSlices
      .filter((slice) => slice.status === "materialized")
      .flatMap((slice) =>
        ["Domain", "Application"].flatMap((layer) =>
          files(join(modulesRoot, slice.name, layer))
            .filter((path) => path.endsWith(".ts"))
            .flatMap((path) =>
              imports(readFileSync(path, "utf8"))
                .filter((specifier) => layerImportViolation(slice.name, layer, specifier))
                .map((specifier) => `${slice.name}/${layer}/${path.split(/[\\/]/).at(-1)} imports ${specifier}`),
            ),
        ),
      )

    expect(violations).toEqual([])
  })

  test("keeps workload compatibility wrappers behind module public APIs", () => {
    const workloadRoot = join(harnessRoot, "workloads")
    const violations = files(workloadRoot)
      .filter((path) => path.endsWith(".ts"))
      .flatMap((path) =>
        imports(readFileSync(path, "utf8"))
          .filter((specifier) => specifier.includes("../modules/") && !specifier.includes("/PublicAPI/"))
          .map((specifier) => `${path.replace(harnessRoot, "memory-harness")} imports ${specifier}`),
      )

    expect(violations).toEqual([])
  })

  test("keeps public contracts independent from core implementation modules", () => {
    const contractsRoot = join(harnessRoot, "contracts")
    const violations = files(contractsRoot)
      .filter((path) => path.endsWith(".ts"))
      .flatMap((path) =>
        imports(readFileSync(path, "utf8"))
          .filter((specifier) => specifier.startsWith("../core/"))
          .map((specifier) => `${path.replace(harnessRoot, "memory-harness")} imports ${specifier}`),
      )

    expect(violations).toEqual([])
  })

  test("keeps public contracts split by family behind a thin barrel", () => {
    const contractsRoot = join(harnessRoot, "contracts")
    const families = [
      "run",
      "artifacts",
      "agent",
      "diagnosis",
      "model-evaluation",
      "assessment",
      "testing-governance",
      "security-testing",
      "target-capabilities",
    ]
    const missingFamilies = families.filter((family) => !existsSync(join(contractsRoot, `${family}.ts`)))
    const barrel = readFileSync(join(contractsRoot, "index.ts"), "utf8")
    const nonBarrelLines = barrel
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("//") && !line.startsWith("export "))

    expect(missingFamilies).toEqual([])
    for (const family of families) {
      expect(barrel).toContain(`export * from "./${family}.ts"`)
    }
    expect(nonBarrelLines).toEqual([])
  })

  test("keeps agent-mode PublicAPI explicit instead of star-exporting internals", () => {
    const source = readFileSync(join(modulesRoot, "agent-mode", "PublicAPI", "index.ts"), "utf8")
    const starExports = [...source.matchAll(/export\s+\*\s+from\s+["']([^"']+)["']/g)].map((match) => match[1])

    expect(starExports).toEqual([])
    expect(source).toContain("AgentInterfaceToolContract")
    expect(source).toContain("runAgentRepairAttempt")
    expect(source).toContain("createTelemetryBundle")
  })

  test("keeps workload scenario specs backed by shared test support", () => {
    const source = readFileSync(join(repoRoot, "packages", "runner", "test", "memory-harness", "workloads.test.ts"), "utf8")
    const support = join(repoRoot, "packages", "runner", "test", "support", "workload-context.ts")

    expect(existsSync(support)).toBe(true)
    expect(source).toContain("../support/workload-context")
    expect(source).not.toMatch(/^function createContext/m)
    expect(source).not.toMatch(/^function createNoopProcessRunner/m)
    expect(source).not.toMatch(/^async function withFetch/m)
  })

  test("keeps the experiment runner orchestration composed from named helpers", () => {
    const source = readFileSync(
      join(modulesRoot, "experiment-runner", "Application", "run-experiment.ts"),
      "utf8",
    )

    expect(source).toContain("createRunSamplingSession")
    expect(source).toContain("createRunWorkloadContext")
    expect(source).toContain("async function readCachedRun")
    expect(source).not.toContain("const readCachedRun = async")
    expect(source).not.toContain("const ctx = {")
  })

  test("documents module boundary rules in an ADR", () => {
    const adr = readFileSync(join(repoRoot, "docs", "adr", "0001-modular-monolith-boundaries.md"), "utf8")

    expect(adr).toContain("Status: Accepted")
    expect(adr).toContain("PublicAPI")
    expect(adr).toContain("Domain")
    expect(adr).toContain("Application")
    expect(adr).toContain("Infrastructure")
    expect(adr).toContain("modules check")
    expect(adr).toContain("Cross-module imports")
    expect(adr).toContain("barrel-only")
    expect(adr).toContain("cross_module_reads")
    expect(adr).toContain("measured evidence")
    expect(adr).toContain("Run-Oriented Modular Monolith")
    expect(adr).toContain("Vertical Slice")
    expect(adr).toContain("Ports and Adapters")
    expect(adr).toContain("run pipeline")
    expect(adr).toContain("artifact log")
  })

  test("documents the local sidecar topology and distributed non-goals", () => {
    const policy = readFileSync(join(repoRoot, "docs", "run-oriented-architecture.md"), "utf8")

    expect(policy).toContain("Run-Oriented Modular Monolith")
    expect(policy).toContain("single local instance")
    expect(policy).toContain("runs alongside the application")
    expect(policy).toContain("hub-and-spoke telemetry")
    expect(policy).toContain("not a distributed application")
    expect(policy).toContain("Vertical Slice")
    expect(policy).toContain("Ports and Adapters")
    expect(policy).toContain("Pipes and Filters")
    expect(policy).toContain("artifact log")
    expect(policy).toContain("Mediator CQRS is deferred")
    expect(policy).toContain("Distributed integration events are not a goal")
    expect(policy).toContain("Microservices are not a goal")
  })

  test("wires architecture governance into normal verification", () => {
    const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }

    expect(packageJson.scripts["lint:architecture"]).toBe("bun packages/runner/src/cli/entrypoint.ts modules check")
    expect(packageJson.scripts.lint).toContain("bun run lint:architecture")
    expect(packageJson.scripts["verify:fast"]).toContain("bun run lint")
    expect(packageJson.scripts.verify).toBe("bun run verify:full")
  })

  test("documents shared core as an intentionally small boundary", () => {
    const boundaryMap = readFileSync(join(repoRoot, "docs", "shared-core-boundary-map.md"), "utf8")

    expect(boundaryMap).toContain("Shared Core Boundary Map")
    expect(boundaryMap).toContain("new feature behavior belongs in modules")
    for (const file of readdirSync(coreRoot).filter((entry) => entry.endsWith(".ts"))) {
      expect(boundaryMap).toContain(`core/${file}`)
    }
  })

  test("documents artifact access policy from the artifact catalog", () => {
    const matrix = readFileSync(join(repoRoot, "docs", "artifact-access-matrix.md"), "utf8")

    expect(matrix).toContain("Artifact Access Matrix")
    expect(matrix).toContain("do-not-share-by-default")
    expect(parseArtifactMatrixRows(matrix)).toEqual(
      artifactAccessMatrixRows().map((row) => [`\`${row.artifact}\``, row.share_policy, row.access_rule]),
    )
    expect(artifactAccessMatrixRows().map((row) => row.artifact)).toEqual(runArtifactCatalog().map((artifact) => artifact.name))
  })

  test("documents side-effect runtime boundaries", () => {
    const policy = readFileSync(join(repoRoot, "docs", "side-effect-runtime-policy.md"), "utf8")

    expect(policy).toContain("Side-Effect Runtime Policy")
    expect(policy).toContain("Effect runtime")
    expect(policy).toContain("Domain")
    expect(policy).toContain("Application")
    expect(policy).toContain("Infrastructure")
    expect(policy).toContain("PublicAPI")
    expect(policy).toContain("Effect is not the domain model")
  })

  test("keeps Effect out of Domain, PublicAPI, and public contracts", () => {
    const guardedRoots = [
      join(harnessRoot, "contracts"),
      ...featureSlices
        .filter((slice) => slice.status === "materialized")
        .flatMap((slice) => [join(modulesRoot, slice.name, "Domain"), join(modulesRoot, slice.name, "PublicAPI")]),
    ]
    const violations = guardedRoots.flatMap((root) =>
      files(root)
        .filter((path) => path.endsWith(".ts"))
        .flatMap((path) =>
          imports(readFileSync(path, "utf8"))
            .filter((specifier) => specifier === "effect" || specifier.startsWith("effect/"))
            .map((specifier) => `${path.replace(harnessRoot, "memory-harness")} imports ${specifier}`),
        ),
    )

    expect(violations).toEqual([])
  })

  test("records performance bottleneck decisions before architecture changes", () => {
    const decisions = readFileSync(join(repoRoot, "docs", "performance-bottleneck-decisions.md"), "utf8")

    expect(decisions).toContain("Performance Bottleneck Decisions")
    expect(decisions).toContain("p50")
    expect(decisions).toContain("p95")
    expect(decisions).toContain("p99")
    expect(decisions).toContain("cross_module_reads")
    expect(decisions).toContain("module.json")
    expect(decisions).toContain("measured evidence")
  })

  test("keeps TypeScript diagnostics budgets tight enough to catch architecture drift", () => {
    const diagnostics = readFileSync(join(repoRoot, "scripts", "check-typescript-diagnostics.mjs"), "utf8")

    expect(diagnostics).toContain("types: 80000")
    expect(diagnostics).toContain("instantiations: 85000")
    expect(diagnostics).toContain("types: 26500")
    expect(diagnostics).toContain("opencode adapter gets modest headroom")
    expect(diagnostics).not.toContain("types: 130000")
    expect(diagnostics).not.toContain("instantiations: 160000")
  })

  test("requires trace evidence before TypeScript diagnostics budgets are raised", () => {
    const policyPath = join(repoRoot, "docs", "typescript-performance-policy.md")
    const diagnostics = readFileSync(join(repoRoot, "scripts", "check-typescript-diagnostics.mjs"), "utf8")
    const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }

    expect(existsSync(policyPath)).toBe(true)
    const policy = readFileSync(policyPath, "utf8")

    expect(policy).toContain("TypeScript Performance Policy")
    expect(policy).toContain("Budget Increase Gate")
    expect(policy).toContain("tsc --generateTrace")
    expect(policy).toContain("extendedDiagnostics")
    expect(policy).toContain("Prefer `interface extends`")
    expect(policy).toContain("Name complex conditional and mapped types")
    expect(policy).toContain("Do not raise diagnostics budgets without trace evidence")
    expect(diagnostics).toContain("trace-before-budget-increase")
    expect(diagnostics).toContain("docs/typescript-performance-policy.md")
    expect(diagnostics).toContain("--generateTrace")
    expect(packageJson.scripts["typecheck:self-profile"]).toBe("bun scripts/typescript-self-profile.mjs")
  })

  test("keeps large source files explicitly justified", () => {
    const largeFiles = files(harnessRoot)
      .filter((path) => path.endsWith(".ts"))
      .flatMap((path) => {
        const relativePath = normalizePath(path.replace(`${harnessRoot}\\`, "").replace(`${harnessRoot}/`, ""))
        const lineCount = readFileSync(path, "utf8").split(/\r?\n/).length
        return lineCount > largeFileLineBudget ? [{ relativePath, lineCount }] : []
      })
    const largeFilePaths = new Set(largeFiles.map((file) => file.relativePath))
    const violations = [
      ...largeFiles.flatMap((file) => {
        const justification = justifiedLargeFiles.get(file.relativePath)
        return justification && justification.length > 0
          ? []
          : [`${file.relativePath} has ${file.lineCount} lines and needs a large-file justification`]
      }),
      ...[...justifiedLargeFiles.keys()]
        .filter((relativePath) => !largeFilePaths.has(relativePath))
        .map((relativePath) => `${relativePath} has a stale large-file justification`),
    ]

    expect(violations).toEqual([])
  })

  test("keeps PublicAPI barrels size-visible", () => {
    const violations = featureSlices
      .filter((slice) => slice.status === "materialized")
      .flatMap((slice) => {
        const source = readFileSync(join(modulesRoot, slice.name, "PublicAPI", "index.ts"), "utf8")
        const size = publicApiSize(source)
        const budget = publicApiBudgets.get(slice.name) ?? defaultPublicApiBudget
        return [
          ...(size.exportStatements > budget.exportStatements
            ? [`${slice.name}/PublicAPI exports ${size.exportStatements} blocks over budget ${budget.exportStatements}`]
            : []),
          ...(size.typeExports > budget.typeExports
            ? [`${slice.name}/PublicAPI exports ${size.typeExports} types over budget ${budget.typeExports}`]
            : []),
        ]
      })

    expect(violations).toEqual([])
  })

  test("keeps shared core from gaining new files casually", () => {
    expect(readdirSync(coreRoot).filter((entry) => entry.endsWith(".ts")).sort()).toEqual(coreFileAllowlist)
  })
})

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

function imports(source: string) {
  return [...source.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'";]+?\s+from\s+)?["']([^"']+)["']/g)].map(
    (match) => match[1],
  )
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}

function publicApiSize(source: string) {
  return {
    exportStatements: source.split(/\r?\n/).filter((line) => line.trim().startsWith("export ")).length,
    typeExports: source.split(/\r?\n/).filter((line) => /^\s*type\s+\w+/.test(line)).length,
  }
}

function parseArtifactMatrixRows(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("| `"))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    )
}

function exportsInfrastructure(source: string) {
  return /export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["'][^"']*Infrastructure/.test(source)
}

function layerImportViolation(sliceName: string, layer: string, specifier: string) {
  const importedLayer = specifier.split("/").find((part) => FEATURE_LAYERS.includes(part as (typeof FEATURE_LAYERS)[number]))
  if (!importedLayer) return false
  const sameSlice = specifier.startsWith("../") && !specifier.startsWith("../../")
  if (layer === "Domain") return importedLayer !== "Domain" || !sameSlice
  if (importedLayer === "Infrastructure") return true
  if (sameSlice) return importedLayer === "PublicAPI"
  if (specifier.startsWith("../../")) return importedLayer !== "PublicAPI"
  return specifier.includes(`/${sliceName}/PublicAPI`)
}
