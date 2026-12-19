import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export class BrokerError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "BrokerError";
  }
}

export type CommandRequest = {
  command: string;
  args: string[];
  cwd: string;
  allowedCommands: string[];
  envAllowlist?: string[];
  env?: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

export type CommandResult = {
  executionId: string;
  command: string;
  args: string[];
  cwd: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
};

function canonicalForContainment(target: string): string {
  const resolved = path.resolve(target);
  if (existsSync(resolved)) return realpathSync.native(resolved);
  const parent = path.dirname(resolved);
  if (existsSync(parent)) return path.join(realpathSync.native(parent), path.basename(resolved));
  return resolved;
}

export function assertInside(root: string, target: string): string {
  const canonicalRoot = canonicalForContainment(root);
  const canonicalTarget = canonicalForContainment(target);
  const relative = path.relative(canonicalRoot, canonicalTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new BrokerError("GF-BROKER-PATH", `Path escapes the allowed root: ${target}`);
  }
  return canonicalTarget;
}

function commandKey(command: string): string {
  return path.basename(command).replace(/\.exe$/i, "").toLowerCase();
}

function sanitizedEnv(allowed: string[], extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of allowed) {
    if (process.env[key] !== undefined) result[key] = process.env[key];
  }
  return { ...result, ...extra };
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore"
    });
    killer.unref();
  } else {
    child.kill("SIGKILL");
  }
}

export class CommandBroker {
  constructor(readonly workspaceRoot: string) {}

  async run(request: CommandRequest): Promise<CommandResult> {
    const cwd = assertInside(this.workspaceRoot, request.cwd);
    const allowed = new Set(request.allowedCommands.map(commandKey));
    if (!allowed.has(commandKey(request.command))) {
      throw new BrokerError("GF-BROKER-COMMAND", `Command is not allowlisted: ${request.command}`);
    }
    if (request.args.some((arg) => arg.includes("\0") || arg.includes("\r") || arg.includes("\n"))) {
      throw new BrokerError("GF-BROKER-ARGUMENT", "Command arguments cannot contain control characters.");
    }
    const executionId = `exec_${randomUUID().slice(0, 10)}`;
    const timeoutMs = request.timeoutMs ?? 30_000;
    const maxOutputBytes = request.maxOutputBytes ?? 1_000_000;
    const startedAt = Date.now();
    const child = spawn(request.command, request.args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: sanitizedEnv(request.envAllowlist ?? ["PATH", "SystemRoot", "WINDIR", "PATHEXT"], request.env),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const append = (current: string, chunk: Buffer) => {
      if (Buffer.byteLength(current) >= maxOutputBytes) return current;
      const next = current + chunk.toString("utf8");
      return Buffer.byteLength(next) > maxOutputBytes
        ? Buffer.from(next).subarray(0, maxOutputBytes).toString("utf8")
        : next;
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });
    return new Promise<CommandResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(new BrokerError("GF-BROKER-SPAWN", error.message));
      });
      child.once("close", (exitCode, signal) => {
        clearTimeout(timer);
        resolve({
          executionId,
          command: request.command,
          args: request.args,
          cwd,
          exitCode,
          signal,
          stdout,
          stderr,
          timedOut,
          durationMs: Date.now() - startedAt
        });
      });
    });
  }
}
