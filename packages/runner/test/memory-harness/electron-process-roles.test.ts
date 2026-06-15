import { describe, expect, test } from "bun:test"
import {
  attributeElectronProcessRoles,
  summarizeElectronProcessRoles,
} from "../../src/modules/electron-pressure/PublicAPI/index.ts"
import { createProcessTreeSampler } from "../../src/infrastructure/process-tree-sampler.ts"
import { type ProcessRunner, type RunningProcess } from "../../src/core/ports.ts"

describe("electron process role attribution", () => {
  test("classifies reliable Electron roles and keeps unknown descendants explicit", () => {
    const attributions = attributeElectronProcessRoles({
      target_pid: 100,
      sidecar_commands: ["node"],
      processes: [
        { pid: 100, ppid: 1, rss_bytes: 50, command_line: "Electron /repo/app" },
        { pid: 101, ppid: 100, rss_bytes: 100, command_line: "Electron Helper --type=renderer --app-path=/repo/app" },
        { pid: 102, ppid: 100, rss_bytes: 20, command_line: "Electron Helper --type=gpu-process" },
        {
          pid: 103,
          ppid: 100,
          rss_bytes: 30,
          command_line: "Electron Helper --type=utility --utility-sub-type=network.mojom.NetworkService",
        },
        { pid: 104, ppid: 100, rss_bytes: 5, command_line: "crashpad_handler --database=/tmp/crashpad" },
        { pid: 105, ppid: 100, rss_bytes: 12, command_line: "node helper.js" },
        { pid: 106, ppid: 100, rss_bytes: 8, command_line: "mystery-helper --flag" },
      ],
    })

    expect(attributions.map((process) => [process.pid, process.role, process.evidence])).toEqual([
      [100, "main", "electron-root"],
      [101, "renderer", "electron-type-arg"],
      [102, "gpu", "electron-type-arg"],
      [103, "utility", "electron-type-arg"],
      [104, "crashpad", "crashpad-command"],
      [105, "sidecar", "configured-sidecar-command"],
      [106, "unknown", "none"],
    ])
    expect(summarizeElectronProcessRoles(attributions)).toEqual([
      { role: "main", count: 1, rss_bytes: 50 },
      { role: "renderer", count: 1, rss_bytes: 100 },
      { role: "gpu", count: 1, rss_bytes: 20 },
      { role: "utility", count: 1, rss_bytes: 30 },
      { role: "crashpad", count: 1, rss_bytes: 5 },
      { role: "sidecar", count: 1, rss_bytes: 12 },
      { role: "unknown", count: 1, rss_bytes: 8 },
    ])
  })

  test("does not guess main or sidecar roles when Electron evidence is missing", () => {
    expect(
      attributeElectronProcessRoles({
        target_pid: 200,
        sidecar_commands: ["node"],
        processes: [
          { pid: 200, ppid: 1, rss_bytes: 10, command_line: "python app.py" },
          { pid: 201, ppid: 200, rss_bytes: 5, command_line: "node helper.js" },
        ],
      }).map((process) => [process.pid, process.role, process.evidence]),
    ).toEqual([
      [200, "unknown", "none"],
      [201, "unknown", "none"],
    ])
  })

  test("adds role summaries to process-tree memory samples when command lines expose Electron roles", async () => {
    const sampler = createProcessTreeSampler(
      createProcessRunner(
        [
          "100 1 1024 Electron /repo/app",
          "101 100 256 Electron Helper --type=renderer",
          "102 100 128 Electron Helper --type=gpu-process",
          "103 100 64 node helper.js",
        ].join("\n"),
      ),
      { platform: "linux", electron_sidecar_commands: ["node"] },
    )

    await expect(sampler.sample({ pid: 100, label: "electron-pressure" })).resolves.toMatchObject({
      pid: 100,
      label: "electron-pressure",
      electron_process_roles: [
        { role: "main", count: 1, rss_bytes: 1_048_576 },
        { role: "renderer", count: 1, rss_bytes: 262_144 },
        { role: "gpu", count: 1, rss_bytes: 131_072 },
        { role: "sidecar", count: 1, rss_bytes: 65_536 },
      ],
      electron_processes: [
        { pid: 100, role: "main", evidence: "electron-root" },
        { pid: 101, role: "renderer", evidence: "electron-type-arg" },
        { pid: 102, role: "gpu", evidence: "electron-type-arg" },
        { pid: 103, role: "sidecar", evidence: "configured-sidecar-command" },
      ],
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
