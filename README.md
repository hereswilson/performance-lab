# Performance Lab

Performance Lab is a local-first diagnostic runner for memory and speed investigations across locally runnable or controllable software. The first supported wedge is Electron/Desktop pressure testing, with opencode kept as the first deep adapter, but the product direction is universal target compatibility through explicit target descriptors, workload adapters, and agent-readable artifacts.

The durable product objective lives in [`packages/runner/src/ELECTRON-PRESSURE-HARNESS.md`](packages/runner/src/ELECTRON-PRESSURE-HARNESS.md). Keep that file current when the goal changes so long-running Codex sessions and future compactions preserve the target.

## Packages

- `@performance-lab/runner`: generic contracts, experiment runner, artifact reporting, baseline cache, process sampling, native diagnostics, synthetic controls, desktop-app support, and current workload implementations.
- `@performance-lab/opencode-adapter`: opencode-specific workload composition that injects opencode services instead of coupling the runner back to the opencode repo.

## Local Verification

```bash
bun install
bun run verify
```

Generate public API docs locally with `bun run docs:api`; `bun run verify` checks that the TypeDoc entrypoints still build.

The opencode repository currently consumes the runner through a local `file:` dependency. After changing the extracted runner, run `bun install` from the opencode repo root before running opencode compatibility tests so Bun refreshes the local package copy.
