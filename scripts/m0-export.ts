import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GodotAdapter } from "../src/adapters/godot.js";
import { ItchAdapter } from "../src/adapters/itch.js";
import { stableHash } from "../src/core/evidence.js";
import { LocalReleaseToolkit } from "../src/core/release.js";

const root = process.cwd();
const godot = new GodotAdapter();
const doctor = godot.doctor();
const evidencePath = path.join(root, "m0-evidence", "windows-export.json");
if (!doctor.available || !doctor.path || !doctor.matchesPin || !doctor.exportTemplatesPresent) {
  const blocked = {
    kind: "windows-export-clean-directory",
    status: "blocked",
    createdAt: new Date().toISOString(),
    enginePath: doctor.path,
    engineVersion: doctor.version,
    reason: doctor.detail
  };
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(blocked, null, 2)}\n`, "utf8");
  process.stderr.write(`${doctor.detail}\n`);
  process.exit(1);
}

const outputRoot = path.join(root, "m0-evidence", "export-spike");
rmSync(outputRoot, { recursive: true, force: true });
const toolkit = new LocalReleaseToolkit(godot, new ItchAdapter());
const sourceDir = path.join(root, "fixtures", "godot-smoke");
const exported = await toolkit.exportWindows({
  workspaceRoot: root,
  releaseId: "m0-export-spike",
  version: "m0",
  projectName: "FoundryM0Smoke",
  sourceGameDir: sourceDir,
  outputRoot
});
const verified = exported.ok && exported.packageDir
  ? await toolkit.verifyPackage({ workspaceRoot: root, packageDir: exported.packageDir })
  : { ok: false, error: exported.error ?? "导出未产生包目录。" };
const exportedExe = exported.packageDir && existsSync(exported.packageDir)
  ? readdirSync(exported.packageDir).find((name) => name.toLowerCase().endsWith(".exe"))
  : undefined;
const coreRun =
  exported.packageDir && exportedExe
    ? spawnSync(path.join(exported.packageDir, exportedExe), ["--headless"], {
        cwd: exported.packageDir,
        encoding: "utf8",
        timeout: 30_000,
        windowsHide: true
      })
    : null;
const coreOutput = `${coreRun?.stdout ?? ""}\n${coreRun?.stderr ?? ""}`;
const corePathOk =
  coreRun?.status === 0 &&
  coreOutput.includes("FOUNDRY_SMOKE_READY") &&
  coreOutput.includes("FOUNDRY_SMOKE_PASS");

const packageFiles = exported.packageDir && existsSync(exported.packageDir)
  ? listFiles(exported.packageDir).sort((a, b) => a.relative.localeCompare(b.relative))
  : [];
const packageSha256 = stableHash(
  packageFiles.map((file) => ({ path: file.relative, sha256: sha256File(file.absolute), bytes: statSync(file.absolute).size }))
);
const templateDir = path.join(
  process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"),
  "Godot",
  "export_templates",
  `${doctor.version?.split(".").slice(0, 3).join(".") ?? "unknown"}.stable`
);
const templateNames = [
  "version.txt",
  "windows_release_x86_64.exe",
  "windows_release_x86_64_console.exe",
  "windows_debug_x86_64.exe",
  "windows_debug_x86_64_console.exe"
];
const status = exported.ok && verified.ok && corePathOk ? "passed" : "failed";
const record = {
  kind: "windows-export-clean-directory",
  status,
  createdAt: new Date().toISOString(),
  enginePath: doctor.path,
  engineVersion: doctor.version,
  engineSha256: sha256File(doctor.path),
  renderer: doctor.renderer,
  templates: Object.fromEntries(templateNames.map((name) => [name, sha256File(path.join(templateDir, name))])),
  sourceTreeSha256: sourceTreeDigest(sourceDir),
  packageDir: exported.packageDir ? path.relative(root, exported.packageDir).replaceAll("\\", "/") : null,
  packageSha256: packageFiles.length ? packageSha256 : null,
  archivePath: exported.archivePath ? path.relative(root, exported.archivePath).replaceAll("\\", "/") : null,
  archiveSha256: exported.archiveSha256 ?? null,
  verifyExitStdout: verified.stdout ?? "",
  verifyExitStderr: verified.stderr ?? "",
  exportedCorePath: {
    exitCode: coreRun?.status ?? null,
    passedMarker: coreOutput.includes("FOUNDRY_SMOKE_PASS"),
    stdout: coreOutput.trim()
  },
  error: exported.error ?? verified.error ?? null,
  exportStdout: exported.stdout ?? "",
  exportStderr: exported.stderr ?? ""
};
mkdirSync(path.dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
process.stdout.write(`${evidencePath}\n`);
if (status !== "passed") process.exitCode = 1;

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function listFiles(directory: string, base = directory): Array<{ relative: string; absolute: string }> {
  const files: Array<{ relative: string; absolute: string }> = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(absolute, base));
    else if (entry.isFile()) files.push({ relative: path.relative(base, absolute).replaceAll("\\", "/"), absolute });
  }
  return files;
}

function sourceTreeDigest(directory: string): string {
  const files = listFiles(directory)
    .filter((file) => !file.relative.startsWith(".godot/") && !file.relative.startsWith(".git/"))
    .sort((a, b) => a.relative.localeCompare(b.relative))
    .map((file) => ({ path: file.relative, sha256: sha256File(file.absolute), bytes: statSync(file.absolute).size }));
  return stableHash(files);
}
