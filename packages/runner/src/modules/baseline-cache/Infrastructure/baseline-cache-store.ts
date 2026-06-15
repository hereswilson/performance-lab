import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import {
  type BaselineCacheEntry,
  type BaselineCacheKey,
  type BaselineCacheStore,
} from "../Domain/baseline-cache.ts"

export function createJsonBaselineCacheStore(root: string): BaselineCacheStore {
  return {
    read: async (key) => {
      const file = Bun.file(cachePath(root, key))
      if (!(await file.exists())) return
      return file.json() as Promise<BaselineCacheEntry>
    },
    write: async (entry) => {
      await mkdir(cacheDir(root), { recursive: true })
      await Bun.write(
        cachePath(root, entry.key),
        JSON.stringify(
          {
            ...entry,
            cached_at: entry.cached_at ?? new Date().toISOString(),
          },
          null,
          2,
        ),
      )
    },
  }
}

function cacheDir(root: string) {
  return join(root, "baseline-cache")
}

function cachePath(root: string, key: BaselineCacheKey) {
  return join(cacheDir(root), `${key.hash}.json`)
}
