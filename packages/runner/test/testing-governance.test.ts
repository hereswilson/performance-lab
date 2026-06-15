import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  performanceLabTestHarnessLanes,
  requiredEvidenceAreasForPath,
  selectPerformanceLabTestLanes,
  sourceTestObligationRules,
  testEvidenceAreas,
} from "../src/contracts/index"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("testing governance", () => {
  test("publishes a material test harness lane manifest", () => {
    const laneIds = performanceLabTestHarnessLanes.map((lane) => lane.id)

    expect(laneIds).toEqual([
      "behavior",
      "governance",
      "agent-mode",
      "provider-adapter",
      "experiment-runner",
      "cli",
      "security",
      "architecture",
      "dependencies",
      "typecheck",
      "typecheck-diagnostics",
      "docs",
      "docs-api",
      "format",
      "lane-selection",
      "full-verify",
    ])
    expect(testEvidenceAreas).toEqual([
      "behavior",
      "domain",
      "application",
      "integration",
      "contracts",
      "cli",
      "agent-mode",
      "provider-adapter",
      "artifact",
      "security",
      "resilience",
      "performance",
      "architecture",
      "docs",
      "tooling",
      "manual",
    ])

    for (const lane of performanceLabTestHarnessLanes) {
      expect(lane.command.length).toBeGreaterThan(0)
      expect(lane.purpose.length).toBeGreaterThan(0)
      expect(lane.material_improvement.length).toBeGreaterThan(0)
      expect(lane.areas.length).toBeGreaterThan(0)
      expect(lane.folder_roots.length).toBeGreaterThan(0)
      expect(lane.requires_network).toBe(false)
      expect(lane.requires_credentials).toBe(false)
    }
  })

  test("keeps active test harness lanes aligned with package scripts", () => {
    const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }
    const missingScripts = performanceLabTestHarnessLanes
      .filter((lane) => lane.implementation_status === "active")
      .filter((lane) => !packageJson.scripts[lane.script])
      .map((lane) => `${lane.id}:${lane.script}`)

    expect(missingScripts).toEqual([])
  })

  test("selects focused scripts from manifest-backed lane rules", () => {
    const selection = selectPerformanceLabTestLanes([
      "packages/runner/src/modules/agent-mode/Domain/telemetry-bundle.ts",
      "packages/opencode-adapter/src/index.ts",
      "docs/artifact-access-matrix.md",
      "scripts/select-test-lanes.mjs",
    ])

    expect(selection.lanes).toEqual([
      "agent-mode",
      "architecture",
      "docs",
      "governance",
      "lane-selection",
      "provider-adapter",
      "security",
      "tooling",
    ])
    expect(selection.scripts).toEqual([
      "bun run docs:links",
      "bun run lint:architecture",
      "bun run test:agent-mode",
      "bun run test:governance",
      "bun run test:opencode-adapter",
      "bun run test:security",
      "bun run test:select-lanes",
      "bun run verify:fast",
    ])
    expect(selection.reasons["bun run test:agent-mode"]).toEqual([
      "packages/runner/src/modules/agent-mode/Domain/telemetry-bundle.ts",
    ])
    expect(selection.reasons["bun run test:select-lanes"]).toEqual(["scripts/select-test-lanes.mjs"])
  })

  test("maps source paths to test evidence areas before code is added", () => {
    expect(sourceTestObligationRules.map((rule) => rule.id)).toEqual([
      "domain-layer",
      "application-layer",
      "infrastructure-layer",
      "public-api-contract",
      "cli-boundary",
      "provider-adapter",
      "artifact-boundary",
      "security-boundary",
      "resilience-boundary",
      "performance-hot-path",
      "tooling-change",
    ])

    expect(requiredEvidenceAreasForPath("packages/runner/src/modules/agent-mode/Domain/knowledge-pack.ts")).toEqual([
      "domain",
      "agent-mode",
    ])
    expect(
      requiredEvidenceAreasForPath(
        "packages/runner/src/modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts",
      ),
    ).toEqual(["integration", "agent-mode", "security", "artifact"])
    expect(requiredEvidenceAreasForPath("packages/runner/src/contracts/agent.ts")).toEqual(["contracts"])
    expect(requiredEvidenceAreasForPath("packages/opencode-adapter/src/index.ts")).toEqual([
      "provider-adapter",
      "integration",
      "security",
    ])
    expect(
      requiredEvidenceAreasForPath(
        "packages/runner/src/modules/native-diagnostics/Infrastructure/native-diagnostics-collector.ts",
      ),
    ).toEqual(["integration", "resilience", "performance"])
  })

  test("documents deferred lanes and performance test-suite evidence", () => {
    const governancePath = join(repoRoot, "docs", "testing-governance.md")
    const performancePath = join(repoRoot, "docs", "test-suite-performance.md")

    expect(existsSync(governancePath)).toBe(true)
    expect(existsSync(performancePath)).toBe(true)

    const governance = readFileSync(governancePath, "utf8")
    expect(governance).toContain("Test Harness Manifest")
    expect(governance).toContain("Source-Test Obligation")
    expect(governance).toContain("manual")
    expect(governance).toContain("deferred")
    expect(governance).toContain("opt-in live")

    const performance = readFileSync(performancePath, "utf8")
    expect(performance).toContain("Primary Metric")
    expect(performance).toContain("Hypothesis Loop")
    expect(performance).toContain("Before")
    expect(performance).toContain("After")
    expect(performance).toContain("Dead Ends")
    expect(performance).toContain("median")
  })
})
