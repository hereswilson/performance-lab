import { describe, expect, test } from "bun:test"
import { createDockerLinuxHarnessCommand } from "../../src/modules/platform-targets/Domain/docker-linux-target"
import {
  checkDockerLinuxTarget,
  runDockerLinuxHarness,
} from "../../src/modules/platform-targets/Infrastructure/docker-linux-runner"
import { type ProcessRunner } from "../../src/core/ports"

describe("memory harness platform targets", () => {
  test("builds a Docker Linux command that runs the same harness inside the mounted repo", () => {
    expect(
      createDockerLinuxHarnessCommand({
        repo_root: "C:\\repo\\opencode",
        harness_args: ["--workload", "file-content-slices", "--steps", "1"],
        container_name: "opencode-memory-harness",
        bun_image: "oven/bun:1.3.14",
      }),
    ).toEqual({
      command: "docker",
      args: [
        "run",
        "--rm",
        "--init",
        "--name",
        "opencode-memory-harness",
        "-v",
        "C:\\repo\\opencode:/workspace/opencode",
        "-w",
        "/workspace/opencode/packages/opencode",
        "-e",
        "CI=1",
        "-e",
        "DEBIAN_FRONTEND=noninteractive",
        "oven/bun:1.3.14",
        "sh",
        "-lc",
        "if ! command -v git >/dev/null 2>&1 || ! command -v ps >/dev/null 2>&1; then if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y git procps; elif command -v apk >/dev/null 2>&1; then apk add --no-cache git procps; else echo 'git and ps are required for synthetic repo setup and process sampling' >&2; exit 127; fi; fi; bun run script/memory-harness.ts \"$@\"",
        "memory-harness",
        "--workload",
        "file-content-slices",
        "--steps",
        "1",
        "--output-root",
        "/workspace/opencode/packages/opencode/tmp/memory-harness-linux-container",
      ],
    })
  })

  test("does not add a default container output root when the caller supplied one", () => {
    expect(
      createDockerLinuxHarnessCommand({
        repo_root: "/repo/opencode",
        harness_args: ["--workload", "long-session", "--output-root", "/tmp/harness"],
      }).args.slice(-4),
    ).toEqual(["--workload", "long-session", "--output-root", "/tmp/harness"])
  })

  test("adds hard CPU and memory limits for constrained Docker Linux profiles", () => {
    const command = createDockerLinuxHarnessCommand({
      repo_root: "/repo/opencode",
      harness_args: ["--workload", "long-session"],
      resource_profile: {
        id: "low-spec-2c-8gb",
        constraints: {
          cpu_count: 2,
          memory_mb: 8192,
        },
      },
    })

    expect(command.args.slice(0, 7)).toEqual(["run", "--rm", "--init", "--cpus", "2", "--memory", "8192m"])
  })

  test("reports Docker daemon failures as an unavailable platform target", async () => {
    const status = await checkDockerLinuxTarget(
      processRunner(async () => ({ exit_code: 1, stdout: "", stderr: "daemon unavailable" })),
    )

    expect(status).toEqual({
      target: "docker-linux",
      available: false,
      error: "daemon unavailable",
    })
  })

  test("bounds Docker target checks through the process runner", async () => {
    const options: Array<{ timeout_ms?: number }> = []
    const status = await checkDockerLinuxTarget(
      processRunner(async () => ({ exit_code: 1, stdout: "", stderr: "docker info timed out" }), options),
      { info_timeout_ms: 25 },
    )

    expect(status).toEqual({
      target: "docker-linux",
      available: false,
      error: "docker info timed out",
    })
    expect(options).toEqual([{ timeout_ms: 25 }])
  })

  test("runs the container command only after Docker reports a Linux engine", async () => {
    const commands: string[] = []
    const result = await runDockerLinuxHarness({
      process_runner: processRunner(async (command, args) => {
        commands.push([command, ...args].join(" "))
        if (args[0] === "info") return { exit_code: 0, stdout: "linux x86_64 29.5.3", stderr: "" }
        return { exit_code: 0, stdout: "done", stderr: "" }
      }),
      repo_root: "/repo/opencode",
      harness_args: ["--workload", "long-session", "--duration-ms", "0"],
    })

    expect(result.status).toEqual({
      target: "docker-linux",
      available: true,
      os_type: "linux",
      architecture: "x86_64",
      version: "29.5.3",
    })
    expect(result.run?.stdout).toBe("done")
    expect(commands).toEqual([
      "docker info --format {{.OSType}} {{.Architecture}} {{.ServerVersion}}",
      'docker run --rm --init -v /repo/opencode:/workspace/opencode -w /workspace/opencode/packages/opencode -e CI=1 -e DEBIAN_FRONTEND=noninteractive oven/bun:1.3.14 sh -lc if ! command -v git >/dev/null 2>&1 || ! command -v ps >/dev/null 2>&1; then if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y git procps; elif command -v apk >/dev/null 2>&1; then apk add --no-cache git procps; else echo \'git and ps are required for synthetic repo setup and process sampling\' >&2; exit 127; fi; fi; bun run script/memory-harness.ts "$@" memory-harness --workload long-session --duration-ms 0 --output-root /workspace/opencode/packages/opencode/tmp/memory-harness-linux-container',
    ])
  })

  test("bounds Docker harness runs separately from Docker info checks", async () => {
    const options: Array<{ timeout_ms?: number }> = []
    const result = await runDockerLinuxHarness({
      process_runner: processRunner(
        async (_command, args) => {
          if (args[0] === "info") return { exit_code: 0, stdout: "linux x86_64 29.5.3", stderr: "" }
          return { exit_code: 1, stdout: "", stderr: "container timed out" }
        },
        options,
      ),
      repo_root: "/repo/opencode",
      harness_args: ["--workload", "long-session", "--duration-ms", "0"],
      docker_info_timeout_ms: 15,
      docker_run_timeout_ms: 30,
    })

    expect(result.status.available).toBe(true)
    expect(result.run?.stderr).toBe("container timed out")
    expect(options).toEqual([{ timeout_ms: 15 }, { timeout_ms: 30 }])
  })
})

function processRunner(
  run: (
    command: string,
    args: string[],
  ) => Promise<{ exit_code: number; stdout: string; stderr: string }>,
  optionsLog: Array<{ timeout_ms?: number }> = [],
): ProcessRunner {
  return {
    run: async (command, args, options) => {
      optionsLog.push({ timeout_ms: options?.timeout_ms })
      return { command, args, ...(await run(command, args)) }
    },
    start: () => {
      throw new Error("not needed")
    },
  }
}
