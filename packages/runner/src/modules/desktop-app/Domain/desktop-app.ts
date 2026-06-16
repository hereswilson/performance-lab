import { type RunningProcess } from "../../../core/ports.ts"

export type DesktopAppTarget = {
  command: string
  args: string[]
  cwd: string
  source: "explicit" | "repo-local"
  prestart: Array<{ command: string; args: string[]; cwd: string }>
}

export type DesktopAppResolveConfig = {
  desktop_command?: string
  desktop_args: string[]
  ui_trace_control: string
  cdp_endpoint?: string
}

export type DesktopAppDriver = {
  resolve: (input: {
    cwd: string
    config: DesktopAppResolveConfig
  }) => Promise<DesktopAppTarget | undefined>
  start: (input: {
    target: DesktopAppTarget
    output_dir: string
    log_name: string
    env: Record<string, string>
    inherit_env: boolean
  }) => RunningProcess
}
