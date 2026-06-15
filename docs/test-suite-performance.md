# Test Suite Performance

Performance Lab treats test-suite speed as measured engineering work. A faster suite is useful only when coverage remains intact and failures stay visible.

## Primary Metric

`METRIC test_suite_seconds=<median wall clock seconds>`

Use the median of repeated focused runs when deciding whether a test-suite performance change is real. Single runs can guide exploration, but they should not justify broad claims.

## Secondary Metrics

- best and worst run seconds
- number of failed tests
- slowest test file seconds
- visible variance between repeated runs
- setup time removed from fixtures
- fixed sleeps or production timeouts avoided in tests

## Profiling Commands

Use focused commands first:

```sh
bun run test:agent-mode
bun run test:opencode-adapter
bun run test:experiment-runner
bun run test:cli
```

Use the full gate before claiming broad completion:

```sh
bun run verify
```

When exploring slow areas, prefer adding a local profiling script or temporary measurement around the specific lane. Do not hide failing or skipped tests to improve timing.

## Hypothesis Loop

Record test-suite performance work as a hypothesis, not a refactor preference.

| Hypothesis | Change | Before | After | Decision | Notes |
| --- | --- | ---: | ---: | --- | --- |
| Example: repeated process startup dominates a focused lane | Reuse an existing fake process gateway while preserving cancellation coverage | pending | pending | pending | Keep only if focused tests and `bun run verify` pass. |

The `Before` and `After` columns should use median values when possible.

## Signals To Watch

- repeated full-suite setup inside focused tests
- unnecessary spawned processes
- unnecessary filesystem or git repository setup
- production sleep durations used in timeout tests
- broad globs that pull unrelated lanes into a focused check
- serial tests that can safely use isolated fixtures
- flaky timing that disappears in focused runs but fails under full-suite load

## Dead Ends

Rejected test-speed ideas are useful evidence. Keep a short note when a change is discarded because it was noisy, reduced coverage, altered the failure mode, or made the suite less representative.

| Hypothesis | Change Tried | Before | After | Decision | Notes |
| --- | --- | ---: | ---: | --- | --- |
| Example: shorten a production timeout globally | Lowered default timeout instead of using a test override | pending | failed | discard | Production behavior changed, so the test no longer characterized the same contract. |

## Stop Conditions

Stop a test-suite performance slice when:

- coverage would be reduced;
- the optimized fixture no longer exercises the behavior under test;
- the timing improvement is inside noise;
- the change needs live network, credentials, or external services;
- the focused lane passes but `bun run verify` fails.
