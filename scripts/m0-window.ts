import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../src/adapters/godot.js";

const root = process.cwd();
const doctor = new GodotAdapter().doctor();
if (!doctor.available || !doctor.path) throw new Error(doctor.detail);

const outputRoot = path.join(root, "m0-evidence", "window-spike");
rmSync(outputRoot, { recursive: true, force: true });
const movieDir = path.join(outputRoot, "movie");
const realtimeDir = path.join(outputRoot, "realtime");
mkdirSync(movieDir, { recursive: true });
mkdirSync(realtimeDir, { recursive: true });
const fixture = path.join(root, "fixtures", "godot-smoke");
const recordingPath = path.join(movieDir, "recording.avi");
const forward = (value: string) => value.replaceAll("\\", "/");

const movieRun = runGodot([
  "--path",
  fixture,
  "--write-movie",
  recordingPath,
  "--fixed-fps",
  "30",
  "--",
  `--m0-capture-dir=${forward(movieDir)}`
]);
const realtimeRun = runGodot([
  "--path",
  fixture,
  "--max-fps",
  "60",
  "--",
  `--m0-capture-dir=${forward(realtimeDir)}`
]);
const movieOutput = combined(movieRun);
const realtimeOutput = combined(realtimeRun);
const movieReady = parseReady(movieOutput);
const realtimeReady = parseReady(realtimeOutput);
const save = readJson(path.join(realtimeDir, "save.json"));
const performance = readJson(path.join(realtimeDir, "performance.json"));
const screenshotPath = path.join(realtimeDir, "window.png");
const screenshotBytes = existsSync(screenshotPath) ? readFileSync(screenshotPath) : Buffer.alloc(0);
const screenshotIsPng =
  screenshotBytes.length > 1000 && screenshotBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
const movieMarker =
  movieOutput.includes("Movie Maker mode enabled") &&
  movieOutput.includes("Done recording movie") &&
  /60 frames at 30 FPS/.test(movieOutput);
const probe = existsSync(recordingPath) ? probeMovie(recordingPath) : { ok: false, error: "recording.avi missing" };
const recordingBytes = existsSync(recordingPath) ? statSync(recordingPath).size : 0;
const performanceOk =
  typeof performance?.avgFrameUsec === "number" &&
  performance.avgFrameUsec > 0 &&
  typeof performance?.p95FrameUsec === "number" &&
  performance.p95FrameUsec >= performance.avgFrameUsec;
const passed =
  movieRun.status === 0 &&
  realtimeRun.status === 0 &&
  movieMarker &&
  probe.ok &&
  recordingBytes > 50_000 &&
  movieOutput.includes("FOUNDRY_WINDOW_PASS") &&
  realtimeOutput.includes("FOUNDRY_WINDOW_INPUT_OK") &&
  realtimeOutput.includes("FOUNDRY_WINDOW_SAVE_OK") &&
  realtimeOutput.includes("FOUNDRY_WINDOW_PASS") &&
  Boolean(movieReady && realtimeReady && movieReady.display.toLowerCase() !== "headless") &&
  movieReady?.renderer === "gl_compatibility" &&
  screenshotIsPng &&
  save?.inputSeen === true &&
  save?.playerX === 240 &&
  performanceOk;

const record = {
  kind: "real-window-scripted-input",
  status: passed ? "passed" : "failed",
  createdAt: new Date().toISOString(),
  enginePath: doctor.path,
  engineVersion: doctor.version,
  engineSha256: sha256(doctor.path),
  fixtureInputs: Object.fromEntries(
    ["project.godot", "main.tscn", "main.gd"].map((name) => [name, sha256(path.join(fixture, name))])
  ),
  movie: {
    exitCode: movieRun.status,
    display: movieReady?.display ?? null,
    renderer: movieReady?.renderer ?? null,
    recording: artifact(recordingPath),
    ffprobe: probe.data ?? null,
    stdout: movieOutput
  },
  realtime: {
    exitCode: realtimeRun.status,
    display: realtimeReady?.display ?? null,
    renderer: realtimeReady?.renderer ?? null,
    screenshot: artifact(screenshotPath),
    save,
    performance,
    stdout: realtimeOutput
  },
  checks: {
    movieMarker,
    probeOk: probe.ok,
    screenshotIsPng,
    scriptedInputChangedState: save?.inputSeen === true && save?.playerX === 240,
    performanceOk
  },
  limitations: [
    "The AVI is rendered by Godot Movie Maker under the real Windows GL Compatibility renderer.",
    "Realtime performance is measured in a separate interactive-window run; it is toolchain evidence, not evidence that a game is fun."
  ]
};
const evidencePath = path.join(root, "m0-evidence", "window.json");
writeFileSync(evidencePath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
process.stdout.write(`${evidencePath}\n`);
if (!passed) {
  process.stderr.write(`${JSON.stringify(record.checks)}\n${realRunDiagnostic(probe, save, performance)}\n`);
  process.exitCode = 1;
}

function runGodot(args: string[]) {
  return spawnSync(doctor.path!, args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 90_000
  });
}

function combined(result: ReturnType<typeof runGodot>): string {
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
}

function parseReady(output: string): { display: string; renderer: string } | null {
  const match = /FOUNDRY_WINDOW_READY display=([^\s]+) renderer=([^\s]+) size=/.exec(output);
  return match ? { display: match[1], renderer: match[2] } : null;
}

function sha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function artifact(filePath: string): { path: string; bytes: number; sha256: string } | null {
  if (!existsSync(filePath)) return null;
  return {
    path: path.relative(root, filePath).replaceAll("\\", "/"),
    bytes: statSync(filePath).size,
    sha256: sha256(filePath)
  };
}

function readJson<T = Record<string, any>>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function probeMovie(filePath: string): { ok: boolean; data?: unknown; error?: string } {
  const result = spawnSync(
    process.env.FOUNDRY_FFPROBE_BIN ?? "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames",
      "-of",
      "json",
      filePath
    ],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 }
  );
  if (result.status !== 0) return { ok: false, error: `${result.error?.message ?? ""} ${result.stderr ?? ""}`.trim() };
  try {
    const data = JSON.parse(result.stdout) as {
      format?: { duration?: string; size?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number; r_frame_rate?: string; nb_frames?: string }>;
    };
    const video = data.streams?.find((stream) => stream.codec_type === "video");
    const ok =
      video?.width === 640 &&
      video?.height === 360 &&
      video?.r_frame_rate === "30/1" &&
      video?.nb_frames === "60" &&
      Number(data.format?.duration) >= 1.9;
    return ok ? { ok: true, data } : { ok: false, data, error: "unexpected movie dimensions, frame count or duration" };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function realRunDiagnostic(probeResult: ReturnType<typeof probeMovie>, saveValue: unknown, performanceValue: unknown): string {
  return JSON.stringify({ probe: probeResult.error ?? probeResult.ok, save: saveValue, performance: performanceValue });
}
