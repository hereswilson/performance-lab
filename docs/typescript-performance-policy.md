# TypeScript Performance Policy

Performance Lab uses TypeScript type diagnostics as an architecture signal, not
as a vanity metric. A high type count is acceptable when it buys clear contracts;
a growing type count is suspicious when it comes from duplicated contracts,
anonymous inferred shapes, large unions, intersection-heavy composition, or
accidental imports.

## Budget Increase Gate

Do not raise diagnostics budgets without trace evidence. When
`bun run typecheck:diagnostics` fails because `files`, `types`,
`instantiations`, memory, check time, or total time crosses a budget:

1. Run the same project with `extendedDiagnostics` and a trace. The short form
   of the required investigation is `tsc --generateTrace` plus the project
   being reviewed:

   ```bash
   tsc -p packages/runner/tsconfig.json --noEmit --extendedDiagnostics --generateTrace tmp/typescript-traces/runner
   tsc -p packages/opencode-adapter/tsconfig.json --noEmit --extendedDiagnostics --generateTrace tmp/typescript-traces/opencode-adapter
   ```

2. Inspect whether the increase comes from useful new contracts or from an
   avoidable hotspot.
3. Prefer a simplification when it removes duplication, accidental heavy
   imports, intersection-heavy object composition, giant unions, or unnamed
   complex conditional and mapped types.
4. Raise a budget only when the trace shows the increase is justified by useful
   product surface, and record that decision in the change.

Trace output may include local source paths and project structure. Keep it local
unless a human explicitly approves sharing it.

For recurring local tracking, use the opt-in self-profile command. It writes a
compact `summary.json` by default and only writes raw TypeScript traces when
`--generate-trace` is explicitly supplied:

```bash
bun run typecheck:self-profile -- --output-dir tmp/typescript-self-profile/latest
bun run typecheck:self-profile -- --generate-trace --output-dir tmp/typescript-self-profile/latest
```

## Coding Guidance

- Prefer `interface extends` for reusable object shapes that compose with other
  object shapes.
- Use type aliases for unions, primitive aliases, tuple shapes, and named
  conditional or mapped type helpers.
- Name complex conditional and mapped types instead of repeating them inline.
- Add explicit return types on exported or type-heavy functions when inference
  creates large anonymous types.
- Keep `tsconfig` input sets deliberate; do not typecheck generated artifacts,
  build output, or unrelated workspace folders.
- Use project references only when the codebase size makes the extra project
  graph worthwhile.

## Sources

- [TypeScript Performance Wiki](https://github.com/microsoft/TypeScript/wiki/Performance)
- [TypeScript Performance Tracing](https://github.com/microsoft/TypeScript/wiki/Performance-Tracing)
- [TypeScript 3.9 performance notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-3-9.html)
- [TypeScript 7.0 RC announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0-rc/)
