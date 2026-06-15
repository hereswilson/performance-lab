import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Workload } from "../core/ports.ts"

export const webkitGtkSmokeWorkload: Workload = {
  name: "webkit-gtk-smoke",
  prepare: (ctx) => ctx.checkpoint("webkit-gtk-smoke.prepare"),
  execute: async (ctx) => {
    if (ctx.manifest.config.dry_run) {
      await ctx.checkpoint("webkit-gtk-smoke.dry-run")
      return
    }
    const probe = await ctx.process_runner.run("python3", ["-c", probeSource()])
    if (probe.exit_code !== 0) {
      await ctx.checkpoint("webkit-gtk-smoke.skipped", {
        reason: "WebKitGTK Python GI runtime is unavailable",
        exit_code: probe.exit_code,
        stdout: probe.stdout,
        stderr: probe.stderr,
        install_hint: "sudo apt-get install -y python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1",
      })
      return
    }

    await mkdir(join(ctx.manifest.output_dir, "webkit-gtk"), { recursive: true })
    const script = join(ctx.manifest.output_dir, "webkit-gtk", "webkit-gtk-smoke.py")
    await writeFile(script, smokeSource())
    const app = ctx.process_runner.start("python3", [script, String(Math.max(0, ctx.manifest.config.duration_ms))], {
      cwd: ctx.manifest.repo_dir,
      log_dir: join(ctx.manifest.output_dir, "process-logs"),
      log_name: "webkit-gtk-smoke",
      env: {
        WEBKIT_DISABLE_COMPOSITING_MODE: "1",
      },
    })
    ctx.addTarget({ pid: app.pid, label: "webkit-gtk" })
    const durationMs = Math.max(0, ctx.manifest.config.duration_ms)
    const warmupMs = webkitWarmupMs(durationMs)

    try {
      await ctx.checkpoint("webkit-gtk-smoke.started", {
        pid: app.pid,
        probe: probe.stdout.trim(),
        stdout_log_path: app.stdout_log_path,
        stderr_log_path: app.stderr_log_path,
        warmup_ms: warmupMs,
        soak_ms: Math.max(0, durationMs - warmupMs),
      })
      await ctx.sample("webkit-gtk-smoke.started")
      await Bun.sleep(warmupMs)
      await ctx.sample("webkit-gtk-smoke.warmup.complete", {
        memory_baseline_labels: ["webkit-gtk"],
        resource_baseline_labels: ["webkit-gtk"],
      })
      await Bun.sleep(Math.max(0, durationMs - warmupMs))
      await ctx.sample("webkit-gtk-smoke.soak.complete")
    } finally {
      await ctx.removeTarget(app.pid)
      await app.stop()
      await ctx.checkpoint("webkit-gtk-smoke.stopped", { pid: app.pid })
    }
  },
}

function webkitWarmupMs(durationMs: number) {
  if (durationMs <= 0) return 0
  return Math.min(durationMs, 5_000, Math.max(1_000, Math.floor(durationMs / 5)))
}

function probeSource() {
  return [
    "import gi",
    "gi.require_version('Gtk', '3.0')",
    "from gi.repository import Gtk",
    "try:",
    "    gi.require_version('WebKit2', '4.1')",
    "    version = '4.1'",
    "except ValueError:",
    "    gi.require_version('WebKit2', '4.0')",
    "    version = '4.0'",
    "from gi.repository import WebKit2",
    "print('WebKit2 ' + version)",
    "",
  ].join("\n")
}

function smokeSource() {
  return [
    "import sys",
    "import gi",
    "gi.require_version('Gtk', '3.0')",
    "try:",
    "    gi.require_version('WebKit2', '4.1')",
    "except ValueError:",
    "    gi.require_version('WebKit2', '4.0')",
    "from gi.repository import Gtk, WebKit2, GLib",
    "",
    "duration_ms = int(sys.argv[1]) if len(sys.argv) > 1 else 60000",
    "window = Gtk.Window(title='opencode memory harness WebKitGTK')",
    "window.set_default_size(900, 600)",
    "view = WebKit2.WebView()",
    "window.add(view)",
    "window.connect('destroy', Gtk.main_quit)",
    "window.show_all()",
    "html = '''<!doctype html><meta charset=\"utf-8\"><title>WebKitGTK memory harness</title><style>body{font:14px sans-serif;margin:24px}.row{padding:4px;border-bottom:1px solid #ddd}</style><main id=\"app\"></main><script>const root=document.getElementById('app');let tick=0;function render(){const frag=document.createDocumentFragment();for(let i=0;i<400;i++){const div=document.createElement('div');div.className='row';div.textContent='webkit smoke '+tick+' row '+i+' '+('x'.repeat(256));frag.appendChild(div)}root.replaceChildren(frag);tick++}render();setInterval(render,250);</script>'''",
    "view.load_html(html, 'https://memory-harness.local/')",
    "GLib.timeout_add(max(1, duration_ms), Gtk.main_quit)",
    "Gtk.main()",
    "",
  ].join("\n")
}
