import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../adapters/godot.js";
import { CommandBroker } from "../security/broker.js";

export type StoreMediaArtifact = {
  path: string;
  sha256: string;
  bytes: number;
};

export type StoreMediaCandidate = {
  schema: "foundry.store-media.v1";
  status: "captured";
  projectId: string;
  buildId: string;
  buildSha256: string;
  capturedAt: string;
  engineVersion: string | null;
  enginePath: string;
  engineSha256: string;
  screenshot: StoreMediaArtifact & { width: number; height: number; framesCaptured: number };
  video: StoreMediaArtifact & { frames: number; fps: number; durationSeconds: number; width: number | null; height: number | null };
  manifestPath: string;
  manifestSha256: string;
  humanReview: "pending";
};

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function sha256File(filePath: string): string {
  return sha256(readFileSync(filePath));
}

function pngInfo(filePath: string): { width: number; height: number } | null {
  const buffer = readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function aviInfo(filePath: string): { width: number | null; height: number | null } | null {
  if (!existsSync(filePath)) return null;
  const buffer = readFileSync(filePath);
  if (buffer.length < 64 || buffer.subarray(0, 4).toString("ascii") !== "RIFF" || buffer.subarray(8, 12).toString("ascii") !== "AVI ") {
    return null;
  }
  const text = buffer.toString("latin1");
  const match = /strf[\s\S]{0,64}?\x28\x00\x00\x00[\s\S]{4}?([\x00-\xff]{2})([\x00-\xff]{2})/.exec(text);
  if (!match) return { width: null, height: null };
  return { width: match[1].charCodeAt(0) | (match[1].charCodeAt(1) << 8), height: match[2].charCodeAt(0) | (match[2].charCodeAt(1) << 8) };
}

function outputTail(stdout: string, stderr: string): { stdout: string; stderr: string } {
  return { stdout: stdout.trim().slice(-4000), stderr: stderr.trim().slice(-2000) };
}

export async function captureStoreMedia(input: {
  workspaceRoot: string;
  projectId: string;
  build: { id: string; artifactSha256: string; directory: string };
  godot: GodotAdapter;
}): Promise<StoreMediaCandidate> {
  const doctor = input.godot.doctor();
  if (!doctor.available || !doctor.path || !doctor.matchesPin) {
    throw new Error(`商店画面采集需要锁定的 Godot 4.7.2：${doctor.detail}`);
  }
  const gameDir = path.join(input.build.directory, "game");
  if (!existsSync(path.join(gameDir, "project.godot"))) throw new Error("Alpha 当前构建缺少 game/project.godot，无法采集真实画面。");
  const mediaRoot = path.join(input.workspaceRoot, "production", "media", input.build.id);
  rmSync(mediaRoot, { recursive: true, force: true });
  const screensDir = path.join(mediaRoot, "screens");
  mkdirSync(screensDir, { recursive: true });
  const broker = new CommandBroker(input.workspaceRoot);
  const envAllowlist = ["PATH", "SystemRoot", "WINDIR", "PATHEXT", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP"];

  const pngTarget = path.join(screensDir, "frame.png");
  const pngRun = await broker.run({
    command: doctor.path,
    args: ["--path", gameDir, "--write-movie", pngTarget, "--fixed-fps", "30", "--quit-after", "3"],
    cwd: mediaRoot,
    allowedCommands: [doctor.path],
    envAllowlist,
    timeoutMs: 60_000,
    maxOutputBytes: 800_000
  });
  const pngOutput = `${pngRun.stdout}\n${pngRun.stderr}`;
  const pngFrames = /Done recording movie[\s\S]*?(\d+) frames at 30 FPS/.exec(pngOutput);
  const pngFiles = readdirSync(screensDir)
    .filter((name) => /^frame\d+\.png$/i.test(name))
    .sort();
  const chosenPngName = pngFiles.at(-1);
  const chosenPng = chosenPngName ? path.join(screensDir, chosenPngName) : null;
  const image = chosenPng ? pngInfo(chosenPng) : null;
  if (pngRun.timedOut || pngRun.exitCode !== 0 || !pngFrames || !chosenPng || !image || pngFrames[1] === "0") {
    throw new Error(`Godot 真实截图采集失败（exit ${pngRun.exitCode}）：${pngOutput.trim().slice(-800)}`);
  }

  const videoPath = path.join(mediaRoot, "recording.avi");
  const aviRun = await broker.run({
    command: doctor.path,
    args: ["--path", gameDir, "--write-movie", videoPath, "--fixed-fps", "30", "--quit-after", "90"],
    cwd: mediaRoot,
    allowedCommands: [doctor.path],
    envAllowlist,
    timeoutMs: 90_000,
    maxOutputBytes: 800_000
  });
  const aviOutput = `${aviRun.stdout}\n${aviRun.stderr}`;
  const aviFrames = /Done recording movie[\s\S]*?(\d+) frames at 30 FPS/.exec(aviOutput);
  const frameCount = aviFrames ? Number(aviFrames[1]) : 0;
  const avi = existsSync(videoPath) ? aviInfo(videoPath) : null;
  const videoBytes = existsSync(videoPath) ? statSync(videoPath).size : 0;
  if (aviRun.timedOut || aviRun.exitCode !== 0 || !avi || frameCount < 30 || videoBytes < 50_000) {
    throw new Error(`Godot 真实视频采集失败（exit ${aviRun.exitCode}, frames ${frameCount}）：${aviOutput.trim().slice(-800)}`);
  }

  const pngBytes = readFileSync(chosenPng);
  const candidateBase = {
    schema: "foundry.store-media.v1" as const,
    status: "captured" as const,
    projectId: input.projectId,
    buildId: input.build.id,
    buildSha256: input.build.artifactSha256,
    capturedAt: new Date().toISOString(),
    engineVersion: doctor.version,
    enginePath: doctor.path,
    engineSha256: sha256File(doctor.path),
    screenshot: {
      path: path.relative(mediaRoot, chosenPng).replaceAll("\\", "/"),
      sha256: sha256(pngBytes),
      bytes: pngBytes.length,
      width: image.width,
      height: image.height,
      framesCaptured: Number(pngFrames[1])
    },
    video: {
      path: "recording.avi",
      sha256: sha256File(videoPath),
      bytes: videoBytes,
      frames: frameCount,
      fps: 30,
      durationSeconds: Number((frameCount / 30).toFixed(3)),
      width: avi.width,
      height: avi.height
    },
    captureRuns: {
      screenshot: { ...outputTail(pngRun.stdout, pngRun.stderr), exitCode: pngRun.exitCode, durationMs: pngRun.durationMs },
      video: { ...outputTail(aviRun.stdout, aviRun.stderr), exitCode: aviRun.exitCode, durationMs: aviRun.durationMs }
    },
    humanReview: "pending" as const
  };
  const manifestBody = { ...candidateBase, manifestPath: "STORE_MEDIA_MANIFEST.json", manifestSha256: "" };
  const withoutSelfHash = { ...manifestBody } as Partial<typeof manifestBody>;
  delete withoutSelfHash.manifestSha256;
  const manifestSha256 = sha256(Buffer.from(JSON.stringify(withoutSelfHash)));
  const manifest = { ...candidateBase, manifestPath: "STORE_MEDIA_MANIFEST.json", manifestSha256 };
  const manifestFile = path.join(mediaRoot, "STORE_MEDIA_MANIFEST.json");
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), "utf8");
  return manifest;
}

export function readStoreMediaCandidate(workspaceRoot: string, buildId: string): StoreMediaCandidate | null {
  const file = path.join(workspaceRoot, "production", "media", buildId, "STORE_MEDIA_MANIFEST.json");
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as StoreMediaCandidate;
    if (parsed.schema !== "foundry.store-media.v1" || parsed.status !== "captured") return null;
    const withoutSelfHash = { ...parsed } as Partial<StoreMediaCandidate>;
    delete withoutSelfHash.manifestSha256;
    if (sha256(Buffer.from(JSON.stringify(withoutSelfHash))) !== parsed.manifestSha256) return null;
    const mediaRoot = path.dirname(file);
    if (!existsSync(path.join(mediaRoot, parsed.screenshot.path)) || !existsSync(path.join(mediaRoot, parsed.video.path))) return null;
    if (sha256File(path.join(mediaRoot, parsed.screenshot.path)) !== parsed.screenshot.sha256) return null;
    if (sha256File(path.join(mediaRoot, parsed.video.path)) !== parsed.video.sha256) return null;
    return parsed;
  } catch {
    return null;
  }
}
