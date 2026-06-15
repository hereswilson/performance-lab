import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkModules } from "../../src/cli/modules"
import { FEATURE_LAYERS, featureSlices } from "../../src/modules/slice-registry"

describe("memory harness module governance CLI", () => {
  test("fails module checks when imports bypass layer and module boundaries", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-module-check-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")

      await writeFile(
        join(modulesRoot, "agent-mode", "Domain", "bad-domain.ts"),
        `import { repair } from "../Application/repair-loop.ts"\nexport const domainValue = repair\n`,
      )
      await writeFile(
        join(modulesRoot, "runner-api", "Application", "bad-application.ts"),
        [
          `import { local } from "../Infrastructure/local-runner.ts"`,
          `import { key } from "../../baseline-cache/Domain/baseline-cache.ts"`,
          `import { store } from "@performance-lab/runner/src/modules/baseline-cache/Infrastructure/baseline-cache-store.ts"`,
          `export { hidden } from "@performance-lab/runner/src/modules/artifact-reporting/Domain/report.ts"`,
          `export const applicationValue = [local, key, store]`,
          "",
        ].join("\n"),
      )
      await writeFile(
        join(modulesRoot, "process-sampling", "PublicAPI", "index.ts"),
        `export * from "../Infrastructure/process-tree-sampler.ts"\n`,
      )

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain(
        "agent-mode/Domain/bad-domain.ts imports ../Application/repair-loop.ts (Domain may only import its own Domain layer)",
      )
      expect(report.violations).toContain(
        "runner-api/Application/bad-application.ts imports ../Infrastructure/local-runner.ts (Application may not import Infrastructure)",
      )
      expect(report.violations).toContain(
        "runner-api/Application/bad-application.ts imports ../../baseline-cache/Domain/baseline-cache.ts (cross-module imports must use PublicAPI)",
      )
      expect(report.violations).toContain(
        "runner-api/Application/bad-application.ts imports @performance-lab/runner/src/modules/baseline-cache/Infrastructure/baseline-cache-store.ts (cross-module imports must use PublicAPI)",
      )
      expect(report.violations).toContain(
        "runner-api/Application/bad-application.ts imports @performance-lab/runner/src/modules/artifact-reporting/Domain/report.ts (cross-module imports must use PublicAPI)",
      )
      expect(report.violations).toContain(
        "process-sampling/PublicAPI/index.ts imports ../Infrastructure/process-tree-sampler.ts (PublicAPI may not export Infrastructure)",
      )
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("keeps shared core on an explicit small allowlist", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-core-budget-"))

    try {
      await createMinimalModuleTree(repoRoot)
      await createAllowedCore(repoRoot)
      await writeFile(join(repoRoot, "packages", "runner", "src", "core", "new-domain-service.ts"), "export {}\n")

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain("core/new-domain-service.ts is not in the shared core allowlist")
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("allows infrastructure imports only from infrastructure and composition boundaries", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-infra-boundary-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const srcRoot = join(repoRoot, "packages", "runner", "src")
      await mkdir(join(srcRoot, "cli"), { recursive: true })
      await mkdir(join(srcRoot, "workloads"), { recursive: true })
      await mkdir(join(srcRoot, "infrastructure"), { recursive: true })
      await writeFile(
        join(srcRoot, "cli", "bad-command.ts"),
        `import { LocalTelemetryFileSink } from "../modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts"\nexport const sink = LocalTelemetryFileSink\n`,
      )
      await writeFile(
        join(srcRoot, "cli", "composition.ts"),
        `import { createJsonlArtifactStore } from "../modules/artifact-reporting/Infrastructure/jsonl-artifact-store.ts"\nexport const store = createJsonlArtifactStore\n`,
      )
      await writeFile(
        join(srcRoot, "workloads", "compat.ts"),
        `import { mutateSyntheticFile } from "../modules/synthetic-controls/Infrastructure/synthetic-repo.ts"\nexport const mutate = mutateSyntheticFile\n`,
      )
      await writeFile(
        join(srcRoot, "infrastructure", "compat.ts"),
        `export * from "../modules/baseline-cache/Infrastructure/baseline-cache-store.ts"\n`,
      )

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain(
        "cli/bad-command.ts imports ../modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts (Infrastructure imports are only allowed in Infrastructure, CLI composition, use-case composition, and workload compatibility boundaries)",
      )
      expect(report.violations).not.toContain(
        "cli/composition.ts imports ../modules/artifact-reporting/Infrastructure/jsonl-artifact-store.ts (Infrastructure imports are only allowed in Infrastructure, CLI composition, use-case composition, and workload compatibility boundaries)",
      )
      expect(report.violations).not.toContain(
        "workloads/compat.ts imports ../modules/synthetic-controls/Infrastructure/synthetic-repo.ts (Infrastructure imports are only allowed in Infrastructure, CLI composition, use-case composition, and workload compatibility boundaries)",
      )
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("accepts thin modules only when missing layers are explicitly marked unused", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-thin-module-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const moduleRoot = join(repoRoot, "packages", "runner", "src", "modules", "agent-mode")
      await rm(join(moduleRoot, "Application"), { recursive: true, force: true })
      await rm(join(moduleRoot, "Infrastructure"), { recursive: true, force: true })

      expect((await checkModules(repoRoot)).violations).toEqual(
        expect.arrayContaining(["agent-mode/Application missing", "agent-mode/Infrastructure missing"]),
      )

      await writeFile(
        join(moduleRoot, "module.json"),
        JSON.stringify({
          unused_layers: ["Application", "Infrastructure"],
          reason: "This fixture exercises a thin policy-only module.",
        }),
      )

      expect(await checkModules(repoRoot)).toMatchObject({ status: "pass", violations: [] })
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("keeps PublicAPI as a barrel-only contract surface", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-public-api-contract-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")
      await writeFile(join(modulesRoot, "baseline-cache", "PublicAPI", "contracts.ts"), "export const contract = 1\n")
      await writeFile(
        join(modulesRoot, "runner-api", "Application", "bad-public-api-import.ts"),
        `import { contract } from "../../baseline-cache/PublicAPI/contracts.ts"\nexport const value = contract\n`,
      )

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain(
        "baseline-cache/PublicAPI/contracts.ts is not allowed; PublicAPI must be a barrel-only contract surface",
      )
      expect(report.violations).toContain(
        "runner-api/Application/bad-public-api-import.ts imports ../../baseline-cache/PublicAPI/contracts.ts (cross-module PublicAPI imports must use index barrel)",
      )
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("keeps PublicAPI contracts independent from other module PublicAPI contracts", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-public-api-independence-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")
      await writeFile(
        join(modulesRoot, "agent-mode", "PublicAPI", "index.ts"),
        `export * from "../../runner-api/PublicAPI/index.ts"\n`,
      )

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain(
        "agent-mode/PublicAPI/index.ts imports ../../runner-api/PublicAPI/index.ts (PublicAPI may not import cross-module PublicAPI)",
      )
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("keeps side-effect runtimes out of Domain and PublicAPI layers", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-side-effect-policy-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")
      await writeFile(
        join(modulesRoot, "baseline-cache", "Domain", "effect-domain.ts"),
        `import { Effect } from "effect"\nexport const value = Effect.succeed(1)\n`,
      )
      await writeFile(
        join(modulesRoot, "runner-api", "PublicAPI", "index.ts"),
        `import { Effect } from "effect"\nexport const value = Effect.succeed(1)\n`,
      )
      await writeFile(
        join(modulesRoot, "agent-mode", "Application", "effect-application.ts"),
        `import { Effect } from "effect"\nexport const value = Effect.succeed(1)\n`,
      )

      const report = await checkModules(repoRoot)

      expect(report.status).toBe("fail")
      expect(report.violations).toContain(
        "baseline-cache/Domain/effect-domain.ts imports effect (Effect runtime is only allowed in Application and Infrastructure)",
      )
      expect(report.violations).toContain(
        "runner-api/PublicAPI/index.ts imports effect (Effect runtime is only allowed in Application and Infrastructure)",
      )
      expect(report.violations).not.toContain(
        "agent-mode/Application/effect-application.ts imports effect (Effect runtime is only allowed in Application and Infrastructure)",
      )
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })

  test("requires measured evidence for cross-module read sharing decisions", async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), "performance-lab-read-sharing-policy-"))

    try {
      await createMinimalModuleTree(repoRoot)
      const moduleMetadata = join(repoRoot, "packages", "runner", "src", "modules", "runner-api", "module.json")
      await writeFile(
        moduleMetadata,
        JSON.stringify({
          cross_module_reads: [
            {
              module: "artifact-reporting",
              strategy: "materialized-view",
              reason: "Avoid client-side N+1 reads across module APIs.",
            },
          ],
        }),
      )

      expect((await checkModules(repoRoot)).violations).toContain(
        "runner-api/module.json cross_module_reads[0] must include measured evidence before introducing cross-module read sharing",
      )

      await writeFile(
        moduleMetadata,
        JSON.stringify({
          cross_module_reads: [
            {
              module: "artifact-reporting",
              strategy: "materialized-view",
              reason: "Measured repeated summary reads across the runner API surface.",
              evidence: [
                {
                  metric: "client_round_trips",
                  before: 12,
                  after: 1,
                  source: "reports/read-sharing/summary.json",
                },
              ],
            },
          ],
        }),
      )

      expect(await checkModules(repoRoot)).toMatchObject({ status: "pass", violations: [] })
    } finally {
      await rm(repoRoot, { recursive: true, force: true })
    }
  })
})

async function createMinimalModuleTree(repoRoot: string) {
  const modulesRoot = join(repoRoot, "packages", "runner", "src", "modules")
  for (const slice of featureSlices.filter((entry) => entry.status === "materialized")) {
    for (const layer of FEATURE_LAYERS) {
      await mkdir(join(modulesRoot, slice.name, layer), { recursive: true })
    }
    await writeFile(join(modulesRoot, slice.name, "PublicAPI", "index.ts"), "export {}\n")
  }
}

async function createAllowedCore(repoRoot: string) {
  const coreRoot = join(repoRoot, "packages", "runner", "src", "core")
  await mkdir(coreRoot, { recursive: true })
  for (const file of [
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
  ]) {
    await writeFile(join(coreRoot, file), "export {}\n")
  }
}
