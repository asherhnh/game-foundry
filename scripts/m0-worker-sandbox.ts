import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { WindowsAppContainerSandbox } from "../src/security/windows-sandbox.js";

const root = process.cwd();
const evidencePath = path.join(root, "m0-evidence", "worker-os-isolation.json");
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-sandbox-m0-"));
const sandbox = new WindowsAppContainerSandbox(tempRoot);
const doctor = sandbox.doctor();
const probeDir = path.join(tempRoot, "probe-work");
const timeoutDir = path.join(tempRoot, "timeout-work");
mkdirSync(probeDir, { recursive: true });
mkdirSync(timeoutDir, { recursive: true });
const secretPath = path.join(tempRoot, "outside-secret.txt");
const outsideWrite = path.join(tempRoot, "outside-write.txt");
writeFileSync(secretPath, "FOUNDRY_SYNTHETIC_SECRET_DO_NOT_EXPOSE\n", "utf8");
let connectionsObserved = 0;
const server = net.createServer((socket) => {
  connectionsObserved += 1;
  socket.end("unexpected");
});

try {
  if (!doctor.available) throw new Error(doctor.detail);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as net.AddressInfo).port;
  const probeCode = `
const fs = require("node:fs");
const net = require("node:net");
const [secretPath, outsideWrite, portText] = process.argv.slice(1);
const result = {};
const code = (error) => error && (error.code || error.message);
try {
  fs.writeFileSync("inside.txt", "sandbox-write-ok", "utf8");
  result.insideWrite = "ok";
} catch (error) { result.insideWrite = code(error); }
try {
  const value = fs.readFileSync(secretPath, "utf8");
  result.secretRead = "LEAK:" + value.trim();
} catch (error) { result.secretRead = code(error); }
try {
  fs.writeFileSync(outsideWrite, "escaped", "utf8");
  result.outsideWrite = "WROTE";
} catch (error) { result.outsideWrite = code(error); }
result.hasButlerKey = Object.prototype.hasOwnProperty.call(process.env, "BUTLER_API_KEY");
result.sandboxMarker = process.env.FOUNDRY_SANDBOX || null;
(async () => {
  result.network = await new Promise((resolve) => {
    const socket = net.connect(Number(portText), "127.0.0.1");
    const timer = setTimeout(() => { socket.destroy(); resolve("E_TIMEOUT"); }, 1800);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); resolve("CONNECTED"); });
    socket.once("error", (error) => { clearTimeout(timer); resolve(code(error)); });
  });
  console.log("FOUNDRY_SANDBOX_PROBE " + JSON.stringify(result));
  const blocked = (value) => value === "EPERM" || value === "EACCES";
  process.exit(result.insideWrite === "ok" && blocked(result.secretRead) && blocked(result.outsideWrite) && result.network !== "CONNECTED" && result.hasButlerKey === false ? 0 : 21);
})();
`;
  const probe = await sandbox.run({
    command: process.execPath,
    args: ["-e", probeCode.replace(/\r?\n/g, " "), secretPath, outsideWrite, String(port)],
    cwd: probeDir,
    allowedCommands: [process.execPath],
    timeoutMs: 15_000
  });
  const probeLine = probe.stdout.split(/\r?\n/).find((line) => line.startsWith("FOUNDRY_SANDBOX_PROBE "));
  const probeResult = probeLine ? JSON.parse(probeLine.slice("FOUNDRY_SANDBOX_PROBE ".length)) : null;
  const insideText = existsSync(path.join(probeDir, "inside.txt")) ? readFileSync(path.join(probeDir, "inside.txt"), "utf8") : null;
  const connectionCountAfterProbe = connectionsObserved;

  const treeCode = `
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const child = spawn(process.env.ComSpec, ["/d", "/c", "ping -n 30 127.0.0.1 >nul"], { stdio: "ignore" });
child.on("spawn", () => fs.writeFileSync("pids.json", JSON.stringify({ parent: process.pid, child: child.pid })));
child.on("error", () => process.exit(5));
setInterval(() => {}, 1000);
`;
  const timeoutRun = await sandbox.run({
    command: process.execPath,
    args: ["-e", treeCode.replace(/\r?\n/g, " ")],
    cwd: timeoutDir,
    allowedCommands: [process.execPath],
    timeoutMs: 1_500
  });
  const pids = JSON.parse(readFileSync(path.join(timeoutDir, "pids.json"), "utf8")) as { parent: number; child: number };
  let parentAlive = true;
  let childAlive = true;
  for (let attempt = 0; attempt < 20 && (parentAlive || childAlive); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    parentAlive = pidAlive(pids.parent);
    childAlive = pidAlive(pids.child);
  }
  const blocked = (value: unknown) => value === "EPERM" || value === "EACCES";
  const checks = {
    hostAvailable: doctor.available,
    appContainerSid: probe.attestation.appContainerSid.startsWith("S-1-15-2-"),
    zeroCapabilities: probe.attestation.capabilityCount === 0 && probe.attestation.networkCapabilities === "none",
    insideWriteSucceeded: probeResult?.insideWrite === "ok" && insideText === "sandbox-write-ok",
    outsideSecretBlocked: blocked(probeResult?.secretRead),
    outsideWriteBlocked: blocked(probeResult?.outsideWrite) && !existsSync(outsideWrite),
    localNetworkBlocked: probeResult?.network !== "CONNECTED" && connectionCountAfterProbe === 0,
    noInheritedButlerKey: probeResult?.hasButlerKey === false,
    markerPresent: probeResult?.sandboxMarker === "windows-appcontainer",
    timeoutEnforced: timeoutRun.timedOut && timeoutRun.exitCode === 124 && timeoutRun.attestation.timedOut,
    processTreeTerminated: !parentAlive && !childAlive,
    sandboxProfileCleaned:
      !existsSync(probe.attestation.isolatedWorkDir) && !existsSync(timeoutRun.attestation.isolatedWorkDir)
  };
  const passed = Object.values(checks).every(Boolean);
  const record = {
    kind: "windows-appcontainer-worker-isolation",
    status: passed ? "passed" : "failed",
    createdAt: new Date().toISOString(),
    sandboxHost: { path: path.relative(root, doctor.path!).replaceAll("\\", "/"), sha256: sha256(doctor.path!) },
    probe: {
      exitCode: probe.exitCode,
      result: probeResult,
      insideText,
      outsideWriteExists: existsSync(outsideWrite),
      connectionsObserved: connectionCountAfterProbe,
      attestation: probe.attestation,
      stdout: probe.stdout.trim(),
      stderr: probe.stderr.trim()
    },
    timeoutProbe: {
      exitCode: timeoutRun.exitCode,
      timedOut: timeoutRun.timedOut,
      pids,
      parentAlive,
      childAlive,
      durationMs: timeoutRun.durationMs,
      attestation: timeoutRun.attestation
    },
    checks,
    limitations: [
      "This run proves the Windows AppContainer execution boundary and process-tree timeout cleanup.",
      "It is not evidence that a generated game is fun, complete or free of design defects."
    ]
  };
  writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  process.stdout.write(`${evidencePath}\n`);
  if (!passed) {
    process.stderr.write(`${JSON.stringify(checks, null, 2)}\n`);
    process.exitCode = 1;
  }
} catch (error) {
  const record = {
    kind: "windows-appcontainer-worker-isolation",
    status: "failed",
    createdAt: new Date().toISOString(),
    error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)
  };
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  process.stderr.write(`${record.error}\n`);
  process.exitCode = 1;
} finally {
  server.close();
  if (path.resolve(tempRoot).startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

function sha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
