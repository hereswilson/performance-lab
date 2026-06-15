# Security Testing

Performance Lab is a local CLI and diagnostic runner with an opt-in loopback telemetry collector, not a default hosted web application. OWASP guidance still applies to the boundaries this app does own: local files, command execution, JSON inputs, agent/provider handoff, telemetry, collector auth, artifact sharing, signed knowledge packs, and optional live documentation checks.

This matrix uses the current OWASP Top 10:2025 categories as the organizing reference. Live network, credentialed provider, public hosted service, and penetration-test work stays deferred or opt-in; it is not implied by local verification.

## OWASP Top 10:2025 Mapping

| OWASP area | Performance Lab scope | Local evidence |
| --- | --- | --- |
| A01:2025 - Broken Access Control | Agent-facing surfaces must not expose high-sensitivity artifacts or write source through read-only tools. | `agent-interface-tool-contract.test.ts`, `agent-mode-source-control-handoff.test.ts`, `agent-mode-agent-cli-workflow.test.ts` |
| A02:2025 - Security Misconfiguration | Telemetry, autonomous repair, inherited env, and unrestricted network access must be off or fail closed by default. | `agent-mode-readiness.test.ts`, `agent-mode-agent-cli-workflow.test.ts`, `agent-mode-telemetry-sink.test.ts` |
| A03:2025 - Software Supply Chain Failures | Dependency declarations should be deterministic locally; live vulnerability database checks are opt-in. | `security-coverage.test.ts`, `knip --dependencies`, exact package specs |
| A04:2025 - Cryptographic Failures | Signed knowledge packs and trusted channels must reject tampering and untrusted signers. | `agent-mode-signed-pack.test.ts` |
| A05:2025 - Injection | Provider commands, shell syntax, JSON requests, provider output, and optional live URL checks must be bounded and validated. | `agent-mode-command-policy.test.ts`, `agent-mode-agent-cli-workflow.test.ts`, `opencode-agent-adapter.test.ts`, `security-coverage.test.ts` |
| A06:2025 - Insecure Design | Agent repair must remain policy-gated and TDD-gated, with autonomous repair disabled by default. | `agent-mode-repair-loop.test.ts`, `agent-mode-autonomous-hardening.test.ts`, `agent-mode-agent-cli-workflow.test.ts` |
| A07:2025 - Authentication Failures | The opt-in telemetry collector must verify bearer token credentials, map credentials to trusted sources, reject spoofed source identity, and write nothing on auth failures. | `agent-mode-telemetry-collector.test.ts`, `agent-mode-telemetry-sink.test.ts` |
| A08:2025 - Software or Data Integrity Failures | Support catalogs and knowledge-pack channels must not spoof real provider support or trusted content. | `agent-mode-agent-cli-workflow.test.ts`, `agent-mode-provider-adapter-support.test.ts`, `agent-mode-signed-pack.test.ts` |
| A09:2025 - Security Logging and Alerting Failures | Audit and telemetry records must not leak full command lines, local paths, secrets, or raw provider transcripts. | `agent-mode-command-policy.test.ts`, `agent-mode-telemetry-sink.test.ts`, `opencode-agent-adapter.test.ts` |
| A10:2025 - Mishandling of Exceptional Conditions | Timeouts, malformed output, native tool failures, and cleanup failures must remain bounded and visible. | `process-runner.test.ts`, `native-diagnostics-collector.test.ts`, `run-experiment.test.ts` |

## SSRF Scope

Performance Lab does not expose a server-side URL fetch endpoint in its default local verification path. The opt-in `docs:links:live` command does fetch external URLs, so it has a deterministic SSRF guard: loopback, localhost, private IPv4, link-local IPv4, local mDNS-style names, IPv6 loopback, and private/link-local IPv6 literal targets fail before any fetch.

The guard is intentionally local and literal. DNS rebinding protection, allowlisted live docs checks, and corporate proxy policy remain deferred until live link checking becomes a required CI lane.

## Dependency And Supply-Chain Scope

Local verification checks exact package specs and runs dependency analysis without network access. Vulnerability database scanning is useful, but it should be an explicit opt-in lane because it requires network availability and a policy for transient advisory results.

Deferred supply-chain work:

- OSV or equivalent vulnerability database scan.
- Package provenance/signature verification.
- Build artifact attestation.
- Native dependency review for any future browser, desktop, or service runtime.

## Focused Security Lane

Run the deterministic local security lane with:

```sh
bun run test:security
```

This lane is included in the broad `bun run test` suite because it lives under `packages/*/test`, and `bun run verify` remains required before broad completion claims.
