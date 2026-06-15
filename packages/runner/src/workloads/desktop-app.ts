import { type Workload } from "../core/ports.ts"
import { createDesktopAppWorkload as createDesktopAppWorkloadUseCase } from "../modules/desktop-app/PublicAPI/index.ts"
import {
  createLocalDesktopAppDriver,
  desktopAppHarnessEnv,
  desktopWarmupMs,
} from "../infrastructure/local-desktop-app-driver.ts"

export function createDesktopAppWorkload(input: { name: string; label: string }): Workload {
  return createDesktopAppWorkloadUseCase({
    ...input,
    createDriver: (ctx) => createLocalDesktopAppDriver(ctx.process_runner),
    harnessEnv: desktopAppHarnessEnv,
    warmupMs: desktopWarmupMs,
  })
}
