import { ToolStatus, locateExecutable, readVersion } from "./tools.js";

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
    const credentialsPresent = Boolean(process.env.BUTLER_API_KEY);
    const pagePrepared = process.env.FOUNDRY_ITCH_TARGET !== undefined;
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
