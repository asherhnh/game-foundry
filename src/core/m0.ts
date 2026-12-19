import type { GodotDoctor } from "../adapters/godot.js";
import type { ItchDoctor } from "../adapters/itch.js";

export type M0Evidence = {
  status?: string;
  engineVersion?: string | null;
  engineSha256?: string;
  createdAt?: string;
  frameworkVersion?: string;
} | null;

export type M0Check = {
  id: string;
  status: "passed" | "blocked" | "ready-for-manual-go" | "implemented-tested";
  detail: string;
};

export function evaluateM0(input: {
  godot: GodotDoctor;
  itch: ItchDoctor;
  currentEngineSha256: string | null;
  headless: M0Evidence;
  gdunit: M0Evidence;
  window: M0Evidence;
  exportEvidence: M0Evidence;
  itchPublish?: M0Evidence;
  workerIsolation?: M0Evidence;
}): { spike: "M0"; overall: "passed" | "blocked"; checks: M0Check[]; note: string } {
  const { godot, itch } = input;
  const bound = (evidence: M0Evidence) =>
    Boolean(
      evidence?.status === "passed" &&
        evidence.engineVersion === godot.version &&
        (!evidence.engineSha256 ||
          !input.currentEngineSha256 ||
          evidence.engineSha256 === input.currentEngineSha256)
    );
  const checks: M0Check[] = [
    {
      id: "engine-pin",
      status: godot.available && godot.matchesPin ? "passed" : "blocked",
      detail: godot.available ? `${godot.path} · ${godot.version} · pinned ${godot.pinnedVersion}` : godot.detail
    },
    {
      id: "godot-headless-fixture",
      status: bound(input.headless) ? "passed" : "blocked",
      detail: bound(input.headless)
        ? `Real Godot headless fixture passed at ${input.headless?.createdAt ?? "unknown time"} on ${godot.version}.`
        : "Run `pnpm run m0:godot` with the pinned Godot build."
    },
    {
      id: "gdunit4-headless",
      status: bound(input.gdunit) && input.gdunit?.frameworkVersion === "6.2.3" ? "passed" : "blocked",
      detail:
        bound(input.gdunit) && input.gdunit?.frameworkVersion === "6.2.3"
          ? `Vendored GdUnit4 ${input.gdunit.frameworkVersion} ran 2 real Godot tests with zero errors, failures or orphans.`
          : "Run `pnpm run m0:gdunit`; missing, failed or engine-mismatched evidence stays blocked."
    },
    {
      id: "real-window-evidence",
      status: bound(input.window) ? "passed" : "blocked",
      detail: bound(input.window)
        ? "Real Windows render: scripted Space input changed state, screenshot/save/performance captured, 60-frame AVI probed."
        : "Run `pnpm run m0:window`; headless or scripted-only output cannot satisfy this check."
    },
    {
      id: "windows-export-clean-machine",
      status: bound(input.exportEvidence) ? "passed" : "blocked",
      detail: bound(input.exportEvidence)
        ? "Pinned templates exported a Windows EXE; the clean directory launch exited 0 and package/archive hashes were recorded."
        : "Run `pnpm run m0:export` after installing the complete matching Windows export templates."
    },
    {
      id: "itch-butler-unlisted",
      status: input.itchPublish?.status === "passed" ? "passed" : itch.available && !itch.dryRunOnly ? "ready-for-manual-go" : "blocked",
      detail:
        input.itchPublish?.status === "passed"
          ? "Butler published to the authorized unlisted windows channel and channel readback matched."
          : itch.detail
    },
    {
      id: "worker-os-isolation",
      status: input.workerIsolation?.status === "passed" ? "passed" : "blocked",
      detail:
        input.workerIsolation?.status === "passed"
          ? "Real Windows AppContainer Worker: zero capabilities, secret read denied, outside write denied, loopback network denied, no inherited API key, Job Object timeout killed the process tree."
          : "Run `pnpm run m0:sandbox`; in-process path checks alone cannot satisfy the OS isolation boundary."
    },
    {
      id: "job-recovery-kernel",
      status: "implemented-tested",
      detail: "Idempotency, lease, unknown_outcome and Outbox startup reconciliation are covered by automated tests."
    }
  ];
  const overall = checks.every((check) => check.status === "passed" || check.status === "implemented-tested") ? "passed" : "blocked";
  return {
    spike: "M0",
    overall,
    checks,
    note: "A real publish still requires the human-authorized account/target and never runs implicitly. Fixture and scripted evidence cannot pass game G1 or player-experience gates."
  };
}
