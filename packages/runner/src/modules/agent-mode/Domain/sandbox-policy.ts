import {
  createAgentSandboxPolicy,
  type AgentSandboxPolicy,
  type AgentTask,
} from "../../../contracts/index.ts"
import { pathContains } from "./path-policy.ts"

export { createAgentSandboxPolicy }

export function validateAgentSandboxPolicyForTask(input: {
  task: AgentTask
  policy?: AgentSandboxPolicy
}): string[] {
  const policy = input.policy
  if (!policy) return ["sandbox policy is required before agent patching"]

  const reasons: string[] = []
  if (!policy.filesystem.allowed_paths.every((path) => pathWithinAnyAllowedPath(path, input.task.allowed_paths))) {
    reasons.push("sandbox filesystem allowed paths must stay within task allowed paths")
  }
  if (policy.env.mode === "inherit") reasons.push("sandbox environment must be explicit or allowlisted")
  if (policy.network.mode !== "none" && policy.network.mode !== "local-loopback-only") {
    reasons.push("sandbox network must be none or local-loopback-only for autonomous repair")
  }
  if (!policy.process.isolated) reasons.push("sandbox process isolation is required")
  if (policy.cleanup !== "harness-owned-output-only") {
    reasons.push("sandbox cleanup must be limited to harness-owned output")
  }
  return reasons
}

function pathWithinAnyAllowedPath(path: string, allowedPaths: string[]) {
  return allowedPaths.some((allowedPath) => pathContains(allowedPath, path))
}
