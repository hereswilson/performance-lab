import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runAgentReadinessCommand } from "../src/cli/agent-readiness.ts"
import { type TelemetrySink } from "../src/modules/agent-mode/PublicAPI/index.ts"
import { type AgentRepairAttempt } from "../src/contracts/index.ts"

describe("phase 5 agent CLI surfaces", () => {
  test("prints a golden-corpus adapter scorecard from run artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-agent-scorecard-"))
    const outputDir = join(root, "run")
    const requestPath = join(root, "scorecard-request.json")
    const lines: string[] = []

    try {
      await mkdir(outputDir, { recursive: true })
      await writeFile(
        join(outputDir, "agent-attempts.jsonl"),
        `${JSON.stringify(attempt("accepted-summary", "summary-regression", "accepted"))}\n`,
      )
      await writeFile(
        requestPath,
        JSON.stringify({
          schema_version: 1,
          adapter: { id: "opencode-local", kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
          corpus: {
            id: "phase5-golden-corpus",
            cases: [
              {
                id: "summary-regression",
                finding_id: "summary-regression",
                allowed_paths: ["packages/runner/src"],
                required_tests: ["bun test packages/runner/test/summary.test.ts"],
              },
            ],
          },
          minimum_acceptance_rate: 1,
        }),
      )

      await runAgentReadinessCommand(["adapter-scorecard", outputDir, requestPath], (line) => lines.push(line), deps())

      const report = JSON.parse(lines.join("\n"))
      expect(report).toMatchObject({
        kind: "golden-corpus-adapter-scorecard",
        adapter: { id: "opencode-local" },
        readiness: { status: "candidate", blockers: [] },
        autonomous_repair_enabled: false,
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("prints MCP plus ACP bridge protocol conformance without starting a run", async () => {
    const lines: string[] = []

    await runAgentReadinessCommand(["protocol-conformance"], (line) => lines.push(line), deps())

    const report = JSON.parse(lines.join("\n"))
    expect(report).toMatchObject({
      status: "pass",
      real_protocol_support: true,
      autonomous_repair_enabled: false,
    })
    expect(report.protocols.map((protocol: { id: string }) => protocol.id)).toEqual(["mcp", "acp-mcp-bridge"])
  })
})

function deps() {
  const sink: TelemetrySink = {
    id: "test",
    kind: "test",
    submit: async () => ({ status: "submitted", sink_id: "test", location: "memory://phase5" }),
  }
  return {
    createTelemetrySink: () => sink,
    commandAdapterAllowlist: [],
    runTargetConfig: async () => {
      throw new Error("run target should not execute in phase 5 CLI tests")
    },
  }
}

function attempt(id: string, findingID: string, status: AgentRepairAttempt["status"]): AgentRepairAttempt {
  return {
    id,
    status,
    agent: { id: "opencode-local", kind: "opencode", name: "opencode local adapter", surface: "local-cli" },
    finding_id: findingID,
    heuristic_id: `${findingID}-heuristic`,
    playbook_id: `${findingID}-playbook`,
    steps: [
      { name: "characterize", passed: true },
      { name: "patch", passed: true },
      { name: "test", passed: true },
      { name: "verify", passed: true },
    ],
    changed_files: ["packages/runner/src/summary.ts"],
    verification: { passed: true, metric: "duration_ms", before: 100, after: 80 },
    rejection_reasons: [],
    learning_observation: {
      id: `${id}-learning`,
      time: "2026-06-15T00:00:00.000Z",
      pack_id: "golden-corpus",
      pack_version: "1.0.0",
      finding_id: findingID,
      heuristic_id: `${findingID}-heuristic`,
      playbook_id: `${findingID}-playbook`,
      actor: "agent",
      outcome: status,
      verification_workload: "phase5-golden-corpus",
      metric: "duration_ms",
      before: 100,
      after: 80,
    },
  }
}
