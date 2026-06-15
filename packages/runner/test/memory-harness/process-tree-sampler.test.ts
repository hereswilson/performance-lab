import { describe, expect, test } from "bun:test"
import { aggregateProcessTree } from "../../src/core/process-tree"
import {
  createProcessTreeSampler,
  parseProcessTreeOutput,
} from "../../src/infrastructure/process-tree-sampler"
import { type ProcessRunner, type RunningProcess } from "../../src/core/ports"

describe("memory harness process tree sampler", () => {
  test("parses Linux ps output and aggregates descendant RSS", () => {
    const rows = parseProcessTreeOutput(
      `
        PID    PPID    RSS
        100       1   1024
        101     100    256
        102     101    512
        200       1   2048
      `,
      "kb",
    )

    expect(rows).toEqual([
      { pid: 100, ppid: 1, rss_bytes: 1_048_576 },
      { pid: 101, ppid: 100, rss_bytes: 262_144 },
      { pid: 102, ppid: 101, rss_bytes: 524_288 },
      { pid: 200, ppid: 1, rss_bytes: 2_097_152 },
    ])
    expect(aggregateProcessTree(rows, 100)).toEqual({
      pid: 100,
      process_count: 3,
      child_process_count: 2,
      root_rss_bytes: 1_048_576,
      child_rss_bytes: 786_432,
      rss_bytes: 1_835_008,
    })
  })

  test("parses macOS ps output without headers", () => {
    expect(
      aggregateProcessTree(
        parseProcessTreeOutput(
          `
             501       1   4096
             777     501   1024
             778     501   2048
          `,
          "kb",
        ),
        501,
      ),
    ).toEqual({
      pid: 501,
      process_count: 3,
      child_process_count: 2,
      root_rss_bytes: 4_194_304,
      child_rss_bytes: 3_145_728,
      rss_bytes: 7_340_032,
    })
  })

  test("parses Windows PowerShell output with byte RSS values", () => {
    const rows = parseProcessTreeOutput(
      `
        ProcessId ParentProcessId WorkingSet64
        --------- --------------- ------------
        640       512             104857600
        1000      640             20971520
        1012      1000
      `,
      "bytes",
    )

    expect(rows).toEqual([
      { pid: 640, ppid: 512, rss_bytes: 104_857_600 },
      { pid: 1000, ppid: 640, rss_bytes: 20_971_520 },
      { pid: 1012, ppid: 1000 },
    ])
    expect(aggregateProcessTree(rows, 640)).toEqual({
      pid: 640,
      process_count: 3,
      child_process_count: 2,
      root_rss_bytes: 104_857_600,
      child_rss_bytes: 20_971_520,
      rss_bytes: 125_829_120,
    })
  })

  test("samples a target process tree through the process runner", async () => {
    const sampler = createProcessTreeSampler(createProcessRunner("100 1 1024\n101 100 256\n102 101 512"), {
      platform: "linux",
    })

    await expect(sampler.sample({ pid: 100, label: "opencode" })).resolves.toMatchObject({
      pid: 100,
      label: "opencode",
      source: "ps.process-tree",
      rss_bytes: 1_835_008,
      root_rss_bytes: 1_048_576,
      child_rss_bytes: 786_432,
      process_count: 3,
      child_process_count: 2,
    })
  })
})

function createProcessRunner(stdout: string): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout, stderr: "" }),
    start: (command, args) => createRunningProcess(command, args),
  }
}

function createRunningProcess(command: string, args: string[]): RunningProcess {
  return {
    pid: 1,
    command,
    args,
    exited: Promise.resolve(0),
    stop: async () => {},
  }
}
