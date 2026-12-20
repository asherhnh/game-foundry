import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-experiment-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
const runtime = createFoundry(tempRoot, { seed: true });
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  const project = runtime.graph.listProjects().find((item) => item.name === "Ember Ring")!;
  const proposal = await runtime.director.propose("让释放窗口更值得等待", runtime.graph.getState(project.id));
  const scenario = runtime.iterations.createScenario({
    projectId: project.id,
    name: "回响与取舍窗口",
    proposal
  });

  const created = createFoundryServer(runtime, "experiment-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Experiment UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  let expectRejectedPatch = false;
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (expectRejectedPatch && message.text().includes("400")) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) === 0) {
    await page.getByRole("button", { name: /浏览示例项目/ }).click();
    const details = page.locator(".sample-projects");
    if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
    await page.locator(".project-card.sample").filter({ hasText: "Ember Ring" }).getByRole("button", { name: "打开示例" }).click();
  }
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
  await page.getByRole("heading", { name: "Experiment Lab" }).waitFor();

  // 1) 创建回响实验（G2 回响验收需要的 evidenceKind=echo，此前 UI 无法创建）。
  if ((await page.getByLabel("新实验证据类型").inputValue()) !== "player_behavior") {
    throw new Error("Default experiment evidence kind should be player_behavior.");
  }
  await page.getByLabel("实验绑定推演").selectOption(scenario.id);
  await page.getByLabel("新实验证据类型").selectOption("echo");
  await page.getByRole("button", { name: "建立回响实验" }).click();
  await page.getByRole("heading", { name: "回响验证：回响与取舍窗口" }).waitFor();
  await page.getByText("回响证据 · echo").first().waitFor();
  await page.getByText("ECHO · POSITIVE", { exact: true }).waitFor();
  const createdExperiment = runtime.experiments.list(project.id).find((item) => item.scenarioId === scenario.id && item.evidenceKind === "echo");
  if (!createdExperiment) throw new Error("Echo experiment was not created through the UI.");
  if (createdExperiment.requiredParticipants !== 2) throw new Error(`Unexpected default sample floor: ${createdExperiment.requiredParticipants}`);

  // 2) 在第一条观察前编辑实验设计：名称、目标玩家、样本下限、假设与三种信号。
  await page.getByRole("button", { name: "编辑实验设计" }).click();
  await page.locator(".experiment-design-editor").waitFor();
  await page.getByLabel("实验名称").fill("回响验证：余烬窗口的难忘瞬间");
  await page.getByLabel("目标玩家").fill("玩过当前切片的目标玩家；保留原话");
  await page.getByLabel("样本下限").fill("3");
  await page.getByLabel("可证伪假设").fill("玩家能复述一次等待释放的取舍，而不只是记得画面或按钮。");
  await page.getByLabel("预期行为信号").fill("能主动说出一次等待或释放的具体取舍");
  await page.getByLabel("负面信号").fill("只记得按钮和颜色，说不出任何决策");
  await page.getByLabel("模糊信号").fill("只说还不错，但需要主持人提示才能回忆");
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "experiment-design-editor.png") });
  }
  const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
  if (overflow > 2) throw new Error(`Experiment design editor overflows horizontally by ${overflow}px.`);
  await page.getByRole("button", { name: "保存实验设计" }).click();
  await page.locator(".experiment-design-editor").waitFor({ state: "detached", timeout: 15_000 });
  await page.getByRole("heading", { name: "回响验证：余烬窗口的难忘瞬间" }).waitFor();
  await page.getByText("玩过当前切片的目标玩家；保留原话 · 回响证据 · echo · 样本下限 3 名不同参与者").waitFor();
  await page.getByText("能主动说出一次等待或释放的具体取舍").waitFor();
  const edited = runtime.experiments.get(createdExperiment.id);
  if (
    edited.name !== "回响验证：余烬窗口的难忘瞬间" ||
    edited.targetPlayers !== "玩过当前切片的目标玩家；保留原话" ||
    edited.requiredParticipants !== 3 ||
    edited.hypothesis !== "玩家能复述一次等待释放的取舍，而不只是记得画面或按钮。" ||
    edited.positiveSignal !== "能主动说出一次等待或释放的具体取舍" ||
    edited.negativeSignal !== "只记得按钮和颜色，说不出任何决策" ||
    edited.ambiguousSignal !== "只说还不错，但需要主持人提示才能回忆"
  ) {
    throw new Error(`Experiment design edits were not persisted: ${JSON.stringify(edited)}`);
  }
  if (edited.evidenceKind !== "echo") throw new Error("Editing the experiment changed its evidence kind unexpectedly.");

  // 3) 记录第一条观察后自动锁定，界面不再提供编辑且服务端拒绝事后改标准。
  await page.locator(".observation-entry .wide-field").filter({ hasText: "观察到的行为" }).locator("textarea").fill("停手等待下一次机会后才释放，并说出了自己的取舍。");
  await page.locator(".observation-entry .wide-field").filter({ hasText: "玩家原话" }).locator("input").fill("这次我等到更稳的时候才放。");
  await page.getByRole("button", { name: "记录这次观察" }).click();
  await page.locator(".observation-row").waitFor({ timeout: 15_000 });
  await page.getByText("已有观察记录，实验设计已锁定；如需修改判定标准，请新建实验。").waitFor();
  if ((await page.getByRole("button", { name: "编辑实验设计" }).count()) !== 0) {
    throw new Error("Experiment remained editable after the first observation.");
  }
  expectRejectedPatch = true;
  const rejected = await page.evaluate(async (experimentId) => {
    const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
    const response = await fetch(`/api/experiments/${encodeURIComponent(experimentId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...(adminToken ? { "x-foundry-token": adminToken } : {}) },
      body: JSON.stringify({ hypothesis: "事后修改判定标准" })
    });
    return { status: response.status, body: await response.text() };
  }, createdExperiment.id);
  if (rejected.status === 200 || !rejected.body.includes("已锁定")) {
    throw new Error(`Server accepted a post-observation design edit: ${JSON.stringify(rejected)}`);
  }
  await page.waitForTimeout(120);
  expectRejectedPatch = false;

  // 4) 切回玩家行为类型时按钮恢复，且默认样本下限不会低于 2。
  await page.getByLabel("新实验证据类型").selectOption("player_behavior");
  await page.getByRole("button", { name: "建立试玩实验" }).waitFor();
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        echoExperimentCreated: createdExperiment.id,
        evidenceKind: edited.evidenceKind,
        designEditableBeforeObservation: true,
        designLockedAfterObservation: true,
        serverRejectedPostObservationEdit: true,
        sampleFloor: edited.requiredParticipants,
        horizontalOverflowPx: overflow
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
