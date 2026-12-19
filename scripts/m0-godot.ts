import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../src/adapters/godot.js";

const root = process.cwd();
const adapter = new GodotAdapter();
const doctor = adapter.doctor();
if (!doctor.available || !doctor.path) {
  throw new Error(doctor.detail);
}
const fixture = path.join(root, "fixtures", "godot-smoke");
const importResult = spawnSync(doctor.path, ["--headless", "--path", fixture, "--editor", "--quit"], {
  encoding: "utf8",
  windowsHide: true,
  timeout: 30_000
});
const runResult = spawnSync(doctor.path, ["--headless", "--path", fixture], {
  encoding: "utf8",
  windowsHide: true,
  timeout: 30_000
});
const output = `${runResult.stdout ?? ""}\n${runResult.stderr ?? ""}`;
const passed =
  importResult.status === 0 &&
  runResult.status === 0 &&
  output.includes("FOUNDRY_SMOKE_READY") &&
  output.includes("FOUNDRY_SMOKE_PASS");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const record = {
  kind: "godot-headless-fixture",
  status: passed ? "passed" : "failed",
  createdAt: new Date().toISOString(),
  enginePath: doctor.path,
  engineVersion: doctor.version,
  engineSha256: sha256(doctor.path),
  fixture,
  fixtureSha256: Object.fromEntries(
    ["project.godot", "main.tscn", "main.gd"].map((name) => [name, sha256(path.join(fixture, name))])
  ),
  importExitCode: importResult.status,
  runExitCode: runResult.status,
  output: output.trim(),
  limitations: [
    "This is a real Godot headless fixture run, not GdUnit4 coverage.",
    "It does not prove windowed rendering, input, screenshot/video, performance or save behavior.",
    "It cannot satisfy G1 and must not be substituted for external player evidence."
  ]
};
const outDir = path.join(root, "m0-evidence");
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "godot-headless.json");
writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`, "utf8");
process.stdout.write(`${outFile}\n`);
if (!passed) process.exitCode = 1;
