# Run Assessment Layers

Performance Lab keeps measurement mode separate from assessment scope.

Measurement mode answers what the runner measures during a workload:

- `memory`
- `speed`
- `combined`

Assessment layers answer which additional checks should be evaluated against the run evidence, target metadata, source scope, and configured verification commands. They must not create mode combinations such as `memory-security` or `speed-reliability`; every assessment can run with `memory`, `speed`, or `combined`.

## Assessment Catalog

| Assessment | Default profile | Purpose |
| --- | --- | --- |
| `correctness` | `regression` | Proves behavior still works before accepting performance or memory repairs. |
| `resources` | `process-counters` | Tracks CPU, disk, network, handles, sockets, threads, subprocesses, and runtime pressure beyond memory. |
| `security` | `passive` | Checks local security posture, dependency hygiene, config risk, secrets exposure, and safe scan boundaries. |
| `reliability` | `passive` | Detects crashes, timeouts, cleanup failures, open handles, flaky workloads, and long-run degradation. |
| `observability` | `passive` | Checks whether logs, metrics, traces, profiles, and structured errors are useful and safely captured. |
| `supply_chain` | `inventory` | Covers SBOM inventory, vulnerable dependencies, license risk, provenance, lockfile drift, and package integrity. |
| `startup` | `cold` | Measures cold start, warm start, time-to-ready, first useful response, frame drops, and tail latency. |
| `compatibility` | `declared` | Tracks operating system, runtime, browser, engine, language, and framework version coverage. |
| `accessibility` | `static` | Covers basic accessibility, layout instability, blocked interactions, readable errors, and UI responsiveness. |
| `agent_safety` | `policy` | Checks prompt, log, artifact, command, sandbox, provider, and repair-scope safety for agent workflows. |

## Policy

Security, supply-chain, observability, and agent-safety assessments are advisory in normal mode. They may produce evidence and diagnosis inputs, but they do not enable providers, repairs, telemetry export, or autonomous repair.

Correctness is the repair acceptance gate. A repair can improve speed or memory and still be rejected if the configured correctness/regression evidence fails.

Active security checks require explicit opt-in. Passive local checks can be planned without network or credential access, but active security checks, vulnerability database lookups, credentialed scans, and remote exports must remain opt-in because they can touch target behavior, external services, or sensitive data.

Assessment results are represented by the optional `assessments.json` artifact. The artifact is `review-before-sharing` because it may include target labels, local paths, package names, endpoint names, policy decisions, and evidence references.

## Supported Passive Results

Completed runs write passive `assessments.json` results from local run artifacts.
Every assessment catalog entry receives one explicit status:

- `supported`
- `warning`
- `failed`
- `partial`
- `skipped`
- `unknown`

The passive generator can cite existing run evidence such as `summary.json`,
`resources.jsonl`, `run-events.jsonl`, `evidence.jsonl`, and
`manifest.json#agent_improvement_scope`. It does not execute target tests,
providers, active scanners, telemetry export, network checks, or source
mutation. Deeper security, supply-chain, compatibility, accessibility, and UI
quality checks remain separate roadmap work and must stay opt-in when they can
touch external services or sensitive target behavior.

## Target Config Shape

```json
{
  "measurement": {
    "workload": "electron-pressure",
    "mode": "combined",
    "duration_ms": 60000,
    "cache_mode": "off",
    "output_root": "/tmp/performance-lab",
    "assessments": {
      "correctness": { "enabled": true, "profile": "regression" },
      "security": { "enabled": true, "profile": "passive" },
      "resources": { "enabled": true, "profile": "process-counters" },
      "observability": { "enabled": true, "profile": "otel-signals" }
    }
  }
}
```

Active security checks must be declared explicitly:

```json
{
  "security": {
    "enabled": true,
    "profile": "active",
    "active_opt_in": true
  }
}
```

## Deferred Implementation Work

- Add passive secrets/config checks inside declared allowed paths.
- Add SBOM generation and optional vulnerability database checks.
- Add observability-quality checks for declared OpenTelemetry signals without exporting telemetry by default.
- Add compatibility matrix smoke descriptors for runtimes, platforms, and browser engines.
- Add accessibility checks only when an appropriate UI driver is declared.
