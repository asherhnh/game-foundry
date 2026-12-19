import { chromium } from "playwright-core";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  const sourceId = `rs_slice_ui_${index + 1}`;
  const url = `https://store.steampowered.com/app/${4000 + index}/`;
  fixture.sources.push({
    id: sourceId,
    title: `Fixture Comparable ${index + 1}`,
    url,
    publisher: "Fixture Studio",
    sourceType: "steam_store",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    contentSha256: `${index + 5}`.repeat(64),
    excerpt: "Action roguelike comparable.",
    snapshot: { appId: String(4000 + index) }
  });
  fixture.comparables.push({
    appId: String(4000 + index),
    title: `Fixture Comparable ${index + 1}`,
    url,
    sourceId,
    developers: ["Fixture Studio"],
    publishers: ["Fixture Studio"],
    releaseDate: "2025-01-01",
    comingSoon: false,
    isFree: false,
    priceUsd: 12.99,
    discountPercent: 0,
    genres: ["Action", "Indie"],
    categories: ["Single-player"],
    recommendationsTotal: 1200,
    shortDescription: "Action roguelike comparable."
  });
}
const researchConnector: ResearchConnector = {
  async searchComparables() {
    return structuredClone(fixture);
  }
};

const baseGraphPatch = {
  id: "patch_slice_ui_base",
  baseRevision: 1,
  title: "建立 G1 基线",
  rationale: "为 G2 界面验收提供已通过 G1 的项目。",
  confidence: 0.8,
  assumptions: [],
  operations: [
    { kind: "add_node", node: { id: "charter:ui", type: "charter", title: "切片界面验收", subtitle: "宪章", data: {} } },
    { kind: "add_node", node: { id: "promise:ui", type: "promise", title: "短局风险判断", subtitle: "承诺", data: {} } },
    { kind: "add_node", node: { id: "pillar:ui", type: "pillar", title: "有代价的选择", subtitle: "支柱", data: { observableSignal: "玩家主动等待高风险窗口" } } },
    { kind: "add_node", node: { id: "loop:ui", type: "loop", title: "观察—冒险—兑现", subtitle: "循环", data: { pacingPattern: "每轮 30 秒" } } },
    { kind: "add_node", node: { id: "mechanic:ui", type: "mechanic", title: "蓄热与释放", subtitle: "机制", data: { playerVerb: "蓄热并选择释放", tension: "收益与过热", feedback: "热量条与音效" } } },
    { kind: "add_node", node: { id: "experiment:ui", type: "experiment", title: "风险窗口是否可读", subtitle: "实验", data: { signals: ["玩家主动等待高风险窗口"] } } },
    { kind: "add_edge", edge: { id: "e:m-l", from: "mechanic:ui", to: "loop:ui", type: "produces" } },
    { kind: "add_edge", edge: { id: "e:l-p", from: "loop:ui", to: "promise:ui", type: "supports" } },
    { kind: "add_edge", edge: { id: "e:p-pi", from: "promise:ui", to: "pillar:ui", type: "supports" } },
    { kind: "add_edge", edge: { id: "e:ex-m", from: "experiment:ui", to: "mechanic:ui", type: "validates" } }
  ]
};

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-slice-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: false, researchConnector });
  const project = runtime.graph.createProject("G2 界面验收项目", undefined, {
    description: "单人动作 roguelike，用短局验证风险判断"
  });
  runtime.graph.applyPatch(project.id, baseGraphPatch);
  const researched = await runtime.research.run(project.id, { query: "action roguelike" });
  runtime.research.decide(project.id, researched.brief!.id, "proceed");
  runtime.research.confirmG0(project.id, researched.brief!.id);
  const state = runtime.graph.getState(project.id);
  runtime.evidence.attach(project.id, {
    id: "ev:slice-ui:technical",
    graphRevision: state.project.revision,
    kind: "technical",
    status: "passed",
    subjectIds: ["mechanic:ui"],
    dependencyIds: [],
    environmentDigest: "slice-ui",
    artifactUri: "foundry://fixture/g1-technical.json",
    artifactSha256: "c".repeat(64),
    report: { summary: "G1 technical fixture" }
  });
  runtime.evidence.attach(project.id, {
    id: "ev:slice-ui:player",
    graphRevision: state.project.revision,
    kind: "player_behavior",
    status: "passed",
    subjectIds: ["mechanic:ui"],
    dependencyIds: [],
    environmentDigest: "slice-ui",
    artifactUri: "foundry://fixture/g1-player.json",
    artifactSha256: "d".repeat(64),
    report: { summary: "G1 player fixture" }
  });
  if (runtime.evidence.gates(project.id).find((gate) => gate.gate === "G1")?.status !== "passed") {
    throw new Error(`Slice UI fixture did not reach passed G1: ${JSON.stringify(runtime.evidence.gates(project.id)[1])}`);
  }
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "slice-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Slice UI server did not bind.");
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
  await page.getByRole("heading", { name: "G2 界面验收项目" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Slice Room" }).click();
  await page.getByRole("heading", { name: "Slice Room" }).waitFor();
  await page.getByRole("button", { name: /启动 G2 垂直切片/ }).click();
  await page.getByText("01 · 切片合同", { exact: true }).waitFor();
  await page.getByRole("button", { name: /冻结切片合同/ }).click();
  await page.getByText("切片合同已冻结；现在可以记录真实检查、回响、品质样例与产能。", { exact: true }).waitFor();
  await page.getByRole("tab", { name: /技术与玩家证据/ }).click();

  const echoExperiment = runtime.experiments.create({
    projectId: project.id,
    name: "G2 回响验证",
    hypothesis: "玩家能说出一次记住的风险兑现瞬间",
    targetPlayers: "首次接触目标玩家",
    positiveSignal: "玩家主动描述记住的瞬间",
    negativeSignal: "玩家说不出任何瞬间",
    ambiguousSignal: "只能复述规则",
    evidenceKind: "echo",
    requiredParticipants: 1,
    subjectIds: ["mechanic:ui"]
  });
  runtime.experiments.addObservation({
    experimentId: echoExperiment.id,
    participant: "E1",
    phase: "exit",
    behavior: "主动描述在过热前一刻释放并翻盘",
    quote: "我记得差一点爆掉那次",
    signal: "positive"
  });
  runtime.experiments.decideOutcome(echoExperiment.id, "passed");
  const slicePlayerExperiment = runtime.experiments.create({
    projectId: project.id,
    name: "G2 切片真人行为验收",
    hypothesis: "首次接触玩家无需提示完成两轮并主动选择高风险窗口",
    targetPlayers: "首次接触目标玩家",
    positiveSignal: "无需提示完成两轮并主动等待风险窗口",
    negativeSignal: "无法理解目标或退出",
    ambiguousSignal: "完成但无法解释选择",
    evidenceKind: "player_behavior",
    requiredParticipants: 2,
    subjectIds: ["mechanic:ui"]
  });
  for (const participant of ["P1", "P2"]) {
    runtime.experiments.addObservation({
      experimentId: slicePlayerExperiment.id,
      participant,
      phase: "core_loop",
      behavior: "无需提示完成两轮并主动等待高风险窗口",
      quote: "我想再等一轮再放",
      signal: "positive"
    });
  }
  runtime.experiments.decideOutcome(slicePlayerExperiment.id, "passed");

  await page.getByLabel("技术检查摘要").fill("Windows 11 键盘输入完成两轮核心循环，1280×720 无输入丢失。");
  await page.getByRole("button", { name: /记录检查/ }).click();
  await page.getByText("技术检查已写入 Evidence。", { exact: true }).waitFor();
  await page.getByLabel("技术检查类型").selectOption("performance");
  await page.getByLabel("技术检查摘要").fill("1280×720 实测平均 60 FPS，未见阻断卡顿。");
  await page.getByRole("button", { name: /记录检查/ }).click();
  await page.getByText("当前缺少有效的切片技术检查", { exact: false }).waitFor({ state: "detached" }).catch(() => undefined);

  for (const participant of ["H1", "H2", "H3"]) {
    runtime.slices.recordHookObservation(project.id, {
      participant,
      firstContact: true,
      understand: true,
      remembersMoment: true,
      wantsContinue: true,
      canDescribe: true,
      quote: "会告诉朋友，这是在爆掉边缘决定何时释放的小游戏。"
    });
  }
  await page.getByRole("tab", { name: /最终品质样例/ }).click();
  const samplePath = path.join(project.workspacePath!, "labs", "vertical-slice", "final-quality.png");
  mkdirSync(path.dirname(samplePath), { recursive: true });
  writeFileSync(samplePath, "real-slice-final-quality-artifact-v1", "utf8");
  await page.getByLabel("品质样例相对路径").fill("labs/vertical-slice/final-quality.png");
  await page.getByRole("button", { name: /登记摘要/ }).click();
  await page.getByText(/SHA-256/).first().waitFor();
  await page.getByLabel("品质确认备注").fill("接受该品质样例作为正式生产基线");
  await page.getByRole("button", { name: /接受品质样例/ }).click();
  await page.getByText("人已接受最终品质样例", { exact: false }).waitFor();
  await page.getByRole("tab", { name: /产能与可砍顺序/ }).click();
  await page.getByRole("button", { name: /保存并重算产能/ }).click();
  await page.getByText(/正常预测已超产能|在可用产能内/).waitFor();

  await page.getByRole("button", { name: "刷新" }).click();
  await page.getByRole("tab", { name: /G2 验收/ }).click();
  await page.getByRole("heading", { name: "所有 G2 验收条件已成立" }).waitFor();
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({
      path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "slice-room.png"),
      fullPage: true
    });
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12) throw new Error(`Slice Room text is too small: ${desktop.minimumFont}px`);
  if (desktop.horizontalOverflow > 2) throw new Error(`Slice Room overflows by ${desktop.horizontalOverflow}px.`);
  if (desktop.documentOverflowY > 2) throw new Error(`Slice Room scrolls the document: ${JSON.stringify(desktop)}`);
  const advanceBox = await page.getByRole("button", { name: /放行 G2 并进入 G3/ }).boundingBox();
  if (!advanceBox || advanceBox.y < 0 || advanceBox.y + advanceBox.height > 1000) {
    throw new Error(`Slice Room gate action is not visible in the first viewport: ${JSON.stringify(advanceBox)}`);
  }
  await page.getByRole("button", { name: /放行 G2 并进入 G3/ }).click();
  await page.getByText("G2 已通过 · 已进入 G3", { exact: true }).waitFor();

  const after = runtime.slices.stateFor(project.id);
  if (runtime.graph.getProject(project.id).stage !== "G3" || after.slice?.status !== "approved") {
    throw new Error("G2 did not advance to G3 after human confirmation.");
  }

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Production Room" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Slice Room" }).click();
  await page.getByRole("heading", { name: "Slice Room" }).waitFor();
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12) throw new Error(`Laptop Slice Room text is too small: ${laptop.minimumFont}px`);
  if (laptop.horizontalOverflow > 2) throw new Error(`Laptop Slice Room overflows by ${laptop.horizontalOverflow}px.`);
  if (laptop.documentOverflowY > 2) throw new Error(`Laptop Slice Room scrolls the document: ${JSON.stringify(laptop)}`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        g2Started: true,
        contractFrozen: true,
        platformChecksRecorded: true,
        echoBound: true,
        hookVerified: true,
        qualityHashApproved: true,
        capacityForecastSaved: true,
        g2GatePassed: true,
        advancedToStage: "G3",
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
