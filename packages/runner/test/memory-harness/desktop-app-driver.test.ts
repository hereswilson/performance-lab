import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig } from "../../src/core/config"
import { type ProcessRunner } from "../../src/core/ports"
import {
  createLocalDesktopAppDriver,
  desktopAppHarnessEnv,
  desktopWarmupMs,
} from "../../src/infrastructure/local-desktop-app-driver"

describe("memory harness desktop app driver", () => {
  test("resolves an explicit desktop command", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-desktop-driver-"))

    try {
      await expect(
        createLocalDesktopAppDriver(createProcessRunner()).resolve({
          cwd: root,
          config: { ...defaultConfig(), desktop_command: "electron", desktop_args: ["."] },
        }),
      ).resolves.toEqual({
        command: "electron",
        args: ["."],
        cwd: root,
        source: "explicit",
        prestart: [],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("resolves the repo-local Electron dev wrapper", async () => {
    const root = await mkdtemp(join(tmpdir(), "memory-harness-desktop-driver-"))
    const desktop = join(root, "packages", "desktop")

    try {
      await mkdir(desktop, { recursive: true })
      await Bun.write(join(desktop, "package.json"), JSON.stringify({ scripts: { dev: "electron-vite dev" } }))

      await expect(
        createLocalDesktopAppDriver(createProcessRunner()).resolve({
          cwd: join(root, "packages", "opencode"),
          config: defaultConfig(),
        }),
      ).resolves.toEqual({
        command: "node",
        args: [join(desktop, "node_modules", "electron-vite", "bin", "electron-vite.js"), "dev"],
        cwd: desktop,
        source: "repo-local",
        prestart: [{ command: "bun", args: ["./scripts/predev.ts"], cwd: desktop }],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("starts a desktop target with harness environment and process logs", () => {
    const starts: string[] = []
    const envs: Array<Record<string, string> | undefined> = []

    createLocalDesktopAppDriver({
      ...createProcessRunner(),
      start: (command, args, options) => {
        starts.push([options?.cwd ?? "", command, ...args].join(" "))
        envs.push(options?.env)
        return createProcessRunner().start(command, args)
      },
    }).start({
      target: { command: "electron", args: ["."], cwd: "app", source: "explicit", prestart: [] },
      output_dir: "out",
      log_name: "electron-pressure",
      env: desktopAppHarnessEnv({ port: 3300 }),
      inherit_env: false,
    })

    expect(starts).toEqual(["app electron ."])
    expect(envs[0]).toMatchObject({
      OPENCODE_MEMORY_HARNESS: "1",
      OPENCODE_PORT: "3300",
      OPENCODE_TEST_ONBOARDING: "1",
    })
  })

  test("keeps warmup bounded for short and long desktop runs", () => {
    expect(desktopWarmupMs(0)).toBe(0)
    expect(desktopWarmupMs(5_000)).toBe(2_000)
    expect(desktopWarmupMs(60_000)).toBe(10_000)
  })
})

function createProcessRunner(): ProcessRunner {
  return {
    run: async (command, args) => ({ command, args, exit_code: 0, stdout: "", stderr: "" }),
    start: (command, args) => ({
      pid: 123,
      command,
      args,
      exited: Promise.resolve(0),
      stop: async () => {},
    }),
  }
}
