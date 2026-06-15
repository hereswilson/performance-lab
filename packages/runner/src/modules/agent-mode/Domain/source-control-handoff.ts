import {
  type AgentAdapterIdentity,
  type AgentSourceControlHandoff,
  type AgentTask,
} from "../../../contracts/index.ts"
import { isSafeRepoRelativePath, pathContains, samePathSet } from "./path-policy.ts"

export function validateAgentSourceControlHandoff(input: {
  task: AgentTask
  source_control?: AgentSourceControlHandoff
  adapter?: AgentAdapterIdentity
}): string[] {
  const handoff = input.source_control
  if (!handoff) return ["source-control handoff is required before agent patching"]

  const reasons: string[] = []
  if (!handoff.repository.root.trim()) reasons.push("source-control handoff repository root is required")
  if (!handoff.base.ref.trim()) reasons.push("source-control handoff base ref is required")
  if (!handoff.base.commit.trim()) reasons.push("source-control handoff base commit is required")
  if (!handoff.worktree.branch.trim()) reasons.push("source-control handoff worktree branch is required")
  if (!handoff.worktree.path.trim()) reasons.push("source-control handoff worktree path is required")
  if (!handoff.worktree.clean_before) reasons.push("source-control handoff requires a clean worktree before patching")
  if (!handoff.patch.path.trim()) reasons.push("source-control handoff patch artifact path is required")
  if (handoff.patch.changed_files.length === 0) reasons.push("source-control handoff must declare changed files")
  if (handoff.base.ref === handoff.worktree.branch) {
    reasons.push("source-control handoff worktree branch must differ from base ref")
  }
  if (handoff.patch.changed_files.some((file) => !isSafeRepoRelativePath(file))) {
    reasons.push("source-control handoff changed files must be repo-relative paths")
  } else if (!filesStayInAllowedPaths(handoff.patch.changed_files, input.task.allowed_paths, handoff.worktree.path)) {
    reasons.push("source-control handoff changed files outside allowed paths")
  }

  if (handoff.agent_run && input.adapter && !sameAgent(handoff.agent_run.agent, input.adapter)) {
    reasons.push("source-control handoff agent identity does not match repair adapter")
  }

  return unique(reasons)
}

export function validateAgentSourceControlPatchResult(input: {
  task: AgentTask
  source_control: AgentSourceControlHandoff
  changed_files: string[]
}): string[] {
  const reasons: string[] = []
  if (!samePathSet(input.source_control.patch.changed_files, input.changed_files)) {
    reasons.push("patch changed files do not match source-control handoff")
  }
  if (input.changed_files.some((file) => !isSafeRepoRelativePath(file))) {
    reasons.push("patch changed files must be repo-relative paths")
  } else if (!filesStayInAllowedPaths(input.changed_files, input.task.allowed_paths, input.source_control.worktree.path)) {
    reasons.push("patch changed files outside allowed paths")
  }
  return unique(reasons)
}

function filesStayInAllowedPaths(changedFiles: string[], allowedPaths: string[], worktreePath?: string) {
  if (changedFiles.length === 0) return true
  return changedFiles.every((file) =>
    allowedPaths.some((allowedPath) =>
      [file, ...(worktreePath ? [joinPolicyPath(worktreePath, file)] : [])].some((candidate) => pathContains(allowedPath, candidate)),
    ),
  )
}

function joinPolicyPath(root: string, child: string) {
  return `${root.replace(/[\\/]+$/, "")}/${child.replace(/^[\\/]+/, "")}`
}

function sameAgent(left: AgentAdapterIdentity, right: AgentAdapterIdentity) {
  return left.id === right.id && left.kind === right.kind && left.name === right.name && left.surface === right.surface
}

function unique(values: string[]) {
  return [...new Set(values)]
}
