import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { assertInside, BrokerError, type CommandResult } from "./broker.js";

export type SandboxAttestation = {
  kind: "windows-appcontainer-execution";
  profileName: string;
  appContainerSid: string;
  capabilityCount: 0;
  networkCapabilities: "none";
  jobObjectKillOnClose: true;
  timedOut: boolean;
  childExitCode: number;
  childPid: number;
  stagingDir: string;
  isolatedWorkDir: string;
  timeoutMs: number;
  completedAt: string;
};

export type SandboxDoctor = {
  name: "Windows AppContainer Worker Sandbox";
  available: boolean;
  path: string | null;
  platform: NodeJS.Platform;
  detail: string;
};

export type SandboxCommandResult = CommandResult & { attestation: SandboxAttestation };

export type SandboxCommandRequest = {
  command: string;
  args: string[];
  cwd: string;
  allowedCommands: string[];
  timeoutMs?: number;
  maxOutputBytes?: number;
};

function commandKey(command: string): string {
  return path.basename(command).replace(/\.exe$/i, "").toLowerCase();
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
    windowsHide: true,
    stdio: "ignore"
  });
  killer.unref();
}

function hostEnvironment(): NodeJS.ProcessEnv {
  const allowed = ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "ComSpec", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"];
  return Object.fromEntries(allowed.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])));
}

export function locateSandboxHost(): string | null {
  const configured = process.env.FOUNDRY_SANDBOX_HOST?.trim();
  const candidates = [
    configured,
    path.join(process.cwd(), "native", "sandbox", "FoundrySandboxHost.exe")
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export class WindowsAppContainerSandbox {
  constructor(readonly workspaceRoot: string) {}

  doctor(): SandboxDoctor {
    const host = process.platform === "win32" ? locateSandboxHost() : null;
    return {
      name: "Windows AppContainer Worker Sandbox",
      available: Boolean(host),
      path: host,
      platform: process.platform,
      detail:
        process.platform !== "win32"
          ? "This release supports AppContainer isolation only on Windows."
          : host
            ? "AppContainer host found; run `pnpm run m0:sandbox` to verify secret, filesystem, network and process-tree boundaries."
            : "FoundrySandboxHost.exe is missing. Run `pnpm run build:windows-sandbox`."
    };
  }

  async run(request: SandboxCommandRequest): Promise<SandboxCommandResult> {
    const doctor = this.doctor();
    if (!doctor.available || !doctor.path) throw new BrokerError("GF-SANDBOX-UNAVAILABLE", doctor.detail);
    const cwd = assertInside(this.workspaceRoot, request.cwd);
    const allowed = new Set(request.allowedCommands.map(commandKey));
    if (!allowed.has(commandKey(request.command))) {
      throw new BrokerError("GF-SANDBOX-COMMAND", `Command is not allowlisted for the Worker sandbox: ${request.command}`);
    }
    if (request.args.some((arg) => arg.includes("\0") || arg.includes("\r") || arg.includes("\n"))) {
      throw new BrokerError("GF-SANDBOX-ARGUMENT", "Sandbox arguments cannot contain control characters.");
    }
    const timeoutMs = request.timeoutMs ?? 30_000;
    const maxOutputBytes = request.maxOutputBytes ?? 1_000_000;
    const executionId = `sandbox_${randomUUID().slice(0, 10)}`;
    const profileName = `GameFoundry.Worker.${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const attestationPath = path.join(path.dirname(cwd), `.sandbox-attestation-${executionId}.json`);
    rmSync(attestationPath, { force: true });
    const startedAt = Date.now();
    const child = spawn(
      doctor.path,
      [
        "--profile-name",
        profileName,
        "--work-dir",
        cwd,
        "--attestation",
        attestationPath,
        "--timeout-ms",
        String(timeoutMs),
        "--",
        request.command,
        ...request.args
      ],
      {
        cwd: path.dirname(doctor.path),
        shell: false,
        windowsHide: true,
        env: hostEnvironment(),
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    let stdout = "";
    let stderr = "";
    let safetyTimedOut = false;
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
    return new Promise<SandboxCommandResult>((resolve, reject) => {
      const safetyTimer = setTimeout(() => {
        safetyTimedOut = true;
        killTree(child);
      }, timeoutMs + 3_000);
      child.once("error", (error) => {
        clearTimeout(safetyTimer);
        rmSync(attestationPath, { force: true });
        reject(new BrokerError("GF-SANDBOX-SPAWN", error.message));
      });
      child.once("close", (exitCode, signal) => {
        clearTimeout(safetyTimer);
        let attestation: SandboxAttestation | null = null;
        try {
          if (existsSync(attestationPath)) {
            attestation = JSON.parse(readFileSync(attestationPath, "utf8")) as SandboxAttestation;
          }
        } catch {
          attestation = null;
        } finally {
          rmSync(attestationPath, { force: true });
        }
        const valid =
          attestation?.kind === "windows-appcontainer-execution" &&
          attestation.profileName === profileName &&
          attestation.appContainerSid.startsWith("S-1-15-2-") &&
          attestation.capabilityCount === 0 &&
          attestation.networkCapabilities === "none" &&
          attestation.jobObjectKillOnClose === true &&
          attestation.childExitCode === exitCode;
        if (!attestation || !valid) {
          reject(
            new BrokerError(
              "GF-SANDBOX-ATTESTATION",
              `Sandbox host did not return valid attestation${exitCode === null ? "" : ` (exit ${exitCode})`}: ${stderr.trim().slice(-1000)}`
            )
          );
          return;
        }
        resolve({
          executionId,
          command: request.command,
          args: request.args,
          cwd,
          exitCode,
          signal,
          stdout,
          stderr,
          timedOut: attestation.timedOut || safetyTimedOut,
          durationMs: Date.now() - startedAt,
          attestation
        });
      });
    });
  }
}
