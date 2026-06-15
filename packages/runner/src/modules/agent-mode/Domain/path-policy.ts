export function pathContains(allowedPath: string, file: string) {
  const root = normalizePolicyPath(allowedPath)
  const target = normalizePolicyPath(file)
  if (root.escaped || target.escaped) return false
  if (root.drive !== target.drive) return false
  if (root.absolute !== target.absolute) return false
  return target.path === root.path || target.path.startsWith(`${root.path}/`)
}

export function isSafeRepoRelativePath(value: string) {
  const normalized = normalizePolicyPath(value)
  return normalized.path.length > 0 && !normalized.escaped && !normalized.absolute && normalized.drive === undefined
}

export function samePathSet(left: string[], right: string[]) {
  const normalizedLeft = left.map(pathKey).sort()
  const normalizedRight = right.map(pathKey).sort()
  if (normalizedLeft.length !== normalizedRight.length) return false
  return normalizedLeft.every((value, index) => value === normalizedRight[index])
}

function pathKey(value: string) {
  const normalized = normalizePolicyPath(value)
  return [normalized.escaped ? "escaped" : "safe", normalized.drive ?? "", normalized.absolute ? "absolute" : "relative", normalized.path].join(
    "|",
  )
}

function normalizePolicyPath(value: string) {
  const withSlashes = value.replace(/\\/g, "/")
  const driveMatch = /^([a-zA-Z]:)(?:\/|$)/.exec(withSlashes)
  const drive = driveMatch?.[1]?.toLowerCase()
  const withoutDrive = drive ? withSlashes.slice(drive.length).replace(/^\/+/, "") : withSlashes
  const absolute = drive !== undefined || withoutDrive.startsWith("/")
  const parts: string[] = []
  let escaped = false

  for (const part of withoutDrive.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (parts.length === 0) {
        escaped = true
        continue
      }
      parts.pop()
      continue
    }
    parts.push(part)
  }

  const path = parts.join("/")
  return {
    path: drive ? path.toLowerCase() : path,
    drive,
    absolute,
    escaped,
  }
}
