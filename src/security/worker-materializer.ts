import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertInside } from "./broker.js";
import { SandboxAttestation, WindowsAppContainerSandbox } from "./windows-sandbox.js";

export type MaterializedWorkerFile = { path: string; sha256: string; bytes: number };

export type WorkerMaterialization = {
  executionId: string;
  durationMs: number;
  attestation: SandboxAttestation;
  receiptSha256: string;
  files: MaterializedWorkerFile[];
};

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function listFiles(root: string, current = root): Array<{ relative: string; absolute: string }> {
  if (!existsSync(root)) return [];
  const files: Array<{ relative: string; absolute: string }> = [];
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(root, absolute));
    else if (entry.isFile()) files.push({ relative: path.relative(root, absolute).replaceAll("\\", "/"), absolute });
  }
  return files;
}

export async function materializeWorkerBundleInSandbox(input: {
  workspaceRoot: string;
  cwd: string;
  files: Array<{ path: string; content: string }>;
  timeoutMs?: number;
}): Promise<WorkerMaterialization> {
  const cwd = assertInside(input.workspaceRoot, input.cwd);
  const sandbox = new WindowsAppContainerSandbox(input.workspaceRoot);
  const doctor = sandbox.doctor();
  if (!doctor.available) throw new Error(`Worker 低权限 OS 沙箱不可用：${doctor.detail}`);
  const materializerPath = path.join(process.cwd(), "native", "sandbox", "worker-materializer.cjs");
  if (!existsSync(materializerPath)) throw new Error("Worker sandbox materializer is missing.");
  const materializer = readFileSync(materializerPath, "utf8");
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd, { recursive: true });
  writeFileSync(path.join(cwd, "worker-bundle.json"), JSON.stringify({ files: input.files }), "utf8");
  const run = await sandbox.run({
    command: process.execPath,
    args: [
      "-e",
      "eval(Buffer.from(process.argv[1],'base64').toString('utf8'))",
      Buffer.from(materializer, "utf8").toString("base64")
    ],
    cwd,
    allowedCommands: [process.execPath],
    timeoutMs: input.timeoutMs ?? 30_000,
    maxOutputBytes: 250_000
  });
  if (run.timedOut || run.exitCode !== 0) {
    throw new Error(
      `Worker 低权限沙箱执行失败（exit ${run.exitCode}${run.timedOut ? ", timeout" : ""}）：${`${run.stdout}\n${run.stderr}`.trim().slice(-800)}`
    );
  }
  const receiptPath = path.join(cwd, "worker-receipt.json");
  if (!existsSync(receiptPath)) throw new Error("Worker 沙箱没有产生可校验的 materialization receipt。");
  const receiptRaw = readFileSync(receiptPath);
  const receipt = JSON.parse(receiptRaw.toString("utf8")) as {
    schema?: string;
    status?: string;
    sandbox?: string;
    files?: MaterializedWorkerFile[];
  };
  const expected = input.files
    .map((file) => ({ path: file.path, sha256: sha256(file.content), bytes: Buffer.byteLength(file.content, "utf8") }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const receiptFiles = [...(receipt.files ?? [])].sort((a, b) => a.path.localeCompare(b.path));
  if (
    receipt.schema !== "foundry.worker-materialization.v1" ||
    receipt.status !== "materialized" ||
    receipt.sandbox !== "windows-appcontainer" ||
    JSON.stringify(receiptFiles) !== JSON.stringify(expected)
  ) {
    throw new Error("Worker 沙箱回执与批准的文件摘要不一致。");
  }
  for (const file of expected) {
    const absolute = path.join(cwd, ...file.path.split("/"));
    if (!existsSync(absolute) || statSync(absolute).size !== file.bytes || sha256(readFileSync(absolute)) !== file.sha256) {
      throw new Error(`Worker 沙箱产物摘要不匹配：${file.path}`);
    }
  }
  const allowed = new Set(["worker-bundle.json", "worker-receipt.json", ...expected.map((file) => file.path)]);
  const unexpected = listFiles(cwd)
    .map((file) => file.relative)
    .filter((relative) => !allowed.has(relative));
  if (unexpected.length) throw new Error(`Worker 沙箱产生未批准文件：${unexpected.join(", ")}`);
  return {
    executionId: run.executionId,
    durationMs: run.durationMs,
    attestation: run.attestation,
    receiptSha256: sha256(receiptRaw),
    files: expected
  };
}
