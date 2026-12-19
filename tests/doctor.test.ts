import test from "node:test";
import assert from "node:assert/strict";
import type { GodotDoctor } from "../src/adapters/godot.js";
import type { ItchDoctor } from "../src/adapters/itch.js";
import { normalizeItchTarget } from "../src/adapters/itch.js";
import { doctorVerdict } from "../src/core/doctor.js";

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

test("doctor verdict only unlocks the real M0 spike when every external prerequisite is ready", () => {
  assert.equal(doctorVerdict(godot, itch), "ready-for-m0-spike");
  assert.equal(doctorVerdict({ ...godot, exportTemplatesPresent: false }, itch), "blocked-export-templates");
  assert.equal(doctorVerdict({ ...godot, matchesPin: false }, itch), "blocked-missing-external-tools");
  assert.equal(
    doctorVerdict(godot, { ...itch, dryRunOnly: true, credentialsPresent: false }),
    "blocked-itch-credentials"
  );
  assert.equal(
    doctorVerdict(godot, { ...itch, pagePrepared: false, dryRunOnly: true }),
    "blocked-itch-credentials"
  );
  assert.equal(doctorVerdict(godot, { ...itch, available: false, path: null }), "blocked-missing-external-tools");
});

test("itch target normalization appends exactly the authorized windows channel for IDs and URLs", () => {
  assert.equal(normalizeItchTarget("asher/game"), "asher/game:windows");
  assert.equal(normalizeItchTarget("asher/game:windows"), "asher/game:windows");
  assert.equal(normalizeItchTarget("https://asher.itch.io/game"), "https://asher.itch.io/game:windows");
  assert.equal(normalizeItchTarget("https://asher.itch.io/game/"), "https://asher.itch.io/game:windows");
  assert.equal(normalizeItchTarget("https://asher.itch.io/game:windows"), "https://asher.itch.io/game:windows");
  assert.throws(() => normalizeItchTarget("   "), /不能为空/);
});
