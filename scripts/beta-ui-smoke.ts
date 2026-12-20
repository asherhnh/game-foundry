import { chromium } from "playwright-core";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import type { WelfareCategory } from "../src/core/beta.js";
import { createFoundryServer } from "../src/server/app.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    return {
      summary: `Alpha artifact for ${input.goal}`,
      files: [
        {
          path: "game/project.godot",
          content: `config_version=5\n\n[application]\n\nconfig/name="Beta UI Smoke"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`
        },
        {
          path: "game/main.tscn",
          content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ProductionSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
        },
        {
          path: "game/main.gd",
          content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[foundry-beta-ui] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n`
        }
      ],
      placeholders: [{ item: "占位图标", replacementPlan: "Beta 前替换为正式美术", dueAt: "G4-1" }]
    };
  }
};

const welfareCategories: WelfareCategory[] = [
  "manipulative_monetization",
  "addiction",
  "privacy_consent",
  "fairness_culture",
  "accessibility",
  "dark_patterns"
];

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-beta-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: false, productionWorker: worker });
  const project = runtime.graph.createProject("G4 Beta 界面验收", undefined, { description: "验证 RC 测试、缺陷、授权与玩家福祉" });
  runtime.graph.applyPatch(project.id, {
    id: "patch_beta_ui",
    baseRevision: 1,
    title: "建立 G4 证据主体",
    rationale: "用于 Beta UI 验收。",
    confidence: 0.8,
    assumptions: [],
    operations: [
      {
        kind: "add_node",
        node: {
          id: "mechanic:beta-ui",
          type: "mechanic",
          title: "核心循环",
          subtitle: "机制",
          data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" }
        }
      }
    ]
  });
  runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
  runtime.production.startAlpha(project.id);
  const produced = await runtime.production.runWorkOrder(project.id, { goal: "生成 Beta RC 基线构建" });
  runtime.production.freezeAlpha(project.id, "Alpha ready for Beta smoke");
  const buildId = produced.builds[0].id;
  runtime.graph.setActiveProjectId(project.id);

  const created = createFoundryServer(runtime, "beta-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Beta UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const inspectLayout = () =>
    page.evaluate(() => {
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
  await page.getByRole("button", { name: /启动 Beta & RC 验收/ }).click();
  await page.getByText("01 · 适用性测试矩阵", { exact: true }).waitFor();
  await page.getByRole("tab", { name: /材料与媒体/ }).click();
  await page.getByRole("button", { name: "采集真实截图/视频" }).click();
  await page.getByText(/已从当前 Alpha 构建录得真实截图与视频候选/).waitFor({ timeout: 60_000 });
  const storeShot = page.locator(".store-media-shot img");
  await storeShot.waitFor();
  const shotReady = await storeShot.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0);
  const capturedMedia = runtime.beta.stateFor(project.id).media;
  if (!shotReady || !capturedMedia || capturedMedia.video.frames < 30) {
    throw new Error("Beta Room did not display a verified real store-media capture.");
  }
  const inbox = path.join(project.workspacePath!, "assets", "inbox");
  mkdirSync(inbox, { recursive: true });
  copyFileSync(runtime.beta.storeMediaFile(project.id, "screenshot")!, path.join(inbox, "store-candidate.png"));
  await page.getByRole("tab", { name: /AI 素材/ }).click();
  await page.getByRole("button", { name: "扫描 assets/inbox" }).click();
  await page.getByText("素材收件箱已扫描：技术校验与清理结果已更新。", { exact: true }).waitFor();
  await page.getByAltText("store-candidate.png 清理后候选").waitFor();
  await page.getByLabel("store-candidate.png 用途").fill("商店截图候选");
  await page.getByLabel("store-candidate.png 来源").fill("Godot 当前 Alpha 构建真实录屏截帧");
  await page.getByLabel("store-candidate.png 授权").fill("项目自有；外部 AI 未参与");
  await page.getByLabel("store-candidate.png AI 生成").uncheck();
  await page.getByRole("button", { name: "接受候选" }).click();
  await page.getByText("候选已接受并登记用途、来源、授权与 AI 标记。", { exact: true }).waitFor();
  const acceptedAsset = runtime.assets.list(project.id).find((item) => item.status === "accepted");
  if (!acceptedAsset || acceptedAsset.role !== "商店截图候选") {
    throw new Error("Asset inbox candidate did not pass through independent screening and human acceptance.");
  }

  await page.getByRole("tab", { name: /测试矩阵/ }).click();
  await page.getByLabel("项目专项测试名称").fill("手柄热插拔后输入不丢失");
  await page.getByLabel("项目专项测试适用性").selectOption("required");
  await page.getByRole("button", { name: "添加项目专项测试" }).click();
  const customRequiredRow = page.locator(".beta-test-list article").filter({ hasText: "手柄热插拔后输入不丢失" });
  await customRequiredRow.waitFor();
  await customRequiredRow.getByText("项目专项", { exact: true }).waitFor();
  await page.getByLabel("项目专项测试名称").fill("低配显卡 30 FPS 稳定");
  await page.getByLabel("项目专项测试适用性").selectOption("conditional");
  await page.getByRole("button", { name: "添加项目专项测试" }).click();
  const customConditionalRow = page.locator(".beta-test-list article").filter({ hasText: "低配显卡 30 FPS 稳定" });
  await customConditionalRow.waitFor();
  await customConditionalRow.getByRole("button", { name: "移除" }).click();
  await customConditionalRow.waitFor({ state: "detached" });
  const afterCustomTests = runtime.beta.stateFor(project.id);
  if (!afterCustomTests.tests.some((item) => item.title === "手柄热插拔后输入不丢失" && item.category === "project_specific" && item.applicability === "required")) {
    throw new Error("Custom required beta test was not persisted through the UI.");
  }
  if (afterCustomTests.tests.some((item) => item.title === "低配显卡 30 FPS 稳定")) {
    throw new Error("Removed custom beta test still exists.");
  }

  const firstTest = page.locator(".beta-test-list article").filter({ hasText: "构建冒烟" });
  await firstTest.locator("input").fill(`通过：${buildId} 在 Windows 11 启动、运行并退出`);
  await firstTest.getByRole("button", { name: "通过" }).click();
  await page.getByText("测试“构建冒烟”结果已记录。", { exact: true }).waitFor();

  let state = runtime.beta.stateFor(project.id);
  for (const item of state.tests) {
    if (item.status === "passed") continue;
    runtime.beta.updateTest(
      project.id,
      item.id,
      item.applicability === "required"
        ? { status: "passed", note: `Verified on ${buildId}` }
        : { status: "not_applicable", note: "当前本地离线单机构建不适用。" }
    );
  }

  await page.getByRole("tab", { name: /缺陷/ }).click();
  await page.getByLabel("缺陷摘要").fill("首次启动黑屏");
  await page.getByLabel("缺陷等级").selectOption("S1");
  await page.getByLabel("缺陷详情").fill("Windows 11 首次启动阻断");
  await page.getByRole("button", { name: "登记缺陷" }).click();
  await page.getByText("首次启动黑屏", { exact: true }).waitFor();
  state = runtime.beta.stateFor(project.id);
  const critical = state.defects.find((item) => item.severity === "S1")!;
  runtime.beta.dispositionDefect(project.id, critical.id, { status: "verified", note: "修复后完整回归通过", regressionBuildId: buildId });
  state = runtime.beta.addDefect(project.id, { summary: "HUD 文案轻微重叠", severity: "S3" });
  const minor = state.defects.find((item) => item.severity === "S3")!;
  runtime.beta.dispositionDefect(project.id, minor.id, { status: "deferred", note: "不影响理解，Beta 后修复" });

  for (const right of state.rights) {
    runtime.beta.updateAssetRight(project.id, right.id, {
      source: right.assetType === "ai" ? "Worker AI" : `项目自有 ${right.assetName}`,
      license: right.assetType === "ai" ? "项目自有，经人工验收" : "CC0 / 项目自有",
      proofUri: `production/builds/${buildId}/MANIFEST.json`,
      aiGenerated: right.assetType === "ai",
      accepted: true
    });
  }
  await page.getByRole("tab", { name: /材料与媒体/ }).click();
  await page.getByRole("button", { name: /让 AI 生成候选材料/ }).click();
  await page.getByText("候选发布材料已根据真实构建与切片证据生成。", { exact: true }).waitFor();
  for (const category of welfareCategories) {
    runtime.beta.updateWelfare(project.id, category, "passed", "当前候选构建无该类阻断；最终发布前再核对。");
  }
  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByRole("tab", { name: /G4 验收/ }).click();
  await page.getByRole("heading", { name: "RC 可以冻结" }).waitFor();
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "beta-room.png"), fullPage: true });
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12) throw new Error(`Beta Room text is too small: ${desktop.minimumFont}px`);
  if (desktop.horizontalOverflow > 2) throw new Error(`Beta Room overflows by ${desktop.horizontalOverflow}px.`);
  if (desktop.documentOverflowY > 2) throw new Error(`Beta Room scrolls the document: ${JSON.stringify(desktop)}`);
  const freezeBox = await page.getByRole("button", { name: /冻结唯一 RC/ }).boundingBox();
  if (!freezeBox || freezeBox.y < 0 || freezeBox.y + freezeBox.height > 1000) {
    throw new Error(`Beta Room gate action is not visible in the first viewport: ${JSON.stringify(freezeBox)}`);
  }
  await page.getByRole("button", { name: /冻结唯一 RC/ }).click();
  await page.getByText("唯一 RC 已冻结", { exact: true }).first().waitFor();
  const frozen = runtime.beta.stateFor(project.id);
  if (frozen.beta?.status !== "rc_frozen" || !frozen.beta.manifest || !existsSync(frozen.beta.manifest.path)) {
    throw new Error("RC manifest was not frozen to disk.");
  }
  if (!frozen.tests.some((item) => item.title === "手柄热插拔后输入不丢失" && item.category === "project_specific" && item.status === "passed")) {
    throw new Error("Custom project test did not enter the frozen RC snapshot.");
  }
  if (runtime.evidence.gates(project.id).find((gate) => gate.gate === "G4")?.status !== "passed") {
    throw new Error("G4 gate did not pass after RC freeze.");
  }

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Beta & RC Room" }).waitFor();
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12) throw new Error(`Laptop Beta Room text is too small: ${laptop.minimumFont}px`);
  if (laptop.horizontalOverflow > 2) throw new Error(`Laptop Beta Room overflows by ${laptop.horizontalOverflow}px.`);
  if (laptop.documentOverflowY > 2) throw new Error(`Laptop Beta Room scrolls the document: ${JSON.stringify(laptop)}`);
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "beta-room-laptop.png") });
  }
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        betaStarted: true,
        testMatrixClosed: frozen.tests.length,
        severeDefectBlockedAndVerified: true,
        assetRightsClosed: frozen.rights.length,
        candidateMaterialsPrepared: true,
        storeMediaCaptured: true,
        storeMediaFrames: capturedMedia.video.frames,
        assetCandidateAccepted: true,
        customProjectTestPersisted: true,
        welfareChecksPassed: welfareCategories.length,
        rcFrozen: true,
        rcManifestSha256: frozen.beta.manifest!.sha256,
        g4GatePassed: true,
        minimumVisibleFontPx: desktop.minimumFont,
        laptopOverflowPx: laptop.horizontalOverflow
      },
      null,
      2
    )}\n`
  );
} finally {
  if (browser) await browser.close();
  if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
  runtime?.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
