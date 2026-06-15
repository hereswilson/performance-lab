import { type HarnessConfig } from "./config.ts"

export type ResolvedTargetEnv = {
  env: Record<string, string>
  inherit_env: boolean
}

export function resolveTargetEnv(input: {
  config: Pick<HarnessConfig, "target_env_policy" | "target_env" | "target_env_allowlist">
  harness_env: Record<string, string>
  source_env: Record<string, string | undefined>
}): ResolvedTargetEnv {
  const explicit = input.config.target_env
  if (input.config.target_env_policy === "inherit") {
    return {
      env: { ...explicit, ...input.harness_env },
      inherit_env: true,
    }
  }

  const allowlisted =
    input.config.target_env_policy === "allowlist" ? allowlistedEnv(input.source_env, input.config.target_env_allowlist) : {}

  return {
    env: { ...allowlisted, ...explicit, ...input.harness_env },
    inherit_env: false,
  }
}

function allowlistedEnv(source: Record<string, string | undefined>, allowlist: string[]) {
  const env: Record<string, string> = {}
  const sourceKeys = Object.keys(source)
  const usedNames = new Set<string>()

  for (const requestedName of allowlist) {
    const sourceName = source[requestedName] === undefined ? findCaseInsensitive(sourceKeys, requestedName) : requestedName
    if (!sourceName || usedNames.has(sourceName.toLowerCase())) continue
    const value = source[sourceName]
    if (value === undefined) continue
    usedNames.add(sourceName.toLowerCase())
    env[sourceName] = value
  }

  return env
}

function findCaseInsensitive(keys: string[], name: string) {
  const lowered = name.toLowerCase()
  return keys.find((key) => key.toLowerCase() === lowered)
}
