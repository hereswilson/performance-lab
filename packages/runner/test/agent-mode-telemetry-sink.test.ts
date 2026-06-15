import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createTelemetryEnvelope,
  dogfoodKnowledgePack,
  exportTelemetryBundle,
  redactTelemetryEnvelope,
  validateTelemetryBundle,
  type TelemetryBundle,
  type TelemetrySink,
} from "../src/modules/agent-mode/PublicAPI/index.ts"
import {
  GitHubTelemetryContributionSink,
  type GitHubTelemetryContributionClient,
} from "../src/modules/agent-mode/Infrastructure/github-telemetry-contribution-sink.ts"
import { HttpTelemetryIngestionSink } from "../src/modules/agent-mode/Infrastructure/http-telemetry-ingestion-sink.ts"
import { LocalTelemetryFileSink } from "../src/modules/agent-mode/Infrastructure/local-telemetry-file-sink.ts"

describe("agent mode telemetry sinks", () => {
  test("does not call a sink when consent or redaction policy fails", async () => {
    const submitted: unknown[] = []
    const sink: TelemetrySink = {
      id: "test-sink",
      kind: "local-file",
      submit: async (bundle) => {
        submitted.push(bundle)
        return { status: "submitted", sink_id: "test-sink", location: "memory" }
      },
    }

    const result = await exportTelemetryBundle({
      id: "bundle-denied",
      consent: "none",
      sink,
      envelopes: [telemetryEnvelope()],
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })

    expect(result).toEqual({
      status: "rejected",
      sink_id: "test-sink",
      reasons: [
        "explicit telemetry consent is required",
        "telemetry envelope must be redacted before export",
        "telemetry envelope must be upload eligible after redaction",
        "telemetry metadata contains forbidden field project_path",
        "telemetry metadata contains forbidden field command_line",
      ],
    })
    expect(submitted).toEqual([])
  })

  test("writes policy-approved bundles and consent records through the local-file sink", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-telemetry-"))

    try {
      const result = await exportTelemetryBundle({
        id: "bundle-approved",
        consent: "diagnostic-outcomes",
        sink: new LocalTelemetryFileSink(join(root, "telemetry")),
        envelopes: [redactTelemetryEnvelope(telemetryEnvelope())],
        now: () => new Date("2026-06-13T00:00:00.000Z"),
      })

      expect(result).toEqual({
        status: "submitted",
        sink_id: "local-file",
        location: join(root, "telemetry", "bundle-approved.json"),
      })

      const bundle = JSON.parse(await readFile(join(root, "telemetry", "bundle-approved.json"), "utf8"))
      const consent = JSON.parse(await readFile(join(root, "telemetry", "bundle-approved.consent.json"), "utf8"))

      expect(validateTelemetryBundle(bundle)).toEqual([])
      expect(bundle).toMatchObject({
        schema_version: 1,
        id: "bundle-approved",
        created_at: "2026-06-13T00:00:00.000Z",
        sink: { id: "local-file", kind: "local-file" },
        consent_record: {
          id: "consent-bundle-approved",
          consent: "diagnostic-outcomes",
          sink_id: "local-file",
        },
      })
      expect(consent).toEqual(bundle.consent_record)
      expect(JSON.stringify(bundle)).not.toContain("private-app")
      expect(JSON.stringify(bundle)).not.toContain("secret")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("rejects local telemetry bundle ids that would escape the output directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "performance-lab-telemetry-traversal-"))
    const outputDir = join(root, "telemetry")

    try {
      const result = await exportTelemetryBundle({
        id: "../escaped-bundle",
        consent: "diagnostic-outcomes",
        sink: new LocalTelemetryFileSink(outputDir),
        envelopes: [redactTelemetryEnvelope(telemetryEnvelope())],
        now: () => new Date("2026-06-13T00:00:00.000Z"),
      })

      expect(result).toEqual({
        status: "rejected",
        sink_id: "local-file",
        reasons: ["telemetry bundle id must be a safe file name"],
      })
      expect(await Bun.file(join(root, "escaped-bundle.json")).exists()).toBe(false)
      expect(await Bun.file(join(root, "escaped-bundle.consent.json")).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("bundle validation rejects unsafe envelopes before sink submission", () => {
    const redacted = redactTelemetryEnvelope(telemetryEnvelope("knowledge-pack-learning"))

    expect(
      validateTelemetryBundle({
        schema_version: 1,
        id: "unsafe-bundle",
        created_at: "2026-06-13T00:00:00.000Z",
        sink: { id: "local-file", kind: "local-file" },
        consent_record: {
          schema_version: 1,
          id: "consent-unsafe-bundle",
          time: "2026-06-13T00:00:00.000Z",
          consent: "knowledge-pack-learning",
          sink_id: "local-file",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
        },
        envelopes: [
          {
            ...redacted,
            metadata: { ...redacted.metadata, command_line: "bun run dev --token secret" },
          },
        ],
      }),
      ).toEqual(["telemetry metadata contains forbidden field command_line"])
  })

  test("opens a GitHub contribution PR only for locally validated telemetry bundles", async () => {
    const operations: Array<
      | { kind: "branch"; branch: string; base_branch: string }
      | { kind: "file"; path: string; content: string }
      | { kind: "pr"; title: string; body: string; head: string; base: string }
    > = []
    const client: GitHubTelemetryContributionClient = {
      createBranch: async (input) => {
        operations.push({ kind: "branch", branch: input.branch, base_branch: input.base_branch })
      },
      putFile: async (input) => {
        operations.push({ kind: "file", path: input.path, content: input.content })
      },
      openPullRequest: async (input) => {
        operations.push({ kind: "pr", title: input.title, body: input.body, head: input.head, base: input.base })
        return { url: "https://github.com/example/performance-lab/pull/42" }
      },
    }

    const result = await exportTelemetryBundle({
      id: "bundle-approved",
      consent: "knowledge-pack-learning",
      sink: new GitHubTelemetryContributionSink({
        owner: "example",
        repo: "performance-lab",
        base_branch: "main",
        client,
      }),
      envelopes: [redactTelemetryEnvelope(telemetryEnvelope("knowledge-pack-learning"))],
      now: () => new Date("2026-06-13T00:00:00.000Z"),
    })

    expect(result).toEqual({
      status: "submitted",
      sink_id: "github-pr",
      location: "https://github.com/example/performance-lab/pull/42",
    })
    expect(operations.map((operation) => operation.kind)).toEqual(["branch", "file", "file", "pr"])
    expect(operations).toContainEqual({
      kind: "branch",
      branch: "performance-lab-telemetry-bundle-approved",
      base_branch: "main",
    })
    expect(
      operations.filter((operation): operation is Extract<(typeof operations)[number], { kind: "file" }> => operation.kind === "file")
        .map((operation) => operation.path),
    ).toEqual([
      "telemetry-contributions/bundle-approved/bundle.json",
      "telemetry-contributions/bundle-approved/consent.json",
    ])
    expect(JSON.stringify(operations)).not.toContain("private-app")
    expect(JSON.stringify(operations)).not.toContain("secret")
    expect(operations.at(-1)).toMatchObject({
      kind: "pr",
      title: "Add Performance Lab telemetry bundle bundle-approved",
      body: expect.stringContaining("Local validation: passed"),
      head: "performance-lab-telemetry-bundle-approved",
      base: "main",
    })
  })

  test("GitHub contribution sink fails before client calls when local validation fails", async () => {
    const operations: unknown[] = []
    const sink = new GitHubTelemetryContributionSink({
      owner: "example",
      repo: "performance-lab",
      base_branch: "main",
      client: {
        createBranch: async () => {
          operations.push("branch")
        },
        putFile: async () => {
          operations.push("file")
        },
        openPullRequest: async () => {
          operations.push("pr")
          return { url: "https://github.com/example/performance-lab/pull/42" }
        },
      },
    })

    await expect(
      sink.submit({
        schema_version: 1,
        id: "unsafe-bundle",
        created_at: "2026-06-13T00:00:00.000Z",
        sink: { id: "github-pr", kind: "github-pr" },
        consent_record: {
          schema_version: 1,
          id: "consent-unsafe-bundle",
          time: "2026-06-13T00:00:00.000Z",
          consent: "knowledge-pack-learning",
          sink_id: "github-pr",
          pack_id: dogfoodKnowledgePack.id,
          pack_version: dogfoodKnowledgePack.version,
        },
        envelopes: [
          {
            ...redactTelemetryEnvelope(telemetryEnvelope("knowledge-pack-learning")),
            metadata: { platform: "win32", runtime: "bun", app: "opencode", command_line: "bun run secret" },
          },
        ],
      } satisfies TelemetryBundle),
    ).rejects.toThrow("telemetry bundle validation failed: telemetry metadata contains forbidden field command_line")
    expect(operations).toEqual([])
  })

  test("posts locally validated bundles to a hosted or self-hosted ingestion endpoint", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const sink = new HttpTelemetryIngestionSink({
      endpoint: "https://telemetry.example.test/v1/bundles",
      bearer_token: "team-token",
      fetch: async (url, init) => {
        requests.push({ url: String(url), init: init ?? {} })
        return { ok: true, status: 202, text: async () => "" }
      },
    })
    const bundle = {
      schema_version: 1,
      id: "bundle-approved",
      created_at: "2026-06-13T00:00:00.000Z",
      sink: { id: "http-ingestion", kind: "http-ingestion" },
      consent_record: {
        schema_version: 1,
        id: "consent-bundle-approved",
        time: "2026-06-13T00:00:00.000Z",
        consent: "knowledge-pack-learning",
        sink_id: "http-ingestion",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
      },
      envelopes: [redactTelemetryEnvelope(telemetryEnvelope("knowledge-pack-learning"))],
    } satisfies TelemetryBundle

    const result = await sink.submit(bundle)

    expect(result).toEqual({
      status: "submitted",
      sink_id: "http-ingestion",
      location: "https://telemetry.example.test/v1/bundles",
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe("https://telemetry.example.test/v1/bundles")
    expect(requests[0]?.init.method).toBe("POST")
    expect(requests[0]?.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer team-token" })
    expect(JSON.parse(String(requests[0]?.init.body))).toMatchObject({ id: "bundle-approved" })
  })

  test("HTTP ingestion sink fails closed before transport calls for unsafe endpoints or invalid bundles", async () => {
    const requests: unknown[] = []
    const unsafeSink = new HttpTelemetryIngestionSink({
      endpoint: "http://example.com/v1/bundles",
      fetch: async () => {
        requests.push("called")
        return { ok: true, status: 202, text: async () => "" }
      },
    })
    const validBundle = {
      schema_version: 1,
      id: "bundle-approved",
      created_at: "2026-06-13T00:00:00.000Z",
      sink: { id: "http-ingestion", kind: "http-ingestion" },
      consent_record: {
        schema_version: 1,
        id: "consent-bundle-approved",
        time: "2026-06-13T00:00:00.000Z",
        consent: "knowledge-pack-learning",
        sink_id: "http-ingestion",
        pack_id: dogfoodKnowledgePack.id,
        pack_version: dogfoodKnowledgePack.version,
      },
      envelopes: [redactTelemetryEnvelope(telemetryEnvelope("knowledge-pack-learning"))],
    } satisfies TelemetryBundle

    await expect(unsafeSink.submit(validBundle)).rejects.toThrow(
      "telemetry ingestion endpoint must use https or loopback http",
    )

    const validEndpointSink = new HttpTelemetryIngestionSink({
      endpoint: "https://telemetry.example.test/v1/bundles",
      fetch: async () => {
        requests.push("called")
        return { ok: true, status: 202, text: async () => "" }
      },
    })

    await expect(validEndpointSink.submit({ ...validBundle, id: "../bad" })).rejects.toThrow(
      "telemetry bundle validation failed: telemetry bundle id must be a safe file name",
    )
    expect(requests).toEqual([])
  })
})

function telemetryEnvelope(consent: "diagnostic-outcomes" | "knowledge-pack-learning" = "diagnostic-outcomes") {
  return createTelemetryEnvelope({
    id: "telemetry-1",
    time: "2026-06-13T00:00:00.000Z",
    consent,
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
      project_path: "C:/Users/Wilson/dev/repos/private-app",
      command_line: "bun run secret --token abc",
    },
  })
}
