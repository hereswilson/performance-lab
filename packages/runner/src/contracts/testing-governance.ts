export type TestEvidenceArea =
  | "behavior"
  | "domain"
  | "application"
  | "integration"
  | "contracts"
  | "cli"
  | "agent-mode"
  | "provider-adapter"
  | "artifact"
  | "security"
  | "resilience"
  | "performance"
  | "architecture"
  | "docs"
  | "tooling"
  | "manual"

export type TestHarnessEnvironment = "bun" | "static-analysis" | "docs" | "local-process" | "manual"
export type TestHarnessCost = "cheap" | "moderate" | "expensive"
export type TestHarnessCadence = "inner-loop" | "pre-push" | "full-ci" | "release" | "opt-in-live"
export type TestHarnessRunner =
  | "bun-test"
  | "bun-script"
  | "turbo"
  | "tsc"
  | "oxlint"
  | "dependency-cruiser"
  | "typedoc"
  | "prettier"
  | "knip"
  | "manual"
export type TestHarnessImplementationStatus = "active" | "manual" | "deferred"

export type TestHarnessLane = {
  id: string
  script: string
  command: string
  runner: TestHarnessRunner
  purpose: string
  environment: TestHarnessEnvironment
  cost: TestHarnessCost
  cadence: TestHarnessCadence[]
  deterministic: boolean
  requires_network: boolean
  requires_credentials: boolean
  implementation_status: TestHarnessImplementationStatus
  areas: TestEvidenceArea[]
  folder_roots: string[]
  material_improvement: string
}

export type SourceTestObligationRule = {
  id: string
  description: string
  areas: TestEvidenceArea[]
  signals: string[]
}

export type SelectedTestLanes = {
  files: string[]
  lanes: string[]
  scripts: string[]
  reasons: Record<string, string[]>
}

type TestLaneSelector = {
  id: string
  scripts: string[]
  matches: (path: string) => boolean
}

export const testEvidenceAreas: TestEvidenceArea[] = [
  "behavior",
  "domain",
  "application",
  "integration",
  "contracts",
  "cli",
  "agent-mode",
  "provider-adapter",
  "artifact",
  "security",
  "resilience",
  "performance",
  "architecture",
  "docs",
  "tooling",
  "manual",
]

export const performanceLabTestHarnessLanes: TestHarnessLane[] = [
  {
    id: "behavior",
    script: "test",
    command: "bun test packages/*/test",
    runner: "bun-test",
    purpose: "Runs all deterministic package tests.",
    environment: "bun",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["behavior"],
    folder_roots: ["packages/*/test"],
    material_improvement: "Keeps the broad local behavior suite runnable through one command.",
  },
  {
    id: "governance",
    script: "test:governance",
    command:
      "bun test packages/runner/test/testing-governance.test.ts packages/runner/test/memory-harness/modular-monolith.test.ts packages/runner/test/agent-mode-readiness.test.ts",
    runner: "bun-test",
    purpose: "Checks testing governance, architecture governance, and agent readiness guidance.",
    environment: "static-analysis",
    cost: "cheap",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["architecture", "docs", "tooling"],
    folder_roots: ["packages/runner/test/testing-governance.test.ts", "docs", "AGENTS.md"],
    material_improvement: "Prevents guidance, lane selection, and readiness claims from drifting from executable evidence.",
  },
  {
    id: "agent-mode",
    script: "test:agent-mode",
    command: "bun test packages/runner/test/agent-mode*.test.ts packages/runner/test/agent-interface*.test.ts",
    runner: "bun-test",
    purpose: "Runs the agent repair, provider readiness, model evaluation, telemetry, and interface tests.",
    environment: "bun",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["agent-mode", "contracts", "security", "artifact"],
    folder_roots: ["packages/runner/src/modules/agent-mode", "packages/runner/test/agent-mode*.test.ts"],
    material_improvement: "Gives agent safety and model-quality changes a focused lane before full verification.",
  },
  {
    id: "provider-adapter",
    script: "test:opencode-adapter",
    command: "bun test packages/opencode-adapter/test",
    runner: "bun-test",
    purpose: "Runs the opencode provider adapter and process gateway tests.",
    environment: "local-process",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["provider-adapter", "integration", "security"],
    folder_roots: ["packages/opencode-adapter"],
    material_improvement: "Keeps provider command execution and transcript redaction proof close to adapter changes.",
  },
  {
    id: "experiment-runner",
    script: "test:experiment-runner",
    command:
      "bun test packages/runner/test/memory-harness/run-experiment.test.ts packages/runner/test/memory-harness/baseline-cache*.test.ts packages/runner/test/memory-harness/process-runner.test.ts",
    runner: "bun-test",
    purpose: "Runs run orchestration, cache, cleanup, sampling, and process cancellation tests.",
    environment: "local-process",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["behavior", "artifact", "resilience", "performance"],
    folder_roots: ["packages/runner/src/modules/experiment-runner", "packages/runner/test/memory-harness"],
    material_improvement: "Targets the highest-risk runner lifecycle behavior without waiting for the full suite.",
  },
  {
    id: "cli",
    script: "test:cli",
    command: "bun test packages/runner/test/memory-harness/cli-main.test.ts packages/runner/test/memory-harness/modules-cli.test.ts",
    runner: "bun-test",
    purpose: "Runs CLI command, argument, and module-governance entrypoint tests.",
    environment: "bun",
    cost: "cheap",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["cli", "contracts", "tooling"],
    folder_roots: ["packages/runner/src/cli", "packages/runner/test/memory-harness/cli-main.test.ts"],
    material_improvement: "Keeps command-line behavior and validation failures focused for CLI edits.",
  },
  {
    id: "security",
    script: "test:security",
    command:
      "bun test packages/runner/test/security-coverage.test.ts packages/runner/test/agent-mode-command-policy.test.ts packages/runner/test/agent-mode-source-control-handoff.test.ts packages/runner/test/agent-interface-tool-contract.test.ts packages/runner/test/agent-mode-telemetry-sink.test.ts packages/runner/test/agent-mode-telemetry-collector.test.ts packages/runner/test/agent-mode-signed-pack.test.ts packages/runner/test/agent-mode-agent-cli-workflow.test.ts packages/opencode-adapter/test/opencode-agent-adapter.test.ts",
    runner: "bun-test",
    purpose: "Runs OWASP-mapped local security coverage for command, artifact, telemetry, integrity, and SSRF boundaries.",
    environment: "bun",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["security", "artifact", "provider-adapter"],
    folder_roots: ["packages/runner/test/security-coverage.test.ts", "docs/security-testing.md"],
    material_improvement: "Makes OWASP-relevant local security controls runnable without live network or credentials.",
  },
  {
    id: "architecture",
    script: "lint:architecture",
    command: "bun packages/runner/src/cli/entrypoint.ts modules check",
    runner: "bun-script",
    purpose: "Checks modular-monolith and Clean Architecture boundary rules.",
    environment: "static-analysis",
    cost: "cheap",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["architecture"],
    folder_roots: ["packages/runner/src/modules", "packages/runner/src/cli/modules.ts"],
    material_improvement: "Stops source changes from bypassing PublicAPI and layer boundaries.",
  },
  {
    id: "dependencies",
    script: "lint:dependencies",
    command: "depcruise packages scripts --config .dependency-cruiser.cjs --output-type err",
    runner: "dependency-cruiser",
    purpose: "Checks dependency graph rules that complement module governance.",
    environment: "static-analysis",
    cost: "cheap",
    cadence: ["pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["architecture", "tooling"],
    folder_roots: [".dependency-cruiser.cjs", "packages", "scripts"],
    material_improvement: "Catches circular or unresolvable dependencies before typecheck noise hides the boundary issue.",
  },
  {
    id: "typecheck",
    script: "typecheck",
    command: "turbo typecheck",
    runner: "turbo",
    purpose: "Runs package TypeScript contract checks.",
    environment: "static-analysis",
    cost: "moderate",
    cadence: ["inner-loop", "pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["contracts"],
    folder_roots: ["packages/*/src", "packages/*/tsconfig.json"],
    material_improvement: "Keeps public and internal TypeScript contracts valid across packages.",
  },
  {
    id: "typecheck-diagnostics",
    script: "typecheck:diagnostics",
    command: "bun scripts/check-typescript-diagnostics.mjs",
    runner: "bun-script",
    purpose: "Tracks TypeScript compiler cost and complexity hints.",
    environment: "static-analysis",
    cost: "moderate",
    cadence: ["full-ci", "release"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["performance", "tooling"],
    folder_roots: ["scripts/check-typescript-diagnostics.mjs", "packages/*/src"],
    material_improvement: "Makes type-level performance regressions visible as engineering cost.",
  },
  {
    id: "docs",
    script: "docs:links",
    command: "bun scripts/check-doc-links.mjs",
    runner: "bun-script",
    purpose: "Checks checked-in documentation links without live network calls.",
    environment: "docs",
    cost: "cheap",
    cadence: ["pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["docs"],
    folder_roots: ["docs", "README.md", "AGENTS.md"],
    material_improvement: "Keeps governance docs navigable without making network availability part of local verification.",
  },
  {
    id: "docs-api",
    script: "docs:api:check",
    command: "typedoc --options typedoc.json --emit none",
    runner: "typedoc",
    purpose: "Checks public API documentation generation.",
    environment: "docs",
    cost: "moderate",
    cadence: ["full-ci", "release"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["docs", "contracts"],
    folder_roots: ["typedoc.json", "packages/*/src"],
    material_improvement: "Catches public API export drift before generated docs become stale.",
  },
  {
    id: "format",
    script: "format:check",
    command: "prettier --check package.json packages/*/package.json packages/*/tsconfig.json turbo.json typedoc.json knip.json .prettierrc.json",
    runner: "prettier",
    purpose: "Checks formatting for structured project configuration.",
    environment: "static-analysis",
    cost: "cheap",
    cadence: ["pre-push", "full-ci"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["tooling"],
    folder_roots: ["package.json", "packages/*/package.json", "turbo.json"],
    material_improvement: "Reduces noisy config churn in broad reviews.",
  },
  {
    id: "lane-selection",
    script: "test:select-lanes",
    command: "bun scripts/select-test-lanes.mjs --changed",
    runner: "bun-script",
    purpose: "Suggests focused verification lanes for the current changed paths.",
    environment: "static-analysis",
    cost: "cheap",
    cadence: ["inner-loop", "pre-push"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["tooling"],
    folder_roots: ["scripts/select-test-lanes.mjs", "packages/runner/src/contracts/testing-governance.ts"],
    material_improvement: "Turns changed files into explicit focused tests without replacing full verification.",
  },
  {
    id: "full-verify",
    script: "verify",
    command: "bun run verify:full",
    runner: "bun-script",
    purpose: "Runs the full local repository verification gate.",
    environment: "bun",
    cost: "expensive",
    cadence: ["full-ci", "release"],
    deterministic: true,
    requires_network: false,
    requires_credentials: false,
    implementation_status: "active",
    areas: ["behavior", "contracts", "architecture", "docs", "tooling", "performance"],
    folder_roots: ["package.json", "packages", "scripts", "docs"],
    material_improvement: "Keeps broad completion claims tied to the repo source of truth.",
  },
]

export const sourceTestObligationRules: SourceTestObligationRule[] = [
  {
    id: "domain-layer",
    description: "Domain logic should have pure behavior or model tests.",
    areas: ["domain"],
    signals: ["/Domain/"],
  },
  {
    id: "application-layer",
    description: "Application orchestration should have use-case or workflow tests.",
    areas: ["application"],
    signals: ["/Application/"],
  },
  {
    id: "infrastructure-layer",
    description: "Infrastructure adapters should have integration-style tests with local fakes or fixtures.",
    areas: ["integration"],
    signals: ["/Infrastructure/"],
  },
  {
    id: "public-api-contract",
    description: "PublicAPI barrels and shared contract files should have contract evidence.",
    areas: ["contracts"],
    signals: ["/PublicAPI/", "packages/runner/src/contracts/"],
  },
  {
    id: "cli-boundary",
    description: "CLI parsing and JSON boundaries should have CLI and contract tests.",
    areas: ["cli", "contracts"],
    signals: ["packages/runner/src/cli/"],
  },
  {
    id: "provider-adapter",
    description: "Provider adapters should prove local process behavior, policy gates, and redaction.",
    areas: ["provider-adapter", "integration", "security"],
    signals: ["packages/opencode-adapter/"],
  },
  {
    id: "artifact-boundary",
    description: "Artifact and telemetry paths should prove sensitivity, path safety, and persistence behavior.",
    areas: ["artifact"],
    signals: ["artifact", "telemetry", "jsonl", "snapshot", "bundle", "sink"],
  },
  {
    id: "security-boundary",
    description: "Trust, sandbox, consent, policy, and redaction boundaries should carry security evidence.",
    areas: ["security"],
    signals: ["telemetry", "consent", "redact", "secret", "credential", "sandbox", "policy", "trusted", "signature", "safe"],
  },
  {
    id: "resilience-boundary",
    description: "Timeout, abort, cleanup, cache, and diagnostics code should have resilience evidence.",
    areas: ["resilience"],
    signals: ["timeout", "abort", "cleanup", "cache", "diagnostics", "retry", "scope", "process-runner"],
  },
  {
    id: "performance-hot-path",
    description: "Sampling, diagnostics, baseline, stats, and run-loop hot paths should have performance evidence.",
    areas: ["performance"],
    signals: ["performance", "sampler", "sampling", "native-diagnostics", "process-runner", "run-experiment", "baseline", "stats"],
  },
  {
    id: "tooling-change",
    description: "Scripts and repository tooling changes should have tooling or governance evidence.",
    areas: ["tooling"],
    signals: ["scripts/", "package.json", "turbo.json", "typedoc.json", "knip.json", ".dependency-cruiser.cjs"],
  },
]

const laneSelectors: TestLaneSelector[] = [
  {
    id: "provider-adapter",
    scripts: ["bun run test:opencode-adapter"],
    matches: (path) => path.startsWith("packages/opencode-adapter/"),
  },
  {
    id: "agent-mode",
    scripts: ["bun run test:agent-mode"],
    matches: (path) => path.includes("/modules/agent-mode/") || path.includes("agent-mode") || path.includes("agent-interface"),
  },
  {
    id: "experiment-runner",
    scripts: ["bun run test:experiment-runner"],
    matches: (path) =>
      path.includes("/modules/experiment-runner/") ||
      path.includes("run-experiment") ||
      path.includes("baseline-cache") ||
      path.includes("process-runner"),
  },
  {
    id: "cli",
    scripts: ["bun run test:cli"],
    matches: (path) => path.startsWith("packages/runner/src/cli/") || path.includes("cli-main") || path.includes("modules-cli"),
  },
  {
    id: "architecture",
    scripts: ["bun run lint:architecture"],
    matches: (path) => path.startsWith("packages/runner/src/modules/") || path.startsWith("packages/runner/src/core/"),
  },
  {
    id: "docs",
    scripts: ["bun run docs:links"],
    matches: (path) => path.endsWith(".md") || path === "AGENTS.md" || path.startsWith("docs/") || path.startsWith(".well-known/"),
  },
  {
    id: "governance",
    scripts: ["bun run test:governance"],
    matches: (path) =>
      path === "AGENTS.md" ||
      path.startsWith("docs/") ||
      path.startsWith(".well-known/") ||
      path === "packages/runner/src/contracts/testing-governance.ts" ||
      path === "packages/runner/test/testing-governance.test.ts" ||
      path.startsWith("scripts/"),
  },
  {
    id: "security",
    scripts: ["bun run test:security"],
    matches: (path) =>
      path === "packages/runner/src/contracts/security-testing.ts" ||
      path === "packages/runner/test/security-coverage.test.ts" ||
      path === "docs/security-testing.md" ||
      securitySignals(path) ||
      path.startsWith("packages/opencode-adapter/"),
  },
  {
    id: "lane-selection",
    scripts: ["bun run test:select-lanes"],
    matches: (path) => path === "scripts/select-test-lanes.mjs" || path === "packages/runner/src/contracts/testing-governance.ts",
  },
  {
    id: "tooling",
    scripts: ["bun run verify:fast"],
    matches: (path) =>
      path === "package.json" ||
      path === "bun.lock" ||
      path.endsWith("tsconfig.json") ||
      path.startsWith("scripts/") ||
      path === "turbo.json" ||
      path === "typedoc.json" ||
      path === "knip.json" ||
      path === ".dependency-cruiser.cjs",
  },
]

export function selectPerformanceLabTestLanes(files: string[]): SelectedTestLanes {
  const normalizedFiles = files.map(normalizePath).filter(isPerformanceLabRelevantPath)
  const lanes = new Set<string>()
  const scripts = new Map<string, string[]>()

  const addScript = (script: string, file: string) => {
    const paths = scripts.get(script) ?? []
    paths.push(file)
    scripts.set(script, paths)
  }

  for (const file of normalizedFiles) {
    for (const selector of laneSelectors) {
      if (!selector.matches(file)) continue
      lanes.add(selector.id)
      for (const script of selector.scripts) addScript(script, file)
    }
  }

  if (normalizedFiles.length === 0) {
    lanes.add("behavior")
    addScript("bun run test", "no changed files detected")
  }

  return {
    files: normalizedFiles,
    lanes: [...lanes].sort(),
    scripts: [...scripts.keys()].sort(),
    reasons: Object.fromEntries([...scripts.entries()].map(([script, paths]) => [script, [...new Set(paths)].sort()])),
  }
}

export function requiredEvidenceAreasForPath(path: string): TestEvidenceArea[] {
  const normalized = normalizePath(path)
  const areas: TestEvidenceArea[] = []
  const add = (area: TestEvidenceArea) => {
    if (!areas.includes(area)) areas.push(area)
  }

  if (normalized.includes("/Domain/")) add("domain")
  if (normalized.includes("/Application/")) add("application")
  if (normalized.includes("/Infrastructure/")) add("integration")
  if (normalized.includes("/PublicAPI/") || normalized.startsWith("packages/runner/src/contracts/")) add("contracts")
  if (normalized.startsWith("packages/runner/src/cli/")) {
    add("cli")
    add("contracts")
  }
  if (normalized.startsWith("packages/opencode-adapter/")) {
    add("provider-adapter")
    add("integration")
    add("security")
  }
  if (normalized.includes("/modules/agent-mode/") || normalized.includes("agent-mode")) add("agent-mode")
  if (securitySignals(normalized)) add("security")
  if (artifactSignals(normalized)) add("artifact")
  if (resilienceSignals(normalized)) add("resilience")
  if (performanceSignals(normalized)) add("performance")
  if (toolingSignals(normalized)) add("tooling")

  return areas
}

export function isPerformanceLabRelevantPath(path: string) {
  const normalized = normalizePath(path)
  return !(
    normalized.startsWith("node_modules/") ||
    normalized.startsWith("reports/") ||
    normalized.startsWith("dist/") ||
    normalized.startsWith("coverage/") ||
    normalized.startsWith(".turbo/")
  )
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}

function securitySignals(path: string) {
  return /telemetry|consent|redact|secret|credential|sandbox|policy|trusted|signature|safe/i.test(path)
}

function artifactSignals(path: string) {
  return /artifact|telemetry|jsonl|snapshot|bundle|sink/i.test(path)
}

function resilienceSignals(path: string) {
  return /timeout|abort|cleanup|cache|diagnostics|retry|scope|process-runner/i.test(path)
}

function performanceSignals(path: string) {
  return /performance|sampler|sampling|native-diagnostics|process-runner|run-experiment|baseline|stats/i.test(path)
}

function toolingSignals(path: string) {
  return (
    path.startsWith("scripts/") ||
    path === "package.json" ||
    path === "turbo.json" ||
    path === "typedoc.json" ||
    path === "knip.json" ||
    path === ".dependency-cruiser.cjs" ||
    path.endsWith("tsconfig.json")
  )
}
