import { locateExecutable, readVersion, ToolStatus } from "./tools.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type GodotDoctor = ToolStatus & {
  exportTemplatesPresent: boolean;
  pinnedVersion: string;
  matchesPin: boolean;
  renderer: "gl_compatibility" | "forward_plus" | "mobile";
  testFramework: "GdUnit4";
};

export class GodotAdapter {
  readonly pinnedVersion = process.env.FOUNDRY_GODOT_VERSION ?? "4.7.2-stable";
  readonly renderer = (process.env.FOUNDRY_GODOT_RENDERER ?? "gl_compatibility") as GodotDoctor["renderer"];

  doctor(): GodotDoctor {
    let located = locateExecutable(["godot4", "godot"], ["FOUNDRY_GODOT_BIN", "GODOT_BIN"]);
    if (!located.path) {
      const home = os.homedir();
      const fallbacks = [
        path.join(home, "Desktop", "Godot_v4.7.2-stable_win64.exe"),
        path.join(home, "Downloads", "Godot_v4.7.2-stable_win64.exe"),
        path.join(home, "Desktop", "Godot_v4.8-stable_win64.exe")
      ];
      const desktopOrDownloads = fallbacks.find(
        (candidate) => existsSync(candidate) && statSync(candidate).isFile() && candidate.toLowerCase().endsWith(".exe")
      );
      if (desktopOrDownloads) {
        located = { path: desktopOrDownloads, source: "path" };
      } else {
        for (const folder of [path.join(home, "Desktop"), path.join(home, "Downloads")]) {
          if (!existsSync(folder)) continue;
          const found = readdirSync(folder, { withFileTypes: true })
            .filter((entry) => entry.isFile() && /^Godot.*\.exe$/i.test(entry.name))
            .map((entry) => path.join(folder, entry.name))[0];
          if (found) {
            located = { path: found, source: "path" };
            break;
          }
        }
      }
    }
    if (!located.path) {
      return {
        name: "Godot 4 + GdUnit4",
        available: false,
        path: null,
        version: null,
        source: "missing",
        exportTemplatesPresent: false,
        pinnedVersion: this.pinnedVersion,
        matchesPin: false,
        renderer: this.renderer,
        testFramework: "GdUnit4",
        detail: "Set FOUNDRY_GODOT_BIN to a pinned Godot 4 executable; export templates are validated by `foundry doctor`."
      };
    }
    const version = readVersion(located.path, ["--headless", "--version"]);
    const stableNeedle = this.pinnedVersion.replace(/-stable$/, "");
    const matchesPin = Boolean(version && version.includes(stableNeedle));
    const templateRoot = path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Godot", "export_templates");
    const templateVersion = version?.split(".").slice(0, 3).join(".") + ".stable";
    const templateDir = path.join(templateRoot, templateVersion);
    const requiredTemplates = [
      "windows_release_x86_64.exe",
      "windows_release_x86_64_console.exe",
      "windows_debug_x86_64.exe",
      "windows_debug_x86_64_console.exe"
    ];
    const exportTemplatesPresent =
      existsSync(path.join(templateDir, "version.txt")) &&
      requiredTemplates.every((name) => existsSync(path.join(templateDir, name)));
    return {
      name: "Godot 4 + GdUnit4",
      available: true,
      path: located.path,
      version,
      source: located.source,
      exportTemplatesPresent,
      pinnedVersion: this.pinnedVersion,
      matchesPin,
      renderer: this.renderer,
      testFramework: "GdUnit4",
      detail: exportTemplatesPresent
        ? `Godot found (${version ?? "unknown"}); export templates detected, still require checksum and clean-export verification.`
        : `Godot found (${version ?? "unknown"}); matching export templates are missing, so Windows export remains blocked.`
    };
  }
}
