import { type WorkloadName } from "../core/config.ts"
import { type Workload } from "../core/ports.ts"
import { acpMcpLifecycleWorkload } from "./acp-mcp-lifecycle.ts"
import { agentLoopTraceWorkload } from "./agent-loop-trace.ts"
import { cliTraceWorkload } from "./cli-trace.ts"
import { desktopWebkitWorkload } from "./desktop-webkit.ts"
import { diffSnapshotWorkload } from "./diff-snapshot.ts"
import { electronPressureWorkload } from "./electron-pressure.ts"
import { fileContentSlicesWorkload } from "./file-content-slices.ts"
import { fileReadRepeatWorkload } from "./file-read-repeat.ts"
import { fileRouteSlicesWorkload } from "./file-route-slices.ts"
import { fileStatusRepeatWorkload } from "./file-status-repeat.ts"
import { ioArtifactTraceWorkload } from "./io-artifact-trace.ts"
import { ipcTraceWorkload } from "./ipc-trace.ts"
import { longSessionWorkload } from "./long-session.ts"
import { metadataRouteSlicesWorkload } from "./metadata-route-slices.ts"
import { mcpLspMultiplierWorkload } from "./mcp-lsp-multiplier.ts"
import { opencodeRunRssWorkload } from "./opencode-run-rss.ts"
import { ptyLifecycleWorkload } from "./pty-lifecycle.ts"
import { serveSseWorkload } from "./serve-sse.ts"
import { sessionLocationSlicesWorkload } from "./session-location-slices.ts"
import { sessionResumeWorkload } from "./session-resume.ts"
import { shellOutputControlWorkload } from "./shell-output-control.ts"
import { sseCloseWaitWorkload } from "./sse-close-wait.ts"
import { serverTraceWorkload } from "./server-trace.ts"
import { startupTraceWorkload } from "./startup-trace.ts"
import { syncEventSlicesWorkload } from "./sync-event-slices.ts"
import { tuiTraceWorkload } from "./tui-trace.ts"
import { uiTraceWorkload } from "./ui-trace.ts"
import { webkitGtkSmokeWorkload } from "./webkit-gtk-smoke.ts"

const workloads: Record<WorkloadName, Workload> = {
  "acp-mcp-lifecycle": acpMcpLifecycleWorkload,
  "agent-loop-trace": agentLoopTraceWorkload,
  "cli-trace": cliTraceWorkload,
  "desktop-webkit": desktopWebkitWorkload,
  "diff-snapshot": diffSnapshotWorkload,
  "electron-pressure": electronPressureWorkload,
  "file-content-slices": fileContentSlicesWorkload,
  "file-read-repeat": fileReadRepeatWorkload,
  "file-route-slices": fileRouteSlicesWorkload,
  "file-status-repeat": fileStatusRepeatWorkload,
  "io-artifact-trace": ioArtifactTraceWorkload,
  "ipc-trace": ipcTraceWorkload,
  "long-session": longSessionWorkload,
  "metadata-route-slices": metadataRouteSlicesWorkload,
  "mcp-lsp-multiplier": mcpLspMultiplierWorkload,
  "opencode-run-rss": opencodeRunRssWorkload,
  "pty-lifecycle": ptyLifecycleWorkload,
  "serve-sse": serveSseWorkload,
  "session-location-slices": sessionLocationSlicesWorkload,
  "session-resume": sessionResumeWorkload,
  "shell-output-control": shellOutputControlWorkload,
  "sse-close-wait": sseCloseWaitWorkload,
  "server-trace": serverTraceWorkload,
  "startup-trace": startupTraceWorkload,
  "sync-event-slices": syncEventSlicesWorkload,
  "tui-trace": tuiTraceWorkload,
  "ui-trace": uiTraceWorkload,
  "webkit-gtk-smoke": webkitGtkSmokeWorkload,
}

export function getWorkload(name: WorkloadName) {
  return workloads[name]
}
