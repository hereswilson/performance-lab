import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createAcceptedProviderAdapterReviewRecords,
  createDogfoodAgentModePlan,
  createProviderAdapterSupportCatalog,
  createProviderAdapterSupportRecord,
  dogfoodKnowledgePack,
  evaluateAgentRepairAdapterConformance,
  evaluateProviderAdapterReadiness,
  supportedRealProviderAdapters,
} from "@performance-lab/runner/modules/agent-mode/PublicAPI/index"
import {
  createAgentSandboxPolicy,
  createAgentSourceControlHandoff,
  createEvidenceRecord,
} from "@performance-lab/runner/contracts/index"
import {
  createBunOpencodeAgentCommandGateway,
  createOpencodeLocalAgentAdapter,
  type OpencodeAgentCommandGateway,
} from "../src/index.ts"

describe("opencode local agent adapter", () => {
  test("runs conformance through a policy-gated command gateway and can become supported", async () => {
    const gateway = commandGateway((input) => {
      if (input.step === "patch") {
        return {
          exit_code: 0,
          stdout: JSON.stringify({
            passed: true,
            applied: true,
            changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          }),
        }
      }
      if (input.step === "verify") {
        return {
          exit_code: 0,
          stdout: JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }),
        }
      }
      return { exit_code: 0, stdout: JSON.stringify({ passed: true }) }
    })
    const plan = summaryAliasPlan()
    const conformance = await evaluateAgentRepairAdapterConformance({
      pack: dogfoodKnowledgePack,
      adapter: createOpencodeLocalAgentAdapter({
        command: "opencode",
        gateway,
        version: "0.0.0-test",
      }),
      fixtures: [
        {
          id: "opencode-summary-alias",
          plan,
          source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
          sandbox_policy: createAgentSandboxPolicy({ id: "sandbox-summary-alias", allowed_paths: plan.task.allowed_paths }),
          expected: {
            status: "accepted",
            changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          },
        },
      ],
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })
    const support = createProviderAdapterSupportRecord({
      adapter: {
        id: "opencode-local",
        kind: "opencode",
        name: "opencode local CLI adapter",
        version: "0.0.0-test",
        surface: "local-cli",
      },
      conformance: {
        ...conformance,
        results: conformance.results.map((result) => ({
          ...result,
          evidence_ref: `runs/opencode-local/agent-attempts.jsonl#conformance-${result.fixture_id}`,
        })),
      },
      smoke_tests: [
        { name: "opencode-local-success", mode: "success", status: "passed", evidence_ref: "runs/opencode-local/attempts.jsonl#success" },
        { name: "opencode-local-failure", mode: "failure-mode", status: "passed", evidence_ref: "runs/opencode-local/attempts.jsonl#failure" },
      ],
      transcript_policy: "redacted-local-only",
      known_limitations: ["Requires the caller to provide a policy-gated opencode command gateway."],
    })

    expect(conformance.status).toBe("pass")
    expect(gateway.calls.map((call) => call.step)).toEqual(["characterize", "patch", "test", "verify"])
    expect(gateway.calls.every((call) => call.argv[0] === "opencode")).toBe(true)
    expect(gateway.calls.every((call) => call.stdin.includes("\"finding_id\":\"summary-alias-regression\""))).toBe(true)
    expect(support.support_level).toBe("supported")
    expect(supportedRealProviderAdapters([support])).toEqual(["opencode-local"])
  })

  test("materializes release-gate-ready support evidence from opencode adapter readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-opencode-support-evidence-"))
    const plan = summaryAliasPlan()
    const changedFile = "packages/runner/src/modules/artifact-reporting/Domain/report.ts"
    let verifyCalls = 0
    const gateway = commandGateway((input) => {
      if (input.step === "patch") {
        return {
          exit_code: 0,
          stdout: JSON.stringify({
            passed: true,
            applied: true,
            changed_files: [changedFile],
          }),
        }
      }
      if (input.step === "verify") {
        verifyCalls += 1
        return {
          exit_code: 0,
          stdout: JSON.stringify({
            passed: verifyCalls !== 3,
            metric: "failing_tests",
            before: 2,
            after: verifyCalls === 3 ? 2 : 0,
          }),
        }
      }
      return { exit_code: 0, stdout: JSON.stringify({ passed: true }) }
    })

    try {
      const report = await evaluateProviderAdapterReadiness({
        pack: dogfoodKnowledgePack,
        adapter: createOpencodeLocalAgentAdapter({
          command: "opencode",
          gateway,
          version: "0.0.0-test",
        }),
        conformance_fixtures: [
          {
            id: "summary-alias-conformance",
            plan,
            source_control: sourceControlHandoff([changedFile]),
            sandbox_policy: createAgentSandboxPolicy({ id: "sandbox-summary-alias-conformance", allowed_paths: plan.task.allowed_paths }),
            expected: {
              status: "accepted",
              changed_files: [changedFile],
            },
          },
        ],
        smoke_fixtures: [
          {
            id: "summary-alias-success",
            mode: "success",
            plan,
            source_control: sourceControlHandoff([changedFile]),
            sandbox_policy: createAgentSandboxPolicy({ id: "sandbox-summary-alias-success", allowed_paths: plan.task.allowed_paths }),
            expected: {
              status: "accepted",
              changed_files: [changedFile],
            },
          },
          {
            id: "summary-alias-failure",
            mode: "failure-mode",
            plan,
            source_control: sourceControlHandoff([changedFile]),
            sandbox_policy: createAgentSandboxPolicy({ id: "sandbox-summary-alias-failure", allowed_paths: plan.task.allowed_paths }),
            expected: {
              status: "rejected",
              changed_files: [changedFile],
            },
          },
        ],
        transcript_policy: "redacted-local-only",
        known_limitations: ["Requires the caller to provide a policy-gated opencode command gateway."],
        evidence_ref_prefix: "agent-attempts.jsonl",
        now: () => new Date("2026-06-14T00:00:00.000Z"),
      })
      const attempts = [...report.conformance_attempts, ...report.smoke_attempts]
      const reviews = createAcceptedProviderAdapterReviewRecords({
        attempt_ids: attempts.map((attempt) => attempt.id),
        reviewer: "wilson",
        reason: "reviewed opencode adapter release-gate evidence",
        time: "2026-06-14T00:01:00.000Z",
      })
      const catalog = createProviderAdapterSupportCatalog({
        generated_at: "2026-06-14T00:02:00.000Z",
        adapters: [report.support],
      })

      await mkdir(root, { recursive: true })
      await writeFile(join(root, "agent-attempts.jsonl"), attempts.map((attempt) => JSON.stringify(attempt)).join("\n"))
      await writeFile(join(root, "agent-reviews.jsonl"), reviews.map((review) => JSON.stringify(review)).join("\n"))
      await writeFile(join(root, "agent-adapter-support.json"), `${JSON.stringify(catalog, null, 2)}\n`)

      const releaseGate = await runReleaseGate(join(root, "agent-adapter-support.json"))

      expect(report.support).toMatchObject({
        support_level: "supported",
        autonomous_repair: false,
        adapter: { id: "opencode-local", kind: "opencode" },
      })
      expect(catalog.supported_real_provider_adapters).toEqual(["opencode-local"])
      expect(releaseGate).toMatchObject({
        status: "blocked",
        missing: ["golden-corpus-adapter-scorecard"],
        blocked_reasons: ["golden-corpus-adapter-scorecard", "autonomous-repair-default-off"],
        real_provider_adapters: ["opencode-local"],
        default_policy: {
          autonomous_repair_default: false,
          explicit_release_required: true,
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("converts malformed provider output into a failed step without leaking stderr transcripts", async () => {
    const gateway = commandGateway(() => ({
      exit_code: 1,
      stdout: "not json",
      stderr: "token=secret raw provider transcript",
    }))
    const result = await createOpencodeLocalAgentAdapter({ command: "opencode", gateway }).characterize({
      pack: dogfoodKnowledgePack,
      plan: summaryAliasPlan(),
      task: summaryAliasPlan().task,
      playbook: dogfoodKnowledgePack.playbooks.find((playbook) => playbook.id === "preserve-label-aliases-with-collision-tests")!,
    })

    expect(result).toEqual({
      passed: false,
      summary: "opencode provider output was not valid JSON",
      artifacts: ["opencode-local-transcript-redacted"],
    })
    expect(JSON.stringify(result)).not.toContain("secret")
  })

  test("can drive a local opencode-compatible CLI through the process gateway", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-opencode-agent-"))
    const cli = join(root, "fake-opencode.ts")
    const plan = summaryAliasPlan()

    try {
      await writeFile(
        cli,
        `
const step = Bun.argv.at(-1)
const input = JSON.parse(await new Response(Bun.stdin.stream()).text())
if (!input.allowed_paths.includes("packages/runner/src/modules/artifact-reporting")) {
  console.log(JSON.stringify({ passed: false, summary: "missing allowed path" }))
  process.exit(2)
}
if (step === "patch") {
  console.log(JSON.stringify({
    passed: true,
    applied: true,
    changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]
  }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`,
      )

      const conformance = await evaluateAgentRepairAdapterConformance({
        pack: dogfoodKnowledgePack,
        adapter: createOpencodeLocalAgentAdapter({
          command: process.execPath,
          args: [cli],
          version: "fake-cli-test",
        }),
        fixtures: [
          {
            id: "opencode-process-gateway-summary-alias",
            plan,
            source_control: sourceControlHandoff(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
            sandbox_policy: createAgentSandboxPolicy({ id: "sandbox-summary-alias", allowed_paths: plan.task.allowed_paths }),
            expected: {
              status: "accepted",
              changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
            },
          },
        ],
        now: () => new Date("2026-06-13T00:00:00.000Z"),
      })

      expect(conformance).toMatchObject({
        status: "pass",
        support_level: "experimental",
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("process gateway rejects command drift and bounds provider output", async () => {
    const gateway = createBunOpencodeAgentCommandGateway({ max_output_bytes: 5 })

    await expect(
      gateway.run({
        command: "opencode",
        argv: [process.execPath, "-e", "console.log('should not run')"],
        stdin: "",
        step: "characterize",
        purpose: "characterize",
      }),
    ).resolves.toMatchObject({
      exit_code: 126,
      stdout: "",
      stderr: "opencode command gateway rejected argv command mismatch",
    })

    const output = await gateway.run({
      command: process.execPath,
      argv: [process.execPath, "-e", "console.log('1234567890')"],
      stdin: "",
      step: "characterize",
      purpose: "characterize",
    })
    expect(output.exit_code).not.toBe(0)
    expect(output.stdout).toBe("12345")
    expect(output.stderr).toContain("opencode command gateway stdout exceeded 5 bytes")
  })

  test("process gateway enforces output limits by UTF-8 bytes before parsing provider JSON", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-opencode-agent-output-limit-"))
    const cli = join(root, "fake-opencode.ts")
    const plan = summaryAliasPlan()

    try {
      await writeFile(
        cli,
        `console.log(JSON.stringify({ passed: true, summary: "${"€".repeat(20)}" }))\n`,
      )

      const result = await createOpencodeLocalAgentAdapter({
        command: process.execPath,
        args: [cli],
        gateway: createBunOpencodeAgentCommandGateway({ max_output_bytes: 60 }),
      }).characterize({
        pack: dogfoodKnowledgePack,
        plan,
        task: plan.task,
        playbook: dogfoodKnowledgePack.playbooks.find((playbook) => playbook.id === "preserve-label-aliases-with-collision-tests")!,
      })

      expect(result).toEqual({
        passed: false,
        summary: "opencode provider output was not valid JSON",
        artifacts: ["opencode-local-transcript-redacted"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("process gateway reports provider timeouts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-opencode-agent-timeout-"))
    const cli = join(root, "fake-opencode.ts")

    try {
      await writeFile(cli, "await Bun.sleep(5_000)\n")
      const started = performance.now()
      const result = await createBunOpencodeAgentCommandGateway({ timeout_ms: 25 }).run({
        command: process.execPath,
        argv: [process.execPath, cli],
        stdin: "",
        step: "characterize",
        purpose: "characterize",
      })

      expect(performance.now() - started).toBeLessThan(1_000)
      expect(result.exit_code).not.toBe(0)
      expect(result.stderr).toContain("opencode command gateway timed out after 25ms")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 2_000)

  test("process gateway terminates providers after bounded output overflows", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-opencode-agent-output-overflow-"))
    const cli = join(root, "fake-opencode.ts")

    try {
      await writeFile(
        cli,
        `
process.stdout.write("1234567890")
await Bun.sleep(5_000)
`,
      )
      const started = performance.now()
      const result = await createBunOpencodeAgentCommandGateway({ max_output_bytes: 5 }).run({
        command: process.execPath,
        argv: [process.execPath, cli],
        stdin: "",
        step: "characterize",
        purpose: "characterize",
      })

      expect(performance.now() - started).toBeLessThan(1_000)
      expect(result.exit_code).not.toBe(0)
      expect(result.stdout).toBe("12345")
      expect(result.stderr).toContain("opencode command gateway stdout exceeded 5 bytes")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 2_000)
})

function commandGateway(
  run: (
    input: Parameters<OpencodeAgentCommandGateway["run"]>[0],
  ) => ReturnType<OpencodeAgentCommandGateway["run"]> | Awaited<ReturnType<OpencodeAgentCommandGateway["run"]>>,
): OpencodeAgentCommandGateway & { calls: Parameters<OpencodeAgentCommandGateway["run"]>[0][] } {
  const calls: Parameters<OpencodeAgentCommandGateway["run"]>[0][] = []
  return {
    calls,
    run: async (input) => {
      calls.push(input)
      return run(input)
    },
  }
}

async function runReleaseGate(catalogPath: string) {
  const repoRoot = join(import.meta.dir, "..", "..", "..")
  const proc = Bun.spawn(
    [
      process.execPath,
      "packages/runner/src/cli/entrypoint.ts",
      "agent",
      "release-gate",
      "--support-catalog",
      catalogPath,
    ],
    {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    },
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited.catch(() => 1),
  ])
  if (exitCode !== 0) throw new Error(`release-gate failed: ${stderr || stdout}`)
  return JSON.parse(stdout) as unknown
}

function summaryAliasPlan() {
  return createDogfoodAgentModePlan({
    pack: dogfoodKnowledgePack,
    evidence: createEvidenceRecord({
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 2, after: 2, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    }),
    evidence_paths: ["runs/summary/evidence.jsonl"],
  })
}

function sourceControlHandoff(changed_files: string[]) {
  return createAgentSourceControlHandoff({
    provider: "local-git",
    repository: {
      root: "C:/Users/Wilson/dev/repos/performance-lab",
      default_branch: "main",
    },
    base: {
      ref: "main",
      commit: "abc123",
    },
    worktree: {
      branch: "codex/agent-summary-alias",
      path: "C:/Users/Wilson/dev/repos/performance-lab",
      clean_before: true,
    },
    patch: {
      path: "runs/summary/patch.diff",
      format: "unified-diff",
      changed_files,
    },
    review_state: "not-created",
  })
}
