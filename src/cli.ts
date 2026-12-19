#!/usr/bin/env node
import { createFoundry } from "./core/foundry.js";
import { doctorVerdict } from "./core/doctor.js";
import { evaluateM0, M0Evidence } from "./core/m0.js";
import { createFoundryServer } from "./server/app.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";

const [command = "doctor", ...args] = process.argv.slice(2);
const runtime = createFoundry(process.cwd(), { seed: true });

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

try {
  if (command === "doctor") {
    const godot = runtime.godot.doctor();
    const itch = runtime.itch.doctor();
    print({
      node: process.version,
      godot,
      itch,
      sandbox: runtime.sandbox.doctor(),
      database: runtime.database.filePath,
      verdict: doctorVerdict(godot, itch),
      note: "This verdict covers external M0 prerequisites only; `pnpm run m0` also requires fresh engine, export, real-window and AppContainer evidence. Fixture evidence cannot pass game gates."
    });
  } else if (command === "m0") {
    const godot = runtime.godot.doctor();
    const itch = runtime.itch.doctor();
    const evidence = (name: string): M0Evidence =>
      existsSync(path.join(process.cwd(), "m0-evidence", name))
        ? JSON.parse(readFileSync(path.join(process.cwd(), "m0-evidence", name), "utf8")) as M0Evidence
        : null;
    const currentEngineSha256 =
      godot.path && existsSync(godot.path) ? createHash("sha256").update(readFileSync(godot.path)).digest("hex") : null;
    print(
      evaluateM0({
        godot,
        itch,
        currentEngineSha256,
        headless: evidence("godot-headless.json"),
        gdunit: evidence("gdunit4-headless.json"),
        window: evidence("window.json"),
        exportEvidence: evidence("windows-export.json"),
        itchPublish: evidence("itch-publish.json"),
        workerIsolation: evidence("worker-os-isolation.json")
      })
    );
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
