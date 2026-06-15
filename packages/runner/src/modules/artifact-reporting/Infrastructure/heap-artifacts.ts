import { readdir, stat } from "node:fs/promises"
import { join } from "node:path"

export async function findHeapSnapshots(dirs: string[]) {
  const found = await Promise.all(dirs.map((dir) => findInDir(dir).catch(() => [])))
  return found.flat().toSorted()
}

async function findInDir(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) return findInDir(file)
      if (entry.isFile() && entry.name.endsWith(".heapsnapshot")) return [file]
      if (!entry.isSymbolicLink()) return []
      return (await stat(file).catch(() => undefined))?.isFile() && entry.name.endsWith(".heapsnapshot") ? [file] : []
    }),
  )
  return nested.flat()
}
