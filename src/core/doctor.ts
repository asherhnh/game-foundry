import type { GodotDoctor } from "../adapters/godot.js";
import type { ItchDoctor } from "../adapters/itch.js";

export type DoctorVerdict =
  | "ready-for-m0-spike"
  | "blocked-export-templates"
  | "blocked-itch-credentials"
  | "blocked-missing-external-tools";

export function doctorVerdict(godot: GodotDoctor, itch: ItchDoctor): DoctorVerdict {
  if (!godot.available || !godot.path || !godot.matchesPin) return "blocked-missing-external-tools";
  if (!godot.exportTemplatesPresent) return "blocked-export-templates";
  if (!itch.available || !itch.path) return "blocked-missing-external-tools";
  if (itch.dryRunOnly || !itch.credentialsPresent || !itch.pagePrepared) return "blocked-itch-credentials";
  return "ready-for-m0-spike";
}
