import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("TypeScript self-profile tooling", () => {
  test("writes a compact local summary from diagnostics without raw trace output by default", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ts-profile-"))
    try {
      const diagnosticsPath = join(root, "diagnostics.json")
      const outputDir = join(root, "self-profile")
      await writeFile(diagnosticsPath, JSON.stringify(diagnosticsFixture(), null, 2))

      const result = await runSelfProfile(["--diagnostics-json", diagnosticsPath, "--output-dir", outputDir])

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain("typescript self-profile complete")
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      expect(summary).toMatchObject({
        schema_version: 1,
        status: "pass",
        diagnostics_status: "pass",
        generate_trace_requested: false,
        raw_trace_policy: "local-only-review-before-sharing",
        targets: [
          {
            label: "runner",
            project: "packages/runner/tsconfig.json",
            status: "pass",
            trace_status: "not-requested",
            metrics: { types: 74000, instantiations: 75000 },
          },
        ],
      })
      expect(summary.targets[0].trace_dir).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("plans trace directories only when trace generation is explicitly requested", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-ts-profile-trace-"))
    try {
      const diagnosticsPath = join(root, "diagnostics.json")
      const outputDir = join(root, "self-profile")
      await writeFile(diagnosticsPath, JSON.stringify(diagnosticsFixture(), null, 2))

      const result = await runSelfProfile([
        "--diagnostics-json",
        diagnosticsPath,
        "--output-dir",
        outputDir,
        "--generate-trace",
        "--dry-run",
      ])

      expect(result.exitCode).toBe(0)
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8"))
      expect(summary).toMatchObject({
        generate_trace_requested: true,
        dry_run: true,
        targets: [
          {
            label: "runner",
            trace_status: "planned",
            trace_dir: join(outputDir, "traces", "runner"),
          },
        ],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

async function runSelfProfile(args: string[]) {
  const proc = Bun.spawn([process.execPath, "scripts/typescript-self-profile.mjs", ...args], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

function diagnosticsFixture() {
  return {
    status: "pass",
    targets: [
      {
        label: "runner",
        project: "packages/runner/tsconfig.json",
        status: "pass",
        metrics: {
          files: 650,
          types: 74000,
          instantiations: 75000,
          memoryUsedK: 420000,
          checkTimeMs: 3000,
          totalTimeMs: 5000,
        },
        findings: [],
        budget_policy: {
          id: "trace-before-budget-increase",
          doc: "docs/typescript-performance-policy.md",
          traceFlag: "--generateTrace",
        },
        trace_command:
          "tsc -p packages/runner/tsconfig.json --noEmit --generateTrace tmp/typescript-traces/runner",
      },
    ],
  }
}
