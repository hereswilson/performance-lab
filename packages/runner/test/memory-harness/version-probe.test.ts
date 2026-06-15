import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../../src/core/config"
import { createVersionProbe } from "../../src/infrastructure/version-probe"
import { type ProcessRunner, type RunningProcess } from "../../src/core/ports"

describe("memory harness version probe", () => {
  test("records configured subject version metadata", async () => {
    const subject = await createVersionProbe(createProcessRunner(), {
      read_package_version: async () => "1.2.3",
    }).read({
      ...defaultConfig(),
      version_label: "dev-linux",
      opencode_command: "opencode",
      opencode_args: ["--experimental"],
    })

    expect(subject).toEqual({
      label: "dev-linux",
      package_version: "1.2.3",
      git_branch: "memory-harness",
      git_head: "abc123",
      git_describe: "v1.2.3-4-gabc123",
      opencode_version_output: "opencode 1.2.3",
      opencode_runtime_version_output: "1.3.14",
      opencode_runtime_revision_output: "1.3.14+abc",
      opencode_runtime_exec_path_output: "/tools/bun-canary",
      node_version_output: "v22.20.0",
      node_exec_path_output: "/tools/node-realpath",
      opencode_command: "opencode",
      opencode_args: ["--experimental"],
    })
  })

  test("reads target git metadata from the configured repo directory", async () => {
    const calls: Array<{ command: string; args: string[]; cwd?: string }> = []
    await createVersionProbe(createProcessRunner(calls), {
      read_package_version: async () => "1.2.3",
    }).read({
      ...defaultConfig(),
      repo_dir: "C:/target/repo",
      opencode_command: "opencode",
      opencode_args: ["--experimental"],
    })

    expect(calls.filter((call) => call.command === "git").map((call) => call.cwd)).toEqual([
      "C:/target/repo",
      "C:/target/repo",
      "C:/target/repo",
    ])
  })
})

function createProcessRunner(calls: Array<{ command: string; args: string[]; cwd?: string }> = []): ProcessRunner {
  return {
    run: async (command, args, options) => {
      calls.push({ command, args, cwd: options?.cwd })
      if (command === "git" && args.join(" ") === "branch --show-current") {
        return { command, args, exit_code: 0, stdout: "memory-harness\n", stderr: "" }
      }
      if (command === "git" && args.join(" ") === "rev-parse HEAD") {
        return { command, args, exit_code: 0, stdout: "abc123\n", stderr: "" }
      }
      if (command === "git" && args.join(" ") === "describe --tags --always --dirty") {
        return { command, args, exit_code: 0, stdout: "v1.2.3-4-gabc123\n", stderr: "" }
      }
      if (command === "opencode" && args.join(" ") === "--experimental --version") {
        return { command, args, exit_code: 0, stdout: "opencode 1.2.3\n", stderr: "" }
      }
      if (command === "opencode" && args.join(" ") === "--version") {
        return { command, args, exit_code: 0, stdout: "1.3.14\n", stderr: "" }
      }
      if (command === "opencode" && args.join(" ") === "--revision") {
        return { command, args, exit_code: 0, stdout: "1.3.14+abc\n", stderr: "" }
      }
      if (command === "opencode" && args.join(" ") === "-e console.log(process.execPath)") {
        return { command, args, exit_code: 0, stdout: "/tools/bun-canary\n", stderr: "" }
      }
      if ((command === "where.exe" || command === "which") && args.join(" ") === "node") {
        return { command, args, exit_code: 0, stdout: "/tools/node\n", stderr: "" }
      }
      if (command === "/tools/node" && args.join(" ") === "--version") {
        return { command, args, exit_code: 0, stdout: "v22.20.0\n", stderr: "" }
      }
      if (command === "/tools/node" && args.join(" ") === "-p process.execPath") {
        return { command, args, exit_code: 0, stdout: "/tools/node-realpath\n", stderr: "" }
      }
      return { command, args, exit_code: 0, stdout: "", stderr: "" }
    },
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
