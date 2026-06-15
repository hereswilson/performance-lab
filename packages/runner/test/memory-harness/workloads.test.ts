import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createProgram, flattenDiagnosticMessageText, ModuleKind, ScriptTarget } from "typescript"
import { Effect } from "effect"
import { defaultConfig, workloadNames } from "../../src/core/config"
import { type WorkloadContext } from "../../src/core/ports"
import { mcpLspVariantPlans } from "../../src/modules/opencode-server-probes/PublicAPI/index"
import { createDesktopAppWorkload as createDesktopAppWorkloadUseCase } from "../../src/modules/desktop-app/PublicAPI/index"
import { diffSnapshotWorkload } from "../../src/workloads/diff-snapshot"
import { getWorkload } from "../../src/workloads"
import { createAcpMcpLifecycleWorkload } from "../../src/workloads/acp-mcp-lifecycle"
import {
  createContext,
  createNoopArtifactStore,
  createNoopProcessRunner,
  createRecordingProcessRunner,
  firstIndex,
  lastIndex,
  readHeader,
  readUrl,
  withFetch,
} from "../support/workload-context"

describe("memory harness workloads", () => {
  test("registers broad diagnostic workloads", () => {
    expect(workloadNames.map((name) => getWorkload(name).name)).toEqual([...workloadNames])
  })

  test("diff-snapshot measures each workload step", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const repo = join(root, "repo")
    const labels: string[] = []
    await mkdir(repo, { recursive: true })

    try {
      await diffSnapshotWorkload.execute({
        manifest: {
          id: "test",
          started_at: new Date().toISOString(),
          cwd: process.cwd(),
          repo_dir: repo,
          output_dir: root,
          config: { ...defaultConfig(), steps: 2, file_count: 3, file_size_kb: 1 },
          subject: { opencode_command: "bun", opencode_args: [] },
          system: {
            platform: process.platform,
            arch: process.arch,
            os_release: "test-release",
            os_version: "test-version",
            cpu_count: 1,
            total_memory_bytes: 1024,
            bun_version: Bun.version,
            exec_path: process.execPath,
            is_wsl: false,
          },
        },
        process_runner: createNoopProcessRunner(),
        opencode: { startServe: async () => createNoopProcessRunner().start("opencode", []) },
        artifact_store: createNoopArtifactStore(),
        checkpoint: async () => {},
        measure: async (label, run) => {
          labels.push(label)
          return run()
        },
        deferCleanup: () => {},
        addTarget: () => {},
        removeTarget: async () => {},
        sample: async () => {},
      } satisfies WorkloadContext)

      expect(labels).toEqual(["diff-snapshot.step", "diff-snapshot.step"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("opencode-run-rss launches an isolated fake LLM and samples CLI runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const repo = join(root, "repo")
    const starts: string[] = []
    const targets: string[] = []
    const samples: string[] = []
    const checkpoints: Array<{ step: string; data?: unknown }> = []
    let nextPid = 100

    try {
      await mkdir(repo, { recursive: true })
      await withFetch(
        async (input) => {
          checkpoints.push({ step: "fetch", data: readUrl(input) })
          return Response.json({ ok: true })
        },
        async () => {
          await getWorkload("opencode-run-rss").execute({
            ...createContext(root, repo),
            addTarget: (target) => {
              targets.push(target.label)
            },
            sample: async (reason) => {
              samples.push(reason)
            },
            checkpoint: async (step, data) => {
              checkpoints.push({ step, data })
            },
            manifest: {
              ...createContext(root, repo).manifest,
              output_dir: root,
              config: { ...defaultConfig(), workload: "opencode-run-rss", steps: 2, duration_ms: 0, port: 5123 },
            },
            process_runner: {
              ...createNoopProcessRunner(),
              start: (command, args, options) => {
                starts.push([options?.cwd ?? "", command, ...args].join(" "))
                return {
                  ...createNoopProcessRunner().start(command, args),
                  pid: nextPid++,
                  exited: Promise.resolve(command === process.execPath ? 0 : 0),
                }
              },
            },
          })
        },
      )

      expect(starts[0]).toContain("opencode-run-rss-fake-llm.js")
      expect(starts.slice(1)).toEqual([
        `${process.cwd()} bun run --conditions=browser ./src/index.ts run --model test/test-model --format json memory harness cli rss prompt 1`,
        `${process.cwd()} bun run --conditions=browser ./src/index.ts run --model test/test-model --format json memory harness cli rss prompt 2`,
      ])
      expect(targets).toEqual(["opencode-run-rss", "opencode-run-rss"])
      expect(samples).toEqual([
        "opencode-run-rss.pass.1.started",
        "opencode-run-rss.pass.1.completed",
        "opencode-run-rss.pass.2.started",
        "opencode-run-rss.pass.2.completed",
      ])
      expect(checkpoints.find((item) => item.step === "opencode-run-rss.fake-llm.ready")?.data).toEqual({
        port: 5123,
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("mcp-lsp-multiplier prepares workspace and MCP fixtures", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })

    try {
      await getWorkload("mcp-lsp-multiplier").prepare({
        ...createContext(root, repo),
        manifest: {
            ...createContext(root, repo).manifest,
          config: {
            ...defaultConfig(),
            workspace_count: 2,
            mcp_count: 2,
            mcp_tool_count: 7,
            mcp_tool_payload_kb: 3,
            mcp_child_heap_mb: 11,
          },
        },
      })

      expect(await Bun.file(join(repo, "workspace-000", "tsconfig.json")).exists()).toBe(true)
      expect(await Bun.file(join(repo, "workspace-001", "src", "index.ts")).exists()).toBe(true)
      expect(await Bun.file(join(repo, ".opencode", "opencode.json")).json()).toMatchObject({
        mcp: {
          "memory-harness-0": { type: "local" },
          "memory-harness-1": {
            type: "local",
            environment: {
              MEMORY_HARNESS_MCP_CHILD_HEAP_MB: "11",
              MEMORY_HARNESS_MCP_INDEX: "1",
              MEMORY_HARNESS_MCP_TOOL_COUNT: "7",
              MEMORY_HARNESS_MCP_TOOL_PAYLOAD_KB: "3",
            },
          },
        },
        lsp: {
          typescript: { disabled: true },
          "memory-harness-lsp": { extensions: [".ts"] },
        },
      })
      expect(await Bun.file(join(repo, ".opencode", "lsp-server.js")).exists()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("mcp-lsp-multiplier uses variant strategies instead of scattered variant predicates", () => {
    expect(Object.keys(mcpLspVariantPlans)).toEqual([
      "full",
      "server-idle",
      "mcp-status",
      "mcp-profile",
      "mcp-stubborn",
      "mcp-only",
      "workspace-bootstrap",
      "file-read",
      "lsp-status",
      "lsp-diagnostics",
      "lsp-diagnostics-cardinality",
    ])
    expect(mcpLspVariantPlans.full.operations).toEqual([
      "connect-mcp",
      "bootstrap-workspaces",
      "read-file",
      "read-lsp-status",
      "run-lsp-diagnostics",
      "disconnect-mcp",
    ])
    expect(mcpLspVariantPlans["mcp-profile"].operations).toEqual(["profile-mcp-cost"])
    expect(mcpLspVariantPlans["lsp-diagnostics-cardinality"]).toMatchObject({
      needs_lsp_cardinality_files: true,
      operations: ["bootstrap-workspaces", "run-lsp-diagnostics-cardinality"],
    })
  })

  test("acp-mcp-lifecycle compares retained control with fixed close cleanup", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []
    const workload = createAcpMcpLifecycleWorkload({
      createService: () => ({
        newSession: (input) =>
          Effect.sync(() => {
            operations.push(`new:${input.mcpServers.length}`)
            return { sessionId: `session-${operations.length}` }
          }),
        cancel: (input) =>
          Effect.sync(() => {
            operations.push(`cancel:${input.sessionId}`)
          }),
        closeSession: (input) =>
          Effect.sync(() => {
            operations.push(`close:${input.sessionId}`)
            return {}
          }),
      }),
    })

    await workload.execute({
      ...createContext("root", "repo"),
      addTarget: (target) => {
        targets.push(target.label)
      },
      sample: async (reason, options) => {
        samples.push(reason)
        sampleOptions.push(
          options
            ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
            : undefined,
        )
      },
      manifest: {
        ...createContext("root", "repo").manifest,
        config: { ...defaultConfig(), workload: "acp-mcp-lifecycle", mcp_count: 2, steps: 1, duration_ms: 0 },
      },
    })

    expect(targets).toEqual(["opencode-serve-acp-before-control", "opencode-serve-acp-after-close"])
    expect(operations).toEqual(["new:2", "cancel:session-1", "new:2", "close:session-3"])
    expect(samples).toEqual([
      "acp-mcp-lifecycle.before-control.server.started",
      "acp-mcp-lifecycle.before-control.session.ready",
      "acp-mcp-lifecycle.before-control.session.cancelled",
      "acp-mcp-lifecycle.after-close.server.started",
      "acp-mcp-lifecycle.after-close.session.ready",
      "acp-mcp-lifecycle.after-close.session.closed",
    ])
    expect(sampleOptions[5]).toEqual({
      memory: ["opencode-serve-acp-after-close"],
      resource: ["opencode-serve-acp-after-close"],
    })
  })

  test("acp-mcp-lifecycle repeats lifecycle steps and baselines only the final close", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []
    const workload = createAcpMcpLifecycleWorkload({
      createService: () => ({
        newSession: (input) =>
          Effect.sync(() => {
            operations.push(`new:${input.mcpServers.length}`)
            return { sessionId: `session-${operations.length}` }
          }),
        cancel: (input) =>
          Effect.sync(() => {
            operations.push(`cancel:${input.sessionId}`)
          }),
        closeSession: (input) =>
          Effect.sync(() => {
            operations.push(`close:${input.sessionId}`)
            return {}
          }),
      }),
    })

    await workload.execute({
      ...createContext("root", "repo"),
      sample: async (reason, options) => {
        samples.push(reason)
        sampleOptions.push(
          options
            ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
            : undefined,
        )
      },
      manifest: {
        ...createContext("root", "repo").manifest,
        config: {
          ...defaultConfig(),
          workload: "acp-mcp-lifecycle",
          mcp_count: 1,
          steps: 2,
          duration_ms: 0,
          slice_variants: ["after-close"],
        },
      },
    })

    expect(operations).toEqual(["new:1", "close:session-1", "new:1", "close:session-3"])
    expect(samples).toEqual([
      "acp-mcp-lifecycle.after-close.server.started",
      "acp-mcp-lifecycle.after-close.session.ready",
      "acp-mcp-lifecycle.after-close.session.closed",
      "acp-mcp-lifecycle.after-close.session.ready",
      "acp-mcp-lifecycle.after-close.session.closed",
    ])
    expect(sampleOptions[2]).toBeUndefined()
    expect(sampleOptions[4]).toEqual({
      memory: ["opencode-serve-acp-after-close"],
      resource: ["opencode-serve-acp-after-close"],
    })
  })

  test("acp-mcp-lifecycle baselines the final forced GC sample after close", async () => {
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []
    const workload = createAcpMcpLifecycleWorkload({
      createService: () => ({
        newSession: () => Effect.succeed({ sessionId: "session-1" }),
        cancel: () => Effect.void,
        closeSession: () => Effect.succeed({}),
      }),
    })

    await withFetch(
      async () => Response.json({}),
      async () => {
        await workload.execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/gc",
            }),
          },
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(
              options
                ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
                : undefined,
            )
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "acp-mcp-lifecycle",
              steps: 2,
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["after-close"],
            },
          },
        })
      },
    )

    expect(samples).toEqual([
      "acp-mcp-lifecycle.after-close.server.started",
      "acp-mcp-lifecycle.after-close.session.ready",
      "acp-mcp-lifecycle.after-close.session.closed",
      "acp-mcp-lifecycle.after-close.gc",
      "acp-mcp-lifecycle.after-close.session.ready",
      "acp-mcp-lifecycle.after-close.session.closed",
      "acp-mcp-lifecycle.after-close.gc",
    ])
    expect(sampleOptions[3]).toBeUndefined()
    expect(sampleOptions[6]).toEqual({
      memory: ["opencode-serve-acp-after-close"],
      resource: ["opencode-serve-acp-after-close"],
    })
  })

  test("acp-mcp-lifecycle stresses directory cache cardinality across ACP sessions", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const repo = join(root, "repo")
    const operations: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []
    const workload = createAcpMcpLifecycleWorkload({
      createService: () => ({
        newSession: (input) =>
          Effect.sync(() => {
            operations.push(`new:${input.cwd}:${input.mcpServers.length}`)
            return { sessionId: `session-${operations.length}` }
          }),
        cancel: () => Effect.void,
        closeSession: (input) =>
          Effect.sync(() => {
            operations.push(`close:${input.sessionId}`)
            return {}
          }),
      }),
    })

    try {
      await mkdir(repo, { recursive: true })
      await workload.prepare({
        ...createContext(root, repo),
        manifest: {
          ...createContext(root, repo).manifest,
          config: {
            ...defaultConfig(),
            workload: "acp-mcp-lifecycle",
            workspace_count: 3,
            slice_variants: ["directory-cache-cardinality"],
          },
        },
      })
      await workload.execute({
        ...createContext(root, repo),
        sample: async (reason, options) => {
          samples.push(reason)
          sampleOptions.push(
            options
              ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
              : undefined,
          )
        },
        manifest: {
          ...createContext(root, repo).manifest,
          config: {
            ...defaultConfig(),
            workload: "acp-mcp-lifecycle",
            workspace_count: 3,
            steps: 2,
            duration_ms: 0,
            slice_variants: ["directory-cache-cardinality"],
          },
        },
      })

      expect(operations.filter((operation) => operation.startsWith("new:"))).toHaveLength(6)
      expect(operations.filter((operation) => operation.endsWith(":0"))).toHaveLength(6)
      expect(operations).toContain(`new:${join(repo, "workspace-000")}:0`)
      expect(operations).toContain(`new:${join(repo, "workspace-002")}:0`)
      expect(samples).toEqual([
        "acp-mcp-lifecycle.directory-cache-cardinality.server.started",
        "acp-mcp-lifecycle.directory-cache-cardinality.pass.1",
        "acp-mcp-lifecycle.directory-cache-cardinality.pass.2",
      ])
      expect(sampleOptions[2]).toEqual({
        memory: ["opencode-serve-acp-directory-cache-cardinality"],
        resource: ["opencode-serve-acp-directory-cache-cardinality"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("acp-mcp-lifecycle rejects unknown diagnostic slices", async () => {
    await expect(
      createAcpMcpLifecycleWorkload().prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "acp-mcp-lifecycle", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown acp-mcp-lifecycle variant mystery-slice")
  })

  test("mcp-lsp-multiplier profiles MCP autoload cost and disconnect cleanup", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const checkpoints: Array<{ step: string; data?: unknown }> = []
    const baselines: Array<{ reason: string; memory?: string[]; resource?: string[] }> = []

    await withFetch(
      async (input, init) => {
        operations.push(`${init?.method ?? "GET"} ${readUrl(input)}`)
        return Response.json({})
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          checkpoint: async (step, data) => {
            checkpoints.push({ step, data })
          },
          sample: async (reason, options) => {
            samples.push(reason)
            baselines.push({
              reason,
              memory: options?.memory_baseline_labels,
              resource: options?.resource_baseline_labels,
            })
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              duration_ms: 0,
              mcp_count: 2,
              mcp_tool_count: 5,
              mcp_tool_payload_kb: 2,
              mcp_child_heap_mb: 8,
              slice_variants: ["mcp-profile"],
            },
          },
        })
      },
    )

    expect(operations).toEqual([
      "GET http://127.0.0.1:4096/mcp",
      "POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect",
      "POST http://127.0.0.1:4096/mcp/memory-harness-1/disconnect",
      "GET http://127.0.0.1:4096/mcp",
    ])
    expect(samples).toEqual([
      "mcp-lsp-multiplier.mcp-profile.server.started",
      "mcp-lsp-multiplier.mcp-profile.mcp.status.ready",
      "mcp-lsp-multiplier.mcp-profile.mcp.disconnected",
    ])
    expect(checkpoints.find((item) => item.step === "mcp-lsp-multiplier.mcp-profile.mcp.profile")?.data).toEqual({
      mcp_servers: 2,
      tool_count_per_server: 5,
      tool_payload_kb: 2,
      child_heap_mb_per_server: 8,
    })
    expect(baselines.find((item) => item.reason === "mcp-lsp-multiplier.mcp-profile.mcp.disconnected")).toEqual({
      reason: "mcp-lsp-multiplier.mcp-profile.mcp.disconnected",
      memory: ["opencode-serve-mcp-profile"],
      resource: ["opencode-serve-mcp-profile"],
    })
  })

  test("mcp-lsp-multiplier can stress stubborn MCP child cleanup", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const baselines: Array<{ reason: string; memory?: string[]; resource?: string[] }> = []

    await withFetch(
      async (input, init) => {
        operations.push(`${init?.method ?? "GET"} ${readUrl(input)}`)
        return Response.json({})
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          sample: async (reason, options) => {
            samples.push(reason)
            baselines.push({
              reason,
              memory: options?.memory_baseline_labels,
              resource: options?.resource_baseline_labels,
            })
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              duration_ms: 0,
              mcp_count: 1,
              slice_variants: ["mcp-stubborn"],
            },
          },
        })
      },
    )

    expect(operations).toEqual([
      "POST http://127.0.0.1:4096/mcp/memory-harness-0/connect",
      "GET http://127.0.0.1:4096/mcp",
      "POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect",
      "GET http://127.0.0.1:4096/mcp",
    ])
    expect(samples).toEqual([
      "mcp-lsp-multiplier.mcp-stubborn.server.started",
      "mcp-lsp-multiplier.mcp-stubborn.mcp.ready",
      "mcp-lsp-multiplier.mcp-stubborn.mcp.disconnected",
    ])
    expect(baselines.at(-1)).toEqual({
      reason: "mcp-lsp-multiplier.mcp-stubborn.mcp.disconnected",
      memory: ["opencode-serve-mcp-stubborn"],
      resource: ["opencode-serve-mcp-stubborn"],
    })
  })

  test("mcp-lsp-multiplier runs high-cardinality LSP diagnostics slices", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const runs: string[] = []
    await withFetch(
      async (input, init) => {
        operations.push(`${init?.method ?? "GET"} ${readUrl(input)}`)
        return Response.json([])
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workspace_count: 2,
              file_count: 3,
              steps: 2,
              duration_ms: 0,
              slice_variants: ["lsp-diagnostics-cardinality"],
            },
          },
          process_runner: createRecordingProcessRunner(runs, operations),
        })
      },
    )

    expect(operations.filter((operation) => operation === "GET http://127.0.0.1:4096/lsp")).toHaveLength(4)
    expect(runs.filter((run) => run.includes("debug lsp diagnostics"))).toHaveLength(4)
    expect(runs.some((run) => run.includes(join("repo", "workspace-001", "src", "generated-001.ts")))).toBe(true)
    expect(samples).toEqual([
      "mcp-lsp-multiplier.lsp-diagnostics-cardinality.server.started",
      "mcp-lsp-multiplier.lsp-diagnostics-cardinality.workspace.bootstrap.ready",
      "mcp-lsp-multiplier.lsp-diagnostics-cardinality.pass.1",
      "mcp-lsp-multiplier.lsp-diagnostics-cardinality.pass.2",
    ])
  })

  test("mcp-lsp-multiplier connects MCP servers and touches LSP workspaces", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const runs: string[] = []
    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url}`)
        return Response.json(url.endsWith("/mcp") ? { "memory-harness-0": { status: "connected" } } : [])
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: { ...defaultConfig(), workspace_count: 2, mcp_count: 2, duration_ms: 0 },
          },
          process_runner: createRecordingProcessRunner(runs, operations),
        })
      },
    )

    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-0/connect")
    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-1/connect")
    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect")
    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-1/disconnect")
    expect(operations).toContain("GET http://127.0.0.1:4096/mcp")
    expect(operations).toContain("GET http://127.0.0.1:4096/lsp")
    expect(runs.filter((run) => run.includes("debug lsp diagnostics"))).toHaveLength(2)
    expect(runs.every((run) => !run.includes("./src/index.ts"))).toBe(true)
    expect(lastIndex(operations, "POST http://127.0.0.1:4096/session")).toBeLessThan(
      firstIndex(operations, "GET http://127.0.0.1:4096/file/content"),
    )
    expect(lastIndex(operations, "GET http://127.0.0.1:4096/file/content")).toBeLessThan(
      firstIndex(operations, "GET http://127.0.0.1:4096/lsp"),
    )
    expect(lastIndex(operations, "GET http://127.0.0.1:4096/lsp")).toBeLessThan(firstIndex(operations, "RUN"))
    expect(lastIndex(operations, "RUN")).toBeLessThan(
      firstIndex(operations, "POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect"),
    )
    expect(samples).toEqual([
      "mcp-lsp-multiplier.server.started",
      "mcp-lsp-multiplier.mcp.ready",
      "mcp-lsp-multiplier.workspace.bootstrap.ready",
      "mcp-lsp-multiplier.file.read.ready",
      "mcp-lsp-multiplier.lsp.status.ready",
      "mcp-lsp-multiplier.lsp.diagnostics.ready",
      "mcp-lsp-multiplier.mcp.disconnected",
    ])
  })

  test("mcp-lsp-multiplier can force GC after disconnecting MCP servers", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const baselines: Array<{ reason: string; memory?: string[]; resource?: string[] }> = []
    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url}`)
        return Response.json(url.endsWith("/mcp") ? {} : true)
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          sample: async (reason, options) => {
            samples.push(reason)
            baselines.push({
              reason,
              memory: options?.memory_baseline_labels,
              resource: options?.resource_baseline_labels,
            })
          },
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workspace_count: 0,
              mcp_count: 1,
              duration_ms: 0,
              force_gc: true,
            },
          },
        })
      },
    )

    expect(lastIndex(operations, "POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect")).toBeLessThan(
      firstIndex(operations, "POST http://127.0.0.1:4096/__memory-harness/gc"),
    )
    expect(samples).toContain("mcp-lsp-multiplier.mcp.disconnected")
    expect(samples).toContain("mcp-lsp-multiplier.gc")
    expect(baselines.find((item) => item.reason === "mcp-lsp-multiplier.gc")).toEqual({
      reason: "mcp-lsp-multiplier.gc",
      memory: ["opencode-serve"],
      resource: ["opencode-serve"],
    })
  })

  test("mcp-lsp-multiplier can isolate selected diagnostic slices", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []
    const runs: string[] = []
    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url}`)
        return Response.json(url.endsWith("/mcp") ? {} : [])
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          addTarget: (target) => {
            targets.push(target.label)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workspace_count: 2,
              mcp_count: 2,
              duration_ms: 0,
              slice_variants: ["mcp-only", "lsp-status"],
            },
          },
          process_runner: createRecordingProcessRunner(runs, operations),
        })
      },
    )

    expect(targets).toEqual(["opencode-serve-mcp-only", "opencode-serve-lsp-status"])
    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-0/connect")
    expect(operations).toContain("POST http://127.0.0.1:4096/mcp/memory-harness-0/disconnect")
    expect(operations.filter((operation) => operation === "GET http://127.0.0.1:4096/lsp")).toHaveLength(2)
    expect(operations.filter((operation) => operation === "RUN")).toHaveLength(0)
    expect(samples).toEqual([
      "mcp-lsp-multiplier.mcp-only.server.started",
      "mcp-lsp-multiplier.mcp-only.mcp.ready",
      "mcp-lsp-multiplier.mcp-only.mcp.disconnected",
      "mcp-lsp-multiplier.lsp-status.server.started",
      "mcp-lsp-multiplier.lsp-status.workspace.bootstrap.ready",
      "mcp-lsp-multiplier.lsp-status.lsp.status.ready",
    ])
  })

  test("mcp-lsp-multiplier can isolate idle server and MCP status warmup", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const baselines: Array<{ reason: string; memory?: string[]; resource?: string[] }> = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        operations.push(`${init?.method ?? "GET"} ${readUrl(input)}`)
        return Response.json({})
      },
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason, options) => {
            samples.push(reason)
            baselines.push({
              reason,
              memory: options?.memory_baseline_labels,
              resource: options?.resource_baseline_labels,
            })
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              duration_ms: 0,
              mcp_count: 3,
              slice_variants: ["server-idle", "mcp-status"],
            },
          },
        })
      },
    )

    expect(targets).toEqual(["opencode-serve-server-idle", "opencode-serve-mcp-status"])
    expect(operations).toEqual(["GET http://127.0.0.1:4096/mcp"])
    expect(samples).toEqual([
      "mcp-lsp-multiplier.server-idle.server.started",
      "mcp-lsp-multiplier.mcp-status.server.started",
      "mcp-lsp-multiplier.mcp-status.mcp.status.ready",
    ])
    expect(baselines.find((item) => item.reason === "mcp-lsp-multiplier.mcp-status.mcp.status.ready")).toEqual({
      reason: "mcp-lsp-multiplier.mcp-status.mcp.status.ready",
      memory: ["opencode-serve-mcp-status"],
      resource: ["opencode-serve-mcp-status"],
    })
  })

  test("mcp-lsp-multiplier records one MCP status warmup baseline when GC is forced", async () => {
    const baselines: Array<{ reason: string; memory?: string[]; resource?: string[] }> = []

    await withFetch(
      async () => Response.json({}),
      async () => {
        await getWorkload("mcp-lsp-multiplier").execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          sample: async (reason, options) => {
            baselines.push({
              reason,
              memory: options?.memory_baseline_labels,
              resource: options?.resource_baseline_labels,
            })
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["mcp-status"],
            },
          },
        })
      },
    )

    expect(baselines.filter((item) => item.memory?.includes("opencode-serve-mcp-status"))).toEqual([
      {
        reason: "mcp-lsp-multiplier.mcp-status.gc",
        memory: ["opencode-serve-mcp-status"],
        resource: ["opencode-serve-mcp-status"],
      },
    ])
  })

  test("mcp-lsp-multiplier rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("mcp-lsp-multiplier").execute({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), duration_ms: 0, slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown mcp-lsp-multiplier variant mystery-slice")
  })

  test("file-read-repeat isolates repeated file content reads across workspaces", async () => {
    const operations: string[] = []
    const samples: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url} ${readHeader(init?.headers, "x-opencode-directory")}`)
        return Response.json({ type: "text", content: "hello" })
      },
      async () => {
        await getWorkload("file-read-repeat").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "file-read-repeat",
              workspace_count: 2,
              file_count: 3,
              steps: 2,
              duration_ms: 0,
            },
          },
        })
      },
    )

    expect(operations).toEqual([
      `GET http://127.0.0.1:4096/file/content?path=src/file-000.ts ${join("repo", "workspace-000")}`,
      `GET http://127.0.0.1:4096/file/content?path=src/file-000.ts ${join("repo", "workspace-001")}`,
      `GET http://127.0.0.1:4096/file/content?path=src/file-001.ts ${join("repo", "workspace-000")}`,
      `GET http://127.0.0.1:4096/file/content?path=src/file-001.ts ${join("repo", "workspace-001")}`,
    ])
    expect(samples).toEqual(["file-read-repeat.server.started", "file-read-repeat.pass.1", "file-read-repeat.pass.2"])
  })

  test("file-read-repeat prepares typecheckable stress files", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const repo = join(root, "repo")

    try {
      await getWorkload("file-read-repeat").prepare({
        ...createContext(root, repo),
        manifest: {
          ...createContext(root, repo).manifest,
          config: {
            ...defaultConfig(),
            workload: "file-read-repeat",
            workspace_count: 1,
            file_count: 1,
            file_size_kb: 2,
          },
        },
      })

      expect(
        createProgram([join(repo, "workspace-000", "src", "file-000.ts")], {
          module: ModuleKind.ESNext,
          noEmit: true,
          skipLibCheck: true,
          target: ScriptTarget.ESNext,
          types: [],
        })
          .getSemanticDiagnostics()
          .map((diagnostic) => flattenDiagnosticMessageText(diagnostic.messageText, "\n")),
      ).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("file-status-repeat isolates workspace routing without file reads", async () => {
    const operations: string[] = []
    const samples: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url} ${readHeader(init?.headers, "x-opencode-directory")}`)
        return Response.json([])
      },
      async () => {
        await getWorkload("file-status-repeat").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "file-status-repeat",
              workspace_count: 2,
              steps: 2,
              duration_ms: 0,
            },
          },
        })
      },
    )

    expect(operations).toEqual([
      `GET http://127.0.0.1:4096/file/status ${join("repo", "workspace-000")}`,
      `GET http://127.0.0.1:4096/file/status ${join("repo", "workspace-001")}`,
      `GET http://127.0.0.1:4096/file/status ${join("repo", "workspace-000")}`,
      `GET http://127.0.0.1:4096/file/status ${join("repo", "workspace-001")}`,
    ])
    expect(samples).toEqual([
      "file-status-repeat.server.started",
      "file-status-repeat.pass.1",
      "file-status-repeat.pass.2",
    ])
  })

  test("file-route-slices isolates adjacent file API routes", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input) => {
        const url = readUrl(input)
        operations.push(`GET ${url}`)
        if (url.includes("/find?")) return Response.json([{ line_number: 1 }])
        if (url.includes("/file/status")) return Response.json([])
        return Response.json(["src/file-000.ts"])
      },
      async () => {
        await getWorkload("file-route-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "file-route-slices",
              workspace_count: 1,
              file_count: 1,
              steps: 1,
              duration_ms: 0,
            },
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-file-list",
      "opencode-serve-find-file",
      "opencode-serve-find-text",
      "opencode-serve-file-status",
    ])
    expect(operations).toContain("GET http://127.0.0.1:4096/file?path=src")
    expect(operations).toContain("GET http://127.0.0.1:4096/find/file?query=file&type=file&limit=20")
    expect(operations).toContain("GET http://127.0.0.1:4096/find?pattern=workspace")
    expect(operations).toContain("GET http://127.0.0.1:4096/file/status")
    expect(samples).toContain("file-route-slices.file-list.server.started")
    expect(samples).toContain("file-route-slices.file-list.pass.1")
  })

  test("metadata-route-slices isolates location-scoped metadata routes and disposes instances", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        operations.push(`${init?.method ?? "GET"} ${readUrl(input)} ${readHeader(init?.headers, "x-opencode-directory")}`)
        return Response.json([])
      },
      async () => {
        await getWorkload("metadata-route-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "metadata-route-slices",
              workspace_count: 2,
              steps: 2,
              duration_ms: 0,
              slice_variants: ["agent", "experimental-tool", "experimental-resource"],
            },
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-metadata-agent",
      "opencode-serve-metadata-experimental-tool",
      "opencode-serve-metadata-experimental-resource",
    ])
    expect(operations).toContain(`GET http://127.0.0.1:4096/agent ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`GET http://127.0.0.1:4096/agent ${join("repo", "workspace-001")}`)
    expect(operations).toContain(
      `GET http://127.0.0.1:4096/experimental/tool?provider=test&model=test-model ${join("repo", "workspace-000")}`,
    )
    expect(operations).toContain(
      `GET http://127.0.0.1:4096/experimental/resource ${join("repo", "workspace-001")}`,
    )
    expect(operations).toContain(`POST http://127.0.0.1:4096/instance/dispose ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/instance/dispose ${join("repo", "workspace-001")}`)
    expect(samples).toEqual([
      "metadata-route-slices.agent.server.started",
      "metadata-route-slices.agent.pass.1",
      "metadata-route-slices.agent.pass.2",
      "metadata-route-slices.agent.disposed",
      "metadata-route-slices.experimental-tool.server.started",
      "metadata-route-slices.experimental-tool.pass.1",
      "metadata-route-slices.experimental-tool.pass.2",
      "metadata-route-slices.experimental-tool.disposed",
      "metadata-route-slices.experimental-resource.server.started",
      "metadata-route-slices.experimental-resource.pass.1",
      "metadata-route-slices.experimental-resource.pass.2",
      "metadata-route-slices.experimental-resource.disposed",
    ])
  })

  test("metadata-route-slices can force GC after instance disposal", async () => {
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []

    await withFetch(
      async () => Response.json({}),
      async () => {
        await getWorkload("metadata-route-slices").execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(
              options
                ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
                : undefined,
            )
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "metadata-route-slices",
              workspace_count: 1,
              steps: 1,
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["command"],
            },
          },
        })
      },
    )

    expect(samples).toEqual([
      "metadata-route-slices.command.server.started",
      "metadata-route-slices.command.pass.1",
      "metadata-route-slices.command.disposed",
      "metadata-route-slices.command.gc",
    ])
    expect(sampleOptions[3]).toEqual({
      memory: ["opencode-serve-metadata-command"],
      resource: ["opencode-serve-metadata-command"],
    })
  })

  test("metadata-route-slices rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("metadata-route-slices").prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "metadata-route-slices", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown metadata-route-slices variant mystery-slice")
  })

  test("pty-lifecycle exercises PTY list, create/remove, and dispose phases", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url} ${readHeader(init?.headers, "x-opencode-directory")}`)
        if (init?.method === "POST" && url.endsWith("/pty")) return Response.json({ id: "pty-test" })
        if (url.endsWith("/pty/pty-test")) return Response.json({ id: "pty-test" })
        return Response.json([])
      },
      async () => {
        await getWorkload("pty-lifecycle").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "pty-lifecycle",
              workspace_count: 2,
              steps: 1,
              duration_ms: 0,
              slice_variants: ["pty-list", "pty-create-remove", "pty-dispose"],
            },
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-pty-pty-list",
      "opencode-serve-pty-pty-create-remove",
      "opencode-serve-pty-pty-dispose",
    ])
    expect(operations).toContain(`GET http://127.0.0.1:4096/pty ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/pty ${join("repo", "workspace-001")}`)
    expect(operations).toContain(`GET http://127.0.0.1:4096/pty/pty-test ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`DELETE http://127.0.0.1:4096/pty/pty-test ${join("repo", "workspace-001")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/instance/dispose ${join("repo", "workspace-000")}`)
    expect(samples).toEqual([
      "pty-lifecycle.pty-list.server.started",
      "pty-lifecycle.pty-list.pass.1",
      "pty-lifecycle.pty-list.disposed",
      "pty-lifecycle.pty-create-remove.server.started",
      "pty-lifecycle.pty-create-remove.pass.1",
      "pty-lifecycle.pty-create-remove.disposed",
      "pty-lifecycle.pty-dispose.server.started",
      "pty-lifecycle.pty-dispose.pass.1",
      "pty-lifecycle.pty-dispose.disposed",
    ])
  })

  test("pty-lifecycle can force GC after PTY disposal", async () => {
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []

    await withFetch(
      async () => Response.json([]),
      async () => {
        await getWorkload("pty-lifecycle").execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(
              options
                ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
                : undefined,
            )
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "pty-lifecycle",
              workspace_count: 1,
              steps: 1,
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["pty-list"],
            },
          },
        })
      },
    )

    expect(samples).toEqual([
      "pty-lifecycle.pty-list.server.started",
      "pty-lifecycle.pty-list.pass.1",
      "pty-lifecycle.pty-list.disposed",
      "pty-lifecycle.pty-list.gc",
    ])
    expect(sampleOptions[3]).toEqual({
      memory: ["opencode-serve-pty-pty-list"],
      resource: ["opencode-serve-pty-pty-list"],
    })
  })

  test("pty-lifecycle exercises websocket abrupt-close and proxy churn variants", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const sockets: string[] = []
    const originalWebSocket = globalThis.WebSocket
    class FakeWebSocket {
      onopen: (() => void) | undefined
      onerror: ((event: Event) => void) | undefined
      onclose: (() => void) | undefined
      constructor(readonly url: string) {
        sockets.push(url)
        queueMicrotask(() => this.onopen?.())
      }
      close() {
        this.onclose?.()
      }
    }

    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
    try {
      await withFetch(
        async (input, init) => {
          const url = readUrl(input)
          operations.push(`${init?.method ?? "GET"} ${url}`)
          if (init?.method === "POST" && url.endsWith("/pty")) return Response.json({ id: `pty-${operations.length}` })
          return Response.json({})
        },
        async () => {
          await getWorkload("pty-lifecycle").execute({
            ...createContext("root", "repo"),
            sample: async (reason) => {
              samples.push(reason)
            },
            manifest: {
              ...createContext("root", "repo").manifest,
              config: {
                ...defaultConfig(),
                workload: "pty-lifecycle",
                workspace_count: 1,
                steps: 1,
                stalled_clients: 2,
                duration_ms: 0,
                slice_variants: ["pty-websocket-abrupt-close", "pty-proxy-churn"],
              },
            },
          })
        },
      )
    } finally {
      globalThis.WebSocket = originalWebSocket
    }

    expect(operations.filter((operation) => operation === "POST http://127.0.0.1:4096/pty")).toHaveLength(2)
    expect(sockets).toEqual([
      "ws://127.0.0.1:4096/pty/pty-1/connect?directory=repo%5Cworkspace-000",
      "ws://127.0.0.1:4096/pty/pty-3/connect?directory=repo%5Cworkspace-000",
      "ws://127.0.0.1:4096/pty/pty-3/connect?directory=repo%5Cworkspace-000",
    ])
    expect(samples).toEqual([
      "pty-lifecycle.pty-websocket-abrupt-close.server.started",
      "pty-lifecycle.pty-websocket-abrupt-close.pass.1",
      "pty-lifecycle.pty-websocket-abrupt-close.disposed",
      "pty-lifecycle.pty-proxy-churn.server.started",
      "pty-lifecycle.pty-proxy-churn.pass.1",
      "pty-lifecycle.pty-proxy-churn.disposed",
    ])
  })

  test("pty-lifecycle rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("pty-lifecycle").prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "pty-lifecycle", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown pty-lifecycle variant mystery-slice")
  })

  test("sync-event-slices exercises replay, history, SSE backlog, and fanout close phases", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url} ${readHeader(init?.headers, "x-opencode-directory")}`)
        if (url.endsWith("/event")) return Response.json({ connected: true })
        if (url.endsWith("/sync/replay")) return Response.json({ sessionID: "ses_test" })
        if (url.endsWith("/sync/history")) return Response.json([{ id: "evt_test" }])
        if (url.endsWith("/session")) return Response.json({ id: "ses_test" })
        return Response.json({})
      },
      async () => {
        await getWorkload("sync-event-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "sync-event-slices",
              workspace_count: 1,
              file_count: 3,
              stalled_clients: 2,
              steps: 1,
              duration_ms: 0,
              slice_variants: ["sync-replay-discard", "sync-history-json", "sse-backlog", "sse-fanout-close"],
            },
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-sync-replay-discard",
      "opencode-serve-sync-history-json",
      "opencode-serve-sse-backlog",
      "opencode-serve-sse-fanout-close",
    ])
    expect(operations).toContain(`POST http://127.0.0.1:4096/sync/replay ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/sync/history ${join("repo", "workspace-000")}`)
    expect(operations.filter((operation) => operation.includes("GET http://127.0.0.1:4096/event"))).toHaveLength(4)
    expect(operations).toContain(`POST http://127.0.0.1:4096/session ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/instance/dispose ${join("repo", "workspace-000")}`)
    expect(samples).toContain("sync-event-slices.sync-history-json.pass.1")
    expect(samples).toContain("sync-event-slices.sse-backlog.clients.opened")
    expect(samples).toContain("sync-event-slices.sse-backlog.clients.aborted")
    expect(samples).toContain("sync-event-slices.sse-fanout-close.disposed")
  })

  test("sync-event-slices covers global SSE fanout and close", async () => {
    const operations: string[] = []
    const samples: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url}`)
        return Response.json({})
      },
      async () => {
        await getWorkload("sync-event-slices").execute({
          ...createContext("root", "repo"),
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "sync-event-slices",
              workspace_count: 1,
              file_count: 3,
              file_size_kb: 3,
              stalled_clients: 2,
              steps: 1,
              duration_ms: 0,
              slice_variants: ["global-sse-fanout-close"],
            },
          },
        })
      },
    )

    expect(operations.filter((operation) => operation === "GET http://127.0.0.1:4096/global/event")).toHaveLength(2)
    expect(operations).toContain(
      "POST http://127.0.0.1:4096/__memory-harness/global-event?token=test&count=3&size_bytes=3072",
    )
    expect(samples).toContain("sync-event-slices.global-sse-fanout-close.clients.opened")
    expect(samples).toContain("sync-event-slices.global-sse-fanout-close.clients.aborted")
  })

  test("sync-event-slices can force GC after SSE clients close", async () => {
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []

    await withFetch(
      async () => Response.json({}),
      async () => {
        await getWorkload("sync-event-slices").execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(
              options
                ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
                : undefined,
            )
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "sync-event-slices",
              workspace_count: 1,
              stalled_clients: 1,
              steps: 1,
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["sse-backlog"],
            },
          },
        })
      },
    )

    expect(samples).toEqual([
      "sync-event-slices.sse-backlog.server.started",
      "sync-event-slices.sse-backlog.clients.opened",
      "sync-event-slices.sse-backlog.pass.1",
      "sync-event-slices.sse-backlog.before-abort",
      "sync-event-slices.sse-backlog.clients.aborted",
      "sync-event-slices.sse-backlog.gc",
    ])
    expect(sampleOptions[5]).toEqual({
      memory: ["opencode-serve-sse-backlog"],
      resource: ["opencode-serve-sse-backlog"],
    })
  })

  test("sync-event-slices rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("sync-event-slices").prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "sync-event-slices", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown sync-event-slices variant mystery-slice")
  })

  test("session-location-slices exercises session read and no-reply prompt admission routes", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url} ${readHeader(init?.headers, "x-opencode-directory")}`)
        if (init?.method === "POST" && url.endsWith("/session")) return Response.json({ id: "ses_test" })
        if (url.includes("/session/ses_test/message")) return Response.json({ info: { id: "msg_test" }, parts: [] })
        if (url.includes("/session/ses_test")) return Response.json({ id: "ses_test" })
        return Response.json([])
      },
      async () => {
        await getWorkload("session-location-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "session-location-slices",
              workspace_count: 1,
              steps: 1,
              duration_ms: 0,
              slice_variants: ["session-create-read", "prompt-no-reply", "prompt-async-no-reply"],
            },
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-session-session-create-read",
      "opencode-serve-session-prompt-no-reply",
      "opencode-serve-session-prompt-async-no-reply",
    ])
    expect(operations).toContain(`POST http://127.0.0.1:4096/session ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`GET http://127.0.0.1:4096/session/ses_test ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`GET http://127.0.0.1:4096/session/ses_test/message ${join("repo", "workspace-000")}`)
    expect(operations).toContain(`POST http://127.0.0.1:4096/session/ses_test/message ${join("repo", "workspace-000")}`)
    expect(operations).toContain(
      `POST http://127.0.0.1:4096/session/ses_test/prompt_async ${join("repo", "workspace-000")}`,
    )
    expect(samples).toContain("session-location-slices.session-create-read.pass.1")
    expect(samples).toContain("session-location-slices.prompt-no-reply.disposed")
    expect(samples).toContain("session-location-slices.prompt-async-no-reply.disposed")
  })

  test("session-location-slices can force GC after session disposal", async () => {
    const samples: string[] = []
    const sampleOptions: Array<{ memory?: string[]; resource?: string[] } | undefined> = []

    await withFetch(
      async () => Response.json([]),
      async () => {
        await getWorkload("session-location-slices").execute({
          ...createContext("root", "repo"),
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(
              options
                ? { memory: options.memory_baseline_labels, resource: options.resource_baseline_labels }
                : undefined,
            )
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "session-location-slices",
              workspace_count: 1,
              steps: 1,
              duration_ms: 0,
              force_gc: true,
              slice_variants: ["session-list"],
            },
          },
        })
      },
    )

    expect(samples).toEqual([
      "session-location-slices.session-list.server.started",
      "session-location-slices.session-list.pass.1",
      "session-location-slices.session-list.disposed",
      "session-location-slices.session-list.gc",
    ])
    expect(sampleOptions[3]).toEqual({
      memory: ["opencode-serve-session-session-list"],
      resource: ["opencode-serve-session-session-list"],
    })
  })

  test("session-location-slices rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("session-location-slices").prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "session-location-slices", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown session-location-slices variant mystery-slice")
  })

  test("file-content-slices runs isolated probe variants with optional GC", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        operations.push(`${init?.method ?? "GET"} ${url}`)
        if (url.includes("/__memory-harness/gc")) return Response.json({ ok: true })
        if (url.includes("synthetic-text") || url.includes("file-text")) return new Response("hello")
        return Response.json({ type: "text", content: "hello" })
      },
      async () => {
        await getWorkload("file-content-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "file-content-slices",
              workspace_count: 1,
              file_count: 1,
              file_size_kb: 1,
              steps: 1,
              duration_ms: 0,
              force_gc: true,
            },
          },
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              file_probe_url: "http://127.0.0.1:4096/__memory-harness/file-content?token=test",
              typed_file_probe_url: "http://127.0.0.1:4096/__memory-harness/file-content-typed?token=test",
              typed_raw_file_probe_url: "http://127.0.0.1:4096/__memory-harness/file-content-typed-raw?token=test",
              production_file_probe_url:
                "http://127.0.0.1:4096/__memory-harness/file-content-production?token=test",
              production_raw_file_probe_url:
                "http://127.0.0.1:4096/__memory-harness/file-content-production-raw?token=test",
              gc_url: "http://127.0.0.1:4096/__memory-harness/gc?token=test",
            }),
          },
        })
      },
    )

    expect(targets).toEqual([
      "opencode-serve-read-discard",
      "opencode-serve-decode-discard",
      "opencode-serve-filesystem-discard",
      "opencode-serve-filesystem-json",
      "opencode-serve-synthetic-json",
      "opencode-serve-synthetic-text",
      "opencode-serve-file-json",
      "opencode-serve-file-text",
      "opencode-serve-typed-synthetic-json",
      "opencode-serve-typed-file-json",
      "opencode-serve-typed-filesystem-json",
      "opencode-serve-typed-raw-file-json",
      "opencode-serve-production-context-json",
      "opencode-serve-production-filesystem-discard",
      "opencode-serve-production-json-typed",
      "opencode-serve-production-json-raw",
      "opencode-serve-production-new-filesystem-discard",
      "opencode-serve-production-new-json-typed",
      "opencode-serve-production-new-json-raw",
      "opencode-serve-production-json",
    ])
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content?token=test&variant=read-discard&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content?token=test&variant=synthetic-text&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content?token=test&variant=file-json&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-typed?token=test&variant=typed-synthetic-json&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-typed-raw?token=test&variant=typed-raw-file-json&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-production?token=test&variant=production-filesystem-discard&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-production-raw?token=test&variant=production-json-raw&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-production?token=test&variant=production-new-filesystem-discard&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-production?token=test&variant=production-new-json-typed&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain(
      "GET http://127.0.0.1:4096/__memory-harness/file-content-production-raw?token=test&variant=production-new-json-raw&path=src%2Ffile-000.ts&size_bytes=1024",
    )
    expect(operations).toContain("GET http://127.0.0.1:4096/file/content?path=src/file-000.ts")
    expect(operations.filter((operation) => operation.includes("/__memory-harness/gc"))).toHaveLength(20)
    expect(samples).toContain("file-content-slices.read-discard.server.started")
    expect(samples).toContain("file-content-slices.read-discard.pass.1")
    expect(samples).toContain("file-content-slices.read-discard.gc")
    expect(samples).toContain("file-content-slices.production-json.gc")
  }, 15_000)

  test("file-content-slices can focus selected variants and reduce forced step samples", async () => {
    const operations: string[] = []
    const samples: string[] = []
    const targets: string[] = []

    await withFetch(
      async (input) => {
        operations.push(`GET ${readUrl(input)}`)
        return Response.json({ type: "text", content: "hello" })
      },
      async () => {
        await getWorkload("file-content-slices").execute({
          ...createContext("root", "repo"),
          addTarget: (target) => {
            targets.push(target.label)
          },
          sample: async (reason) => {
            samples.push(reason)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: {
              ...defaultConfig(),
              workload: "file-content-slices",
              workspace_count: 1,
              file_count: 4,
              steps: 5,
              sample_every_steps: 2,
              slice_variants: ["production-new-json-typed", "production-json"],
              duration_ms: 0,
            },
          },
          opencode: {
            startServe: async () => ({
              ...createNoopProcessRunner().start("opencode", []),
              production_file_probe_url:
                "http://127.0.0.1:4096/__memory-harness/file-content-production?token=test",
            }),
          },
        })
      },
    )

    expect(targets).toEqual(["opencode-serve-production-new-json-typed", "opencode-serve-production-json"])
    expect(operations).toHaveLength(10)
    expect(samples).toEqual([
      "file-content-slices.production-new-json-typed.server.started",
      "file-content-slices.production-new-json-typed.pass.2",
      "file-content-slices.production-new-json-typed.pass.4",
      "file-content-slices.production-new-json-typed.pass.5",
      "file-content-slices.production-json.server.started",
      "file-content-slices.production-json.pass.2",
      "file-content-slices.production-json.pass.4",
      "file-content-slices.production-json.pass.5",
    ])
  })

  test("file-content-slices rejects unknown diagnostic slices", async () => {
    await expect(
      getWorkload("file-content-slices").prepare({
        ...createContext("root", "repo"),
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), workload: "file-content-slices", slice_variants: ["mystery-slice"] },
        },
      }),
    ).rejects.toThrow("unknown file-content-slices variant mystery-slice")
  })

  test("desktop-webkit skips when no desktop command or repo-local desktop package is available", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const steps: string[] = []

    try {
      await getWorkload("desktop-webkit").execute({
        ...createContext(root, root),
        manifest: { ...createContext(root, root).manifest, cwd: root },
        checkpoint: async (step, data) => {
          steps.push(`${step} ${JSON.stringify(data)}`)
        },
      })

      expect(steps).toEqual([expect.stringContaining("desktop-webkit.skipped")])
      expect(steps[0]).toContain("desktop command not configured")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("desktop-webkit auto-launches the repo-local desktop dev wrapper", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const desktop = join(root, "packages", "desktop")
    const starts: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<Parameters<WorkloadContext["sample"]>[1]> = []
    const targets: string[] = []
    const envs: Array<Record<string, string> | undefined> = []
    const runs: string[] = []

    try {
      await mkdir(desktop, { recursive: true })
      await Bun.write(join(root, "package.json"), JSON.stringify({ scripts: { "dev:desktop": "bun --cwd packages/desktop dev" } }))
      await Bun.write(join(desktop, "package.json"), JSON.stringify({ scripts: { dev: "electron-vite dev" } }))
      await getWorkload("desktop-webkit").execute({
        ...createContext(root, root),
        addTarget: (target) => {
          targets.push(target.label)
        },
        sample: async (reason, options) => {
          samples.push(reason)
          sampleOptions.push(options)
        },
        manifest: {
          ...createContext(root, root).manifest,
          cwd: join(root, "packages", "opencode"),
          output_dir: root,
          config: { ...defaultConfig(), workload: "desktop-webkit", duration_ms: 0 },
        },
        process_runner: {
          ...createNoopProcessRunner(),
          run: async (command, args, options) => {
            runs.push([options?.cwd ?? "", command, ...args].join(" "))
            return { command, args, exit_code: 0, stdout: "", stderr: "" }
          },
          start: (command, args, options) => {
            starts.push([options?.cwd ?? "", command, ...args].join(" "))
            envs.push(options?.env)
            return createNoopProcessRunner().start(command, args)
          },
        },
      })

      expect(runs).toEqual([`${desktop} bun ./scripts/predev.ts`])
      expect(starts).toEqual([
        `${desktop} node ${join(desktop, "node_modules", "electron-vite", "bin", "electron-vite.js")} dev`,
      ])
      expect(envs[0]).toMatchObject({
        OPENCODE_MEMORY_HARNESS: "1",
        OPENCODE_TEST_ONBOARDING: "1",
        OPENCODE_PORT: "4096",
      })
      expect(targets).toEqual(["desktop-webkit"])
      expect(samples).toEqual([
        "desktop-webkit.started",
        "desktop-webkit.warmup.complete",
        "desktop-webkit.soak.complete",
      ])
      expect(sampleOptions[1]).toEqual({
        memory_baseline_labels: ["desktop-webkit"],
        resource_baseline_labels: ["desktop-webkit"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("desktop-webkit prefers an explicit desktop command", async () => {
    const starts: string[] = []
    const runs: string[] = []

    await getWorkload("desktop-webkit").execute({
      ...createContext("root", "repo"),
      manifest: {
        ...createContext("root", "repo").manifest,
        config: {
          ...defaultConfig(),
          workload: "desktop-webkit",
          desktop_command: "custom-desktop",
          desktop_args: ["--smoke"],
          duration_ms: 0,
        },
      },
      process_runner: {
        ...createNoopProcessRunner(),
        run: async (command, args, options) => {
          runs.push([options?.cwd ?? "", command, ...args].join(" "))
          return { command, args, exit_code: 0, stdout: "", stderr: "" }
        },
        start: (command, args, options) => {
          starts.push([options?.cwd ?? "", command, ...args].join(" "))
          return createNoopProcessRunner().start(command, args)
        },
      },
    })

    expect(runs).toEqual([])
    expect(starts).toEqual(["repo custom-desktop --smoke"])
  })

  test("electron-pressure runs the generic desktop pressure loop", async () => {
    const starts: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<Parameters<WorkloadContext["sample"]>[1]> = []
    const targets: string[] = []
    const envs: Array<Record<string, string> | undefined> = []
    const inheritEnvs: Array<boolean | undefined> = []
    const measures: string[] = []
    Bun.env.PERFORMANCE_LAB_SECRET = "do-not-leak"

    try {
      await getWorkload("electron-pressure").execute({
        ...createContext("root", "repo"),
        addTarget: (target) => {
          targets.push(target.label)
        },
        sample: async (reason, options) => {
          samples.push(reason)
          sampleOptions.push(options)
        },
        measure: async (label, run) => {
          measures.push(label)
          return run()
        },
        manifest: {
          ...createContext("root", "repo").manifest,
          config: {
            ...defaultConfig(),
            workload: "electron-pressure",
            desktop_command: "custom-electron",
            desktop_args: ["--smoke"],
            target_env: { TARGET_ONLY: "1" },
            target_env_allowlist: ["PATH"],
            duration_ms: 0,
          },
        },
        process_runner: {
          ...createNoopProcessRunner(),
          start: (command, args, options) => {
            starts.push([options?.cwd ?? "", command, ...args].join(" "))
            envs.push(options?.env)
            inheritEnvs.push(options?.inherit_env)
            return createNoopProcessRunner().start(command, args)
          },
        },
      })
    } finally {
      delete Bun.env.PERFORMANCE_LAB_SECRET
    }

    expect(starts).toEqual(["repo custom-electron --smoke"])
    expect(inheritEnvs).toEqual([false])
    expect(envs[0]).toMatchObject({
      OPENCODE_MEMORY_HARNESS: "1",
      OPENCODE_TEST_ONBOARDING: "1",
      OPENCODE_PORT: "4096",
      TARGET_ONLY: "1",
    })
    expect(envs[0]?.PERFORMANCE_LAB_SECRET).toBeUndefined()
    expect(targets).toEqual(["electron-pressure"])
    expect(samples).toEqual([
      "electron-pressure.started",
      "electron-pressure.warmup.complete",
      "electron-pressure.soak.complete",
    ])
    expect(measures).toEqual(["electron-pressure.start", "electron-pressure.warmup", "electron-pressure.soak"])
    expect(sampleOptions[1]).toEqual({
      memory_baseline_labels: ["electron-pressure"],
      resource_baseline_labels: ["electron-pressure"],
    })
  })

  test("desktop app prestart commands are bounded by the serve-start timeout", async () => {
    const prestartTimeouts: Array<number | undefined> = []
    const workload = createDesktopAppWorkloadUseCase({
      name: "desktop-test",
      label: "desktop-test",
      warmupMs: () => 0,
      harnessEnv: () => ({}),
      createDriver: () => ({
        resolve: async () => ({
          command: "desktop-app",
          args: [],
          cwd: "repo",
          source: "explicit",
          prestart: [{ command: "prepare-desktop", args: ["--once"], cwd: "repo" }],
        }),
        start: () => createNoopProcessRunner().start("desktop-app", []),
      }),
    })

    await workload.execute({
      ...createContext("root", "repo"),
      manifest: {
        ...createContext("root", "repo").manifest,
        config: { ...defaultConfig(), duration_ms: 0, serve_start_timeout_ms: 42 },
      },
      process_runner: {
        ...createNoopProcessRunner(),
        run: async (command, args, options) => {
          prestartTimeouts.push(options?.timeout_ms)
          return { command, args, exit_code: 0, stdout: "", stderr: "" }
        },
      },
    })

    expect(prestartTimeouts).toEqual([42])
  })

  test("desktop app cleanup records stop failures without masking the workload failure", async () => {
    const checkpoints: Array<{ step: string; data?: unknown }> = []
    const workload = createDesktopAppWorkloadUseCase({
      name: "desktop-test",
      label: "desktop-test",
      warmupMs: () => 0,
      harnessEnv: () => ({}),
      createDriver: () => ({
        resolve: async () => ({
          command: "desktop-app",
          args: [],
          cwd: "repo",
          source: "explicit",
          prestart: [],
        }),
        start: () => ({
          ...createNoopProcessRunner().start("desktop-app", []),
          pid: 77,
          stop: async () => {
            throw new Error("stop failed")
          },
        }),
      }),
    })

    await expect(
      workload.execute({
        ...createContext("root", "repo"),
        checkpoint: async (step, data) => {
          checkpoints.push({ step, data })
        },
        sample: async () => {
          throw new Error("sample failed")
        },
        manifest: {
          ...createContext("root", "repo").manifest,
          config: { ...defaultConfig(), duration_ms: 0 },
        },
      }),
    ).rejects.toThrow("sample failed")

    expect(checkpoints).toContainEqual({
      step: "desktop-test.cleanup.failed",
      data: { action: "stop", pid: 77, error: "Error: stop failed" },
    })
  })

  test("webkit-gtk-smoke skips with an install hint when WebKitGTK is unavailable", async () => {
    const steps: string[] = []
    await getWorkload("webkit-gtk-smoke").execute({
      ...createContext("root", "repo"),
      checkpoint: async (step, data) => {
        steps.push(`${step} ${JSON.stringify(data)}`)
      },
      process_runner: {
        ...createNoopProcessRunner(),
        run: async (command, args) => ({
          command,
          args,
          exit_code: 1,
          stdout: "",
          stderr: "Namespace WebKit2 not available",
        }),
      },
    })

    expect(steps).toEqual([
      expect.stringContaining("webkit-gtk-smoke.skipped"),
    ])
    expect(steps[0]).toContain("gir1.2-webkit2-4.1")
  })

  test("webkit-gtk-smoke launches a generated WebKitGTK app when dependencies are available", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-workload-"))
    const starts: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<Parameters<WorkloadContext["sample"]>[1]> = []
    const targets: string[] = []

    try {
      await getWorkload("webkit-gtk-smoke").execute({
        ...createContext(root, root),
        addTarget: (target) => {
          targets.push(target.label)
        },
        sample: async (reason, options) => {
          samples.push(reason)
          sampleOptions.push(options)
        },
        manifest: {
          ...createContext(root, root).manifest,
          output_dir: root,
          repo_dir: root,
          config: { ...defaultConfig(), workload: "webkit-gtk-smoke", duration_ms: 0 },
        },
        process_runner: {
          run: async (command, args) => ({
            command,
            args,
            exit_code: 0,
            stdout: "WebKit2 4.1\n",
            stderr: "",
          }),
          start: (command, args) => {
            starts.push([command, ...args].join(" "))
            return createNoopProcessRunner().start(command, args)
          },
        },
      })

      expect(starts).toHaveLength(1)
      expect(starts[0]).toContain("python3")
      expect(starts[0]).toContain("webkit-gtk-smoke.py")
      expect(await Bun.file(join(root, "webkit-gtk", "webkit-gtk-smoke.py")).exists()).toBe(true)
      expect(targets).toEqual(["webkit-gtk"])
      expect(samples).toEqual([
        "webkit-gtk-smoke.started",
        "webkit-gtk-smoke.warmup.complete",
        "webkit-gtk-smoke.soak.complete",
      ])
      expect(sampleOptions[1]).toEqual({
        memory_baseline_labels: ["webkit-gtk"],
        resource_baseline_labels: ["webkit-gtk"],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 15_000)

  test("session-resume creates sessions and reloads message state", async () => {
    const calls: string[] = []
    const starts: number[] = []
    const samples: string[] = []
    const sampleOptions: Array<Parameters<WorkloadContext["sample"]>[1]> = []
    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        calls.push(`${init?.method ?? "GET"} ${url}`)
        if (url.endsWith("/session") && init?.method === "POST") return Response.json({ id: `session-${calls.length}` })
        return Response.json([])
      },
      async () => {
        await getWorkload("session-resume").execute({
          ...createContext("root", "repo"),
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(options)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: { ...defaultConfig(), steps: 2, duration_ms: 0 },
          },
          opencode: {
            startServe: async () => {
              starts.push(starts.length + 1)
              return { ...createNoopProcessRunner().start("opencode", []), pid: starts.length }
            },
          },
        })
      },
    )

    expect(starts).toHaveLength(2)
    expect(calls.filter((call) => call === "POST http://127.0.0.1:4096/session")).toHaveLength(2)
    expect(calls.filter((call) => call === "GET http://127.0.0.1:4096/session")).toHaveLength(2)
    expect(calls.filter((call) => call.includes("/message"))).toHaveLength(4)
    expect(samples).toEqual([
      "session-resume.seed.server.started",
      "session-resume.seed.complete",
      "session-resume.replay.server.started",
      "session-resume.replay.pass.1",
      "session-resume.replay.pass.2",
    ])
    expect(sampleOptions[1]).toEqual({
      memory_baseline_labels: ["opencode-serve-seed"],
      resource_baseline_labels: ["opencode-serve-seed"],
    })
    expect(sampleOptions[3]).toEqual({
      memory_baseline_labels: ["opencode-serve-replay"],
      resource_baseline_labels: ["opencode-serve-replay"],
    })
  })

  test("long-session keeps the server alive for duration-only soak runs", async () => {
    const samples: string[] = []
    const startedAt = performance.now()

    await getWorkload("long-session").execute({
      ...createContext("root", "repo"),
      sample: async (reason) => {
        samples.push(reason)
      },
      manifest: {
        ...createContext("root", "repo").manifest,
        config: { ...defaultConfig(), steps: 0, duration_ms: 20 },
      },
    })

    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(15)
    expect(samples).toEqual(["long-session.server.started", "long-session.soak.complete"])
  })

  test("sse-close-wait opens event clients before creating session activity", async () => {
    const calls: string[] = []
    const samples: string[] = []
    const sampleOptions: Array<Parameters<WorkloadContext["sample"]>[1]> = []
    await withFetch(
      async (input, init) => {
        const url = readUrl(input)
        calls.push(`${init?.method ?? "GET"} ${url}`)
        return Response.json([])
      },
      async () => {
        await getWorkload("sse-close-wait").execute({
          ...createContext("root", "repo"),
          sample: async (reason, options) => {
            samples.push(reason)
            sampleOptions.push(options)
          },
          manifest: {
            ...createContext("root", "repo").manifest,
            config: { ...defaultConfig(), steps: 1, duration_ms: 0, stalled_clients: 2 },
          },
        })
      },
    )

    expect(calls.filter((call) => call === "GET http://127.0.0.1:4096/event")).toHaveLength(2)
    expect(calls.filter((call) => call === "POST http://127.0.0.1:4096/session")).toHaveLength(1)
    expect(samples).toEqual([
      "sse-close-wait.server.started",
      "sse-close-wait.clients.opened",
      "sse-close-wait.before-abort",
      "sse-close-wait.clients.aborted",
    ])
    expect(sampleOptions[3]).toEqual({
      memory_baseline_labels: ["opencode-serve"],
      resource_baseline_labels: ["opencode-serve"],
    })
  })
})
