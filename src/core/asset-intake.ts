import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { GraphService } from "./graph.js";

export type AssetCandidate = {
  id: string;
  projectId: string;
  sha256: string;
  kind: "image" | "audio" | "unknown";
  originalName: string;
  rawPath: string;
  cleanedPath: string | null;
  bytes: number;
  metadata: Record<string, unknown>;
  status: "pending_human" | "accepted" | "rejected";
  source: string;
  license: string;
  aiGenerated: boolean | null;
  role: string;
  reason: string;
  createdAt: string;
  updatedAt: string;
};

type CandidateRow = {
  id: string;
  project_id: string;
  sha256: string;
  kind: AssetCandidate["kind"];
  original_name: string;
  raw_path: string;
  cleaned_path: string | null;
  bytes: number;
  metadata_json: string;
  status: AssetCandidate["status"];
  source: string;
  license: string;
  ai_generated: number | null;
  role: string;
  reason: string;
  created_at: string;
  updated_at: string;
};

type CleanResult =
  | { ok: true; kind: "image" | "audio"; extension: "png" | "wav"; cleaned: Buffer; metadata: Record<string, unknown> }
  | { ok: false; kind: "image" | "audio" | "unknown"; reason: string };

let crcTable: Uint32Array | null = null;

function crc32(buffer: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function cleanPng(buffer: Buffer): CleanResult {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(signature)) {
    return { ok: false, kind: "image", reason: "PNG 签名无效或文件过短。" };
  }
  if (buffer.length > 25 * 1024 * 1024) return { ok: false, kind: "image", reason: "PNG 超过 25 MiB 上限。" };
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let sawIdat = false;
  let completed = false;
  let chunkCount = 0;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (length > buffer.length || end > buffer.length) return { ok: false, kind: "image", reason: "PNG chunk 越界。" };
    const typeBuffer = buffer.subarray(offset + 4, offset + 8);
    const type = typeBuffer.toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buffer.readUInt32BE(offset + 8 + length);
    if (crc32(Buffer.concat([typeBuffer, data])) !== expectedCrc) return { ok: false, kind: "image", reason: `PNG CRC 无效：${type}` };
    chunkCount += 1;
    if (chunkCount === 1 && type !== "IHDR") return { ok: false, kind: "image", reason: "PNG 首个 chunk 不是 IHDR。" };
    if (type === "IHDR") {
      if (length !== 13 || width !== 0) return { ok: false, kind: "image", reason: "PNG IHDR 非法或重复。" };
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
      if (width < 16 || height < 16 || width > 8192 || height > 8192 || width * height > 16_777_216) {
        return { ok: false, kind: "image", reason: `PNG 尺寸不在 16×16 到 8192×8192/16.7M 像素范围内：${width}×${height}。` };
      }
      if (![0, 2, 3, 4, 6].includes(colorType)) return { ok: false, kind: "image", reason: "PNG 颜色类型无效。" };
    } else if (type === "IDAT") {
      sawIdat = true;
    } else if (type === "IEND") {
      if (length !== 0 || !sawIdat) return { ok: false, kind: "image", reason: "PNG IEND 非法或缺少 IDAT。" };
      completed = true;
      offset = end;
      break;
    } else if (!/^[A-Za-z]{4}$/.test(type)) {
      return { ok: false, kind: "image", reason: "PNG chunk 类型非法。" };
    }
    offset = end;
  }
  if (!completed) return { ok: false, kind: "image", reason: "PNG 缺少 IEND。" };
  return {
    ok: true,
    kind: "image",
    extension: "png",
    cleaned: Buffer.from(buffer.subarray(0, offset)),
    metadata: {
      width,
      height,
      colorType,
      alphaPossible: colorType === 4 || colorType === 6,
      strippedTrailingBytes: buffer.length - offset,
      chunks: chunkCount
    }
  };
}

function cleanWav(buffer: Buffer): CleanResult {
  if (buffer.length < 44 || buffer.subarray(0, 4).toString("ascii") !== "RIFF" || buffer.subarray(8, 12).toString("ascii") !== "WAVE") {
    return { ok: false, kind: "audio", reason: "WAV RIFF/WAVE 头无效。" };
  }
  if (buffer.length > 100 * 1024 * 1024) return { ok: false, kind: "audio", reason: "WAV 超过 100 MiB 上限。" };
  let offset = 12;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let pcm: Buffer | null = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.subarray(offset, offset + 4).toString("ascii");
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > buffer.length) return { ok: false, kind: "audio", reason: `WAV chunk 越界：${id}` };
    if (id === "fmt ") {
      if (size < 16 || buffer.readUInt16LE(start) !== 1) return { ok: false, kind: "audio", reason: "只接受未压缩 PCM WAV。" };
      channels = buffer.readUInt16LE(start + 2);
      sampleRate = buffer.readUInt32LE(start + 4);
      byteRate = buffer.readUInt32LE(start + 8);
      blockAlign = buffer.readUInt16LE(start + 12);
      const bits = buffer.readUInt16LE(start + 14);
      if (channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 96000 || bits !== 16 || blockAlign !== channels * 2) {
        return { ok: false, kind: "audio", reason: "只接受 8–96kHz、1–2 声道、16-bit PCM WAV。" };
      }
    } else if (id === "data") {
      pcm = buffer.subarray(start, end);
    }
    offset = end + (size % 2);
  }
  if (!pcm || !channels) return { ok: false, kind: "audio", reason: "WAV 缺少 fmt 或 data。" };
  if (pcm.length % blockAlign !== 0) return { ok: false, kind: "audio", reason: "WAV 样本长度未按 frame 对齐。" };
  const frames = pcm.length / blockAlign;
  const duration = frames / sampleRate;
  if (duration < 0.03 || duration > 180) return { ok: false, kind: "audio", reason: `WAV 时长不在 0.03–180 秒范围内：${duration.toFixed(3)}s。` };
  const maxFrames = sampleRate * 180;
  if (frames > maxFrames) return { ok: false, kind: "audio", reason: "WAV 超过 180 秒清理上限。" };
  const samples = new Int16Array(frames * channels);
  for (let index = 0; index < samples.length; index += 1) samples[index] = pcm.readInt16LE(index * 2);
  const silent = (frame: number) => {
    for (let channel = 0; channel < channels; channel += 1) if (Math.abs(samples[frame * channels + channel]) > 32) return false;
    return true;
  };
  let first = 0;
  while (first < frames && silent(first)) first += 1;
  if (first === frames) return { ok: false, kind: "audio", reason: "WAV 全为静音，已拒绝。" };
  let last = frames - 1;
  while (last > first && silent(last)) last -= 1;
  const keptFrames = last - first + 1;
  let peak = 0;
  for (let frame = first; frame <= last; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) peak = Math.max(peak, Math.abs(samples[frame * channels + channel]));
  }
  const gain = peak > 0 ? Math.min(4, 0.95 * 32767 / peak) : 1;
  const output = Buffer.alloc(44 + keptFrames * blockAlign);
  output.write("RIFF", 0, "ascii");
  output.writeUInt32LE(36 + keptFrames * blockAlign, 4);
  output.write("WAVEfmt ", 8, "ascii");
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(channels, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(byteRate, 28);
  output.writeUInt16LE(blockAlign, 32);
  output.writeUInt16LE(16, 34);
  output.write("data", 36, "ascii");
  output.writeUInt32LE(keptFrames * blockAlign, 40);
  let write = 44;
  for (let frame = first; frame <= last; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const value = Math.max(-32768, Math.min(32767, Math.round(samples[frame * channels + channel] * gain)));
      output.writeInt16LE(value, write);
      write += 2;
    }
  }
  return {
    ok: true,
    kind: "audio",
    extension: "wav",
    cleaned: output,
    metadata: {
      channels,
      sampleRate,
      sourceFrames: frames,
      frames: keptFrames,
      durationSeconds: Number((keptFrames / sampleRate).toFixed(4)),
      trimmedLeadingFrames: first,
      trimmedTrailingFrames: frames - 1 - last,
      peakBefore: peak,
      normalizedPeak: Math.round(peak * gain)
    }
  };
}

function mapCandidate(row: CandidateRow): AssetCandidate {
  return {
    id: row.id,
    projectId: row.project_id,
    sha256: row.sha256,
    kind: row.kind,
    originalName: row.original_name,
    rawPath: row.raw_path,
    cleanedPath: row.cleaned_path,
    bytes: Number(row.bytes),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    status: row.status,
    source: row.source,
    license: row.license,
    aiGenerated: row.ai_generated === null ? null : Boolean(row.ai_generated),
    role: row.role,
    reason: row.reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export class AssetIntakeService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService
  ) {}

  list(projectId: string): AssetCandidate[] {
    return (
      this.database.db
        .prepare("SELECT * FROM asset_candidates WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
        .all(projectId) as CandidateRow[]
    ).map(mapCandidate);
  }

  cleanedFile(projectId: string, candidateId: string): string | null {
    const project = this.graph.getProject(projectId);
    const candidate = this.list(projectId).find((item) => item.id === candidateId);
    if (!project.workspacePath || !candidate?.cleanedPath) return null;
    const root = path.resolve(project.workspacePath);
    const target = path.resolve(root, candidate.cleanedPath);
    const relative = path.relative(root, target);
    if (relative.startsWith("..") || path.isAbsolute(relative) || !existsSync(target)) return null;
    return target;
  }

  scanInbox(projectId: string): { scanned: number; added: number; duplicates: number; candidates: AssetCandidate[] } {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    if (!project.workspacePath) throw new Error("项目缺少工作目录。");
    const inbox = path.join(project.workspacePath, "assets", "inbox");
    mkdirSync(inbox, { recursive: true });
    const files = readdirSync(inbox, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(inbox, entry.name));
    let added = 0;
    let duplicates = 0;
    for (const file of files) {
      const raw = readFileSync(file);
      const digest = sha256(raw);
      const existing = this.database.db.prepare("SELECT id FROM asset_candidates WHERE project_id = ? AND sha256 = ?").get(projectId, digest);
      if (existing) {
        duplicates += 1;
        continue;
      }
      const id = `asset_${digest.slice(0, 12)}`;
      const extension = path.extname(file).toLowerCase();
      const cleaned = extension === ".png" ? cleanPng(raw) : extension === ".wav" ? cleanWav(raw) : { ok: false, kind: "unknown", reason: `不支持的收件格式 ${extension || "(无扩展名)"}；当前确定性清理只接受 PNG 与 PCM WAV。` } as CleanResult;
      const now = nowIso();
      let cleanedRelative: string | null = null;
      let storedBytes = raw.length;
      if (cleaned.ok) {
        const candidateDir = path.join(project.workspacePath, "production", "assets", "candidates", id);
        mkdirSync(candidateDir, { recursive: true });
        const target = path.join(candidateDir, `cleaned.${cleaned.extension}`);
        const temporary = `${target}.${process.pid}.tmp`;
        writeFileSync(temporary, cleaned.cleaned);
        renameSync(temporary, target);
        cleanedRelative = path.relative(project.workspacePath, target).replaceAll("\\", "/");
        storedBytes = statSync(target).size;
      }
      const rawRelative = path.relative(project.workspacePath, file).replaceAll("\\", "/");
      this.database.db
        .prepare(
          `INSERT INTO asset_candidates(
             id,project_id,sha256,kind,original_name,raw_path,cleaned_path,bytes,metadata_json,status,source,license,
             ai_generated,role,reason,created_at,updated_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?, '', '', NULL, '', ?, ?, ?)`
        )
        .run(
          id,
          projectId,
          digest,
          cleaned.kind,
          path.basename(file),
          rawRelative,
          cleanedRelative,
          storedBytes,
          JSON.stringify(cleaned.ok ? cleaned.metadata : { rawBytes: raw.length }),
          cleaned.ok ? "pending_human" : "rejected",
          cleaned.ok ? "" : cleaned.reason,
          now,
          now
        );
      added += 1;
    }
    this.graph.appendAudit(
      projectId,
      project.revision,
      "Verifier AI",
      "assets.inbox.scan",
      `scan_${Date.now()}`,
      { scanned: files.length, added, duplicates },
      nowIso()
    );
    return { scanned: files.length, added, duplicates, candidates: this.list(projectId) };
  }

  decide(
    projectId: string,
    candidateId: string,
    input:
      | { decision: "accept"; role: string; source: string; license: string; aiGenerated: boolean }
      | { decision: "reject"; reason: string }
  ): AssetCandidate {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const existing = this.list(projectId).find((item) => item.id === candidateId);
    if (!existing) throw new Error("未知素材候选。");
    if (existing.status === "rejected" && !existing.cleanedPath) throw new Error("技术校验已拒绝的素材不能由人工放行。");
    const now = nowIso();
    if (input.decision === "reject") {
      const reason = input.reason.trim();
      if (!reason) throw new Error("拒绝素材必须写明理由。");
      this.database.db.prepare("UPDATE asset_candidates SET status = 'rejected', reason = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(reason, now, projectId, candidateId);
    } else {
      const role = input.role.trim();
      const source = input.source.trim();
      const license = input.license.trim();
      if (!role || !source || !license) throw new Error("接受素材前必须填写用途、来源与授权。");
      if (typeof input.aiGenerated !== "boolean") throw new Error("必须明确标记是否 AI 生成。");
      this.database.db
        .prepare(
          `UPDATE asset_candidates SET status = 'accepted', role = ?, source = ?, license = ?, ai_generated = ?, reason = '', updated_at = ?
           WHERE project_id = ? AND id = ?`
        )
        .run(role, source, license, input.aiGenerated ? 1 : 0, now, projectId, candidateId);
    }
    this.graph.appendAudit(projectId, project.revision, "User via Asset Intake", `assets.candidate.${input.decision}`, candidateId, input, now);
    return this.list(projectId).find((item) => item.id === candidateId)!;
  }
}
