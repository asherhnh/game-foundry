import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export type ToolStatus = {
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  source: "env" | "path" | "missing";
  detail: string;
};

export function locateExecutable(names: string[], envNames: string[] = []): { path: string | null; source: ToolStatus["source"] } {
  for (const envName of envNames) {
    const candidate = process.env[envName];
    if (candidate && existsSync(candidate)) return { path: candidate, source: "env" };
  }
  for (const name of names) {
    const finder = process.platform === "win32" ? "where.exe" : "which";
    const result = spawnSync(finder, [name], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000
    });
    if (result.status === 0) {
      const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      if (first) return { path: first, source: "path" };
    }
  }
  return { path: null, source: "missing" };
}

export function readVersion(executable: string, args: string[]): string | null {
  const result = spawnSync(executable, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000
  });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
}
