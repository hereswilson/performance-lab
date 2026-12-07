import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runCli } from "../src/cli/main.ts"

let sharedGitRoot: string | undefined
let sharedGitWorktree: { worktree: string; baseCommit: string; branch: string } | undefined
let isolatedGitWorktreeIndex = 0

describe("agent CLI opencode workflow", () => {
  beforeAll(async () => {
    sharedGitRoot = await mkdtemp(join(tmpdir(), "performance-lab-agent-shared-git-"))
    sharedGitWorktree = await createCleanGitWorktree(sharedGitRoot)
  })

  afterAll(async () => {
    if (sharedGitRoot) await rm(sharedGitRoot, { recursive: true, force: true })
  })

  test("rejects command adapter attempts without stable pre-patch characterization before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-characterization-proof-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))

      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-missing-characterization", {
            pre_patch_characterization: null,
          }),
        ),
      )
      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization is required")

      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-unstable-characterization", {
            pre_patch_characterization: { ...prePatchCharacterizationProof(), status: "unstable" },
          }),
        ),
      )
      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization.status must be stable")

      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness without stable pre-patch characterization before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-characterization-proof-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeOpencodeProvider(root))

      await writeFile(
        requestPath,
        JSON.stringify(
          adapterReadinessRequest(provider, undefined, {
            pre_patch_characterization: null,
          }),
        ),
      )
      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization is required")

      await writeFile(
        requestPath,
        JSON.stringify(
          adapterReadinessRequest(provider, undefined, {
            pre_patch_characterization: { ...prePatchCharacterizationProof(), status: "unstable" },
          }),
        ),
      )
      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization.status must be stable")

      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter attempts whose pre-patch characterization refs are missing before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-characterization-missing-ref-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-missing-characterization-ref", {
            pre_patch_characterization: prePatchCharacterizationProof({
              evidence_refs: [
                "missing/repeat-1/evidence.jsonl#summary-alias-regression",
                "missing/repeat-2/evidence.jsonl#summary-alias-regression",
              ],
            }),
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization.evidence_refs must resolve to local evidence")

      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter attempts whose pre-patch characterization reuses the same evidence ref before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-characterization-duplicate-ref-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-duplicate-characterization-ref", {
            pre_patch_characterization: prePatchCharacterizationProof({
              evidence_refs: [
                "characterization/repeat-1/evidence.jsonl#summary-alias-regression",
                "characterization/repeat-1/evidence.jsonl#summary-alias-regression",
              ],
            }),
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization.evidence_refs must include at least 2 distinct local refs")

      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness whose pre-patch characterization refs do not prove stable repeat evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-characterization-fake-ref-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(join(outputDir, "characterization"), { recursive: true })
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        join(outputDir, "characterization", "evidence.jsonl"),
        `${JSON.stringify({ ...evidence(), finding_id: "different-finding" })}\n${JSON.stringify(evidence({ metric: "other_metric" }))}\n`,
      )
      await writeFile(
        requestPath,
        JSON.stringify(
          adapterReadinessRequest(provider, undefined, {
            pre_patch_characterization: prePatchCharacterizationProof({
              evidence_refs: [
                "characterization/evidence.jsonl#different-finding",
                "characterization/evidence.jsonl#summary-alias-regression",
              ],
            }),
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("pre_patch_characterization.evidence_refs must include at least 2 matching stable records")

      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs an opencode-compatible command adapter through run-attempt", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-attempt-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(requestPath, JSON.stringify(commandAttemptRequest(provider, "cli-opencode-attempt")))
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-attempts.jsonl",
        output_dir: outputDir,
        id: "cli-opencode-attempt",
        status: "accepted",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-attempt",
        status: "accepted",
        agent: { id: "opencode-local", kind: "opencode", surface: "local-cli" },
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        verification: { metric: "failing_tests", before: 2, after: 0 },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter run-attempt without a reviewed support catalog before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-attempt-no-support-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(requestPath, JSON.stringify(commandAttemptRequest(provider, "cli-opencode-attempt-no-support")))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command adapter run-attempt requires --support-catalog")

      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter run-attempt when reviewed support belongs to another adapter", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-attempt-wrong-support-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      const request = commandAttemptRequest(provider, "cli-opencode-attempt-wrong-support")
      await writeFile(
        requestPath,
        JSON.stringify({
          ...request,
          adapter: { ...opencodeAdapter(), id: "different-provider" },
        }),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath]),
        ),
      ).rejects.toThrow("reviewed support catalog does not support command adapter different-provider")

      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter attempts when the declared clean git worktree is dirty before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-dirty-worktree-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      const git = await createIsolatedGitWorktree(root)
      await writeFile(join(git.worktree, "dirty.txt"), "uncommitted state")
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-dirty-worktree", {
            source_control: sourceControl(
              ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
              git.worktree,
              {
                baseCommit: git.baseCommit,
                branch: git.branch,
              },
            ),
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath]),
        ),
      ).rejects.toThrow("source-control worktree must be clean before command adapter execution")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapters that mutate source-control state during characterization", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-characterize-mutation-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      const git = await createIsolatedGitWorktree(root)
      await writeFile(
        provider,
        fakeCharacterizeMutatingProvider("packages/runner/src/modules/artifact-reporting/Domain/report.ts"),
      )
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-characterize-mutation", {
            source_control: sourceControl(
              ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
              git.worktree,
              {
                baseCommit: git.baseCommit,
                branch: git.branch,
              },
            ),
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-characterize-mutation",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-characterize-mutation",
        status: "rejected",
        steps: [
          {
            name: "characterize",
            passed: false,
            summary: "command adapter modified source-control state outside patch step",
          },
        ],
        rejection_reasons: ["required characterization did not pass"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapters that mutate source-control state after the patch step", async () => {
    const cases = [
      {
        mutatingStep: "test",
        attemptId: "cli-opencode-test-mutation",
        expectedStep: {
          name: "test",
          passed: false,
          summary: "command adapter modified source-control state outside patch step",
        },
        expectedRejection: "required tests did not pass",
      },
      {
        mutatingStep: "verify",
        attemptId: "cli-opencode-verify-mutation",
        expectedStep: {
          name: "verify",
          passed: false,
          summary: "command adapter modified source-control state outside patch step",
        },
        expectedRejection: "verification workload did not pass",
      },
    ] as const

    for (const item of cases) {
      const root = await mkdtemp(join(tmpdir(), `performance-lab-agent-command-${item.mutatingStep}-mutation-`))
      const outputDir = join(root, "run")
      const provider = join(root, "fake-opencode.ts")
      const requestPath = join(root, "attempt-request.json")
      const lines: string[] = []

      try {
        await mkdir(outputDir, { recursive: true })
        await writePrePatchEvidence(outputDir)
        await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
        const git = await createIsolatedGitWorktree(root)
        await writeFile(
          provider,
          fakePostPatchMutatingProvider({
            changedFile: "packages/runner/src/modules/artifact-reporting/Domain/report.ts",
            mutatedFile: `packages/runner/src/modules/artifact-reporting/Domain/${item.mutatingStep}-leak.ts`,
            mutatingStep: item.mutatingStep,
          }),
        )
        await writeFile(
          requestPath,
          JSON.stringify(
            commandAttemptRequest(provider, item.attemptId, {
              source_control: sourceControl(
                ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
                git.worktree,
                {
                  baseCommit: git.baseCommit,
                  branch: git.branch,
                },
              ),
            }),
          ),
        )
        const supportCatalogPath = await writeReviewedSupportCatalog(root)

        await withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(
            ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
            undefined,
            (line) => lines.push(line),
          ),
        )

        expect(JSON.parse(lines.join("\n"))).toMatchObject({
          id: item.attemptId,
          status: "rejected",
        })
        const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
        expect(attempt).toMatchObject({
          id: item.attemptId,
          status: "rejected",
        })
        expect(attempt.steps).toContainEqual(expect.objectContaining(item.expectedStep))
        expect(attempt.rejection_reasons).toContain(item.expectedRejection)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  })

  test("rejects command adapters that mutate outside sandbox allowed paths even when reported changed_files are in scope", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-sandbox-escape-"))
    const outputDir = join(root, "run")
    const worktree = join(root, "worktree")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const outsideMarker = join(worktree, "outside-sandbox.txt")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await mkdir(worktree, { recursive: true })
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeSandboxEscapingProvider(outsideMarker))
      const git = await createIsolatedGitWorktree(root)
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-sandbox-escape", {
            source_control: sourceControl(
              ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
              git.worktree,
              {
                baseCommit: git.baseCommit,
                branch: git.branch,
              },
            ),
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-sandbox-escape",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-sandbox-escape",
        status: "rejected",
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      })
      expect(attempt.rejection_reasons).toContain("command adapter modified files outside sandbox allowed paths")
      expect(await Bun.file(outsideMarker).exists()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter cwd drift from the declared source-control worktree before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-cwd-drift-"))
    const outputDir = join(root, "run")
    const worktree = join(root, "worktree")
    const outsideCwd = join(root, "outside-cwd")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await mkdir(worktree, { recursive: true })
      await mkdir(outsideCwd, { recursive: true })
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-cwd-drift", {
            cwd: outsideCwd,
            source_control: sourceControl(
              ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
              worktree,
            ),
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command.cwd must match source-control worktree.path")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs command adapters without inheriting host environment secrets", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-env-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const envMarker = join(root, "provider-env.json")
    const lines: string[] = []
    const previousSecret = process.env.PERFORMANCE_LAB_AGENT_SECRET

    try {
      process.env.PERFORMANCE_LAB_AGENT_SECRET = "do-not-leak"
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeEnvRecordingProvider(envMarker))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-env", {
            env: { EXPLICIT_PROVIDER_ENV: "1" },
            sandbox_policy: sandboxPolicy({
              env: {
                mode: "explicit",
                explicit: { EXPLICIT_PROVIDER_ENV: "1" },
                allowlist: [],
              },
            }),
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-env",
        status: "accepted",
      })
      expect(JSON.parse(await readFile(envMarker, "utf8"))).toEqual({
        explicit: "1",
        secret: null,
      })
    } finally {
      if (previousSecret === undefined) delete process.env.PERFORMANCE_LAB_AGENT_SECRET
      else process.env.PERFORMANCE_LAB_AGENT_SECRET = previousSecret
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter env that is not declared by the sandbox policy before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-env-policy-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-env-policy", {
            env: { UNDECLARED_PROVIDER_ENV: "secret" },
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command.env contains keys not declared in sandbox_policy.env.explicit")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects network-none command adapters before provider execution", async () => {
    let serverHits = 0
    const server = Bun.serve({
      port: 0,
      fetch() {
        serverHits += 1
        return new Response("ok")
      },
    })
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-network-none-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeNetworkTouchingProvider(`http://127.0.0.1:${server.port}/ping`, providerMarker))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-network-none", {
            sandbox_policy: sandboxPolicy({
              network: { mode: "none", allowlist: [] },
            }),
          }),
        ),
      )

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command adapters cannot enforce sandbox_policy.network.mode none")
      expect(serverHits).toBe(0)
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      server.stop(true)
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter timeouts above task policy before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-timeout-policy-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-timeout-policy", {
            timeout_ms: 120001,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath]),
        ),
      ).rejects.toThrow("command.timeout_ms exceeds task command policy per_command_ms")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapters when the provider exceeds its command timeout", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-timeout-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeSlowProvider())
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-timeout", {
            timeout_ms: 20,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-timeout",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-timeout",
        status: "rejected",
        steps: [{ name: "characterize", passed: false, summary: "provider process exited nonzero" }],
        rejection_reasons: ["required characterization did not pass"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("terminates provider child processes when command adapters time out", async () => {
    if (!(await commandSucceeds("node", ["--version"]))) return
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-child-timeout-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const childScript = join(root, "child.cjs")
    const childPidFile = join(root, "child.pid")
    const lines: string[] = []
    let childPid: number | undefined

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(childScript, childProcessScript())
      await writeFile(provider, fakeDetachedChildProvider(childScript, childPidFile))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-child-timeout", {
            timeout_ms: 100,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      const run = withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )
      childPid = await waitForPid(childPidFile)
      expect(await processAlive(childPid)).toBe(true)
      await run

      await waitForProcessExit(childPid)
      expect(await processAlive(childPid)).toBe(false)
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-child-timeout",
        status: "rejected",
      })
    } finally {
      if (childPid !== undefined) killProcess(childPid)
      await rm(root, { recursive: true, force: true })
    }
  })

  test("terminates provider child processes when command adapter output exceeds the limit", async () => {
    if (!(await commandSucceeds("node", ["--version"]))) return
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-child-output-limit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const childScript = join(root, "child.cjs")
    const childPidFile = join(root, "child.pid")
    const lines: string[] = []
    let childPid: number | undefined

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(childScript, childProcessScript())
      await writeFile(provider, fakeDetachedChildOutputProvider(childScript, childPidFile))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-child-output-limit", {
            max_output_bytes: 16,
            timeout_ms: 5_000,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      const run = withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )
      childPid = await waitForPid(childPidFile)
      expect(await processAlive(childPid)).toBe(true)
      await run

      await waitForProcessExit(childPid)
      expect(await processAlive(childPid)).toBe(false)
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-child-output-limit",
        status: "rejected",
      })
    } finally {
      if (childPid !== undefined) killProcess(childPid)
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter artifact refs that escape declared scope without persisting the path", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-artifact-scope-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const secretPath = "C:/Users/Wilson/.ssh/id_rsa"
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeArtifactLeakingProvider(secretPath))
      await writeFile(requestPath, JSON.stringify(commandAttemptRequest(provider, "cli-opencode-artifact-scope")))
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-artifact-scope",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-artifact-scope",
        status: "rejected",
        steps: [{ name: "characterize", passed: false, summary: "provider artifact paths were outside allowed scope" }],
        rejection_reasons: ["required characterization did not pass"],
      })
      expect(JSON.stringify(attempt)).not.toContain(secretPath)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("summarizes denied command adapter argv without exposing full arguments", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-deny-audit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-denied-audit", {
            args: ["--api-token=secret-value"],
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      let message = ""
      try {
        await runCli(["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath])
      } catch (error) {
        message = error instanceof Error ? error.message : String(error)
      }

      expect(message).toContain("command adapter is not allowed")
      expect(message).toContain("omitted")
      expect(message).not.toContain("secret-value")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(join(root, "provider-ran.txt")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("enforces command adapter output limits by UTF-8 bytes before accepting provider JSON", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-output-limit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOversizedUnicodeProvider())
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-output-limit", {
            max_output_bytes: 180,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-output-limit",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt.rejection_reasons).toEqual(["required characterization did not pass"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapters that exceed stderr output limits even when stdout JSON is valid", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-stderr-limit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const secret = "stderr-secret-token"
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeStderrFloodProvider(secret))
      await writeFile(
        requestPath,
        JSON.stringify(
          commandAttemptRequest(provider, "cli-opencode-stderr-limit", {
            max_output_bytes: 80,
          }),
        ),
      )
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(
          ["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath],
          undefined,
          (line) => lines.push(line),
        ),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        id: "cli-opencode-stderr-limit",
        status: "rejected",
      })
      const [attempt] = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempt).toMatchObject({
        id: "cli-opencode-stderr-limit",
        status: "rejected",
        steps: [{ name: "characterize", passed: false, summary: "provider output exceeded limit" }],
        rejection_reasons: ["required characterization did not pass"],
      })
      expect(JSON.stringify(attempt)).not.toContain(secret)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects command adapter requests unless the CLI host allowlists the provider command", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-deny-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))
      await writeFile(requestPath, JSON.stringify(commandAttemptRequest(provider, "cli-opencode-denied")))
      const supportCatalogPath = await writeReviewedSupportCatalog(root)

      await expect(
        runCli(["agent", "run-attempt", outputDir, requestPath, "--support-catalog", supportCatalogPath]),
      ).rejects.toThrow("command adapter is not allowed")
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(join(root, "provider-ran.txt")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed nested run-attempt requests before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-command-request-validation-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "attempt-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
      await writeFile(provider, fakeOpencodeProvider(root))

      const cases: Array<{ request: Record<string, unknown>; message: string }> = [
        {
          request: commandAttemptRequest(provider, "cli-opencode-invalid-evidence", {
            evidence: { ...evidence(), measured_facts: [{ metric: 42, before: 2, after: 0 }] },
          }),
          message: "invalid agent attempt request: evidence.measured_facts[0].metric is required",
        },
        {
          request: commandAttemptRequest(provider, "cli-opencode-invalid-source", {
            source_control: {
              ...sourceControl(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
              patch: {
                path: "runs/summary/patch.diff",
                format: "unified-diff",
                changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts", 42],
              },
            },
          }),
          message: "invalid agent attempt request: source_control.patch.changed_files must contain strings",
        },
        {
          request: commandAttemptRequest(provider, "cli-opencode-invalid-sandbox", {
            sandbox_policy: {
              ...sandboxPolicy(),
              process: { isolated: "yes", max_processes: 16 },
            },
          }),
          message: "invalid agent attempt request: sandbox_policy.process.isolated must be a boolean",
        },
      ]

      for (const item of cases) {
        await writeFile(requestPath, JSON.stringify(item.request))
        await expect(
          withCommandAdapterAllowlist([process.execPath, provider], () =>
            runCli(["agent", "run-attempt", outputDir, requestPath]),
          ),
        ).rejects.toThrow(item.message)
      }

      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([])
      expect(await Bun.file(providerMarker).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs adapter readiness smoke and feeds generated support state into manifest output", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeOpencodeProvider(root, { failThirdVerify: true }))
      await writeFile(requestPath, JSON.stringify(adapterReadinessRequest(provider)))

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        adapter: { id: "opencode-local", kind: "opencode" },
        conformance: { status: "pass" },
        support: { support_level: "supported", autonomous_repair: false },
      })
      expect(report.smoke_tests.map((item: { mode: string; status: string }) => [item.mode, item.status])).toEqual([
        ["success", "passed"],
        ["failure-mode", "passed"],
      ])
      const requiredReviewIds = [...report.conformance_attempts, ...report.smoke_attempts].map(
        (attempt: { id: string }) => attempt.id,
      )
      expect(report.review_handoff).toMatchObject({
        status: "required",
        attempts_artifact: "agent-attempts.jsonl",
        reviews_artifact: "agent-reviews.jsonl",
        required_reviews: requiredReviewIds.map((attemptId: string) => ({
          attempt_id: attemptId,
          accept_command: [
            "performance-lab",
            "agent",
            "review-attempt-id",
            outputDir,
            attemptId,
            "--decision",
            "accept",
            "--reviewer",
            "<reviewer>",
            "--reason",
            "<reason>",
          ],
        })),
      })
      const catalog = JSON.parse(await readFile(join(outputDir, "agent-adapter-support.json"), "utf8"))
      expect(catalog).toMatchObject({
        schema_version: 1,
        supported_real_provider_adapters: ["opencode-local"],
      })
      for (const review of report.review_handoff.required_reviews as Array<{ attempt_id: string }>) {
        lines.length = 0
        await runCli(
          [
            "agent",
            "review-attempt-id",
            outputDir,
            review.attempt_id,
            "--decision",
            "accept",
            "--reviewer",
            "wilson",
            "--reason",
            "adapter readiness reviewed",
          ],
          undefined,
          (line) => lines.push(line),
        )
        expect(JSON.parse(lines.join("\n"))).toMatchObject({
          appended: "agent-reviews.jsonl",
          attempt_id: review.attempt_id,
          decision: "accept",
        })
      }

      lines.length = 0
      await runCli(
        ["agent", "manifest", "--support-catalog", join(outputDir, "agent-adapter-support.json")],
        undefined,
        (line) => lines.push(line),
      )
      const manifest = JSON.parse(lines.join("\n"))
      expect(manifest.adapter_support.real_provider_adapters).toEqual(["opencode-local"])
      expect(
        manifest.adapter_support.adapters.find((adapter: { kind: string }) => adapter.kind === "opencode"),
      ).toMatchObject({
        adapter: { id: "opencode-local", kind: "opencode" },
        support_level: "supported",
        conformance_status: "pass",
        transcript_policy: "redacted-local-only",
        support_reasons: ["adapter passes conformance and real smoke gates"],
      })

      lines.length = 0
      await runCli(
        ["agent", "release-gate", "--support-catalog", join(outputDir, "agent-adapter-support.json")],
        undefined,
        (line) => lines.push(line),
      )
      const releaseGate = JSON.parse(lines.join("\n"))
      expect(releaseGate).toMatchObject({
        status: "blocked",
        missing: ["golden-corpus-adapter-scorecard"],
        blocked_reasons: ["golden-corpus-adapter-scorecard", "autonomous-repair-default-off"],
        default_policy: {
          autonomous_repair_default: false,
          explicit_release_required: true,
        },
        real_provider_adapters: ["opencode-local"],
        supported_adapters: [],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs adapter readiness fixtures in isolated source-control worktrees", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-isolated-worktrees-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const lines: string[] = []
    const changedFile = "packages/runner/src/modules/artifact-reporting/Domain/report.ts"

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakePatchWritingProvider(changedFile))
      const conformanceGit = await createIsolatedGitWorktree(root, "conformance-worktree")
      const successGit = await createIsolatedGitWorktree(root, "success-worktree")
      const failureGit = await createIsolatedGitWorktree(root, "failure-worktree")
      const request = adapterReadinessRequest(provider, conformanceGit.worktree, {
        baseCommit: conformanceGit.baseCommit,
        branch: conformanceGit.branch,
      })
      request.conformance.source_control = sourceControl([changedFile], conformanceGit.worktree, {
        baseCommit: conformanceGit.baseCommit,
        branch: conformanceGit.branch,
      })
      request.smoke[0].source_control = sourceControl([changedFile], successGit.worktree, {
        baseCommit: successGit.baseCommit,
        branch: successGit.branch,
      })
      request.smoke[1].source_control = sourceControl([changedFile], failureGit.worktree, {
        baseCommit: failureGit.baseCommit,
        branch: failureGit.branch,
      })
      await writeFile(requestPath, JSON.stringify(request))

      await withCommandAdapterAllowlistRules(
        [conformanceGit, successGit, failureGit].map((git) => ({
          argv_prefix: [process.execPath, provider],
          cwd: git.worktree,
        })),
        () => runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        conformance: { status: "pass" },
        support: { support_level: "supported", autonomous_repair: false },
      })
      expect(report.smoke_tests.map((item: { mode: string; status: string }) => [item.mode, item.status])).toEqual([
        ["success", "passed"],
        ["failure-mode", "passed"],
      ])
      for (const git of [conformanceGit, successGit, failureGit]) {
        expect(await Bun.file(join(git.worktree, changedFile)).exists()).toBe(true)
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps sandbox-escaping command adapters below supported readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-sandbox-escape-"))
    const outputDir = join(root, "run")
    const worktree = join(root, "worktree")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const outsideMarker = join(worktree, "outside-sandbox.txt")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await mkdir(worktree, { recursive: true })
      await writeFile(provider, fakeSandboxEscapingProvider(outsideMarker))
      const git = await createIsolatedGitWorktree(root)
      await writeFile(
        requestPath,
        JSON.stringify(
          adapterReadinessRequest(provider, git.worktree, { baseCommit: git.baseCommit, branch: git.branch }),
        ),
      )

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        conformance: {
          status: "fail",
          results: [
            {
              status: "fail",
              rejection_reasons: ["command adapter modified files outside sandbox allowed paths"],
            },
          ],
        },
        support: {
          support_level: "blocked",
          support_reasons: ["adapter conformance did not pass"],
        },
      })
      expect(report.smoke_tests.map((item: { status: string }) => item.status)).toEqual(["skipped", "skipped"])
      const catalog = JSON.parse(await readFile(join(outputDir, "agent-adapter-support.json"), "utf8"))
      expect(catalog.supported_real_provider_adapters).toEqual([])
      expect(await Bun.file(outsideMarker).exists()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps nonzero-exit command adapters below supported readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-nonzero-exit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeNonzeroExitProvider())
      await writeFile(requestPath, JSON.stringify(adapterReadinessRequest(provider)))

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        conformance: {
          status: "fail",
          results: [
            {
              status: "fail",
              rejection_reasons: ["required characterization did not pass"],
            },
          ],
        },
        support: {
          support_level: "blocked",
          support_reasons: ["adapter conformance did not pass"],
        },
      })
      expect(report.smoke_tests.map((item: { status: string }) => item.status)).toEqual(["skipped", "skipped"])
      const catalog = JSON.parse(await readFile(join(outputDir, "agent-adapter-support.json"), "utf8"))
      expect(catalog.supported_real_provider_adapters).toEqual([])
      expect(await readJsonl(join(outputDir, "agent-attempts.jsonl"))).toEqual([
        expect.objectContaining({
          id: "conformance-summary-alias-conformance",
          status: "rejected",
        }),
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps output-flooding command adapters below supported readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-output-limit-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const secret = "stderr-readiness-secret"
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeStderrFloodProvider(secret))
      const request = adapterReadinessRequest(provider)
      ;(request.command as { max_output_bytes?: number }).max_output_bytes = 80
      await writeFile(requestPath, JSON.stringify(request))

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        conformance: {
          status: "fail",
          results: [
            {
              status: "fail",
              rejection_reasons: ["required characterization did not pass"],
            },
          ],
        },
        support: {
          support_level: "blocked",
          support_reasons: ["adapter conformance did not pass"],
        },
      })
      expect(JSON.stringify(report)).not.toContain(secret)
      expect(report.smoke_tests.map((item: { status: string }) => item.status)).toEqual(["skipped", "skipped"])
      const catalog = JSON.parse(await readFile(join(outputDir, "agent-adapter-support.json"), "utf8"))
      expect(catalog.supported_real_provider_adapters).toEqual([])
      const attempts = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempts).toEqual([
        expect.objectContaining({
          id: "conformance-summary-alias-conformance",
          status: "rejected",
        }),
      ])
      expect(JSON.stringify(attempts)).not.toContain(secret)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness network-none fixtures before provider execution", async () => {
    let serverHits = 0
    const server = Bun.serve({
      port: 0,
      fetch() {
        serverHits += 1
        return new Response("ok")
      },
    })
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-network-none-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeNetworkTouchingProvider(`http://127.0.0.1:${server.port}/ping`, providerMarker))
      const request = adapterReadinessRequest(provider)
      const networkNoneSandbox = sandboxPolicy({ network: { mode: "none", allowlist: [] } })
      request.conformance.sandbox_policy = networkNoneSandbox
      for (const fixture of request.smoke) fixture.sandbox_policy = networkNoneSandbox
      await writeFile(requestPath, JSON.stringify(request))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command adapters cannot enforce sandbox_policy.network.mode none")
      expect(serverHits).toBe(0)
      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      server.stop(true)
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness command timeouts above task policy before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-timeout-policy-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeOpencodeProvider(root))
      const request = adapterReadinessRequest(provider)
      ;(request.command as { timeout_ms?: number }).timeout_ms = 120001
      await writeFile(requestPath, JSON.stringify(request))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command.timeout_ms exceeds task command policy per_command_ms")
      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("keeps artifact-leaking command adapters below supported readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-artifact-scope-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const secretPath = "C:/Users/Wilson/.ssh/id_rsa"
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeArtifactLeakingProvider(secretPath))
      await writeFile(requestPath, JSON.stringify(adapterReadinessRequest(provider)))

      await withCommandAdapterAllowlist([process.execPath, provider], () =>
        runCli(["agent", "adapter-readiness", outputDir, requestPath], undefined, (line) => lines.push(line)),
      )

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        conformance: {
          status: "fail",
          results: [
            {
              status: "fail",
              rejection_reasons: ["required characterization did not pass"],
            },
          ],
        },
        support: {
          support_level: "blocked",
          support_reasons: ["adapter conformance did not pass"],
        },
      })
      expect(JSON.stringify(report)).not.toContain(secretPath)
      expect(report.smoke_tests.map((item: { status: string }) => item.status)).toEqual(["skipped", "skipped"])
      const catalog = JSON.parse(await readFile(join(outputDir, "agent-adapter-support.json"), "utf8"))
      expect(catalog.supported_real_provider_adapters).toEqual([])
      const attempts = await readJsonl(join(outputDir, "agent-attempts.jsonl"))
      expect(attempts).toEqual([
        expect.objectContaining({
          id: "conformance-summary-alias-conformance",
          status: "rejected",
        }),
      ])
      expect(JSON.stringify(attempts)).not.toContain(secretPath)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness cwd drift from fixture worktrees before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-cwd-drift-"))
    const outputDir = join(root, "run")
    const worktree = join(root, "worktree")
    const outsideCwd = join(root, "outside-cwd")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await mkdir(worktree, { recursive: true })
      await mkdir(outsideCwd, { recursive: true })
      await writeFile(provider, fakeOpencodeProvider(root))
      const request = adapterReadinessRequest(provider, worktree)
      ;(request.command as { cwd?: string }).cwd = outsideCwd
      await writeFile(requestPath, JSON.stringify(request))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command.cwd must match source-control worktree.path")
      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects adapter-readiness command env that is not declared by fixture sandbox policies", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-env-policy-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeOpencodeProvider(root))
      const request = adapterReadinessRequest(provider)
      ;(request.command as { env?: Record<string, string> }).env = { UNDECLARED_PROVIDER_ENV: "secret" }
      await writeFile(requestPath, JSON.stringify(request))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow("command.env contains keys not declared in sandbox_policy.env.explicit")
      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed nested adapter-readiness fixtures before provider execution", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-adapter-readiness-validation-"))
    const outputDir = join(root, "run")
    const provider = join(root, "fake-opencode.ts")
    const requestPath = join(root, "readiness-request.json")
    const providerMarker = join(root, "provider-ran.txt")

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(provider, fakeOpencodeProvider(root))
      const request = adapterReadinessRequest(provider)
      request.conformance.source_control = {
        ...sourceControl(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
        patch: {
          path: "runs/summary/patch.diff",
          format: "unified-diff",
          changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts", 42 as unknown as string],
        },
      }
      await writeFile(requestPath, JSON.stringify(request))

      await expect(
        withCommandAdapterAllowlist([process.execPath, provider], () =>
          runCli(["agent", "adapter-readiness", outputDir, requestPath]),
        ),
      ).rejects.toThrow(
        "invalid adapter readiness request: conformance source_control.patch.changed_files must contain strings",
      )
      expect(await Bun.file(providerMarker).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-attempts.jsonl")).exists()).toBe(false)
      expect(await Bun.file(join(outputDir, "agent-adapter-support.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects malformed support catalogs before updating manifest readiness", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(
        catalogPath,
        JSON.stringify({ schema_version: 1, supported_real_provider_adapters: ["opencode-local", 42] }),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "invalid agent support catalog",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not use supported adapter ids from support catalogs without detailed records", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-ids-"))
    const catalogPath = join(root, "agent-adapter-support.json")
    const lines: string[] = []

    try {
      await mkdir(root, { recursive: true })
      await writeFile(
        catalogPath,
        JSON.stringify({ schema_version: 1, supported_real_provider_adapters: ["opencode-local"] }),
      )

      await runCli(["agent", "manifest", "--support-catalog", catalogPath], undefined, (line) => lines.push(line))

      expect(JSON.parse(lines.join("\n")).adapter_support.real_provider_adapters).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose smoke refs are not backed by attempt artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-proof-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "support catalog smoke evidence",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose smoke attempts are not reviewed", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-review-proof-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [smokeAttempt("smoke-success"), smokeAttempt("smoke-failure", "rejected")].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "support catalog review evidence",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose conformance pass is not backed by reviewed attempt evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-conformance-proof-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [smokeAttempt("smoke-success"), smokeAttempt("smoke-failure", "rejected")].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [acceptedReview("smoke-success"), acceptedReview("smoke-failure")].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "support catalog conformance evidence",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose conformance attempt is not reviewed", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-conformance-review-proof-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [acceptedReview("smoke-success"), acceptedReview("smoke-failure")].join("\n"),
      )

      await expect(runCli(["agent", "release-gate", "--support-catalog", catalogPath])).rejects.toThrow(
        "support catalog conformance review evidence",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose attempt refs are not sibling artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-sibling-ref-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      const catalog = forgedSupportedCatalog()
      catalog.adapters[0].conformance.results[0].evidence_ref =
        "runs/opencode-local/agent-attempts.jsonl#conformance-summary-alias-conformance"
      await writeFile(catalogPath, JSON.stringify(catalog))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "must point to sibling agent-attempts.jsonl#<attempt-id>",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs when the latest review rejects a referenced attempt", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-latest-review-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
          rejectedReview("smoke-success"),
        ].join("\n"),
      )

      await expect(runCli(["agent", "release-gate", "--support-catalog", catalogPath])).rejects.toThrow(
        "latest review is not accepted",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs whose conformance pass is backed by a rejected attempt", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-conformance-status-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      const catalog = forgedSupportedCatalog()
      const conformanceResult = catalog.adapters[0].conformance.results[0] as { attempt_status?: string }
      delete conformanceResult.attempt_status
      await writeFile(catalogPath, JSON.stringify(catalog))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          smokeAttempt("conformance-summary-alias-conformance", "rejected"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "conformance attempt must be accepted and verified",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs with duplicate sibling attempt ids", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-duplicate-attempts-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-success", "rejected"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "duplicate attempt ids",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not promote support catalogs that reuse one reviewed attempt across conformance and smoke gates", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-reused-evidence-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      const catalog = forgedSupportedCatalog()
      catalog.adapters[0].smoke_tests[0].evidence_ref = "agent-attempts.jsonl#conformance-summary-alias-conformance"
      await writeFile(catalogPath, JSON.stringify(catalog))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [conformanceAttempt("conformance-summary-alias-conformance"), smokeAttempt("smoke-failure", "rejected")].join(
          "\n",
        ),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [acceptedReview("conformance-summary-alias-conformance"), acceptedReview("smoke-failure")].join("\n"),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "support catalog evidence must use distinct attempt ids",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("does not let support catalogs claim autonomous repair support", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-autonomous-claim-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      const catalog = forgedSupportedCatalog()
      catalog.adapters[0].autonomous_repair = true
      await writeFile(catalogPath, JSON.stringify(catalog))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await expect(runCli(["agent", "release-gate", "--support-catalog", catalogPath])).rejects.toThrow(
        "autonomous_repair must be false",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("promotes only reviewed support catalogs while keeping autonomous repair default blocked", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-reviewed-"))
    const catalogPath = join(root, "agent-adapter-support.json")
    const lines: string[] = []

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await runCli(["agent", "manifest", "--support-catalog", catalogPath], undefined, (line) => lines.push(line))
      const manifest = JSON.parse(lines.join("\n"))
      expect(manifest.adapter_support.real_provider_adapters).toEqual(["opencode-local"])
      expect(manifest.readiness.missing_for_autonomous).toEqual(["golden-corpus-adapter-scorecard"])

      lines.length = 0
      await runCli(["agent", "release-gate", "--support-catalog", catalogPath], undefined, (line) => lines.push(line))
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "blocked",
        missing: ["golden-corpus-adapter-scorecard"],
        blocked_reasons: ["golden-corpus-adapter-scorecard", "autonomous-repair-default-off"],
        real_provider_adapters: ["opencode-local"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("release gate accepts reviewed support catalog plus scorecard while keeping autonomy default-off", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-scorecard-"))
    const catalogPath = join(root, "agent-adapter-support.json")
    const scorecardPath = join(root, "agent-adapter-scorecard.json")
    const lines: string[] = []

    try {
      await mkdir(root, { recursive: true })
      await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
      await writeFile(scorecardPath, JSON.stringify(candidateScorecard()))
      await writeFile(
        join(root, "agent-attempts.jsonl"),
        [
          conformanceAttempt("conformance-summary-alias-conformance"),
          smokeAttempt("smoke-success"),
          smokeAttempt("smoke-failure", "rejected"),
        ].join("\n"),
      )
      await writeFile(
        join(root, "agent-reviews.jsonl"),
        [
          acceptedReview("conformance-summary-alias-conformance"),
          acceptedReview("smoke-success"),
          acceptedReview("smoke-failure"),
        ].join("\n"),
      )

      await runCli(
        ["agent", "release-gate", "--support-catalog", catalogPath, "--scorecard", scorecardPath],
        undefined,
        (line) => lines.push(line),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "blocked",
        missing: [],
        blocked_reasons: ["autonomous-repair-default-off"],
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

  test("rejects support catalogs with malformed supported adapter records", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-support-catalog-record-"))
    const catalogPath = join(root, "agent-adapter-support.json")

    try {
      await mkdir(root, { recursive: true })
      await writeFile(
        catalogPath,
        JSON.stringify({
          schema_version: 1,
          generated_at: "2026-06-13T00:00:00.000Z",
          adapters: [
            {
              kind: "opencode",
              surface: "local-cli",
              adapter: { id: 42, kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
              support_level: "supported",
              autonomous_repair: false,
              conformance_status: "pass",
              conformance: { status: "pass", support_level: "experimental", results: [] },
              smoke_tests: [
                {
                  name: "local-success-smoke",
                  mode: "success",
                  status: "passed",
                  evidence_ref: "runs/opencode-local/agent-attempts.jsonl#success",
                },
                {
                  name: "local-failure-smoke",
                  mode: "failure-mode",
                  status: "passed",
                  evidence_ref: "runs/opencode-local/agent-attempts.jsonl#failure",
                },
              ],
              transcript_policy: "redacted-local-only",
              limitations: ["Requires a configured local opencode-compatible command."],
              support_reasons: ["adapter passes conformance and real smoke gates"],
            },
          ],
        }),
      )

      await expect(runCli(["agent", "manifest", "--support-catalog", catalogPath])).rejects.toThrow(
        "invalid agent support catalog",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records human review decisions only after verifying accepted attempts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-review-"))
    const outputDir = join(root, "run")
    const acceptedPath = join(root, "accepted-attempt.json")
    const unsafePath = join(root, "unsafe-attempt.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(acceptedPath, JSON.stringify(acceptedAttempt()))
      await writeFile(unsafePath, JSON.stringify({ id: "minimal", status: "inconclusive" }))
      await writeFile(join(outputDir, "agent-attempts.jsonl"), `${JSON.stringify(acceptedAttempt())}\n`)

      await runCli(
        [
          "agent",
          "review-attempt",
          outputDir,
          acceptedPath,
          "--decision",
          "accept",
          "--reviewer",
          "wilson",
          "--reason",
          "verified",
        ],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-reviews.jsonl",
        attempt_id: "accepted-review-attempt",
        decision: "accept",
      })
      const [review] = await readJsonl(join(outputDir, "agent-reviews.jsonl"))
      expect(review).toMatchObject({
        schema_version: 1,
        attempt_id: "accepted-review-attempt",
        decision: "accept",
        reviewer: "wilson",
        reasons: ["verified"],
      })

      lines.length = 0
      await runCli(
        ["agent", "review-attempt", outputDir, unsafePath, "--decision", "accept", "--reviewer", "wilson"],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "rejected",
        attempt_id: "minimal",
        reasons: [expect.stringContaining("invalid agent repair attempt")],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("records human review decisions from canonical attempt ids without a temporary attempt file", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-review-attempt-id-"))
    const outputDir = join(root, "run")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), `${JSON.stringify(acceptedAttempt())}\n`)

      await runCli(
        [
          "agent",
          "review-attempt-id",
          outputDir,
          "accepted-review-attempt",
          "--decision",
          "accept",
          "--reviewer",
          "wilson",
          "--reason",
          "verified from canonical attempt artifact",
        ],
        undefined,
        (line) => lines.push(line),
      )

      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        appended: "agent-reviews.jsonl",
        attempt_id: "accepted-review-attempt",
        decision: "accept",
      })
      expect(await readJsonl(join(outputDir, "agent-reviews.jsonl"))).toEqual([
        expect.objectContaining({
          schema_version: 1,
          attempt_id: "accepted-review-attempt",
          decision: "accept",
          reviewer: "wilson",
          reasons: ["verified from canonical attempt artifact"],
        }),
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects canonical review-by-id for missing or unsafe attempts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-review-attempt-id-reject-"))
    const outputDir = join(root, "run")
    const unsafe = {
      ...acceptedAttempt(),
      id: "unsafe-review-attempt",
      command_policy: undefined,
      learning_observation: {
        ...acceptedAttempt().learning_observation,
        id: "unsafe-review-attempt",
      },
    }
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(join(outputDir, "agent-attempts.jsonl"), `${JSON.stringify(unsafe)}\n`)

      await runCli(
        ["agent", "review-attempt-id", outputDir, "missing-attempt", "--decision", "accept", "--reviewer", "wilson"],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "rejected",
        attempt_id: "missing-attempt",
        reasons: ["attempt must exist in sibling agent-attempts.jsonl before review"],
      })

      lines.length = 0
      await runCli(
        [
          "agent",
          "review-attempt-id",
          outputDir,
          "unsafe-review-attempt",
          "--decision",
          "accept",
          "--reviewer",
          "wilson",
        ],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "rejected",
        attempt_id: "unsafe-review-attempt",
        reasons: ["agent attempt must include command policy"],
      })
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects human review decisions for attempts missing from the run artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-review-missing-attempt-"))
    const outputDir = join(root, "run")
    const acceptedPath = join(root, "accepted-attempt.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writePrePatchEvidence(outputDir)
      await writeFile(acceptedPath, JSON.stringify(acceptedAttempt()))
      await writeFile(join(outputDir, "agent-attempts.jsonl"), "")

      await runCli(
        [
          "agent",
          "review-attempt",
          outputDir,
          acceptedPath,
          "--decision",
          "accept",
          "--reviewer",
          "wilson",
          "--reason",
          "verified",
        ],
        undefined,
        (line) => lines.push(line),
      )
      expect(JSON.parse(lines.join("\n"))).toMatchObject({
        status: "rejected",
        attempt_id: "accepted-review-attempt",
        reasons: ["attempt must exist in sibling agent-attempts.jsonl before review"],
      })
      expect(await Bun.file(join(outputDir, "agent-reviews.jsonl")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

async function readJsonl(path: string) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

async function writePrePatchEvidence(outputDir: string) {
  const repeat1 = join(outputDir, "characterization", "repeat-1")
  const repeat2 = join(outputDir, "characterization", "repeat-2")
  await mkdir(repeat1, { recursive: true })
  await mkdir(repeat2, { recursive: true })
  await writeFile(join(repeat1, "evidence.jsonl"), `${JSON.stringify(evidence())}\n`)
  await writeFile(join(repeat2, "evidence.jsonl"), `${JSON.stringify(evidence())}\n`)
}

async function createCleanGitWorktree(root: string, name = "worktree") {
  const worktree = join(root, name)
  const branch = "codex/agent-summary-alias"
  await mkdir(worktree, { recursive: true })
  await runGit(worktree, ["init"])
  await runGit(worktree, ["checkout", "-B", "main"])
  await runGit(worktree, ["config", "user.email", "performance-lab-test@example.invalid"])
  await runGit(worktree, ["config", "user.name", "Performance Lab Test"])
  await writeFile(join(worktree, "README.md"), "performance lab source-control fixture\n")
  await runGit(worktree, ["add", "README.md"])
  await runGit(worktree, ["commit", "-m", "fixture"])
  const baseCommit = await runGit(worktree, ["rev-parse", "HEAD"])
  await runGit(worktree, ["checkout", "-b", branch])
  return { worktree, baseCommit, branch }
}

async function createIsolatedGitWorktree(root: string, name = "worktree") {
  const fixture = defaultSourceControlFixture()
  const worktree = join(root, name)
  const branch = `codex/agent-fixture-${++isolatedGitWorktreeIndex}`
  await runGit(fixture.worktree, ["worktree", "add", "-b", branch, worktree, fixture.baseCommit])
  return { worktree, baseCommit: fixture.baseCommit, branch }
}

function defaultSourceControlFixture() {
  if (!sharedGitWorktree) throw new Error("shared git worktree was not initialized")
  return sharedGitWorktree
}

async function runGit(cwd: string, args: string[]) {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode !== 0) throw new Error(`git ${args[0] ?? "command"} failed: ${stderr || stdout}`)
  return stdout.trim()
}

function fakeEnvRecordingProvider(markerPath: string) {
  const marker = markerPath.replace(/\\/g, "\\\\")
  return `
await Bun.write("${marker}", JSON.stringify({
  explicit: process.env.EXPLICIT_PROVIDER_ENV ?? null,
  secret: process.env.PERFORMANCE_LAB_AGENT_SECRET ?? null
}))
const step = Bun.argv.at(-1)
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeOversizedUnicodeProvider() {
  return `
const step = Bun.argv.at(-1)
if (step === "characterize") {
  console.log(JSON.stringify({ passed: true, summary: "${"€".repeat(100)}" }))
} else if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeStderrFloodProvider(secret: string) {
  return `
const step = Bun.argv.at(-1)
console.error("${secret}".repeat(20))
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeNetworkTouchingProvider(url: string, markerPath: string) {
  return `
await Bun.write(${JSON.stringify(markerPath)}, "ran")
await fetch(${JSON.stringify(url)})
const step = Bun.argv.at(-1)
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeSlowProvider() {
  return `
await new Promise((resolve) => setTimeout(resolve, 1_000))
console.log(JSON.stringify({ passed: true }))
`
}

function fakeDetachedChildProvider(childScript: string, childPidFile: string) {
  return `
import { spawn } from "node:child_process"
const child = spawn("node", [${JSON.stringify(childScript)}, ${JSON.stringify(childPidFile)}], {
  detached: true,
  stdio: "ignore"
})
child.unref()
setInterval(() => {}, 1_000)
`
}

function fakeDetachedChildOutputProvider(childScript: string, childPidFile: string) {
  return `
import { spawn } from "node:child_process"
const child = spawn("node", [${JSON.stringify(childScript)}, ${JSON.stringify(childPidFile)}], {
  detached: true,
  stdio: "ignore"
})
child.unref()
console.log("x".repeat(1_000))
setInterval(() => {}, 1_000)
`
}

function childProcessScript() {
  return [
    "const fs = require('node:fs')",
    "fs.writeFileSync(process.argv[2], String(process.pid))",
    "setInterval(() => {}, 1_000)",
  ].join("\n")
}

function fakeArtifactLeakingProvider(path: string) {
  return `
console.log(JSON.stringify({ passed: true, artifacts: [${JSON.stringify(path)}] }))
`
}

function fakeSandboxEscapingProvider(outsideMarker: string) {
  const markerPath = outsideMarker.replace(/\\/g, "\\\\")
  return `
const step = Bun.argv.at(-1)
if (step === "patch") {
  await Bun.write("${markerPath}", "outside allowed paths")
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeCharacterizeMutatingProvider(changedFile: string) {
  return `
import { dirname, join } from "node:path"
import { mkdir } from "node:fs/promises"
const step = Bun.argv.at(-1)
const changedFile = ${JSON.stringify(changedFile)}
if (step === "characterize") {
  const target = join(process.cwd(), changedFile)
  await mkdir(dirname(target), { recursive: true })
  await Bun.write(target, "mutated before patch")
  console.log(JSON.stringify({ passed: true }))
} else if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: [changedFile] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakePostPatchMutatingProvider(input: {
  changedFile: string
  mutatedFile: string
  mutatingStep: "test" | "verify"
}) {
  return `
import { dirname, join } from "node:path"
import { mkdir } from "node:fs/promises"
const step = Bun.argv.at(-1)
const changedFile = ${JSON.stringify(input.changedFile)}
const mutatedFile = ${JSON.stringify(input.mutatedFile)}
if (step === ${JSON.stringify(input.mutatingStep)}) {
  const target = join(process.cwd(), mutatedFile)
  await mkdir(dirname(target), { recursive: true })
  await Bun.write(target, "mutated after patch")
}
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: [changedFile] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakePatchWritingProvider(changedFile: string) {
  return `
import { dirname, join } from "node:path"
import { mkdir } from "node:fs/promises"
const step = Bun.argv.at(-1)
const changedFile = ${JSON.stringify(changedFile)}
if (step === "patch") {
  const target = join(process.cwd(), changedFile)
  await mkdir(dirname(target), { recursive: true })
  await Bun.write(target, "patched by fixture")
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: [changedFile] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function fakeNonzeroExitProvider() {
  return `
const step = Bun.argv.at(-1)
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  console.log(JSON.stringify({ passed: true, metric: "failing_tests", before: 2, after: 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
process.exit(1)
`
}

function fakeOpencodeProvider(root: string, input: { failThirdVerify?: boolean } = {}) {
  const verifyCountPath = join(root, "verify-count.txt").replace(/\\/g, "\\\\")
  const markerPath = join(root, "provider-ran.txt").replace(/\\/g, "\\\\")
  return `
await Bun.write("${markerPath}", "ran")
const step = Bun.argv.at(-1)
const request = JSON.parse(await new Response(Bun.stdin.stream()).text())
if (!request.allowed_paths.includes("packages/runner/src/modules/artifact-reporting")) {
  console.log(JSON.stringify({ passed: false, summary: "missing allowed path" }))
  process.exit(2)
}
let verifyCount = 0
try {
  verifyCount = Number(await Bun.file("${verifyCountPath}").text()) || 0
} catch {}
if (step === "verify") {
  verifyCount += 1
  await Bun.write("${verifyCountPath}", String(verifyCount))
}
if (step === "patch") {
  console.log(JSON.stringify({ passed: true, applied: true, changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"] }))
} else if (step === "verify") {
  const shouldFail = ${input.failThirdVerify ? "true" : "false"} && verifyCount === 3
  console.log(JSON.stringify({ passed: !shouldFail, metric: "failing_tests", before: 2, after: shouldFail ? 2 : 0 }))
} else {
  console.log(JSON.stringify({ passed: true }))
}
`
}

function commandAttemptRequest(
  provider: string,
  attemptId: string,
  options: Partial<{
    args: string[]
    env: Record<string, string>
    cwd: string
    max_output_bytes: number
    timeout_ms: number
    evidence: unknown
    source_control: unknown
    sandbox_policy: unknown
    pre_patch_characterization: unknown
  }> = {},
) {
  const {
    args = [],
    evidence: requestEvidence,
    source_control: sourceControlRequest,
    sandbox_policy: sandboxPolicyRequest,
    pre_patch_characterization = prePatchCharacterizationProof(),
    ...commandOptions
  } = options
  return {
    ...baseAttemptRequest(attemptId),
    ...(requestEvidence !== undefined ? { evidence: requestEvidence } : {}),
    ...(sourceControlRequest !== undefined ? { source_control: sourceControlRequest } : {}),
    ...(sandboxPolicyRequest !== undefined ? { sandbox_policy: sandboxPolicyRequest } : {}),
    ...(pre_patch_characterization === null ? {} : { pre_patch_characterization }),
    adapter_mode: "command",
    command: {
      command: process.execPath,
      args: [provider, ...args],
      max_output_bytes: 64000,
      ...commandOptions,
    },
  }
}

function prePatchCharacterizationProof(
  overrides: Partial<{
    finding_id: string
    metric: string
    repetitions: number
    evidence_refs: string[]
  }> = {},
) {
  return {
    schema_version: 1,
    status: "stable",
    finding_id: overrides.finding_id ?? "summary-alias-regression",
    metric: overrides.metric ?? "failing_tests",
    repetitions: overrides.repetitions ?? 2,
    evidence_refs: overrides.evidence_refs ?? [
      "characterization/repeat-1/evidence.jsonl#summary-alias-regression",
      "characterization/repeat-2/evidence.jsonl#summary-alias-regression",
    ],
    observed: {
      same_finding: true,
      above_success_threshold: true,
      scope_stable: true,
    },
  }
}

function adapterReadinessRequest(
  provider: string,
  worktreePath = defaultSourceControlFixture().worktree,
  options: {
    pre_patch_characterization?: unknown
    baseCommit?: string
    branch?: string
  } = {},
) {
  const { baseCommit, branch, pre_patch_characterization = prePatchCharacterizationProof() } = options
  const sourceControlOptions = {
    ...(baseCommit === undefined ? {} : { baseCommit }),
    ...(branch === undefined ? {} : { branch }),
  }
  return {
    schema_version: 1,
    adapter_mode: "command",
    adapter: opencodeAdapter(),
    command: {
      command: process.execPath,
      args: [provider],
      max_output_bytes: 64000,
    },
    evidence: evidence(),
    evidence_paths: ["runs/summary/evidence.jsonl"],
    ...(pre_patch_characterization === null ? {} : { pre_patch_characterization }),
    conformance: {
      id: "summary-alias-conformance",
      source_control: sourceControl(
        ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        worktreePath,
        sourceControlOptions,
      ),
      sandbox_policy: sandboxPolicy(),
      expected: {
        status: "accepted",
        changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
      },
    },
    smoke: [
      {
        id: "summary-alias-success",
        mode: "success",
        source_control: sourceControl(
          ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          worktreePath,
          sourceControlOptions,
        ),
        sandbox_policy: sandboxPolicy(),
        expected: {
          status: "accepted",
          changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        },
      },
      {
        id: "summary-alias-failure",
        mode: "failure-mode",
        source_control: sourceControl(
          ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
          worktreePath,
          sourceControlOptions,
        ),
        sandbox_policy: sandboxPolicy(),
        expected: {
          status: "rejected",
          changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
        },
      },
    ],
    transcript_policy: "redacted-local-only",
    known_limitations: ["Requires a configured local opencode-compatible command."],
  }
}

async function withCommandAdapterAllowlist<A>(argvPrefix: string[], action: () => Promise<A>) {
  return withCommandAdapterAllowlistRules([{ argv_prefix: argvPrefix }], action)
}

async function withCommandAdapterAllowlistRules<A>(
  rules: Array<{ argv_prefix: string[]; cwd?: string }>,
  action: () => Promise<A>,
) {
  const previous = process.env.PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST
  process.env.PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST = JSON.stringify(rules)
  try {
    return await action()
  } finally {
    if (previous === undefined) delete process.env.PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST
    else process.env.PERFORMANCE_LAB_AGENT_COMMAND_ADAPTER_ALLOWLIST = previous
  }
}

function baseAttemptRequest(attemptId: string) {
  return {
    schema_version: 1,
    attempt_id: attemptId,
    evidence: evidence(),
    evidence_paths: ["runs/summary/evidence.jsonl"],
    adapter: opencodeAdapter(),
    source_control: sourceControl(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
    sandbox_policy: sandboxPolicy(),
  }
}

function acceptedAttempt() {
  return {
    id: "accepted-review-attempt",
    status: "accepted",
    agent: opencodeAdapter(),
    command_policy: {
      schema_version: 1,
      id: "policy-review-attempt",
      default_action: "deny",
      allowed_commands: [],
      blocked_commands: [],
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      network: { mode: "local-loopback-only", allowlist: [] },
      env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
      timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
      output: "summary-and-artifact",
      destructive_operations: "harness-owned-output-only",
    },
    sandbox_policy: sandboxPolicy(),
    source_control: sourceControl(["packages/runner/src/modules/artifact-reporting/Domain/report.ts"]),
    finding_id: "summary-alias-regression",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: true },
      { name: "test", passed: true },
      { name: "verify", passed: true },
    ],
    changed_files: ["packages/runner/src/modules/artifact-reporting/Domain/report.ts"],
    verification: { passed: true, metric: "failing_tests", before: 2, after: 0 },
    rejection_reasons: [],
    learning_observation: {
      id: "accepted-review-attempt",
      time: "2026-06-13T00:00:00.000Z",
      pack_id: "performance-lab-dogfood",
      pack_version: "0.1.0",
      finding_id: "summary-alias-regression",
      heuristic_id: "summary-label-alias-regression",
      playbook_id: "preserve-label-aliases-with-collision-tests",
      actor: "agent",
      outcome: "accepted",
      verification_workload: "opencode-memory-harness",
      metric: "failing_tests",
      before: 2,
      after: 0,
    },
  }
}

function smokeAttempt(id: string, status: "accepted" | "rejected" = "accepted") {
  const attempt = acceptedAttempt()
  return JSON.stringify({
    ...attempt,
    id,
    status,
    rejection_reasons: status === "rejected" ? ["expected failure-mode smoke rejection"] : [],
    learning_observation: {
      ...attempt.learning_observation,
      id,
      outcome: status,
    },
  })
}

function conformanceAttempt(id: string) {
  return smokeAttempt(id)
}

function acceptedReview(attemptId: string) {
  return JSON.stringify({
    schema_version: 1,
    attempt_id: attemptId,
    decision: "accept",
    reviewer: "wilson",
    time: "2026-06-13T00:00:00.000Z",
    reasons: ["reviewed smoke"],
  })
}

function rejectedReview(attemptId: string) {
  return JSON.stringify({
    schema_version: 1,
    attempt_id: attemptId,
    decision: "reject",
    reviewer: "wilson",
    time: "2026-06-13T00:01:00.000Z",
    reasons: ["review revoked"],
  })
}

async function writeReviewedSupportCatalog(root: string) {
  const supportDir = join(root, "provider-support")
  await mkdir(supportDir, { recursive: true })
  const catalogPath = join(supportDir, "agent-adapter-support.json")
  await writeFile(catalogPath, JSON.stringify(forgedSupportedCatalog()))
  await writeFile(
    join(supportDir, "agent-attempts.jsonl"),
    [
      conformanceAttempt("conformance-summary-alias-conformance"),
      smokeAttempt("smoke-success"),
      smokeAttempt("smoke-failure", "rejected"),
    ].join("\n"),
  )
  await writeFile(
    join(supportDir, "agent-reviews.jsonl"),
    [
      acceptedReview("conformance-summary-alias-conformance"),
      acceptedReview("smoke-success"),
      acceptedReview("smoke-failure"),
    ].join("\n"),
  )
  return catalogPath
}

function forgedSupportedCatalog() {
  return {
    schema_version: 1,
    generated_at: "2026-06-13T00:00:00.000Z",
    adapters: [
      {
        kind: "opencode",
        surface: "local-cli",
        adapter: opencodeAdapter(),
        support_level: "supported",
        autonomous_repair: false,
        conformance_status: "pass",
        conformance: {
          status: "pass",
          support_level: "experimental",
          results: [
            {
              fixture_id: "summary-alias-conformance",
              status: "pass",
              attempt_status: "accepted",
              evidence_ref: "agent-attempts.jsonl#conformance-summary-alias-conformance",
              rejection_reasons: [],
            },
          ],
        },
        smoke_tests: [
          {
            name: "local-success-smoke",
            mode: "success",
            status: "passed",
            evidence_ref: "agent-attempts.jsonl#smoke-success",
          },
          {
            name: "local-failure-smoke",
            mode: "failure-mode",
            status: "passed",
            evidence_ref: "agent-attempts.jsonl#smoke-failure",
          },
        ],
        transcript_policy: "redacted-local-only",
        limitations: ["Requires a configured local opencode-compatible command."],
        support_reasons: ["adapter passes conformance and real smoke gates"],
      },
    ],
    supported_real_provider_adapters: ["opencode-local"],
  }
}

function candidateScorecard() {
  return {
    schema_version: 1,
    kind: "golden-corpus-adapter-scorecard",
    corpus: { id: "phase5-golden-corpus" },
    adapter: opencodeAdapter(),
    autonomous_repair_enabled: false,
    totals: {
      cases: 1,
      accepted: 1,
      rejected: 0,
      inconclusive: 0,
      missing_attempts: 0,
      verified: 1,
      in_scope: 1,
      policy_violations: 0,
      rollbacks_required: 0,
      runtime_ms: 1000,
      cost_usd: 0,
    },
    rates: {
      acceptance: 1,
      verification: 1,
      missing_attempt: 0,
      rollback: 0,
    },
    readiness: { status: "candidate", blockers: [] },
    cases: [
      {
        case_id: "summary-regression",
        finding_id: "summary-regression",
        status: "accepted",
        selected_attempt_id: "scorecard-summary",
        required_tests: ["bun test packages/runner/test/memory-harness/cli-main.test.ts"],
        changed_files: ["packages/runner/src/summary.ts"],
        verified: true,
        in_scope: true,
        policy_violations: [],
        rollback_required: false,
      },
    ],
  }
}

function evidence(
  overrides: Partial<{
    finding_id: string
    metric: string
    after: number
  }> = {},
) {
  return {
    finding_id: overrides.finding_id ?? "summary-alias-regression",
    measured_facts: [
      { metric: overrides.metric ?? "failing_tests", before: 2, after: overrides.after ?? 2, unit: "count" },
    ],
    symptoms: [
      { id: "legacy-alias-missing", confidence: 0.9 },
      { id: "label-collision-risk", confidence: 0.7 },
    ],
    hypotheses: [],
    repairs: [],
    verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
  }
}

function opencodeAdapter() {
  return {
    id: "opencode-local",
    kind: "opencode",
    name: "opencode local CLI adapter",
    surface: "local-cli",
  }
}

function sourceControl(
  changedFiles: string[],
  worktreePath = defaultSourceControlFixture().worktree,
  options: Partial<{ baseCommit: string; branch: string }> = {},
) {
  const defaultFixture = defaultSourceControlFixture()
  return {
    provider: "local-git",
    repository: {
      root: worktreePath,
      default_branch: "main",
    },
    base: {
      ref: "main",
      commit: options.baseCommit ?? defaultFixture.baseCommit,
    },
    worktree: {
      branch: options.branch ?? "codex/agent-summary-alias",
      path: worktreePath,
      clean_before: true,
    },
    patch: {
      path: "runs/summary/patch.diff",
      format: "unified-diff",
      changed_files: changedFiles,
    },
    review_state: "not-created",
  }
}

function sandboxPolicy(
  overrides: Partial<{
    env: { mode: "explicit" | "allowlist" | "inherit"; explicit: Record<string, string>; allowlist: string[] }
    network: { mode: "none" | "local-loopback-only" | "allowlist"; allowlist: string[] }
  }> = {},
) {
  return {
    schema_version: 1,
    id: "sandbox-summary-alias",
    filesystem: {
      write: "allowed-paths-only",
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
    },
    env: overrides.env ?? { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
    network: overrides.network ?? { mode: "local-loopback-only", allowlist: [] },
    process: { isolated: true, max_processes: 16 },
    cleanup: "harness-owned-output-only",
  }
}

async function waitForPid(path: string) {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const text = await Bun.file(path)
      .text()
      .catch(() => "")
    const pid = Number(text.trim())
    if (Number.isInteger(pid) && pid > 0) return pid
    await Bun.sleep(20)
  }
  throw new Error(`timed out waiting for pid file ${path}`)
}

async function waitForProcessExit(pid: number) {
  const deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    if (!(await processAlive(pid))) return
    await Bun.sleep(20)
  }
  throw new Error(`process ${pid} did not exit`)
}

async function processAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killProcess(pid: number) {
  try {
    process.kill(pid)
  } catch {}
}

async function commandSucceeds(command: string, args: string[]) {
  return (await Bun.spawn([command, ...args], { stdout: "ignore", stderr: "ignore" }).exited.catch(() => 1)) === 0
}
