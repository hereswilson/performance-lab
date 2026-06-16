import { createUiTraceWorkload as createUiTraceWorkloadUseCase } from "../modules/ui-trace/PublicAPI/index.ts"
import {
  createLocalDesktopAppDriver,
  desktopAppHarnessEnv,
  desktopWarmupMs,
} from "../infrastructure/local-desktop-app-driver.ts"
import { createCdpUiTraceController } from "../infrastructure/cdp-ui-trace.ts"

export const uiTraceWorkload = createUiTraceWorkloadUseCase({
  name: "ui-trace",
  label: "ui-trace",
  createDriver: (ctx) => createLocalDesktopAppDriver(ctx.process_runner),
  harnessEnv: desktopAppHarnessEnv,
  warmupMs: desktopWarmupMs,
  createTraceController: ({ endpoint, control, timeout_ms }) =>
    createCdpUiTraceController({ endpoint, control, timeout_ms }),
})
