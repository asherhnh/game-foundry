import { chromium } from "playwright-core";

const url = process.env.FOUNDRY_URL ?? "http://127.0.0.1:4317";
const executablePath = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const screenshotDir = process.env.FOUNDRY_SCREENSHOT_DIR;
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors: string[] = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) === 0) {
  if ((await page.getByRole("heading", { name: "从你的项目开始。" }).count()) > 0) {
    await page.getByRole("button", { name: /浏览示例项目/ }).click();
  } else {
    await page.getByRole("button", { name: "打开项目中心" }).click();
  }
  const details = page.locator(".sample-projects");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  await page.locator(".project-card.sample").filter({ hasText: "Ember Ring" }).getByRole("button", { name: "打开示例" }).click();
}
await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
await page.locator(".prompt-box textarea").fill("把过热做得更紧张，让玩家在贪刀和主动释放之间判断");
await page.getByRole("button", { name: /发送/ }).click();
await page.getByText("收紧过热机制的风险表达").waitFor();
await page.locator(".memory-used").getByText(/本轮已读取迭代记忆/).waitFor();
await page.getByRole("button", { name: /更纯粹/ }).click();
await page.getByRole("heading", { name: "让过热更硬核：停手才降温" }).waitFor();
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-proposal.png`, fullPage: true });
await page.getByRole("button", { name: /放入 Iteration Lab 推演/ }).click();
await page.getByRole("heading", { name: "Iteration Lab" }).waitFor();
await page.getByRole("heading", { name: "让过热更硬核：停手才降温" }).waitFor();
await page.getByText("被影响证据").waitFor();
await page.locator(".next-layer-input textarea").fill("把主动释放做成需要积攒的爆发，强化值得展示的一击");
await page.getByRole("button", { name: /生成下一层/ }).click();
await page.getByText("2 层补丁").waitFor();
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-iteration.png`, fullPage: true });
await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
await page.getByRole("heading", { name: "Experiment Lab" }).waitFor();
await page.getByRole("button", { name: /建立试玩实验/ }).click();
await page.getByRole("heading", { name: /试玩验证/ }).waitFor();
await page.locator(".observation-entry textarea").fill("每次都等热量满后立刻释放，从不继续贪刀");
await page.locator(".observation-entry .wide-field input").fill("反正满了就按，没什么好想的。");
await page.getByRole("button", { name: /记录这次观察/ }).click();
await page.locator(".observation-content blockquote").filter({ hasText: "反正满了就按" }).waitFor();
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-experiment.png`, fullPage: true });
if (!(await page.locator(".outcome-pass").isDisabled())) {
  throw new Error("Pass stayed enabled with only one distinct participant.");
}
await page.getByText("还差 1 名才能通过", { exact: false }).waitFor();
await page.locator(".observation-form-grid input").first().fill("P2");
await page.locator(".observation-form-grid select").nth(1).selectOption("positive");
await page.locator(".observation-entry textarea").fill("第一次过热后立即重试，并尝试晚一点释放");
await page.locator(".observation-entry .wide-field input").fill("再来一次，我想试试再贪一刀。");
await page.getByRole("button", { name: /记录这次观察/ }).click();
await page.locator(".observation-content").filter({ hasText: "第一次过热后立即重试" }).waitFor();
if (!(await page.locator(".outcome-pass").isDisabled())) {
  throw new Error("A 1 positive / 1 negative tie was allowed to pass.");
}
await page.getByText("未多于负面信号", { exact: false }).waitFor();
await page.locator(".observation-form-grid input").first().fill("P3");
await page.locator(".observation-form-grid select").nth(1).selectOption("positive");
await page.locator(".observation-entry textarea").fill("看到预警主动收手，热量回落后再继续攻击");
await page.locator(".observation-entry .wide-field input").fill("等它降一点再打，我知道什么时候该停。");
await page.getByRole("button", { name: /记录这次观察/ }).click();
await page.locator(".observation-content").filter({ hasText: "看到预警主动收手" }).waitFor();
if (await page.locator(".outcome-pass").isDisabled()) {
  throw new Error("Pass stayed disabled after positive behavior became the majority.");
}
await page.locator(".outcome-pass").click();
await page.getByText("OUTCOME RECORDED", { exact: true }).waitFor();
await page.getByRole("button", { name: /把观察反馈交给 Director/ }).click();
await page.getByRole("heading", { name: "Iteration Lab" }).waitFor();
await page.getByText("3 层补丁").waitFor();
await page.getByText("把“满了就按”改成破绽窗口押注", { exact: true }).waitFor();
await page.getByText("释放时机改变了固定阈值的结果").waitFor();
await page.getByRole("button", { name: /无头运行 opening_safe/ }).click();
await page.getByText("真实 Godot 无头运行通过").waitFor({ timeout: 20_000 });
const microMetrics = await page.locator(".microlab-metrics").innerText();
if (!/破绽释放\s*[1-9]/.test(microMetrics)) {
  throw new Error(`Opening-window policy did not record an opening-window release:\n${microMetrics}`);
}
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-microlab.png`, fullPage: true });
await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
await page.getByRole("heading", { name: "Experiment Lab" }).waitFor();
await page.getByRole("button", { name: /建立试玩实验/ }).click();
await page.getByText(/旧 r\d+ ·/).first().waitFor();
const scriptedTrace = await page.evaluate(async () => {
  const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
  if (!adminToken) throw new Error("Admin token meta is missing.");
  const headers = { "content-type": "application/json", "x-foundry-token": adminToken };
  const state = (await fetch("/api/state", { headers }).then((response) => response.json())) as {
    experiments: Array<{ id: string; status: string; bindingStale: boolean }>;
  };
  const experiment = state.experiments.find((item) => item.status === "running" && !item.bindingStale);
  if (!experiment) throw new Error("No current-revision running experiment for scripted trace capture.");
  const response = await fetch("/api/labs/heat_loop/capture-scripted", {
    method: "POST",
    headers,
    body: JSON.stringify({ experimentId: experiment.id })
  });
  const payload = (await response.json()) as {
    error?: string;
    session?: { status: string; driverMode: string; summary?: { actionCount: number } };
  };
  if (!response.ok || !payload.session) throw new Error(payload.error ?? "Scripted trace capture failed.");
  return payload.session;
});
if (scriptedTrace.status !== "captured" || scriptedTrace.driverMode !== "scripted") {
  throw new Error(`Unexpected scripted trace result: ${JSON.stringify(scriptedTrace)}`);
}
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
await page.getByText("轨迹已校验", { exact: true }).waitFor();
await page.getByText("脚本自检", { exact: true }).waitFor();
await page.getByText(/脚本回放不能转成真人行为证据/).waitFor();
await page.getByText("自检预览：预期信号", { exact: true }).waitFor({ timeout: 15_000 });
await page.getByText("提前破绽窗口并削弱保底释放", { exact: true }).waitFor();
if ((await page.getByRole("button", { name: /并生成下一层/ }).count()) !== 0) {
  throw new Error("A scripted self-test exposed a human decision button.");
}
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-window-capture.png`, fullPage: true });
await page.locator(".nav-item").filter({ hasText: "Iteration Lab" }).click();
await page.getByRole("button", { name: /提升为主线/ }).click();
await page.getByText("COMMITTED", { exact: true }).waitFor();
await page.locator(".nav-item").filter({ hasText: "Evidence" }).click();
await page.getByRole("heading", { name: "Evidence Viewer" }).waitFor();
if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/foundry-evidence.png`, fullPage: true });
if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
process.stdout.write(
  JSON.stringify(
    {
      ok: true,
      views: ["studio", "iterations", "experiments", "evidence"],
      layers: 3,
      iterativeHypothesis: "staged_burst -> opening_window",
      godotPolicy: "opening_safe",
      scriptedTraceCaptured: true,
      scriptedTraceActions: scriptedTrace.summary?.actionCount ?? 0,
      directorReviewPreview: "positive",
      scriptedReviewCannotBecomeEvidence: true,
      scenarioPromoted: true,
      directorMemoryVisible: true
    },
    null,
    2
  )
);
await browser.close();
