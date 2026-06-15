import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import {
  abortSignalEffect,
  pollUntilEffect,
  timeoutFailureEffect,
} from "../../src/infrastructure/effect-async"

describe("memory harness Effect async helpers", () => {
  test("turns an already-aborted signal into a caller-specific failure", async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(Effect.runPromise(abortSignalEffect(controller.signal, () => new Error("custom abort")))).rejects.toThrow(
      "custom abort",
    )
  })

  test("turns a later abort signal into a caller-specific failure", async () => {
    const controller = new AbortController()
    const wait = Effect.runPromise(abortSignalEffect(controller.signal, () => new Error("later abort")))

    controller.abort()

    await expect(wait).rejects.toThrow("later abort")
  })

  test("turns a timeout into a caller-specific failure", async () => {
    await expect(Effect.runPromise(timeoutFailureEffect(0, () => new Error("custom timeout")))).rejects.toThrow(
      "custom timeout",
    )
  })

  test("polls until the probe reports readiness", async () => {
    let attempts = 0

    await Effect.runPromise(
      pollUntilEffect(
        () =>
          Effect.sync(() => {
            attempts += 1
            return attempts >= 3
          }),
        { interval_ms: 0 },
      ),
    )

    expect(attempts).toBe(3)
  })
})
