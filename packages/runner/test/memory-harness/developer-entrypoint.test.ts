import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type RunManifest, type RunSummary } from "../../src/core/run.ts"

describe("memory harness developer entrypoint", () => {
  test("packages a generic Electron/Desktop pressure CLI path without opencode routes", async () => {
    const outputRoot = await mkdtemp(join(tmpdir(), "performance-lab-entrypoint-"))
    const runnerRoot = join(import.meta.dir, "..", "..")
    const packageJson = await Bun.file(join(runnerRoot, "package.json")).json()

    try {
      expect(packageJson.scripts["memory:harness"]).toBe("bun ./src/cli/entrypoint.ts")
      expect(packageJson.bin["performance-lab"]).toBe("./src/cli/entrypoint.ts")

      const result = await runBun([
        "./src/cli/entrypoint.ts",
        "--workload",
        "electron-pressure",
        "--mode",
        "combined",
        "--desktop-command",
        "fake-electron",
        "--desktop-arg",
        "--smoke",
        "--duration-ms",
        "0",
        "--file-count",
        "1",
        "--file-size-kb",
        "1",
        "--sample-ms",
        "10000",
        "--dry-run",
        "--output-root",
        outputRoot,
      ], runnerRoot)

      expect(result.exit_code).toBe(0)
      expect(result.stderr).toBe("")
      expect(result.stdout).toContain("memory harness complete:")
      const outputDir = readOutputDir(result.stdout)
      const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8")) as RunManifest
      const summary = JSON.parse(await readFile(join(outputDir, "summary.json"), "utf8")) as RunSummary
      const steps = (await readFile(join(outputDir, "steps.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { step: string })

      expect(manifest.config).toMatchObject({
        workload: "electron-pressure",
        mode: "combined",
        desktop_command: "fake-electron",
        desktop_args: ["--smoke"],
        dry_run: true,
      })
      expect(summary.workload).toBe("electron-pressure")
      expect(summary.output_dir).toBe(outputDir)
      expect(steps.map((step) => step.step)).toContain("electron-pressure.dry-run")
      expect(await Bun.file(join(outputDir, "evidence.jsonl")).exists()).toBe(true)
      expect(await Bun.file(join(outputDir, "agent-tasks.jsonl")).exists()).toBe(true)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(true)
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  }, 30_000)

  test("packages self-profile mode as an explicit second-instance target", async () => {
    const outputRoot = await mkdtemp(join(tmpdir(), "performance-lab-self-profile-"))
    const runnerRoot = join(import.meta.dir, "..", "..")

    try {
      const result = await runBun([
        "./src/cli/entrypoint.ts",
        "--self-profile-command",
        "performance-lab",
        "--self-profile-arg",
        "--profile-target",
        "--duration-ms",
        "0",
        "--file-count",
        "1",
        "--file-size-kb",
        "1",
        "--sample-ms",
        "10000",
        "--dry-run",
        "--output-root",
        outputRoot,
      ], runnerRoot)

      expect(result.exit_code).toBe(0)
      const outputDir = readOutputDir(result.stdout)
      const manifest = JSON.parse(await readFile(join(outputDir, "manifest.json"), "utf8")) as RunManifest
      const steps = (await readFile(join(outputDir, "steps.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { step: string })

      expect(manifest.config).toMatchObject({
        workload: "electron-pressure",
        mode: "combined",
        desktop_command: "performance-lab",
        desktop_args: ["--profile-target"],
        version_label: "self-profile",
        dry_run: true,
      })
      expect(steps.map((step) => step.step)).toContain("electron-pressure.dry-run")
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  }, 30_000)

  test("packages telemetry collector deployment as an explicit entrypoint", async () => {
    const runnerRoot = join(import.meta.dir, "..", "..")
    const packageJson = await Bun.file(join(runnerRoot, "package.json")).json()

    expect(packageJson.bin["performance-lab-telemetry-collector"]).toBe("./src/cli/telemetry-collector-entrypoint.ts")

    const result = await runBun(["./src/cli/telemetry-collector-entrypoint.ts", "--describe"], runnerRoot)
    const plan = JSON.parse(result.stdout)

    expect(result.exit_code).toBe(0)
    expect(result.stderr).toBe("")
    expect(plan).toMatchObject({
      purpose: "telemetry-collector-deployment-plan",
      deployment_modes: ["hosted", "self-hosted"],
      auth: { required: true },
      rate_limit: { required: true },
    })
  })
})

async function runBun(args: string[], cwd: string) {
  const proc = Bun.spawn(["bun", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exit_code: exitCode }
}

function readOutputDir(stdout: string) {
  const line = stdout.split(/\r?\n/).find((entry) => entry.startsWith("memory harness complete: "))
  if (!line) throw new Error(`missing completion line in stdout:\n${stdout}`)
  return line.replace("memory harness complete: ", "").trim()
}
