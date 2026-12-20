import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";
import { runSystemSimulation } from "../src/core/system-model.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-systems-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
const runtime = createFoundry(tempRoot, { seed: true });
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  const created = createFoundryServer(runtime, "systems-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Systems UI server did not bind.");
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
      return {
        minimumFont: Math.min(...sizes),
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        verticalOverflow: Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
      };
    });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) === 0) {
    await page.getByRole("button", { name: /浏览示例项目/ }).click();
    const details = page.locator(".sample-projects");
    if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
    await page.locator(".project-card.sample").filter({ hasText: "Ember Ring" }).getByRole("button", { name: "打开示例" }).click();
  }
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Systems & Numbers" }).click();
  await page.locator(".systems-graph .system-node").first().waitFor();
  if ((await page.locator(".system-node").count()) !== 7) throw new Error("Heat template did not render seven flow nodes.");
  if ((await page.locator(".systems-hard-banner").count()) !== 0) throw new Error("Heat template started with hard errors.");

  await page.getByRole("tab", { name: /变量关系/ }).click();
  await page.getByLabel("关系分析 X 变量").selectOption("sink_base");
  await page.getByLabel("关系分析 Y 变量").selectOption("sink_burst");
  await page.getByLabel("关系分析滞后").fill("0");
  await page.getByText("Pearson r", { exact: true }).waitFor();
  await page.locator(".system-view-apply").filter({ hasText: "平均输出 → 释放伤害" }).click();
  await page.locator(".system-dimension-builder summary").click();
  await page.getByLabel("新分析维度名称").fill("每回合释放产出");
  await page.getByLabel("新分析维度单位").fill("dmg/turn");
  await page.getByLabel("新分析维度公式").fill("sink_burst / max(1, t)");
  await page.getByRole("button", { name: "添加派生维度" }).click();
  await page.locator(".system-dimension-card").filter({ hasText: "每回合释放产出" }).waitFor();

  // 可编辑性：派生维度可改名/单位/说明；保存视图可改名称/滞后/备注并删除。
  await page.getByLabel("分析维度名称 dimension_1").fill("每回合释放伤害");
  await page.getByLabel("分析维度单位 dimension_1").fill("dmg/回合");
  await page.getByLabel("分析维度说明 dimension_1").fill("验证每回合释放效率。");
  await page.getByRole("button", { name: "保存视图", exact: true }).click();
  const firstSavedView = page.locator(".system-saved-view-card").last();
  await firstSavedView.locator(".system-view-apply").filter({ hasText: "派生维度 · 每回合释放伤害" }).waitFor();
  await firstSavedView.locator("summary").click();
  await page.getByLabel("保存视图名称 view_1").fill("基础攻击→派生释放伤害");
  await page.getByLabel("保存视图滞后 view_1").fill("1");
  await page.getByLabel("保存视图备注 view_1").fill("检查基础攻击对派生释放的滞后影响。");
  await page.getByRole("button", { name: "保存视图", exact: true }).click();
  await page.getByLabel("删除视图 view_2").click();
  if ((await page.locator(".system-saved-view-card").count()) !== 3) throw new Error("Saved view delete did not update the draft.");
  await page.getByRole("tab", { name: /运行趋势/ }).click();
  await page.getByRole("button", { name: /派生维度 · 每回合释放伤害/ }).waitFor();
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "systems-relationship.png") });
  }

  const runButton = page.getByRole("button", { name: "运行", exact: true });
  await runButton.click();
  await page.waitForTimeout(420);
  const timelineAfterRun = await page.locator(".systems-timeline span").first().textContent();
  if (timelineAfterRun === "T0") throw new Error("Simulation playback did not advance.");
  await page.getByRole("button", { name: "暂停", exact: true }).click().catch(() => undefined);
  await page.getByRole("button", { name: "单步执行" }).click();

  await page.getByRole("tab", { name: /调参/ }).click();
  const conversionSlider = page.getByLabel("热量转化率滑块");
  await conversionSlider.fill("0.6");
  await page.locator(".systems-dirty-badge.dirty").waitFor();
  const conversionCard = page.locator(".systems-parameter-card").filter({ hasText: "releaseConversion" });
  await conversionCard.getByLabel("显示名").fill("热量→伤害转化率");
  await conversionCard.getByLabel("单位").fill("dmg/heat");
  await conversionCard.getByLabel("说明").fill("决定释放窗口的兑现效率。");
  await page.getByRole("tab", { name: /定义/ }).click();
  await page.getByText("热量上限", { exact: true }).first().waitFor();
  await page.getByText("Player", { exact: true }).waitFor();
  await page.getByText("Godot 运行时契约", { exact: true }).waitFor();
  await page.getByRole("button", { name: "runtime_contract.gd" }).click();
  await page.getByText(/validate_parameters/).first().waitFor();

  // 可编辑性：属性、类字段、枚举全部能在界面里改。
  const heatMaxItem = page.locator(".systems-definition-item").filter({ hasText: "heatMax · number" });
  await heatMaxItem.locator("summary").click();
  await heatMaxItem.getByLabel("显示名").fill("热量容量上限");
  await heatMaxItem.getByLabel("单位").fill("heat-points");
  await heatMaxItem.getByLabel("步进").fill("10");
  const playerCard = page.locator(".systems-class-card").filter({ hasText: "Player" });
  await playerCard.getByLabel("类名").fill("玩家角色");
  await playerCard.getByLabel("说明").fill("承载玩家生命、热量与输出。");
  await playerCard.locator(".systems-class-fields span").first().locator("input").fill("120");
  const enumCard = page.locator(".systems-enum-card").filter({ hasText: "heat_state" });
  await enumCard.getByLabel("枚举名").fill("热量状态机");
  await enumCard.locator(".systems-enum-values span").first().locator("input").fill("平稳");
  await enumCard.getByRole("button", { name: "新增枚举项" }).click();
  await enumCard.locator(".systems-enum-values span").last().locator("input").fill("过热");

  await page.getByRole("tab", { name: /节点/ }).click();
  await page.locator(".system-palette button").filter({ hasText: "延迟" }).click();
  if ((await page.locator(".system-node").count()) !== 8) throw new Error("Palette did not add a flow node.");
  await page.getByRole("button", { name: "连线", exact: true }).click();
  await page.locator(".system-node").filter({ hasText: "基础攻击" }).click();
  if ((await page.locator(".system-edge").count()) !== 5) throw new Error("Connect mode did not create an edge.");
  await page.locator(".system-edge-hit").last().click({ force: true });
  await page.getByRole("button", { name: "删除连线" }).click();
  if ((await page.locator(".system-edge").count()) !== 4) throw new Error("Edge deletion did not update the draft.");
  await page.locator(".system-node").filter({ hasText: "延迟 8" }).dispatchEvent("click");
  await page.getByRole("button", { name: "删除节点" }).click();
  if ((await page.locator(".system-node").count()) !== 7) throw new Error("Node deletion did not update the draft.");

  // 可编辑性：节点 ID 改名时自动迁移公式、连线、维度和视图引用。
  await page.locator(".system-node").filter({ hasText: "释放伤害" }).dispatchEvent("click");
  await page.getByLabel(/节点 ID/).fill("sink_burst_dmg");
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await page.locator(".systems-inspector-heading code").filter({ hasText: "sink_burst_dmg" }).waitFor();

  // 可编辑性：模型级设置。
  await page.getByRole("tab", { name: /模型/ }).click();
  await page.getByLabel("模型名称").fill("余烬热量循环 · 调优版");
  await page.getByLabel("模拟总回合").fill("24");
  await page.getByLabel("模拟备注").fill("检查调参后的释放节奏。");

  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "systems-studio.png") });
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12 || desktop.horizontalOverflow > 2) throw new Error(`Systems Studio desktop layout invalid: ${JSON.stringify(desktop)}`);
  if (desktop.verticalOverflow > 2) throw new Error(`Systems Studio scrolls the document: ${JSON.stringify(desktop)}`);

  await page.getByRole("button", { name: /保存到修订 r3/ }).click();
  await page
    .getByText(/已写入修订 r3/)
    .waitFor({ timeout: 20_000 })
    .catch(async (error) => {
      const banners = await page.locator(".error-banner, .systems-message, .systems-hard-banner").allTextContents();
      const actions = await page.locator(".systems-head-actions").allTextContents();
      const debugProject = runtime.graph.listProjects().find((item) => item.name === "Ember Ring")!;
      const debugModel = runtime.graph.getNodes(debugProject.id).find((node) => node.id === "mechanic:overheat")?.data.systemModel as { name?: string } | undefined;
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nUI errors: ${JSON.stringify({ banners, actions, browserErrors: errors, revision: runtime.graph.getProject(debugProject.id).revision, modelName: debugModel?.name })}`);
    });
  const project = runtime.graph.listProjects().find((item) => item.name === "Ember Ring")!;
  const persistedNode = runtime.graph.getNodes(project.id).find((node) => node.id === "mechanic:overheat")!;
  const persistedModel = persistedNode.data.systemModel as ReturnType<typeof import("../src/core/system-model.js").createHeatLoopSystemModel>;
  if (persistedModel.parameters.find((item) => item.id === "releaseConversion")?.value !== 0.6) {
    throw new Error("Systems Studio did not persist the tuned parameter through DesignPatch.");
  }
  const persistedConversion = persistedModel.parameters.find((item) => item.id === "releaseConversion");
  if (persistedConversion?.label !== "热量→伤害转化率" || persistedConversion?.description !== "决定释放窗口的兑现效率。") {
    throw new Error("Parameter metadata edits were not persisted.");
  }
  if (persistedModel.name !== "余烬热量循环 · 调优版" || persistedModel.simulation.ticks !== 24 || persistedModel.simulation.note !== "检查调参后的释放节奏。") {
    throw new Error("Model-level settings were not persisted.");
  }
  if (!persistedModel.flow.nodes.some((node) => node.id === "sink_burst_dmg") || persistedModel.flow.nodes.some((node) => node.id === "sink_burst")) {
    throw new Error("Node ID rename was not persisted.");
  }
  if (!persistedModel.flow.edges.some((edge) => edge.to === "sink_burst_dmg") || persistedModel.flow.edges.some((edge) => edge.to === "sink_burst" || edge.from === "sink_burst")) {
    throw new Error("Node ID rename did not migrate edge endpoints.");
  }
  if (!persistedModel.flow.nodes.find((node) => node.id === "register_dps")?.formula?.includes("sink_burst_dmg")) {
    throw new Error("Node ID rename did not migrate dependent formulas.");
  }
  const persistedDimension = persistedModel.analysis.dimensions.find((item) => item.id === "dimension_1");
  if (!persistedDimension || persistedDimension.label !== "每回合释放伤害" || persistedDimension.unit !== "dmg/回合" || persistedDimension.description !== "验证每回合释放效率。" || !persistedDimension.expression.includes("sink_burst_dmg")) {
    throw new Error("Custom analysis dimension was not persisted with the authoritative SystemModel.");
  }
  const persistedEditView = persistedModel.analysis.views.find((view) => view.id === "view_1");
  if (!persistedEditView || persistedEditView.label !== "基础攻击→派生释放伤害" || persistedEditView.lag !== 1 || persistedEditView.y !== "dimension:dimension_1" || persistedEditView.note !== "检查基础攻击对派生释放的滞后影响。") {
    throw new Error("Edited relationship view was not persisted.");
  }
  if (persistedModel.analysis.views.some((view) => view.id === "view_2")) throw new Error("Deleted relationship view was still persisted.");
  if (persistedModel.analysis.views.some((view) => view.x === "sink_burst" || view.y === "sink_burst")) throw new Error("Saved view references were not migrated after node rename.");
  const persistedAttribute = persistedModel.definitions.attributes.find((item) => item.id === "heatMax");
  if (persistedAttribute?.label !== "热量容量上限" || persistedAttribute?.unit !== "heat-points" || persistedAttribute?.step !== 10) {
    throw new Error("Attribute definition edits were not persisted.");
  }
  const persistedClass = persistedModel.definitions.classes.find((item) => item.id === "Player");
  if (persistedClass?.label !== "玩家角色" || persistedClass?.description !== "承载玩家生命、热量与输出。" || persistedClass?.fields.find((field) => field.attributeId === "heatMax")?.value !== 120) {
    throw new Error("Class definition edits were not persisted.");
  }
  const persistedEnum = persistedModel.definitions.enums.find((item) => item.id === "heat_state");
  if (persistedEnum?.label !== "热量状态机" || persistedEnum?.values[0]?.label !== "平稳" || !persistedEnum?.values.some((value) => value.id === "value_1" && value.label === "过热")) {
    throw new Error("Enum definition edits were not persisted.");
  }
  const reportBeforeEvidence = runSystemSimulation(persistedModel);
  if (reportBeforeEvidence.diagnostics.some((item) => item.severity === "hard")) throw new Error("Saved model has hard diagnostics.");

  await page.getByRole("button", { name: "记录模拟证据" }).click();
  await page.getByText(/已记录模拟技术证据/).waitFor({ timeout: 20_000 });
  const systemEvidence = runtime.evidence
    .list(project.id)
    .find((item) => item.kind === "technical" && String(item.report.simulator ?? "").startsWith("systems-v"));
  if (!systemEvidence || !systemEvidence.subjectIds.includes("mechanic:overheat")) {
    throw new Error("Simulation evidence was not hash-bound to the system node.");
  }
  await page.getByRole("button", { name: "记录模拟证据" }).click();
  await page.getByText(/无需重复记录/).waitFor({ timeout: 20_000 });

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Systems & Numbers" }).click();
  await page.locator(".system-node").first().waitFor();
  await page.getByRole("tab", { name: /模型/ }).click();
  if ((await page.getByLabel("模型名称").inputValue()) !== "余烬热量循环 · 调优版") throw new Error("Edited model settings did not reload from the persisted revision.");
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12 || laptop.horizontalOverflow > 2) throw new Error(`Systems Studio laptop layout invalid: ${JSON.stringify(laptop)}`);
  if (laptop.verticalOverflow > 2) throw new Error(`Systems Studio laptop scrolls the document: ${JSON.stringify(laptop)}`);
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "systems-studio-laptop.png") });
  }
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        templateLoaded: true,
        flowNodes: 7,
        liveSimulationAdvanced: true,
        parameterTuned: 0.6,
        modelSettingsEditable: true,
        nodeRenameMigratedReferences: true,
        definitionsEditable: true,
        analysisDimensionsEditable: true,
        savedViewsEditable: true,
        definitionsVisible: true,
        nodeAddDelete: true,
        revisionCommitted: runtime.graph.getProject(project.id).revision,
        evidenceBound: systemEvidence.id,
        evidenceIdempotent: true,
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
  runtime.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
