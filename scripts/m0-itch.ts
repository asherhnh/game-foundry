import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../src/adapters/godot.js";
import { ItchAdapter, normalizeItchTarget } from "../src/adapters/itch.js";
import { stableHash } from "../src/core/evidence.js";
import { LocalReleaseToolkit } from "../src/core/release.js";

const root = process.cwd();
const evidenceDir = path.join(root, "m0-evidence");
const evidencePath = path.join(evidenceDir, "itch-publish.json");
mkdirSync(evidenceDir, { recursive: true });
const godot = new GodotAdapter();
const itch = new ItchAdapter();
const itchDoctor = itch.doctor();
const engine = godot.doctor();
const exportEvidence = readJson(path.join(evidenceDir, "windows-export.json"));

if (!engine.available || !engine.path || !engine.matchesPin) {
  writeBlocked("Pinned Godot executable is unavailable.");
} else if (!exportEvidence || exportEvidence.status !== "passed" || !exportEvidence.packageDir) {
  writeBlocked("Run `pnpm run m0:export` successfully before publishing.");
} else if (!itchDoctor.available || !itchDoctor.path || itchDoctor.dryRunOnly) {
  writeBlocked("Butler, a real credential, and FOUNDRY_ITCH_TARGET are required.");
} else {
  const packageDir = path.resolve(root, exportEvidence.packageDir);
  const actualDigest = packageDigest(packageDir);
  if (!existsSync(packageDir) || actualDigest !== exportEvidence.packageSha256) {
    writeBlocked("Exported package is missing or its digest no longer matches windows-export.json.");
  } else if (!process.env.FOUNDRY_ITCH_TARGET?.trim()) {
    writeBlocked("FOUNDRY_ITCH_TARGET is empty.");
  } else {
    const target = normalizeItchTarget(process.env.FOUNDRY_ITCH_TARGET);
    const version = process.env.FOUNDRY_M0_VERSION?.trim() || `m0-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
    const toolkit = new LocalReleaseToolkit(godot, itch);
    const published = await toolkit.publish({
      workspaceRoot: root,
      releaseId: "m0-itch-spike",
      version,
      packageDir
    });
    const channel = published.ok ? await toolkit.channelStatus({ workspaceRoot: root, version }) : null;
    const passed =
      published.ok &&
      channel?.exists === true &&
      channel.version === version &&
      (!channel.artifactSha256 || channel.artifactSha256 === actualDigest);
    const record = {
      kind: "itch-butler-unlisted-windows",
      status: passed ? "passed" : published.outcome === "unknown" ? "unknown_outcome" : "failed",
      createdAt: new Date().toISOString(),
      engineVersion: engine.version,
      engineSha256: sha256(engine.path),
      butlerVersion: itchDoctor.version,
      target,
      channel: "windows",
      visibility: "unlisted",
      version,
      packageSha256: actualDigest,
      published: {
        ok: published.ok,
        outcome: published.outcome ?? null,
        externalVersion: published.externalVersion ?? null,
        error: published.error ?? null,
        stdout: published.stdout ?? "",
        stderr: published.stderr ?? ""
      },
      channelReadback: channel,
      credentialStoredInEvidence: false,
      note: "This evidence is written only by an explicit `pnpm run m0:itch` invocation after human account/target setup."
    };
    writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    process.stdout.write(`${evidencePath}\n`);
    if (!passed) process.exitCode = 1;
  }
}

function writeBlocked(reason: string): void {
  const record = {
    kind: "itch-butler-unlisted-windows",
    status: "blocked",
    createdAt: new Date().toISOString(),
    reason,
    credentialStoredInEvidence: false
  };
  writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
}

function readJson(filePath: string): any | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function sha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function packageDigest(directory: string): string {
  if (!existsSync(directory)) return "";
  const files: Array<{ path: string; sha256: string; bytes: number }> = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        files.push({
          path: path.relative(directory, absolute).replaceAll("\\", "/"),
          sha256: sha256(absolute),
          bytes: statSync(absolute).size
        });
      }
    }
  };
  walk(directory);
  return stableHash(files.sort((a, b) => a.path.localeCompare(b.path)));
}
