import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createTelemetryCollectorDeploymentPlan,
  createTelemetryCollectorService,
  createTelemetryEnvelope,
  dogfoodKnowledgePack,
  redactTelemetryEnvelope,
  type KnowledgeBaseObservation,
  type QuarantinedTelemetryRecord,
  type TelemetryBundle,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import { HttpTelemetryIngestionSink } from "../src/modules/agent-mode/Infrastructure/http-telemetry-ingestion-sink.ts"
import {
  createLocalKnowledgeBaseStorageOperations,
  LocalKnowledgeBaseStore,
} from "../src/modules/agent-mode/Infrastructure/local-knowledge-base-store.ts"
import {
  startTelemetryCollectorHttpServer,
  validateTelemetryCollectorHttpServerConfig,
} from "../src/modules/agent-mode/Infrastructure/telemetry-collector-http-server.ts"

const repoRoot = join(import.meta.dir, "..", "..", "..")

describe("agent mode telemetry collector service", () => {
  test("accepts hosted or self-hosted telemetry bundles through the ingestion boundary", async () => {
    const store = memoryKnowledgeBaseStore()
    const collector = createTelemetryCollectorService({
      store,
      source_for_request: (request) => ({
        id: request.headers["x-performance-lab-source-id"] ?? "anonymous",
        kind: "team",
        trust: "trusted-team",
      }),
      now: () => new Date("2026-06-14T00:00:00.000Z"),
    })

    const response = await collector.handle({
      method: "POST",
      path: "/v1/bundles",
      headers: {
        "content-type": "application/json",
        "x-performance-lab-source-id": "team-alpha",
      },
      body: JSON.stringify(learningBundle()),
    })

    expect(response).toEqual({
      status: 202,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status: "ingested",
        bundle_id: "bundle-learning",
        accepted: 1,
        quarantined: 0,
        observation_ids: ["bundle-learning:telemetry-1:failing_tests"],
        quarantine_ids: [],
      }),
    })
    expect(await store.readObservations()).toHaveLength(1)
    expect(await store.readQuarantine()).toEqual([])
  })

  test("quarantines valid learning bundles from anonymous collector sources", async () => {
    const store = memoryKnowledgeBaseStore()
    const collector = createTelemetryCollectorService({
      store,
      now: () => new Date("2026-06-14T00:00:00.000Z"),
    })

    const response = await collector.handle({
      method: "POST",
      path: "/v1/bundles",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(learningBundle()),
    })

    expect(response.status).toBe(202)
    expect(JSON.parse(response.body)).toMatchObject({
      accepted: 0,
      quarantined: 1,
    })
    expect(await store.readObservations()).toEqual([])
    expect((await store.readQuarantine())[0]?.reasons).toContain("knowledge base source must be trusted")
  })

  test("rejects malformed collector requests before writing knowledge-base records", async () => {
    const store = memoryKnowledgeBaseStore()
    const collector = createTelemetryCollectorService({ store, max_body_bytes: 32 })

    await expect(
      collector.handle({
        method: "GET",
        path: "/v1/bundles",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(learningBundle()),
      }),
    ).resolves.toMatchObject({ status: 405 })
    await expect(
      collector.handle({
        method: "POST",
        path: "/v1/other",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(learningBundle()),
      }),
    ).resolves.toMatchObject({ status: 404 })
    await expect(
      collector.handle({
        method: "POST",
        path: "/v1/bundles",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify(learningBundle()),
      }),
    ).resolves.toMatchObject({ status: 415 })
    await expect(
      collector.handle({
        method: "POST",
        path: "/v1/bundles",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    ).resolves.toMatchObject({ status: 400, body: JSON.stringify({ error: "telemetry bundle body must be valid JSON" }) })
    await expect(
      collector.handle({
        method: "POST",
        path: "/v1/bundles",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(learningBundle()),
      }),
    ).resolves.toMatchObject({ status: 413 })

    expect(await store.readObservations()).toEqual([])
    expect(await store.readQuarantine()).toEqual([])
  })

  test("enforces collector auth and rate-limit policy before telemetry ingestion", async () => {
    const store = memoryKnowledgeBaseStore()
    const collector = createTelemetryCollectorService({
      store,
      now: () => new Date("2026-06-14T00:00:00.000Z"),
      auth: {
        mode: "bearer",
        tokens: {
          "team-token": { id: "team-alpha", kind: "team", trust: "trusted-team" },
        },
      },
      rate_limit: {
        max_requests: 1,
        window_ms: 60_000,
      },
    })
    const request = {
      method: "POST",
      path: "/v1/bundles",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(learningBundle()),
    }

    await expect(collector.handle(request)).resolves.toMatchObject({
      status: 401,
      body: JSON.stringify({ error: "telemetry collector requires bearer authorization" }),
    })
    await expect(
      collector.handle({ ...request, headers: { ...request.headers, authorization: "Bearer wrong-token" } }),
    ).resolves.toMatchObject({
      status: 403,
      body: JSON.stringify({ error: "telemetry collector token is not authorized" }),
    })
    await expect(
      collector.handle({ ...request, headers: { ...request.headers, authorization: "Bearer team-token" } }),
    ).resolves.toMatchObject({ status: 202 })
    await expect(
      collector.handle({ ...request, headers: { ...request.headers, authorization: "Bearer team-token" } }),
    ).resolves.toMatchObject({
      status: 429,
      body: JSON.stringify({ error: "telemetry collector rate limit exceeded" }),
    })

    expect(await store.readObservations()).toHaveLength(1)
    expect(await store.readQuarantine()).toEqual([])
  })

  test("packages a loopback HTTP collector with health, auth, and graceful shutdown", async () => {
    const store = memoryKnowledgeBaseStore()
    const server = startTelemetryCollectorHttpServer({
      hostname: "127.0.0.1",
      port: 0,
      store,
      auth: {
        mode: "bearer",
        tokens: {
          "team-token": { id: "team-alpha", kind: "team", trust: "trusted-team" },
        },
      },
      rate_limit: { max_requests: 2, window_ms: 60_000 },
      now: () => new Date("2026-06-14T00:00:00.000Z"),
    })

    try {
      const health = await fetch(new URL("/healthz", server.url))
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({
        status: "ok",
        service: "performance-lab-telemetry-collector",
      })

      const result = await new HttpTelemetryIngestionSink({
        endpoint: new URL("/v1/bundles", server.url).toString(),
        bearer_token: "team-token",
      }).submit(learningBundle())

      expect(result).toMatchObject({ status: "submitted", sink_id: "http-ingestion" })
      expect(await store.readObservations()).toHaveLength(1)
      expect(await store.readQuarantine()).toEqual([])
    } finally {
      server.stop(true)
    }
  })

  test("fails closed before binding unsafe collector deployment configuration", () => {
    const store = memoryKnowledgeBaseStore()
    const invalidConfig = {
      hostname: "0.0.0.0",
      port: 0,
      store,
      auth: { mode: "none" as const },
      rate_limit: { max_requests: 0, window_ms: 60_000 },
    }

    expect(validateTelemetryCollectorHttpServerConfig(invalidConfig)).toEqual([
      "telemetry collector hostname must be loopback",
      "telemetry collector requires bearer auth before ingestion",
      "telemetry collector rate limit max_requests must be positive",
    ])
    expect(() => startTelemetryCollectorHttpServer(invalidConfig)).toThrow(
      "telemetry collector config invalid: telemetry collector hostname must be loopback; telemetry collector requires bearer auth before ingestion; telemetry collector rate limit max_requests must be positive",
    )
  })

  test("runs local collector storage operations for backup, restore, rotation, and compaction", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-collector-store-"))
    const backup = await mkdtemp(join(tmpdir(), "performance-lab-collector-backup-"))
    const archive = await mkdtemp(join(tmpdir(), "performance-lab-collector-archive-"))
    const store = new LocalKnowledgeBaseStore(root)
    const operations = createLocalKnowledgeBaseStorageOperations(root)

    try {
      await operations.initialize()
      const collector = createTelemetryCollectorService({
        store,
        now: () => new Date("2026-06-14T00:00:00.000Z"),
        auth: {
          mode: "bearer",
          tokens: {
            "team-token": { id: "team-alpha", kind: "team", trust: "trusted-team" },
          },
        },
      })
      const authorizedRequest = {
        method: "POST",
        path: "/v1/bundles",
        headers: { "content-type": "application/json", authorization: "Bearer team-token" },
        body: JSON.stringify(learningBundle()),
      }

      await collector.handle(authorizedRequest)
      await collector.handle(authorizedRequest)
      await createTelemetryCollectorService({
        store,
        now: () => new Date("2026-06-14T00:00:00.000Z"),
      }).handle({
        method: "POST",
        path: "/v1/bundles",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(learningBundle()),
      })

      expect(await store.readObservations()).toHaveLength(2)
      expect(await store.readQuarantine()).toHaveLength(1)

      await operations.compactTrustedObservations()
      expect(await store.readObservations()).toHaveLength(1)

      const backupResult = await operations.backup(backup)
      expect(backupResult.files).toEqual(["knowledge-observations.jsonl", "telemetry-quarantine.jsonl"])

      await rm(root, { recursive: true, force: true })
      await operations.restore(backup)
      expect(await store.readObservations()).toHaveLength(1)
      expect(await store.readQuarantine()).toHaveLength(1)

      const rotation = await operations.rotateQuarantine(archive, new Date("2026-06-14T00:00:00.000Z"))
      expect(await store.readQuarantine()).toEqual([])
      expect(await readFile(rotation.archive_path, "utf8")).toContain("bundle-learning")
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(backup, { recursive: true, force: true })
      await rm(archive, { recursive: true, force: true })
    }
  })

  test("publishes hosted and self-hosted collector deployment operations and runbook steps", () => {
    expect(createTelemetryCollectorDeploymentPlan()).toEqual({
      schema_version: 1,
      product: "performance-lab",
      purpose: "telemetry-collector-deployment-plan",
      deployment_modes: ["hosted", "self-hosted"],
      default_network_policy: "https-or-loopback-http-only",
      auth: {
        required: true,
        supported: ["bearer-token"],
        source_mapping: "token-to-knowledge-base-source",
      },
      rate_limit: {
        required: true,
        default_window_ms: 60_000,
        default_max_requests: 60,
        key: "authorized-source-id",
      },
      storage_operations: [
        "initialize-append-only-knowledge-base",
        "backup-observations-and-quarantine",
        "restore-from-backup",
        "rotate-quarantine-log",
        "compact-trusted-observations",
      ],
      runbook_steps: [
        "provision-storage",
        "configure-auth-token-map",
        "set-rate-limit-policy",
        "run-local-json-smoke",
        "review-quarantine-before-promotion",
        "backup-before-upgrade",
      ],
      safety: {
        telemetry_default: "off",
        accepts_only_redacted_bundles: true,
        autonomous_repair_enabled: false,
      },
    })
  })

  test("documents hosted and self-hosted collector deployment runbooks", () => {
    const runbook = readFileSync(join(repoRoot, "docs", "telemetry-collector-runbook.md"), "utf8")

    expect(runbook).toContain("Telemetry Collector Runbook")
    expect(runbook).toContain("Hosted deployment")
    expect(runbook).toContain("Self-hosted deployment")
    expect(runbook).toContain("bearer token")
    expect(runbook).toContain("rate limit")
    expect(runbook).toContain("initialize-append-only-knowledge-base")
    expect(runbook).toContain("backup-observations-and-quarantine")
    expect(runbook).toContain("restore-from-backup")
    expect(runbook).toContain("rotate-quarantine-log")
    expect(runbook).toContain("compact-trusted-observations")
    expect(runbook).toContain("review quarantine")
  })
})

function memoryKnowledgeBaseStore() {
  const observations: KnowledgeBaseObservation[] = []
  const quarantined: QuarantinedTelemetryRecord[] = []
  return {
    appendObservation: async (record: KnowledgeBaseObservation) => {
      observations.push(record)
    },
    appendQuarantine: async (record: QuarantinedTelemetryRecord) => {
      quarantined.push(record)
    },
    readObservations: async () => observations,
    readQuarantine: async () => quarantined,
  }
}

function learningBundle(): TelemetryBundle {
  return {
    schema_version: 1,
    id: "bundle-learning",
    created_at: "2026-06-13T00:00:00.000Z",
    sink: { id: "http-ingestion", kind: "http-ingestion" },
    consent_record: {
      schema_version: 1,
      id: "consent-bundle-learning",
      time: "2026-06-13T00:00:00.000Z",
      consent: "knowledge-pack-learning",
      sink_id: "http-ingestion",
      pack_id: dogfoodKnowledgePack.id,
      pack_version: dogfoodKnowledgePack.version,
    },
    envelopes: [redactTelemetryEnvelope(telemetryEnvelope())],
  }
}

function telemetryEnvelope() {
  return createTelemetryEnvelope({
    id: "telemetry-1",
    time: "2026-06-13T00:00:00.000Z",
    consent: "knowledge-pack-learning",
    pack_id: dogfoodKnowledgePack.id,
    pack_version: dogfoodKnowledgePack.version,
    finding_id: "summary-alias",
    heuristic_id: "summary-label-alias-regression",
    playbook_id: "preserve-label-aliases-with-collision-tests",
    verification_workload: "opencode-memory-harness",
    outcome: "accepted",
    metrics: [{ metric: "failing_tests", before: 2, after: 0 }],
    metadata: {
      platform: "win32",
      runtime: "bun",
      app: "opencode",
      framework: "performance-lab",
      source_trust: "trusted-team",
    },
  })
}
