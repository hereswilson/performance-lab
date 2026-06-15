import { describe, expect, test } from "bun:test"
import {
  buildTargetSupportMatrix,
  createEcosystemCoverageCatalog,
  createTargetAppSupportPlan,
  createTargetCapabilityDescriptor,
  ecosystemCoverageCatalogSeed,
  exercismTrackLanguageSeed,
  parseTargetAppConfig,
  planLowLevelDiagnosticEscalation,
} from "../src/contracts/index"

describe("target capability catalog contracts", () => {
  test("seeds the language catalog from complete language-track and ecosystem signals", () => {
    expect(exercismTrackLanguageSeed).toContain("Python")
    expect(exercismTrackLanguageSeed).toContain("SQLite")
    expect(exercismTrackLanguageSeed).toContain("YAMLScript")
    expect(exercismTrackLanguageSeed).toHaveLength(82)

    const ids = new Set(ecosystemCoverageCatalogSeed.entries.map((entry) => entry.id))
    expect(ids.has("language:python")).toBe(true)
    expect(ids.has("language:typescript")).toBe(true)
    expect(ids.has("query-language:sql")).toBe(true)
    expect(ids.has("markup:html-css")).toBe(true)
    expect(ids.has("toolchain:llvm")).toBe(true)
  })

  test("catalogs low-level execution surfaces without claiming support", () => {
    const ids = new Set(ecosystemCoverageCatalogSeed.entries.map((entry) => entry.id))

    expect(ids.has("accelerator-api:cuda")).toBe(true)
    expect(ids.has("intermediate-representation:ptx")).toBe(true)
    expect(ids.has("instruction-set:x86-64")).toBe(true)
    expect(ids.has("instruction-set:risc-v")).toBe(true)
    expect(ids.has("binary-format:elf")).toBe(true)
    expect(ids.has("abi:sysv-amd64")).toBe(true)
    expect(ids.has("symbol-format:dwarf")).toBe(true)

    const cuda = ecosystemCoverageCatalogSeed.entries.find((entry) => entry.id === "accelerator-api:cuda")
    expect(cuda).toMatchObject({
      status: "cataloged",
      dimensions: {
        language: "CUDA C++",
        accelerator_api: "CUDA",
        compiler_or_toolchain: "nvcc",
        intermediate_representation: "PTX",
      },
    })
  })

  test("keeps cataloged future capabilities from being advertised as supported", () => {
    const catalog = createEcosystemCoverageCatalog({
      schema_version: 1,
      sources: [{ id: "internal", label: "internal future ecosystem watchlist" }],
      entries: [
        {
          id: "runtime:quantum-wasm-vm",
          label: "Quantum WASM VM",
          kind: "runtime",
          status: "cataloged",
          tags: ["wasm", "future-runtime"],
          dimensions: {
            language: "WebAssembly",
            runtime: "QuantumWasmVM",
            runtime_version: "unknown",
            extra: { execution_model: ["quantum-simulator"] },
          },
          source_refs: ["internal"],
        },
      ],
    })

    const matrix = buildTargetSupportMatrix({ catalog, descriptors: [] })

    expect(matrix.rows).toEqual([
      expect.objectContaining({
        id: "runtime:quantum-wasm-vm",
        status: "cataloged",
        descriptor_id: undefined,
        missing_requirements: ["target-capability-descriptor"],
      }),
    ])
  })

  test("rejects supported catalog entries without support descriptors", () => {
    expect(() =>
      createEcosystemCoverageCatalog({
        schema_version: 1,
        sources: [{ id: "manual", label: "manual" }],
        entries: [
          {
            id: "language:python-3",
            label: "Python 3",
            kind: "language",
            status: "supported",
            tags: ["python"],
            dimensions: { language: "Python", language_version: "3.x" },
            source_refs: ["manual"],
          },
        ],
      }),
    ).toThrow("supported catalog entry language:python-3 requires support_descriptor_ids")
  })

  test("requires concrete evidence before a descriptor can claim supported status", () => {
    expect(() =>
      createTargetCapabilityDescriptor({
        id: "python-3-command",
        name: "Python 3 command target",
        status: "supported",
        compatibility_level: "black-box-command-process",
        target_interfaces: ["command-process"],
        ecosystem: {
          language: "Python",
          language_version: "3.12",
          runtime: "CPython",
          runtime_version: "3.12",
        },
        launch: { kind: "command", required: true },
        measurements: ["duration", "rss"],
        probes: ["process-tree", "resource-counters"],
        workload_shapes: ["startup", "batch"],
        artifact_sensitivity: ["process-logs", "command-args", "env", "local-paths"],
        support: {
          test_refs: [],
          smoke_refs: ["smoke/python-3-command"],
          artifact_policy_refs: ["docs/artifact-access-matrix.md"],
          known_limitations: ["No runtime heap profiler yet."],
          proven_dimensions: ["language", "language_version", "runtime", "runtime_version"],
        },
      }),
    ).toThrow("supported target capability python-3-command requires test_refs")
  })

  test("plans support for any declared local command app before target execution", () => {
    const targetConfig = parseTargetAppConfig({
      schema_version: 1,
      target: {
        id: "unknown-local-app",
        kind: "desktop",
        command: "custom-app",
        args: ["--serve"],
        cwd: "/repo/unknown-local-app",
        env_policy: { mode: "allowlist", explicit: { TOKEN: "redacted-by-plan" }, allowlist: ["PATH"] },
      },
      measurement: {
        workload: "electron-pressure",
        mode: "combined",
        duration_ms: 1_000,
        cache_mode: "off",
        output_root: "/tmp/performance-lab-runs",
      },
      improvement_scope: {
        source_root: "/repo/unknown-local-app",
        allowed_paths: ["src"],
        required_tests: ["bun test"],
        verification: { command: "bun run verify" },
      },
    })

    const plan = createTargetAppSupportPlan(targetConfig)

    expect(plan).toMatchObject({
      schema_version: 1,
      product: "performance-lab",
      purpose: "target-app-support-plan",
      status: "supported",
      scope: "any-declared-local-command-app",
      target: {
        id: "unknown-local-app",
        kind: "desktop",
        interface: "command-process",
        launch: {
          kind: "command",
          explicit_execution_required: true,
        },
      },
      capability: {
        descriptor_id: "target-app-local-command-process",
        compatibility_level: "black-box-command-process",
        target_interfaces: ["command-process"],
      },
      measurement: {
        black_box_supported: true,
        target_execution: "explicit-only",
        workload: "electron-pressure",
        mode: "combined",
        agent_execution_command: ["performance-lab", "agent", "run-target", "--execute", "<target-config-json>"],
      },
      repair: {
        status: "available-after-run-artifacts",
        provider_execution: "policy-gated",
        autonomous_repair_enabled: false,
        allowed_paths: ["src"],
        required_tests: ["bun test"],
      },
      context_strategy: {
        preferred_order: ["run-artifacts", "source-code", "mcp-documentation", "documentation", "detective-work"],
        source_code: {
          acquisition: "agent source-plan --dry-run",
          retention_default: "keep-between-runs",
          automatic_network_discovery: false,
        },
        detective_work: {
          status: "planned-only-requires-explicit-followup",
          techniques: [
            "runtime-introspection",
            "implementation-examples",
            "execution-tracing",
            "diagnostic-probes",
            "binary-inspection",
          ],
        },
      },
      safety: {
        target_execution: false,
        provider_execution: false,
        repair_execution: false,
        telemetry_export: false,
        autonomous_repair_enabled: false,
      },
    })
    expect(JSON.stringify(plan)).not.toContain("redacted-by-plan")
  })

  test("models Python major versions as separate support scopes", () => {
    const catalog = createEcosystemCoverageCatalog({
      schema_version: 1,
      sources: [{ id: "manual", label: "manual" }],
      entries: [
        {
          id: "language:python-3",
          label: "Python 3",
          kind: "language",
          status: "cataloged",
          tags: ["python"],
          dimensions: { language: "Python", language_version: "3.x", runtime: "CPython" },
          support_descriptor_ids: ["python-3-command"],
          source_refs: ["manual"],
        },
        {
          id: "language:python-2",
          label: "Python 2",
          kind: "language",
          status: "blocked",
          tags: ["python", "legacy"],
          dimensions: { language: "Python", language_version: "2.7", runtime: "CPython" },
          source_refs: ["manual"],
        },
      ],
    })
    const python3 = createTargetCapabilityDescriptor({
      id: "python-3-command",
      name: "Python 3 command target",
      status: "supported",
      compatibility_level: "black-box-command-process",
      target_interfaces: ["command-process"],
      ecosystem: {
        language: "Python",
        language_version: "3.x",
        runtime: "CPython",
        runtime_version: "3.x",
        package_manager: "pip",
      },
      launch: { kind: "command", required: true },
      measurements: ["duration", "rss"],
      probes: ["process-tree", "resource-counters"],
      workload_shapes: ["startup", "batch"],
      artifact_sensitivity: ["process-logs", "command-args", "env", "local-paths"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: ["smoke/python-3-command"],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["No runtime heap profiler yet."],
        proven_dimensions: ["language", "language_version", "runtime", "runtime_version", "package_manager"],
      },
    })

    const matrix = buildTargetSupportMatrix({ catalog, descriptors: [python3] })

    expect(matrix.rows.find((row) => row.id === "language:python-3")).toMatchObject({
      status: "supported",
      descriptor_id: "python-3-command",
    })
    expect(matrix.rows.find((row) => row.id === "language:python-2")).toMatchObject({
      status: "blocked",
      descriptor_id: undefined,
    })
  })

  test("models SQL dialects and database engines independently", () => {
    const tSql = createTargetCapabilityDescriptor({
      id: "sqlserver-tsql-query",
      name: "SQL Server T-SQL query target",
      status: "experimental",
      compatibility_level: "runtime-deep-diagnostic",
      target_interfaces: ["data-store"],
      ecosystem: {
        language: "SQL",
        dialect: "T-SQL",
        compiler_or_toolchain: "SQL Server",
        compiler_or_toolchain_version: "unknown",
      },
      launch: { kind: "endpoint", required: true },
      measurements: ["duration"],
      probes: ["request-timing", "db-query-plan"],
      workload_shapes: ["query", "transaction"],
      artifact_sensitivity: ["db-query-samples", "customer-data"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: [],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["Requires a local SQL Server fixture before support."],
        proven_dimensions: ["language", "dialect", "compiler_or_toolchain"],
      },
    })

    const plSql = createTargetCapabilityDescriptor({
      id: "oracle-plsql-query",
      name: "Oracle PL/SQL query target",
      status: "cataloged",
      compatibility_level: "runtime-deep-diagnostic",
      target_interfaces: ["data-store"],
      ecosystem: {
        language: "SQL",
        dialect: "PL/SQL",
        compiler_or_toolchain: "Oracle",
        compiler_or_toolchain_version: "unknown",
      },
      launch: { kind: "endpoint", required: true },
      measurements: ["duration"],
      probes: ["request-timing", "db-query-plan"],
      workload_shapes: ["query", "transaction"],
      artifact_sensitivity: ["db-query-samples", "customer-data"],
    })

    expect(tSql.ecosystem.dialect).toBe("T-SQL")
    expect(plSql.ecosystem.dialect).toBe("PL/SQL")
    expect(tSql.status).toBe("experimental")
    expect(plSql.status).toBe("cataloged")
  })

  test("models LLVM and compiler toolchains as first-class dimensions", () => {
    const descriptor = createTargetCapabilityDescriptor({
      id: "cpp-clang-llvm-linux",
      name: "C++ Clang/LLVM Linux command target",
      status: "supported",
      compatibility_level: "black-box-command-process",
      target_interfaces: ["command-process"],
      ecosystem: {
        language: "C++",
        language_version: "C++20",
        compiler_or_toolchain: "Clang",
        compiler_or_toolchain_version: "17.x",
        intermediate_representation: "LLVM IR",
        target_platform: "x86_64-unknown-linux-gnu",
        package_manager: "CMake",
      },
      launch: { kind: "command", required: true },
      measurements: ["duration", "rss"],
      probes: ["process-tree", "resource-counters", "cpu-profile"],
      workload_shapes: ["startup", "compilation"],
      artifact_sensitivity: ["process-logs", "command-args", "local-paths", "source-snippets"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: ["smoke/cpp-clang-llvm-linux"],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["Native heap attribution remains opt-in."],
        proven_dimensions: [
          "language",
          "language_version",
          "compiler_or_toolchain",
          "compiler_or_toolchain_version",
          "intermediate_representation",
          "target_platform",
          "package_manager",
        ],
      },
    })

    expect(descriptor.ecosystem.compiler_or_toolchain).toBe("Clang")
    expect(descriptor.ecosystem.intermediate_representation).toBe("LLVM IR")
    expect(descriptor.support?.proven_dimensions).toContain("target_platform")
  })

  test("models CUDA, PTX, chip ISA, binary format, ABI, and symbol dimensions", () => {
    const descriptor = createTargetCapabilityDescriptor({
      id: "cuda-ptx-sm90-kernel",
      name: "CUDA PTX SM90 kernel target",
      status: "experimental",
      compatibility_level: "runtime-deep-diagnostic",
      target_interfaces: ["runtime-deep-diagnostic"],
      ecosystem: {
        language: "CUDA C++",
        language_version: "C++20",
        compiler_or_toolchain: "nvcc",
        compiler_or_toolchain_version: "12.x",
        intermediate_representation: "PTX",
        accelerator_api: "CUDA",
        accelerator_architecture: "NVIDIA SM_90",
        instruction_set_architecture: "PTX",
        isa_version: "8.x",
        binary_format: "cubin",
        abi: "CUDA device ABI",
        symbol_format: "DWARF",
        endianness: "little",
        word_size: "64",
      },
      launch: { kind: "attach", required: false },
      measurements: ["duration", "gpu-kernel-time", "memory-bandwidth"],
      probes: ["gpu-profiler", "kernel-timeline", "disassembly"],
      workload_shapes: ["gpu-kernel", "batch"],
      artifact_sensitivity: ["native-diagnostics", "disassembly", "symbols", "source-snippets"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: [],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["CUDA profiling requires a local NVIDIA toolchain and explicit diagnostic opt-in."],
        proven_dimensions: [
          "language",
          "compiler_or_toolchain",
          "intermediate_representation",
          "accelerator_api",
          "accelerator_architecture",
          "instruction_set_architecture",
          "binary_format",
          "abi",
          "symbol_format",
        ],
      },
    })

    expect(descriptor.ecosystem.accelerator_api).toBe("CUDA")
    expect(descriptor.ecosystem.intermediate_representation).toBe("PTX")
    expect(descriptor.ecosystem.accelerator_architecture).toBe("NVIDIA SM_90")
    expect(descriptor.ecosystem.binary_format).toBe("cubin")
    expect(descriptor.status).toBe("experimental")
  })

  test("recommends dropping into instruction-level diagnostics only when evidence, support, and opt-in align", () => {
    const target = createTargetCapabilityDescriptor({
      id: "native-cpp-service",
      name: "Native C++ service",
      status: "supported",
      compatibility_level: "black-box-command-process",
      target_interfaces: ["command-process"],
      ecosystem: {
        language: "C++",
        compiler_or_toolchain: "Clang",
        instruction_set_architecture: "x86-64",
        binary_format: "ELF",
        abi: "SysV AMD64",
        symbol_format: "DWARF",
      },
      launch: { kind: "command", required: true },
      measurements: ["duration", "rss"],
      probes: ["process-tree", "resource-counters"],
      workload_shapes: ["request-response"],
      artifact_sensitivity: ["process-logs", "command-args", "local-paths"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: ["smoke/native-cpp-service"],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["Black-box support does not include disassembly by default."],
        proven_dimensions: [
          "language",
          "compiler_or_toolchain",
          "instruction_set_architecture",
          "binary_format",
          "abi",
        ],
      },
    })
    const lowLevel = createTargetCapabilityDescriptor({
      id: "linux-elf-dwarf-x86-64-instruction-diagnostics",
      name: "Linux ELF/DWARF x86-64 instruction diagnostics",
      status: "supported",
      compatibility_level: "runtime-deep-diagnostic",
      target_interfaces: ["runtime-deep-diagnostic"],
      ecosystem: {
        instruction_set_architecture: "x86-64",
        isa_version: "x86-64-v3",
        binary_format: "ELF",
        abi: "SysV AMD64",
        symbol_format: "DWARF",
        endianness: "little",
        word_size: "64",
      },
      launch: { kind: "attach", required: false },
      measurements: ["cpu-cycles", "branch-misses", "instruction-retirement"],
      probes: ["native-profiler", "symbolication", "disassembly"],
      workload_shapes: ["hot-path", "native-crash"],
      artifact_sensitivity: ["native-diagnostics", "disassembly", "symbols", "local-paths"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: ["smoke/linux-elf-dwarf-x86-64-instruction-diagnostics"],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["Requires local native diagnostic tools and symbols for useful attribution."],
        proven_dimensions: [
          "instruction_set_architecture",
          "isa_version",
          "binary_format",
          "abi",
          "symbol_format",
          "endianness",
          "word_size",
        ],
      },
    })

    expect(
      planLowLevelDiagnosticEscalation({
        finding_id: "finding.cpu.hot-path",
        target,
        signals: ["cpu-hotspot", "symbolication-needed"],
        available_descriptors: [lowLevel],
        user_opt_in: false,
      }),
    ).toMatchObject({
      decision: "blocked",
      reason: "explicit-opt-in-required",
      candidate_descriptor_ids: ["linux-elf-dwarf-x86-64-instruction-diagnostics"],
    })

    expect(
      planLowLevelDiagnosticEscalation({
        finding_id: "finding.cpu.hot-path",
        target,
        signals: ["cpu-hotspot", "symbolication-needed"],
        available_descriptors: [lowLevel],
        user_opt_in: true,
      }),
    ).toMatchObject({
      decision: "recommended",
      reason: "low-level-signal-with-supported-diagnostics",
      candidate_descriptor_ids: ["linux-elf-dwarf-x86-64-instruction-diagnostics"],
      artifact_sensitivity: ["native-diagnostics", "disassembly", "symbols", "local-paths"],
    })
  })

  test("keeps low-level escalation blocked when only cataloged or experimental support exists", () => {
    const target = createTargetCapabilityDescriptor({
      id: "cuda-batch-target",
      name: "CUDA batch target",
      status: "experimental",
      compatibility_level: "black-box-command-process",
      target_interfaces: ["command-process"],
      ecosystem: {
        language: "CUDA C++",
        accelerator_api: "CUDA",
        intermediate_representation: "PTX",
      },
      launch: { kind: "command", required: true },
      measurements: ["duration"],
      probes: ["process-tree"],
      workload_shapes: ["batch"],
      artifact_sensitivity: ["process-logs", "command-args", "local-paths"],
    })
    const prototype = createTargetCapabilityDescriptor({
      id: "cuda-ptx-instruction-diagnostics",
      name: "CUDA PTX instruction diagnostics",
      status: "experimental",
      compatibility_level: "runtime-deep-diagnostic",
      target_interfaces: ["runtime-deep-diagnostic"],
      ecosystem: {
        language: "CUDA C++",
        accelerator_api: "CUDA",
        intermediate_representation: "PTX",
        instruction_set_architecture: "PTX",
      },
      launch: { kind: "attach", required: false },
      measurements: ["gpu-kernel-time"],
      probes: ["gpu-profiler", "disassembly"],
      workload_shapes: ["gpu-kernel"],
      artifact_sensitivity: ["native-diagnostics", "disassembly", "symbols"],
      support: {
        test_refs: ["packages/runner/test/target-capabilities.test.ts"],
        smoke_refs: [],
        artifact_policy_refs: ["docs/artifact-access-matrix.md"],
        known_limitations: ["No local CUDA smoke fixture yet."],
        proven_dimensions: ["accelerator_api", "intermediate_representation", "instruction_set_architecture"],
      },
    })

    expect(
      planLowLevelDiagnosticEscalation({
        finding_id: "finding.gpu.kernel",
        target,
        signals: ["gpu-kernel-hotspot"],
        available_descriptors: [prototype],
        user_opt_in: true,
      }),
    ).toMatchObject({
      decision: "blocked",
      reason: "supported-low-level-diagnostics-unavailable",
      candidate_descriptor_ids: ["cuda-ptx-instruction-diagnostics"],
      missing_requirements: ["smoke_refs"],
    })
  })
})
