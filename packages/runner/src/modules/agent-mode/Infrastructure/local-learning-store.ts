import { appendFile, mkdir } from "node:fs/promises"
import { dirname } from "node:path"
import { type LearningObservation } from "../Domain/learning.ts"

export class LocalLearningStore {
  constructor(private readonly path: string) {}

  async append(observation: LearningObservation) {
    await mkdir(dirname(this.path), { recursive: true })
    await appendFile(this.path, `${JSON.stringify(observation)}\n`)
  }

  async readAll() {
    const text = await Bun.file(this.path).text().catch((error) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return ""
      throw error
    })
    return text
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => requireLearningObservation(JSON.parse(line) as unknown))
  }
}

function requireLearningObservation(value: unknown): LearningObservation {
  if (!isRecord(value)) throw new Error("Invalid learning observation")
  if (!isString(value.id)) throw new Error("Invalid learning observation id")
  if (!isString(value.time)) throw new Error("Invalid learning observation time")
  if (!isString(value.pack_id)) throw new Error("Invalid learning observation pack_id")
  if (!isString(value.pack_version)) throw new Error("Invalid learning observation pack_version")
  if (!isString(value.finding_id)) throw new Error("Invalid learning observation finding_id")
  if (!isString(value.heuristic_id)) throw new Error("Invalid learning observation heuristic_id")
  if (!isString(value.playbook_id)) throw new Error("Invalid learning observation playbook_id")
  if (value.actor !== "human" && value.actor !== "agent") throw new Error("Invalid learning observation actor")
  if (value.outcome !== "accepted" && value.outcome !== "rejected" && value.outcome !== "inconclusive") {
    throw new Error("Invalid learning observation outcome")
  }
  if (!isString(value.verification_workload)) throw new Error("Invalid learning observation verification_workload")
  if (!isString(value.metric)) throw new Error("Invalid learning observation metric")
  return {
    id: value.id,
    time: value.time,
    pack_id: value.pack_id,
    pack_version: value.pack_version,
    finding_id: value.finding_id,
    heuristic_id: value.heuristic_id,
    playbook_id: value.playbook_id,
    actor: value.actor,
    outcome: value.outcome,
    verification_workload: value.verification_workload,
    metric: value.metric,
    ...(typeof value.before === "number" ? { before: value.before } : {}),
    ...(typeof value.after === "number" ? { after: value.after } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isString(value: unknown): value is string {
  return typeof value === "string"
}
