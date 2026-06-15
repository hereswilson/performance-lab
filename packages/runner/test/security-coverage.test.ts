import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  exactPackageDependencyViolations,
  performanceLabOwaspSecurityCoverage,
  requiredOwaspSecurityCoverageGaps,
} from "../src/contracts/index"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("OWASP-oriented security coverage", () => {
  test("maps applicable OWASP risks to deterministic local evidence", () => {
    expect(performanceLabOwaspSecurityCoverage.map((item) => item.id)).toEqual([
      "access-control-local-artifacts",
      "security-misconfiguration-defaults",
      "software-supply-chain-local-dependency-hygiene",
      "cryptographic-integrity-signed-packs",
      "injection-command-and-json-boundaries",
      "insecure-design-agent-autonomy-gates",
      "authentication-collector-bearer-boundary",
      "software-data-integrity-support-catalogs",
      "security-logging-redaction-and-audit",
      "exception-handling-bounded-errors",
      "ssrf-live-link-checker",
    ])

    expect(requiredOwaspSecurityCoverageGaps()).toEqual([])
    expect(
      performanceLabOwaspSecurityCoverage
        .filter((item) => item.status === "covered")
        .every((item) => item.evidence.length > 0 && item.test_files.length > 0),
    ).toBe(true)
    expect(
      performanceLabOwaspSecurityCoverage.find((item) => item.id === "authentication-collector-bearer-boundary"),
    ).toMatchObject({
      status: "covered",
      evidence: expect.arrayContaining(["bearer-token collector auth", "no-write auth failures"]),
    })
  })

  test("keeps OWASP security checks available as a focused verification lane", () => {
    const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { scripts: Record<string, string> }

    expect(packageJson.scripts["test:security"]).toBe(
      "bun test packages/runner/test/security-coverage.test.ts packages/runner/test/agent-mode-command-policy.test.ts packages/runner/test/agent-mode-source-control-handoff.test.ts packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-mode-telemetry-sink.test.ts packages/runner/test/agent-mode-telemetry-collector.test.ts packages/runner/test/agent-mode-signed-pack.test.ts packages/runner/test/agent-mode-agent-cli-workflow.test.ts packages/opencode-adapter/test/opencode-agent-adapter.test.ts",
    )
    expect(packageJson.scripts["verify:fast"]).toContain("bun run test")
  })

  test("keeps package dependency declarations exact and deterministic", () => {
    const manifests = [
      { path: "package.json", value: readJson(join(repoRoot, "package.json")) },
      { path: "packages/runner/package.json", value: readJson(join(repoRoot, "packages", "runner", "package.json")) },
      {
        path: "packages/opencode-adapter/package.json",
        value: readJson(join(repoRoot, "packages", "opencode-adapter", "package.json")),
      },
    ]

    expect(exactPackageDependencyViolations(manifests)).toEqual([])
  })

  test("blocks private-network targets before optional live doc-link checks can fetch them", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-doc-link-ssrf-"))

    try {
      await writeFile(
        join(root, "doc.md"),
        [
          "# Links",
          "",
          "[loopback](http://127.0.0.1:1/internal)",
          "[localhost](http://localhost:1234/internal)",
          "[private](http://192.168.1.10/internal)",
        ].join("\n"),
      )

      const result = await runBunScript(join(repoRoot, "scripts", "check-doc-links.mjs"), [
        "--file",
        "doc.md",
        "--live",
        "--json",
      ], root)
      const report = JSON.parse(result.stdout) as {
        findings: Array<{
          file: string
          target: string
          severity: string
          message: string
        }>
      }

      expect(result.exitCode).toBe(1)
      expect(report.findings).toEqual([
        {
          file: "doc.md",
          target: "http://127.0.0.1:1/internal",
          severity: "error",
          message: "external link target is blocked by live-link SSRF policy",
        },
        {
          file: "doc.md",
          target: "http://localhost:1234/internal",
          severity: "error",
          message: "external link target is blocked by live-link SSRF policy",
        },
        {
          file: "doc.md",
          target: "http://192.168.1.10/internal",
          severity: "error",
          message: "external link target is blocked by live-link SSRF policy",
        },
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("documents OWASP scope, covered controls, and deferred live security work", () => {
    const doc = readFileSync(join(repoRoot, "docs", "security-testing.md"), "utf8")

    expect(doc).toContain("OWASP Top 10:2025")
    expect(doc).toContain("A01:2025 - Broken Access Control")
    expect(doc).toContain("A05:2025 - Injection")
    expect(doc).toContain("A09:2025 - Security Logging and Alerting Failures")
    expect(doc).toContain("local CLI")
    expect(doc).toContain("SSRF")
    expect(doc).toContain("deferred")
    expect(doc).toContain("test:security")
  })
})

function readJson(path: string) {
  return JSON.parse(readFileSync(path, "utf8"))
}

async function runBunScript(script: string, args: string[], cwd: string) {
  const proc = Bun.spawn([process.execPath, script, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}
