import {
  type AgentCommandCwd,
  type AgentCommandPolicy,
  type AgentCommandPurpose,
  type AgentTask,
} from "../../../contracts/index.ts"
import { pathContains } from "./path-policy.ts"

export type AgentCommandPolicyViolation = {
  code:
    | "command-empty"
    | "command-blocked"
    | "command-shell-control"
    | "command-not-allowed"
    | "path-outside-policy"
    | "network-disabled"
    | "network-host-not-allowed"
  reason: string
  detail?: string
}

export type AgentCommandAuditSummary = {
  argv_prefix: string[]
  display: string
  omitted_args: number
}

export type AgentCommandPolicyEvaluation = {
  status: "pass" | "fail"
  audit: AgentCommandAuditSummary
  violations: AgentCommandPolicyViolation[]
}

export type AgentCommandApprovalRequest = {
  id: string
  attempt_id: string
  audit: AgentCommandAuditSummary
  cwd: AgentCommandCwd
  purpose: AgentCommandPurpose
  status: "pending"
  violations: AgentCommandPolicyViolation[]
}

export type AgentCommandApprovalDecision = "allow-once" | "allow-always" | "deny"

export type AgentCommandApprovalReply = {
  request_id: string
  decision: AgentCommandApprovalDecision
  reviewer: string
  reason?: string
}

export type AgentCommandApprovalEvaluation = AgentCommandPolicyEvaluation & {
  approval: "not-required" | "previously-approved" | "not-approved"
}

export type AgentCommandPolicyRuleInput = {
  policy: AgentCommandPolicy
  argv: string[]
  cwd: AgentCommandCwd
  purpose: AgentCommandPurpose
  changed_files: string[]
  requested_network_hosts: string[]
}

export type AgentCommandPolicyRule = {
  id:
    | "non-empty-command"
    | "blocked-command"
    | "shell-control-syntax"
    | "allowed-command"
    | "changed-file-scope"
    | "network-scope"
  evaluate: (input: AgentCommandPolicyRuleInput) => AgentCommandPolicyViolation[]
}

type StoredApproval = {
  audit: AgentCommandAuditSummary
  cwd: AgentCommandCwd
  purpose: AgentCommandPurpose
  scope: "once" | "always"
}

const commandAuditArities: Array<{ prefix: string[]; arity: number }> = [
  { prefix: ["bun", "run"], arity: 3 },
  { prefix: ["bun", "test"], arity: 2 },
  { prefix: ["bun"], arity: 1 },
  { prefix: ["git", "reset"], arity: 3 },
  { prefix: ["git", "clean"], arity: 3 },
  { prefix: ["git", "checkout"], arity: 2 },
  { prefix: ["git"], arity: 2 },
  { prefix: ["rm"], arity: 2 },
  { prefix: ["Remove-Item"], arity: 2 },
]

export const agentCommandPolicyRules: AgentCommandPolicyRule[] = [
  {
    id: "non-empty-command",
    evaluate: (input) => (input.argv.length === 0 ? [{ code: "command-empty", reason: "command is empty" }] : []),
  },
  {
    id: "blocked-command",
    evaluate: (input) => {
      const blocked = input.policy.blocked_commands.find((rule) => argvStartsWith(input.argv, rule.argv_prefix))
      return blocked ? [{ code: "command-blocked", reason: blocked.reason, detail: blocked.argv_prefix.join(" ") }] : []
    },
  },
  {
    id: "shell-control-syntax",
    evaluate: (input) =>
      input.argv.some(hasShellControlSyntax)
        ? [{ code: "command-shell-control", reason: "command contains shell control syntax" }]
        : [],
  },
  {
    id: "allowed-command",
    evaluate: (input) =>
      input.policy.allowed_commands.some((rule) => commandAllowedByRule(input, input.argv, rule))
        ? []
        : [{ code: "command-not-allowed", reason: "command is not allowed by task policy" }],
  },
  {
    id: "changed-file-scope",
    evaluate: (input) => {
      for (const file of input.changed_files) {
        if (!input.policy.allowed_paths.some((allowedPath) => pathContains(allowedPath, file))) {
          return [
            {
              code: "path-outside-policy",
              reason: "changed file is outside command policy allowed paths",
              detail: file,
            },
          ]
        }
      }
      return []
    },
  },
  {
    id: "network-scope",
    evaluate: (input) => {
      const violation = evaluateNetwork(input.policy, input.requested_network_hosts)
      return violation ? [violation] : []
    },
  },
]

export function evaluateAgentCommandPolicy(input: {
  policy: AgentCommandPolicy
  argv: string[]
  cwd: AgentCommandCwd
  purpose: AgentCommandPurpose
  changed_files?: string[]
  requested_network_hosts?: string[]
}): AgentCommandPolicyEvaluation {
  const argv = input.argv.filter((part) => part.length > 0)
  const audit = summarizeAgentCommandForAudit(argv)
  const violations = agentCommandPolicyRules.flatMap((rule) =>
    rule.evaluate({
      policy: input.policy,
      argv,
      cwd: input.cwd,
      purpose: input.purpose,
      changed_files: input.changed_files ?? [],
      requested_network_hosts: input.requested_network_hosts ?? [],
    }),
  )

  return {
    status: violations.length === 0 ? "pass" : "fail",
    audit,
    violations,
  }
}

export function summarizeAgentCommandForAudit(argv: string[]): AgentCommandAuditSummary {
  const normalized = argv.filter((part) => part.length > 0)
  if (normalized.length === 0) return { argv_prefix: [], display: "", omitted_args: 0 }

  const match = commandAuditArities.find((entry) => argvStartsWith(normalized, entry.prefix))
  const prefixLength = Math.min(normalized.length, match?.arity ?? 1)
  const argvPrefix = normalized.slice(0, prefixLength)
  return {
    argv_prefix: argvPrefix,
    display: argvPrefix.join(" "),
    omitted_args: Math.max(0, normalized.length - argvPrefix.length),
  }
}

export function createAgentCommandApprovalSession(input: { policy: AgentCommandPolicy }) {
  const pending: AgentCommandApprovalRequest[] = []
  const approvals: StoredApproval[] = []
  let nextID = 1
  const removePending = (predicate: (request: AgentCommandApprovalRequest) => boolean) => {
    let removed = 0
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      const request = pending[index]
      if (!request || !predicate(request)) continue
      pending.splice(index, 1)
      removed += 1
    }
    return removed
  }

  return {
    ask: (request: {
      attempt_id: string
      argv: string[]
      cwd: AgentCommandCwd
      purpose: AgentCommandPurpose
      changed_files?: string[]
      requested_network_hosts?: string[]
    }): AgentCommandApprovalRequest => {
      const evaluation = evaluateAgentCommandPolicy({
        policy: input.policy,
        argv: request.argv,
        cwd: request.cwd,
        purpose: request.purpose,
        changed_files: request.changed_files,
        requested_network_hosts: request.requested_network_hosts,
      })
      const approvalRequest: AgentCommandApprovalRequest = {
        id: `approval-${nextID++}`,
        attempt_id: request.attempt_id,
        audit: evaluation.audit,
        cwd: request.cwd,
        purpose: request.purpose,
        status: "pending",
        violations: evaluation.violations,
      }
      pending.push(approvalRequest)
      return approvalRequest
    },
    list: () => [...pending],
    reply: (reply: AgentCommandApprovalReply) => {
      const request = pending.find((entry) => entry.id === reply.request_id)
      if (!request) throw new Error(`unknown command approval request ${reply.request_id}`)
      removePending((entry) => entry.id === reply.request_id)
      if (reply.decision === "deny") {
        const pendingCleared = removePending((entry) => entry.attempt_id === request.attempt_id)
        return {
          status: "denied" as const,
          request_id: request.id,
          reviewer: reply.reviewer,
          pending_cleared: pendingCleared,
          ...(reply.reason ? { reason: reply.reason } : {}),
        }
      }
      approvals.push({
        audit: request.audit,
        cwd: request.cwd,
        purpose: request.purpose,
        scope: reply.decision === "allow-always" ? "always" : "once",
      })
      return {
        status: "approved" as const,
        request_id: request.id,
        reviewer: reply.reviewer,
        scope: reply.decision === "allow-always" ? "always" : "once",
      }
    },
    evaluate: (request: {
      attempt_id: string
      argv: string[]
      cwd: AgentCommandCwd
      purpose: AgentCommandPurpose
      changed_files?: string[]
      requested_network_hosts?: string[]
    }): AgentCommandApprovalEvaluation => {
      const evaluation = evaluateAgentCommandPolicy({
        policy: input.policy,
        argv: request.argv,
        cwd: request.cwd,
        purpose: request.purpose,
        changed_files: request.changed_files,
        requested_network_hosts: request.requested_network_hosts,
      })
      if (evaluation.status === "fail") return { ...evaluation, approval: "not-approved" }
      const approvalIndex = approvals.findIndex((approval) => approvalMatches(approval, evaluation.audit, request.cwd, request.purpose))
      if (approvalIndex === -1) return { ...evaluation, approval: "not-required" }
      const approval = approvals[approvalIndex]
      if (approval?.scope === "once") approvals.splice(approvalIndex, 1)
      return { ...evaluation, approval: "previously-approved" }
    },
  }
}

export function validateAgentTaskCommandPolicy(task: AgentTask): string[] {
  const reasons = new Set<string>()
  if (!task.command_policy) return ["task command policy is missing"]
  if (task.commands.length === 0) reasons.add("agent task must declare policy-gated commands")

  for (const command of task.commands) {
    const evaluation = evaluateAgentCommandPolicy({
      policy: task.command_policy,
      argv: splitAgentCommand(command),
      cwd: "repo-root",
      purpose: inferCommandPurpose(command),
    })
    for (const violation of evaluation.violations) {
      if (violation.code === "command-not-allowed") reasons.add("task command policy does not allow declared command")
      else if (violation.code === "command-shell-control") reasons.add("task command contains shell control syntax")
      else reasons.add(violation.reason)
    }
  }

  return [...reasons]
}

function commandAllowedByRule(
  input: { cwd: AgentCommandCwd; purpose: AgentCommandPurpose },
  argv: string[],
  rule: AgentCommandPolicy["allowed_commands"][number],
) {
  return rule.cwd === input.cwd && rule.purpose === input.purpose && argvStartsWith(argv, rule.argv_prefix)
}

function argvStartsWith(argv: string[], prefix: string[]) {
  if (prefix.length === 0) return false
  if (argv.length < prefix.length) return false
  return prefix.every((part, index) => argv[index] === part)
}

function approvalMatches(
  approval: StoredApproval,
  audit: AgentCommandAuditSummary,
  cwd: AgentCommandCwd,
  purpose: AgentCommandPurpose,
) {
  return (
    approval.cwd === cwd &&
    approval.purpose === purpose &&
    approval.audit.argv_prefix.length === audit.argv_prefix.length &&
    approval.audit.argv_prefix.every((part, index) => part === audit.argv_prefix[index])
  )
}

function splitAgentCommand(command: string) {
  return command.trim().split(/\s+/).filter(Boolean)
}

function inferCommandPurpose(command: string): AgentCommandPurpose {
  const normalized = command.toLowerCase()
  if (normalized.includes("run verify") || normalized.includes("typecheck")) return "verify"
  if (normalized.includes(" install")) return "patch"
  return "test"
}

function hasShellControlSyntax(part: string) {
  return (
    part === "&&" ||
    part === "||" ||
    part === "|" ||
    part === ";" ||
    part.includes("\n") ||
    part.includes("\r") ||
    part.includes("`") ||
    part.includes("$(") ||
    /^>{1,2}$/.test(part) ||
    /^<{1,2}$/.test(part)
  )
}

function evaluateNetwork(
  policy: AgentCommandPolicy,
  hosts: string[],
): AgentCommandPolicyViolation | undefined {
  if (hosts.length === 0) return undefined
  if (policy.network.mode === "none") return { code: "network-disabled", reason: "network is disabled by task policy" }
  if (policy.network.mode === "local-loopback-only") {
    if (hosts.every(isLoopbackHost)) return undefined
    return { code: "network-host-not-allowed", reason: "network host is not allowed by task policy" }
  }
  if (hosts.every((host) => isLoopbackHost(host) || policy.network.allowlist.includes(host))) return undefined
  return { code: "network-host-not-allowed", reason: "network host is not allowed by task policy" }
}

function isLoopbackHost(host: string) {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "")
  return normalized === "localhost" || normalized === "::1" || normalized.startsWith("127.")
}
