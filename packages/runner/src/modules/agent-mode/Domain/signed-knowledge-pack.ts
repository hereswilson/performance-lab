import { createHash } from "node:crypto"
import { type KnowledgePack } from "./knowledge-pack.ts"

export type KnowledgePackSignatureAlgorithm = "ed25519"

export type KnowledgePackSignature = {
  algorithm: KnowledgePackSignatureAlgorithm
  signer_id: string
  signed_at: string
  canonical_sha256: string
  value: string
}

export type SignedKnowledgePackEnvelope = {
  schema_version: 1
  pack: KnowledgePack
  signature: KnowledgePackSignature
}

export type TrustedKnowledgePackSigner = {
  id: string
  algorithm: KnowledgePackSignatureAlgorithm
  public_key_pem: string
}

export function canonicalKnowledgePackPayload(pack: KnowledgePack) {
  return canonicalJson(pack)
}

export function sha256KnowledgePackPayload(payload: string) {
  return `sha256:${createHash("sha256").update(payload).digest("hex")}`
}

function canonicalJson(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(canonicalJson).join(",")}]`
  if (isRecord(input)) {
    return `{${Object.keys(input)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(input[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(input) ?? "null"
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null
}
