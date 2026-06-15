import { assertKnowledgePackSchema } from "../Domain/model-evaluation.ts"
import {
  canonicalKnowledgePackPayload,
  sha256KnowledgePackPayload,
  type KnowledgePackSignatureAlgorithm,
  type SignedKnowledgePackEnvelope,
  type TrustedKnowledgePackSigner,
} from "../Domain/signed-knowledge-pack.ts"

export type KnowledgePackSignatureVerifier = (input: {
  algorithm: KnowledgePackSignatureAlgorithm
  public_key_pem: string
  payload: string
  signature: string
}) => boolean

export type SignedKnowledgePackDecision = {
  trusted: boolean
  reasons: string[]
  canonical_sha256: string
  signer?: TrustedKnowledgePackSigner
}

export type LoadedSignedKnowledgePack = {
  pack: SignedKnowledgePackEnvelope["pack"]
  signer: TrustedKnowledgePackSigner
  canonical_sha256: string
  signed_at: string
}

export function validateSignedKnowledgePackEnvelope(input: {
  envelope: SignedKnowledgePackEnvelope
  trusted_signers: TrustedKnowledgePackSigner[]
  expected_schema_version: number
  verify_signature: KnowledgePackSignatureVerifier
}): SignedKnowledgePackDecision {
  const payload = canonicalKnowledgePackPayload(input.envelope.pack)
  const canonical_sha256 = sha256KnowledgePackPayload(payload)
  const signer = input.trusted_signers.find(
    (candidate) =>
      candidate.id === input.envelope.signature.signer_id &&
      candidate.algorithm === input.envelope.signature.algorithm,
  )
  const signatureMatches =
    signer &&
    canonical_sha256 === input.envelope.signature.canonical_sha256 &&
    input.verify_signature({
      algorithm: input.envelope.signature.algorithm,
      public_key_pem: signer.public_key_pem,
      payload,
      signature: input.envelope.signature.value,
    })
  const reasons = [
    ...(input.envelope.schema_version === 1
      ? []
      : [`signed knowledge pack envelope schema version ${input.envelope.schema_version} is not supported`]),
    ...(signer ? [] : [`knowledge pack signer ${input.envelope.signature.signer_id} is not trusted`]),
    ...(canonical_sha256 === input.envelope.signature.canonical_sha256
      ? []
      : ["knowledge pack digest does not match canonical payload"]),
    ...(signer && canonical_sha256 === input.envelope.signature.canonical_sha256 && !signatureMatches
      ? ["knowledge pack signature is invalid"]
      : []),
    ...assertKnowledgePackSchema({ pack: input.envelope.pack, expected_schema_version: input.expected_schema_version }),
  ]

  return {
    trusted: reasons.length === 0,
    reasons,
    canonical_sha256,
    ...(signer ? { signer } : {}),
  }
}

export function loadSignedKnowledgePackEnvelope(input: {
  envelope: SignedKnowledgePackEnvelope
  trusted_signers: TrustedKnowledgePackSigner[]
  expected_schema_version: number
  verify_signature: KnowledgePackSignatureVerifier
}): LoadedSignedKnowledgePack {
  const decision = validateSignedKnowledgePackEnvelope(input)
  if (!decision.trusted || !decision.signer) throw new Error(decision.reasons.join("; "))
  return {
    pack: input.envelope.pack,
    signer: decision.signer,
    canonical_sha256: decision.canonical_sha256,
    signed_at: input.envelope.signature.signed_at,
  }
}
