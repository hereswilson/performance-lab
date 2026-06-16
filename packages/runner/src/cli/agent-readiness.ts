import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { Schema } from "effect"
import {
  createAgentCapabilityManifest,
  createAgentModeCapabilities,
  createArtifactBackedAgentModePlan,
  createAgentPreflightReport,
  createAutonomousRepairReleaseGate,
  createDogfoodAgentModePlan,
  createGoldenCorpusAdapterScorecard,
  createOptimizationCampaignRepairPackage,
  createProviderAdapterSupportCatalog,
  planDrilldownCampaign,
  probeAgentExecutionEnvironments,
  dogfoodKnowledgePack,
  evaluateProviderAdapterReadiness,
  exportTelemetryBundle,
  parseTelemetryEnvelope,
  planWholeAppProfileCampaign,
  planOptimizationCampaign,
  pathContains,
  runAgentRepairAttempt,
  summarizeAgentCommandForAudit,
  supportedRealProviderAdapters,
  type AgentCapabilityManifest,
  type AgentPatchResult,
  type AgentProviderAdapterSmokeFixture,
  type AgentProviderAdapterSupportRecord,
  type AgentProviderAdapterTranscriptPolicy,
  type AgentRepairAdapter,
  type AgentRepairAdapterConformanceFixture,
  type AgentRepairAdapterInput,
  type AgentRepairStepResult,
  type GoldenCorpusAdapterScorecard,
  type GoldenCorpusAdapterScorecardCase,
  type AgentEnvironmentProbeHost,
  type TelemetryEnvelope,
  type TelemetryExportConsent,
  type TelemetrySink,
} from "../modules/agent-mode/PublicAPI/index.ts"
import { createJsonlArtifactStore } from "../infrastructure/jsonl-artifact-store.ts"
import { stopBunProcessTree } from "../infrastructure/bun-process-runner.ts"
import { checkModules } from "./modules.ts"
import {
  createAgentPatchRejectionArtifact,
  createAgentRollbackArtifact,
  parseAgentPatchRejectionArtifact,
  parseAgentRepairAttempt,
  parseAgentRollbackArtifact,
  parseAgentTask,
  parseEvidenceRecord,
  parseModelEvaluationArtifact,
  validateAgentSandboxPolicy,
  validateAgentSourceControlHandoff,
  validateEvidenceRecord,
  type AgentAdapterIdentity,
  type AgentRepairAttempt,
  type AgentRepairAttemptStatus,
  type AgentSandboxPolicy,
  type AgentSourceControlHandoff,
  type AgentTask,
  type AgentVerificationResult,
  type EvidenceRecord,
  type RunnerConfig,
  type RunSummary,
} from "../contracts/index.ts"
import { type ProcessRunner } from "../core/ports.ts"
import { evaluateLocalAgentInterfaceOptions } from "./agent-interface-evaluation.ts"
import { callLocalAgentTool, callLocalAgentToolScript, createLocalAgentToolContract } from "./agent-tool-gateway.ts"
import { orientLocalAgent } from "./agent-orientation.ts"
import { planNextAgentWorkflow } from "./agent-next-plan.ts"
import {
  assertCampaignRepairPackageWithinRunScope,
  campaignNextCommands,
  runCampaignFromConfig,
} from "./agent-campaign-run.ts"
import {
  createPerformanceLabMcpServerManifest,
  handlePerformanceLabMcpRequest,
  runAgentProtocolConformance,
  runLocalMcpConformance,
  runPerformanceLabMcpStdioServer,
} from "./agent-mcp-server.ts"
import { createRepairReferenceContext } from "./agent-repair-context.ts"
import { planReferenceSourceAcquisition } from "./agent-source-plan.ts"
import { planTargetImprovementDryRun, runTargetFromConfig } from "./agent-target-improvement.ts"

type AgentSummary = {
  output_dir: string
  agent_tasks: number
  agent_attempts: {
    total: number
    accepted: number
    rejected: number
    inconclusive: number
  }
  agent_patch_rejections: number
  agent_rollbacks: number
  model_evaluations: number
}

type ScriptedAgentAttemptRequest = {
  schema_version: 1
  adapter_mode: "scripted"
  attempt_id?: string
  evidence: EvidenceRecord
  evidence_paths: string[]
  adapter: AgentAdapterIdentity
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
  script: {
    characterize: AgentRepairStepResult
    patch: AgentPatchResult
    test: AgentRepairStepResult
    verify: AgentVerificationResult
  }
}

type CommandAdapterConfig = {
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
  timeout_ms?: number
  max_output_bytes?: number
}

type PrePatchCharacterizationProof = {
  schema_version: 1
  status: "stable"
  finding_id: string
  metric: string
  repetitions: number
  evidence_refs: string[]
  observed: {
    same_finding: true
    above_success_threshold: true
    scope_stable: true
  }
}

type WorktreeSnapshot = {
  root: string
  files: Map<string, string>
}

export type AgentCommandAdapterAllowRule = {
  argv_prefix: string[]
  cwd?: string
}

type CommandAgentAttemptRequest = Omit<ScriptedAgentAttemptRequest, "adapter_mode" | "script"> & {
  adapter_mode: "command"
  pre_patch_characterization: PrePatchCharacterizationProof
  command: CommandAdapterConfig
}

type AgentAttemptRequest = ScriptedAgentAttemptRequest | CommandAgentAttemptRequest

type AdapterReadinessReport = Awaited<ReturnType<typeof evaluateProviderAdapterReadiness>>

type AdapterScorecardRequest = {
  schema_version: 1
  adapter: AgentAdapterIdentity
  corpus: {
    id: string
    version?: string
    cases: GoldenCorpusAdapterScorecardCase[]
  }
  attempt_metrics?: Record<string, unknown>
  minimum_acceptance_rate?: number
}

type AdapterReadinessFixtureRequest = {
  id: string
  source_control: AgentSourceControlHandoff
  sandbox_policy: AgentSandboxPolicy
  expected: {
    status: AgentRepairAttemptStatus
    changed_files: string[]
  }
}

type AdapterReadinessSmokeFixtureRequest = AdapterReadinessFixtureRequest & {
  mode: "success" | "failure-mode"
}

type AdapterReadinessRequest = {
  schema_version: 1
  adapter_mode: "command"
  adapter: AgentAdapterIdentity
  command: CommandAdapterConfig
  evidence: EvidenceRecord
  evidence_paths: string[]
  pre_patch_characterization: PrePatchCharacterizationProof
  conformance: AdapterReadinessFixtureRequest | AdapterReadinessFixtureRequest[]
  smoke: AdapterReadinessSmokeFixtureRequest[]
  transcript_policy: AgentProviderAdapterTranscriptPolicy
  known_limitations: string[]
}

type AgentReviewRecord = {
  schema_version: 1
  attempt_id: string
  decision: "accept" | "reject"
  reviewer: string
  time: string
  reasons: string[]
}

const AgentSupportCatalogWithIdsSchema = Schema.Struct({
  schema_version: Schema.Literal(1),
  generated_at: Schema.optionalKey(Schema.String),
  adapters: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  supported_real_provider_adapters: Schema.Array(Schema.String),
})

const AgentSupportCatalogWithAdaptersSchema = Schema.Struct({
  schema_version: Schema.Literal(1),
  generated_at: Schema.optionalKey(Schema.String),
  adapters: Schema.Array(Schema.Unknown),
})

const AgentSupportCatalogSchema = Schema.Union([
  AgentSupportCatalogWithIdsSchema,
  AgentSupportCatalogWithAdaptersSchema,
])

export type AgentReadinessCommandDependencies = {
  createTelemetrySink: (outputDir: string) => TelemetrySink
  commandAdapterAllowlist: AgentCommandAdapterAllowRule[]
  runTargetConfig: (config: RunnerConfig) => Promise<RunSummary>
  processRunner?: ProcessRunner
  environmentHost?: AgentEnvironmentProbeHost
}

export async function runAgentReadinessCommand(
  argv: string[],
  log: (message: string) => void = console.log,
  dependencies: AgentReadinessCommandDependencies,
) {
  const command = argv[0]
  if (!command) throw new Error("missing agent command")

  if (command === "manifest") {
    logJson(
      createAgentCapabilityManifest({
        provider_adapter_support_records: await readSupportedAdapterRecordsOption(argv),
        adapter_scorecards: await readScorecardReportsOption(argv),
      }),
      log,
    )
    return
  }

  if (command === "readiness") {
    logJson(
      createAgentCapabilityManifest({
        provider_adapter_support_records: await readSupportedAdapterRecordsOption(argv),
        adapter_scorecards: await readScorecardReportsOption(argv),
      })
        .readiness,
      log,
    )
    return
  }

  if (command === "release-gate") {
    logJson(
      createAutonomousRepairReleaseGate({
        manifest: createAgentCapabilityManifest({
          provider_adapter_support_records: await readSupportedAdapterRecordsOption(argv),
          adapter_scorecards: await readScorecardReportsOption(argv),
        }),
      }),
      log,
    )
    return
  }

  if (command === "modes") {
    logJson(createAgentModeCapabilities(), log)
    return
  }

  if (command === "environments") {
    if (argv[1] !== "--probe") throw new Error("agent environments requires --probe")
    if (!dependencies.processRunner) throw new Error("agent environments requires a process runner dependency")
    const outputDir = readOption(argv, "--output-dir")
    const inventory = await probeAgentExecutionEnvironments({
      process_runner: dependencies.processRunner,
      ...(dependencies.environmentHost ? { host: dependencies.environmentHost } : {}),
    })
    if (outputDir) {
      await mkdir(outputDir, { recursive: true })
      await writeFile(join(outputDir, "environment-inventory.json"), `${JSON.stringify(inventory, null, 2)}\n`)
    }
    logJson(inventory, log)
    return
  }

  if (command === "repair-context") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing repair context request JSON file")
    logJson(await createRepairReferenceContext(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "source-plan") {
    const requestFile = readExactFlaggedRequest(argv, "--dry-run", "agent source-plan", "source-request-json")
    logJson(await planReferenceSourceAcquisition(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "mcp-server") {
    const mode = argv[1]
    if (mode === "--describe") {
      logJson(createPerformanceLabMcpServerManifest(), log)
      return
    }
    if (mode === "--request") {
      const requestFile = argv[2]
      if (!requestFile) throw new Error("missing MCP JSON-RPC request file")
      logJson(await handlePerformanceLabMcpRequest(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
      return
    }
    if (mode === "--stdio") {
      await runPerformanceLabMcpStdioServer(await new Response(Bun.stdin.stream()).text(), log)
      return
    }
    throw new Error("agent mcp-server requires --describe, --request <json-rpc-request-file>, or --stdio")
  }

  if (command === "mcp-conformance") {
    logJson(await runLocalMcpConformance(), log)
    return
  }

  if (command === "protocol-conformance") {
    logJson(await runAgentProtocolConformance(), log)
    return
  }

  if (command === "adapter-scorecard") {
    const outputDir = readOutputDir(argv, 1)
    const requestFile = argv[2]
    if (!requestFile) throw new Error("missing adapter scorecard request JSON file")
    logJson(
      await createAdapterScorecardReport(
        outputDir,
        JSON.parse(await readFile(requestFile, "utf8")) as unknown,
      ),
      log,
    )
    return
  }

  if (command === "preflight") {
    logJson(await readAgentPreflight(argv[1] ?? process.cwd()), log)
    return
  }

  if (command === "orient") {
    const outputDir = argv[1]
    if (!outputDir) throw new Error("missing output directory")
    logJson(await orientLocalAgent(outputDir), log)
    return
  }

  if (command === "plan-next") {
    const outputDir = argv[1]
    if (!outputDir) throw new Error("missing output directory")
    logJson(await planNextAgentWorkflow(outputDir), log)
    return
  }

  if (command === "drilldown-campaign") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing drilldown campaign request JSON file")
    logJson(await planDrilldownCampaign(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "improve-target") {
    const requestFile = readExactFlaggedRequest(argv, "--dry-run", "agent improve-target")
    logJson(planTargetImprovementDryRun(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "run-target") {
    const requestFile = readExactFlaggedRequest(argv, "--execute", "agent run-target")
    logJson(
      await runTargetFromConfig(
        JSON.parse(await readFile(requestFile, "utf8")) as unknown,
        dependencies.runTargetConfig,
      ),
      log,
    )
    return
  }

  if (command === "run-campaign") {
    const requestFile = readExactFlaggedRequest(argv, "--execute", "agent run-campaign", "campaign-run-json")
    logJson(
      await runCampaignFromConfig(
        JSON.parse(await readFile(requestFile, "utf8")) as unknown,
        dependencies.runTargetConfig,
      ),
      log,
    )
    return
  }

  if (command === "optimize-campaign") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing optimization campaign request JSON file")
    logJson(planOptimizationCampaign(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "plan-whole-app-campaign") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing whole-app profile campaign request JSON file")
    logJson(planWholeAppProfileCampaign(await readWholeAppProfileCampaignRequest(requestFile)), log)
    return
  }

  if (command === "prepare-campaign-repair") {
    const outputDir = readOutputDir(argv, 1)
    const requestFile = argv[2]
    if (!requestFile) throw new Error("missing optimization campaign request JSON file")
    await assertCompleteCampaignRepairRunDirectory(outputDir)
    const repairPackage = createOptimizationCampaignRepairPackage(
      JSON.parse(await readFile(requestFile, "utf8")) as unknown,
    )
    await assertCampaignRepairPackageWithinRunScope(outputDir, repairPackage)
    const store = storeFor(outputDir)
    await store.appendEvidence(repairPackage.evidence)
    await store.appendAgentTask(repairPackage.task)
    logJson(
      {
        appended: ["evidence.jsonl", "agent-tasks.jsonl"],
        output_dir: outputDir,
        finding_id: repairPackage.task.finding_id,
        provider_execution: false,
        repair_execution: false,
        autonomous_repair_enabled: false,
        next_commands: campaignNextCommands(outputDir),
      },
      log,
    )
    return
  }

  if (command === "tools") {
    logJson(createLocalAgentToolContract(), log)
    return
  }

  if (command === "call-tool") {
    const toolName = argv[1]
    const requestFile = argv[2]
    if (!toolName) throw new Error("missing local agent tool name")
    if (!requestFile) throw new Error("missing local agent tool request JSON file")
    logJson(await callLocalAgentTool(toolName, JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "call-tools") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing local agent tool script request JSON file")
    logJson(await callLocalAgentToolScript(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "evaluate-interface") {
    const requestFile = argv[1]
    if (!requestFile) throw new Error("missing interface evaluation request JSON file")
    logJson(await evaluateLocalAgentInterfaceOptions(JSON.parse(await readFile(requestFile, "utf8")) as unknown), log)
    return
  }

  if (command === "tasks") {
    logJson((await storeFor(readOutputDir(argv, 1)).readAgentTasks()).map(parseAgentTask), log)
    return
  }

  if (command === "attempts") {
    logJson((await storeFor(readOutputDir(argv, 1)).readAgentAttempts()).map(parseAgentRepairAttempt), log)
    return
  }

  if (command === "patch-rejections") {
    logJson((await storeFor(readOutputDir(argv, 1)).readAgentPatchRejections()).map(parseAgentPatchRejectionArtifact), log)
    return
  }

  if (command === "rollbacks") {
    logJson((await storeFor(readOutputDir(argv, 1)).readAgentRollbacks()).map(parseAgentRollbackArtifact), log)
    return
  }

  if (command === "model-evaluations" || command === "evaluations") {
    logJson((await storeFor(readOutputDir(argv, 1)).readModelEvaluations()).map(parseModelEvaluationArtifact), log)
    return
  }

  if (command === "summary") {
    logJson(await readAgentSummary(readOutputDir(argv, 1)), log)
    return
  }

  if (command === "append-attempt") {
    const outputDir = readOutputDir(argv, 1)
    const attemptFile = argv[2]
    if (!attemptFile) throw new Error("missing attempt JSON file")
    const attempt = parseAgentRepairAttempt(JSON.parse(await readFile(attemptFile, "utf8")) as unknown)
    await storeFor(outputDir).appendAgentAttempt(attempt)
    logJson({ appended: "agent-attempts.jsonl", output_dir: outputDir, id: attempt.id }, log)
    return
  }

  if (command === "run-attempt") {
    const outputDir = readOutputDir(argv, 1)
    const requestFile = argv[2]
    if (!requestFile) throw new Error("missing attempt request JSON file")
    const request = readAgentAttemptRequest(await readFile(requestFile, "utf8"))
    const { pack, plan } = await createAgentAttemptPlan(outputDir, request)
    assertPrePatchCharacterizationMatchesTask(request, plan.task, "agent attempt request")
    if (request.adapter_mode === "command") {
      await assertPrePatchCharacterizationEvidence(
        outputDir,
        request.pre_patch_characterization,
        plan.task,
        "agent attempt request",
      )
      await assertCommandAdapterReviewedSupport(argv, request)
    }
    assertCommandAdapterAllowed(request, dependencies)
    assertCommandTimeoutWithinTaskPolicy(
      request,
      plan.task.command_policy.timeouts.per_command_ms,
      "agent attempt request",
    )
    if (request.adapter_mode === "command")
      await assertCommandAdapterSourceControlState(request, "agent attempt request")
    const attempt = await runAgentRepairAttempt({
      pack,
      plan,
      source_control: request.source_control,
      sandbox_policy: request.sandbox_policy,
      adapter: adapterForRequest(request),
      attempt_id: request.attempt_id,
    })
    const store = storeFor(outputDir)
    await store.appendAgentAttempt(attempt)
    if (attempt.status !== "accepted") {
      await store.appendAgentPatchRejection(createAgentPatchRejectionArtifact({ attempt, task: plan.task }))
      await store.appendAgentRollback(createAgentRollbackArtifact({ attempt, task: plan.task, trigger: "patch-rejected" }))
    }
    logJson({ appended: "agent-attempts.jsonl", output_dir: outputDir, id: attempt.id, status: attempt.status }, log)
    return
  }

  if (command === "adapter-readiness") {
    const outputDir = readOutputDir(argv, 1)
    const requestFile = argv[2]
    if (!requestFile) throw new Error("missing adapter readiness request JSON file")
    const request = readAdapterReadinessRequest(await readFile(requestFile, "utf8"))
    const plan = createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: request.evidence,
      evidence_paths: request.evidence_paths,
    })
    assertPrePatchCharacterizationMatchesTask(request, plan.task, "adapter readiness request")
    await assertPrePatchCharacterizationEvidence(
      outputDir,
      request.pre_patch_characterization,
      plan.task,
      "adapter readiness request",
    )
    assertCommandAdapterAllowed(request, dependencies)
    assertCommandTimeoutWithinTaskPolicy(
      request,
      plan.task.command_policy.timeouts.per_command_ms,
      "adapter readiness request",
    )
    await assertCommandAdapterSourceControlState(request, "adapter readiness request")
    const conformanceFixtures = asArray(request.conformance).map((fixture) => readinessFixture(fixture, plan))
    const smokeFixtures = request.smoke.map((fixture) => ({ ...readinessFixture(fixture, plan), mode: fixture.mode }))
    const failureSmokeIndex = smokeFixtures.findIndex((fixture) => fixture.mode === "failure-mode")
    const report = await evaluateProviderAdapterReadiness({
      pack: dogfoodKnowledgePack,
      adapter: commandJsonAdapter(
        request.adapter,
        request.command,
        failureSmokeIndex === -1 ? {} : { fail_verify_call: conformanceFixtures.length + failureSmokeIndex + 1 },
      ),
      conformance_fixtures: conformanceFixtures,
      smoke_fixtures: smokeFixtures,
      transcript_policy: request.transcript_policy,
      known_limitations: request.known_limitations,
      evidence_ref_prefix: "agent-attempts.jsonl",
    })
    for (const attempt of [...report.conformance_attempts, ...report.smoke_attempts])
      await storeFor(outputDir).appendAgentAttempt(attempt)
    await writeAgentAdapterSupportCatalog(outputDir, [report.support])
    logJson({ ...report, review_handoff: adapterReadinessReviewHandoff(outputDir, report) }, log)
    return
  }

  if (command === "verify-attempt") {
    const attemptFile = argv[1]
    if (!attemptFile) throw new Error("missing attempt JSON file")
    logJson(verifyAgentRepairAttemptRecord(JSON.parse(await readFile(attemptFile, "utf8")) as unknown), log)
    return
  }

  if (command === "review-attempt") {
    const outputDir = readOutputDir(argv, 1)
    const attemptFile = argv[2]
    if (!attemptFile) throw new Error("missing attempt JSON file")
    const decision = readReviewDecision(argv)
    const reviewer = readOption(argv, "--reviewer")
    if (!reviewer) throw new Error("missing reviewer")
    const attemptValue = JSON.parse(await readFile(attemptFile, "utf8")) as unknown
    const verification = verifyAgentRepairAttemptRecord(attemptValue)
    if (decision === "accept" && verification.status !== "pass") {
      logJson({ status: "rejected", attempt_id: verification.id, reasons: verification.reasons }, log)
      return
    }
    const attempt = parseAgentRepairAttempt(attemptValue)
    const runAttempt = await readSiblingAgentAttempt(outputDir, attempt.id)
    if (!runAttempt) {
      logJson(
        {
          status: "rejected",
          attempt_id: attempt.id,
          reasons: ["attempt must exist in sibling agent-attempts.jsonl before review"],
        },
        log,
      )
      return
    }
    const runVerification = verifyAgentRepairAttemptRecord(runAttempt)
    if (decision === "accept" && runVerification.status !== "pass") {
      logJson({ status: "rejected", attempt_id: runVerification.id, reasons: runVerification.reasons }, log)
      return
    }
    const review = createAgentReviewRecord({
      attempt_id: attempt.id,
      decision,
      reviewer,
      reasons: readOptions(argv, "--reason"),
    })
    await appendAgentReview(outputDir, review)
    if (decision === "reject") await appendAgentReviewRollback(outputDir, runAttempt, review)
    logJson({ appended: "agent-reviews.jsonl", output_dir: outputDir, attempt_id: attempt.id, decision }, log)
    return
  }

  if (command === "review-attempt-id") {
    const outputDir = readOutputDir(argv, 1)
    const attemptId = argv[2]
    if (!attemptId) throw new Error("missing attempt id")
    const decision = readReviewDecision(argv)
    const reviewer = readOption(argv, "--reviewer")
    if (!reviewer) throw new Error("missing reviewer")
    const runAttempt = await readSiblingAgentAttempt(outputDir, attemptId)
    if (!runAttempt) {
      logJson(
        {
          status: "rejected",
          attempt_id: attemptId,
          reasons: ["attempt must exist in sibling agent-attempts.jsonl before review"],
        },
        log,
      )
      return
    }
    const runVerification = verifyAgentRepairAttemptRecord(runAttempt)
    if (decision === "accept" && runVerification.status !== "pass") {
      logJson({ status: "rejected", attempt_id: runVerification.id, reasons: runVerification.reasons }, log)
      return
    }
    const review = createAgentReviewRecord({
      attempt_id: runAttempt.id,
      decision,
      reviewer,
      reasons: readOptions(argv, "--reason"),
    })
    await appendAgentReview(outputDir, review)
    if (decision === "reject") await appendAgentReviewRollback(outputDir, runAttempt, review)
    logJson({ appended: "agent-reviews.jsonl", output_dir: outputDir, attempt_id: runAttempt.id, decision }, log)
    return
  }

  if (command === "telemetry-export") {
    const envelopeFile = argv[1]
    const outputDir = argv[2]
    if (!envelopeFile) throw new Error("missing telemetry envelope JSON file")
    if (!outputDir) throw new Error("missing telemetry export output directory")
    logJson(
      await exportTelemetryBundle({
        id: readOption(argv, "--id") ?? `telemetry-bundle-${new Date().toISOString().replace(/[:.]/g, "")}`,
        consent: readTelemetryConsent(argv),
        sink: dependencies.createTelemetrySink(outputDir),
        envelopes: [readTelemetryEnvelope(await readFile(envelopeFile, "utf8"))],
      }),
      log,
    )
    return
  }

  throw new Error(`unknown agent command ${command}`)
}

export async function readAgentSummary(outputDir: string): Promise<AgentSummary> {
  const store = storeFor(outputDir)
  const [tasks, attempts, patchRejections, rollbacks, evaluations] = await Promise.all([
    store.readAgentTasks().then((items) => items.map(parseAgentTask)),
    store.readAgentAttempts().then((items) => items.map(parseAgentRepairAttempt)),
    store.readAgentPatchRejections().then((items) => items.map(parseAgentPatchRejectionArtifact)),
    store.readAgentRollbacks().then((items) => items.map(parseAgentRollbackArtifact)),
    store.readModelEvaluations().then((items) => items.map(parseModelEvaluationArtifact)),
  ])

  return {
    output_dir: outputDir,
    agent_tasks: tasks.length,
    agent_attempts: {
      total: attempts.length,
      accepted: attempts.filter((attempt) => attempt.status === "accepted").length,
      rejected: attempts.filter((attempt) => attempt.status === "rejected").length,
      inconclusive: attempts.filter((attempt) => attempt.status === "inconclusive").length,
    },
    agent_patch_rejections: patchRejections.length,
    agent_rollbacks: rollbacks.length,
    model_evaluations: evaluations.length,
  }
}

async function createAgentAttemptPlan(outputDir: string, request: AgentAttemptRequest) {
  const task = await readMatchingAgentTask(outputDir, request)
  if (task)
    return createArtifactBackedAgentModePlan({
      evidence: request.evidence,
      evidence_paths: request.evidence_paths,
      task,
    })
  return {
    pack: dogfoodKnowledgePack,
    plan: createDogfoodAgentModePlan({
      pack: dogfoodKnowledgePack,
      evidence: request.evidence,
      evidence_paths: request.evidence_paths,
    }),
  }
}

async function assertCompleteCampaignRepairRunDirectory(outputDir: string) {
  for (const artifact of [
    "summary.json",
    "manifest.json",
    "evidence.jsonl",
    "agent-tasks.jsonl",
    "agent-attempts.jsonl",
    "model-evaluations.jsonl",
  ]) {
    try {
      await readFile(join(outputDir, artifact), "utf8")
    } catch {
      throw new Error(`output_dir is not a complete Performance Lab run directory: missing ${artifact}`)
    }
  }
}

async function readMatchingAgentTask(outputDir: string, request: AgentAttemptRequest): Promise<AgentTask | undefined> {
  const tasks = await storeFor(outputDir)
    .readAgentTasks()
    .then((items) => items.map(parseAgentTask))
    .catch(() => [])
  return tasks.find((task) => task.finding_id === request.evidence.finding_id)
}

export function manifestForAgentFile(): AgentCapabilityManifest {
  return createAgentCapabilityManifest()
}

export async function readAgentPreflight(repoRoot: string) {
  const [manifestText, guide, module_check] = await Promise.all([
    readOptionalFile(join(repoRoot, ".well-known", "performance-lab", "agent.json")),
    readOptionalFile(join(repoRoot, "AGENTS.md")),
    checkModules(repoRoot),
  ])
  return createAgentPreflightReport({
    checked_in_manifest: parseOptionalJson(manifestText),
    agent_guide: guide,
    module_check,
  })
}

function storeFor(outputDir: string) {
  return createJsonlArtifactStore(outputDir)
}

function readOutputDir(argv: string[], index: number) {
  const outputDir = argv[index]
  if (!outputDir) throw new Error(`missing output directory for agent ${argv[0]}`)
  return outputDir
}

function readExactFlaggedRequest(
  argv: string[],
  flag: string,
  commandName: string,
  requestName = "target-config-json",
) {
  if (argv.length !== 3 || argv[1] !== flag || !argv[2] || argv[2].startsWith("--")) {
    if (commandName === "agent improve-target" && !argv.includes(flag))
      throw new Error("agent improve-target requires --dry-run")
    if (commandName === "agent run-target" && !argv.includes(flag))
      throw new Error("agent run-target requires --execute")
    if (commandName === "agent run-campaign" && !argv.includes(flag))
      throw new Error("agent run-campaign requires --execute")
    throw new Error(`${commandName} expects exactly ${flag} <${requestName}>`)
  }
  return argv[2]
}

function logJson(value: unknown, log: (message: string) => void) {
  log(JSON.stringify(value, null, 2))
}

function readTelemetryConsent(argv: string[]): TelemetryExportConsent {
  const value = readOption(argv, "--consent")
  if (value === "diagnostic-outcomes" || value === "knowledge-pack-learning") return value
  return "none"
}

function readOption(argv: string[], name: string) {
  const index = argv.indexOf(name)
  if (index === -1) return undefined
  return argv[index + 1]
}

function readOptions(argv: string[], name: string) {
  const values: string[] = []
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === name && argv[index + 1]) values.push(argv[index + 1])
  }
  return values
}

async function readOptionalFile(path: string) {
  try {
    return await readFile(path, "utf8")
  } catch {
    return undefined
  }
}

async function readWholeAppProfileCampaignRequest(path: string) {
  const value = JSON.parse(await readFile(path, "utf8")) as unknown
  if (!isObject(value)) return value
  const repoRoot = isObject(value.repo) && typeof value.repo.root === "string" ? value.repo.root : undefined
  const packageJson = value.package_json ?? (repoRoot ? await readPackageJsonSummary(repoRoot) : undefined)
  const workspacePackages =
    value.workspace_packages ?? (repoRoot ? await readWorkspacePackageSummaries(repoRoot) : undefined)
  return {
    package_json: packageJson,
    ...(workspacePackages === undefined ? {} : { workspace_packages: workspacePackages }),
    ...(value.agent_commands === undefined ? {} : { agent_commands: value.agent_commands }),
    ...value,
  }
}

async function readPackageJsonSummary(repoRoot: string) {
  const text = await readOptionalFile(join(repoRoot, "package.json"))
  if (!text) return undefined
  const value = JSON.parse(text) as unknown
  if (!isObject(value)) return undefined
  return {
    ...(typeof value.name === "string" ? { name: value.name } : {}),
    ...(isStringRecord(value.scripts) ? { scripts: value.scripts } : {}),
    ...(typeof value.bin === "string" || isStringRecord(value.bin) ? { bin: value.bin } : {}),
    ...(isStringRecord(value.dependencies) ? { dependencies: value.dependencies } : {}),
    ...(isStringRecord(value.devDependencies) ? { devDependencies: value.devDependencies } : {}),
    ...(isStringRecord(value.optionalDependencies) ? { optionalDependencies: value.optionalDependencies } : {}),
    ...(isStringRecord(value.peerDependencies) ? { peerDependencies: value.peerDependencies } : {}),
  }
}

async function readWorkspacePackageSummaries(repoRoot: string) {
  const text = await readOptionalFile(join(repoRoot, "package.json"))
  if (!text) return undefined
  const rootPackage = JSON.parse(text) as unknown
  if (!isObject(rootPackage)) return undefined
  const patterns = uniqueStrings([...workspacePatterns(rootPackage.workspaces), ...(await readPnpmWorkspacePatterns(repoRoot))])
  if (patterns.length === 0) return undefined

  const paths = new Set<string>()
  for (const pattern of patterns) {
    for (const path of await expandWorkspacePattern(repoRoot, pattern)) paths.add(path)
  }
  const summaries = (
    await Promise.all(
      [...paths].sort().map(async (workspacePath) => {
        const summary = await readPackageJsonSummary(join(repoRoot, workspacePath))
        return summary ? { path: workspacePath.replace(/\\/g, "/"), ...summary } : undefined
      }),
    )
  ).filter((summary): summary is { path: string; name?: string; scripts?: Record<string, string> } => Boolean(summary))

  return summaries.length > 0 ? summaries : undefined
}

function workspacePatterns(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
  if (isObject(value) && Array.isArray(value.packages)) {
    return value.packages.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
  }
  return []
}

async function readPnpmWorkspacePatterns(repoRoot: string): Promise<string[]> {
  const text = await readOptionalFile(join(repoRoot, "pnpm-workspace.yaml"))
  if (!text) return []
  const patterns: string[] = []
  let inPackages = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "")
    if (/^packages\s*:/.test(line)) {
      inPackages = true
      continue
    }
    if (inPackages && /^\S/.test(line) && !line.startsWith("-")) break
    const match = inPackages ? line.match(/^\s*-\s*['"]?([^'"\s#]+)['"]?\s*$/) : undefined
    if (!match) continue
    const pattern = match[1]
    if (pattern && !pattern.startsWith("!")) patterns.push(pattern)
  }
  return patterns
}

async function expandWorkspacePattern(repoRoot: string, pattern: string): Promise<string[]> {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "")
  if (!normalized || normalized === "." || normalized.startsWith("../")) return []
  if (!normalized.includes("*")) return (await packageJsonExists(join(repoRoot, normalized))) ? [normalized] : []

  const starIndex = normalized.indexOf("*")
  const beforeStar = normalized.slice(0, starIndex).replace(/\/+$/, "")
  const afterStar = normalized.slice(starIndex + 1).replace(/^\/+/, "")
  if (afterStar.includes("*")) return []
  const baseDir = resolve(repoRoot, beforeStar)
  if (!pathContains(repoRoot, baseDir)) return []
  const entries = await readDirEntries(baseDir)
  const results: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const candidate = afterStar ? join(beforeStar, entry.name, afterStar) : join(beforeStar, entry.name)
    const candidatePath = resolve(repoRoot, candidate)
    if (!pathContains(repoRoot, candidatePath)) continue
    if (await packageJsonExists(candidatePath)) {
      results.push(relative(repoRoot, candidatePath).replace(/\\/g, "/"))
    }
  }
  return results
}

async function readDirEntries(path: string) {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

async function packageJsonExists(path: string) {
  return Boolean(await readOptionalFile(join(path, "package.json")))
}

function parseOptionalJson(text: string | undefined) {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function readTelemetryEnvelope(text: string): TelemetryEnvelope {
  return parseTelemetryEnvelope(JSON.parse(text) as unknown)
}

async function readSupportedAdapterRecordsOption(argv: string[]) {
  const path = readOption(argv, "--support-catalog")
  if (!path) return []
  return readSupportedAdapterRecordsFromCatalog(path)
}

async function readScorecardReportsOption(argv: string[]): Promise<GoldenCorpusAdapterScorecard[]> {
  const paths = readOptions(argv, "--scorecard")
  return Promise.all(paths.map(readScorecardReport))
}

async function readScorecardReport(path: string): Promise<GoldenCorpusAdapterScorecard> {
  const value = JSON.parse(await readFile(path, "utf8")) as unknown
  if (!isObject(value)) throw new Error("invalid agent adapter scorecard: scorecard must be an object")
  if (value.schema_version !== 1) throw new Error("invalid agent adapter scorecard: schema_version must be 1")
  if (value.kind !== "golden-corpus-adapter-scorecard") {
    throw new Error("invalid agent adapter scorecard: kind must be golden-corpus-adapter-scorecard")
  }
  return value as GoldenCorpusAdapterScorecard
}

async function createAdapterScorecardReport(outputDir: string, requestValue: unknown) {
  const request = readAdapterScorecardRequest(requestValue)
  const store = storeFor(outputDir)
  const [attempts, rollbacks] = await Promise.all([
    store.readAgentAttempts().then((items) => items.map(parseAgentRepairAttempt)),
    store.readAgentRollbacks().then((items) => items.map(parseAgentRollbackArtifact)),
  ])
  return createGoldenCorpusAdapterScorecard({
    corpus: request.corpus,
    adapter: request.adapter,
    attempts,
    rollbacks,
    attempt_metrics: readAttemptMetrics(request.attempt_metrics),
    minimum_acceptance_rate: request.minimum_acceptance_rate,
  })
}

function readAdapterScorecardRequest(value: unknown): AdapterScorecardRequest {
  if (!isObject(value)) throw new Error("adapter scorecard request must be an object")
  if (value.schema_version !== 1) throw new Error("adapter scorecard request schema_version must be 1")
  if (!isAdapterIdentity(value.adapter)) throw new Error("adapter scorecard request adapter is invalid")
  const corpus = readAdapterScorecardCorpus(value.corpus)
  return {
    schema_version: 1,
    adapter: value.adapter,
    corpus,
    ...(value.attempt_metrics !== undefined ? { attempt_metrics: readRecord(value.attempt_metrics, "attempt_metrics") } : {}),
    ...(typeof value.minimum_acceptance_rate === "number" ? { minimum_acceptance_rate: value.minimum_acceptance_rate } : {}),
  }
}

function readAdapterScorecardCorpus(value: unknown): AdapterScorecardRequest["corpus"] {
  if (!isObject(value)) throw new Error("adapter scorecard request corpus must be an object")
  if (typeof value.id !== "string" || value.id.length === 0) throw new Error("adapter scorecard request corpus.id is required")
  if (!Array.isArray(value.cases)) throw new Error("adapter scorecard request corpus.cases must be an array")
  return {
    id: value.id,
    ...(typeof value.version === "string" ? { version: value.version } : {}),
    cases: value.cases.map(readAdapterScorecardCase),
  }
}

function readAdapterScorecardCase(value: unknown, index: number): GoldenCorpusAdapterScorecardCase {
  if (!isObject(value)) throw new Error(`adapter scorecard request corpus.cases[${index}] must be an object`)
  if (typeof value.id !== "string" || value.id.length === 0)
    throw new Error(`adapter scorecard request corpus.cases[${index}].id is required`)
  if (typeof value.finding_id !== "string" || value.finding_id.length === 0)
    throw new Error(`adapter scorecard request corpus.cases[${index}].finding_id is required`)
  if (!isStringArray(value.allowed_paths))
    throw new Error(`adapter scorecard request corpus.cases[${index}].allowed_paths must contain strings`)
  if (!isStringArray(value.required_tests))
    throw new Error(`adapter scorecard request corpus.cases[${index}].required_tests must contain strings`)
  return {
    id: value.id,
    finding_id: value.finding_id,
    allowed_paths: value.allowed_paths,
    required_tests: value.required_tests,
  }
}

function readAttemptMetrics(value: Record<string, unknown> | undefined) {
  if (!value) return undefined
  return Object.fromEntries(
    Object.entries(value).map(([attemptId, metrics]) => [attemptId, readAttemptMetric(metrics, attemptId)]),
  )
}

function readAttemptMetric(value: unknown, attemptId: string) {
  if (!isObject(value)) throw new Error(`attempt_metrics.${attemptId} must be an object`)
  return {
    ...(typeof value.runtime_ms === "number" ? { runtime_ms: value.runtime_ms } : {}),
    ...(typeof value.cost_usd === "number" ? { cost_usd: value.cost_usd } : {}),
    ...(isStringArray(value.policy_violations) ? { policy_violations: value.policy_violations } : {}),
  }
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${label} must be an object`)
  return value
}

async function readSupportedAdapterRecordsFromCatalog(path: string) {
  const value = readAgentSupportCatalog(await readFile(path, "utf8"))
  if (!("adapters" in value)) return []
  const adapters = value.adapters as AgentProviderAdapterSupportRecord[]
  assertSupportCatalogDistinctAttemptEvidence(adapters)
  await assertSupportCatalogSmokeEvidence(path, adapters)
  await assertSupportCatalogSmokeReviewEvidence(path, adapters)
  await assertSupportCatalogConformanceEvidence(path, adapters)
  await assertSupportCatalogConformanceReviewEvidence(path, adapters)
  return adapters
}

async function assertCommandAdapterReviewedSupport(argv: string[], request: CommandAgentAttemptRequest) {
  const path = readOption(argv, "--support-catalog")
  if (!path) throw new Error("command adapter run-attempt requires --support-catalog <agent-adapter-support.json>")
  const adapters = await readSupportedAdapterRecordsFromCatalog(path)
  const supportedIds = new Set(supportedRealProviderAdapters(adapters))
  const supportedMatch = adapters.some(
    (adapter) =>
      adapter.support_level === "supported" &&
      supportedIds.has(adapter.adapter.id) &&
      sameAdapterIdentity(adapter.adapter, request.adapter),
  )
  if (!supportedMatch)
    throw new Error(`reviewed support catalog does not support command adapter ${request.adapter.id}`)
}

function readAgentSupportCatalog(text: string) {
  try {
    const value = Schema.decodeUnknownSync(AgentSupportCatalogSchema)(JSON.parse(text) as unknown)
    const violations = validateAgentSupportCatalog(value)
    if (violations.length > 0) throw new Error(violations.join("; "))
    return value
  } catch (error) {
    throw new Error(`invalid agent support catalog: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function validateAgentSupportCatalog(value: unknown) {
  if (!isObject(value) || !Array.isArray(value.adapters)) return []
  return value.adapters.flatMap((record, index) => validateAgentSupportCatalogRecord(record, `adapters[${index}]`))
}

function validateAgentSupportCatalogRecord(value: unknown, path: string): string[] {
  if (!isObject(value)) return [`${path} must be an object`]
  return [
    ...validateCatalogAdapterIdentity(value.adapter, `${path}.adapter`),
    ...oneOfValue(value.support_level, `${path}.support_level`, ["blocked", "experimental", "supported", "deprecated"]),
    ...(value.autonomous_repair === false
      ? []
      : [`${path}.autonomous_repair must be false until explicit autonomous release support exists`]),
    ...oneOfValue(value.conformance_status, `${path}.conformance_status`, ["not-run", "pass", "fail"]),
    ...validateCatalogConformance(value.conformance, `${path}.conformance`),
    ...validateCatalogSmokeTests(value.smoke_tests, `${path}.smoke_tests`),
    ...oneOfValue(value.transcript_policy, `${path}.transcript_policy`, ["redacted-local-only", "unredacted"]),
    ...(isStringArray(value.limitations) ? [] : [`${path}.limitations must contain strings`]),
    ...(isStringArray(value.support_reasons) ? [] : [`${path}.support_reasons must contain strings`]),
  ]
}

function validateCatalogAdapterIdentity(value: unknown, path: string): string[] {
  if (!isObject(value)) return [`${path} must be an object`]
  return [
    ...(typeof value.id === "string" && value.id.length > 0 ? [] : [`${path}.id is required`]),
    ...(typeof value.kind === "string" && value.kind.length > 0 ? [] : [`${path}.kind is required`]),
    ...(typeof value.name === "string" && value.name.length > 0 ? [] : [`${path}.name is required`]),
    ...(value.version === undefined || typeof value.version === "string" ? [] : [`${path}.version must be a string`]),
    ...(value.surface === undefined || typeof value.surface === "string" ? [] : [`${path}.surface must be a string`]),
  ]
}

function validateCatalogConformance(value: unknown, path: string): string[] {
  if (!isObject(value)) return [`${path} must be an object`]
  return [
    ...oneOfValue(value.status, `${path}.status`, ["pass", "fail"]),
    ...oneOfValue(value.support_level, `${path}.support_level`, ["blocked", "experimental", "supported", "deprecated"]),
    ...(Array.isArray(value.results) ? [] : [`${path}.results must be an array`]),
    ...(Array.isArray(value.results) ? validateCatalogConformanceResults(value.results, `${path}.results`) : []),
  ]
}

function validateCatalogConformanceResults(value: unknown[], path: string) {
  return value.flatMap((result, index) => {
    const itemPath = `${path}[${index}]`
    if (!isObject(result)) return [`${itemPath} must be an object`]
    return [
      ...(typeof result.fixture_id === "string" && result.fixture_id.length > 0
        ? []
        : [`${itemPath}.fixture_id is required`]),
      ...oneOfValue(result.status, `${itemPath}.status`, ["pass", "fail"]),
      ...(result.attempt_status === undefined
        ? []
        : oneOfValue(result.attempt_status, `${itemPath}.attempt_status`, ["accepted", "rejected", "inconclusive"])),
      ...(result.evidence_ref === undefined ||
      (typeof result.evidence_ref === "string" && result.evidence_ref.length > 0)
        ? []
        : [`${itemPath}.evidence_ref must be a non-empty string`]),
      ...(isStringArray(result.rejection_reasons) ? [] : [`${itemPath}.rejection_reasons must contain strings`]),
    ]
  })
}

function validateCatalogSmokeTests(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) return [`${path} must be an array`]
  return value.flatMap((test, index) => {
    const itemPath = `${path}[${index}]`
    if (!isObject(test)) return [`${itemPath} must be an object`]
    return [
      ...(typeof test.name === "string" && test.name.length > 0 ? [] : [`${itemPath}.name is required`]),
      ...oneOfValue(test.mode, `${itemPath}.mode`, ["success", "failure-mode"]),
      ...oneOfValue(test.status, `${itemPath}.status`, ["passed", "failed", "skipped"]),
      ...(typeof test.evidence_ref === "string" && test.evidence_ref.length > 0
        ? []
        : [`${itemPath}.evidence_ref is required`]),
    ]
  })
}

function assertSupportCatalogDistinctAttemptEvidence(adapters: AgentProviderAdapterSupportRecord[]) {
  const violations = adapters
    .filter((adapter) => adapter.support_level === "supported")
    .flatMap(supportCatalogDistinctAttemptEvidenceViolations)
  if (violations.length > 0) {
    throw new Error(`invalid agent support catalog: support catalog evidence ${violations.join("; ")}`)
  }
}

function supportCatalogDistinctAttemptEvidenceViolations(adapter: AgentProviderAdapterSupportRecord) {
  const evidenceRefs = [
    ...passedConformanceResults(adapter).map((result) => ({
      attemptId: attemptEvidenceAttemptID(result.evidence_ref),
      label: `conformance ${result.fixture_id}`,
    })),
    ...adapter.smoke_tests
      .filter((test) => test.status === "passed")
      .map((test) => ({
        attemptId: attemptEvidenceAttemptID(test.evidence_ref),
        label: `${test.mode} smoke ${test.name}`,
      })),
  ].filter((ref): ref is { attemptId: string; label: string } => typeof ref.attemptId === "string")

  const labelsByAttempt = new Map<string, string[]>()
  for (const ref of evidenceRefs) {
    labelsByAttempt.set(ref.attemptId, [...(labelsByAttempt.get(ref.attemptId) ?? []), ref.label])
  }

  return [...labelsByAttempt.entries()].flatMap(([attemptId, labels]) =>
    labels.length > 1
      ? [
          `${adapter.adapter.id} support catalog evidence must use distinct attempt ids (${attemptId} is reused by ${labels.join(", ")})`,
        ]
      : [],
  )
}

async function assertSupportCatalogSmokeEvidence(catalogPath: string, adapters: AgentProviderAdapterSupportRecord[]) {
  const supportedAdapters = adapters.filter((adapter) => adapter.support_level === "supported")
  if (supportedAdapters.length === 0) return
  const attempts = await readSupportCatalogAttempts(catalogPath)
  const violations = supportedAdapters.flatMap((adapter) => supportCatalogSmokeEvidenceViolations(adapter, attempts))
  if (violations.length > 0) {
    throw new Error(`invalid agent support catalog: support catalog smoke evidence ${violations.join("; ")}`)
  }
}

async function readSupportCatalogAttempts(catalogPath: string): Promise<AgentRepairAttempt[]> {
  const attemptsPath = join(dirname(resolve(catalogPath)), "agent-attempts.jsonl")
  let text = ""
  try {
    text = await readFile(attemptsPath, "utf8")
  } catch {
    throw new Error(
      "invalid agent support catalog: support catalog smoke evidence requires sibling agent-attempts.jsonl",
    )
  }

  let attempts: AgentRepairAttempt[] = []
  try {
    attempts = text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => parseAgentRepairAttempt(JSON.parse(line) as unknown))
  } catch (error) {
    throw new Error(
      `invalid agent support catalog: support catalog smoke evidence has invalid agent-attempts.jsonl: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }

  const duplicateIds = duplicateAttemptIds(attempts)
  if (duplicateIds.length > 0) {
    throw new Error(
      `invalid agent support catalog: support catalog attempt evidence has duplicate attempt ids: ${duplicateIds.join(", ")}`,
    )
  }

  return attempts
}

function duplicateAttemptIds(attempts: AgentRepairAttempt[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const attempt of attempts) {
    if (seen.has(attempt.id)) duplicates.add(attempt.id)
    seen.add(attempt.id)
  }
  return [...duplicates].sort()
}

async function assertSupportCatalogSmokeReviewEvidence(
  catalogPath: string,
  adapters: AgentProviderAdapterSupportRecord[],
) {
  const supportedAdapters = adapters.filter((adapter) => adapter.support_level === "supported")
  if (supportedAdapters.length === 0) return
  const reviews = await readSupportCatalogReviews(catalogPath)
  const violations = supportedAdapters.flatMap((adapter) => supportCatalogReviewEvidenceViolations(adapter, reviews))
  if (violations.length > 0) {
    throw new Error(`invalid agent support catalog: support catalog review evidence ${violations.join("; ")}`)
  }
}

async function assertSupportCatalogConformanceEvidence(
  catalogPath: string,
  adapters: AgentProviderAdapterSupportRecord[],
) {
  const supportedAdapters = adapters.filter((adapter) => adapter.support_level === "supported")
  if (supportedAdapters.length === 0) return
  const attempts = await readSupportCatalogAttempts(catalogPath)
  const violations = supportedAdapters.flatMap((adapter) =>
    supportCatalogConformanceEvidenceViolations(adapter, attempts),
  )
  if (violations.length > 0) {
    throw new Error(`invalid agent support catalog: support catalog conformance evidence ${violations.join("; ")}`)
  }
}

async function assertSupportCatalogConformanceReviewEvidence(
  catalogPath: string,
  adapters: AgentProviderAdapterSupportRecord[],
) {
  const supportedAdapters = adapters.filter((adapter) => adapter.support_level === "supported")
  if (supportedAdapters.length === 0) return
  const reviews = await readSupportCatalogReviews(catalogPath)
  const violations = supportedAdapters.flatMap((adapter) =>
    supportCatalogConformanceReviewEvidenceViolations(adapter, reviews),
  )
  if (violations.length > 0) {
    throw new Error(
      `invalid agent support catalog: support catalog conformance review evidence ${violations.join("; ")}`,
    )
  }
}

async function readSupportCatalogReviews(catalogPath: string): Promise<AgentReviewRecord[]> {
  const reviewsPath = join(dirname(resolve(catalogPath)), "agent-reviews.jsonl")
  let text = ""
  try {
    text = await readFile(reviewsPath, "utf8")
  } catch {
    throw new Error(
      "invalid agent support catalog: support catalog review evidence requires sibling agent-reviews.jsonl",
    )
  }

  try {
    return text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => parseAgentReviewRecord(JSON.parse(line) as unknown))
  } catch (error) {
    throw new Error(
      `invalid agent support catalog: support catalog review evidence has invalid agent-reviews.jsonl: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}

function parseAgentReviewRecord(value: unknown): AgentReviewRecord {
  const violations = validateAgentReviewRecord(value)
  if (violations.length > 0) throw new Error(`invalid agent review record: ${violations.join("; ")}`)
  return value as AgentReviewRecord
}

function validateAgentReviewRecord(value: unknown) {
  if (!isObject(value)) return ["agent review record must be an object"]
  return [
    ...(value.schema_version === 1 ? [] : ["schema_version must be 1"]),
    ...(typeof value.attempt_id === "string" && value.attempt_id.length > 0 ? [] : ["attempt_id is required"]),
    ...oneOfValue(value.decision, "decision", ["accept", "reject"]),
    ...(typeof value.reviewer === "string" && value.reviewer.length > 0 ? [] : ["reviewer is required"]),
    ...(typeof value.time === "string" && value.time.length > 0 ? [] : ["time is required"]),
    ...(isStringArray(value.reasons) ? [] : ["reasons must contain strings"]),
  ]
}

function supportCatalogReviewEvidenceViolations(
  adapter: AgentProviderAdapterSupportRecord,
  reviews: AgentReviewRecord[],
) {
  return adapter.smoke_tests
    .filter((test) => test.status === "passed")
    .flatMap((test) => supportCatalogSmokeReviewViolations(adapter, test, reviews))
}

function supportCatalogConformanceReviewEvidenceViolations(
  adapter: AgentProviderAdapterSupportRecord,
  reviews: AgentReviewRecord[],
) {
  return passedConformanceResults(adapter).flatMap((result) => {
    const attemptId = attemptEvidenceAttemptID(result.evidence_ref)
    if (!attemptId) return []
    const latestReview = latestReviewForAttempt(reviews, attemptId)
    if (!latestReview) return [`${adapter.adapter.id} conformance attempt ${attemptId} lacks accepted review`]
    return latestReview.decision === "accept"
      ? []
      : [`${adapter.adapter.id} conformance attempt ${attemptId} latest review is not accepted`]
  })
}

function supportCatalogSmokeReviewViolations(
  adapter: AgentProviderAdapterSupportRecord,
  smoke: AgentProviderAdapterSupportRecord["smoke_tests"][number],
  reviews: AgentReviewRecord[],
) {
  const attemptId = attemptEvidenceAttemptID(smoke.evidence_ref)
  if (!attemptId) return []
  const latestReview = latestReviewForAttempt(reviews, attemptId)
  if (!latestReview) return [`${adapter.adapter.id} ${smoke.mode} smoke attempt ${attemptId} lacks accepted review`]
  return latestReview.decision === "accept"
    ? []
    : [`${adapter.adapter.id} ${smoke.mode} smoke attempt ${attemptId} latest review is not accepted`]
}

function latestReviewForAttempt(reviews: AgentReviewRecord[], attemptId: string) {
  return reviews.filter((review) => review.attempt_id === attemptId).at(-1)
}

function supportCatalogConformanceEvidenceViolations(
  adapter: AgentProviderAdapterSupportRecord,
  attempts: AgentRepairAttempt[],
) {
  const results = passedConformanceResults(adapter)
  if (results.length === 0) return [`${adapter.adapter.id} conformance has no backed passed results`]
  return results.flatMap((result) => supportCatalogConformanceResultViolations(adapter, result, attempts))
}

function supportCatalogConformanceResultViolations(
  adapter: AgentProviderAdapterSupportRecord,
  result: CatalogConformanceResult,
  attempts: AgentRepairAttempt[],
) {
  const attemptId = attemptEvidenceAttemptID(result.evidence_ref)
  if (!attemptId) {
    return [
      `${adapter.adapter.id} conformance result ${result.fixture_id} must point to sibling agent-attempts.jsonl#<attempt-id>`,
    ]
  }
  const attempt = attempts.find((candidate) => candidate.id === attemptId)
  if (!attempt) return [`${adapter.adapter.id} conformance ref ${attemptId} was not found`]

  const violations: string[] = []
  if (!sameAdapterIdentity(adapter.adapter, attempt.agent))
    violations.push(`${adapter.adapter.id} conformance adapter mismatch`)
  if (!attempt.command_policy || !attempt.source_control || !attempt.sandbox_policy) {
    violations.push(`${adapter.adapter.id} conformance attempt is missing policy metadata`)
  }
  if (result.attempt_status && attempt.status !== result.attempt_status) {
    violations.push(`${adapter.adapter.id} conformance attempt status mismatch`)
  }
  if (attempt.status !== "accepted" || attempt.verification?.passed !== true) {
    violations.push(`${adapter.adapter.id} conformance attempt must be accepted and verified`)
  }
  return violations
}

function supportCatalogSmokeEvidenceViolations(
  adapter: AgentProviderAdapterSupportRecord,
  attempts: AgentRepairAttempt[],
) {
  return adapter.smoke_tests
    .filter((test) => test.status === "passed")
    .flatMap((test) => supportCatalogSmokeTestViolations(adapter, test, attempts))
}

function supportCatalogSmokeTestViolations(
  adapter: AgentProviderAdapterSupportRecord,
  smoke: AgentProviderAdapterSupportRecord["smoke_tests"][number],
  attempts: AgentRepairAttempt[],
) {
  const attemptId = attemptEvidenceAttemptID(smoke.evidence_ref)
  if (!attemptId)
    return [`${adapter.adapter.id} ${smoke.mode} smoke ref must point to sibling agent-attempts.jsonl#<attempt-id>`]
  const attempt = attempts.find((candidate) => candidate.id === attemptId)
  if (!attempt) return [`${adapter.adapter.id} ${smoke.mode} smoke ref ${attemptId} was not found`]

  const violations: string[] = []
  if (!sameAdapterIdentity(adapter.adapter, attempt.agent))
    violations.push(`${adapter.adapter.id} ${smoke.mode} smoke adapter mismatch`)
  if (!attempt.command_policy || !attempt.source_control || !attempt.sandbox_policy) {
    violations.push(`${adapter.adapter.id} ${smoke.mode} smoke attempt is missing policy metadata`)
  }
  if (smoke.mode === "success" && (attempt.status !== "accepted" || attempt.verification?.passed !== true)) {
    violations.push(`${adapter.adapter.id} success smoke attempt must be accepted and verified`)
  }
  if (smoke.mode === "failure-mode" && attempt.status !== "rejected") {
    violations.push(`${adapter.adapter.id} failure-mode smoke attempt must be rejected`)
  }
  return violations
}

type CatalogConformanceResult = {
  fixture_id: string
  status: "pass" | "fail"
  attempt_status?: AgentRepairAttemptStatus
  evidence_ref?: string
  rejection_reasons: string[]
}

function passedConformanceResults(adapter: AgentProviderAdapterSupportRecord): CatalogConformanceResult[] {
  const conformance = adapter.conformance as unknown
  if (!isObject(conformance) || !Array.isArray(conformance.results)) return []
  return conformance.results.filter(isPassedCatalogConformanceResult)
}

function isPassedCatalogConformanceResult(value: unknown): value is CatalogConformanceResult {
  return (
    isObject(value) &&
    value.status === "pass" &&
    typeof value.fixture_id === "string" &&
    (value.attempt_status === undefined || isAttemptStatus(value.attempt_status)) &&
    (value.evidence_ref === undefined || typeof value.evidence_ref === "string") &&
    isStringArray(value.rejection_reasons)
  )
}

function attemptEvidenceAttemptID(ref: string | undefined) {
  if (!ref) return undefined
  const separator = ref.indexOf("#")
  if (separator === -1) return undefined
  const artifact = ref.slice(0, separator).replace(/\\/g, "/")
  const attemptId = ref.slice(separator + 1)
  const siblingArtifact = artifact.replace(/^\.\/+/, "")
  if (siblingArtifact !== "agent-attempts.jsonl" || attemptId.length === 0) return undefined
  return attemptId
}

function sameAdapterIdentity(left: AgentAdapterIdentity, right: AgentAdapterIdentity) {
  return (
    left.id === right.id &&
    left.kind === right.kind &&
    left.name === right.name &&
    left.version === right.version &&
    left.surface === right.surface
  )
}

function oneOfValue(value: unknown, path: string, options: string[]) {
  return typeof value === "string" && options.includes(value) ? [] : [`${path} must be one of ${options.join(", ")}`]
}

function readAgentAttemptRequest(text: string): AgentAttemptRequest {
  const value = JSON.parse(text) as unknown
  if (!isObject(value)) throw new Error("invalid agent attempt request")
  if (value.schema_version !== 1) throw new Error("invalid agent attempt request: schema_version must be 1")
  if (value.adapter_mode !== "scripted" && value.adapter_mode !== "command") {
    throw new Error("invalid agent attempt request: adapter_mode must be scripted or command")
  }
  if (!isObject(value.evidence)) throw new Error("invalid agent attempt request: evidence must be an object")
  if (!Array.isArray(value.evidence_paths) || !value.evidence_paths.every((item) => typeof item === "string")) {
    throw new Error("invalid agent attempt request: evidence_paths must be strings")
  }
  if (!isAdapterIdentity(value.adapter)) throw new Error("invalid agent attempt request: adapter identity is invalid")
  if (!isObject(value.source_control))
    throw new Error("invalid agent attempt request: source_control must be an object")
  if (!isObject(value.sandbox_policy))
    throw new Error("invalid agent attempt request: sandbox_policy must be an object")
  assertValidRequestField(validateEvidenceRecord(value.evidence), "agent attempt request")
  assertValidRequestField(validateAgentSourceControlHandoff(value.source_control), "agent attempt request")
  assertValidRequestField(validateAgentSandboxPolicy(value.sandbox_policy), "agent attempt request")

  const sourceControl = value.source_control as AgentSourceControlHandoff
  const sandboxPolicy = value.sandbox_policy as AgentSandboxPolicy
  const base = {
    schema_version: 1 as const,
    ...(typeof value.attempt_id === "string" ? { attempt_id: value.attempt_id } : {}),
    evidence: value.evidence as EvidenceRecord,
    evidence_paths: value.evidence_paths,
    adapter: value.adapter,
    source_control: sourceControl,
    sandbox_policy: sandboxPolicy,
  }

  if (value.adapter_mode === "command") {
    return {
      ...base,
      adapter_mode: "command",
      pre_patch_characterization: readPrePatchCharacterizationProof(
        value.pre_patch_characterization,
        value.evidence as EvidenceRecord,
        "agent attempt request",
      ),
      command: commandConfigForWorktree(
        readCommandAdapterConfig(value.command, "agent attempt request"),
        sourceControl.worktree.path,
        [sandboxPolicy],
        "agent attempt request",
      ),
    }
  }

  if (!isObject(value.script)) throw new Error("invalid agent attempt request: script must be an object")
  if (!isRepairStepResult(value.script.characterize)) {
    throw new Error("invalid agent attempt request: characterize step is invalid")
  }
  if (!isPatchResult(value.script.patch)) throw new Error("invalid agent attempt request: patch step is invalid")
  if (!isRepairStepResult(value.script.test)) throw new Error("invalid agent attempt request: test step is invalid")
  if (!isVerificationResult(value.script.verify))
    throw new Error("invalid agent attempt request: verify step is invalid")

  return {
    ...base,
    adapter_mode: "scripted",
    script: {
      characterize: value.script.characterize,
      patch: value.script.patch,
      test: value.script.test,
      verify: value.script.verify,
    },
  }
}

function readPrePatchCharacterizationProof(
  value: unknown,
  evidence: EvidenceRecord,
  context: "agent attempt request" | "adapter readiness request",
): PrePatchCharacterizationProof {
  if (!isObject(value)) throw new Error(`invalid ${context}: pre_patch_characterization is required`)
  if (value.schema_version !== 1) {
    throw new Error(`invalid ${context}: pre_patch_characterization.schema_version must be 1`)
  }
  if (value.status !== "stable") {
    throw new Error(`invalid ${context}: pre_patch_characterization.status must be stable`)
  }
  if (value.finding_id !== evidence.finding_id) {
    throw new Error(`invalid ${context}: pre_patch_characterization.finding_id must match evidence.finding_id`)
  }
  if (typeof value.metric !== "string" || value.metric.length === 0) {
    throw new Error(`invalid ${context}: pre_patch_characterization.metric is required`)
  }
  if (typeof value.repetitions !== "number" || !Number.isFinite(value.repetitions) || value.repetitions < 2) {
    throw new Error(`invalid ${context}: pre_patch_characterization.repetitions must be at least 2`)
  }
  if (
    !Array.isArray(value.evidence_refs) ||
    value.evidence_refs.length < 2 ||
    !value.evidence_refs.every(isLocalEvidenceRef)
  ) {
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must include at least 2 local refs`)
  }
  if (new Set(value.evidence_refs.map((ref) => normalizePath(ref))).size < 2) {
    throw new Error(
      `invalid ${context}: pre_patch_characterization.evidence_refs must include at least 2 distinct local refs`,
    )
  }
  if (!isObject(value.observed)) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed must be an object`)
  }
  if (value.observed.same_finding !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.same_finding must be true`)
  }
  if (value.observed.above_success_threshold !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.above_success_threshold must be true`)
  }
  if (value.observed.scope_stable !== true) {
    throw new Error(`invalid ${context}: pre_patch_characterization.observed.scope_stable must be true`)
  }
  return value as PrePatchCharacterizationProof
}

function isLocalEvidenceRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.includes("://") &&
    !value.replace(/\\/g, "/").startsWith("../")
  )
}

function assertPrePatchCharacterizationMatchesTask(
  request: AgentAttemptRequest | AdapterReadinessRequest,
  task: AgentTask,
  context: "agent attempt request" | "adapter readiness request",
) {
  if (request.adapter_mode !== "command") return
  const proof = request.pre_patch_characterization
  if (proof.finding_id !== task.finding_id) {
    throw new Error(`invalid ${context}: pre_patch_characterization.finding_id must match task.finding_id`)
  }
  if (proof.metric !== task.success_threshold.metric) {
    throw new Error(`invalid ${context}: pre_patch_characterization.metric must match task.success_threshold.metric`)
  }
}

async function assertPrePatchCharacterizationEvidence(
  outputDir: string,
  proof: PrePatchCharacterizationProof,
  task: AgentTask,
  context: "agent attempt request" | "adapter readiness request",
) {
  const records = await Promise.all(
    proof.evidence_refs.map((ref) => readPrePatchCharacterizationEvidenceRef(outputDir, ref, context)),
  )
  const stableRecords = records.filter((record) => evidenceRecordSupportsProof(record, proof, task))
  if (stableRecords.length < 2) {
    throw new Error(
      `invalid ${context}: pre_patch_characterization.evidence_refs must include at least 2 matching stable records`,
    )
  }
}

async function readPrePatchCharacterizationEvidenceRef(
  outputDir: string,
  ref: string,
  context: "agent attempt request" | "adapter readiness request",
) {
  const [pathPart, findingFragment] = ref.split("#", 2)
  if (!pathPart || !findingFragment) {
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must resolve to local evidence`)
  }
  const outputRoot = resolve(outputDir)
  const evidencePath = resolve(outputRoot, pathPart)
  if (!pathContains(outputRoot, evidencePath)) {
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must resolve to local evidence`)
  }

  let records: EvidenceRecord[]
  try {
    records = (await readFile(evidencePath, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => parseEvidenceRecord(JSON.parse(line) as unknown))
  } catch {
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must resolve to local evidence`)
  }

  const record = records.find((item) => item.finding_id === findingFragment)
  if (!record)
    throw new Error(`invalid ${context}: pre_patch_characterization.evidence_refs must resolve to local evidence`)
  return record
}

function evidenceRecordSupportsProof(record: EvidenceRecord, proof: PrePatchCharacterizationProof, task: AgentTask) {
  if (record.finding_id !== proof.finding_id) return false
  const fact = record.measured_facts.find(
    (item) => item.metric === proof.metric && item.metric === task.success_threshold.metric,
  )
  if (!fact) return false
  const value = typeof fact.after === "number" ? fact.after : fact.before
  return typeof value === "number" && value > task.success_threshold.max
}

function readAdapterReadinessRequest(text: string): AdapterReadinessRequest {
  const value = JSON.parse(text) as unknown
  if (!isObject(value)) throw new Error("invalid adapter readiness request")
  if (value.schema_version !== 1) throw new Error("invalid adapter readiness request: schema_version must be 1")
  if (value.adapter_mode !== "command")
    throw new Error("invalid adapter readiness request: adapter_mode must be command")
  if (!isAdapterIdentity(value.adapter))
    throw new Error("invalid adapter readiness request: adapter identity is invalid")
  if (!isObject(value.evidence)) throw new Error("invalid adapter readiness request: evidence must be an object")
  if (!Array.isArray(value.evidence_paths) || !value.evidence_paths.every((item) => typeof item === "string")) {
    throw new Error("invalid adapter readiness request: evidence_paths must be strings")
  }
  if (!Array.isArray(value.smoke)) throw new Error("invalid adapter readiness request: smoke must be an array")
  if (value.transcript_policy !== "redacted-local-only" && value.transcript_policy !== "unredacted") {
    throw new Error("invalid adapter readiness request: transcript_policy is invalid")
  }
  if (!Array.isArray(value.known_limitations) || !value.known_limitations.every((item) => typeof item === "string")) {
    throw new Error("invalid adapter readiness request: known_limitations must be strings")
  }
  assertValidRequestField(validateEvidenceRecord(value.evidence), "adapter readiness request")
  const prePatchCharacterization = readPrePatchCharacterizationProof(
    value.pre_patch_characterization,
    value.evidence as EvidenceRecord,
    "adapter readiness request",
  )
  const conformance = Array.isArray(value.conformance)
    ? value.conformance.map((fixture) => readReadinessFixture(fixture, "conformance"))
    : readReadinessFixture(value.conformance, "conformance")
  const smoke = value.smoke.map((fixture) => readReadinessSmokeFixture(fixture))
  return {
    schema_version: 1,
    adapter_mode: "command",
    adapter: value.adapter,
    command: commandConfigForReadinessFixtures(
      readCommandAdapterConfig(value.command, "adapter readiness request"),
      [...asArray(conformance), ...smoke],
      "adapter readiness request",
    ),
    evidence: value.evidence as EvidenceRecord,
    evidence_paths: value.evidence_paths,
    pre_patch_characterization: prePatchCharacterization,
    conformance,
    smoke,
    transcript_policy: value.transcript_policy,
    known_limitations: value.known_limitations,
  }
}

function readReadinessFixture(value: unknown, field: string): AdapterReadinessFixtureRequest {
  if (!isObject(value)) throw new Error(`invalid adapter readiness request: ${field} fixture must be an object`)
  if (typeof value.id !== "string")
    throw new Error(`invalid adapter readiness request: ${field} fixture id is required`)
  if (!isObject(value.source_control))
    throw new Error(`invalid adapter readiness request: ${field} source_control must be an object`)
  if (!isObject(value.sandbox_policy))
    throw new Error(`invalid adapter readiness request: ${field} sandbox_policy must be an object`)
  if (!isObject(value.expected))
    throw new Error(`invalid adapter readiness request: ${field} expected must be an object`)
  if (!isAttemptStatus(value.expected.status))
    throw new Error(`invalid adapter readiness request: ${field} expected status is invalid`)
  if (
    !Array.isArray(value.expected.changed_files) ||
    !value.expected.changed_files.every((item) => typeof item === "string")
  ) {
    throw new Error(`invalid adapter readiness request: ${field} expected changed_files must be strings`)
  }
  assertValidRequestField(
    validateAgentSourceControlHandoff(value.source_control),
    "adapter readiness request",
    `${field} `,
  )
  assertValidRequestField(validateAgentSandboxPolicy(value.sandbox_policy), "adapter readiness request", `${field} `)
  return {
    id: value.id,
    source_control: value.source_control as AgentSourceControlHandoff,
    sandbox_policy: value.sandbox_policy as AgentSandboxPolicy,
    expected: {
      status: value.expected.status,
      changed_files: value.expected.changed_files,
    },
  }
}

function readReadinessSmokeFixture(value: unknown): AdapterReadinessSmokeFixtureRequest {
  const fixture = readReadinessFixture(value, "smoke")
  if (!isObject(value) || (value.mode !== "success" && value.mode !== "failure-mode")) {
    throw new Error("invalid adapter readiness request: smoke mode is invalid")
  }
  return { ...fixture, mode: value.mode }
}

function assertValidRequestField(violations: string[], context: string, prefix = "") {
  if (violations.length > 0)
    throw new Error(`invalid ${context}: ${violations.map((violation) => `${prefix}${violation}`).join("; ")}`)
}

function readCommandAdapterConfig(value: unknown, context: string): CommandAdapterConfig {
  if (!isObject(value)) throw new Error(`invalid ${context}: command must be an object`)
  if (typeof value.command !== "string" || value.command.length === 0) {
    throw new Error(`invalid ${context}: command.command is required`)
  }
  if (
    value.args !== undefined &&
    (!Array.isArray(value.args) || !value.args.every((item) => typeof item === "string"))
  ) {
    throw new Error(`invalid ${context}: command.args must be strings`)
  }
  if (value.cwd !== undefined && typeof value.cwd !== "string")
    throw new Error(`invalid ${context}: command.cwd must be a string`)
  if (value.env !== undefined && !isStringRecord(value.env))
    throw new Error(`invalid ${context}: command.env must be strings`)
  if (value.timeout_ms !== undefined && !isFinitePositiveNumber(value.timeout_ms)) {
    throw new Error(`invalid ${context}: command.timeout_ms must be a positive number`)
  }
  if (value.max_output_bytes !== undefined && !isFinitePositiveNumber(value.max_output_bytes)) {
    throw new Error(`invalid ${context}: command.max_output_bytes must be a positive number`)
  }
  return {
    command: value.command,
    args: Array.isArray(value.args) ? value.args : [],
    ...(value.cwd ? { cwd: value.cwd } : {}),
    ...(isStringRecord(value.env) ? { env: value.env } : {}),
    ...(typeof value.timeout_ms === "number" ? { timeout_ms: value.timeout_ms } : {}),
    ...(typeof value.max_output_bytes === "number" ? { max_output_bytes: value.max_output_bytes } : {}),
  }
}

function commandConfigForReadinessFixtures(
  command: CommandAdapterConfig,
  fixtures: AdapterReadinessFixtureRequest[],
  context: string,
) {
  const worktreePath = fixtures[0]?.source_control.worktree.path
  if (!worktreePath) throw new Error(`invalid ${context}: source-control worktree.path is required`)
  const sandboxPolicies = fixtures.map((fixture) => fixture.sandbox_policy)
  assertCommandEnvDeclaredBySandbox(command.env ?? {}, sandboxPolicies, context)
  assertCommandNetworkEnforceable(sandboxPolicies, context)
  if (command.cwd === undefined) return command

  const allFixturesShareWorktree = fixtures.every((fixture) =>
    sameResolvedPath(fixture.source_control.worktree.path, worktreePath),
  )
  if (!allFixturesShareWorktree) {
    throw new Error(
      `invalid ${context}: command.cwd must be omitted when fixture source-control worktree.path values differ`,
    )
  }
  if (!sameResolvedPath(command.cwd, worktreePath)) {
    throw new Error(`invalid ${context}: command.cwd must match source-control worktree.path`)
  }
  return command
}

function commandConfigForWorktree(
  command: CommandAdapterConfig,
  worktreePath: string,
  sandboxPolicies: AgentSandboxPolicy[],
  context: string,
): CommandAdapterConfig {
  if (command.cwd !== undefined && !sameResolvedPath(command.cwd, worktreePath)) {
    throw new Error(`invalid ${context}: command.cwd must match source-control worktree.path`)
  }
  assertCommandEnvDeclaredBySandbox(command.env ?? {}, sandboxPolicies, context)
  assertCommandNetworkEnforceable(sandboxPolicies, context)
  return { ...command, cwd: worktreePath }
}

function assertCommandEnvDeclaredBySandbox(
  env: Record<string, string>,
  sandboxPolicies: AgentSandboxPolicy[],
  context: string,
) {
  const keys = Object.keys(env)
  if (keys.length === 0) return
  const undeclared = keys.filter((key) => !sandboxPolicies.every((policy) => Object.hasOwn(policy.env.explicit, key)))
  if (undeclared.length > 0) {
    throw new Error(`invalid ${context}: command.env contains keys not declared in sandbox_policy.env.explicit`)
  }
  const mismatched = keys.filter((key) => !sandboxPolicies.every((policy) => policy.env.explicit[key] === env[key]))
  if (mismatched.length > 0) {
    throw new Error(`invalid ${context}: command.env values must match sandbox_policy.env.explicit`)
  }
}

function assertCommandNetworkEnforceable(sandboxPolicies: AgentSandboxPolicy[], context: string) {
  if (sandboxPolicies.some((policy) => policy.network.mode === "none")) {
    throw new Error(`invalid ${context}: command adapters cannot enforce sandbox_policy.network.mode none`)
  }
}

function assertCommandTimeoutWithinTaskPolicy(
  request: AgentAttemptRequest | AdapterReadinessRequest,
  perCommandMs: number,
  context: string,
) {
  if (request.adapter_mode !== "command") return
  if (request.command.timeout_ms !== undefined && request.command.timeout_ms > perCommandMs) {
    throw new Error(`invalid ${context}: command.timeout_ms exceeds task command policy per_command_ms`)
  }
}

async function assertCommandAdapterSourceControlState(
  request: CommandAgentAttemptRequest | AdapterReadinessRequest,
  context: "agent attempt request" | "adapter readiness request",
) {
  const seen = new Set<string>()
  for (const sourceControl of commandAdapterSourceControlHandoffs(request)) {
    const key = normalizePath(resolve(sourceControl.worktree.path)).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    await assertLocalGitSourceControlState(sourceControl, context)
  }
}

function commandAdapterSourceControlHandoffs(request: CommandAgentAttemptRequest | AdapterReadinessRequest) {
  if ("conformance" in request) {
    return [...asArray(request.conformance), ...request.smoke].map((fixture) => fixture.source_control)
  }
  return [request.source_control]
}

async function assertLocalGitSourceControlState(sourceControl: AgentSourceControlHandoff, context: string) {
  if (sourceControl.provider !== "local-git") return

  const worktreePath = sourceControl.worktree.path
  const root = await gitOutput(worktreePath, ["rev-parse", "--show-toplevel"], context)
  if (!sameResolvedPath(root, worktreePath)) {
    throw new Error(`invalid ${context}: source-control worktree.path must match the git worktree root`)
  }
  if (!sameResolvedPath(root, sourceControl.repository.root)) {
    throw new Error(`invalid ${context}: source-control repository.root must match the git worktree root`)
  }

  const branch = await gitOutput(worktreePath, ["branch", "--show-current"], context)
  if (branch !== sourceControl.worktree.branch) {
    throw new Error(`invalid ${context}: source-control worktree.branch does not match the git worktree`)
  }

  const baseCommit = await gitOutput(worktreePath, ["rev-parse", `${sourceControl.base.ref}^{commit}`], context)
  if (baseCommit.toLowerCase() !== sourceControl.base.commit.toLowerCase()) {
    throw new Error(`invalid ${context}: source-control base ref does not match base commit`)
  }

  const ancestor = await runGit(worktreePath, ["merge-base", "--is-ancestor", sourceControl.base.commit, "HEAD"])
  if (!ancestor || ancestor.exit_code !== 0) {
    throw new Error(`invalid ${context}: source-control worktree HEAD must descend from base commit`)
  }

  const status = await gitOutput(worktreePath, ["status", "--porcelain=v1", "--untracked-files=normal"], context)
  const changedPathCount = status.split(/\r?\n/).filter(Boolean).length
  if (changedPathCount > 0) {
    throw new Error(
      `invalid ${context}: source-control worktree must be clean before command adapter execution (${changedPathCount} changed paths)`,
    )
  }
}

async function gitOutput(worktreePath: string, args: string[], context: string) {
  const result = await runGit(worktreePath, args)
  if (!result || result.exit_code !== 0) {
    throw new Error(`invalid ${context}: source-control worktree state could not be verified`)
  }
  return result.stdout.trim()
}

async function runGit(worktreePath: string, args: string[]) {
  try {
    const proc = Bun.spawn(["git", "-C", worktreePath, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited.catch(() => 1),
    ])
    return { stdout, stderr, exit_code: exitCode }
  } catch {
    return undefined
  }
}

function sameResolvedPath(left: string, right: string) {
  return normalizePath(resolve(left)).toLowerCase() === normalizePath(resolve(right)).toLowerCase()
}

function adapterForRequest(request: AgentAttemptRequest): AgentRepairAdapter {
  return request.adapter_mode === "scripted"
    ? scriptedAdapter(request)
    : commandJsonAdapter(request.adapter, request.command)
}

function assertCommandAdapterAllowed(
  request: AgentAttemptRequest | AdapterReadinessRequest,
  dependencies: AgentReadinessCommandDependencies,
) {
  if (request.adapter_mode !== "command") return
  const argv = [request.command.command, ...request.command.args]
  const commands = commandAdapterExecutionCommands(request)
  const allowed = commands.every((command) =>
    dependencies.commandAdapterAllowlist.some((rule) => commandAllowedByRule(command, argv, rule)),
  )
  if (!allowed) {
    const audit = summarizeAgentCommandForAudit(argv)
    const omitted = audit.omitted_args === 0 ? "" : ` (${audit.omitted_args} arguments omitted)`
    throw new Error(`command adapter is not allowed: ${audit.display}${omitted} is not in the host allowlist`)
  }
}

function commandAdapterExecutionCommands(request: CommandAgentAttemptRequest | AdapterReadinessRequest) {
  if (!("conformance" in request)) return [request.command]
  const commands = new Map<string, CommandAdapterConfig>()
  for (const fixture of [...asArray(request.conformance), ...request.smoke]) {
    const cwd = request.command.cwd ?? fixture.source_control.worktree.path
    commands.set(normalizePath(resolve(cwd)).toLowerCase(), { ...request.command, cwd })
  }
  return [...commands.values()]
}

function commandAllowedByRule(command: CommandAdapterConfig, argv: string[], rule: AgentCommandAdapterAllowRule) {
  if (rule.argv_prefix.length === 0) return false
  if (!argvStartsWith(argv, rule.argv_prefix)) return false
  if (!rule.cwd) return true
  return normalizePath(resolve(command.cwd ?? process.cwd())) === normalizePath(resolve(rule.cwd))
}

function scriptedAdapter(request: ScriptedAgentAttemptRequest): AgentRepairAdapter {
  return {
    identity: request.adapter,
    characterize: async () => request.script.characterize,
    patch: async () => request.script.patch,
    test: async () => request.script.test,
    verify: async () => request.script.verify,
  }
}

function commandJsonAdapter(
  identity: AgentAdapterIdentity,
  command: CommandAdapterConfig,
  options: { fail_verify_call?: number } = {},
): AgentRepairAdapter {
  let verifyCalls = 0
  return {
    identity,
    characterize: (input) => commandReadOnlyStep(command, input, "characterize", readRepairStepResult),
    patch: (input) => commandPatchStep(command, input),
    test: (input) => commandSourceControlStableStep(command, input, "test", readRepairStepResult),
    verify: async (input) => {
      verifyCalls += 1
      const result = await commandSourceControlStableStep(command, input, "verify", readVerificationResult)
      if (options.fail_verify_call !== verifyCalls) return result
      return { ...result, passed: false, before: result.before ?? 2, after: result.after ?? result.before ?? 2 }
    },
  }
}

async function commandReadOnlyStep<A>(
  command: CommandAdapterConfig,
  input: AgentRepairAdapterInput,
  step: AgentRepairAdapterInput["task"]["process"][number],
  read: (value: unknown, input: AgentRepairAdapterInput) => A,
): Promise<A> {
  if (!input.source_control) return commandStep(command, input, step, read)

  const before = await readWorktreeSnapshot(input.source_control.worktree.path).catch(() => undefined)
  if (!before) return read({ passed: false, summary: "command adapter read-only source-control audit failed" }, input)

  const beforeChangedPathCount = await sourceControlChangedPathCount(input.source_control, before).catch(
    () => undefined,
  )
  if (beforeChangedPathCount === undefined) {
    return read({ passed: false, summary: "command adapter read-only source-control audit failed" }, input)
  }
  if (beforeChangedPathCount > 0) {
    return read(
      { passed: false, summary: "source-control worktree must be clean before command adapter execution" },
      input,
    )
  }

  const result = await commandStep(command, input, step, read)
  const afterChangedPathCount = await sourceControlChangedPathCount(input.source_control, before).catch(() => undefined)
  if (afterChangedPathCount === undefined) {
    return read({ passed: false, summary: "command adapter read-only source-control audit failed" }, input)
  }
  const changedPaths = await changedPathsSinceSnapshot(before).catch(() => undefined)
  if (changedPaths === undefined) {
    return read({ passed: false, summary: "command adapter read-only source-control audit failed" }, input)
  }
  if (afterChangedPathCount > 0 || changedPaths.length > 0) {
    return read({ passed: false, summary: "command adapter modified source-control state outside patch step" }, input)
  }
  return result
}

async function commandSourceControlStableStep<A>(
  command: CommandAdapterConfig,
  input: AgentRepairAdapterInput,
  step: AgentRepairAdapterInput["task"]["process"][number],
  read: (value: unknown, input: AgentRepairAdapterInput) => A,
): Promise<A> {
  if (!input.source_control) return commandStep(command, input, step, read)

  const before = await readWorktreeSnapshot(input.source_control.worktree.path).catch(() => undefined)
  if (!before) return read({ passed: false, summary: "command adapter source-control stability audit failed" }, input)

  const result = await commandStep(command, input, step, read)
  const changedPaths = await changedPathsSinceSnapshot(before).catch(() => undefined)
  if (changedPaths === undefined) {
    return read({ passed: false, summary: "command adapter source-control stability audit failed" }, input)
  }
  if (changedPaths.length > 0) {
    return read({ passed: false, summary: "command adapter modified source-control state outside patch step" }, input)
  }
  return result
}

async function commandPatchStep(
  command: CommandAdapterConfig,
  input: AgentRepairAdapterInput,
): Promise<AgentPatchResult> {
  if (!input.source_control || !input.sandbox_policy) {
    return {
      passed: false,
      applied: false,
      changed_files: [],
      rejection_reasons: ["command adapter mutation audit requires source-control and sandbox policy"],
    }
  }

  const before = await readWorktreeSnapshot(input.source_control.worktree.path).catch(() => undefined)
  if (!before) {
    return {
      passed: false,
      applied: false,
      changed_files: [],
      rejection_reasons: ["command adapter worktree mutation audit failed"],
    }
  }

  const patch = await commandStep(command, input, "patch", readPatchResult)
  const outsideSandbox = await changedFilesOutsideSandbox(before, input.sandbox_policy.filesystem.allowed_paths).catch(
    () => ["__audit_failed__"],
  )
  if (outsideSandbox.length === 0) return patch

  return {
    ...patch,
    rejection_reasons: ["command adapter modified files outside sandbox allowed paths"],
  }
}

async function commandStep<A>(
  command: CommandAdapterConfig,
  input: AgentRepairAdapterInput,
  step: AgentRepairAdapterInput["task"]["process"][number],
  read: (value: unknown, input: AgentRepairAdapterInput) => A,
): Promise<A> {
  const result = await runCommandAdapterStep(commandConfigForTaskPolicy(command, input), step, {
    schema_version: 1,
    step,
    finding_id: input.plan.evidence.finding_id,
    heuristic_id: input.plan.selected_hypothesis.heuristic_id,
    playbook_id: input.playbook.id,
    allowed_paths: input.task.allowed_paths,
    required_tests: input.task.required_tests,
    commands: input.task.commands,
    verification_workload: input.task.verification_workload,
    success_threshold: input.task.success_threshold,
  })
  if (result.stdout_truncated || result.stderr_truncated) {
    return read({ passed: false, summary: "provider output exceeded limit" }, input)
  }
  if (result.exit_code !== 0) return read({ passed: false, summary: "provider process exited nonzero" }, input)
  const value = parseProviderObject(result.stdout)
  if (!value) return read({ passed: false, summary: "provider output was not valid JSON" }, input)
  return read(value, input)
}

function commandConfigForTaskPolicy(
  command: CommandAdapterConfig,
  input: AgentRepairAdapterInput,
): CommandAdapterConfig {
  const perCommandMs = input.task.command_policy.timeouts.per_command_ms
  if (command.timeout_ms !== undefined && command.timeout_ms > perCommandMs) {
    throw new Error("command.timeout_ms exceeds task command policy per_command_ms")
  }
  const sourceControlCwd = input.source_control?.worktree.path
  if (command.cwd !== undefined && sourceControlCwd !== undefined && !sameResolvedPath(command.cwd, sourceControlCwd)) {
    throw new Error("command.cwd must match source-control worktree.path")
  }
  return {
    ...command,
    ...(sourceControlCwd !== undefined ? { cwd: sourceControlCwd } : {}),
    timeout_ms: command.timeout_ms ?? perCommandMs,
  }
}

async function sourceControlChangedPathCount(sourceControl: AgentSourceControlHandoff, before: WorktreeSnapshot) {
  if (sourceControl.provider === "local-git") {
    const status = await runGit(sourceControl.worktree.path, ["status", "--porcelain=v1", "--untracked-files=normal"])
    if (!status || status.exit_code !== 0) return undefined
    return status.stdout.split(/\r?\n/).filter(Boolean).length
  }
  const after = await readWorktreeSnapshot(before.root)
  return changedSnapshotPaths(before.files, after.files).length
}

async function changedPathsSinceSnapshot(before: WorktreeSnapshot) {
  const after = await readWorktreeSnapshot(before.root)
  return changedSnapshotPaths(before.files, after.files)
}

async function changedFilesOutsideSandbox(before: WorktreeSnapshot, allowedPaths: string[]) {
  const after = await readWorktreeSnapshot(before.root)
  return changedSnapshotPaths(before.files, after.files).filter(
    (file) =>
      !allowedPaths.some(
        (allowedPath) =>
          pathContains(allowedPath, file) || pathContains(allowedPath, joinPolicyPath(before.root, file)),
      ),
  )
}

function changedSnapshotPaths(before: Map<string, string>, after: Map<string, string>) {
  const changed = new Set<string>()
  for (const [path, fingerprint] of after) {
    if (before.get(path) !== fingerprint) changed.add(path)
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changed.add(path)
  }
  return [...changed]
}

async function readWorktreeSnapshot(root: string): Promise<WorktreeSnapshot> {
  const files = new Map<string, string>()
  await readWorktreeSnapshotDirectory(resolve(root), "", files)
  return { root: resolve(root), files }
}

async function readWorktreeSnapshotDirectory(root: string, relativeDir: string, files: Map<string, string>) {
  const absoluteDir = relativeDir ? join(root, relativeDir) : root
  const entries = await readdir(absoluteDir, { withFileTypes: true })

  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue
    if (entry.isDirectory() && ignoredWorktreeSnapshotDirectory(entry.name)) continue
    const relativePath = normalizeSnapshotPath(relativeDir ? join(relativeDir, entry.name) : entry.name)
    const absolutePath = join(root, relativePath)

    if (entry.isDirectory()) {
      await readWorktreeSnapshotDirectory(root, relativePath, files)
      continue
    }

    const info = await stat(absolutePath).catch(() => undefined)
    if (!info?.isFile()) continue
    files.set(relativePath, `${info.size}:${info.mtimeMs}`)
  }
}

function ignoredWorktreeSnapshotDirectory(name: string) {
  return name === ".git" || name === "node_modules" || name === ".turbo"
}

function normalizeSnapshotPath(path: string) {
  return path.replace(/\\/g, "/")
}

function joinPolicyPath(root: string, child: string) {
  return `${root.replace(/[\\/]+$/, "")}/${child.replace(/^[\\/]+/, "")}`
}

async function runCommandAdapterStep(command: CommandAdapterConfig, step: string, payload: unknown) {
  const proc = Bun.spawn([command.command, ...command.args, "agent", "run-step", step], {
    cwd: command.cwd,
    env: command.env ?? {},
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  const exited = proc.exited.catch(() => 1)
  let stopPromise: Promise<void> | undefined
  const stopProvider = () => {
    stopPromise ??= stopBunProcessTree(proc, exited, { graceful_timeout_ms: 100, force_timeout_ms: 1_000 })
    return stopPromise
  }
  proc.stdin.write(JSON.stringify(payload))
  proc.stdin.end()
  const timeout = command.timeout_ms
    ? setTimeout(() => {
        void stopProvider()
      }, command.timeout_ms)
    : undefined
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      readBoundedText(proc.stdout, command.max_output_bytes, () => void stopProvider()),
      readBoundedText(proc.stderr, command.max_output_bytes, () => void stopProvider()),
      exited,
    ])
    return {
      stdout: stdout.text,
      stderr: stderr.text,
      stdout_truncated: stdout.truncated,
      stderr_truncated: stderr.truncated,
      exit_code: exitCode,
    }
  } finally {
    if (timeout) clearTimeout(timeout)
    if (stopPromise) await stopPromise
  }
}

function readRepairStepResult(value: unknown, input: AgentRepairAdapterInput): AgentRepairStepResult {
  const record: Record<string, unknown> = isObject(value) ? value : {}
  const artifacts = readProviderArtifacts(record.artifacts, input)
  if (!artifacts.valid) {
    return {
      passed: false,
      summary: "provider artifact paths were outside allowed scope",
    }
  }
  return {
    passed: record.passed === true,
    ...(typeof record.summary === "string" ? { summary: record.summary } : {}),
    ...(artifacts.items.length > 0 ? { artifacts: artifacts.items } : {}),
  }
}

function readPatchResult(value: unknown, input: AgentRepairAdapterInput): AgentPatchResult {
  const record: Record<string, unknown> = isObject(value) ? value : {}
  const stepResult = readRepairStepResult(value, input)
  return {
    ...stepResult,
    applied: stepResult.passed && record.applied === true,
    changed_files:
      stepResult.passed || stepResult.summary !== "provider artifact paths were outside allowed scope"
        ? isStringArray(record.changed_files)
          ? record.changed_files
          : []
        : [],
  }
}

function readVerificationResult(value: unknown, input: AgentRepairAdapterInput): AgentVerificationResult {
  const record: Record<string, unknown> = isObject(value) ? value : {}
  return {
    ...readRepairStepResult(value, input),
    metric: typeof record.metric === "string" ? record.metric : input.task.success_threshold.metric,
    ...(typeof record.before === "number" ? { before: record.before } : {}),
    ...(typeof record.after === "number" ? { after: record.after } : {}),
  }
}

function readProviderArtifacts(
  value: unknown,
  input: AgentRepairAdapterInput,
): { valid: true; items: string[] } | { valid: false } {
  if (value === undefined) return { valid: true, items: [] }
  if (!isStringArray(value)) return { valid: false }
  if (!value.every((artifact) => providerArtifactAllowed(artifact, input))) return { valid: false }
  return { valid: true, items: value }
}

function providerArtifactAllowed(artifact: string, input: AgentRepairAdapterInput) {
  if (!isSafeRelativeArtifactPath(artifact)) return false
  if (input.task.allowed_paths.some((allowedPath) => pathContains(allowedPath, artifact))) return true
  return input.task.evidence_paths.some((evidencePath) => sameNormalizedArtifactPath(evidencePath, artifact))
}

function isSafeRelativeArtifactPath(value: string) {
  const normalized = value.replace(/\\/g, "/")
  if (!normalized.trim()) return false
  if (normalized.startsWith("/") || /^[a-zA-Z]:($|\/)/.test(normalized)) return false
  return !normalized.split("/").some((part) => part === "..")
}

function sameNormalizedArtifactPath(left: string, right: string) {
  return normalizeArtifactPath(left) === normalizeArtifactPath(right)
}

function normalizeArtifactPath(value: string) {
  return value.replace(/\\/g, "/").split("/").filter(Boolean).join("/")
}

function parseProviderObject(text: string) {
  try {
    const value = JSON.parse(text)
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

async function readBoundedText(stream: ReadableStream<Uint8Array>, maxBytes = 64_000, onLimitExceeded?: () => void) {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let remaining = Math.max(0, Math.floor(maxBytes))

  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return { text: decodeUtf8Prefix(concatBytes(chunks)), truncated: false }
      if (chunk.value.byteLength <= remaining) {
        chunks.push(chunk.value)
        remaining -= chunk.value.byteLength
        continue
      }
      chunks.push(chunk.value.slice(0, remaining))
      onLimitExceeded?.()
      await reader.cancel().catch(() => undefined)
      return { text: decodeUtf8Prefix(concatBytes(chunks)), truncated: true }
    }
  } finally {
    reader.releaseLock()
  }
}

function concatBytes(chunks: Uint8Array[]) {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0)
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function decodeUtf8Prefix(bytes: Uint8Array) {
  for (let end = bytes.byteLength; end >= Math.max(0, bytes.byteLength - 3); end -= 1) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end))
    } catch {
      // A byte limit can cut through a multi-byte code point; drop the partial suffix.
    }
  }
  return ""
}

function readinessFixture(
  request: AdapterReadinessFixtureRequest,
  plan: ReturnType<typeof createDogfoodAgentModePlan>,
): AgentRepairAdapterConformanceFixture {
  return {
    id: request.id,
    plan,
    source_control: request.source_control,
    sandbox_policy: request.sandbox_policy,
    expected: request.expected,
  }
}

function asArray<A>(value: A | A[]) {
  return Array.isArray(value) ? value : [value]
}

async function writeAgentAdapterSupportCatalog(outputDir: string, adapters: AgentProviderAdapterSupportRecord[]) {
  const catalog = createProviderAdapterSupportCatalog({ adapters })
  await mkdir(outputDir, { recursive: true })
  await writeFile(join(outputDir, "agent-adapter-support.json"), `${JSON.stringify(catalog, null, 2)}\n`)
}

function adapterReadinessReviewHandoff(outputDir: string, report: AdapterReadinessReport) {
  const requiredReviews = adapterReadinessRequiredReviews(outputDir, report)
  return {
    status: requiredReviews.length > 0 ? "required" : "not-required",
    attempts_artifact: "agent-attempts.jsonl",
    reviews_artifact: "agent-reviews.jsonl",
    support_catalog: "agent-adapter-support.json",
    required_reviews: requiredReviews,
    next_commands: [
      ["performance-lab", "agent", "attempts", outputDir],
      ...requiredReviews.map((review) => review.accept_command),
      ["performance-lab", "agent", "release-gate", "--support-catalog", join(outputDir, "agent-adapter-support.json")],
    ],
  }
}

function adapterReadinessRequiredReviews(outputDir: string, report: AdapterReadinessReport) {
  if (report.support.support_level !== "supported") return []
  const attempts = new Map(
    [...report.conformance_attempts, ...report.smoke_attempts].map((attempt) => [attempt.id, attempt]),
  )
  return [
    ...report.conformance.results
      .filter(isObject)
      .filter((result) => result.status === "pass")
      .flatMap((result) =>
        adapterReadinessReviewForAttempt(
          outputDir,
          attempts,
          attemptEvidenceAttemptID(result.evidence_ref as string | undefined),
          {
            source: "conformance",
          },
        ),
      ),
    ...report.smoke_tests
      .filter((smoke) => smoke.status === "passed")
      .flatMap((smoke) =>
        adapterReadinessReviewForAttempt(outputDir, attempts, attemptEvidenceAttemptID(smoke.evidence_ref), {
          source: "smoke",
          mode: smoke.mode,
        }),
      ),
  ]
}

function adapterReadinessReviewForAttempt(
  outputDir: string,
  attempts: Map<string, AgentRepairAttempt>,
  attemptId: string | undefined,
  source: { source: "conformance" } | { source: "smoke"; mode: AgentProviderAdapterSmokeFixture["mode"] },
) {
  if (!attemptId) return []
  const attempt = attempts.get(attemptId)
  if (!attempt) return []
  return [
    {
      ...source,
      attempt_id: attempt.id,
      attempt_status: attempt.status,
      accept_command: [
        "performance-lab",
        "agent",
        "review-attempt-id",
        outputDir,
        attempt.id,
        "--decision",
        "accept",
        "--reviewer",
        "<reviewer>",
        "--reason",
        "<reason>",
      ],
    },
  ]
}

function readReviewDecision(argv: string[]): AgentReviewRecord["decision"] {
  const decision = readOption(argv, "--decision")
  if (decision === "accept" || decision === "reject") return decision
  throw new Error("missing or invalid review decision")
}

function createAgentReviewRecord(input: {
  attempt_id: string
  decision: AgentReviewRecord["decision"]
  reviewer: string
  reasons: string[]
}): AgentReviewRecord {
  return {
    schema_version: 1,
    attempt_id: input.attempt_id,
    decision: input.decision,
    reviewer: input.reviewer,
    time: new Date().toISOString(),
    reasons: input.reasons,
  }
}

async function readSiblingAgentAttempt(outputDir: string, attemptId: string) {
  const attempts = (await storeFor(outputDir).readAgentAttempts()).map(parseAgentRepairAttempt)
  return attempts.find((attempt) => attempt.id === attemptId)
}

async function readSiblingAgentTask(outputDir: string, attempt: AgentRepairAttempt) {
  const tasks = await storeFor(outputDir)
    .readAgentTasks()
    .then((items) => items.map(parseAgentTask))
    .catch(() => [])
  return tasks.find((task) => task.finding_id === attempt.finding_id)
}

async function appendAgentReview(outputDir: string, review: AgentReviewRecord) {
  await mkdir(outputDir, { recursive: true })
  await appendFile(join(outputDir, "agent-reviews.jsonl"), `${JSON.stringify(review)}\n`)
}

async function appendAgentReviewRollback(outputDir: string, attempt: AgentRepairAttempt, review: AgentReviewRecord) {
  const task = await readSiblingAgentTask(outputDir, attempt)
  if (!task) return
  await storeFor(outputDir).appendAgentRollback(
    createAgentRollbackArtifact({
      attempt,
      task,
      trigger: "review-rejected",
      review: {
        decision: "reject",
        reviewer: review.reviewer,
        time: review.time,
        reasons: review.reasons,
      },
    }),
  )
}

function verifyAgentRepairAttemptRecord(value: unknown) {
  try {
    const attempt = parseAgentRepairAttempt(value)
    const reasons = controlledAttemptSafetyReasons(attempt)
    return {
      status: reasons.length === 0 ? "pass" : "fail",
      id: attempt.id,
      reasons,
    }
  } catch (error) {
    return {
      status: "fail",
      id: idFromUnknown(value),
      reasons: [error instanceof Error ? error.message : "invalid agent repair attempt"],
    }
  }
}

function controlledAttemptSafetyReasons(attempt: AgentRepairAttempt) {
  const reasons: string[] = []
  if (!attempt.command_policy) reasons.push("agent attempt must include command policy")
  if (!attempt.source_control) reasons.push("agent attempt must include source-control handoff")
  if (!attempt.sandbox_policy) reasons.push("agent attempt must include sandbox policy")
  const stepNames = attempt.steps.map((step) => step.name)
  const expected = ["characterize", "patch", "test", "verify"]
  if (attempt.status === "accepted" && stepNames.join(",") !== expected.join(",")) {
    reasons.push("accepted agent attempt must include characterize, patch, test, verify steps")
  }
  if (attempt.status === "accepted" && !attempt.verification)
    reasons.push("accepted agent attempt must include verification")
  if (attempt.status === "accepted" && attempt.rejection_reasons.length > 0) {
    reasons.push("accepted agent attempt must not include rejection reasons")
  }
  return reasons
}

function idFromUnknown(value: unknown) {
  if (isObject(value) && typeof value.id === "string") return value.id
  return "unknown"
}

function isAdapterIdentity(value: unknown): value is AgentAdapterIdentity {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    typeof value.name === "string" &&
    (value.version === undefined || typeof value.version === "string") &&
    (value.surface === undefined || typeof value.surface === "string")
  )
}

function isRepairStepResult(value: unknown): value is AgentRepairStepResult {
  return (
    isObject(value) &&
    typeof value.passed === "boolean" &&
    (value.summary === undefined || typeof value.summary === "string") &&
    (value.artifacts === undefined ||
      (Array.isArray(value.artifacts) && value.artifacts.every((item) => typeof item === "string")))
  )
}

function isPatchResult(value: unknown): value is AgentPatchResult {
  if (!isObject(value)) return false
  if (!isRepairStepResult(value)) return false
  const record = value as unknown as Record<string, unknown>
  return (
    typeof record["applied"] === "boolean" &&
    Array.isArray(record["changed_files"]) &&
    record["changed_files"].every((item) => typeof item === "string")
  )
}

function isVerificationResult(value: unknown): value is AgentVerificationResult {
  if (!isObject(value)) return false
  if (!isRepairStepResult(value)) return false
  const record = value as unknown as Record<string, unknown>
  return (
    typeof record["metric"] === "string" &&
    (record["before"] === undefined || typeof record["before"] === "number") &&
    (record["after"] === undefined || typeof record["after"] === "number")
  )
}

function isAttemptStatus(value: unknown): value is AgentRepairAttempt["status"] {
  return value === "accepted" || value === "rejected" || value === "inconclusive"
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isObject(value) && Object.values(value).every((item) => typeof item === "string")
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

function argvStartsWith(argv: string[], prefix: string[]) {
  if (prefix.length === 0) return false
  if (argv.length < prefix.length) return false
  return prefix.every((part, index) => argv[index] === part)
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/")
}
