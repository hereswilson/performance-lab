import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { findHeapSnapshots } from "../../src/infrastructure/heap-artifacts"

describe("memory harness heap artifacts", () => {
  test("finds heap snapshots recursively under artifact directories", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-heaps-"))
    try {
      await mkdir(join(root, "heaps"), { recursive: true })
      await writeFile(join(root, "heaps", "server.heapsnapshot"), "{}")
      await writeFile(join(root, "not-a-snapshot.txt"), "")

      expect(await findHeapSnapshots([root])).toEqual([join(root, "heaps", "server.heapsnapshot")])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("skips missing directories", async () => {
    expect(await findHeapSnapshots([join(tmpdir(), "missing-memory-harness-dir")])).toEqual([])
  })
})
