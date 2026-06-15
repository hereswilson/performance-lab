import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../../src/core/config"
import { type ProcessRunner } from "../../src/core/ports"
import { createNativeToolResolver } from "../../src/infrastructure/native-tool-resolver"

describe("memory harness native tool resolver", () => {
  test("returns an available tool without acquisition", async () => {
    const calls: string[] = []
    const resolver = createNativeToolResolver(createProcessRunner(calls, ["which pmap"]), defaultConfig(), {
      platform: "linux",
    })

    expect(await resolver.resolve("pmap")).toEqual({
      tool: "pmap",
      available: true,
      path: "/usr/bin/pmap",
      acquired: false,
    })
    expect(calls).toEqual(["which pmap"])
  })

  test("can acquire a missing tool and re-check availability", async () => {
    const calls: string[] = []
    const resolver = createNativeToolResolver(
      createProcessRunner(calls, ["which heaptrack", "sh -lc sudo -n apt-get install -y heaptrack", "which heaptrack"]),
      {
        ...defaultConfig(),
        native_acquire: "missing",
        native_acquire_command: "sudo -n apt-get install -y {tool}",
      },
      { platform: "linux" },
    )

    expect(await resolver.resolve("heaptrack")).toEqual({
      tool: "heaptrack",
      available: true,
      path: "/usr/bin/heaptrack",
      acquired: true,
    })
    expect(calls).toEqual(["which heaptrack", "sh -lc sudo -n apt-get install -y heaptrack", "which heaptrack"])
  })

  test("records unavailable tools without acquisition command", async () => {
    const calls: string[] = []
    const resolver = createNativeToolResolver(createProcessRunner(calls, ["which heaptrack"]), defaultConfig(), {
      platform: "linux",
    })

    expect(await resolver.resolve("heaptrack")).toEqual({
      tool: "heaptrack",
      available: false,
      acquired: false,
      error: "not found",
    })
  })

  test("bounds discovery and acquisition shell-outs through the process runner", async () => {
    const calls: Array<{ command: string; timeout_ms?: number }> = []
    const resolver = createNativeToolResolver(
      {
        ...createProcessRunner([], []),
        run: async (command, args, options) => {
          calls.push({ command: [command, ...args].join(" "), timeout_ms: options?.timeout_ms })
          return { command, args, exit_code: 1, stdout: "", stderr: "still missing" }
        },
      },
      {
        ...defaultConfig(),
        native_acquire: "missing",
        native_acquire_command: "install {tool}",
      },
      { platform: "linux", tool_timeout_ms: 75 },
    )

    expect(await resolver.resolve("heaptrack")).toMatchObject({
      tool: "heaptrack",
      available: false,
      acquired: false,
    })
    expect(calls).toEqual([
      { command: "which heaptrack", timeout_ms: 75 },
      { command: "sh -lc install heaptrack", timeout_ms: 75 },
      { command: "which heaptrack", timeout_ms: 75 },
    ])
  })
})

function createProcessRunner(calls: string[], expected: string[]): ProcessRunner {
  return {
    run: async (command, args) => {
      calls.push([command, ...args].join(" "))
      expect(calls.at(-1)).toBe(expected[calls.length - 1])
      if (command === "which" && args[0] === "pmap") {
        return { command, args, exit_code: 0, stdout: "/usr/bin/pmap\n", stderr: "" }
      }
      if (command === "which" && args[0] === "heaptrack" && expected.some((call) => call.startsWith("sh ")) && calls.length === expected.length) {
        return { command, args, exit_code: 0, stdout: "/usr/bin/heaptrack\n", stderr: "" }
      }
      if (command === "sh") return { command, args, exit_code: 0, stdout: "installed\n", stderr: "" }
      return { command, args, exit_code: 1, stdout: "", stderr: "missing" }
    },
    start: (command, args) => ({
      pid: 1,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}
