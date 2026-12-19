import test from "node:test";
import assert from "node:assert/strict";
import type { GodotDoctor } from "../src/adapters/godot.js";
import type { ItchDoctor } from "../src/adapters/itch.js";
import { evaluateM0, M0Evidence } from "../src/core/m0.js";

const godot: GodotDoctor = {
  name: "Godot 4 + GdUnit4",
  available: true,
  path: "C:/Godot.exe",
  version: "4.7.2.stable.official",
  source: "path",
  exportTemplatesPresent: true,
  pinnedVersion: "4.7.2-stable",
  matchesPin: true,
  renderer: "gl_compatibility",
  testFramework: "GdUnit4",
  detail: "ready"
};

const itch: ItchDoctor = {
  name: "itch.io / Butler",
  available: true,
  path: "C:/butler.exe",
  version: "v15.32.0",
  source: "path",
  channel: "windows",
  visibility: "unlisted",
  credentialsPresent: true,
  pagePrepared: true,
  dryRunOnly: false,
  detail: "ready"
};

const passed = (engineSha256 = "engine-a"): M0Evidence => ({
  status: "passed",
  engineVersion: godot.version,
  engineSha256,
  createdAt: "2026-12-19T00:00:00.000Z",
  frameworkVersion: "6.2.3"
});

test("M0 evidence must be fresh and the overall spike stays blocked until real itch and isolation checks pass", () => {
  const base = {
    godot,
    itch,
    currentEngineSha256: "engine-a",
    headless: passed(),
    gdunit: passed(),
    window: passed(),
    exportEvidence: passed(),
    workerIsolation: passed()
  };
  const ready = evaluateM0(base);
  assert.equal(ready.checks.find((check) => check.id === "gdunit4-headless")?.status, "passed");
  assert.equal(ready.checks.find((check) => check.id === "real-window-evidence")?.status, "passed");
  assert.equal(ready.checks.find((check) => check.id === "windows-export-clean-machine")?.status, "passed");
  assert.equal(ready.checks.find((check) => check.id === "itch-butler-unlisted")?.status, "ready-for-manual-go");
  assert.equal(ready.checks.find((check) => check.id === "worker-os-isolation")?.status, "passed");
  assert.equal(ready.overall, "blocked");

  const stale = evaluateM0({ ...base, window: passed("engine-old") });
  assert.equal(stale.checks.find((check) => check.id === "real-window-evidence")?.status, "blocked");
  const wrongEngine = evaluateM0({ ...base, gdunit: { ...passed(), engineVersion: "4.8" } });
  assert.equal(wrongEngine.checks.find((check) => check.id === "gdunit4-headless")?.status, "blocked");
});
