import { join } from "node:path"
import {
  type KnowledgePackChannelManifest,
  type KnowledgePackChannelVisibility,
  type KnowledgePackPin,
  requireKnowledgePackChannelManifest,
} from "../Domain/knowledge-pack-distribution.ts"
import { isSafeRepoRelativePath } from "../Domain/path-policy.ts"
import { type KnowledgePack } from "../Domain/knowledge-pack.ts"
import { type SignedKnowledgePackEnvelope } from "../Domain/signed-knowledge-pack.ts"
import {
  loadSignedKnowledgePackEnvelope,
  type KnowledgePackSignatureVerifier,
} from "../Application/signed-knowledge-pack-loading.ts"

export type LoadedPinnedKnowledgePack = {
  location_id: string
  location_kind: KnowledgePackChannelVisibility
  channel_id: string
  pin: KnowledgePackPin
  pack: KnowledgePack
  canonical_sha256: string
  signed_at: string
  channel_scope: KnowledgePackChannelManifest["scope"]
  migration: KnowledgePackChannelManifest["migration"]
}

export type SignedKnowledgePackLocation = {
  id: string
  kind: KnowledgePackChannelVisibility
  root: string
}

export class LocalSignedKnowledgePackStore {
  constructor(
    private readonly root: string,
    private readonly options: { locations?: SignedKnowledgePackLocation[] } = {},
  ) {}

  async readPinned(input: {
    location?: string
    channel: string
    pack_id: string
    expected_schema_version: number
    verify_signature: KnowledgePackSignatureVerifier
  }): Promise<LoadedPinnedKnowledgePack> {
    if (!isSafeFileName(input.channel)) throw new Error("knowledge pack channel must be a safe file name")
    if (input.location && !isSafeFileName(input.location)) throw new Error("knowledge pack location must be a safe id")

    const location = this.locationFor(input.location ?? "default")
    const channel = requireKnowledgePackChannelManifest(
      await Bun.file(join(location.root, "channels", `${input.channel}.json`)).json(),
    )
    if (channel.scope.visibility !== location.kind) {
      throw new Error(
        `knowledge pack channel ${channel.id} visibility ${channel.scope.visibility} does not match location ${location.id}`,
      )
    }
    if (channel.compatibility.pack_schema_version !== input.expected_schema_version) {
      throw new Error(
        `knowledge pack channel ${channel.id} requires pack schema version ${channel.compatibility.pack_schema_version}`,
      )
    }

    const pin = channel.pins.find((candidate) => candidate.pack_id === input.pack_id)
    if (!pin) throw new Error(`knowledge pack channel ${channel.id} has no pin for ${input.pack_id}`)
    if (!isSafeRepoRelativePath(pin.envelope_path)) {
      throw new Error(`knowledge pack pin ${pin.pack_id}@${pin.version} envelope path must be repo-relative`)
    }

    const loaded = loadSignedKnowledgePackEnvelope({
      envelope: (await Bun.file(join(location.root, pin.envelope_path)).json()) as SignedKnowledgePackEnvelope,
      trusted_signers: channel.trust.trusted_signers,
      expected_schema_version: input.expected_schema_version,
      verify_signature: input.verify_signature,
    })
    if (loaded.pack.id !== pin.pack_id || loaded.pack.version !== pin.version) {
      throw new Error(`pinned pack identity ${pin.pack_id}@${pin.version} does not match signed envelope`)
    }
    if (loaded.signer.id !== pin.signer_id) {
      throw new Error(`pinned signer ${pin.signer_id} does not match signed envelope`)
    }
    if (loaded.canonical_sha256 !== pin.canonical_sha256) {
      throw new Error(`pinned digest for ${pin.pack_id}@${pin.version} does not match signed envelope`)
    }

    return {
      location_id: location.id,
      location_kind: location.kind,
      channel_id: channel.id,
      pin,
      pack: loaded.pack,
      canonical_sha256: loaded.canonical_sha256,
      signed_at: loaded.signed_at,
      channel_scope: channel.scope,
      migration: channel.migration,
    }
  }

  private locationFor(id: string): SignedKnowledgePackLocation {
    if (id === "default") return { id: "default", kind: "public", root: this.root }
    const location = this.options.locations?.find((candidate) => candidate.id === id)
    if (!location) throw new Error(`knowledge pack location ${id} is not configured`)
    return location
  }
}

function isSafeFileName(value: string) {
  return /^[a-zA-Z0-9_.-]+$/.test(value) && value !== "." && value !== ".."
}
