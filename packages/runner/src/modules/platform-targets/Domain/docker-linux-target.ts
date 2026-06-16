import { type RunnerResourceProfileInput, normalizeRunnerResourceProfile } from "../../../contracts/resource-profile.ts"

export type DockerLinuxHarnessCommandInput = {
  repo_root: string
  harness_args: string[]
  bun_image?: string
  container_name?: string
  container_repo_root?: string
  package_dir?: string
  output_root?: string
  env?: Record<string, string>
  resource_profile?: RunnerResourceProfileInput
}

export type DockerLinuxHarnessCommand = {
  command: string
  args: string[]
}

const defaultContainerRepoRoot = "/workspace/opencode"
const defaultPackageDir = "/workspace/opencode/packages/opencode"
const defaultOutputRoot = "/workspace/opencode/packages/opencode/tmp/memory-harness-linux-container"
const defaultBunImage = "oven/bun:1.3.14"
const gitBootstrapCommand =
  "if ! command -v git >/dev/null 2>&1 || ! command -v ps >/dev/null 2>&1; then if command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y git procps; elif command -v apk >/dev/null 2>&1; then apk add --no-cache git procps; else echo 'git and ps are required for synthetic repo setup and process sampling' >&2; exit 127; fi; fi; bun run script/memory-harness.ts \"$@\""

export function createDockerLinuxHarnessCommand(input: DockerLinuxHarnessCommandInput): DockerLinuxHarnessCommand {
  return {
    command: "docker",
    args: [
      "run",
      "--rm",
      "--init",
      ...dockerResourceArgs(input.resource_profile),
      ...(input.container_name ? ["--name", sanitizeDockerName(input.container_name)] : []),
      "-v",
      `${input.repo_root}:${input.container_repo_root ?? defaultContainerRepoRoot}`,
      "-w",
      input.package_dir ?? defaultPackageDir,
      ...Object.entries({ CI: "1", DEBIAN_FRONTEND: "noninteractive", ...input.env }).flatMap((entry) => [
        "-e",
        `${entry[0]}=${entry[1]}`,
      ]),
      input.bun_image ?? defaultBunImage,
      "sh",
      "-lc",
      gitBootstrapCommand,
      "memory-harness",
      ...harnessArgs(input),
    ],
  }
}

function dockerResourceArgs(profileInput: RunnerResourceProfileInput | undefined) {
  if (!profileInput) return []
  const profile = normalizeRunnerResourceProfile(profileInput)
  return [
    ...(profile.constraints.cpu_count === undefined ? [] : ["--cpus", String(profile.constraints.cpu_count)]),
    ...(profile.constraints.memory_mb === undefined ? [] : ["--memory", `${profile.constraints.memory_mb}m`]),
  ]
}

function harnessArgs(input: DockerLinuxHarnessCommandInput) {
  if (input.harness_args.includes("--output-root")) return input.harness_args
  return [...input.harness_args, "--output-root", input.output_root ?? defaultOutputRoot]
}

function sanitizeDockerName(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "opencode-memory-harness"
}
