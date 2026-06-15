import { describe, expect, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  dogfoodKnowledgePack,
  evaluateModel,
  createSignedKnowledgePackReleaseArtifact,
  loadSignedKnowledgePackEnvelope,
  promoteKnowledgePackCandidate,
  requireSignedKnowledgePackReleaseArtifact,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  signKnowledgePackEnvelope,
  verifyEd25519KnowledgePackSignature,
} from "../src/modules/agent-mode/Infrastructure/ed25519-knowledge-pack-signatures.ts"
import { LocalSignedKnowledgePackStore } from "../src/modules/agent-mode/Infrastructure/local-signed-knowledge-pack-store.ts"
import { createEvidenceRecord } from "../src/contracts/index.ts"

describe("agent mode signed knowledge packs", () => {
  test("rejects tampered or untrusted signed pack envelopes before promotion", () => {
    const keys = signingKeys()
    const candidate = { ...dogfoodKnowledgePack, version: "0.2.0" }
    const envelope = signKnowledgePackEnvelope({
      pack: candidate,
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })

    expect(() =>
      loadSignedKnowledgePackEnvelope({
        envelope: { ...envelope, pack: { ...candidate, version: "0.3.0" } },
        trusted_signers: [{ id: "trusted-local", algorithm: "ed25519", public_key_pem: keys.public_key_pem }],
        expected_schema_version: dogfoodKnowledgePack.schema_version,
        verify_signature: verifyEd25519KnowledgePackSignature,
      }),
    ).toThrow("knowledge pack digest does not match canonical payload")

    expect(() =>
      loadSignedKnowledgePackEnvelope({
        envelope: { ...envelope, signature: { ...envelope.signature, signer_id: "unknown" } },
        trusted_signers: [{ id: "trusted-local", algorithm: "ed25519", public_key_pem: keys.public_key_pem }],
        expected_schema_version: dogfoodKnowledgePack.schema_version,
        verify_signature: verifyEd25519KnowledgePackSignature,
      }),
    ).toThrow("knowledge pack signer unknown is not trusted")
  })

  test("loads a trusted signed candidate and sends it through promotion governance", () => {
    const keys = signingKeys()
    const candidate = { ...dogfoodKnowledgePack, version: "0.2.0" }
    const loaded = loadSignedKnowledgePackEnvelope({
      envelope: signKnowledgePackEnvelope({
        pack: candidate,
        signer_id: "trusted-local",
        private_key_pem: keys.private_key_pem,
        signed_at: "2026-06-13T00:00:00.000Z",
      }),
      trusted_signers: [{ id: "trusted-local", algorithm: "ed25519", public_key_pem: keys.public_key_pem }],
      expected_schema_version: dogfoodKnowledgePack.schema_version,
      verify_signature: verifyEd25519KnowledgePackSignature,
    })
    const corpus = {
      schema_version: 1,
      id: "signed-pack-corpus",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
      cases: [summaryAliasCase()],
    }
    const baseline = evaluateModel({ pack: dogfoodKnowledgePack, cases: corpus.cases, top_k: 1 })

    const decision = promoteKnowledgePackCandidate({
      current: dogfoodKnowledgePack,
      candidate: loaded.pack,
      corpus,
      baseline_report: baseline,
      thresholds: {
        minimum_cause_top1_accuracy: 1,
        maximum_cause_top1_regression: 0,
        minimum_playbook_top1_accuracy: 1,
        maximum_calibration_error: 1,
      },
      provenance: { source: "manual-review", description: `signed by ${loaded.signer.id}`, created_by: "agent" },
    })

    expect(loaded).toMatchObject({
      signer: { id: "trusted-local", algorithm: "ed25519" },
      canonical_sha256: expect.stringContaining("sha256:"),
      signed_at: "2026-06-13T00:00:00.000Z",
    })
    expect(decision).toMatchObject({ approved: true, reasons: [] })
  })

  test("loads a pinned on-disk pack through a trusted channel manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-"))
    const keys = signingKeys()
    const envelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.2.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })

    try {
      await writePackStore(root, keys.public_key_pem, envelope)

      const loaded = await new LocalSignedKnowledgePackStore(root).readPinned({
        channel: "stable",
        pack_id: dogfoodKnowledgePack.id,
        expected_schema_version: dogfoodKnowledgePack.schema_version,
        verify_signature: verifyEd25519KnowledgePackSignature,
      })

      expect(loaded).toMatchObject({
        channel_id: "stable",
        pin: {
          pack_id: dogfoodKnowledgePack.id,
          version: "0.2.0",
          signer_id: "trusted-local",
        },
        pack: { id: dogfoodKnowledgePack.id, version: "0.2.0" },
        signed_at: "2026-06-13T00:00:00.000Z",
      })
      expect(loaded.canonical_sha256).toBe(envelope.signature.canonical_sha256)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("loads pinned packs from explicit team and private channel locations", async () => {
    const publicRoot = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-public-"))
    const teamRoot = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-team-"))
    const privateRoot = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-private-"))
    const keys = signingKeys()
    const publicEnvelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.2.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })
    const teamEnvelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.3.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-14T00:00:00.000Z",
    })
    const privateEnvelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.4.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-15T00:00:00.000Z",
    })

    try {
      await writePackStore(publicRoot, keys.public_key_pem, publicEnvelope)
      await writePackStore(teamRoot, keys.public_key_pem, teamEnvelope, teamEnvelope.signature.canonical_sha256, {
        channel: "team-stable",
        visibility: "team",
        owner_id: "team-alpha",
      })
      await writePackStore(privateRoot, keys.public_key_pem, privateEnvelope, privateEnvelope.signature.canonical_sha256, {
        channel: "private-stable",
        visibility: "private",
        owner_id: "wilson",
      })

      const store = new LocalSignedKnowledgePackStore(publicRoot, {
        locations: [
          { id: "team-alpha", kind: "team", root: teamRoot },
          { id: "wilson-private", kind: "private", root: privateRoot },
        ],
      })

      await expect(
        store.readPinned({
          location: "default",
          channel: "stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).resolves.toMatchObject({ location_id: "default", location_kind: "public", pack: { version: "0.2.0" } })
      await expect(
        store.readPinned({
          location: "team-alpha",
          channel: "team-stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).resolves.toMatchObject({ location_id: "team-alpha", location_kind: "team", pack: { version: "0.3.0" } })
      await expect(
        store.readPinned({
          location: "wilson-private",
          channel: "private-stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).resolves.toMatchObject({ location_id: "wilson-private", location_kind: "private", pack: { version: "0.4.0" } })
    } finally {
      await rm(publicRoot, { recursive: true, force: true })
      await rm(teamRoot, { recursive: true, force: true })
      await rm(privateRoot, { recursive: true, force: true })
    }
  })

  test("rejects private or team channels when manifest visibility does not match the configured location", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-scope-"))
    const keys = signingKeys()
    const envelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.3.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-14T00:00:00.000Z",
    })

    try {
      await writePackStore(root, keys.public_key_pem, envelope, envelope.signature.canonical_sha256, {
        channel: "private-stable",
        visibility: "private",
        owner_id: "wilson",
      })

      await expect(
        new LocalSignedKnowledgePackStore("unused", {
          locations: [{ id: "team-alpha", kind: "team", root }],
        }).readPinned({
          location: "team-alpha",
          channel: "private-stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).rejects.toThrow("knowledge pack channel private-stable visibility private does not match location team-alpha")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("creates a signed release artifact that binds a channel pin to the envelope", () => {
    const keys = signingKeys()
    const envelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.2.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })
    const channel = channelManifest(keys.public_key_pem, envelope)

    expect(
      createSignedKnowledgePackReleaseArtifact({
        channel,
        envelope,
        created_at: "2026-06-14T00:00:00.000Z",
        notes: ["first signed release artifact"],
      }),
    ).toMatchObject({
      schema_version: 1,
      release: {
        id: "release-stable-performance-lab-dogfood-0.2.0",
        channel_id: "stable",
        pack_id: dogfoodKnowledgePack.id,
        version: "0.2.0",
        canonical_sha256: envelope.signature.canonical_sha256,
        signer_id: "trusted-local",
      },
      channel: { id: "stable" },
      envelope: { pack: { id: dogfoodKnowledgePack.id, version: "0.2.0" } },
    })

    expect(() =>
      requireSignedKnowledgePackReleaseArtifact({
        schema_version: 1,
        release: {
          id: "release-stable-performance-lab-dogfood-0.2.0",
          channel_id: "stable",
          pack_id: dogfoodKnowledgePack.id,
          version: "0.2.0",
          canonical_sha256: "sha256:wrong",
          signer_id: "trusted-local",
          created_at: "2026-06-14T00:00:00.000Z",
          notes: [],
        },
        channel,
        envelope,
      }),
    ).toThrow("release artifact digest does not match signed envelope")
  })

  test("rejects pinned on-disk packs when the channel digest does not match", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-"))
    const keys = signingKeys()
    const envelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.2.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })

    try {
      await writePackStore(root, keys.public_key_pem, envelope, "sha256:wrong")

      await expect(
        new LocalSignedKnowledgePackStore(root).readPinned({
          channel: "stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).rejects.toThrow("pinned digest for performance-lab-dogfood@0.2.0 does not match signed envelope")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects channel names that escape the channel directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-pack-store-channel-"))
    const keys = signingKeys()
    const envelope = signKnowledgePackEnvelope({
      pack: { ...dogfoodKnowledgePack, version: "0.2.0" },
      signer_id: "trusted-local",
      private_key_pem: keys.private_key_pem,
      signed_at: "2026-06-13T00:00:00.000Z",
    })

    try {
      await writePackStore(root, keys.public_key_pem, envelope)
      await writeFile(join(root, "stable.json"), await readFile(join(root, "channels", "stable.json"), "utf8"))

      await expect(
        new LocalSignedKnowledgePackStore(root).readPinned({
          channel: "../stable",
          pack_id: dogfoodKnowledgePack.id,
          expected_schema_version: dogfoodKnowledgePack.schema_version,
          verify_signature: verifyEd25519KnowledgePackSignature,
        }),
      ).rejects.toThrow("knowledge pack channel must be a safe file name")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function signingKeys() {
  const keys = generateKeyPairSync("ed25519")
  return {
    private_key_pem: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    public_key_pem: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  }
}

async function writePackStore(
  root: string,
  public_key_pem: string,
  envelope: ReturnType<typeof signKnowledgePackEnvelope>,
  canonical_sha256 = envelope.signature.canonical_sha256,
  options: {
    channel?: string
    visibility?: "public" | "team" | "private"
    owner_id?: string
  } = {},
) {
  await mkdir(join(root, "channels"), { recursive: true })
  await mkdir(join(root, "packs", envelope.pack.id, envelope.pack.version), { recursive: true })
  await Bun.write(
    join(root, "packs", envelope.pack.id, envelope.pack.version, "envelope.json"),
    `${JSON.stringify(envelope, null, 2)}\n`,
  )
  await Bun.write(
    join(root, "channels", `${options.channel ?? "stable"}.json`),
    `${JSON.stringify(
      channelManifest(public_key_pem, envelope, canonical_sha256, options),
      null,
      2,
    )}\n`,
  )
}

function channelManifest(
  public_key_pem: string,
  envelope: ReturnType<typeof signKnowledgePackEnvelope>,
  canonical_sha256 = envelope.signature.canonical_sha256,
  options: {
    channel?: string
    visibility?: "public" | "team" | "private"
    owner_id?: string
  } = {},
) {
  return {
    schema_version: 1 as const,
    id: options.channel ?? "stable",
    description: "Stable signed Performance Lab packs.",
    compatibility: { pack_schema_version: 1, runner: "@performance-lab/runner" },
    migration: { from_version: "0.1.0", notes: ["minor seed pack update"] },
    scope: { visibility: options.visibility ?? "public", ...(options.owner_id ? { owner_id: options.owner_id } : {}) },
    trust: {
      trusted_signers: [{ id: "trusted-local", algorithm: "ed25519" as const, public_key_pem }],
    },
    pins: [
      {
        pack_id: envelope.pack.id,
        version: envelope.pack.version,
        envelope_path: `packs/${envelope.pack.id}/${envelope.pack.version}/envelope.json`,
        canonical_sha256,
        signer_id: "trusted-local",
      },
    ],
  }
}

function summaryAliasCase() {
  return {
    id: "summary-alias",
    evidence: createEvidenceRecord({
      finding_id: "summary-alias",
      measured_facts: [{ metric: "failing_tests", before: 2, after: 0, unit: "count" }],
      symptoms: [
        { id: "legacy-alias-missing", confidence: 0.9 },
        { id: "label-collision-risk", confidence: 0.7 },
      ],
      hypotheses: [],
      repairs: [],
      verification: { workload: "opencode-memory-harness", minimum_improvement_ratio: 1 },
    }),
    expected_causes: ["summary-label-alias-regression"],
    expected_playbooks: ["preserve-label-aliases-with-collision-tests"],
    accepted: true,
  }
}
