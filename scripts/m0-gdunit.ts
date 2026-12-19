import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../src/adapters/godot.js";

const root = process.cwd();
const doctor = new GodotAdapter().doctor();
if (!doctor.available || !doctor.path) throw new Error(doctor.detail);

const fixture = path.join(root, "fixtures", "godot-smoke");
const importResult = spawnSync(doctor.path, ["--headless", "--path", fixture, "--editor", "--quit"], {
  encoding: "utf8",
  windowsHide: true,
  timeout: 45_000
});
const runResult = spawnSync(
  doctor.path,
  [
    "--headless",
    "--path",
    fixture,
    "-s",
    "res://addons/gdUnit4/bin/GdUnitCmdTool.gd",
    "-a",
    "res://tests",
    "--ignoreHeadlessMode",
    "-c",
    "-rd",
    "res://reports"
  ],
  { encoding: "utf8", windowsHide: true, timeout: 90_000 }
);
const rawOutput = `${runResult.stdout ?? ""}\n${runResult.stderr ?? ""}`;
const output = rawOutput.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
const passed =
  importResult.status === 0 &&
  runResult.status === 0 &&
  /Overall Summary: 2 test cases \| 0 errors \| 0 failures \| 0 flaky \| 0 skipped \| 0 orphans \|/.test(output) &&
  output.includes("test_smoke_arithmetic PASSED") &&
  output.includes("test_smoke_scene_contract PASSED");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const addonDir = path.join(fixture, "addons", "gdUnit4");
const record = {
  kind: "gdunit4-headless",
  status: passed ? "passed" : "failed",
  createdAt: new Date().toISOString(),
  enginePath: doctor.path,
  engineVersion: doctor.version,
  engineSha256: sha256(doctor.path),
  framework: "GdUnit4",
  frameworkVersion: "6.2.3",
  frameworkSource: "https://github.com/godot-gdunit-labs/gdUnit4/tree/v6.2.3",
  frameworkTreeSha256: treeDigest(addonDir),
  fixture: "fixtures/godot-smoke",
  fixtureInputs: Object.fromEntries(
    ["project.godot", "main.tscn", "main.gd", "tests/test_smoke.gd"].map((name) => [
      name,
      sha256(path.join(fixture, name))
    ])
  ),
  importExitCode: importResult.status,
  runExitCode: runResult.status,
  summary: output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /Statistics:|Overall Summary:|Executed test|PASSED|FAILED|Exit code:/.test(line)),
  output: output.trim(),
  limitations: [
    "This proves the pinned GdUnit4 CLI runner executes real headless tests.",
    "It is not windowed input, rendered experience, release, or player evidence."
  ]
};
const outDir = path.join(root, "m0-evidence");
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "gdunit4-headless.json");
writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`, "utf8");
process.stdout.write(`${outFile}\n`);
if (!passed) process.exitCode = 1;

function treeDigest(directory: string, base = directory): string {
  const files: Array<{ path: string; sha256: string; bytes: number }> = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectTreeEntries(absolute, base));
    else if (entry.isFile()) {
      files.push({
        path: path.relative(base, absolute).replaceAll("\\", "/"),
        sha256: sha256(absolute),
        bytes: statSync(absolute).size
      });
    }
  }
  return createHash("sha256").update(JSON.stringify(files.sort((a, b) => a.path.localeCompare(b.path)))).digest("hex");
}

function collectTreeEntries(directory: string, base: string): Array<{ path: string; sha256: string; bytes: number }> {
  const files: Array<{ path: string; sha256: string; bytes: number }> = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectTreeEntries(absolute, base));
    else if (entry.isFile()) {
      files.push({
        path: path.relative(base, absolute).replaceAll("\\", "/"),
        sha256: sha256(absolute),
        bytes: statSync(absolute).size
      });
    }
  }
  return files;
}
