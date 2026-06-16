Runtime trace infrastructure adapters live behind workload composition.

The initial slice uses the runner's existing process runner for local black-box traces. Runtime-specific adapters such as PTY frame capture, Node trace events, OpenTelemetry spans, and platform profilers should be added here and injected through the PublicAPI workload factory instead of imported from other modules.
