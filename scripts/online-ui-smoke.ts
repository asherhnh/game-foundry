import { chromium } from "playwright-core";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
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
      summary: `Online UI Alpha ${input.goal}`,
      files: [
        { path: "game/project.godot", content: `config_version=5\n\n[application]\n\nconfig/name="Online UI Smoke"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n` },
        { path: "game/main.tscn", content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="OnlineSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n` },
        { path: "game/main.gd", content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[online-ui] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n` }
      ],
      placeholders: []
    };
  }
};
class FakeReleaseToolkit implements ReleaseToolkit {
  channelVersion: string | null = null;
  doctor() { return { godot: { name: "Godot", available: true, path: "godot.exe", version: "4.7.2", source: "path" as const, exportTemplatesPresent: true, pinnedVersion: "4.7.2-stable", matchesPin: true, renderer: "gl_compatibility" as const, testFramework: "GdUnit4" as const, detail: "ready" }, itch: { name: "Butler", available: true, path: "butler.exe", version: "fake", source: "path" as const, channel: "windows" as const, visibility: "unlisted" as const, credentialsPresent: true, pagePrepared: true, dryRunOnly: false, detail: "ready" } }; }
  async exportWindows(input: any) { const packageDir = path.join(input.outputRoot, "package"); mkdirSync(packageDir, { recursive: true }); writeFileSync(path.join(packageDir, "OnlineSmoke.exe"), `exe ${input.version}`, "utf8"); writeFileSync(path.join(packageDir, "data.pck"), `pck ${input.version}`, "utf8"); const archivePath = path.join(input.outputRoot, `online-${input.version}.zip`); writeFileSync(archivePath, `zip ${input.version}`, "utf8"); return { ok: true, packageDir, archivePath, archiveSha256: createHash("sha256").update(readFileSync(archivePath)).digest("hex") }; }
  async verifyPackage(input: any) { return { ok: existsSync(path.join(input.packageDir, "OnlineSmoke.exe")) }; }
  async publish(input: any) { this.channelVersion = input.version; return { ok: true, externalVersion: input.version }; }
  async channelStatus() { return { exists: Boolean(this.channelVersion), version: this.channelVersion, artifactSha256: null }; }
  async rollback(input: any) { return this.publish({ version: input.version, packageDir: input.packageDir }); }
}

const welfare: WelfareCategory[] = ["manipulative_monetization", "addiction", "privacy_consent", "fairness_culture", "accessibility", "dark_patterns"];
const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-online-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
let connectorServer: ReturnType<typeof createServer> | null = null;
try {
  connectorServer = createServer((request, response) => {
    if (request.headers.authorization !== "Bearer online-ui-connector-token") {
      response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      items: [{ source: "community", summary: "外部连接器：窗口缩放后按钮错位", detail: "玩家截图显示右侧被裁切", reporter: "external-1" }]
    }));
  });
  await new Promise<void>((resolve, reject) => {
    connectorServer!.once("error", reject);
    connectorServer!.listen(0, "127.0.0.1", resolve);
  });
  const connectorAddress = connectorServer.address();
  if (!connectorAddress || typeof connectorAddress !== "object") throw new Error("Connector fixture did not bind.");
  process.env.FOUNDRY_FEEDBACK_URL = `http://127.0.0.1:${connectorAddress.port}/feedback`;
  process.env.FOUNDRY_FEEDBACK_TOKEN = "online-ui-connector-token";
  process.env.FOUNDRY_FEEDBACK_SOURCE = "community";
  const toolkit = new FakeReleaseToolkit();
  runtime = createFoundry(tempRoot, { seed: false, productionWorker: worker, releaseToolkit: toolkit });
  const project = runtime.graph.createProject("G6 线上界面验收", undefined, { description: "反馈、事件、观察窗口与回退" });
  runtime.graph.applyPatch(project.id, { id: "patch_online_ui", baseRevision: 1, title: "建立证据主体", rationale: "online ui", confidence: 0.8, assumptions: [], operations: [{ kind: "add_node", node: { id: "mechanic:beta", type: "mechanic", title: "核心循环", subtitle: "机制", data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" } } }] });
  runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
  runtime.production.startAlpha(project.id);
  const produced = await runtime.production.runWorkOrder(project.id, { goal: "生成 G6 线上迭代基线" });
  runtime.production.freezeAlpha(project.id);
  const buildId = produced.builds[0].id;
  runtime.beta.startBeta(project.id);
  let beta = runtime.beta.stateFor(project.id);
  for (const item of beta.tests) runtime.beta.updateTest(project.id, item.id, item.applicability === "required" ? { status: "passed", note: `Verified on ${buildId}` } : { status: "not_applicable", note: "当前离线构建不适用。" });
  for (const right of beta.rights) runtime.beta.updateAssetRight(project.id, right.id, { source: right.assetType === "ai" ? "Worker AI" : `项目自有 ${right.assetName}`, license: "项目自有", proofUri: `production/builds/${buildId}/MANIFEST.json`, aiGenerated: right.assetType === "ai", accepted: true });
  runtime.beta.prepareMaterials(project.id, { price: "$9.99", supportPath: "https://example.test/support" });
  for (const category of welfare) runtime.beta.updateWelfare(project.id, category, "passed", "当前构建无该类阻断。");
  runtime.beta.freezeRC(project.id);
  for (const version of ["v0.1.0", "v0.2.0"]) { runtime.release.startRelease(project.id, version); const candidate = runtime.release.stateFor(project.id).activeRelease!; await runtime.release.exportCandidate(project.id, candidate.id); runtime.release.decideGo(project.id, candidate.id, "go", `approve ${version}`); await runtime.release.publish(project.id, candidate.id); }
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "online-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => { server!.once("error", reject); server!.listen(0, "127.0.0.1", resolve); });
  const address = server.address(); if (!address || typeof address !== "object") throw new Error("Online UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = []; page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); }); page.on("pageerror", (error) => errors.push(error.message));
  const inspect = () => page.evaluate(() => { const sizes: number[] = []; for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) { const style = getComputedStyle(element); if (style.display === "none" || style.visibility === "hidden" || !element.textContent?.trim()) continue; if (element.children.length === 0) sizes.push(parseFloat(style.fontSize)); } const dock = document.querySelector<HTMLElement>(".room-command-dock")?.getBoundingClientRect(); return { minimumFont: Math.min(...sizes), horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth), documentOverflowY: Math.max(0, document.documentElement.scrollHeight - window.innerHeight), dockBottom: dock ? Math.round(dock.bottom) : null }; });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Online Room" }).waitFor();
  await page.getByRole("button", { name: "拉取外部反馈" }).click();
  await page.getByText("外部反馈拉取完成：收到 1，新增 1，去重/跳过 0。", { exact: true }).waitFor();
  if (!runtime.online.stateFor(project.id).feedback.some((item) => item.summary.includes("外部连接器"))) {
    throw new Error("External feedback connector did not import the HTTP fixture item.");
  }
  await page.getByLabel("反馈来源", { exact: true }).selectOption("community");
  await page.getByLabel("反馈摘要").fill("释放后的动作看不清");
  await page.getByLabel("反馈细节").fill("两次复现，不知道何时能再次操作");
  await page.getByLabel("反馈来源标识").fill("player-7");
  await page.getByRole("button", { name: "登记反馈" }).click();
  await page.getByText("释放后的动作看不清", { exact: true }).waitFor();
  const feedbackCard = page.locator(".online-feedback-list article").filter({ hasText: "释放后的动作看不清" });
  await feedbackCard.getByLabel("分诊说明").fill("只验证提示可读性，不新增系统");
  await feedbackCard.getByRole("button", { name: "接受转问题" }).click();
  await page.getByText("已生成的可证伪问题", { exact: true }).waitFor();
  await page.getByRole("button", { name: /送入 Director Studio/ }).click();
  await page.locator(".prompt-box textarea").waitFor();
  const promptValue = await page.locator(".prompt-box textarea").inputValue();
  if (!promptValue.includes("可证伪问题")) throw new Error("Accepted feedback did not reach Director Studio.");
  await page.locator(".nav-item").filter({ hasText: "Online Room" }).click();
  await page.getByRole("heading", { name: "Online Room" }).waitFor();

  await page.getByLabel("事件标题").fill("v0.2 保存后崩溃并丢档");
  await page.getByLabel("事件类型").selectOption("data_loss");
  await page.getByLabel("事件证据").fill("3 条玩家报告");
  await page.getByRole("button", { name: "登记 S1 事件" }).click();
  const incidentCard = page.locator(".online-incident-list article").filter({ hasText: "保存后崩溃并丢档" });
  await incidentCard.getByRole("button", { name: /自动止损／回退/ }).click();
  await page.getByText("已尝试自动止损并核对频道结果。", { exact: true }).waitFor();
  let onlineState = runtime.online.stateFor(project.id);
  if (onlineState.currentRelease?.version !== "v0.1.0" || onlineState.incidents[0].status !== "rolled_back" || toolkit.channelVersion !== "v0.1.0") throw new Error("Critical incident did not rollback to previous verified release.");

  await page.getByLabel("观察窗口说明").fill("观察 v0.1 启动、核心路径、错误与回退");
  await page.getByRole("button", { name: /启动观察窗口/ }).click();
  await page.getByText("24 小时观察进行中", { exact: true }).waitFor();
  await page.getByLabel("观察关闭结论").fill("观察窗口内无新增 S1/S2；核心路径、退出与回退均正常。");
  await page.getByRole("button", { name: "观察通过" }).click();
  await page.getByRole("heading", { name: "线上迭代闭环已通过" }).waitFor();
  onlineState = runtime.online.stateFor(project.id);
  if (!onlineState.observationVerified || runtime.evidence.gates(project.id).find((gate) => gate.gate === "G6")?.status !== "passed") throw new Error("G6 did not pass after observation window.");
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "online-room.png"), fullPage: true });
  const desktop = await inspect(); if (desktop.minimumFont < 12 || desktop.horizontalOverflow > 2 || desktop.documentOverflowY > 2) throw new Error(`Desktop Online layout invalid: ${JSON.stringify(desktop)}`);
  await page.setViewportSize({ width: 1100, height: 820 }); await page.reload({ waitUntil: "domcontentloaded" }); await page.getByRole("heading", { name: "Online Room" }).waitFor();
  const laptop = await inspect(); if (laptop.minimumFont < 12 || laptop.horizontalOverflow > 2 || laptop.documentOverflowY > 2) throw new Error(`Laptop Online layout invalid: ${JSON.stringify(laptop)}`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(`${JSON.stringify({ ok: true, externalFeedbackSynced: true, feedbackRegistered: true, acceptedFeedbackCreatedFalsifiableQuestion: true, directorHandoffWorked: true, criticalDataLossIncidentRolledBack: true, restoredChannel: "v0.1.0", observationWindowClosedPassed: true, g6GatePassed: true, minimumVisibleFontPx: desktop.minimumFont, laptopOverflowPx: laptop.horizontalOverflow }, null, 2)}\n`);
} finally {
  delete process.env.FOUNDRY_FEEDBACK_URL;
  delete process.env.FOUNDRY_FEEDBACK_TOKEN;
  delete process.env.FOUNDRY_FEEDBACK_SOURCE;
  if (browser) await browser.close(); if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve())); if (connectorServer?.listening) await new Promise<void>((resolve) => connectorServer!.close(() => resolve())); runtime?.database.close(); rmSync(tempRoot, { recursive: true, force: true });
}
