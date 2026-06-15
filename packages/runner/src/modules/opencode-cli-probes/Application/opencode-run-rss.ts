import { join } from "node:path"
import { type Workload } from "../../../core/ports.ts"
import { resolveTargetEnv } from "../../../core/target-env.ts"

export const opencodeRunRssWorkload: Workload = {
  name: "opencode-run-rss",
  prepare: (ctx) => ctx.checkpoint("opencode-run-rss.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("opencode-run-rss.dry-run")
      return
    }

    const port = ctx.manifest.config.port
    const fakeLlmPath = join(ctx.manifest.output_dir, "opencode-run-rss-fake-llm.js")
    await Bun.write(fakeLlmPath, fakeLlmSource())
    const fakeLlm = ctx.process_runner.start(process.execPath, [fakeLlmPath, String(port)], {
      cwd: ctx.manifest.output_dir,
      log_dir: join(ctx.manifest.output_dir, "process-logs"),
      log_name: "opencode-run-rss-fake-llm",
    })

    try {
      await waitForFakeLlm(port)
      await ctx.checkpoint("opencode-run-rss.fake-llm.ready", { port })
      for (const pass of Array.from({ length: Math.max(1, ctx.manifest.config.steps) }, (_, index) => index + 1)) {
        await runPromptPass(ctx, port, pass)
      }
    } finally {
      await fakeLlm.stop()
    }
  },
}

async function runPromptPass(ctx: Parameters<Workload["execute"]>[0], port: number, pass: number) {
  const run = ctx.process_runner.start(
    ctx.manifest.config.opencode_command,
    [
      ...ctx.manifest.config.opencode_args,
      "run",
      "--model",
      "test/test-model",
      "--format",
      "json",
      `memory harness cli rss prompt ${pass}`,
    ],
    {
      cwd: ctx.manifest.cwd,
      ...resolveTargetEnv({
        config: ctx.manifest.config,
        source_env: Bun.env,
        harness_env: {
          OPENCODE_CONFIG_CONTENT: JSON.stringify(testProviderConfig(`http://127.0.0.1:${port}/v1`)),
          OPENCODE_TEST_HOME: join(ctx.manifest.output_dir, `opencode-run-rss-home-${pass}`),
          OPENCODE_DISABLE_PROJECT_CONFIG: "1",
          OPENCODE_PURE: "1",
          OPENCODE_DISABLE_AUTOUPDATE: "1",
          OPENCODE_DISABLE_AUTOCOMPACT: "1",
          OPENCODE_DISABLE_MODELS_FETCH: "1",
          OPENCODE_AUTH_CONTENT: "{}",
        },
      }),
      log_dir: join(ctx.manifest.output_dir, "process-logs"),
      log_name: `opencode-run-rss-pass-${pass}`,
    },
  )
  ctx.addTarget({ pid: run.pid, label: "opencode-run-rss" })
  try {
    await ctx.sample(`opencode-run-rss.pass.${pass}.started`)
    const exitCode = await run.exited
    await ctx.checkpoint(`opencode-run-rss.pass.${pass}.exited`, { exit_code: exitCode })
    await ctx.sample(`opencode-run-rss.pass.${pass}.completed`)
  } finally {
    await ctx.removeTarget(run.pid)
    await run.stop()
  }
}

async function waitForFakeLlm(port: number) {
  const started = Date.now()
  while (Date.now() - started < 5_000) {
    const ok = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(500) }).then(
      () => true,
      () => false,
    )
    if (ok) return
    await Bun.sleep(50)
  }
  throw new Error(`opencode-run-rss fake LLM did not start on port ${port}`)
}

function testProviderConfig(llmUrl: string) {
  return {
    formatter: false,
    lsp: false,
    provider: {
      test: {
        name: "Test",
        id: "test",
        env: [],
        npm: "@ai-sdk/openai-compatible",
        models: {
          "test-model": {
            id: "test-model",
            name: "Test Model",
            attachment: false,
            reasoning: false,
            temperature: false,
            tool_call: true,
            release_date: "2025-01-01",
            limit: { context: 100_000, output: 10_000 },
            cost: { input: 0, output: 0 },
            options: {},
          },
        },
        options: { apiKey: "test-key", baseURL: llmUrl },
      },
    },
  }
}

function fakeLlmSource() {
  return `
const port = Number(process.argv[2])
const encoder = new TextEncoder()
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/v1/models") return Response.json({ data: [{ id: "test-model", object: "model" }] })
    if (url.pathname === "/v1/chat/completions") {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"id":"memory-harness","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\\n\\n'))
            controller.enqueue(encoder.encode('data: {"id":"memory-harness","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\\n\\n'))
            controller.enqueue(encoder.encode("data: [DONE]\\n\\n"))
            controller.close()
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      )
    }
    return Response.json({ ok: true })
  },
})
console.log("fake llm ready", server.port)
`.trimStart()
}
