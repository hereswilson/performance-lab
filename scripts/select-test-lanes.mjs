#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import {
  isPerformanceLabRelevantPath,
  selectPerformanceLabTestLanes,
} from "../packages/runner/src/contracts/testing-governance.ts"

const args = process.argv.slice(2)
const hasFlag = (flag) => args.includes(flag)
const valuesAfter = (flag) => {
  const index = args.indexOf(flag)
  if (index === -1) return []
  const values = []
  for (let cursor = index + 1; cursor < args.length && !args[cursor].startsWith("--"); cursor += 1) {
    values.push(args[cursor])
  }
  return values
}

const files = (hasFlag("--files") ? valuesAfter("--files") : hasFlag("--changed") ? changedFiles() : []).filter(
  isPerformanceLabRelevantPath,
)
const result = selectTestLanes(files)

if (hasFlag("--json")) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} else {
  process.stdout.write(`Changed files: ${result.files.length}\n`)
  process.stdout.write(`Lanes: ${result.lanes.join(", ") || "none"}\n`)
  process.stdout.write(`Scripts: ${result.scripts.join(", ") || "bun run test"}\n`)
  for (const [script, paths] of Object.entries(result.reasons)) {
    process.stdout.write(`- ${script}: ${paths.join(", ")}\n`)
  }
}

export function selectTestLanes(files) {
  return selectPerformanceLabTestLanes(files)
}

function changedFiles() {
  const commands = [
    ["git", ["diff", "--name-only"]],
    ["git", ["diff", "--name-only", "--cached"]],
    ["git", ["ls-files", "--others", "--exclude-standard"]],
  ]
  return [
    ...new Set(
      commands.flatMap(([command, commandArgs]) => {
        try {
          return execFileSync(command, commandArgs, { encoding: "utf8" })
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        } catch {
          return []
        }
      }),
    ),
  ].sort()
}
