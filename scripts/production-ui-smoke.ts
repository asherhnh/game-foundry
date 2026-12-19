import { chromium } from "playwright-core";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    const goal = input.goal.replace(/[\r\n"]/g, " ").slice(0, 100);
    return {
      summary: `Worker 交付了可无头启动的 Godot Alpha 切片：${goal}`,
      files: [
        {
          path: "game/project.godot",
          content: `config_version=5\n\n[application]\n\nconfig/name="Production UI Smoke"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`
        },
        {
          path: "game/main.tscn",
          content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ProductionSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
        },
        {
          path: "game/main.gd",
          content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[foundry-ui] production ready ${goal}")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n`
        }
      ],
      placeholders: [{ item: "占位图标", replacementPlan: "Beta 前替换为正式美术", dueAt: "G4-2" }]
    };
  }
};

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-production-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: false, productionWorker: worker });
  const project = runtime.graph.createProject("G3 生产界面验收", undefined, {
    description: "验证正式生产、独立验证与 Alpha 冻结"
  });
  runtime.graph.applyPatch(project.id, {
    id: "patch_production_ui",
    baseRevision: 1,
    title: "建立 G3 测试意图节点",
    rationale: "用于验证生产证据绑定。",
    confidence: 0.8,
    assumptions: [],
    operations: [
      {
        kind: "add_node",
        node: {
          id: "mechanic:ui-production",
          type: "mechanic",
          title: "核心循环",
          subtitle: "机制",
          data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" }
        }
      }
    ]
  });
  runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "production-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Production UI server did not bind.");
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
  await page.getByRole("heading", { name: "Production Room" }).waitFor();
  await page.getByRole("button", { name: /启动 Alpha 生产/ }).click();
  await page.getByRole("button", { name: /生成并执行 WorkOrder/ }).waitFor();
  await page.getByRole("button", { name: /生成并执行 WorkOrder/ }).click();
  await page.getByText("工作单已执行：Worker 隔离产出 → Integrator 合入候选 → Verifier 独立复验。", { exact: true }).waitFor({ timeout: 60_000 });
  await page.getByRole("tab", { name: /工作单与构建/ }).click();
  await page.locator(".production-build-list article.current").waitFor({ timeout: 60_000 });
  await page.getByText("已合入", { exact: true }).waitFor();
  const afterOrder = runtime.production.stateFor(project.id);
  if (afterOrder.builds.length !== 1 || afterOrder.workOrders.find((order) => order.status === "integrated")?.buildId !== afterOrder.builds[0].id) {
    throw new Error("WorkOrder did not produce an integrated immutable build.");
  }
  const build = afterOrder.builds[0];
  if (!existsSync(path.join(build.directory, "game", "project.godot")) || !/^[a-f0-9]{64}$/.test(build.artifactSha256)) {
    throw new Error("Integrated build artifact or hash is missing.");
  }
  await page.getByRole("tab", { name: /执行/ }).click();
  await page.getByLabel("生产工作目标").fill("并行目标 A：独立可验收切片\n并行目标 B：独立可验收切片");
  await page.getByRole("button", { name: /并发生成 2 个 WorkOrders/ }).click();
  await page.getByText(/并行批次已执行：2 个 Worker 隔离产出/).waitFor({ timeout: 60_000 });
  await page.getByRole("tab", { name: /工作单与构建/ }).click();
  await page.waitForFunction(() => document.querySelectorAll(".production-build-list article").length === 3, null, { timeout: 60_000 });
  const afterBatch = runtime.production.stateFor(project.id);
  if (
    afterBatch.builds.length !== 3 ||
    afterBatch.workOrders.filter((order) => order.status === "integrated").length !== 3 ||
    new Set(afterBatch.builds.map((item) => item.id)).size !== 3
  ) {
    throw new Error("Parallel WorkOrder batch did not serialize into three unique immutable builds.");
  }

  await page.getByRole("tab", { name: /G3 验收/ }).click();
  await page.getByRole("button", { name: /冻结 Alpha 并进入 G4/ }).waitFor();
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "production-room.png"), fullPage: true });
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12) throw new Error(`Production Room text is too small: ${desktop.minimumFont}px`);
  if (desktop.horizontalOverflow > 2) throw new Error(`Production Room overflows by ${desktop.horizontalOverflow}px.`);
  if (desktop.documentOverflowY > 2) throw new Error(`Production Room scrolls the document: ${JSON.stringify(desktop)}`);
  const freezeBox = await page.getByRole("button", { name: /冻结 Alpha 并进入 G4/ }).boundingBox();
  if (!freezeBox || freezeBox.y < 0 || freezeBox.y + freezeBox.height > 1000) {
    throw new Error(`Production Room gate action is not visible in the first viewport: ${JSON.stringify(freezeBox)}`);
  }
  await page.getByRole("button", { name: /冻结 Alpha 并进入 G4/ }).click();
  await page.getByText("Alpha 已冻结 · G4", { exact: true }).waitFor();
  const frozen = runtime.production.stateFor(project.id);
  if (runtime.graph.getProject(project.id).stage !== "G4" || frozen.alpha?.status !== "frozen") {
    throw new Error("Alpha did not freeze into G4.");
  }
  if (runtime.evidence.gates(project.id).find((gate) => gate.gate === "G3")?.status !== "passed") {
    throw new Error("G3 gate did not pass after Alpha freeze.");
  }

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Beta & RC Room" }).waitFor();
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12) throw new Error(`Laptop Beta Room text is too small: ${laptop.minimumFont}px`);
  if (laptop.horizontalOverflow > 2) throw new Error(`Laptop Beta Room overflows by ${laptop.horizontalOverflow}px.`);
  if (laptop.documentOverflowY > 2) throw new Error(`Laptop Beta Room scrolls the document: ${JSON.stringify(laptop)}`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        alphaStarted: true,
        workOrderIntegrated: true,
        batchWorkersSerialized: true,
        integratedBuildCount: afterBatch.builds.length,
        immutableBuild: true,
        buildSha256: build.artifactSha256,
        godotVerified: true,
        alphaFrozen: true,
        advancedToStage: "G4",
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
