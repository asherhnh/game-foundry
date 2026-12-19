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
  await page.getByRole("button", { name: /平均输出 → 释放伤害/ }).click();
  await page.locator(".system-dimension-builder summary").click();
  await page.getByLabel("新分析维度名称").fill("每回合释放产出");
  await page.getByLabel("新分析维度单位").fill("dmg/turn");
  await page.getByLabel("新分析维度公式").fill("sink_burst / max(1, t)");
  await page.getByRole("button", { name: "添加派生维度" }).click();
  await page.getByText("每回合释放产出", { exact: true }).waitFor();
  await page.getByRole("button", { name: "保存视图" }).click();
  await page.getByRole("button", { name: /派生维度 · 每回合释放产出/ }).waitFor();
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
  await page.getByRole("tab", { name: /定义/ }).click();
  await page.getByText("热量上限", { exact: true }).first().waitFor();
  await page.getByText("Player", { exact: true }).waitFor();
  await page.getByText("Godot 运行时契约", { exact: true }).waitFor();
  await page.getByRole("button", { name: "runtime_contract.gd" }).click();
  await page.getByText(/validate_parameters/).first().waitFor();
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

  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "systems-studio.png") });
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12 || desktop.horizontalOverflow > 2) throw new Error(`Systems Studio desktop layout invalid: ${JSON.stringify(desktop)}`);
  if (desktop.verticalOverflow > 2) throw new Error(`Systems Studio scrolls the document: ${JSON.stringify(desktop)}`);

  await page.getByRole("button", { name: /保存到修订 r3/ }).click();
  await page.getByText(/已写入修订 r3/).waitFor({ timeout: 20_000 });
  const project = runtime.graph.listProjects().find((item) => item.name === "Ember Ring")!;
  const persistedNode = runtime.graph.getNodes(project.id).find((node) => node.id === "mechanic:overheat")!;
  const persistedModel = persistedNode.data.systemModel as ReturnType<typeof import("../src/core/system-model.js").createHeatLoopSystemModel>;
  if (persistedModel.parameters.find((item) => item.id === "releaseConversion")?.value !== 0.6) {
    throw new Error("Systems Studio did not persist the tuned parameter through DesignPatch.");
  }
  if (!persistedModel.analysis.dimensions.some((item) => item.label === "每回合释放产出" && item.expression.includes("sink_burst"))) {
    throw new Error("Custom analysis dimension was not persisted with the authoritative SystemModel.");
  }
  if (!persistedModel.analysis.views.some((view) => view.y.startsWith("dimension:"))) {
    throw new Error("Saved relationship view was not persisted.");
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
