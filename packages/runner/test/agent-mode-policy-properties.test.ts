import { describe, expect, test } from "bun:test"
import * as fc from "fast-check"
import { createAgentTask, validateAgentRepairAttempt } from "../src/contracts/index.ts"
import { resolveTargetEnv } from "../src/core/target-env.ts"
import {
  createAgentSandboxPolicy,
  pathContains,
  summarizeAgentCommandForAudit,
  validateAgentSandboxPolicyForTask,
} from "../src/modules/agent-mode/PublicAPI/index.ts"

const segmentChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-".split("")
const segment = fc
  .array(fc.constantFrom(...segmentChars), { minLength: 1, maxLength: 10 })
  .map((chars) => chars.join(""))
  .filter((value) => value !== "." && value !== "..")
const policyPath = fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join("/"))
const envKey = fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_".split("")), { minLength: 1, maxLength: 10 })
  .map((chars) => `ENV_${chars.join("")}`)
const envValue = fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-".split("")), {
  minLength: 0,
  maxLength: 16,
}).map((chars) => chars.join(""))

describe("agent policy properties", () => {
  test("generated repo-relative children stay contained while sibling prefixes do not", () => {
    fc.assert(
      fc.property(policyPath, policyPath, (root, child) => {
        expect(pathContains(root, `${root}/${child}`)).toBe(true)
        expect(pathContains(root, `${root}-sibling/${child}`)).toBe(false)
      }),
      { numRuns: 200, seed: 20260613 },
    )
  })

  test("generated parent traversals cannot escape and re-enter policy roots as siblings", () => {
    fc.assert(
      fc.property(policyPath, policyPath, (root, sibling) => {
        fc.pre(sibling !== root && !sibling.startsWith(`${root}/`))
        expect(pathContains(root, `${root}/../${sibling}`)).toBe(false)
      }),
      { numRuns: 200, seed: 20260614 },
    )
  })

  test("generated command audit summaries do not expose omitted provider arguments", () => {
    const secretArg = fc
      .array(fc.constantFrom(...segmentChars), { minLength: 4, maxLength: 12 })
      .map((chars) => `secret-${chars.join("")}`)

    fc.assert(
      fc.property(fc.array(secretArg, { minLength: 1, maxLength: 8 }), (secrets) => {
        const audit = summarizeAgentCommandForAudit(["custom-provider", ...secrets])
        expect(audit).toEqual({
          argv_prefix: ["custom-provider"],
          display: "custom-provider",
          omitted_args: secrets.length,
        })
        for (const secret of secrets) expect(JSON.stringify(audit)).not.toContain(secret)
      }),
      { numRuns: 200, seed: 20260615 },
    )
  })

  test("generated sandbox filesystem policies stay inside task allowed paths", () => {
    fc.assert(
      fc.property(policyPath, policyPath, (root, child) => {
        const task = agentTask([root])

        expect(
          validateAgentSandboxPolicyForTask({
            task,
            policy: createAgentSandboxPolicy({ id: "safe-sandbox", allowed_paths: [`${root}/${child}`] }),
          }),
        ).toEqual([])

        expect(
          validateAgentSandboxPolicyForTask({
            task,
            policy: createAgentSandboxPolicy({ id: "sibling-sandbox", allowed_paths: [`${root}-sibling/${child}`] }),
          }),
        ).toContain("sandbox filesystem allowed paths must stay within task allowed paths")
      }),
      { numRuns: 200, seed: 20260616 },
    )
  })

  test("generated allowlist target env policies do not inherit unlisted source env", () => {
    fc.assert(
      fc.property(
        fc.dictionary(envKey, envValue, { maxKeys: 12 }),
        fc.dictionary(envKey, envValue, { maxKeys: 6 }),
        fc.array(envKey, { minLength: 0, maxLength: 8 }),
        (sourceEnv, explicitEnv, allowlist) => {
          const resolved = resolveTargetEnv({
            config: {
              target_env_policy: "allowlist",
              target_env: explicitEnv,
              target_env_allowlist: allowlist,
            },
            harness_env: { HARNESS_ONLY: "1" },
            source_env: sourceEnv,
          })

          expect(resolved.inherit_env).toBe(false)
          expect(resolved.env.HARNESS_ONLY).toBe("1")
          for (const [key, value] of Object.entries(explicitEnv)) expect(resolved.env[key]).toBe(value)

          const allowlistedLower = new Set(allowlist.map((key) => key.toLowerCase()))
          for (const key of Object.keys(sourceEnv)) {
            if (!allowlistedLower.has(key.toLowerCase()) && !Object.hasOwn(explicitEnv, key)) {
              expect(resolved.env[key]).toBeUndefined()
            }
          }
        },
      ),
      { numRuns: 200, seed: 20260617 },
    )
  })

  test("generated artifact refs accept local relatives and reject escapes", () => {
    const safeArtifactRef = policyPath
    const unsafeArtifactRef = fc.oneof(
      safeArtifactRef.map((ref) => `../${ref}`),
      safeArtifactRef.map((ref) => `C:/${ref}`),
      safeArtifactRef.map((ref) => `/${ref}`),
      safeArtifactRef.map((ref) => `runs/../${ref}`),
    )

    fc.assert(
      fc.property(safeArtifactRef, unsafeArtifactRef, (safeRef, unsafeRef) => {
        expect(validateAgentRepairAttempt(repairAttemptWithArtifacts([safeRef]))).not.toContain(
          "steps[0].artifacts must contain safe relative artifact paths",
        )
        expect(validateAgentRepairAttempt(repairAttemptWithArtifacts([unsafeRef]))).toContain(
          "steps[0].artifacts must contain safe relative artifact paths",
        )
      }),
      { numRuns: 200, seed: 20260618 },
    )
  })
})

function agentTask(allowed_paths: string[]) {
  return createAgentTask({
    finding_id: "generated-policy-finding",
    evidence_paths: ["runs/generated/evidence.jsonl"],
    allowed_paths,
    required_tests: ["bun test generated"],
    commands: ["bun test generated"],
    verification_workload: "generated-workload",
    success_threshold: { metric: "failures", max: 0 },
    rollback: ["generated rollback"],
  })
}

function repairAttemptWithArtifacts(artifacts: string[]) {
  return {
    id: "generated-attempt",
    status: "inconclusive",
    agent: { id: "agent-1", kind: "custom", name: "Custom agent", surface: "local-cli" },
    finding_id: "generated-policy-finding",
    heuristic_id: "generated-heuristic",
    playbook_id: "generated-playbook",
    steps: [{ name: "characterize", passed: false, artifacts }],
    changed_files: [],
    rejection_reasons: [],
    learning_observation: {
      id: "generated-attempt",
      time: "2026-06-14T00:00:00.000Z",
      pack_id: "performance-lab-generated",
      pack_version: "0.1.0",
      finding_id: "generated-policy-finding",
      heuristic_id: "generated-heuristic",
      playbook_id: "generated-playbook",
      actor: "agent",
      outcome: "inconclusive",
      verification_workload: "generated-workload",
      metric: "failures",
    },
  }
}
