import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type ProcessRunner } from "../../../core/ports.ts"

export async function createSyntheticRepo(input: {
  repo_dir: string
  file_count: number
  file_size_kb: number
  seed: string
  process_runner: ProcessRunner
}) {
  await mkdir(input.repo_dir, { recursive: true })
  await Promise.all(
    Array.from({ length: input.file_count }, (_, index) =>
      writeFile(join(input.repo_dir, `file-${String(index).padStart(4, "0")}.txt`), syntheticText(input.seed, index, input.file_size_kb)),
    ),
  )
  await writeFile(join(input.repo_dir, "README.md"), `# Synthetic Memory Harness Repo\n\nSeed: ${input.seed}\n`)
  await input.process_runner.run("git", ["init"], { cwd: input.repo_dir })
  await input.process_runner.run("git", ["config", "user.email", "memory-harness@example.invalid"], { cwd: input.repo_dir })
  await input.process_runner.run("git", ["config", "user.name", "Memory Harness"], { cwd: input.repo_dir })
  await input.process_runner.run("git", ["add", "."], { cwd: input.repo_dir })
  await input.process_runner.run("git", ["commit", "-m", "seed synthetic repo"], { cwd: input.repo_dir })
}

export async function mutateSyntheticFile(input: { repo_dir: string; seed: string; step: number; file_count: number; file_size_kb: number }) {
  await writeFile(
    join(input.repo_dir, `file-${String(input.step % input.file_count).padStart(4, "0")}.txt`),
    syntheticText(`${input.seed}-step-${input.step}`, input.step, input.file_size_kb),
  )
}

function syntheticText(seed: string, index: number, fileSizeKb: number) {
  const line = `MEMORY-HARNESS ${seed} ${index} ${"x".repeat(180)}\n`
  const count = Math.ceil((fileSizeKb * 1024) / line.length)
  return Array.from({ length: count }, (_, lineIndex) => `${lineIndex.toString().padStart(6, "0")} ${line}`).join("")
}
