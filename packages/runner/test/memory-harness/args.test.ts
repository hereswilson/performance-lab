import { describe, expect, test } from "bun:test"
import { parseArgs } from "../../src/cli/args"

describe("memory harness args", () => {
  test("parses measurement modes", () => {
    expect(parseArgs(["--mode", "speed"]).mode).toBe("speed")
    expect(parseArgs(["--mode", "combined"]).mode).toBe("combined")
  })

  test("rejects invalid measurement modes", () => {
    expect(() => parseArgs(["--mode", "fast-ish"])).toThrow("invalid mode fast-ish")
  })

  test("rejects unknown arguments", () => {
    expect(() => parseArgs(["--worklod", "file-content-slices"])).toThrow("unknown argument --worklod")
  })

  test("parses snapshot trigger policy", () => {
    const config = parseArgs([
      "--snapshot",
      "on-threshold",
      "--snapshot-rss-mb",
      "1536",
      "--snapshot-growth-mb",
      "256",
      "--snapshot-min-age-ms",
      "5000",
      "--snapshot-timeout-ms",
      "12000",
    ])

    expect(config.snapshot_mode).toBe("on-threshold")
    expect(config.snapshot_rss_mb).toBe(1536)
    expect(config.snapshot_growth_mb).toBe(256)
    expect(config.snapshot_min_age_ms).toBe(5000)
    expect(config.snapshot_timeout_ms).toBe(12000)
  })

  test("rejects invalid snapshot modes", () => {
    expect(() => parseArgs(["--snapshot", "panic"])).toThrow("invalid snapshot mode panic")
  })

  test("parses native diagnostics acquisition options", () => {
    const config = parseArgs([
      "--native-diagnostics",
      "auto",
      "--native-acquire",
      "missing",
      "--native-tool",
      "heaptrack",
      "--native-acquire-command",
      "sudo -n apt-get install -y heaptrack",
    ])

    expect(config.native_diagnostics).toBe("auto")
    expect(config.native_acquire).toBe("missing")
    expect(config.native_tools).toEqual(["pmap", "heaptrack"])
    expect(config.native_acquire_command).toBe("sudo -n apt-get install -y heaptrack")
  })

  test("rejects invalid native diagnostics options", () => {
    expect(() => parseArgs(["--native-diagnostics", "deep-magic"])).toThrow(
      "invalid native diagnostics mode deep-magic",
    )
    expect(() => parseArgs(["--native-acquire", "always"])).toThrow("invalid native acquire mode always")
  })

  test("parses broad diagnostic workload options", () => {
    const config = parseArgs([
      "--workload",
      "mcp-lsp-multiplier",
      "--cache-mode",
      "incremental",
      "--workspace-count",
      "6",
      "--mcp-count",
      "3",
      "--mcp-tool-count",
      "20",
      "--mcp-tool-payload-kb",
      "4",
      "--mcp-child-heap-mb",
      "32",
      "--duration-ms",
      "15000",
      "--serve-start-timeout-ms",
      "120000",
      "--version-label",
      "v1.16.2-linux",
      "--slice-variant",
      "mcp-only",
      "--slice-variant",
      "lsp-diagnostics",
      "--slice-variant",
      "server-idle",
      "--slice-variant",
      "mcp-status",
      "--desktop-command",
      "bun",
      "--desktop-arg",
      "run",
      "--desktop-arg",
      "dev",
    ])

    expect(config.workload).toBe("mcp-lsp-multiplier")
    expect(config.cache_mode).toBe("incremental")
    expect(config.workspace_count).toBe(6)
    expect(config.mcp_count).toBe(3)
    expect(config.mcp_tool_count).toBe(20)
    expect(config.mcp_tool_payload_kb).toBe(4)
    expect(config.mcp_child_heap_mb).toBe(32)
    expect(config.duration_ms).toBe(15000)
    expect(config.serve_start_timeout_ms).toBe(120000)
    expect(config.version_label).toBe("v1.16.2-linux")
    expect(config.slice_variants).toEqual(["mcp-only", "lsp-diagnostics", "server-idle", "mcp-status"])
    expect(config.desktop_command).toBe("bun")
    expect(config.desktop_args).toEqual(["run", "dev"])
  })

  test("parses the ACP MCP lifecycle workload", () => {
    expect(parseArgs(["--workload", "acp-mcp-lifecycle"]).workload).toBe("acp-mcp-lifecycle")
  })

  test("parses the opencode run RSS workload", () => {
    expect(parseArgs(["--workload", "opencode-run-rss"]).workload).toBe("opencode-run-rss")
  })

  test("parses the file-read isolation workload", () => {
    expect(parseArgs(["--workload", "file-read-repeat"]).workload).toBe("file-read-repeat")
  })

  test("parses the workspace status isolation workload", () => {
    expect(parseArgs(["--workload", "file-status-repeat"]).workload).toBe("file-status-repeat")
  })

  test("parses adjacent file route slice diagnostics", () => {
    expect(parseArgs(["--workload", "file-route-slices"]).workload).toBe("file-route-slices")
  })

  test("parses metadata route slice diagnostics", () => {
    expect(parseArgs(["--workload", "metadata-route-slices"]).workload).toBe("metadata-route-slices")
  })

  test("parses the PTY lifecycle workload", () => {
    expect(parseArgs(["--workload", "pty-lifecycle"]).workload).toBe("pty-lifecycle")
  })

  test("parses the sync and event slice workload", () => {
    expect(parseArgs(["--workload", "sync-event-slices"]).workload).toBe("sync-event-slices")
  })

  test("parses the session location slice workload", () => {
    expect(parseArgs(["--workload", "session-location-slices"]).workload).toBe("session-location-slices")
  })

  test("parses file content slice diagnostics", () => {
    const config = parseArgs([
      "--workload",
      "file-content-slices",
      "--force-gc",
      "--sample-every-steps",
      "5",
      "--slice-variant",
      "production-json",
      "--slice-variant",
      "production-new-json-typed",
    ])

    expect(config.workload).toBe("file-content-slices")
    expect(config.force_gc).toBe(true)
    expect(config.sample_every_steps).toBe(5)
    expect(config.slice_variants).toEqual(["production-json", "production-new-json-typed"])
  })

  test("parses the WebKitGTK smoke workload", () => {
    expect(parseArgs(["--workload", "webkit-gtk-smoke"]).workload).toBe("webkit-gtk-smoke")
  })

  test("parses the generic Electron pressure workload", () => {
    expect(parseArgs(["--workload", "electron-pressure"]).workload).toBe("electron-pressure")
  })

  test("parses the executable UI trace workload controls", () => {
    const config = parseArgs([
      "--workload",
      "ui-trace",
      "--ui-trace-control",
      "electron-cdp",
      "--ui-trace-level",
      "smoke",
      "--ui-trace-level",
      "interaction",
      "--ui-trace-scenario",
      "discover",
      "--ui-trace-scenario",
      "scroll",
      "--ui-trace-scenario",
      "click",
      "--ui-trace-scenario",
      "input",
      "--ui-trace-scenario-budget-ms",
      "1500",
    ])

    expect(config.workload).toBe("ui-trace")
    expect(config.ui_trace_control).toBe("electron-cdp")
    expect(config.ui_trace_levels).toEqual(["smoke", "interaction"])
    expect(config.ui_trace_scenarios).toEqual(["discover", "scroll", "click", "input"])
    expect(config.ui_trace_scenario_budget_ms).toBe(1500)
  })

  test("parses generic runtime trace workloads", () => {
    expect(parseArgs(["--workload", "cli-trace"]).workload).toBe("cli-trace")
    expect(parseArgs(["--workload", "startup-trace"]).workload).toBe("startup-trace")
    expect(parseArgs(["--workload", "server-trace"]).workload).toBe("server-trace")
    expect(parseArgs(["--workload", "tui-trace"]).workload).toBe("tui-trace")
    expect(parseArgs(["--workload", "ipc-trace"]).workload).toBe("ipc-trace")
    expect(parseArgs(["--workload", "io-artifact-trace"]).workload).toBe("io-artifact-trace")
    expect(parseArgs(["--workload", "agent-loop-trace"]).workload).toBe("agent-loop-trace")
  })

  test("parses runtime trace causal drilldown controls", () => {
    const config = parseArgs([
      "--workload",
      "server-trace",
      "--runtime-trace-pack",
      "process-tree",
      "--runtime-trace-pack",
      "sse-event-backpressure",
      "--runtime-trace-symptom",
      "memory-growth",
      "--runtime-trace-symptom",
      "stream-backpressure",
    ])

    expect(config.runtime_trace_packs).toEqual(["process-tree", "sse-event-backpressure"])
    expect(config.runtime_trace_symptoms).toEqual(["memory-growth", "stream-backpressure"])
  })

  test("parses target resource profile controls", () => {
    const config = parseArgs([
      "--resource-profile",
      "low-spec-2c-8gb",
      "--limit-cpus",
      "2",
      "--limit-memory-mb",
      "8192",
      "--cpu-throttle",
      "4",
    ])

    expect(config.resource_profile?.id).toBe("low-spec-2c-8gb")
    expect(config.resource_profile?.constraints).toMatchObject({
      cpu_count: 2,
      memory_mb: 8192,
      cpu_throttle: 4,
    })
  })

  test("parses target environment policy controls", () => {
    const config = parseArgs([
      "--workload",
      "electron-pressure",
      "--target-env-policy",
      "explicit",
      "--target-env",
      "APP_MODE=profile",
      "--target-env",
      "EMPTY_VALUE=",
      "--target-env-allow",
      "PATH",
    ])

    expect(config.target_env_policy).toBe("explicit")
    expect(config.target_env).toEqual({ APP_MODE: "profile", EMPTY_VALUE: "" })
    expect(config.target_env_allowlist).toContain("PATH")
  })

  test("parses opt-in CDP metric controls", () => {
    const config = parseArgs([
      "--workload",
      "electron-pressure",
      "--cdp-metrics",
      "--cdp-endpoint",
      "http://127.0.0.1:9222",
      "--cdp-timeout-ms",
      "2500",
    ])

    expect(config.cdp_metrics).toBe(true)
    expect(config.cdp_endpoint).toBe("http://127.0.0.1:9222")
    expect(config.cdp_timeout_ms).toBe(2500)
  })

  test("parses configured Electron sidecar commands", () => {
    const config = parseArgs([
      "--workload",
      "electron-pressure",
      "--electron-sidecar-command",
      "node",
      "--electron-sidecar-command",
      "helper.exe",
    ])

    expect(config.electron_sidecar_commands).toEqual(["node", "helper.exe"])
  })

  test("rejects invalid target environment policy controls", () => {
    expect(() => parseArgs(["--target-env-policy", "everything"])).toThrow("invalid target env policy everything")
    expect(() => parseArgs(["--target-env", "MISSING_EQUALS"])).toThrow("invalid env assignment MISSING_EQUALS")
  })

  test("parses self-profile mode as an isolated Electron pressure target", () => {
    const config = parseArgs([
      "--self-profile-command",
      "performance-lab",
      "--self-profile-arg",
      "--profile-target",
      "--duration-ms",
      "2000",
      "--output-root",
      "tmp/self-profile",
    ])

    expect(config.workload).toBe("electron-pressure")
    expect(config.mode).toBe("combined")
    expect(config.version_label).toBe("self-profile")
    expect(config.desktop_command).toBe("performance-lab")
    expect(config.desktop_args).toEqual(["--profile-target"])
    expect(config.duration_ms).toBe(2000)
    expect(config.output_root).toBe("tmp/self-profile")
  })

  test("rejects invalid cache modes", () => {
    expect(() => parseArgs(["--cache-mode", "eventually"])).toThrow("invalid cache mode eventually")
  })

  test("parses CI regression gate mode", () => {
    const config = parseArgs(["--cache-mode", "regression", "--ci-regression", "fail"])

    expect(config.cache_mode).toBe("regression")
    expect(config.ci_regression).toBe("fail")
  })

  test("rejects invalid CI regression gate modes", () => {
    expect(() => parseArgs(["--ci-regression", "maybe"])).toThrow("invalid CI regression mode maybe")
  })

  test("parses suite planning options", () => {
    const config = parseArgs(["--suite", "ring1-file-ladder", "--suite-repeat", "3"])

    expect(config.suite).toBe("ring1-file-ladder")
    expect(config.suite_repeat).toBe(3)
  })

  test("rejects invalid suite names", () => {
    expect(() => parseArgs(["--suite", "everything-forever"])).toThrow("invalid suite everything-forever")
  })
})
