# Telemetry Collector Runbook

The telemetry collector is an explicit opt-in hub for redacted knowledge-pack learning bundles. It must not be enabled by default, must not accept raw artifacts, and must not enable autonomous repair.

## Hosted deployment

Run the packaged collector behind an HTTPS reverse proxy. Bind the collector process to loopback, configure a bearer token map for each trusted source, and keep rate limit settings conservative until accepted and quarantined bundle volume is known.

Required startup controls:

- `--storage-root`: append-only local knowledge-base storage.
- `--host`: loopback host, normally `127.0.0.1`.
- `--port`: local collector port behind the reverse proxy.
- `--token` or `PERFORMANCE_LAB_TELEMETRY_COLLECTOR_TOKEN`: bearer token for the trusted source.
- `--source-id`: source identifier used in accepted observations.
- `--rate-limit` and `--rate-window-ms`: per-source rate limit controls.

Local describe smoke:

```sh
bun packages/runner/src/cli/telemetry-collector-entrypoint.ts --describe
```

## Self-hosted deployment

For a self-hosted collector, keep the same loopback-first network policy. Put TLS, request-size limits, IP allow lists, and log routing in the local reverse proxy. Store bearer tokens in the host secret manager and rotate them without committing them to repository files.

The collector accepts only `POST /v1/bundles`. Use `GET /healthz` or `GET /readyz` for local readiness checks.

## Storage Operations

Use the storage operation IDs from `createTelemetryCollectorDeploymentPlan()` as the deployment checklist:

- `initialize-append-only-knowledge-base`: create the observation and quarantine JSONL files before opening traffic.
- `backup-observations-and-quarantine`: copy both JSONL files and a backup manifest before upgrades or manual promotion reviews.
- `restore-from-backup`: restore both JSONL files from the same backup set.
- `rotate-quarantine-log`: archive the quarantine JSONL file after review and start a new empty quarantine log.
- `compact-trusted-observations`: remove duplicate trusted observations by stable observation ID after replay or repeated submissions.

## Runbook Steps

1. Provision storage with local filesystem permissions limited to the collector process.
2. Configure the bearer token map and record the non-secret source IDs.
3. Set the rate limit policy before accepting traffic.
4. Run local JSON smoke checks against `/healthz` and one authenticated `/v1/bundles` submission.
5. Review quarantine before promotion; review quarantine findings as useful state and do not delete rejected telemetry before review.
6. Backup before upgrade, then restore from backup if the new collector fails health or ingestion smoke.

## Safety Notes

Do not upload artifacts, heap snapshots, native diagnostics, process logs, prompts, command lines, paths, or environment details. Keep telemetry off unless an explicit consent flow allows a redacted knowledge-pack learning bundle. Log only bounded status, accepted counts, quarantined counts, auth failures, rate limit outcomes, and storage health.
