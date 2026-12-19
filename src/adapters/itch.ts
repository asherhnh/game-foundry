import { ToolStatus, locateExecutable, readVersion } from "./tools.js";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function normalizeItchTarget(rootInput: string): string {
  const root = rootInput.trim().replace(/\/+$/, "");
  if (!root) throw new Error("FOUNDRY_ITCH_TARGET 不能为空。");
  if (/^https?:\/\//i.test(root)) {
    return root.endsWith(":windows") ? root : `${root}:windows`;
  }
  return root.includes(":") ? root : `${root}:windows`;
}

export type ItchDoctor = ToolStatus & {
  channel: "windows";
  visibility: "unlisted";
  credentialsPresent: boolean;
  pagePrepared: boolean;
  dryRunOnly: boolean;
};

export class ItchAdapter {
  doctor(): ItchDoctor {
    const located = locateExecutable(["butler"], ["FOUNDRY_BUTLER_BIN", "BUTLER_BIN"]);
    const defaultIdentity = path.join(os.homedir(), ".config", "itch", "butler_creds");
    const configuredIdentity = process.env.FOUNDRY_BUTLER_IDENTITY?.trim();
    const credentialsPresent =
      Boolean(process.env.BUTLER_API_KEY?.trim()) ||
      Boolean(configuredIdentity && existsSync(configuredIdentity)) ||
      existsSync(defaultIdentity);
    const pagePrepared = Boolean(process.env.FOUNDRY_ITCH_TARGET?.trim());
    if (!located.path) {
      return {
        name: "itch.io / Butler",
        available: false,
        path: null,
        version: null,
        source: "missing",
        channel: "windows",
        visibility: "unlisted",
        credentialsPresent,
        pagePrepared,
        dryRunOnly: true,
        detail: "Butler missing. Install it and set FOUNDRY_BUTLER_BIN; publishing remains blocked until a human GO."
      };
    }
    return {
      name: "itch.io / Butler",
      available: true,
      path: located.path,
      version: readVersion(located.path, ["version"]),
      source: located.source,
      channel: "windows",
      visibility: "unlisted",
      credentialsPresent,
      pagePrepared,
      dryRunOnly: !(credentialsPresent && pagePrepared),
      detail:
        credentialsPresent && pagePrepared
          ? "Butler, credentials and target channel detected; publish still requires a bound human GO."
          : "Butler found but credentials or pre-created target page are not configured."
    };
  }
}
