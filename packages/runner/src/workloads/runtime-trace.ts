import { createRuntimeTraceWorkload, type RuntimeTraceSurface } from "../modules/runtime-trace/PublicAPI/index.ts"

export function runtimeTraceWorkload(name: string, surface: RuntimeTraceSurface) {
  return createRuntimeTraceWorkload({ name, surface })
}
