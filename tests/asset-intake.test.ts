import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { createFoundry } from "../src/core/foundry.js";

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

function chunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function png16(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0);
  ihdr.writeUInt32BE(16, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(16 * (1 + 16 * 4));
  for (let row = 0; row < 16; row += 1) {
    const offset = row * (1 + 16 * 4);
    raw[offset] = 0;
    for (let column = 0; column < 16; column += 1) {
      const pixel = offset + 1 + column * 4;
      raw[pixel] = 240;
      raw[pixel + 1] = 120;
      raw[pixel + 2] = 80;
      raw[pixel + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function wav(frameSamples: Int16Array, sampleRate = 8000): Buffer {
  const data = Buffer.alloc(frameSamples.length * 2);
  frameSamples.forEach((sample, index) => data.writeInt16LE(sample, index * 2));
  const output = Buffer.alloc(44 + data.length);
  output.write("RIFF", 0, "ascii");
  output.writeUInt32LE(36 + data.length, 4);
  output.write("WAVEfmt ", 8, "ascii");
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(1, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(sampleRate * 2, 28);
  output.writeUInt16LE(2, 32);
  output.writeUInt16LE(16, 34);
  output.write("data", 36, "ascii");
  output.writeUInt32LE(data.length, 40);
  data.copy(output, 44);
  return output;
}

test("AI asset inbox isolates technical screening from human aesthetic and rights decisions", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-assets-"));
  const runtime = createFoundry(root, { seed: false });
  try {
    const project = runtime.graph.createProject("AI 素材验收", undefined, { description: "外部 AI 素材收件" });
    const inbox = path.join(project.workspacePath!, "assets", "inbox");
    mkdirSync(inbox, { recursive: true });
    const validPng = png16();
    const rawPng = Buffer.concat([validPng, Buffer.from("TRAILING-PAYLOAD")]);
    writeFileSync(path.join(inbox, "hero.png"), rawPng);
    writeFileSync(path.join(inbox, "hero-copy.png"), rawPng);
    const badPng = Buffer.from(validPng);
    badPng[20] ^= 1;
    writeFileSync(path.join(inbox, "corrupt.png"), badPng);

    const tones = new Int16Array(550);
    for (let index = 100; index < 500; index += 1) tones[index] = Math.round(Math.sin((index - 100) * 0.09 + 0.5) * 12000);
    writeFileSync(path.join(inbox, "hit.wav"), wav(tones));
    writeFileSync(path.join(inbox, "silent.wav"), wav(new Int16Array(400)));
    writeFileSync(path.join(inbox, "unsupported.mp3"), Buffer.from("ID3not-really-audio"));

    const first = runtime.assets.scanInbox(project.id);
    assert.equal(first.scanned, 6);
    assert.equal(first.added, 5);
    assert.equal(first.duplicates, 1);
    const again = runtime.assets.scanInbox(project.id);
    assert.equal(again.added, 0);
    assert.equal(again.duplicates, 6);
    const byName = new Map(first.candidates.map((item) => [item.originalName, item]));
    const hero = (byName.get("hero.png") ?? byName.get("hero-copy.png"))!;
    assert.equal(hero.status, "pending_human");
    assert.equal(hero.kind, "image");
    assert.equal(hero.metadata.width, 16);
    assert.equal(hero.metadata.alphaPossible, true);
    assert.equal(hero.metadata.strippedTrailingBytes, Buffer.byteLength("TRAILING-PAYLOAD"));
    const cleaned = readFileSync(runtime.assets.cleanedFile(project.id, hero.id)!);
    assert.equal(cleaned.equals(validPng), true);
    assert.equal(hero.sha256, createHash("sha256").update(rawPng).digest("hex"));
    assert.equal(byName.get("corrupt.png")!.status, "rejected");
    assert.match(byName.get("corrupt.png")!.reason, /CRC/);
    assert.equal(byName.get("silent.wav")!.status, "rejected");
    assert.match(byName.get("silent.wav")!.reason, /静音/);
    assert.equal(byName.get("unsupported.mp3")!.status, "rejected");
    const hit = byName.get("hit.wav")!;
    assert.equal(hit.status, "pending_human");
    assert.equal(hit.kind, "audio");
    assert.equal(hit.metadata.trimmedLeadingFrames, 100);
    assert.equal(hit.metadata.trimmedTrailingFrames, 50);
    assert.equal(hit.metadata.frames, 400);
    assert.ok(Number(hit.metadata.normalizedPeak) > 30000);
    assert.ok(existsSync(runtime.assets.cleanedFile(project.id, hit.id)!));

    assert.throws(() => runtime.assets.decide(project.id, hero.id, { decision: "accept", role: "", source: "", license: "", aiGenerated: true }), /用途、来源与授权/);
    const accepted = runtime.assets.decide(project.id, hero.id, {
      decision: "accept",
      role: "玩家角色立绘",
      source: "External AI tool / model recorded by user",
      license: "项目自有；人工验收",
      aiGenerated: true
    });
    assert.equal(accepted.status, "accepted");
    assert.equal(accepted.aiGenerated, true);
    assert.equal(accepted.role, "玩家角色立绘");
    const rejected = runtime.assets.decide(project.id, hit.id, { decision: "reject", reason: "音色不符合角色气质。" });
    assert.equal(rejected.status, "rejected");
    assert.match(rejected.reason, /音色/);
    assert.throws(() => runtime.assets.decide(project.id, byName.get("corrupt.png")!.id, { decision: "accept", role: "x", source: "x", license: "x", aiGenerated: true }), /技术校验已拒绝/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("external AI asset provider adapter runs in a run directory and routes outputs through the same screening", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-asset-provider-"));
  const runtime = createFoundry(root, { seed: false });
  const script = path.join(root, "mock-provider.cjs");
  const pngBase64 = png16().toString("base64");
  writeFileSync(
    script,
    `const fs=require("node:fs");let raw="";process.stdin.on("data",c=>raw+=c);process.stdin.on("end",()=>{const request=JSON.parse(raw);if(request.schema!=="foundry.asset-provider.request.v1")process.exit(9);const image=Buffer.from("${pngBase64}","base64");for(let i=1;i<=request.count;i++)fs.writeFileSync("candidate-"+i+".png",image);fs.writeFileSync("provider-metadata.json",JSON.stringify({provider:"mock-local",model:"fixture-v1",prompt:request.prompt}));console.log("generated "+request.count);});`,
    "utf8"
  );
  const previousBin = process.env.FOUNDRY_ASSET_PROVIDER_BIN;
  const previousArgs = process.env.FOUNDRY_ASSET_PROVIDER_ARGS_JSON;
  try {
    const project = runtime.graph.createProject("Provider 素材生成", undefined, { description: "验证外部 Provider 协议" });
    assert.equal(runtime.assetProvider.doctor().configured, false);
    await assert.rejects(() => runtime.assetProvider.generate(project.id, { prompt: "火属性史莱姆图标", kind: "image", count: 2 }), /未配置/);
    process.env.FOUNDRY_ASSET_PROVIDER_BIN = process.execPath;
    process.env.FOUNDRY_ASSET_PROVIDER_ARGS_JSON = JSON.stringify([script]);
    assert.equal(runtime.assetProvider.doctor().configured, true);
    const generated = await runtime.assetProvider.generate(project.id, { prompt: "火属性史莱姆图标", kind: "image", count: 2 });
    assert.equal(generated.added, 1);
    assert.equal(generated.duplicates, 1);
    assert.equal(generated.candidates.length, 1);
    assert.ok(generated.candidates.every((item) => item.status === "pending_human" && item.kind === "image"));
    const runsRoot = path.join(project.workspacePath!, "assets", "generated", "runs");
    const runDirs = readdirSync(runsRoot);
    assert.equal(runDirs.length, 1);
    assert.equal(existsSync(path.join(runsRoot, runDirs[0], "provider-metadata.json")), true);
    assert.equal(existsSync(path.join(runsRoot, runDirs[0], "candidate-1.png")), true);
    const audit = runtime.graph.getAudit(project.id, 20).find((item) => item.command === "assets.provider.generate");
    assert.ok(audit);
    const auditPayload = JSON.parse((audit as { payload_json: string }).payload_json) as { added: number; count: number };
    assert.equal(auditPayload.added, 1);
    assert.equal(auditPayload.count, 2);
  } finally {
    if (previousBin === undefined) delete process.env.FOUNDRY_ASSET_PROVIDER_BIN;
    else process.env.FOUNDRY_ASSET_PROVIDER_BIN = previousBin;
    if (previousArgs === undefined) delete process.env.FOUNDRY_ASSET_PROVIDER_ARGS_JSON;
    else process.env.FOUNDRY_ASSET_PROVIDER_ARGS_JSON = previousArgs;
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("accepted image and audio assets enter the immutable Godot build and are imported by independent verification", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-asset-build-"));
  const runtime = createFoundry(root, { seed: false });
  try {
    const project = runtime.graph.createProject("AI 素材进入构建", undefined, { description: "验证清理后的二进制素材进入可玩构建" });
    runtime.graph.applyPatch(project.id, {
      id: "patch_asset_build",
      baseRevision: 1,
      title: "建立素材集成目标",
      rationale: "验证已接受素材进入 Godot 构建。",
      confidence: 0.8,
      assumptions: [],
      operations: [{ kind: "add_node", node: { id: "mechanic:asset", type: "mechanic", title: "素材集成", subtitle: "机制", data: { playerVerb: "装载", tension: "来源与质量", feedback: "画面与声音" } } }]
    });
    runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
    runtime.production.startAlpha(project.id);
    const inbox = path.join(project.workspacePath!, "assets", "inbox");
    mkdirSync(inbox, { recursive: true });
    writeFileSync(path.join(inbox, "accepted-hero.png"), Buffer.concat([png16(), Buffer.from("junk")]));
    const tone = new Int16Array(2400);
    for (let index = 200; index < 2000; index += 1) tone[index] = Math.round(Math.sin((index - 200) * 0.08 + 0.4) * 10000);
    writeFileSync(path.join(inbox, "accepted-hit.wav"), wav(tone));
    const scanned = runtime.assets.scanInbox(project.id);
    const image = scanned.candidates.find((item) => item.originalName === "accepted-hero.png")!;
    const audio = scanned.candidates.find((item) => item.originalName === "accepted-hit.wav")!;
    runtime.assets.decide(project.id, image.id, { decision: "accept", role: "玩家角色", source: "外部 AI 图像工具", license: "项目自有；已人工接受", aiGenerated: true });
    runtime.assets.decide(project.id, audio.id, { decision: "accept", role: "命中音效", source: "外部 AI 音频工具", license: "项目自有；已人工接受", aiGenerated: true });
    const state = await runtime.production.runWorkOrder(project.id, { goal: "把已接受角色图和命中音效装入 Alpha 构建" });
    const order = state.workOrders[0];
    assert.equal(order.status, "integrated");
    const build = state.builds[0];
    assert.ok(build);
    const imageTarget = path.join(build.directory, "game", "assets", `${image.id}.png`);
    const audioTarget = path.join(build.directory, "game", "assets", `${audio.id}.wav`);
    assert.ok(existsSync(imageTarget));
    assert.ok(existsSync(audioTarget));
    assert.equal(readFileSync(imageTarget).equals(readFileSync(runtime.assets.cleanedFile(project.id, image.id)!)), true);
    assert.equal(readFileSync(audioTarget).equals(readFileSync(runtime.assets.cleanedFile(project.id, audio.id)!)), true);
    const mainGd = readFileSync(path.join(build.directory, "game", "main.gd"), "utf8");
    assert.match(mainGd, new RegExp(`res://assets/${image.id}\\.png`));
    assert.match(mainGd, new RegExp(`res://assets/${audio.id}\\.wav`));
    const manifest = JSON.parse(readFileSync(path.join(build.directory, "MANIFEST.json"), "utf8")) as {
      files: Array<{ path: string; bytes: number }>;
      verifier: { verified: boolean; godot: { exitCode: number; assetImport: { exitCode: number } } };
    };
    assert.ok(manifest.files.some((file) => file.path === `game/assets/${image.id}.png` && file.bytes > 0));
    assert.ok(manifest.files.some((file) => file.path === `game/assets/${audio.id}.wav` && file.bytes > 0));
    assert.equal(manifest.verifier.verified, true);
    assert.equal(manifest.verifier.godot.exitCode, 0);
    assert.equal(manifest.verifier.godot.assetImport.exitCode, 0);
    assert.equal(existsSync(path.join(project.workspacePath!, "production", "verification", build.id)), false);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
