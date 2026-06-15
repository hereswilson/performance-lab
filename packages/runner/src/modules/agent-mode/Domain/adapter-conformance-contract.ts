import {
  type AgentAdapterSupportLevel,
  type AgentRepairAttemptStatus,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
} from "../../../contracts/index.ts"
import { type AgentModePlan } from "./knowledge-pack.ts"

export type AgentRepairAdapterConformanceFixture = {
  id: string
  plan: AgentModePlan
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
  expected: {
    status: AgentRepairAttemptStatus
    changed_files: string[]
  }
}

export type AgentRepairAdapterConformanceResult = {
  fixture_id: string
  status: "pass" | "fail"
  attempt_status?: AgentRepairAttemptStatus
  evidence_ref?: string
  rejection_reasons: string[]
}

export type AgentRepairAdapterConformanceReport = {
  status: "pass" | "fail"
  support_level: AgentAdapterSupportLevel
  results: AgentRepairAdapterConformanceResult[]
}
