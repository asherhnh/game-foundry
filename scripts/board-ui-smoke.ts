import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import type { ResearchComparable, ResearchConnector, ResearchSource } from "../src/core/research.js";
import { createFoundryServer } from "../src/server/app.js";

const fixture: { sources: ResearchSource[]; comparables: ResearchComparable[]; warnings: string[] } = {
  sources: [],
  comparables: [],
  warnings: []
};
for (let index = 0; index < 4; index += 1) {
  const sourceId = `rs_board_${index + 1}`;
  const url = `https://store.steampowered.com/app/${3000 + index}/`;
  const title = ["Risk Loop", "Short Run", "Heat Choice", "Last Window"][index];
  fixture.sources.push({
    id: sourceId,
    title: `${title} — Steam 商店`,
    url,
    publisher: `Fixture Studio ${index + 1}`,
    sourceType: "steam_store",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    contentSha256: `${index + 2}`.repeat(64),
    excerpt: `${title} is a single-player action roguelike built around short risk-reward runs.`,
    snapshot: { appId: String(3000 + index), title }
  });
  fixture.comparables.push({
    appId: String(3000 + index),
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
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-board-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true, researchConnector });
  const project = runtime.graph.createProject("董事会界面验收", undefined, { description: "单人动作 roguelike，用短局验证风险判断" });
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "board-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Board UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  const httpErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() < 400) return;
    void response
      .text()
      .catch(() => "")
      .then((body) => httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()} ${body.slice(0, 500)}`));
  });
  const inspectLayout = () =>
    page.evaluate(() => {
      const sizes: number[] = [];
      const below12: Array<{ tag: string; className: string; text: string; fontSize: string }> = [];
      for (const element of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || !element.textContent?.trim()) continue;
        if (element.children.length === 0) {
          const size = parseFloat(style.fontSize);
          sizes.push(size);
          if (size < 12 && below12.length < 20) {
            below12.push({
              tag: element.tagName.toLowerCase(),
              className: element.className,
              text: (element.textContent ?? "").trim().slice(0, 80),
              fontSize: style.fontSize
            });
          }
        }
      }
      return {
        minimumFont: Math.min(...sizes),
        below12,
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        documentScroll: Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
      };
    });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Board Room" }).waitFor();
  await page.locator(".agent-workspace").waitFor();
  await page.getByText("第一次董事会", { exact: true }).waitFor();
  for (const label of ["我只有一个模糊想法", "帮我比较两个方向", "我已经有一个点子"]) {
    if ((await page.getByRole("button", { name: label, exact: true }).count()) === 0) throw new Error(`Missing Board cold-start chip: ${label}`);
  }
  const desktop = await inspectLayout();
  if (desktop.minimumFont < 12 || desktop.horizontalOverflow > 2) throw new Error(`Board Room layout invalid: ${JSON.stringify(desktop)}`);

  // 冷启动：只通过对话整理和修改授权摘要，不出现表单；人只点一次确认。
  await page.getByLabel("Agent 消息").fill("我只有一个模糊想法：单机动作肉鸽，每周 10 小时，预算 500 元，4 周内做出可发布小作品。");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.locator(".mandate-draft-card").waitFor({ timeout: 20_000 });
  if ((await page.locator(".mandate-draft-card input, .mandate-draft-card textarea, .mandate-draft-card select").count()) !== 0) {
    throw new Error("Mandate must be conversational and must not render a form.");
  }
  const firstMandateSummary = await page.locator(".mandate-draft-card").innerText();
  if (!firstMandateSummary.includes("每周 10 小时") || !firstMandateSummary.includes("¥500") || !firstMandateSummary.includes("不发送给模型")) {
    throw new Error(`Mandate summary did not reflect the conversation: ${firstMandateSummary}`);
  }
  await page.getByLabel("Agent 消息").fill("预算改成 800 元，每周改成 12 小时，总工时 48 小时，允许把金额明细发给模型分析。");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.locator(".mandate-draft-card").filter({ hasText: "每周 12 小时" }).waitFor({ timeout: 20_000 });
  const updatedMandateSummary = await page.locator(".mandate-draft-card").innerText();
  if (!updatedMandateSummary.includes("¥800") || !updatedMandateSummary.includes("总工时 48 小时") || !updatedMandateSummary.includes("允许把金额明细交给模型分析")) {
    throw new Error(`Conversational Mandate correction did not merge: ${updatedMandateSummary}`);
  }
  await page.getByRole("button", { name: "确认授权，继续判断" }).click();
  await page.locator(".mandate-draft-card").waitFor({ state: "detached", timeout: 15_000 });
  const confirmedMandate = runtime.board.getMandate(project.id);
  if (confirmedMandate?.version !== 1 || confirmedMandate?.cashBudgetCents !== 80000 || confirmedMandate?.weeklyHours !== 12 || confirmedMandate?.totalHours !== 48 || confirmedMandate?.financialPrivacy !== false) {
    throw new Error("Mandate was not confirmed through the Board Room UI.");
  }
  await page.getByLabel("Agent 消息").fill("把现金预算改成 900 元。");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.getByRole("button", { name: "确认修改授权书" }).waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "确认修改授权书" }).click();
  await page.locator(".agent-receipt.done").filter({ hasText: /已完成：修改投资授权书/ }).waitFor({ timeout: 15_000 });
  if (runtime.board.getMandate(project.id)?.cashBudgetCents !== 90000 || runtime.board.getMandate(project.id)?.version !== 2) {
    throw new Error("Conversational Mandate change was not applied through confirmation.");
  }

  // 明确要求调研 → T1 自动执行 → R0 brief ready 自动生成 BoardMemo。
  await page.getByLabel("Agent 消息").fill("帮我调研这个方向，先看市场样本和最强反证。");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.locator(".board-memo-card").waitFor({ timeout: 30_000 });
  await page.getByText(/建议：/).first().waitFor();
  if ((await page.locator(".board-option").count()) !== 3) throw new Error("BoardMemo did not render three options.");
  if (!(await page.locator(".board-memo-card").innerText()).includes("KILL")) throw new Error("BoardMemo missing kill criteria section.");
  const afterResearch = runtime.board.getState(project.id);
  if (afterResearch.reviews.length !== 1 || afterResearch.reviews[0].triggerType !== "r0_brief_ready" || afterResearch.reviews[0].status !== "ready") {
    throw new Error(`Automatic r0 brief Board review missing: ${JSON.stringify(afterResearch.reviews.map((item) => [item.triggerType, item.status]))}`);
  }
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "board-room-memo.png") });

  // 无新变化手动召开 → 无需复议，不新增纪要。
  await page.getByRole("button", { name: "召开董事会", exact: true }).click();
  await page.getByText(/无需复议/).first().waitFor({ timeout: 15_000 });
  if (runtime.board.getState(project.id).reviews.length !== 1) throw new Error("No-change manual review generated a new memo.");

  // 覆盖建议必须填理由；人拍板后生成批准的论题版本并保留 Board 异议。
  await page.locator(".board-option").last().click();
  await page.getByLabel("覆盖建议理由").waitFor();
  await page.getByLabel("覆盖建议理由").fill("先用更便宜的验证确认需求，再决定是否追加投入。");
  await page.getByLabel("附加条件").fill("只验证一个最弱假设");
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "board-room-override.png") });
  await page.getByRole("button", { name: /确认决定：/ }).click();
  await page.locator(".board-memo-card").waitFor({ state: "detached", timeout: 15_000 });
  const decided = runtime.board.getState(project.id);
  if (decided.decisions.length !== 1 || !decided.decisions[0].overrideReason.includes("更便宜的验证")) throw new Error("Override reason was not recorded.");
  if (!decided.decisions[0].boardReservation || decided.thesis?.status !== "approved") throw new Error("Board decision did not create an approved thesis.");

  // 和 Board 对话生成 G0 宪章草案 → T2 人确认提交主线。
  await page.getByLabel("Agent 消息").fill("基于当前调研起草 G0 宪章草案。");
  await page.getByRole("button", { name: "发送消息" }).click();
  const confirmPatchButton = page.getByRole("button", { name: /确认提交主线 r/ });
  await confirmPatchButton.waitFor({ timeout: 20_000 });
  const revisionBeforeCommit = runtime.graph.getProject(project.id).revision;
  await confirmPatchButton.click();
  await page.locator(".agent-receipt.done").filter({ hasText: /已完成：提交设计草案/ }).waitFor({ timeout: 15_000 });
  const stateAfterCommit = runtime.graph.getState(project.id);
  if (stateAfterCommit.project.revision !== revisionBeforeCommit + 1) throw new Error("Confirmed DesignPatch did not advance revision.");
  for (const type of ["charter", "promise", "pillar", "loop"]) {
    if (!stateAfterCommit.nodes.some((node) => node.type === type)) throw new Error(`G0 draft missing ${type} node.`);
  }

  // 调研证据页仍是原有人工 R0 决策 + G0 确认入口。
  await page.getByRole("button", { name: "调研证据", exact: true }).click();
  await page.getByRole("heading", { name: "Research Room" }).waitFor();
  await page.getByRole("button", { name: /带反证推进到 G0/ }).click();
  await page.locator(".nav-item.active").filter({ hasText: "Director Studio" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("heading", { name: "Board Room" }).waitFor();
  await page.getByRole("button", { name: "调研证据", exact: true }).click();
  await page.getByRole("heading", { name: "Research Room" }).waitFor();
  await page.getByRole("button", { name: /确认当前宪章并放行 G0/ }).click();
  await page.locator(".nav-item.active").filter({ hasText: "Director Studio" }).waitFor();
  if (!runtime.research.stateFor(project.id).g0ApprovalFresh || runtime.graph.getProject(project.id).stage !== "G1") {
    throw new Error("Human R0/G0 decision did not advance project to G1.");
  }

  // G0 后第一个 G1 实验结论 → 自动复议，引用上一版论题/决议。
  const experiment = runtime.experiments.create({
    projectId: project.id,
    name: "首个 G1 实验",
    hypothesis: "目标玩家会主动等待并选择释放窗口。",
    targetPlayers: "首次接触玩家",
    positiveSignal: "主动等待并释放",
    negativeSignal: "无脑连点",
    ambiguousSignal: "说不清",
    requiredParticipants: 2
  });
  runtime.experiments.addObservation({ experimentId: experiment.id, participant: "P1", phase: "core_loop", behavior: "主动等待后释放", quote: "我在等更好的时机", signal: "positive" });
  runtime.experiments.addObservation({ experimentId: experiment.id, participant: "P2", phase: "core_loop", behavior: "同样等待并解释取舍", quote: "晚一点放更稳", signal: "positive" });
  runtime.experiments.decideOutcome(experiment.id, "passed");
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("heading", { name: "Board Room" }).waitFor();
  await page.locator(".board-memo-card").waitFor({ timeout: 20_000 });
  await page.getByText(/首个 G1 实验结论/).first().waitFor();
  await page.locator(".board-previous-check").waitFor();
  const finalBoard = runtime.board.getState(project.id);
  if (!finalBoard.reviews.some((review) => review.triggerType === "first_experiment_outcome" && review.status === "ready")) {
    throw new Error("Post-G0 experiment outcome did not create an automatic Board review.");
  }

  // 上下文查看器看到当前参数、估算 tokens、模型与只读提示。
  await page.getByRole("button", { name: "查看上下文" }).click();
  await page.getByRole("region", { name: "本次带给 Agent 的参数" }).waitFor();
  const contextText = await page.getByRole("region", { name: "本次带给 Agent 的参数" }).innerText();
  if (!contextText.includes("将发送给") || !contextText.includes("估算") || !contextText.includes("金额明细可用于本次分析")) {
    throw new Error(`Context inspector missing expected transparency fields: ${contextText}`);
  }
  await page.getByRole("button", { name: "关闭上下文" }).click();

  // Project Agent 线程跨房间延续：先在 Director Studio 发消息，再到其他房间的 overlay 抽屉继续同一线程。
  await page.locator(".nav-item").filter({ hasText: "Director Studio" }).click();
  await page.getByLabel("Agent 消息").waitFor();
  await page.getByLabel("Agent 消息").fill("我现在最该做什么？");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.locator(".agent-message.user").filter({ hasText: "我现在最该做什么？" }).waitFor({ timeout: 20_000 });
  await page.locator(".nav-item").filter({ hasText: "Systems & Numbers" }).click();
  await page.locator(".agent-dock-pill").waitFor();
  await page.getByRole("button", { name: "打开全局 Agent" }).click();
  const dock = page.getByRole("dialog", { name: "全局 Agent" });
  await dock.waitFor();
  await dock.getByLabel("Agent 消息").waitFor();
  await dock.locator(".agent-message.user").filter({ hasText: "我现在最该做什么？" }).waitFor();
  await dock.getByRole("button", { name: "提交董事会复议" }).first().click();
  await dock.getByText(/无需复议/).waitFor({ timeout: 15_000 });
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "agent-dock-overlay.png") });
  await dock.getByRole("button", { name: "关闭全局 Agent" }).click();

  // 1100×820 布局：无页面级溢出、最小字号 ≥12。
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".nav-item").filter({ hasText: "Board Room" }).click();
  await page.getByRole("heading", { name: "Board Room" }).waitFor();
  await page.locator(".board-memo-card").waitFor({ timeout: 10_000 }).catch(() => undefined);
  const laptop = await inspectLayout();
  if (laptop.minimumFont < 12 || laptop.horizontalOverflow > 2 || laptop.documentScroll > 2) {
    throw new Error(`Board Room laptop layout invalid: ${JSON.stringify(laptop)}`);
  }
  if (process.env.FOUNDRY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "board-room-laptop.png") });
  if (errors.length || httpErrors.length) throw new Error(`Browser errors:\n${[...httpErrors, ...errors].join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        mandateConfirmed: true,
        researchRunAuto: true,
        automaticR0BoardMemo: true,
        noChangeNoMemo: true,
        overrideRecorded: true,
        g0DraftConfirmed: true,
        humanG0Confirmed: true,
        postG0AutomaticReview: true,
        contextInspectorTransparent: true,
        globalDockOverlay: true,
        minimumVisibleFontPx: desktop.minimumFont,
        laptopOverflowPx: laptop.horizontalOverflow,
        finalStage: runtime.graph.getProject(project.id).stage,
        reviews: runtime.board.getState(project.id).reviews.length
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
