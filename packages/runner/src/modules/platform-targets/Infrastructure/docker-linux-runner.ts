import { type ProcessResult, type ProcessRunner } from "../../../core/ports.ts"
import { createDockerLinuxHarnessCommand, type DockerLinuxHarnessCommandInput } from "../Domain/docker-linux-target.ts"

const defaultDockerInfoTimeoutMs = 5_000
const defaultDockerRunTimeoutMs = 10 * 60_000
const dockerInfoArgs = ["info", "--format", "{{.OSType}} {{.Architecture}} {{.ServerVersion}}"]

export type DockerLinuxTargetStatus = {
  target: "docker-linux"
  available: boolean
  os_type?: string
  architecture?: string
  version?: string
  error?: string
}

export async function checkDockerLinuxTarget(
  processRunner: ProcessRunner,
  options?: { info_timeout_ms?: number },
): Promise<DockerLinuxTargetStatus> {
  const result = await processRunner
    .run("docker", dockerInfoArgs, { timeout_ms: options?.info_timeout_ms ?? defaultDockerInfoTimeoutMs })
    .catch((error) => ({
      command: "docker",
      args: dockerInfoArgs,
      exit_code: 1,
      stdout: "",
      stderr: String(error),
    }))
  if (result.exit_code !== 0) {
    return {
      target: "docker-linux",
      available: false,
      error: result.stderr.trim() || result.stdout.trim() || `docker info failed with exit code ${result.exit_code}`,
    }
  }

  const [osType, architecture, version] = result.stdout.trim().split(/\s+/)
  if (osType !== "linux") {
    return {
      target: "docker-linux",
      available: false,
      os_type: osType,
      architecture,
      version,
      error: `Docker engine OSType is ${osType || "unknown"}, not linux`,
    }
  }

  return {
    target: "docker-linux",
    available: true,
    os_type: osType,
    architecture,
    version,
  }
}

export async function runDockerLinuxHarness(
  input: DockerLinuxHarnessCommandInput & {
    process_runner: ProcessRunner
    docker_info_timeout_ms?: number
    docker_run_timeout_ms?: number
  },
) {
  const status = await checkDockerLinuxTarget(input.process_runner, { info_timeout_ms: input.docker_info_timeout_ms })
  if (!status.available) return { status }

  const command = createDockerLinuxHarnessCommand(input)
  const run = await input.process_runner.run(command.command, command.args, {
    timeout_ms: input.docker_run_timeout_ms ?? defaultDockerRunTimeoutMs,
  })
  return { status, run: run satisfies ProcessResult }
}
