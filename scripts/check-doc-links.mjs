#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, normalize, resolve } from "node:path"

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const valueAfter = (flag) => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

const workspaceRoot = process.cwd()
const roots = ["README.md", "AGENTS.md", "docs", "packages"]
const fileArg = valueAfter("--file")
const files = fileArg ? [normalizePath(fileArg)] : roots.flatMap((root) => listMarkdownFiles(root))
const report = await buildLinkReport({ files, live: hasFlag("--live") })

if (hasFlag("--json")) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} else {
  process.stdout.write(`Mode: ${report.mode}\n`)
  process.stdout.write(`Files: ${report.files.length}\n`)
  process.stdout.write(`Links: ${report.checked}\n`)
  process.stdout.write(`Skipped external: ${report.skipped_external}\n`)
  for (const finding of report.findings) {
    process.stdout.write(`- ${finding.severity}: ${finding.file} ${finding.target} ${finding.message}\n`)
  }
}

if (report.findings.some((finding) => finding.severity === "error")) {
  process.exitCode = 1
}

async function buildLinkReport({ files, live }) {
  const links = files.flatMap((file) =>
    extractMarkdownLinks(readFileSync(join(workspaceRoot, file), "utf8")).map((target) => ({ file, target })),
  )
  const findings = []
  let skippedExternal = 0

  for (const link of links) {
    if (isExternalLink(link.target)) {
      if (live) findings.push(...(await checkExternalLink(link)))
      else skippedExternal += 1
      continue
    }
    const finding = checkLocalLink(link)
    if (finding) findings.push(finding)
  }

  return {
    mode: live ? "live" : "dry",
    files,
    checked: links.length,
    skipped_external: skippedExternal,
    findings,
  }
}

function listMarkdownFiles(root) {
  const absolute = join(workspaceRoot, root)
  if (!existsSync(absolute)) return []
  const stats = statSync(absolute)
  if (stats.isFile()) return root.endsWith(".md") ? [normalizePath(root)] : []
  return readdirSync(absolute).flatMap((entry) => {
    if (entry === "node_modules" || entry === "dist" || entry === "coverage") return []
    return listMarkdownFiles(join(root, entry))
  })
}

function extractMarkdownLinks(content) {
  const inlineLinks = [...content.matchAll(/(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((match) => match[1])
  const referenceLinks = [...content.matchAll(/^\s*\[[^\]]+\]:\s+(\S+)/gm)].map((match) => match[1])
  const bareLinks = [...content.matchAll(/https?:\/\/[^\s)>\]]+/g)].map((match) => match[0].replace(/[.,;:]+$/, ""))
  return [...new Set([...inlineLinks, ...referenceLinks, ...bareLinks])]
}

function checkLocalLink(link) {
  if (link.target.startsWith("#")) return undefined
  const [pathPart] = link.target.split("#")
  const decodedPath = decodeURIComponent(pathPart ?? "")
  if (!decodedPath || decodedPath.startsWith("mailto:")) return undefined
  const target = resolve(workspaceRoot, dirname(link.file), decodedPath)
  if (!isInsideWorkspace(target) || !existsSync(target)) {
    return {
      file: link.file,
      target: link.target,
      severity: "error",
      message: "local link target does not exist",
    }
  }
  return undefined
}

async function checkExternalLink(link) {
  if (blockedExternalLiveTarget(link.target)) {
    return [{ ...link, severity: "error", message: "external link target is blocked by live-link SSRF policy" }]
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(link.target, { method: "HEAD", signal: controller.signal })
    if (response.ok || [301, 302, 303, 307, 308, 403, 405].includes(response.status)) return []
    return [{ ...link, severity: "warning", message: `HTTP ${response.status}` }]
  } catch (error) {
    return [{ ...link, severity: "warning", message: error instanceof Error ? error.message : "request failed" }]
  } finally {
    clearTimeout(timeout)
  }
}

function isExternalLink(target) {
  return /^https?:\/\//.test(target)
}

function blockedExternalLiveTarget(target) {
  let url
  try {
    url = new URL(target)
  } catch {
    return true
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  return (
    url.username.length > 0 ||
    url.password.length > 0 ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    privateIpv4(hostname) ||
    privateIpv6(hostname)
  )
}

function privateIpv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false
  const parts = hostname.split(".").map(Number)
  if (parts.some((part) => part < 0 || part > 255)) return true
  const [first, second] = parts
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  )
}

function privateIpv6(hostname) {
  return hostname === "::1" || hostname.startsWith("fe80:") || hostname.startsWith("fd") || hostname.startsWith("fc")
}

function isInsideWorkspace(target) {
  const normalizedRoot = `${normalize(workspaceRoot)}\\`
  const normalizedTarget = normalize(target)
  return normalizedTarget === normalize(workspaceRoot) || normalizedTarget.startsWith(normalizedRoot)
}

function normalizePath(path) {
  return path.replace(/\\/g, "/")
}
