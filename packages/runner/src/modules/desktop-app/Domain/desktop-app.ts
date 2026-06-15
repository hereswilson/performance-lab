import { type HarnessConfig } from "../../../core/config.ts"
import { type RunningProcess } from "../../../core/ports.ts"

export type DesktopAppTarget = {
  command: string
  args: string[]
  cwd: string
  source: "explicit" | "repo-local"
  prestart: Array<{ command: string; args: string[]; cwd: string }>
}

export type DesktopAppDriver = {
  resolve: (input: {
    cwd: string
    config: Pick<HarnessConfig, "desktop_command" | "desktop_args">
  }) => Promise<DesktopAppTarget | undefined>
  start: (input: {
    target: DesktopAppTarget
    output_dir: string
    log_name: string
    env: Record<string, string>
    inherit_env: boolean
  }) => RunningProcess
}
