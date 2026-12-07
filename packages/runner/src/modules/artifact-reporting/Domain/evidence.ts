import { resolve } from "node:path"
import { createAgentTask, createEvidenceRecord, type AgentTask, type EvidenceRecord } from "../../../contracts/index.ts"
import { type HarnessConfig } from "../../../core/config.ts"
import { type DiagnosticFinding } from "./findings.ts"

type FindingEvidenceValue = string | number | boolean

export function createEvidenceRecordsFromFindings(input: {
  config: HarnessConfig
  findings: DiagnosticFinding[]
}): EvidenceRecord[] {
  return input.findings.map((finding) =>
    createEvidenceRecord({
      finding_id: finding.id,
      measured_facts: measuredFacts(finding),
      symptoms: [{ id: symptomId(finding), confidence: symptomConfidence(finding.severity) }],
      hypotheses: [],
      repairs: [],
      verification: {
        workload: input.config.workload,
        minimum_improvement_ratio: minimumImprovementRatio(finding),
      },
    }),
  )
}

export function createAgentTasksFromFindings(input: {
  config: HarnessConfig
  repo_dir: string
  findings: DiagnosticFinding[]
  evidence_path: string
}): AgentTask[] {
  return input.findings
    .filter((finding) => finding.severity !== "info" && !finding.id.startsWith("data."))
    .map((finding) => {
      const scope = agentTaskScope(input.config, input.repo_dir, finding)
      return createAgentTask({
        finding_id: finding.id,
        evidence_paths: [input.evidence_path],
        allowed_paths: scope.allowed_paths,
        required_tests: scope.required_tests,
        commands: scope.commands,
        verification_workload: input.config.workload,
        success_threshold: successThreshold(finding),
        rollback: scope.rollback,
      })
    })
}

function agentTaskScope(config: HarnessConfig, repoDir: string, finding: DiagnosticFinding) {
  const scope = config.agent_improvement_scope
  if (!scope) {
    return {
      allowed_paths: [repoDir],
      required_tests: [`characterization test for ${finding.id}`],
      commands: [],
      rollback: [
        "missing characterization test",
        `${finding.id} did not improve on the verification workload`,
        "diff expands outside the allowed repair scope",
      ],
    }
  }

  const sourceRoot = resolve(scope.source_root)
  return {
    allowed_paths: scope.allowed_paths.map((path) => resolve(sourceRoot, path)),
    required_tests: scope.required_tests,
    commands: uniqueStrings([...scope.required_tests, scope.verification.command]),
    rollback: [
      "missing required target characterization or regression test",
      `${finding.id} did not improve on the verification workload`,
      "diff expands outside the declared target improvement scope",
    ],
  }
}

function measuredFacts(finding: DiagnosticFinding): EvidenceRecord["measured_facts"] {
  const evidence = finding.evidence ?? {}
  const rssFact = rangeFact("rss_bytes", evidence.first_rss_bytes, evidence.peak_rss_bytes, "bytes")
  if (rssFact) return [rssFact, ...singleMetricFacts(evidence, ["last_rss_bytes", "delta_rss_bytes", "growth_bytes_per_minute"])]

  const resourceFact = rangeFact(String(evidence.field ?? "resource"), evidence.first, evidence.last, unitForMetric(String(evidence.field ?? "")))
  if (resourceFact) return [resourceFact, ...singleMetricFacts(evidence, ["delta"])]

  return singleMetricFacts(evidence, Object.keys(evidence))
}

type MeasuredFact = EvidenceRecord["measured_facts"][number]

function rangeFact(
  metric: string,
  before: FindingEvidenceValue | undefined,
  after: FindingEvidenceValue | undefined,
  unit?: string,
): MeasuredFact | undefined {
  if (typeof before !== "number" || typeof after !== "number") return
  return { metric, before, after, ...(unit ? { unit } : {}) }
}

function singleMetricFacts(evidence: Record<string, FindingEvidenceValue>, keys: string[]): MeasuredFact[] {
  return keys.flatMap((key) => {
    const value = evidence[key]
    if (typeof value !== "number") return []
    const unit = unitForMetric(key)
    return [{ metric: key, after: value, ...(unit ? { unit } : {}) }]
  })
}

function symptomId(finding: DiagnosticFinding) {
  if (finding.id === "memory.rss-growth") return "rss-grew-after-warmup"
  if (finding.id === "resources.fd-growth") return "file-descriptor-count-grew"
  if (finding.id === "resources.socket-growth") return "socket-count-grew"
  if (finding.id === "resources.close-wait") return "close-wait-sockets-observed"
  if (finding.id === "native.private-dirty-growth") return "native-private-dirty-grew"
  if (finding.id === "native.tool-unavailable") return "native-diagnostic-tool-unavailable"
  if (finding.id === "runtime.event-loop-delay-high") return "event-loop-delay-blocked"
  if (finding.id === "ui.trace-scenario-slow") return "ui-scenario-slow"
  if (finding.id.startsWith("data.")) return finding.id.replace(/^data\./, "data-quality-")
  return finding.id
}

function symptomConfidence(severity: DiagnosticFinding["severity"]) {
  if (severity === "critical") return 0.95
  if (severity === "warning") return 0.8
  return 0.6
}

function minimumImprovementRatio(finding: DiagnosticFinding) {
  if (finding.severity === "critical") return 0.35
  if (finding.severity === "warning") return 0.2
  return 0.1
}

function successThreshold(finding: DiagnosticFinding) {
  if (finding.id === "memory.rss-growth") {
    return {
      metric: "delta_rss_bytes",
      max: thresholdFromEvidence(finding.evidence?.delta_rss_bytes, minimumImprovementRatio(finding)),
    }
  }
  if (finding.id === "resources.close-wait") {
    return { metric: "peak_tcp_close_wait", max: 0 }
  }
  if (finding.id === "speed.trace-span-slow") {
    return {
      metric: "duration_ms",
      max: thresholdFromEvidence(finding.evidence?.duration_ms, minimumImprovementRatio(finding)),
    }
  }
  if (finding.id === "runtime.event-loop-delay-high") {
    return {
      metric: "p95_ms",
      max: thresholdFromEvidence(finding.evidence?.p95_ms, minimumImprovementRatio(finding)),
    }
  }
  if (finding.id === "ui.trace-scenario-slow") {
    return {
      metric: "duration_ms",
      max: thresholdFromEvidence(finding.evidence?.duration_ms, minimumImprovementRatio(finding)),
    }
  }
  if (typeof finding.evidence?.delta === "number") {
    return {
      metric: String(finding.evidence.field ?? "delta"),
      max: thresholdFromEvidence(finding.evidence.delta, minimumImprovementRatio(finding)),
    }
  }
  return { metric: finding.id, max: 0 }
}

function thresholdFromEvidence(value: unknown, improvementRatio: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value * (1 - improvementRatio)))
}

function uniqueStrings(values: string[]) {
  return [...new Set(values)]
}

function unitForMetric(metric: string) {
  if (metric.endsWith("_bytes") || metric.includes("rss") || metric.includes("dirty")) return "bytes"
  if (metric.endsWith("_ms")) return "ms"
  if (metric.includes("per_minute")) return "bytes/min"
  return undefined
}
