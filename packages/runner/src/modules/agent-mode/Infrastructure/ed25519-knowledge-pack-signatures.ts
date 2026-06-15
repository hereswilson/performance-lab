import { sign, verify } from "node:crypto"
import { type KnowledgePack } from "../Domain/knowledge-pack.ts"
import {
  canonicalKnowledgePackPayload,
  sha256KnowledgePackPayload,
  type SignedKnowledgePackEnvelope,
} from "../Domain/signed-knowledge-pack.ts"
import { type KnowledgePackSignatureVerifier } from "../Application/signed-knowledge-pack-loading.ts"

export const verifyEd25519KnowledgePackSignature: KnowledgePackSignatureVerifier = (input) => {
  return verify(null, Buffer.from(input.payload), input.public_key_pem, Buffer.from(input.signature, "base64"))
}

export function signKnowledgePackEnvelope(input: {
  pack: KnowledgePack
  signer_id: string
  private_key_pem: string
  signed_at: string
}): SignedKnowledgePackEnvelope {
  const payload = canonicalKnowledgePackPayload(input.pack)
  return {
    schema_version: 1,
    pack: input.pack,
    signature: {
      algorithm: "ed25519",
      signer_id: input.signer_id,
      signed_at: input.signed_at,
      canonical_sha256: sha256KnowledgePackPayload(payload),
      value: sign(null, Buffer.from(payload), input.private_key_pem).toString("base64"),
    },
  }
}
