import { type TrustedKnowledgePackSigner } from "./signed-knowledge-pack.ts"
import { type SignedKnowledgePackEnvelope } from "./signed-knowledge-pack.ts"

export type KnowledgePackPin = {
  pack_id: string
  version: string
  envelope_path: string
  canonical_sha256: string
  signer_id: string
}

export type KnowledgePackChannelVisibility = "public" | "team" | "private"

export type KnowledgePackChannelScope = {
  visibility: KnowledgePackChannelVisibility
  owner_id?: string
}

export type KnowledgePackChannelManifest = {
  schema_version: 1
  id: string
  description: string
  compatibility: {
    pack_schema_version: number
    runner: string
  }
  migration: {
    from_version?: string
    notes: string[]
  }
  scope: KnowledgePackChannelScope
  trust: {
    trusted_signers: TrustedKnowledgePackSigner[]
  }
  pins: KnowledgePackPin[]
}

export type SignedKnowledgePackReleaseArtifact = {
  schema_version: 1
  release: {
    id: string
    channel_id: string
    pack_id: string
    version: string
    canonical_sha256: string
    signer_id: string
    created_at: string
    notes: string[]
  }
  channel: KnowledgePackChannelManifest
  envelope: SignedKnowledgePackEnvelope
}

export function requireKnowledgePackChannelManifest(input: unknown): KnowledgePackChannelManifest {
  if (!isRecord(input)) throw new Error("knowledge pack channel manifest must be an object")
  if (input.schema_version !== 1) {
    throw new Error(`knowledge pack channel manifest schema version ${String(input.schema_version)} is not supported`)
  }
  if (!isString(input.id)) throw new Error("knowledge pack channel id must be a string")
  if (!isString(input.description)) throw new Error(`knowledge pack channel ${input.id} description must be a string`)
  if (!isRecord(input.compatibility)) throw new Error(`knowledge pack channel ${input.id} compatibility is required`)
  if (typeof input.compatibility.pack_schema_version !== "number") {
    throw new Error(`knowledge pack channel ${input.id} compatibility pack_schema_version must be a number`)
  }
  if (!isString(input.compatibility.runner)) {
    throw new Error(`knowledge pack channel ${input.id} compatibility runner must be a string`)
  }
  if (!isRecord(input.migration)) throw new Error(`knowledge pack channel ${input.id} migration metadata is required`)
  if (input.migration.from_version !== undefined && !isString(input.migration.from_version)) {
    throw new Error(`knowledge pack channel ${input.id} migration from_version must be a string`)
  }
  if (!isStringArray(input.migration.notes)) {
    throw new Error(`knowledge pack channel ${input.id} migration notes must be strings`)
  }
  if (!isRecord(input.trust)) throw new Error(`knowledge pack channel ${input.id} trust metadata is required`)
  if (!Array.isArray(input.trust.trusted_signers)) {
    throw new Error(`knowledge pack channel ${input.id} trusted_signers must be an array`)
  }
  if (!Array.isArray(input.pins)) throw new Error(`knowledge pack channel ${input.id} pins must be an array`)

  return {
    schema_version: 1,
    id: input.id,
    description: input.description,
    compatibility: {
      pack_schema_version: input.compatibility.pack_schema_version,
      runner: input.compatibility.runner,
    },
    migration: {
      ...(input.migration.from_version ? { from_version: input.migration.from_version } : {}),
      notes: input.migration.notes,
    },
    scope: requireKnowledgePackChannelScope(input.scope),
    trust: {
      trusted_signers: input.trust.trusted_signers.map(requireTrustedSigner),
    },
    pins: input.pins.map(requireKnowledgePackPin),
  }
}

export function createSignedKnowledgePackReleaseArtifact(input: {
  channel: KnowledgePackChannelManifest
  envelope: SignedKnowledgePackEnvelope
  created_at: string
  notes: string[]
}): SignedKnowledgePackReleaseArtifact {
  const pin = releasePinFor(input.channel, input.envelope)
  return requireSignedKnowledgePackReleaseArtifact({
    schema_version: 1,
    release: {
      id: `release-${input.channel.id}-${input.envelope.pack.id}-${input.envelope.pack.version}`,
      channel_id: input.channel.id,
      pack_id: input.envelope.pack.id,
      version: input.envelope.pack.version,
      canonical_sha256: input.envelope.signature.canonical_sha256,
      signer_id: input.envelope.signature.signer_id,
      created_at: input.created_at,
      notes: input.notes,
    },
    channel: {
      ...input.channel,
      pins: input.channel.pins.map((candidate) =>
        candidate.pack_id === pin.pack_id && candidate.version === pin.version ? { ...candidate } : candidate,
      ),
    },
    envelope: input.envelope,
  })
}

export function requireSignedKnowledgePackReleaseArtifact(input: unknown): SignedKnowledgePackReleaseArtifact {
  if (!isRecord(input)) throw new Error("signed knowledge pack release artifact must be an object")
  if (input.schema_version !== 1) {
    throw new Error(`signed knowledge pack release artifact schema version ${String(input.schema_version)} is not supported`)
  }
  if (!isRecord(input.release)) throw new Error("signed knowledge pack release metadata is required")
  const channel = requireKnowledgePackChannelManifest(input.channel)
  const envelope = requireSignedKnowledgePackEnvelope(input.envelope)
  const release = {
    id: requireString(input.release.id, "release id"),
    channel_id: requireString(input.release.channel_id, "release channel_id"),
    pack_id: requireString(input.release.pack_id, "release pack_id"),
    version: requireString(input.release.version, "release version"),
    canonical_sha256: requireString(input.release.canonical_sha256, "release canonical_sha256"),
    signer_id: requireString(input.release.signer_id, "release signer_id"),
    created_at: requireString(input.release.created_at, "release created_at"),
    notes: requireStringArray(input.release.notes, "release notes"),
  }
  const pin = releasePinFor(channel, envelope)
  if (release.channel_id !== channel.id) throw new Error("release artifact channel does not match manifest")
  if (release.pack_id !== envelope.pack.id || release.version !== envelope.pack.version) {
    throw new Error("release artifact pack identity does not match signed envelope")
  }
  if (release.canonical_sha256 !== envelope.signature.canonical_sha256) {
    throw new Error("release artifact digest does not match signed envelope")
  }
  if (release.signer_id !== envelope.signature.signer_id) {
    throw new Error("release artifact signer does not match signed envelope")
  }
  if (release.canonical_sha256 !== pin.canonical_sha256) throw new Error("release artifact digest does not match channel pin")
  if (release.signer_id !== pin.signer_id) throw new Error("release artifact signer does not match channel pin")
  return {
    schema_version: 1,
    release,
    channel,
    envelope,
  }
}

function releasePinFor(channel: KnowledgePackChannelManifest, envelope: SignedKnowledgePackEnvelope) {
  const pin = channel.pins.find(
    (candidate) => candidate.pack_id === envelope.pack.id && candidate.version === envelope.pack.version,
  )
  if (!pin) throw new Error(`release channel ${channel.id} has no pin for ${envelope.pack.id}@${envelope.pack.version}`)
  return pin
}

function requireKnowledgePackChannelScope(input: unknown): KnowledgePackChannelScope {
  if (input === undefined) return { visibility: "public" }
  if (!isRecord(input)) throw new Error("knowledge pack channel scope must be an object")
  if (input.visibility !== "public" && input.visibility !== "team" && input.visibility !== "private") {
    throw new Error(`knowledge pack channel visibility ${String(input.visibility)} is not supported`)
  }
  if (input.owner_id !== undefined && !isString(input.owner_id)) {
    throw new Error("knowledge pack channel owner_id must be a string")
  }
  return {
    visibility: input.visibility,
    ...(input.owner_id ? { owner_id: input.owner_id } : {}),
  }
}

function requireKnowledgePackPin(input: unknown): KnowledgePackPin {
  if (!isRecord(input)) throw new Error("knowledge pack pin must be an object")
  if (!isString(input.pack_id)) throw new Error("knowledge pack pin pack_id must be a string")
  if (!isString(input.version)) throw new Error(`knowledge pack pin ${String(input.pack_id)} version must be a string`)
  if (!isString(input.envelope_path)) {
    throw new Error(`knowledge pack pin ${String(input.pack_id)} envelope_path must be a string`)
  }
  if (!isString(input.canonical_sha256)) {
    throw new Error(`knowledge pack pin ${String(input.pack_id)} canonical_sha256 must be a string`)
  }
  if (!isString(input.signer_id)) throw new Error(`knowledge pack pin ${String(input.pack_id)} signer_id must be a string`)
  return {
    pack_id: input.pack_id,
    version: input.version,
    envelope_path: input.envelope_path,
    canonical_sha256: input.canonical_sha256,
    signer_id: input.signer_id,
  }
}

function requireTrustedSigner(input: unknown): TrustedKnowledgePackSigner {
  if (!isRecord(input)) throw new Error("knowledge pack trusted signer must be an object")
  if (!isString(input.id)) throw new Error("knowledge pack trusted signer id must be a string")
  if (input.algorithm !== "ed25519") {
    throw new Error(`knowledge pack trusted signer ${input.id} algorithm ${String(input.algorithm)} is not supported`)
  }
  if (!isString(input.public_key_pem)) {
    throw new Error(`knowledge pack trusted signer ${input.id} public_key_pem must be a string`)
  }
  return {
    id: input.id,
    algorithm: "ed25519",
    public_key_pem: input.public_key_pem,
  }
}

function requireSignedKnowledgePackEnvelope(input: unknown): SignedKnowledgePackEnvelope {
  if (!isRecord(input)) throw new Error("signed knowledge pack envelope must be an object")
  if (input.schema_version !== 1) {
    throw new Error(`signed knowledge pack envelope schema version ${String(input.schema_version)} is not supported`)
  }
  if (!isRecord(input.pack)) throw new Error("signed knowledge pack envelope pack is required")
  if (!isRecord(input.signature)) throw new Error("signed knowledge pack envelope signature is required")
  if (input.signature.algorithm !== "ed25519") {
    throw new Error(`signed knowledge pack signature algorithm ${String(input.signature.algorithm)} is not supported`)
  }
  requireString(input.signature.signer_id, "signed knowledge pack signer_id")
  requireString(input.signature.signed_at, "signed knowledge pack signed_at")
  requireString(input.signature.canonical_sha256, "signed knowledge pack canonical_sha256")
  requireString(input.signature.value, "signed knowledge pack signature value")
  return input as SignedKnowledgePackEnvelope
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null
}

function isString(input: unknown): input is string {
  return typeof input === "string"
}

function isStringArray(input: unknown): input is string[] {
  return Array.isArray(input) && input.every(isString)
}

function requireString(input: unknown, name: string) {
  if (!isString(input)) throw new Error(`${name} must be a string`)
  return input
}

function requireStringArray(input: unknown, name: string) {
  if (!isStringArray(input)) throw new Error(`${name} must be strings`)
  return input
}
