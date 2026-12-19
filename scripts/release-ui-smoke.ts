import { chromium } from "playwright-core";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import type { WelfareCategory } from "../src/core/beta.js";
import type { ReleaseToolkit } from "../src/core/release.js";
import { createFoundryServer } from "../src/server/app.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    return {
      summary: `Release UI Alpha for ${input.goal}`,
      files: [
        { path: "game/project.godot", content: `config_version=5\n\n[application]\n\nconfig/name="Release UI Smoke"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n` },
        { path: "game/main.tscn", content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ReleaseSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n` },
        { path: "game/main.gd", content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[release-ui] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n` }
      ],
      placeholders: []
    };
  }
};

class FakeReleaseToolkit implements ReleaseToolkit {
  channelVersion: string | null = null;
  doctor() {
    return {
      godot: { name: "Godot 4", available: true, path: "godot.exe", version: "4.7.2", source: "path" as const, exportTemplatesPresent: true, pinnedVersion: "4.7.2-stable", matchesPin: true, renderer: "gl_compatibility" as const, testFramework: "GdUnit4" as const, detail: "Windows 导出模板与 Godot 4.7.2 就绪。" },
      itch: { name: "itch.io / Butler", available: true, path: "butler.exe", version: "fake", source: "path" as const, channel: "windows" as const, visibility: "unlisted" as const, credentialsPresent: true, pagePrepared: true, dryRunOnly: false, detail: "Butler、凭据与 unlisted 页面就绪。" }
    };
  }
  async exportWindows(input: any) {
    const packageDir = path.join(input.outputRoot, "package");
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(path.join(packageDir, "ReleaseSmoke.exe"), `fake exe ${input.version}`, "utf8");
    writeFileSync(path.join(packageDir, "data.pck"), `fake pck ${input.version}`, "utf8");
    const archivePath = path.join(input.outputRoot, `ReleaseSmoke-${input.version}.zip`);
    writeFileSync(archivePath, `zip ${input.version}`, "utf8");
    return { ok: true, packageDir, archivePath, archiveSha256: createHash("sha256").update(readFileSync(archivePath)).digest("hex") };
  }
  async verifyPackage(input: any) { return { ok: existsSync(path.join(input.packageDir, "ReleaseSmoke.exe")) }; }
  async publish(input: any) { this.channelVersion = input.version; return { ok: true, externalVersion: input.version }; }
  async channelStatus() { return { exists: Boolean(this.channelVersion), version: this.channelVersion, artifactSha256: null }; }
  async rollback(input: any) { return this.publish({ version: input.version, packageDir: input.packageDir }); }
}

const welfareCategories: WelfareCategory[] = ["manipulative_monetization", "addiction", "privacy_consent", "fairness_culture", "accessibility", "dark_patterns"];
const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-release-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  const toolkit = new FakeReleaseToolkit();
  runtime = createFoundry(tempRoot, { seed: false, productionWorker: worker, releaseToolkit: toolkit });
  const project = runtime.graph.createProject("G5 发布界面验收", undefined, { description: "验证 GO、发布与回退" });
  runtime.graph.applyPatch(project.id, { id: "patch_release_ui", baseRevision: 1, title: "建立发布证据主体", rationale: "用于 G5 UI 验收。", confidence: 0.8, assumptions: [], operations: [{ kind: "add_node", node: { id: "mechanic:beta", type: "mechanic", title: "核心循环", subtitle: "机制", data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" } } }] });
  runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
  runtime.production.startAlpha(project.id);
  const produced = await runtime.production.runWorkOrder(project.id, { goal: "构建 G5 发布验收基线" });
  runtime.production.freezeAlpha(project.id);
  const buildId = produced.builds[0].id;
  runtime.beta.startBeta(project.id);
  let beta = runtime.beta.stateFor(project.id);
  for (const item of beta.tests) runtime.beta.updateTest(project.id, item.id, item.applicability === "required" ? { status: "passed", note: `Verified on ${buildId}` } : { status: "not_applicable", note: "当前离线单机构建不适用。" });
  for (const right of beta.rights) runtime.beta.updateAssetRight(project.id, right.id, { source: right.assetType === "ai" ? "Worker AI" : `项目自有 ${right.assetName}`, license: "项目自有", proofUri: `production/builds/${buildId}/MANIFEST.json`, aiGenerated: right.assetType === "ai", accepted: true });
  runtime.beta.prepareMaterials(project.id, { price: "$9.99", supportPath: "https://example.test/support" });
  for (const category of welfareCategories) runtime.beta.updateWelfare(project.id, category, "passed", "当前构建无该类阻断。");
  runtime.beta.freezeRC(project.id);
  runtime.graph.setActiveProjectId(project.id);

  const created = createFoundryServer(runtime, "release-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => { server!.once("error", reject); server!.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Release UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  const inspectLayout = () => page.evaluate(() => {
    const sizes: number[] = [];
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || !element.textContent?.trim()) continue;
      if (element.children.length === 0) sizes.push(parseFloat(style.fontSize));
    }
    const dock = document.querySelector<HTMLElement>(".room-command-dock")?.getBoundingClientRect();
    return {
      minimumFont: Math.min(...sizes),
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      documentOverflowY: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
      dockBottom: dock ? Math.round(dock.bottom) : null
    };
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Beta & RC Room" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Release Room" }).click();
  await page.getByRole("heading", { name: "Release Room" }).waitFor();
  await page.getByRole("button", { name: /创建发布候选/ }).click();
  await page.getByRole("button", { name: /导出并验证 Windows 发布包/ }).click();
  await page.getByRole("heading", { name: /是否批准 v0\.1\.0 发布/ }).waitFor();
  await page.getByLabel("GO 或 NO-GO 说明").fill("批准 unlisted windows 测试发布");
  await page.getByRole("button", { name: /人工 GO/ }).click();
  await page.getByRole("button", { name: /发布到 unlisted itch\.io/ }).click();
  await page.getByText(/频道已核对：v0\.1\.0/).waitFor();
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "release-room.png"), fullPage: true });
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12) throw new Error(`Release Room text is too small: ${desktop.minimumFont}px`);
  if (desktop.horizontalOverflow > 2) throw new Error(`Release Room overflows by ${desktop.horizontalOverflow}px.`);
  if (desktop.documentOverflowY > 2) throw new Error(`Release Room scrolls the document: ${JSON.stringify(desktop)}`);
  let state = runtime.release.stateFor(project.id);
  if (state.activeRelease?.status !== "published" || toolkit.channelVersion !== "v0.1.0" || runtime.graph.getProject(project.id).stage !== "G6") throw new Error("First release did not publish and verify.");
  if (runtime.evidence.gates(project.id).find((gate) => gate.gate === "G5")?.status !== "passed") throw new Error("G5 gate did not pass after publish.");

  runtime.release.startRelease(project.id, "v0.2.0");
  const second = runtime.release.stateFor(project.id).activeRelease!;
  await runtime.release.exportCandidate(project.id, second.id);
  runtime.release.decideGo(project.id, second.id, "go", "批准 v0.2.0 测试发布");
  await runtime.release.publish(project.id, second.id);
  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByRole("button", { name: /回退到上一版/ }).click();
  await page.getByText("已回退到上一已发布版本并核对频道。", { exact: true }).waitFor();
  state = runtime.release.stateFor(project.id);
  if (state.releases.find((item) => item.version === "v0.2.0")?.status !== "rolled_back" || state.releases.find((item) => item.version === "v0.1.0")?.status !== "published" || toolkit.channelVersion !== "v0.1.0") throw new Error("Rollback did not restore previous verified version.");

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Online Room" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Release Room" }).click();
  await page.getByRole("heading", { name: "Release Room" }).waitFor();
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12) throw new Error(`Laptop Release Room text is too small: ${laptop.minimumFont}px`);
  if (laptop.horizontalOverflow > 2) throw new Error(`Laptop Release Room overflows by ${laptop.horizontalOverflow}px.`);
  if (laptop.documentOverflowY > 2) throw new Error(`Laptop Release Room scrolls the document: ${JSON.stringify(laptop)}`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(`${JSON.stringify({ ok: true, exportedAndVerified: true, humanGo: true, publishedUnlistedWindows: true, channelVersionVerified: true, firstVersion: "v0.1.0", secondVersion: "v0.2.0", rollbackRestored: "v0.1.0", stageAfterPublish: "G6", g5GatePassed: true, minimumVisibleFontPx: desktop.minimumFont, laptopOverflowPx: laptop.horizontalOverflow }, null, 2)}\n`);
} finally {
  if (browser) await browser.close();
  if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
  runtime?.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
