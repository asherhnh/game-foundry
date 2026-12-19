import { chromium } from "playwright-core";

const url = process.env.FOUNDRY_URL ?? "http://127.0.0.1:4317";
const executablePath = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const screenshotDir = process.env.FOUNDRY_SCREENSHOT_DIR;
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
const page = await context.newPage();
const errors: string[] = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
if ((await page.getByRole("heading", { name: "从你的项目开始。" }).count()) > 0) {
  await page.getByRole("button", { name: /浏览示例项目/ }).click();
} else if ((await page.getByRole("heading", { name: "Lantern Measure · Holdout" }).count()) === 0) {
  await page.getByRole("button", { name: "打开项目中心" }).click();
}
if ((await page.locator(".project-modal").count()) > 0) {
  const details = page.locator(".sample-projects");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  await page.locator(".project-card.sample").filter({ hasText: "Lantern Measure" }).getByRole("button", { name: "打开示例" }).click();
}
await page.getByRole("heading", { name: "Lantern Measure · Holdout" }).waitFor();

await page.locator(".prompt-box textarea").fill("把量水谜题换一个容量和目标都不同的版本");
await page.getByRole("button", { name: /发送/ }).click();
await page.getByText("把 5/3 量水谜题换成 7/4，目标改为 5 升", { exact: true }).waitFor();
await page.getByRole("button", { name: /放入 Iteration Lab 推演/ }).click();
await page.getByRole("heading", { name: "Iteration Lab" }).waitFor();
await page.getByText("LAB ADAPTER · jug_puzzle · LIVE ENGINE").waitFor();
await page.getByRole("button", { name: /运行机制搜索/ }).click();
await page.getByText("已淘汰，不进入 Godot 试验").waitFor();
await page.getByText("搜索候选 · 8/5 量 6 · 8 回合", { exact: true }).waitFor();
await page.getByText("回合上限内无解").waitFor();
await page.getByText("回合宽裕到失去压力").waitFor();
await page.locator(".search-report-counts", { hasText: /1\s*历史已验/ }).waitFor();
if ((await page.locator(".search-survivor").count()) !== 2) {
  throw new Error("The just-created jug_ten scenario was not remembered by search.");
}
await page.getByRole("button", { name: /创建前 2 名幸存者锦标赛/ }).click();
await page.getByText("2 个候选 · 0/2 达到 2 条 · 共 0 条真实轨迹").waitFor();
await page.getByText("RANDOMIZED BLIND PAIR PLAN").waitFor();
if (
  (await page.getByRole("button", { name: "打开纯玩家入口·练习", exact: true }).count()) !== 1 ||
  (await page.getByRole("button", { name: "打开纯玩家入口", exact: true }).count()) !== 0
) {
  throw new Error("Blind pair plan should expose only the fixed practice trial before P1 starts.");
}
if (!(await page.getByRole("button", { name: /比较配对试验/ }).isDisabled())) {
  throw new Error("Tournament comparison should stay disabled until two real traces exist.");
}
const playerTicket = await page.evaluate(async () => {
  const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
  if (!adminToken) throw new Error("Admin token meta is missing.");
  const response = await fetch("/api/player/tickets", {
    method: "POST",
    headers: { "content-type": "application/json", "x-foundry-token": adminToken },
    body: JSON.stringify({ projectId: "holdout_lantern_jug" })
  });
  const payload = (await response.json()) as { ticket?: string; error?: string };
  if (!response.ok || !payload.ticket) throw new Error(payload.error ?? "Player ticket issue failed.");
  return payload.ticket;
});
const playerPage = await context.newPage();
await playerPage.goto(`${url}/?player=1&projectId=holdout_lantern_jug#ticket=${encodeURIComponent(playerTicket)}`, {
  waitUntil: "networkidle"
});
await playerPage.getByText("固定练习局 · 不计分", { exact: true }).waitFor();
await playerPage.getByRole("button", { name: "打开游戏" }).waitFor();
if ((await playerPage.locator('meta[name="foundry-admin-token"]').count()) !== 0) {
  throw new Error("Player page received the admin bootstrap token.");
}
const playerStateAttempt = await playerPage.evaluate(async () => fetch("/api/state").then((response) => response.status));
if (playerStateAttempt !== 401) throw new Error(`Player page reached admin state API with ${playerStateAttempt}.`);
const playerText = await playerPage.locator("body").innerText();
if (/搜索候选|预期信号|推荐|5\/3|7\/4/.test(playerText)) {
  throw new Error(`Pure player entry leaked facilitator-only information:\n${playerText}`);
}
if (new URL(playerPage.url()).hash !== "") {
  throw new Error("Player ticket fragment was not scrubbed from the address bar.");
}
if (screenshotDir) await playerPage.screenshot({ path: `${screenshotDir}/foundry-player-entry.png`, fullPage: true });
await playerPage.reload({ waitUntil: "networkidle" });
await playerPage.getByText(/缺少受限期票/).waitFor();
await playerPage.close();
await page.getByRole("button", { name: /去 Experiment Lab 启动双壶量水实验/ }).click();
await page.getByRole("heading", { name: "Experiment Lab" }).waitFor();
await page.getByRole("button", { name: /建立试玩实验/ }).click();
await page.getByRole("heading", { name: /试玩验证/ }).waitFor();

const scripted = await page.evaluate(async () => {
  const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
  if (!adminToken) throw new Error("Admin token meta is missing.");
  const headers = { "content-type": "application/json", "x-foundry-token": adminToken };
  const state = (await fetch("/api/state?projectId=holdout_lantern_jug", { headers }).then((response) => response.json())) as {
    experiments: Array<{ id: string; name: string; status: string }>;
  };
  const experiment = state.experiments.find((item) => item.status === "running" && item.name.startsWith("试玩验证"));
  if (!experiment) throw new Error("No running holdout experiment.");
  const response = await fetch("/api/labs/jug_puzzle/capture-scripted", {
    method: "POST",
    headers,
    body: JSON.stringify({ experimentId: experiment.id })
  });
  const payload = (await response.json()) as { error?: string; session?: { status: string; summary?: { solved: boolean; finalTurns: number } } };
  if (!response.ok || !payload.session) throw new Error(payload.error ?? "Holdout scripted capture failed.");
  return payload.session;
});
if (scripted.status !== "captured" || !scripted.summary?.solved) {
  throw new Error(`Unexpected holdout scripted result: ${JSON.stringify(scripted)}`);
}

await page.getByRole("button", { name: "刷新" }).click();
await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
await page.getByText("轨迹已校验", { exact: true }).waitFor();
await page.getByText("脚本自检 · 双壶量水", { exact: true }).waitFor();
await page.getByText("自检预览：预期信号", { exact: true }).waitFor({ timeout: 15_000 });
await page.getByText("把 7/4 量水谜题压到 8 回合上限", { exact: true }).waitFor();
if ((await page.getByRole("button", { name: /并生成下一层/ }).count()) !== 0) {
  throw new Error("Scripted holdout self-test exposed a human decision button.");
}
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-holdout-capture.png`, fullPage: true });
if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      project: "holdout_lantern_jug",
      mechanism: "jug_puzzle",
      godotSolved: true,
      scriptedTurns: scripted.summary.finalTurns,
      directorReviewPreview: "positive",
      humanDecisionHidden: true
    },
    null,
    2
  )}\n`
);
await browser.close();
