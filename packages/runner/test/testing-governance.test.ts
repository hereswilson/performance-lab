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

  test("documents a prioritized roadmap backlog with implementation status", () => {
    const backlogPath = join(repoRoot, "docs", "roadmap-backlog.md")

    expect(existsSync(backlogPath)).toBe(true)

    const backlog = readFileSync(backlogPath, "utf8")
    expect(backlog).toContain("Priority Vocabulary")
    expect(backlog).toContain("Status Vocabulary")
    expect(backlog).toContain("B-008")
    expect(backlog).toContain("Rust/native probe host")
    expect(backlog).toContain("B-010")
    expect(backlog).toContain("Real provider adapters and autonomous repair gate")
    expect(backlog).toContain("B-011")
    expect(backlog).toContain("Code Mode handoff")
    expect(backlog).toContain("artifact-backed interface evaluation")
    expect(backlog).toContain("B-013")
    expect(backlog).toContain("First ecosystem runtime adapters")
    expect(backlog).toContain("B-021")
    expect(backlog).toContain("Agentic runtime hardening")
    expect(backlog).toContain("Harden the existing Code Mode/Skills surface")
    expect(backlog).toContain("packaged skill docs")
    expect(backlog).toContain("durable pause/resume")
    expect(backlog).toContain("trajectory traces")
    expect(backlog).toContain("idempotency")
    expect(backlog).toContain("Near-Term Cut")
    expect(backlog).toContain("Completion Rules")

    const rows = backlogTableRows(backlog)
    expect(rows.length).toBeGreaterThanOrEqual(21)
    expect(rows.map((row) => row.id)).toContain("B-004")
    expect(rows.map((row) => row.id)).toContain("B-019")
    expect(rows.map((row) => row.id)).toContain("B-021")

    const validPriorities = new Set(["P0", "P1", "P2", "P3"])
    const validStatuses = new Set(["supported", "partial", "planned", "deferred", "blocked"])
    const malformedRows = rows.filter((row) => !validPriorities.has(row.priority) || !validStatuses.has(row.status))
    expect(malformedRows).toEqual([])

    expect(backlog).toContain("Roadmap Goals")
    expect(backlog).toContain("profiler-prior-art-capability-matrix.md")

    const universalTargetRow = rows.find((row) => row.id === "B-002")
    expect(universalTargetRow).toMatchObject({
      priority: "P0",
      status: "supported",
      theme: "Universal black-box target path",
    })
    expect(universalTargetRow?.evidence).toContain("cli-main.test.ts")
    expect(universalTargetRow?.nextValidation).toContain("Keep the cross-language fixture campaign covered")
    expect(backlog).not.toContain("Add one cross-language fixture campaign")

    const campaignRow = rows.find((row) => row.id === "B-003")
    expect(campaignRow).toMatchObject({
      priority: "P0",
      status: "supported",
      theme: "Whole-app campaign planning",
    })
    expect(campaignRow?.evidence).toContain("coverage-ledger-rollup.ts")
    expect(campaignRow?.evidence).toContain("agent-next-plan.ts")
    expect(campaignRow?.nextValidation).toContain("Keep `coverage_rollup` covered")
    expect(backlog).not.toContain("Add status rollups that compare planned")

    const assessmentRow = rows.find((row) => row.id === "B-004")
    expect(assessmentRow).toMatchObject({
      priority: "P0",
      status: "supported",
      theme: "Assessment results",
    })
    expect(assessmentRow?.evidence).toContain("assessments.ts")
    expect(assessmentRow?.nextValidation).toContain("Keep passive assessment generation covered")
    expect(backlog).not.toContain("B-004: generate passive `assessments.json` from existing artifacts.")

    const typescriptOverheadRow = rows.find((row) => row.id === "B-005")
    expect(typescriptOverheadRow).toMatchObject({
      priority: "P0",
      status: "supported",
      theme: "TypeScript architecture overhead",
    })
    expect(typescriptOverheadRow?.evidence).toContain("typescript-self-profile.mjs")
    expect(typescriptOverheadRow?.evidence).toContain("typescript-performance-policy.md")
    expect(typescriptOverheadRow?.nextValidation).toContain("Keep diagnostics budgets")
    expect(backlog).not.toContain("add recurring self-profile trace summaries before marking the item supported")

    const runtimeTraceRow = rows.find((row) => row.id === "B-006")
    expect(runtimeTraceRow).toMatchObject({
      priority: "P1",
      status: "supported",
      theme: "Runtime trace drilldown",
    })
    expect(runtimeTraceRow?.evidence).toContain("runtime-trace-workload.ts")
    expect(runtimeTraceRow?.evidence).toContain("findings.test.ts")
    expect(runtimeTraceRow?.nextValidation).toContain("Keep server event-loop delay")
    expect(backlog).not.toContain("starting with server event-loop delay")

    const uiTraceRow = rows.find((row) => row.id === "B-007")
    expect(uiTraceRow).toMatchObject({
      priority: "P1",
      status: "supported",
      theme: "UI trace and desktop/browser control",
    })
    expect(uiTraceRow?.evidence).toContain("cdp-ui-trace.ts")
    expect(uiTraceRow?.evidence).toContain("ui-trace.test.ts")
    expect(uiTraceRow?.nextValidation).toContain("Keep click/input UI scenarios")
    expect(backlog).not.toContain("Add scenario scripting beyond discover/idle/scroll")

    const nativeProbeRow = rows.find((row) => row.id === "B-008")
    expect(nativeProbeRow).toMatchObject({
      priority: "P1",
      status: "supported",
      theme: "Rust/native probe host",
    })
    expect(nativeProbeRow?.evidence).toContain("native-probe.ts")
    expect(nativeProbeRow?.evidence).toContain("native-probe.test.ts")
    expect(nativeProbeRow?.nextValidation).toContain("Keep the native probe benchmark")
    expect(backlog).not.toContain("TDD a native probe contract first")

    const nativeDiagnosticsRow = rows.find((row) => row.id === "B-009")
    expect(nativeDiagnosticsRow).toMatchObject({
      priority: "P1",
      status: "supported",
      theme: "Native diagnostics and resource collectors",
    })
    expect(nativeDiagnosticsRow?.evidence).toContain("native-diagnostic-descriptor.ts")
    expect(nativeDiagnosticsRow?.evidence).toContain("native-diagnostics-collector.test.ts")
    expect(nativeDiagnosticsRow?.nextValidation).toContain("Keep Linux available/partial descriptors")
    expect(backlog).not.toContain("Add Windows and macOS collector descriptors")

    const providerGateRow = rows.find((row) => row.id === "B-010")
    expect(providerGateRow).toMatchObject({
      priority: "P1",
      status: "supported",
      theme: "Real provider adapters and autonomous repair gate",
    })
    expect(providerGateRow?.evidence).toContain("provider-adapter-support.ts")
    expect(providerGateRow?.evidence).toContain("golden-corpus-adapter-scorecard.ts")
    expect(providerGateRow?.evidence).toContain("agent-mode-agent-cli-workflow.test.ts")
    expect(providerGateRow?.nextValidation).toContain("Keep release-gate provider and scorecard evidence blockers clearable")
    expect(backlog).not.toContain("Clear a real provider support catalog plus golden-corpus adapter scorecard")

    const goalIds = roadmapGoalIds(backlog)
    expect(goalIds).toEqual(rows.map((row) => row.id))

    for (const row of rows) {
      const goalBlock = roadmapGoalBlock(backlog, row.id)
      expect(goalBlock).toContain("Goal:")
      expect(goalBlock).toContain("Done when:")
    }
  })

  test("documents profiler prior art capabilities that guide the roadmap", () => {
    const matrixPath = join(repoRoot, "docs", "profiler-prior-art-capability-matrix.md")

    expect(existsSync(matrixPath)).toBe(true)

    const matrix = readFileSync(matrixPath, "utf8")
    expect(matrix).toContain("Profiler Prior Art Capability Matrix")
    expect(matrix).toContain("Performance Lab should not clone profiler UX")
    expect(matrix).toContain("Sources And Tool Families")
    expect(matrix).toContain("Source Coverage After Second Sweep")
    expect(matrix).toContain("Capability Matrix")
    expect(matrix).toContain("Roadmap Integration")
    expect(matrix).toContain("Not exhaustive")

    for (const source of [
      "hyperfine",
      "Linux perf",
      "Windows Performance Toolkit",
      "PerfView",
      "Apple Instruments",
      "Android Studio Profiler",
      "Perfetto",
      "Valgrind Massif",
      "Intel VTune",
      "bpftrace",
      "BCC",
      "NVIDIA Nsight Systems",
      "NVIDIA Nsight Compute",
      "Criterion.rs",
      "cargo-flamegraph",
      "heaptrack",
      "pprof",
      "Chrome DevTools",
      "Lighthouse",
      "WebPageTest",
      "SpeedCurve",
      "JDK Flight Recorder",
      "dotnet-trace",
      "Pyroscope",
      "Parca",
      "Polar Signals",
      "Elastic Universal Profiling",
      "Apache JMeter",
      "Gatling",
      "Locust",
      "Artillery",
      "PostgreSQL EXPLAIN",
      "SQL Server Query Store",
      "MongoDB database profiler",
      "Elasticsearch Profile API",
      "Oracle AWR",
      "SQLite EXPLAIN QUERY PLAN",
      "Redis latency diagnostics",
      "Sentry Performance",
      "New Relic transaction traces",
      "Unity Profiler",
      "Unreal Insights",
      "Godot profiler",
    ]) {
      expect(matrix).toContain(source)
    }

    const coverageRows = priorArtSourceCoverageRows(matrix)
    expect(coverageRows.map((row) => row.id)).toEqual([
      "S-001",
      "S-002",
      "S-003",
      "S-004",
      "S-005",
      "S-006",
      "S-007",
      "S-008",
      "S-009",
      "S-010",
      "S-011",
      "S-012",
      "S-013",
    ])

    for (const row of coverageRows) {
      expect(row.family.length).toBeGreaterThan(0)
      expect(row.status).toBe("covered")
      expect(row.why.length).toBeGreaterThan(0)
    }

    const rows = priorArtCapabilityRows(matrix)
    expect(rows.map((row) => row.id)).toEqual([
      "C-001",
      "C-002",
      "C-003",
      "C-004",
      "C-005",
      "C-006",
      "C-007",
      "C-008",
      "C-009",
      "C-010",
      "C-011",
      "C-012",
    ])

    for (const row of rows) {
      expect(row.capability.length).toBeGreaterThan(0)
      expect(row.signals.length).toBeGreaterThan(0)
      expect(row.findings.length).toBeGreaterThan(0)
      expect(row.backlog).toMatch(/B-\d{3}/)
    }
  })
})

function backlogTableRows(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\| B-\d{3} \|/.test(line))
    .map((line) => {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim())
      return {
        id: cells[0],
        priority: cells[1],
        status: cells[2],
        theme: cells[3],
        outcome: cells[4],
        evidence: cells[5],
        nextValidation: cells[6],
      }
    })
}

function roadmapGoalIds(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^### B-\d{3}/.test(line))
    .map((line) => {
      const match = line.match(/^### (B-\d{3})/)
      return match?.[1] ?? ""
    })
    .filter(Boolean)
}

function roadmapGoalBlock(source: string, id: string) {
  const startMarker = `### ${id}`
  const start = source.indexOf(startMarker)
  if (start === -1) {
    return ""
  }

  const next = source.indexOf("\n### ", start + startMarker.length)
  return next === -1 ? source.slice(start) : source.slice(start, next)
}

function priorArtCapabilityRows(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\| C-\d{3} \|/.test(line))
    .map((line) => {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim())
      return {
        id: cells[0],
        capability: cells[1],
        signals: cells[3],
        findings: cells[4],
        backlog: cells[6],
      }
    })
}

function priorArtSourceCoverageRows(source: string) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\| S-\d{3} \|/.test(line))
    .map((line) => {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim())
      return {
        id: cells[0],
        family: cells[1],
        status: cells[3],
        why: cells[4],
      }
    })
}
