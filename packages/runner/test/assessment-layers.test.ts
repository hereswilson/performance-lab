import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  enabledRunAssessmentIds,
  parseRunAssessmentArtifact,
  parseTargetAppConfig,
  runAssessmentIds,
  runAssessmentStatuses,
  runAssessmentDefinitions,
  runArtifactCatalog,
  targetAppConfigToRunnerConfig,
  validateRunAssessmentArtifact,
  validateRunAssessmentPlan,
} from "../src/contracts/index.ts"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("run assessment layers", () => {
  test("keeps assessments orthogonal to speed and memory measurement modes", () => {
    expect(runAssessmentDefinitions.map((assessment) => assessment.id)).toEqual([
      "correctness",
      "resources",
      "security",
      "reliability",
      "observability",
      "supply_chain",
      "startup",
      "compatibility",
      "accessibility",
      "agent_safety",
    ])
    expect(runAssessmentDefinitions.find((assessment) => assessment.id === "security")).toMatchObject({
      default_profile: "passive",
      active_requires_explicit_opt_in: true,
      runs_with_modes: ["memory", "speed", "combined"],
    })
    expect(runAssessmentDefinitions.find((assessment) => assessment.id === "correctness")).toMatchObject({
      repair_gate: "required-before-accepted-repair",
    })
    expect(runAssessmentDefinitions.every((assessment) => assessment.artifact === "assessments.json")).toBe(true)
  })

  test("parses target app assessment plans without creating measurement mode combinations", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      target: {
        id: "desktop-app",
        kind: "desktop",
        command: "npm",
        args: ["run", "dev"],
        cwd: "/repo/app",
        env_policy: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab",
        assessments: {
          correctness: { enabled: true, profile: "regression" },
          security: { enabled: true, profile: "passive" },
          resources: { enabled: true, profile: "process-counters" },
          observability: { enabled: true, profile: "otel-signals" },
        },
      },
      improvement_scope: {
        source_root: "/repo/app",
        allowed_paths: ["src"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      },
    })

    const runnerConfig = targetAppConfigToRunnerConfig(targetConfig)

    expect(targetConfig.measurement.mode).toBe("combined")
    expect(enabledRunAssessmentIds(targetConfig.measurement.assessments)).toEqual([
      "correctness",
      "resources",
      "security",
      "observability",
    ])
    expect(runnerConfig).toMatchObject({
      mode: "combined",
      assessments: {
        correctness: { enabled: true, profile: "regression" },
        security: { enabled: true, profile: "passive" },
        resources: { enabled: true, profile: "process-counters" },
        observability: { enabled: true, profile: "otel-signals" },
      },
    })
  })

  test("fails closed for unknown, malformed, or unsafe assessment plans", () => {
    expect(validateRunAssessmentPlan({ security: { enabled: true, profile: "active" } })).toEqual([
      "assessments.security.active_opt_in must be true for active profile",
    ])
    expect(
      validateRunAssessmentPlan({ security: { enabled: true, profile: "active", active_opt_in: true } }),
    ).toEqual([])
    expect(validateRunAssessmentPlan({ unknown: { enabled: true } })).toEqual([
      "unsupported assessment unknown",
    ])
    expect(validateRunAssessmentPlan({ security: { enabled: "yes" } })).toEqual([
      "assessments.security.enabled must be a boolean",
    ])
    expect(validateRunAssessmentPlan({ observability: { enabled: true, profile: "remote-export" } })).toEqual([
      "assessments.observability.profile must be one of passive, otel-signals, structured-errors",
    ])
  })

  test("exposes assessment artifacts and docs without making scanners default-active", () => {
    expect(runArtifactCatalog().map((artifact) => artifact.name)).toContain("assessments.json")
    expect(runArtifactCatalog().find((artifact) => artifact.name === "assessments.json")).toMatchObject({
      required: false,
      sensitivity: "medium",
      share_policy: "review-before-sharing",
    })

    const docs = readFileSync(join(repoRoot, "docs", "run-assessment-layers.md"), "utf8")
    expect(docs).toContain("Assessment Layers")
    expect(docs).toContain("measurement mode")
    expect(docs).toContain("security")
    expect(docs).toContain("correctness")
    expect(docs).toContain("active security checks")
    expect(docs).toContain("explicit opt-in")
  })

  test("validates generated assessment artifacts as a complete explicit status map", () => {
    const artifact = parseRunAssessmentArtifact({
      schema_version: 1,
      product: "performance-lab",
      purpose: "run-assessments",
      run_id: "run-1",
      output_dir: "/tmp/performance-lab/run-1",
      generated_at: "2026-06-21T00:00:00.000Z",
      measurement_mode: "combined",
      entries: runAssessmentIds.map((id, index) => ({
        id,
        title: runAssessmentDefinitions[index]?.title,
        profile: runAssessmentDefinitions[index]?.default_profile,
        requested: id === "correctness",
        status: runAssessmentStatuses[index % runAssessmentStatuses.length],
        summary: `${id} summary`,
        evidence_refs: id === "correctness" ? ["manifest.json#agent_improvement_scope"] : [],
        notes: [],
        ...(id === "security" ? { active_checks_enabled: false } : {}),
      })),
    })

    expect(artifact.entries.map((entry) => entry.id)).toEqual([...runAssessmentIds])
    expect(new Set(artifact.entries.map((entry) => entry.status))).toEqual(new Set(runAssessmentStatuses))
  })

  test("rejects assessment artifacts that cannot support the B-004 claim", () => {
    const incomplete = {
      schema_version: 1,
      product: "performance-lab",
      purpose: "run-assessments",
      run_id: "run-1",
      output_dir: "/tmp/performance-lab/run-1",
      generated_at: "2026-06-21T00:00:00.000Z",
      measurement_mode: "combined",
      entries: [
        {
          id: "correctness",
          title: "Correctness",
          profile: "regression",
          requested: true,
          status: "supported",
          summary: "Only one entry is not a complete assessment map.",
          evidence_refs: [],
          notes: [],
        },
      ],
    }

    expect(validateRunAssessmentArtifact(incomplete)).toEqual([
      "entries missing resources",
      "entries missing security",
      "entries missing reliability",
      "entries missing observability",
      "entries missing supply_chain",
      "entries missing startup",
      "entries missing compatibility",
      "entries missing accessibility",
      "entries missing agent_safety",
    ])
    expect(
      validateRunAssessmentArtifact({
        ...incomplete,
        entries: [
          {
            ...incomplete.entries[0],
            id: "security",
            status: "maybe",
            active_checks_enabled: "yes",
          },
        ],
      }),
    ).toEqual(
      expect.arrayContaining([
        "entries[0].status must be one of supported, warning, failed, partial, skipped, unknown",
        "entries[0].active_checks_enabled must be a boolean",
      ]),
    )
  })
})
