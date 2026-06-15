# Side-Effect Runtime Policy

The Effect runtime may orchestrate retries, timeouts, dependencies, and typed
failures in module `Application` and `Infrastructure` layers. Effect is not the domain model.

## Layer Policy

| Layer | Policy |
| --- | --- |
| `Domain` | Keep pure TypeScript policies, value objects, and decisions. Do not import the Effect runtime. |
| `Application` | Effect is allowed when orchestration, failure handling, retries, or dependency coordination are complex enough to justify it. |
| `Infrastructure` | Effect is allowed behind ports for process, filesystem, network, provider, and runtime adapters. |
| `PublicAPI` | Keep contracts serializable and Promise-friendly. Do not expose Effect types or imports. |
| `Tests` | Tests may exercise any layer, but production test fixtures should not force Effect into pure policies. |

Do not convert deterministic helpers just to make them Effect-shaped. The goal is
safer side effects and clearer boundaries, not a runtime monoculture.

Application code may use Effect to coordinate run-scoped cleanup, retries,
timeouts, or callback-heavy resource lifecycles. Keep those runtime details out
of `Domain` decisions and out of `PublicAPI` contracts.

`modules check` enforces the production boundary by rejecting `effect` imports in
`Domain` and `PublicAPI`.
