import { Effect } from "effect"

export function abortSignalEffect(signal: AbortSignal | undefined, error: () => Error): Effect.Effect<never, Error> {
  if (!signal) return Effect.never
  if (signal.aborted) return Effect.fail(error())
  return Effect.callback<never, Error>((resume) => {
    const abort = () => resume(Effect.fail(error()))
    signal.addEventListener("abort", abort, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", abort))
  })
}

export function timeoutFailureEffect(timeoutMs: number | undefined, error: () => Error): Effect.Effect<never, Error> {
  if (timeoutMs === undefined) return Effect.never
  return Effect.sleep(Math.max(0, timeoutMs)).pipe(Effect.flatMap(() => Effect.fail(error())))
}

export function pollUntilEffect<E>(
  probe: () => Effect.Effect<boolean, E>,
  options: { interval_ms?: number } = {},
): Effect.Effect<void, E> {
  return probe().pipe(
    Effect.flatMap((ok) =>
      ok ? Effect.void : Effect.sleep(options.interval_ms ?? 250).pipe(Effect.flatMap(() => pollUntilEffect(probe, options))),
    ),
  )
}
