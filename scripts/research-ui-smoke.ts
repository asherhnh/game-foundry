import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { ResearchComparable, ResearchConnector, ResearchSource } from "../src/core/research.js";
import { createFoundryServer } from "../src/server/app.js";

const fixture: { sources: ResearchSource[]; comparables: ResearchComparable[]; warnings: string[] } = {
  sources: [],
  comparables: [],
  warnings: []
};
for (let index = 0; index < 4; index += 1) {
  const sourceId = `rs_ui_${index + 1}`;
  const url = `https://store.steampowered.com/app/${2000 + index}/`;
  const title = ["Risk Loop", "Short Run", "Heat Choice", "Last Window"][index];
  fixture.sources.push({
    id: sourceId,
    title: `${title} — Steam 商店`,
    url,
    publisher: `Fixture Studio ${index + 1}`,
    sourceType: "steam_store",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    contentSha256: `${index + 1}`.repeat(64),
    excerpt: `${title} is a single-player action roguelike built around short risk-reward runs.`,
    snapshot: { appId: String(2000 + index), title }
  });
  fixture.comparables.push({
    appId: String(2000 + index),
    title,
    url,
    sourceId,
    developers: [`Fixture Studio ${index + 1}`],
    publishers: [`Fixture Studio ${index + 1}`],
    releaseDate: index < 2 ? "2025-06-01" : "2023-04-01",
    comingSoon: false,
    isFree: index === 3,
    priceUsd: index === 3 ? null : 9.99 + index * 5,
    discountPercent: 0,
    genres: ["Indie", "Action"],
    categories: ["Single-player"],
    recommendationsTotal: 6800 - index * 900,
    shortDescription: `${title} is a single-player action roguelike built around short risk-reward runs.`
  });
}

const researchConnector: ResearchConnector = {
  async searchComparables() {
    return structuredClone(fixture);
  }
};

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-research-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true, researchConnector });
  const project = runtime.graph.createProject("调研界面验收", undefined, {
    description: "单人动作 roguelike，用短局验证风险判断"
  });
  runtime.graph.applyPatch(project.id, {
    id: "patch_ui_g0",
    baseRevision: 1,
    title: "建立 G0 草案",
    rationale: "让 Research Room 验收覆盖真正的人工立项确认。",
    confidence: 0.8,
    assumptions: [],
    operations: [
      { kind: "add_node", node: { id: "charter:ui", type: "charter", title: "调研界面验收", subtitle: "宪章", data: {} } },
      { kind: "add_node", node: { id: "promise:ui", type: "promise", title: "短局风险选择", subtitle: "承诺", data: {} } },
      { kind: "add_node", node: { id: "pillar:ui", type: "pillar", title: "有代价的判断", subtitle: "支柱", data: { observableSignal: "玩家会等待高风险窗口" } } },
      { kind: "add_node", node: { id: "loop:ui", type: "loop", title: "观察—冒险—兑现", subtitle: "循环", data: { pacingPattern: "每轮 30 秒" } } }
    ]
  });
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "research-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Research UI server did not bind.");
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
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
      };
    });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("heading", { name: "Board Room" }).waitFor();
  await page.getByRole("button", { name: "调研证据", exact: true }).click();
  await page.getByRole("heading", { name: "Research Room" }).waitFor();
  const initial = await inspectLayout();
  if (initial.minimumFont < 12) throw new Error(`Research Room text is too small: ${initial.minimumFont}px`);
  if (initial.horizontalOverflow > 2) throw new Error(`Research Room overflows by ${initial.horizontalOverflow}px.`);

  await page.getByLabel("Steam 品类检索词（可选）").fill("action roguelike");
  await page.getByRole("button", { name: /运行 AI 品类调研/ }).click();
  await page.getByText("Risk Loop", { exact: true }).waitFor();
  await page.getByText("外部事实", { exact: true }).waitFor();
  await page.getByText("AI 推断与反证", { exact: true }).waitFor();
  const results = await inspectLayout();
  if (results.minimumFont < 12) throw new Error(`Research results text is too small: ${results.minimumFont}px`);
  if (results.horizontalOverflow > 2) throw new Error(`Research results overflow by ${results.horizontalOverflow}px.`);

  await page.getByRole("button", { name: /带反证推进到 G0/ }).click();
  await page.locator(".nav-item.active").filter({ hasText: "Director Studio" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("button", { name: "调研证据", exact: true }).click();
  await page.getByRole("button", { name: /确认当前宪章并放行 G0/ }).click();
  await page.locator(".nav-item.active").filter({ hasText: "Director Studio" }).waitFor();

  const state = runtime.research.stateFor(project.id);
  if (!state.g0ApprovalFresh || runtime.graph.getProject(project.id).stage !== "G1") {
    throw new Error("Human R0 decision and G0 confirmation did not advance the project.");
  }
  if (runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")?.status !== "passed") {
    throw new Error("G0 gate did not pass after confirmed research and charter.");
  }

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("button", { name: "调研证据", exact: true }).click();
  await page.getByText("G0 已确认", { exact: true }).waitFor();
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12) throw new Error(`Laptop Research Room text is too small: ${laptop.minimumFont}px`);
  if (laptop.horizontalOverflow > 2) throw new Error(`Laptop Research Room overflows by ${laptop.horizontalOverflow}px.`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        defaultEntry: "board-room-research-evidence",
        realSnapshotLedger: true,
        factsAndInferencesSeparated: true,
        humanR0Decision: true,
        humanG0Confirmation: true,
        stageAfterConfirmation: "G1",
        minimumVisibleFontPx: results.minimumFont,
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
