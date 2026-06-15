# Ecosystem Coverage Catalog

This catalog is a planning input for universal target support. It does not claim that Performance Lab supports every listed language, framework, platform, or system. An entry is only `supported` after it has a target descriptor, adapter or black-box proof, smoke evidence, artifact policy, and support-matrix row.

## Status Vocabulary

- `cataloged`: known ecosystem item that can inform metadata, corpus planning, and future adapter priorities.
- `experimental`: has a descriptor or prototype but lacks the full support bar.
- `supported`: has descriptor, test proof, smoke evidence, artifact policy, docs, and known limitations.
- `blocked`: known item with a missing required capability, unsafe default behavior, or unavailable local execution model.
- `deprecated`: previously supported or cataloged but no longer recommended for new support work.

## Capability Tags

Universal support should start with metadata and interfaces, not a language-specific branch. Each catalog entry should be tagged with the smallest useful set of capabilities.

| Tag Family            | Examples                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Target interface      | command/process, endpoint/protocol, UI/device, platform-hosted plugin, runtime/deep diagnostic, data/store, queue/stream, infrastructure, white-box repair.                          |
| Language identity     | base language, dialect, standard edition, major/minor version, runtime, compiler/toolchain, target triple, ABI, package manager, framework version.                                  |
| Runtime model         | native, VM, JIT, interpreter, AOT, bytecode, browser, WASM, database engine, managed cloud service, device/simulator, kernel/firmware.                                               |
| Low-level execution   | assembly, machine code, chip ISA, ISA version, microarchitecture, binary format, ABI, symbol/debug-info format, accelerator API, accelerator architecture, IR such as PTX or SPIR-V. |
| Memory model          | tracing GC, reference counting, ARC, RAII, manual allocation, arena/pool allocation, managed heap, native heap, browser heap, database buffer/cache.                                  |
| Concurrency model     | threads, async/await, event loop, green threads, goroutines/CSP, actors, coroutines, promises/futures, reactive streams, worker pool, process pool, scheduler, interrupt/ISR.        |
| Workload shape        | startup, idle, request/response, batch, stream, queue consume, UI navigation, render loop, compilation, transaction, query, cache warmup, file IO, network IO, simulation tick.       |
| Probe shape           | process tree, resource counters, request timings, traces/spans, logs, CPU profile, heap profile, allocation timeline, DOM/UI metrics, DB query plan, queue lag, file/socket counts. |
| Artifact sensitivity  | process logs, command args, env, local paths, heap dumps, native dumps, DB/query samples, traces, screenshots/video, source snippets, prompts, customer data.                         |
| Repair eligibility    | no source, read-only source, local git, monorepo scope, generated code, migration files, infra code, tests known, tests unknown, human review required.                               |

## Source Seeds

- Exercism currently lists 82 language tracks, which is a useful broad language seed.
- Stack Overflow Developer Survey 2025 provides current usage signals across languages, databases, cloud/dev tooling, and web frameworks.
- Framework taxonomies, including BairesDev's framework list, are useful for application-family tags. They should be treated as taxonomy inputs, not popularity or support authority.

## Complete Exercism Track Seed

As of June 14, 2026, Exercism's public tracks page lists these 82 active language tracks. Keep these as `cataloged` language entries until a support row proves a stronger status.

| Track | Track | Track | Track |
| ----- | ----- | ----- | ----- |
| 8th | ABAP | ARM64 Assembly | Arturo |
| AWK | Ballerina | Bash | Batch Script |
| C | C# | C++ | Cairo |
| CFML | Clojure | COBOL | CoffeeScript |
| Common Lisp | Crystal | D | Dart |
| Delphi Pascal | Elixir | Elm | Emacs Lisp |
| Erlang | Euphoria | F# | Fortran |
| Free Pascal | Futhark | Gleam | Go |
| Groovy | Haskell | Idris | Java |
| JavaScript | jq | Julia | Kotlin |
| Lean | Lisp Flavoured Erlang | Lua | MIPS Assembly |
| MoonScript | Nim | Objective-C | OCaml |
| Odin | Perl | Pharo | PHP |
| PowerShell | Prolog | PureScript | Pyret |
| Python | R | Racket | Raku |
| ReasonML | Red | Roc | Ruby |
| Rust | Scala | Scheme | SQLite |
| Standard ML | Swift | Tcl | TypeScript |
| Uiua | Unison | V | Vim script |
| Visual Basic | WebAssembly | Wren | x86-64 Assembly |
| YAMLScript | Zig |  |  |

## Additional Language And Markup Signals

Stack Overflow's 2025 programming, scripting, and markup language list overlaps heavily with Exercism, but it also adds practical aliases and ecosystem entries that should be cataloged even when Exercism does not expose them as active language tracks.

| Stack Overflow Signal | Catalog Treatment |
| --------------------- | ----------------- |
| HTML/CSS | Catalog as markup/UI technology and frontend workload input; not a process runtime by itself. |
| SQL | Catalog as query language family; map specific support to SQLite, PostgreSQL, MySQL, SQL Server, Oracle, DB2, warehouse, and embedded database descriptors. |
| Bash/Shell | Alias to Bash plus shell-family descriptor covering sh, zsh, fish, POSIX shell, and platform shell scripts. |
| Assembly | Alias family covering ARM64 Assembly, MIPS Assembly, x86-64 Assembly, and future architecture-specific assembly descriptors. |
| Visual Basic (.NET) | Alias to Visual Basic plus .NET runtime tags. |
| VBA | Catalog separately from Visual Basic because the host boundary is Office/COM/application automation rather than a normal .NET app. |
| MATLAB | Catalog as numerical/data/desktop runtime; current docs already include it as a data language even though it is not an Exercism active track. |
| GDScript | Catalog as game-engine scripting, primarily Godot workload/adapter metadata. |
| MicroPython | Catalog as embedded Python runtime with device/simulator support requirements. |
| Mojo | Catalog as emerging Python-adjacent native/data/ML language; `cataloged` until local tooling and adapter proof exist. |
| Ada | Catalog as systems/safety-critical language even though it is not in the current Exercism active track list. |
| Delphi | Alias to Delphi Pascal for language taxonomy; desktop/runtime support depends on toolchain availability. |
| Lisp | Alias family covering Common Lisp, Scheme, Racket, Emacs Lisp, Clojure, and Lisp Flavoured Erlang where appropriate. |

## Dialects, Versions, And Toolchains

Language support is not complete if it only records a language name. The catalog and target descriptors should treat dialects, major versions, runtime implementations, compilers, transpilers, and package managers as compatibility dimensions. Support can be `supported` for one dialect/version/toolchain and only `cataloged`, `experimental`, or `blocked` for another.

| Dimension                    | Examples                                                                                                                                                                                                                  | Why It Matters                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Language major/minor version | Python 2 vs Python 3; Java 8/11/17/21-style release lines; C# language versions; C++11/14/17/20/23; ECMAScript editions; TypeScript compiler versions; PHP 7 vs 8; Ruby 2 vs 3.                                            | Runtime behavior, syntax, dependency support, GC behavior, and repair recipes differ by version.         |
| Dialect / vendor extension   | T-SQL, PL/SQL, PL/pgSQL, MySQL/MariaDB SQL, SQLite SQL, BigQuery Standard SQL, Snowflake SQL, Redshift SQL, Spark SQL, DuckDB SQL, ClickHouse SQL, Cassandra CQL, Cypher, Gremlin.                                       | Query syntax, execution plans, profiler hooks, locking behavior, and safe repairs differ by database.   |
| Runtime implementation       | CPython, PyPy, MicroPython, Pyodide; Node.js, Deno, Bun, browser JS engines; JVM HotSpot/OpenJ9/GraalVM; .NET Framework/.NET/Mono/Unity; BEAM; LuaJIT; CRuby/JRuby/TruffleRuby.                                          | The same source language can have different memory, startup, profiling, and package behavior.           |
| Compiler / frontend          | Clang, GCC, MSVC, rustc, Swift compiler, Go toolchain, javac, kotlinc, scalac, Roslyn, TypeScript `tsc`, Babel, SWC, esbuild, Vite, Webpack, Svelte compiler.                                                             | Build time, diagnostics, emitted artifacts, source maps, and optimization behavior depend on toolchain. |
| Intermediate representation  | LLVM IR, MLIR, JVM bytecode, .NET IL, WebAssembly, TypeScript-to-JavaScript output, Babel/SWC output, source maps.                                                                                                        | Performance issues may live in generated or lowered code, not the handwritten source.                    |
| Low-level binary dimensions  | x86-64, ARM64, RISC-V, PTX, SPIR-V, AVX2/AVX-512, ARMv8, ELF, Mach-O, PE/COFF, cubin, SysV AMD64, Windows x64, AAPCS64, DWARF, PDB, dSYM.                                                         | Native, GPU, embedded, compiler, and binary-only issues may require instruction-level diagnosis.        |
| Target platform              | OS, architecture, libc, target triple, ABI, GPU/accelerator, browser engine, mobile OS version, simulator/device model, container base image.                                                                               | Baseline compatibility and profiler availability depend on platform details.                            |
| Package / build environment  | npm/pnpm/Yarn/Bun, pip/Poetry/uv, Cargo, Maven/Gradle, NuGet, Composer, Bundler, Go modules, CocoaPods/SPM, vcpkg/Conan/CMake, Bazel, Pants, Buck, Nx, Turborepo.                                                         | Dependency graph, cache behavior, lockfiles, generated code, and build performance depend on tooling.    |
| Framework/runtime version    | React/Next.js, Angular, Vue/Nuxt, Spring Boot, ASP.NET Core, Django/FastAPI, Rails, Laravel, Phoenix, Flutter, React Native, Unity, Unreal, Electron, Tauri, Kubernetes, PostgreSQL, Redis, Kafka, OpenTelemetry versions. | Adapter support and known performance patterns are often version-specific.                              |

Minimum descriptor fields for this layer:

- `language`: normalized base language or query language.
- `dialect`: optional language/database/vendor dialect.
- `language_version`: exact version, major range, standard edition, or `unknown`.
- `runtime`: runtime implementation when separate from the language.
- `runtime_version`: exact version, major range, or `unknown`.
- `compiler_or_toolchain`: compiler, transpiler, build tool, or database engine.
- `compiler_or_toolchain_version`: exact version, major range, or `unknown`.
- `target_platform`: OS/arch/browser/device/container/runtime target information.
- `package_manager`: package manager or build system when relevant.
- `instruction_set_architecture`, `isa_version`, `microarchitecture`, `accelerator_api`, `accelerator_architecture`, `binary_format`, `abi`, `symbol_format`, `endianness`, and `word_size`: low-level dimensions when native, GPU, embedded, compiler, binary, or machine-code diagnosis may matter.
- `frameworks`: framework/library names with optional versions.
- `support_scope`: which of these dimensions are proven by tests and smoke evidence.

Do not enumerate every patch release in docs. Store exact observed versions in manifests and support evidence, then let support-matrix entries declare ranges such as `python >=3.10 <3.14`, `node 20.x`, `postgres 16.x`, or `typescript 5.x` when those ranges are backed by tests.

## Comprehensive Target Family Checklist

This checklist is intentionally broader than the first supported product matrix. Use it to seed descriptors, support-matrix gaps, corpus metadata, and future adapter priorities.

| User-Facing Target Family      | Representative Targets                                                                                                                         | First Useful Capability Model                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Frontend / web app             | SPA, MPA, SSR/SSG/ISR app, dashboard, admin console, static site, design system preview, marketing site.                                        | Browser UI driver, route/workflow script, DOM/timing/resource probes, optional CDP traces.                        |
| Mobile app                     | iOS, Android, React Native, Flutter, Kotlin Multiplatform, .NET MAUI, Ionic/Capacitor.                                                        | Simulator/device launcher, app lifecycle hooks, UI automation, startup/render timing, sensitive screenshot policy. |
| Desktop app                    | Electron, Tauri, Qt, WPF, WinUI, WinForms, SwiftUI/AppKit, GTK, JavaFX, Swing, Avalonia, Flutter desktop.                                     | Command/process target, window lifecycle, process tree, UI automation, optional runtime/renderer probes.          |
| CLI                            | Developer tools, package managers, compilers, formatters, linters, migration tools, admin tools.                                               | Command target, argv/env policy, stdout/stderr redaction, duration/RSS/resource metrics.                         |
| TUI                            | Terminal dashboards, editors, ncurses apps, keyboard-driven panels, log viewers, ops consoles.                                                 | Pseudo-terminal workload driver, terminal transcript policy, key-sequence scripts, duration/RSS metrics.          |
| Browser extension              | Chrome, Firefox, Safari, Edge extensions; devtools extensions; userscripts.                                                                     | Host browser fixture, extension load boundary, page script workload, CDP/browser artifacts.                       |
| Platform/plugin-style app      | Figma plugins, VS Code extensions, JetBrains plugins, Shopify apps, WordPress/Drupal plugins, Salesforce apps, Slack/Discord apps.             | Host-platform fixture or local emulator, platform event workload, strict artifact redaction.                      |
| Chatbot / conversational app   | Slack bots, Discord bots, support bots, AI assistants, MCP/ACP frontends, helpdesk automations.                                                | Conversation transcript fixture, endpoint/protocol driver, prompt/customer-data redaction, latency/error metrics. |
| Voice app                      | Alexa skills, phone IVR, speech assistants, call-center bots, voice command surfaces.                                                          | Audio/text fixture, intent workload, endpoint latency, transcript sensitivity labels.                             |
| Game client                    | Unity, Unreal, Godot, Bevy, Roblox, Phaser, Three.js/Babylon.js, custom engines.                                                               | Startup/load scene, render loop/tick driver, frame pacing, memory, asset loading probes.                          |
| AR/VR/XR app                   | visionOS, RealityKit, ARKit, ARCore, OpenXR, Meta Quest, HoloLens.                                                                            | Simulator/device bridge, scripted scene/session, frame timing, memory, high-sensitivity media policy.             |
| Embedded UI                    | Kiosks, car dashboards, appliances, medical devices, industrial HMIs.                                                                          | Simulator/remote-control bridge, event replay, local log import, strict safety and artifact policy.               |

| Server / Integration Target Family | Representative Targets                                                                                                                   | First Useful Capability Model                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Backend API                        | REST, GraphQL, gRPC, tRPC, WebSocket APIs, BFFs, API gateways, reverse proxies.                                                         | Endpoint workload driver, request timings, concurrency/throughput, traces, local auth fixture.                  |
| Application server                 | Business workflows, auth/validation, domain modules, monoliths, modular monoliths, service processes.                                    | Command/process plus endpoint driver, transaction scenarios, resource and latency evidence.                     |
| Worker / background job            | Email, file conversion, media processing, queues, schedulers, task runners, async job processors.                                        | Job enqueue/trigger driver, queue depth/latency, memory/resource metrics, retry/dead-letter evidence.           |
| Batch job                          | ETL/ELT, reports, data migration, billing/reconciliation, analytics refresh, scientific compute.                                        | Command/DAG driver, input fixture, duration, memory, file/object-store IO, partial-output policy.               |
| Cron / scheduler                   | Timed tasks, maintenance jobs, cache refresh, cleanup, recurring reports.                                                                | Time-trigger simulation, idempotency guard workload, duration/resource metrics.                                 |
| Message consumer                   | Kafka, RabbitMQ, SQS, Pub/Sub, NATS, Redis Streams, Pulsar, Kinesis, MQTT.                                                              | Queue fixture, producer/consumer workload, lag/backpressure/retry metrics.                                     |
| Real-time server                   | Chat, multiplayer, live dashboard, collaboration, presence, notifications.                                                              | Multi-client script, connection churn, fanout latency, memory/socket counts.                                   |
| Streaming system                   | Event streams, logs, market data, IoT ingestion, analytics streams.                                                                     | Stream replay, throughput/lag, backpressure, memory/resource evidence.                                        |
| Integration service                | Webhooks, ETL glue, partner APIs, sync engines, SaaS connectors, middleware transforms.                                                  | Fake upstream/downstream fixtures, retry/error-path workload, request timings, redaction policy.                |
| Middleware                         | Auth, logging, rate limits, routing, transforms, compression, cache layers.                                                              | Endpoint pipeline workload, per-stage timing, policy/correctness guard checks.                                 |

| Data / Operations / Specialized Family | Representative Targets                                                                                                               | First Useful Capability Model                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Relational database                    | PostgreSQL, MySQL, MariaDB, SQLite, SQL Server, Oracle, CockroachDB, DB2.                                                           | Query workload, plan/lock/pool/cache evidence, storage IO, sensitive data policy.                              |
| NoSQL / document / wide-column         | MongoDB, DynamoDB, Cassandra, Cosmos DB, Firestore, Firebase Realtime Database, CouchDB, Couchbase.                                  | Query/request workload, index/hot-partition/capacity evidence, storage/cache metrics.                          |
| Cache / key-value                      | Redis, Valkey, Memcached, RocksDB, LMDB, application cache, CDN cache.                                                               | Hit/miss workload, eviction/cardinality metrics, memory and network latency.                                  |
| Search / vector / graph                | Elasticsearch, OpenSearch, Solr, Meilisearch, pgvector, Pinecone, Weaviate, Milvus, Qdrant, Neo4j.                                  | Query/index/ingestion workload, latency, memory, quality or recall guard metrics.                             |
| Time-series / warehouse / lake         | InfluxDB, TimescaleDB, Prometheus storage, ClickHouse, BigQuery, Snowflake, Redshift, Databricks, S3/GCS/Azure Blob, Parquet.       | Scan/query/ingestion workload, partition/cache/storage evidence, cost proxy metrics.                           |
| CI/CD and build systems                | GitHub Actions, GitLab CI, Azure Pipelines, Jenkins, Buildkite, CircleCI, package/build tools.                                       | Build/test workload, cache hit rate, step timing, artifact size, failure state evidence.                       |
| Infrastructure / platform              | Docker, Kubernetes, ECS, Nomad, VMs, bare metal, Terraform/Pulumi/CloudFormation/CDK, load balancers, CDNs, secrets managers.        | Local/container smoke, deployment config analysis, cold start/resource metrics, no-secret artifact policy.      |
| Observability stack                    | OpenTelemetry, Prometheus, Grafana, Datadog, New Relic, Splunk, ELK/OpenSearch, Sentry, Honeycomb.                                  | Trace/metric/log import/export, redacted aggregate signals, local-only defaults.                               |
| ML/AI system                           | Training pipeline, inference server, model registry, eval system, RAG pipeline, recommendation/ranking/search relevance system.      | Batch/service workload, latency/memory/GPU/resource, quality guard metric, prompt/data redaction.              |
| Developer tool                         | IDE, language server, linter, formatter, compiler, package manager, test runner, local agent tool.                                   | Command/process and/or editor plugin workload, file/project fixture, memory/resource/timing evidence.          |
| Mainframe / legacy                     | COBOL, JCL, CICS, DB2, z/OS wrappers, terminal workflows, batch bridges.                                                            | Local wrapper or emulator, batch/terminal workload, strict artifact review.                                    |
| Embedded / firmware / control          | Firmware, microcontrollers, drivers, robotics, avionics, SCADA/ICS, industrial control.                                             | Simulator/device bridge, log/trace import, event replay, human review and safety gates.                        |
| OS / kernel / drivers                  | Linux, Windows internals, schedulers, filesystems, network stacks, device drivers.                                                   | Build/test/trace import, native profiler, high-risk artifact policy, no default mutation.                      |
| Business platforms                     | ERP, CRM, CMS, e-commerce, payments, identity, security systems.                                                                     | Workflow/API workload, transaction correctness guard, audit-safe artifacts, privacy and compliance labels.     |

## Architecture And Domain Tags

Architecture is usually metadata for workload and repair planning rather than a target by itself.

| Tag Group              | Tags                                                                                                                                       | Why It Matters                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Application shape      | monolith, modular monolith, microservices, SOA, serverless, client-server, peer-to-peer, distributed system.                               | Controls launch topology, blast radius, baseline compatibility, and repair scope.               |
| Internal architecture  | layered, Clean Architecture, hexagonal/ports-and-adapters, vertical slice, plugin architecture, CQRS, event sourcing, pipe-and-filter.      | Guides white-box repair context and prevents agents from violating local boundaries.             |
| Communication style    | request/response, event-driven, pub/sub, streaming, polling, sync replication, async jobs, webhooks, RPC.                                  | Determines workload driver, failure modes, and evidence mapping.                                |
| Deployment model       | local command, container, VM, Kubernetes, serverless emulator, device/simulator, platform host, CI job, managed service.                   | Determines launcher, cleanup, network policy, and what can be measured locally.                 |
| Domain                 | finance, healthcare, games, ML/AI, embedded, enterprise, developer tools, security, identity, payments, commerce, content, IoT, education. | Determines artifact sensitivity, correctness guards, and acceptable automation boundaries.       |

## Language Concept Tags

Language support should cover concepts that affect performance and repair, not just names.

| Concept Area       | Tags / Examples                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime            | native binary, VM, JIT, interpreter, browser runtime, WASM, transpiled, embedded scripting, database runtime.                                                |
| Memory             | tracing GC, generational GC, reference counting, ARC, manual allocation, RAII, ownership/borrow checking, arenas, object pools, native buffers, mmap.        |
| Concurrency        | OS threads, event loop, async/await, promises/futures, actors, green threads, goroutines, coroutines, reactive streams, STM, locks, atomics, process model. |
| Packaging/build    | package manager, lockfile, monorepo, workspace, transpilation, bundling, native extension, cross-compilation, container build, generated code.              |
| Testing/benchmark  | unit, integration, e2e, property, snapshot, benchmark, load test, smoke, simulator/device test, golden corpus, mutation/sandbox test.                       |
| Observability      | logs, metrics, traces, heap profile, CPU profile, allocation profile, flamegraph, query plan, queue lag, frame timing, screenshots/video.                   |
| Repair constraints | generated files, migrations, schema changes, public API, safety-critical path, compliance data, source unavailable, binary-only target, vendor plugin.      |

## Language Seed

Seed the language catalog from broad language inventories such as Exercism, then enrich with current usage signals such as Stack Overflow. Keep aliases normalized so `C#`, `csharp`, and `.NET` do not become conflicting runtime entries.

| Family                         | Languages / Tracks                                                                                                                                                                  | Primary Tags                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Web and scripting              | JavaScript, TypeScript, CoffeeScript, PureScript, Elm, HTML/CSS, jq, AWK, Bash, Batch Script, PowerShell, Tcl, Vim script, YAMLScript.                                              | browser, Node/Bun/Deno, scripting, command/process, endpoint/protocol, UI.                            |
| Systems and native             | C, C++, Rust, Zig, Odin, V, D, Ada, ARM64 Assembly, x86-64 Assembly, MIPS Assembly, WebAssembly.                                                                                    | native, manual/RAII, process, kernel/driver, embedded, WASM, profiler.                                |
| Managed enterprise             | Java, C#, F#, Visual Basic, Kotlin, Scala, Groovy, ABAP, COBOL, Delphi Pascal, Free Pascal.                                                                                        | VM/CLR/JVM, backend, desktop, enterprise, mainframe, managed heap.                                    |
| Python and data                | Python, R, Julia, MATLAB, Mojo, Futhark.                                                                                                                                            | interpreter/JIT, data pipeline, ML/AI, backend, batch, notebooks, native extensions.                  |
| Functional / BEAM / Lisp       | Elixir, Erlang, Gleam, Haskell, OCaml, Standard ML, Common Lisp, Scheme, Racket, Clojure, Lisp Flavoured Erlang, Raku, ReasonML, F#, Idris, Lean, Prolog, Unison, Roc.              | functional, actors/VM, theorem/prolog, backend, concurrency, compiler/interpreter.                   |
| Mobile and client-heavy        | Swift, Objective-C, Dart, Kotlin, Java, C#, JavaScript, TypeScript.                                                                                                                 | mobile, desktop, UI/device, runtime/deep diagnostics, platform-hosted app stores.                    |
| Game and creative              | GDScript, Lua, C#, C++, Rust, JavaScript, TypeScript, Wren, Pyret, Pharo, Euphoria, Red, Arturo, Uiua.                                                                             | game loop, scripting VM, embedded scripting, UI, simulation.                                          |
| Data and query                 | SQL, SQLite, Prolog, jq.                                                                                                                                                            | database/query, batch, data pipeline, support as target and workload input.                           |
| Emerging / niche to catalog    | 8th, Ballerina, Cairo, CFML, Crystal, MoonScript, Nim, MicroPython, Perl, Ruby, Go, PHP, Fortran.                                                                                   | cataloged until descriptor or adapter proof exists; tags depend on runtime and target family.         |

## Framework And Platform Seed

Framework entries should describe observable behavior and adapter needs. They should not force Performance Lab to know each framework's internals in the core runner.

| Family                         | Representative Frameworks / Platforms                                                                                                                                              | Common Target Interfaces                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Frontend web                   | React, Vue, Angular, Svelte, Solid, Qwik, Lit, Web Components, jQuery, HTMX, Alpine, Ember, Backbone.                                                                              | browser UI, DOM metrics, route navigation, CDP traces, bundle/startup timing.                         |
| Full-stack web                 | Next.js, Nuxt, SvelteKit, Remix, Astro, Redwood, Meteor, Blitz, Laravel/Inertia, Rails Hotwire, Phoenix LiveView.                                                                  | command/process, browser UI, endpoint/protocol, build/startup, SSR/ISR cache.                         |
| Backend/API                    | Node.js, Express, Fastify, NestJS, Hono, Deno, Bun, ASP.NET Core, Spring Boot, Quarkus, Micronaut, Django, Flask, FastAPI, Laravel, Symfony, Rails, Phoenix, Axum, Actix, Ktor.   | endpoint/protocol, process, traces, request timing, heap/CPU profiles, DB/query evidence.             |
| Mobile                         | iOS UIKit/SwiftUI, Android Views/Jetpack Compose, React Native, Flutter, Kotlin Multiplatform, .NET MAUI, Xamarin, Ionic, Capacitor, NativeScript, Cordova.                       | simulator/device bridge, UI automation, startup/render memory, app logs, opt-in screenshots/video.    |
| Desktop GUI                    | Electron, Tauri, Qt, GTK, WPF, WinUI, WinForms, Avalonia, SwiftUI/AppKit, JavaFX, Swing, Flutter desktop, wxWidgets, Dear ImGui, Neutralino.                                      | command/process, UI driver, window lifecycle, process tree, renderer/native profiles.                 |
| CLI and TUI                    | Cobra, Click, Typer, argparse, commander, yargs, oclif, clap, Picocli, Spectre.Console, ncurses, Bubble Tea, Textual, ratatui, blessed, Ink, Lanterna.                            | command/process, terminal transcript policy, pseudo-terminal driver, timing, memory.                  |
| Browser/platform extensions    | Chrome/Firefox/Safari extensions, VS Code extensions, JetBrains plugins, Figma plugins, Slack/Discord apps, Shopify apps, WordPress/Drupal plugins, Salesforce apps.               | platform-hosted plugin, host sandbox, local fixture host, API events, artifact redaction.             |
| Game and simulation            | Unity, Unreal, Godot, Bevy, MonoGame, Phaser, Three.js, Babylon.js, Roblox, custom engines, physics/finance/robotics simulations.                                                   | render loop, tick timing, frame pacing, memory, asset loading, scripting/runtime profiles.             |
| AR/VR/XR and embedded UI       | visionOS/RealityKit, ARKit, ARCore, OpenXR, Meta Quest, HoloLens, kiosks, automotive dashboards, appliance/medical UIs.                                                           | device/simulator bridge, sensor/event replay, UI/device target, high-sensitivity artifacts.           |
| Data science and ML            | NumPy, Pandas, Polars, Dask, Ray, Spark, TensorFlow, PyTorch, JAX, scikit-learn, XGBoost, MLflow, LangChain, LlamaIndex, vLLM, Triton, BentoML, KServe.                            | batch, service endpoint, GPU/resource metrics, model latency, memory, data artifact policy.           |
| Data pipelines                 | Airflow, Dagster, Prefect, dbt, Beam, Flink, Kafka Streams, Spark Structured Streaming, NiFi, Singer, Meltano.                                                                      | batch/stream, DAG run, queue lag, throughput, file/object-store IO, retry behavior.                   |
| Testing and automation         | Playwright, Cypress, Selenium, WebDriver, Appium, Detox, Espresso, XCTest, JUnit, pytest, Vitest, Jest, BenchmarkDotNet, JMH, Criterion, k6, Locust, Gatling.                      | workload driver, browser/device automation, benchmark import/export, CI gate integration.             |

## Data, Infrastructure, And Operations Seed

These systems are often targets themselves, dependencies of target workloads, or repair context for performance findings.

| Family                         | Representative Systems                                                                                                                                                              | Common Evidence                                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Relational / SQL               | PostgreSQL, MySQL, MariaDB, SQLite, SQL Server, Oracle, CockroachDB, DB2, H2, Microsoft Access.                                                                                    | query latency, plan/cost, locks, pool size, cache/buffer behavior, disk IO.                           |
| NoSQL / document / wide column | MongoDB, DynamoDB, Cassandra, Cosmos DB, Cloud Firestore, Firebase Realtime Database, CouchDB, Couchbase, Datomic, PocketBase.                                                      | request latency, index usage, RU/capacity, hot partitions, storage/cache metrics.                     |
| Cache / key-value              | Redis, Valkey, Memcached, RocksDB, LMDB, Badger, application cache, CDN cache.                                                                                                      | hit/miss, eviction, memory, key cardinality, network latency.                                         |
| Search / vector / graph        | Elasticsearch, OpenSearch, Meilisearch, Solr, pgvector, Pinecone, Weaviate, Milvus, Qdrant, Neo4j, Neptune.                                                                        | query latency, index size, recall/quality, memory, ingestion throughput.                              |
| Time-series / warehouse / lake | InfluxDB, TimescaleDB, Prometheus storage, ClickHouse, BigQuery, Snowflake, Redshift, Databricks SQL, DuckDB, S3/GCS/Azure Blob, Parquet/Iceberg/Delta/Hudi.                      | scan/query latency, storage IO, compaction, partitioning, cache, cost proxies.                        |
| Messaging / streaming          | Kafka, RabbitMQ, SQS, Pub/Sub, NATS, Redis Streams, Pulsar, Kinesis, MQTT, ZeroMQ.                                                                                                  | lag, throughput, consumer memory, backpressure, retries, dead letters.                                |
| Cloud and platform             | Docker, Kubernetes, ECS, Nomad, VMs, bare metal, AWS, Azure, Google Cloud, Cloudflare, Firebase, Vercel, Netlify, Heroku, Railway, DigitalOcean.                                   | container/process resources, cold start, deployment config, network, autoscaling signals.             |
| IaC / build / package          | Terraform, Pulumi, CloudFormation, CDK, Ansible, Helm, npm, pnpm, Yarn, Bun, pip, Poetry, Cargo, Maven, Gradle, NuGet, Composer, Make, Ninja, Webpack, Vite, MSBuild.              | build time, cache effectiveness, dependency graph, artifact size, CI timing.                          |
| Observability and operations   | OpenTelemetry, Prometheus, Grafana, Datadog, New Relic, Splunk, ELK/OpenSearch, Sentry, Honeycomb, feature flags, secrets managers, CI/CD systems.                                  | traces, metrics, logs, alerts, release markers, redacted aggregate export.                            |
| Security / identity / payment  | OAuth/OIDC/SAML, IAM, RBAC, Vault, AWS Secrets Manager, Doppler, SIEM, vulnerability scanners, Stripe-like billing, ledgers, reconciliation, fraud systems.                         | latency, audit-safe logs, policy checks, no secret leakage, transaction correctness guard workloads.  |
| Mainframe / embedded / OS      | COBOL, JCL, CICS, DB2, z/OS wrappers, Zephyr, FreeRTOS, Yocto, Buildroot, firmware, Linux kernel, Windows internals, device drivers, SCADA/ICS, industrial control.                 | local wrapper commands, simulators, log/trace import, strict artifact policy, human review gates.     |

## Coverage Rules

- Add broad ecosystem entries as metadata first.
- Prefer tags and capabilities over inheritance hierarchies.
- Do not add a framework-specific branch to the core runner when a descriptor, launcher, workload, or probe contract can express the same need.
- Do not mark a catalog entry supported until a smoke and artifact policy exist.
- Do not let popularity alone drive support. Prioritize by local controllability, user need, artifact safety, diagnostic value, and adapter cost.
- Keep unsupported deep probes explicit in reports, not silently absent.
- Treat instruction-level diagnosis as an explicit escalation plan. Evidence such as CPU hotspots, native crashes, illegal instructions, vectorization regressions, GPU kernel hotspots, binary-only targets, or missing symbolication may recommend a lower-level diagnostic descriptor, but the runner must not silently enable native diagnostics, disassembly, symbol capture, or GPU profiling without matching supported evidence and explicit opt-in.

## First TDD Shape

1. `[done]` Add a pure `TargetCapabilityDescriptor` contract with extensible ecosystem dimensions, support status, launch shape, probes, workload shapes, artifact sensitivity, and required support evidence.
2. `[done]` Add a checked-in `EcosystemCoverageCatalog` seed that records source provenance for Exercism tracks plus broader ecosystem signals.
3. `[done]` Add a support-matrix read model that combines descriptors, catalog entries, smoke refs, limitations, and artifact policies.
4. `[done]` Prove cataloged, future, blocked, dialect-specific, version-specific, and toolchain-specific entries cannot appear as supported without evidence.
5. `[done]` Add low-level dimensions and catalog seeds for CUDA, PTX, SPIR-V, x86-64, ARM64, RISC-V, ELF, PE/COFF, Mach-O, ABI, and symbol/debug-info formats.
6. `[done]` Add a pure low-level diagnostic escalation planner that recommends instruction-level follow-up only when evidence signals, supported descriptors, and explicit opt-in align.
7. `[next]` Map current desktop/Electron/opencode rows into the model without changing existing runner behavior.
8. `[next]` Add user-facing support-matrix reporting once the descriptor rows are populated from real adapters.

## Sources

- [Exercism tracks](https://exercism.org/tracks)
- [Stack Overflow Developer Survey 2025: Technology](https://survey.stackoverflow.co/2025/technology)
- [BairesDev Top 100 Development Frameworks](https://www.bairesdev.com/blog/top-development-frameworks/)
