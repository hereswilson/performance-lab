# Runtime Scope Policy

Runtime resources belong to a run, not to global process state.

Workloads may register cleanup with `WorkloadContext.deferCleanup(name, cleanup)`.
Deferred cleanups run in reverse registration order after `workload.cleanup`, on
both success and failure. Cleanup failures are recorded as `run.cleanup.failed`
step events so the original workload failure is not hidden.

Use run-scoped cleanup for started processes, CDP sessions, snapshot endpoints,
temporary servers, native diagnostics sessions, and other resources that must
not outlive the run that created them.

Native probe hosts are optional run-scoped resources. They remain default-off
until benchmark and smoke evidence proves lower observer overhead or platform
diagnostic value, and every probe path must fall back to the TypeScript
collector when unavailable, incomplete, or slower.

Effect is allowed for this orchestration in `Application` and `Infrastructure`.
The domain model and `PublicAPI` remain runtime-independent.
