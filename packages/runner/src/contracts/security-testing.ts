export type OwaspSecurityCoverageStatus = "covered" | "not-applicable" | "deferred"

export type OwaspSecurityCoverageItem = {
  id: string
  owasp: string[]
  risk: string
  status: OwaspSecurityCoverageStatus
  evidence: string[]
  test_files: string[]
  reason?: string
  deferred_work?: string[]
}

export type PackageDependencyManifest = {
  path: string
  value: {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    optionalDependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
  }
}

export const performanceLabOwaspSecurityCoverage: OwaspSecurityCoverageItem[] = [
  {
    id: "access-control-local-artifacts",
    owasp: ["A01:2025 - Broken Access Control"],
    risk: "Agent-facing tools could expose high-sensitivity run artifacts or allow source writes through a read surface.",
    status: "covered",
    evidence: ["readable artifact filtering", "append-only mutation contract", "source-control and sandbox path scope"],
    test_files: [
      "packages/runner/test/agent-interface-tool-contract.test.ts",
      "packages/runner/test/agent-mode-source-control-handoff.test.ts",
      "packages/runner/test/agent-mode-agent-cli-workflow.test.ts",
    ],
  },
  {
    id: "security-misconfiguration-defaults",
    owasp: ["A02:2025 - Security Misconfiguration"],
    risk: "Dangerous defaults could enable telemetry, network use, inherited environment secrets, or autonomous repair.",
    status: "covered",
    evidence: ["telemetry default off", "autonomous repair off", "explicit command-adapter env", "network-none fail-closed fixtures"],
    test_files: [
      "packages/runner/test/agent-mode-readiness.test.ts",
      "packages/runner/test/agent-mode-agent-cli-workflow.test.ts",
      "packages/runner/test/agent-mode-telemetry-sink.test.ts",
    ],
  },
  {
    id: "software-supply-chain-local-dependency-hygiene",
    owasp: ["A03:2025 - Software Supply Chain Failures"],
    risk: "Loose dependency ranges or untracked dependency drift could hide supply-chain changes.",
    status: "covered",
    evidence: ["exact dependency specs", "Knip dependency analysis in verify", "lockfile checked by verify lane selection"],
    test_files: ["packages/runner/test/security-coverage.test.ts"],
    deferred_work: ["Live vulnerability database scans stay opt-in because local verification must not require network access."],
  },
  {
    id: "cryptographic-integrity-signed-packs",
    owasp: ["A04:2025 - Cryptographic Failures", "A08:2025 - Software or Data Integrity Failures"],
    risk: "Knowledge-pack updates could be tampered with or loaded from an untrusted channel.",
    status: "covered",
    evidence: ["Ed25519 signed pack validation", "trusted channel manifest", "digest pinning"],
    test_files: ["packages/runner/test/agent-mode-signed-pack.test.ts"],
  },
  {
    id: "injection-command-and-json-boundaries",
    owasp: ["A05:2025 - Injection"],
    risk: "Provider commands, command policy strings, JSON requests, or provider output could cross a boundary unsafely.",
    status: "covered",
    evidence: ["argv-prefix allowlists", "shell-control rejection", "nested JSON validation", "bounded provider output"],
    test_files: [
      "packages/runner/test/agent-mode-command-policy.test.ts",
      "packages/runner/test/agent-mode-agent-cli-workflow.test.ts",
      "packages/opencode-adapter/test/opencode-agent-adapter.test.ts",
    ],
  },
  {
    id: "insecure-design-agent-autonomy-gates",
    owasp: ["A06:2025 - Insecure Design"],
    risk: "The repair loop could treat agent output as trusted or enable autonomous repair without safety gates.",
    status: "covered",
    evidence: ["characterize-patch-test-verify lifecycle", "source-control handoff required", "human review gate", "autonomous repair off"],
    test_files: [
      "packages/runner/test/agent-mode-repair-loop.test.ts",
      "packages/runner/test/agent-mode-autonomous-hardening.test.ts",
      "packages/runner/test/agent-mode-agent-cli-workflow.test.ts",
    ],
  },
  {
    id: "authentication-collector-bearer-boundary",
    owasp: ["A07:2025 - Authentication Failures"],
    risk: "The opt-in telemetry collector could accept learning data from an unverified source or trust spoofed source headers.",
    status: "covered",
    evidence: ["bearer-token collector auth", "token-to-source mapping", "no-write auth failures", "rate limits before ingestion"],
    test_files: [
      "packages/runner/test/agent-mode-telemetry-collector.test.ts",
      "packages/runner/test/agent-mode-telemetry-sink.test.ts",
    ],
  },
  {
    id: "software-data-integrity-support-catalogs",
    owasp: ["A08:2025 - Software or Data Integrity Failures"],
    risk: "A support catalog could spoof a supported provider or unsupported protocol as real adapter support.",
    status: "covered",
    evidence: [
      "Effect Schema support-catalog boundary",
      "conformance and smoke evidence backed by attempt artifacts",
      "shadow adapter IDs rejected",
    ],
    test_files: [
      "packages/runner/test/agent-mode-agent-cli-workflow.test.ts",
      "packages/runner/test/agent-mode-provider-adapter-support.test.ts",
    ],
  },
  {
    id: "security-logging-redaction-and-audit",
    owasp: ["A09:2025 - Security Logging and Alerting Failures"],
    risk: "Logs, audit records, telemetry, and provider failures could expose command lines, secrets, or raw transcripts.",
    status: "covered",
    evidence: ["argv-prefix audit summaries", "forbidden telemetry metadata rejection", "redacted provider transcript failures"],
    test_files: [
      "packages/runner/test/agent-mode-command-policy.test.ts",
      "packages/runner/test/agent-mode-telemetry-sink.test.ts",
      "packages/opencode-adapter/test/opencode-agent-adapter.test.ts",
    ],
  },
  {
    id: "exception-handling-bounded-errors",
    owasp: ["A10:2025 - Mishandling of Exceptional Conditions"],
    risk: "Timeouts, stalled tools, malformed provider output, or cleanup failures could hang the runner or mask primary failures.",
    status: "covered",
    evidence: ["bounded process cancellation", "native diagnostics timeout artifacts", "deferred cleanup failure records"],
    test_files: [
      "packages/runner/test/memory-harness/process-runner.test.ts",
      "packages/runner/test/memory-harness/native-diagnostics-collector.test.ts",
      "packages/runner/test/memory-harness/run-experiment.test.ts",
    ],
  },
  {
    id: "ssrf-live-link-checker",
    owasp: ["A05:2025 - Injection", "A02:2025 - Security Misconfiguration"],
    risk: "The optional live documentation link checker could be pointed at local or private-network URLs.",
    status: "covered",
    evidence: ["private-network and loopback live-link targets fail before fetch"],
    test_files: ["packages/runner/test/security-coverage.test.ts"],
  },
]

export function requiredOwaspSecurityCoverageGaps(items = performanceLabOwaspSecurityCoverage) {
  return items
    .filter((item) => item.status === "covered")
    .filter((item) => item.evidence.length === 0 || item.test_files.length === 0)
    .map((item) => item.id)
}

export function exactPackageDependencyViolations(manifests: PackageDependencyManifest[]) {
  return manifests.flatMap((manifest) =>
    dependencySections.flatMap((section) =>
      Object.entries(manifest.value[section] ?? {}).flatMap(([name, spec]) =>
        exactDependencySpec(spec) ? [] : [`${manifest.path} ${section}.${name} must use an exact version or workspace spec`],
      ),
    ),
  )
}

const dependencySections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const

function exactDependencySpec(spec: string) {
  return spec.startsWith("workspace:") || /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(spec)
}
