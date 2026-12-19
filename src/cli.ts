#!/usr/bin/env node
import { createFoundry } from "./core/foundry.js";
import { createFoundryServer } from "./server/app.js";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";

const [command = "doctor", ...args] = process.argv.slice(2);
const runtime = createFoundry(process.cwd(), { seed: true });

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

try {
  if (command === "doctor") {
    print({
      node: process.version,
      godot: runtime.godot.doctor(),
      itch: runtime.itch.doctor(),
      database: runtime.database.filePath,
      verdict:
        runtime.godot.doctor().available && runtime.itch.doctor().available
          ? "ready-for-m0-spike"
          : "blocked-missing-external-tools",
      note: "Missing Godot/Butler keeps real engine and release spikes blocked. Fixture evidence cannot pass gates."
    });
  } else if (command === "m0") {
    const godot = runtime.godot.doctor();
    const itch = runtime.itch.doctor();
    const evidencePath = path.join(process.cwd(), "m0-evidence", "godot-headless.json");
    const headlessEvidence = existsSync(evidencePath)
      ? JSON.parse(readFileSync(evidencePath, "utf8")) as { status?: string; engineVersion?: string; createdAt?: string }
      : null;
    print({
      spike: "M0",
      overall: "blocked",
      checks: [
        {
          id: "engine-pin",
          status: godot.available && godot.matchesPin ? "passed" : "blocked",
          detail: godot.available ? `${godot.path} · ${godot.version} · pinned ${godot.pinnedVersion}` : godot.detail
        },
        {
          id: "godot-headless-fixture",
          status: headlessEvidence?.status === "passed" ? "passed" : "blocked",
          detail: headlessEvidence?.status === "passed"
            ? `Real Godot headless fixture passed at ${headlessEvidence.createdAt ?? "unknown time"} on ${headlessEvidence.engineVersion ?? godot.version}.`
            : "Run `pnpm run m0:godot` after pinning the engine."
        },
        { id: "gdunit4-headless", status: "blocked", detail: "Vendored GdUnit4 suite and real Godot run are not yet present." },
        { id: "real-window-evidence", status: "blocked", detail: "No real rendered window, input replay, screenshot, recording, performance or save evidence yet." },
        { id: "windows-export-clean-machine", status: "blocked", detail: "Matching export templates and clean-directory exported build are not yet verified." },
        { id: "itch-butler-unlisted", status: itch.available && !itch.dryRunOnly ? "ready-for-manual-go" : "blocked", detail: itch.detail },
        { id: "worker-os-isolation", status: "blocked", detail: "Command Broker/path jail implemented; low-privilege Windows OS sandbox and default-no-network enforcement still require verification." },
        { id: "job-recovery-kernel", status: "implemented-tested", detail: "Idempotency, lease, unknown_outcome and Outbox startup reconciliation are covered by automated tests." }
      ],
      note: "Platform kernel and UI may be developed as a slice, but real Godot production/public release must stay blocked until every M0 item passes."
    });
  } else if (command === "state") {
    const projectId = args[0] ?? runtime.demoProjectId;
    print({
      ...runtime.graph.getState(projectId),
      gates: runtime.evidence.gates(projectId),
      evidence: runtime.evidence.list(projectId)
    });
  } else if (command === "propose") {
    const message = args.join(" ").trim();
    if (!message) throw new Error("Usage: foundry propose <message>");
    const state = runtime.graph.getState(runtime.demoProjectId);
    print(await runtime.director.propose(message, state));
  } else if (command === "serve") {
    const port = Number(process.env.FOUNDRY_PORT ?? 4317);
    const autoExitWithBrowser = args.includes("--auto-exit-with-browser");
    let closing = false;
    let shutdown = () => {};
    const created = createFoundryServer(
      runtime,
      undefined,
      undefined,
      autoExitWithBrowser ? () => shutdown() : undefined
    );
    const { server, token } = created;
    server.listen(port, "127.0.0.1", () => {
      process.stdout.write(`Game Foundry listening on http://127.0.0.1:${port}\n`);
      process.stdout.write(`Local session token initialized (${token.slice(0, 6)}…)\n`);
    });
    shutdown = () => {
      if (closing) return;
      closing = true;
      const launcherPidPath = path.join(runtime.dataDir, "launcher.pid");
      try {
        if (existsSync(launcherPidPath) && readFileSync(launcherPidPath, "utf8").trim() === String(process.pid)) {
          unlinkSync(launcherPidPath);
        }
      } catch {
        // Launcher bookkeeping must never block server shutdown.
      }
      server.close(() => {
        runtime.database.close();
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  } else {
    throw new Error(`Unknown command: ${command}. Try doctor, state, propose, serve.`);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  runtime.database.close();
  process.exitCode = 1;
}
