import { appendFile, copyFile, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type KnowledgeBaseStore } from "../Application/telemetry-ingestion.ts"
import { type KnowledgeBaseObservation, type QuarantinedTelemetryRecord } from "../Domain/knowledge-base.ts"

const knowledgeObservationFile = "knowledge-observations.jsonl"
const telemetryQuarantineFile = "telemetry-quarantine.jsonl"

export class LocalKnowledgeBaseStore implements KnowledgeBaseStore {
  constructor(private readonly rootDir: string) {}

  async appendObservation(record: KnowledgeBaseObservation) {
    await mkdir(this.rootDir, { recursive: true })
    await appendFile(join(this.rootDir, knowledgeObservationFile), `${JSON.stringify(record)}\n`)
  }

  async appendQuarantine(record: QuarantinedTelemetryRecord) {
    await mkdir(this.rootDir, { recursive: true })
    await appendFile(join(this.rootDir, telemetryQuarantineFile), `${JSON.stringify(record)}\n`)
  }

  async readObservations() {
    return readJsonl(join(this.rootDir, knowledgeObservationFile), requireKnowledgeBaseObservation)
  }

  async readQuarantine() {
    return readJsonl(join(this.rootDir, telemetryQuarantineFile), requireQuarantinedTelemetryRecord)
  }
}

export type LocalKnowledgeBaseStorageOperations = {
  initialize: () => Promise<void>
  backup: (backupDir: string) => Promise<{ backup_dir: string; files: string[]; manifest_path: string }>
  restore: (backupDir: string) => Promise<void>
  rotateQuarantine: (
    archiveDir: string,
    timestamp?: Date,
  ) => Promise<{ archive_path: string; active_path: string }>
  compactTrustedObservations: () => Promise<void>
}

export function createLocalKnowledgeBaseStorageOperations(rootDir: string): LocalKnowledgeBaseStorageOperations {
  const observationPath = join(rootDir, knowledgeObservationFile)
  const quarantinePath = join(rootDir, telemetryQuarantineFile)
  return {
    initialize: async () => {
      await mkdir(rootDir, { recursive: true })
      await ensureFile(observationPath)
      await ensureFile(quarantinePath)
    },
    backup: async (backupDir) => {
      await mkdir(backupDir, { recursive: true })
      await ensureLocalKnowledgeBaseFiles(rootDir)
      await copyFile(observationPath, join(backupDir, knowledgeObservationFile))
      await copyFile(quarantinePath, join(backupDir, telemetryQuarantineFile))
      const manifestPath = join(backupDir, "knowledge-base-backup-manifest.json")
      await writeFile(
        manifestPath,
        `${JSON.stringify({
          schema_version: 1,
          source: "performance-lab-local-knowledge-base",
          files: [knowledgeObservationFile, telemetryQuarantineFile],
        }, null, 2)}\n`,
      )
      return {
        backup_dir: backupDir,
        files: [knowledgeObservationFile, telemetryQuarantineFile],
        manifest_path: manifestPath,
      }
    },
    restore: async (backupDir) => {
      await mkdir(rootDir, { recursive: true })
      await copyFileOrEmpty(join(backupDir, knowledgeObservationFile), observationPath)
      await copyFileOrEmpty(join(backupDir, telemetryQuarantineFile), quarantinePath)
    },
    rotateQuarantine: async (archiveDir, timestamp = new Date()) => {
      await mkdir(archiveDir, { recursive: true })
      await ensureLocalKnowledgeBaseFiles(rootDir)
      const archivePath = join(archiveDir, `telemetry-quarantine-${safeTimestamp(timestamp)}.jsonl`)
      await copyFile(quarantinePath, archivePath)
      await writeFile(quarantinePath, "")
      return {
        archive_path: archivePath,
        active_path: quarantinePath,
      }
    },
    compactTrustedObservations: async () => {
      await ensureLocalKnowledgeBaseFiles(rootDir)
      const records = await new LocalKnowledgeBaseStore(rootDir).readObservations()
      const compacted = [...new Map(records.map((record) => [record.id, record])).values()]
      await writeFile(observationPath, jsonl(compacted))
    },
  }
}

async function readJsonl<T>(path: string, parse: (value: unknown) => T) {
  const text = await Bun.file(path).text().catch((error) => {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return ""
    throw error
  })
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => parseJsonlLine(line, parse))
    .filter((record): record is T => record !== undefined)
}

async function ensureLocalKnowledgeBaseFiles(rootDir: string) {
  await mkdir(rootDir, { recursive: true })
  await ensureFile(join(rootDir, knowledgeObservationFile))
  await ensureFile(join(rootDir, telemetryQuarantineFile))
}

async function ensureFile(path: string) {
  if (await Bun.file(path).exists()) return
  await writeFile(path, "")
}

async function copyFileOrEmpty(source: string, destination: string) {
  if (await Bun.file(source).exists()) {
    await copyFile(source, destination)
    return
  }
  await writeFile(destination, "")
}

function safeTimestamp(timestamp: Date) {
  return timestamp.toISOString().replace(/[^0-9A-Za-z-]+/g, "-").replace(/-+$/g, "")
}

function jsonl(records: unknown[]) {
  return records.length === 0 ? "" : `${records.map((record) => JSON.stringify(record)).join("\n")}\n`
}

function parseJsonlLine<T>(line: string, parse: (value: unknown) => T) {
  try {
    return parse(JSON.parse(line) as unknown)
  } catch {
    return undefined
  }
}

function requireKnowledgeBaseObservation(value: unknown): KnowledgeBaseObservation {
  if (!isRecord(value)) throw new Error("Invalid knowledge base observation")
  if (value.schema_version !== 1) throw new Error("Invalid knowledge base observation schema version")
  if (!isString(value.id)) throw new Error("Invalid knowledge base observation id")
  if (!isString(value.bundle_id)) throw new Error("Invalid knowledge base observation bundle_id")
  if (!isString(value.envelope_id)) throw new Error("Invalid knowledge base observation envelope_id")
  if (!isString(value.received_at)) throw new Error("Invalid knowledge base observation received_at")
  if (!isRecord(value.source)) throw new Error("Invalid knowledge base observation source")
  if (!isRecord(value.observation)) throw new Error("Invalid knowledge base observation observation")
  if (!isRecord(value.metadata)) throw new Error("Invalid knowledge base observation metadata")
  requireTrustedKnowledgeBaseSource(value.source)
  requireLearningObservation(value.observation)
  requireMetadata(value.metadata)
  return value as KnowledgeBaseObservation
}

function requireQuarantinedTelemetryRecord(value: unknown): QuarantinedTelemetryRecord {
  if (!isRecord(value)) throw new Error("Invalid quarantined telemetry record")
  if (value.schema_version !== 1) throw new Error("Invalid quarantined telemetry record schema version")
  if (!isString(value.id)) throw new Error("Invalid quarantined telemetry record id")
  if (!isString(value.bundle_id)) throw new Error("Invalid quarantined telemetry record bundle_id")
  if (!isString(value.received_at)) throw new Error("Invalid quarantined telemetry record received_at")
  if (!isRecord(value.source)) throw new Error("Invalid quarantined telemetry record source")
  if (!Array.isArray(value.reasons)) throw new Error("Invalid quarantined telemetry record reasons")
  requireKnowledgeBaseSource(value.source)
  if (!value.reasons.every((reason) => isString(reason))) throw new Error("Invalid quarantined telemetry record reasons")
  return value as QuarantinedTelemetryRecord
}

function requireTrustedKnowledgeBaseSource(value: Record<string, unknown>) {
  requireKnowledgeBaseSource(value)
  if (!isTrustedSource(value.trust)) throw new Error("Invalid knowledge base observation source trust")
}

function requireKnowledgeBaseSource(value: Record<string, unknown>) {
  if (!isString(value.id)) throw new Error("Invalid knowledge base source id")
  if (value.kind !== "local" && value.kind !== "team" && value.kind !== "hosted" && value.kind !== "github-pr") {
    throw new Error("Invalid knowledge base source kind")
  }
  if (
    value.trust !== "trusted-local" &&
    value.trust !== "trusted-team" &&
    value.trust !== "verified-github-pr" &&
    value.trust !== "anonymous"
  ) {
    throw new Error("Invalid knowledge base source trust")
  }
}

function requireLearningObservation(value: Record<string, unknown>) {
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
  if (value.before !== undefined && typeof value.before !== "number") throw new Error("Invalid learning observation before")
  if (value.after !== undefined && typeof value.after !== "number") throw new Error("Invalid learning observation after")
}

function requireMetadata(value: Record<string, unknown>) {
  if (!Object.values(value).every((metadataValue) => typeof metadataValue === "string")) {
    throw new Error("Invalid knowledge base observation metadata")
  }
}

function isTrustedSource(value: unknown) {
  return value === "trusted-local" || value === "trusted-team" || value === "verified-github-pr"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}
