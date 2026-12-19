import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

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

export function resolveExecutableCommand(rawCommand: string): string | null {
  const command = rawCommand.trim().replace(/^"(.*)"$/, "$1");
  if (!command) return null;
  if (existsSync(command)) return command;
  const names =
    process.platform === "win32" && !path.extname(command)
      ? [`${command}.cmd`, `${command}.exe`, `${command}.bat`, `${command}.ps1`, command]
      : [command];
  return locateExecutable(names).path;
}

function quoteWindowsArgument(value: string): string {
  if (value === "") return '""';
  if (!/[\s"&|<>^()%!,;=]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export function commandInvocation(
  command: string,
  args: string[]
): { executable: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
    const line = [command, ...args].map(quoteWindowsArgument).join(" ");
    return {
      executable: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", line],
      windowsVerbatimArguments: true
    };
  }
  if (process.platform === "win32" && /\.ps1$/i.test(command)) {
    return {
      executable:
        process.env.SystemRoot
          ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
          : "powershell.exe",
      args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", command, ...args]
    };
  }
  return { executable: command, args };
}

export function readVersion(executable: string, args: string[]): string | null {
  const invocation = commandInvocation(executable, args);
  const result = spawnSync(invocation.executable, invocation.args, {
    encoding: "utf8",
    windowsHide: true,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    timeout: 5000
  });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
}
