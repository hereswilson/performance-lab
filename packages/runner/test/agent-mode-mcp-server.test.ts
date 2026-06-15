import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createPerformanceLabAcpBridgeDescriptor,
  createPerformanceLabMcpServerManifest,
  handlePerformanceLabMcpRequest,
  runAgentProtocolConformance,
} from "../src/cli/agent-mcp-server.ts"

describe("agent MCP server", () => {
  test("describes a real read-only MCP stdio server without advertising mutation tools", () => {
    const manifest = createPerformanceLabMcpServerManifest()

    expect(manifest).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      status: "supported-read-only",
      transport: "stdio-jsonrpc",
      protocol: {
        id: "mcp",
        version: "2025-06-18",
      },
      real_protocol_support: true,
      safety: {
        autonomous_repair_enabled: false,
        append_mode_tools_enabled: false,
        run_mode_tools_enabled: false,
        telemetry_default: "off",
      },
    })
    expect(manifest.tools.map((tool) => tool.name)).toEqual([
      "listRuns",
      "listReadableArtifacts",
      "readRunContext",
      "readAgentSession",
      "readEvidence",
      "queryEvidence",
      "listAgentTasks",
      "listAgentAttempts",
      "listModelEvaluations",
      "listRunEvents",
      "assessRepairFeasibility",
      "adviseCache",
      "optimizeOutcomes",
      "compareBaseline",
      "modes",
      "repairContext",
      "optimizeCampaign",
      "mcpConformance",
      "acpBridge",
    ])
    expect(manifest.tools.find((tool) => tool.name === "readEvidence")?.inputSchema).toMatchObject({
      type: "object",
      required: ["output_dir"],
      properties: {
        output_dir: { type: "string" },
      },
    })
    expect(manifest.tools.map((tool) => tool.name)).not.toContain("appendAgentAttempt")
    expect(manifest.tools.map((tool) => tool.name)).not.toContain("startRepairAttempt")
    expect(manifest.tools.map((tool) => tool.name)).not.toContain("runVerification")
    expect(manifest.resources.map((resource) => resource.uri)).toEqual([
      "performance-lab://manifest",
      "performance-lab://modes",
      "performance-lab://tools",
      "performance-lab://session",
    ])
    expect(manifest.resource_templates.map((template) => template.uriTemplate)).toContain(
      "performance-lab://session{?output_dir}",
    )
  })

  test("handles MCP discovery and resource reads as JSON-RPC", async () => {
    const tools = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    const resources = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: 2, method: "resources/list" })
    const modes = await handlePerformanceLabMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "performance-lab://modes" },
    })

    expect(tools).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
    })
    expect(
      (
        tools as {
          result: { tools: Array<{ name: string }> }
        }
      ).result.tools.map((tool) => tool.name),
    ).toEqual(
      expect.arrayContaining([
        "listReadableArtifacts",
        "readRunContext",
        "readAgentSession",
        "readEvidence",
        "queryEvidence",
        "repairContext",
        "optimizeCampaign",
        "mcpConformance",
      ]),
    )
    expect(
      (
        tools as {
          result: { tools: Array<{ name: string }> }
        }
      ).result.tools.map((tool) => tool.name),
    ).not.toContain("appendAgentAttempt")
    expect(resources).toMatchObject({
      jsonrpc: "2.0",
      id: 2,
    })
    expect(
      (
        resources as {
          result: { resources: Array<{ uri: string }> }
        }
      ).result.resources.map((resource) => resource.uri),
    ).toEqual(["performance-lab://manifest", "performance-lab://modes", "performance-lab://tools", "performance-lab://session"])
    const text = (
      modes as {
        result: { contents: Array<{ text: string }> }
      }
    ).result.contents[0]?.text
    expect(JSON.parse(text ?? "[]").map((mode: { id: string }) => mode.id)).toEqual(["probe", "trace", "repair"])
  })

  test("keeps every listed MCP resource readable", async () => {
    const listed = await handlePerformanceLabMcpRequest({ jsonrpc: "2.0", id: "resources", method: "resources/list" })
    const uris = (
      listed as {
        result: { resources: Array<{ uri: string }> }
      }
    ).result.resources.map((resource) => resource.uri)

    for (const uri of uris) {
      const response = await handlePerformanceLabMcpRequest({
        jsonrpc: "2.0",
        id: uri,
        method: "resources/read",
        params: { uri },
      })
      expect(response).toMatchObject({
        jsonrpc: "2.0",
        id: uri,
        result: { contents: [expect.objectContaining({ uri, mimeType: "application/json" })] },
      })
    }
  })

  test("reads an agent session resource with one canonical starting packet", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-mcp-session-"))
    const outputDir = join(root, "run")

    try {
      await writeRunFixture(outputDir)

      const response = await handlePerformanceLabMcpRequest({
        jsonrpc: "2.0",
        id: "session",
        method: "resources/read",
        params: { uri: `performance-lab://session?output_dir=${encodeURIComponent(outputDir)}` },
      })

      const text = (
        response as {
          result: { contents: Array<{ text: string }> }
        }
      ).result.contents[0]?.text
      const session = JSON.parse(text ?? "{}")
      expect(session).toMatchObject({
        schema_version: 1,
        purpose: "agent-session",
        output_dir: outputDir,
      })
      expect(session.tools.map((tool: { name: string }) => tool.name)).toContain("queryEvidence")
      expect(session.next_actions.map((action: { kind: string }) => action.kind)).toContain("repair-feasibility")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("delegates read-only MCP tool calls to the local artifact gateway", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-mcp-artifacts-"))
    const outputDir = join(root, "run")

    try {
      await mkdir(outputDir, { recursive: true })
      const response = await handlePerformanceLabMcpRequest({
        jsonrpc: "2.0",
        id: "artifacts",
        method: "tools/call",
        params: {
          name: "listReadableArtifacts",
          arguments: { output_dir: outputDir },
        },
      })

      expect(response).toMatchObject({
        jsonrpc: "2.0",
        id: "artifacts",
        result: {
          content: [expect.objectContaining({ type: "text" })],
          structuredContent: {
            output_dir: outputDir,
          },
        },
      })
      expect(
        (
          response as {
            result: { structuredContent: { artifacts: Array<{ name: string }> } }
          }
        ).result.structuredContent.artifacts.map((artifact) => artifact.name),
      ).toContain("summary.json")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("runs MCP conformance for the supported read-only protocol surface", async () => {
    const response = await handlePerformanceLabMcpRequest({
      jsonrpc: "2.0",
      id: "conformance",
      method: "tools/call",
      params: { name: "mcpConformance", arguments: {} },
    })

    expect(response).toMatchObject({
      jsonrpc: "2.0",
      id: "conformance",
      result: {
        structuredContent: {
          status: "pass",
          real_protocol_support: true,
        },
      },
    })
    expect(
      (
        response as {
          result: { structuredContent: { checks: Array<{ id: string; status: string }> } }
        }
      ).result.structuredContent.checks,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "initialize", status: "pass" }),
        expect.objectContaining({ id: "protocol-version", status: "pass" }),
        expect.objectContaining({ id: "run-tools-disabled", status: "pass" }),
      ]),
    )
  })

  test("publishes an ACP bridge descriptor without claiming to be an ACP coding-agent server", async () => {
    const descriptor = createPerformanceLabAcpBridgeDescriptor()

    expect(descriptor).toMatchObject({
      schema_version: 1,
      protocol: {
        id: "acp",
        version: "v1",
        support_kind: "mcp-server-bridge-descriptor",
      },
      acp_agent_server: false,
      safety: {
        autonomous_repair_enabled: false,
        run_mode_tools_enabled: false,
      },
    })
    expect(descriptor.session_new.mcp_servers).toEqual([
      {
        name: "performance-lab",
        command: "performance-lab",
        args: ["agent", "mcp-server", "--stdio"],
      },
    ])

    const response = await handlePerformanceLabMcpRequest({
      jsonrpc: "2.0",
      id: "acp-bridge",
      method: "tools/call",
      params: { name: "acpBridge", arguments: {} },
    })
    expect(response).toMatchObject({
      result: {
        structuredContent: {
          acp_agent_server: false,
          session_new: {
            mcp_servers: [{ name: "performance-lab" }],
          },
        },
      },
    })
  })

  test("ties MCP conformance and ACP bridge compatibility into one protocol report", async () => {
    const report = await runAgentProtocolConformance()

    expect(report).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "agent-protocol-conformance",
      status: "pass",
      real_protocol_support: true,
      autonomous_repair_enabled: false,
    })
    expect(report.protocols).toEqual([
      expect.objectContaining({ id: "mcp", status: "pass", version: "2025-06-18" }),
      expect.objectContaining({ id: "acp-mcp-bridge", status: "pass", version: "v1" }),
    ])
  })

  test("exposes Repair Mode reference context as a read-only MCP tool", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-mcp-repair-context-"))

    try {
      await mkdir(join(root, "src"), { recursive: true })
      await mkdir(join(root, "refs", "effect", "src"), { recursive: true })
      await writeFile(join(root, "src", "app.ts"), "export const app = true\n")
      await writeFile(
        join(root, "refs", "effect", "src", "Schema.ts"),
        "export const decodeUnknownSync = (schema: unknown, input: unknown) => input\n",
      )

      const response = await handlePerformanceLabMcpRequest({
        jsonrpc: "2.0",
        id: "repair-context",
        method: "tools/call",
        params: {
          name: "repairContext",
          arguments: {
            schema_version: 1,
            worktree_root: root,
            repair: {
              task_id: "schema-decode-repair",
              topic: "Effect Schema decode",
              allowed_paths: ["src/app.ts"],
            },
            reference_sources: [{ id: "effect", path: "refs/effect", include_extensions: [".ts"] }],
          },
        },
      })

      expect(response).toMatchObject({
        jsonrpc: "2.0",
        id: "repair-context",
        result: {
          structuredContent: {
            purpose: "repair-reference-context",
            status: "ready",
            safety: {
              source_mutation: false,
              provider_execution: false,
              reference_sources_read_only: true,
            },
            pattern_artifacts: [
              expect.objectContaining({
                source_id: "effect",
                suggested_path: "agent-patterns/effect-effect-schema-decode-patterns.md",
              }),
            ],
          },
        },
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects append and run tools through the MCP wrapper", async () => {
    const appendResponse = await handlePerformanceLabMcpRequest({
      jsonrpc: "2.0",
      id: "append",
      method: "tools/call",
      params: { name: "appendAgentAttempt", arguments: { output_dir: "tmp/run" } },
    })
    const runResponse = await handlePerformanceLabMcpRequest({
      jsonrpc: "2.0",
      id: "run",
      method: "tools/call",
      params: { name: "startRepairAttempt", arguments: { output_dir: "tmp/run" } },
    })

    expect(appendResponse).toMatchObject({
      jsonrpc: "2.0",
      id: "append",
      error: { code: -32602, message: expect.stringContaining("not exposed through read-only MCP") },
    })
    expect(runResponse).toMatchObject({
      jsonrpc: "2.0",
      id: "run",
      error: { code: -32602, message: expect.stringContaining("not exposed through read-only MCP") },
    })
  })
})

async function writeRunFixture(outputDir: string) {
  await mkdir(outputDir, { recursive: true })
  await writeFile(
    join(outputDir, "summary.json"),
    JSON.stringify({
      run_id: "mcp-session-run",
      workload: "opencode-memory-harness",
      started_at: "2026-06-14T00:00:00.000Z",
      finished_at: "2026-06-14T00:01:00.000Z",
      output_dir: outputDir,
      repo_dir: outputDir,
      samples: 1,
      steps: 1,
      measurements: 0,
      resource_samples: 0,
      native_artifacts: 0,
      snapshot_triggers: 0,
      evidence_records: 1,
      agent_tasks: 1,
      findings: [{ id: "summary-alias-regression", severity: "critical", title: "Summary alias", detail: "Alias failed" }],
      heap_snapshots: [],
    }),
  )
  await writeFile(
    join(outputDir, "evidence.jsonl"),
    `${JSON.stringify({
      finding_id: "summary-alias-regression",
      measured_facts: [{ metric: "failing_tests", before: 0, after: 2, unit: "count" }],
      symptoms: [{ id: "legacy-alias-missing", confidence: 0.9 }],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    })}\n`,
  )
  await writeFile(
    join(outputDir, "agent-tasks.jsonl"),
    `${JSON.stringify({
      finding_id: "summary-alias-regression",
      evidence_paths: [join(outputDir, "evidence.jsonl")],
      allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
      required_tests: ["bun test packages/runner/test/memory-harness/report.test.ts"],
      commands: ["bun test packages/runner/test/memory-harness/report.test.ts"],
      command_policy: {
        schema_version: 1,
        id: "policy-summary-alias-regression",
        default_action: "deny",
        allowed_paths: ["packages/runner/src/modules/artifact-reporting"],
        allowed_commands: [
          {
            argv_prefix: ["bun", "test", "packages/runner/test/memory-harness/report.test.ts"],
            cwd: "repo-root",
            purpose: "test",
            output: "summary-and-artifact",
          },
        ],
        blocked_commands: [],
        env: { mode: "allowlist", explicit: {}, allowlist: ["PATH"] },
        network: { mode: "local-loopback-only", allowlist: [] },
        timeouts: { per_command_ms: 120000, total_attempt_ms: 900000 },
        destructive_operations: "harness-owned-output-only",
      },
      verification_workload: "opencode-memory-harness",
      success_threshold: { metric: "failing_tests", max: 0 },
      rollback: ["restore aliases"],
      process: ["characterize", "patch", "test", "verify"],
    })}\n`,
  )
  await writeFile(join(outputDir, "agent-attempts.jsonl"), "")
  await writeFile(join(outputDir, "model-evaluations.jsonl"), "")
  await writeFile(
    join(outputDir, "run-events.jsonl"),
    `${JSON.stringify({ time: "2026-06-14T00:00:00.000Z", event: "run.started", step: "run.started" })}\n`,
  )
}
