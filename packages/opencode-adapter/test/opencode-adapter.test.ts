import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { createOpencodeAdapterWorkloads } from "../src/index.ts"

describe("opencode adapter", () => {
  test("creates opencode workloads with an injected ACP service", () => {
    const workloads = createOpencodeAdapterWorkloads({
      createAcpService: () => ({
        newSession: () => Effect.succeed({ sessionId: "session-1" }),
        cancel: () => Effect.void,
        closeSession: () => Effect.void,
      }),
    })

    expect(Object.keys(workloads)).toContain("acp-mcp-lifecycle")
    expect(Object.keys(workloads)).toContain("file-content-slices")
    expect(Object.keys(workloads)).toContain("opencode-run-rss")
    expect(workloads["acp-mcp-lifecycle"]?.name).toBe("acp-mcp-lifecycle")
  })
})
