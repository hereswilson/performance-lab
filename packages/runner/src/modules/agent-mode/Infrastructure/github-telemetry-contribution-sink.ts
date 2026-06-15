import { type TelemetrySink } from "../Application/telemetry-export.ts"
import { validateTelemetryBundle, type TelemetryBundle } from "../Domain/telemetry-bundle.ts"

export type GitHubTelemetryContributionClient = {
  createBranch: (input: {
    owner: string
    repo: string
    branch: string
    base_branch: string
  }) => Promise<void>
  putFile: (input: {
    owner: string
    repo: string
    branch: string
    path: string
    content: string
    message: string
  }) => Promise<void>
  openPullRequest: (input: {
    owner: string
    repo: string
    title: string
    body: string
    head: string
    base: string
  }) => Promise<{ url: string }>
}

export class GitHubTelemetryContributionSink implements TelemetrySink {
  readonly id = "github-pr"
  readonly kind = "github-pr"

  constructor(
    private readonly input: {
      owner: string
      repo: string
      base_branch: string
      client: GitHubTelemetryContributionClient
    },
  ) {}

  async submit(bundle: TelemetryBundle) {
    const validation = validateTelemetryBundle(bundle)
    if (validation.length > 0) throw new Error(`telemetry bundle validation failed: ${validation.join("; ")}`)

    const branch = `performance-lab-telemetry-${safeID(bundle.id)}`
    await this.input.client.createBranch({
      owner: this.input.owner,
      repo: this.input.repo,
      branch,
      base_branch: this.input.base_branch,
    })
    await this.input.client.putFile({
      owner: this.input.owner,
      repo: this.input.repo,
      branch,
      path: `telemetry-contributions/${safeID(bundle.id)}/bundle.json`,
      content: `${JSON.stringify(bundle, null, 2)}\n`,
      message: `Add Performance Lab telemetry bundle ${bundle.id}`,
    })
    await this.input.client.putFile({
      owner: this.input.owner,
      repo: this.input.repo,
      branch,
      path: `telemetry-contributions/${safeID(bundle.id)}/consent.json`,
      content: `${JSON.stringify(bundle.consent_record, null, 2)}\n`,
      message: `Add Performance Lab telemetry consent ${bundle.consent_record.id}`,
    })

    const pullRequest = await this.input.client.openPullRequest({
      owner: this.input.owner,
      repo: this.input.repo,
      title: `Add Performance Lab telemetry bundle ${bundle.id}`,
      body: pullRequestBody(bundle),
      head: branch,
      base: this.input.base_branch,
    })
    return {
      status: "submitted" as const,
      sink_id: this.id,
      location: pullRequest.url,
    }
  }
}

function pullRequestBody(bundle: TelemetryBundle) {
  return [
    `Telemetry bundle: ${bundle.id}`,
    `Consent record: ${bundle.consent_record.id}`,
    `Pack: ${bundle.consent_record.pack_id}@${bundle.consent_record.pack_version}`,
    `Envelopes: ${bundle.envelopes.length}`,
    "Local validation: passed",
  ].join("\n")
}

function safeID(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "bundle"
}
