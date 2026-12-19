import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-director-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
const runtime = createFoundry(tempRoot, { seed: true });
let mock: ReturnType<typeof createServer> | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
try {
  mock = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const project = runtime.graph.listProjects().find((item) => item.name === "Ember Ring")!;
      const state = runtime.graph.getState(project.id);
      const proposal = {
        reply: "Director 通道已恢复，模型方案已返回。",
        strongestCounterargument: "这只是通道验证，仍需要真实可玩证据。",
        strongerAlternative: null,
        patch: {
          id: "patch_director_channel_smoke",
          baseRevision: state.project.revision,
          title: "Director 通道恢复验证",
          rationale: "确认浏览器请求、服务端模型网关与结构化补丁回传完整贯通。",
          confidence: 0.7,
          assumptions: ["模型响应满足 DesignPatch Schema"],
          operations: [
            {
              kind: "add_node",
              node: {
                id: "mechanic:director_channel_smoke",
                type: "mechanic",
                title: "通道验证候选",
                subtitle: "临时预览，不会自动提交主线",
                data: { risk: "仅用于调用链验收" }
              }
            }
          ]
        }
      };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    mock!.once("error", reject);
    mock!.listen(0, "127.0.0.1", resolve);
  });
  const mockAddress = mock.address();
  if (!mockAddress || typeof mockAddress !== "object") throw new Error("Director mock did not bind.");
  runtime.aiSettings.save({
    provider: "deepseek",
    deepseek: { baseUrl: `http://127.0.0.1:${mockAddress.port}/v1`, model: "director-ui-mock", apiKey: "local-test-key" }
  });
  const created = createFoundryServer(runtime, "director-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Director UI server did not bind.");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}`, { waitUntil: "domcontentloaded" });
  if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) === 0) {
    await page.getByRole("button", { name: /浏览示例项目/ }).click();
    const details = page.locator(".sample-projects");
    if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
    await page.locator(".project-card.sample").filter({ hasText: "Ember Ring" }).getByRole("button", { name: "打开示例" }).click();
  }
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.locator(".prompt-box textarea").fill("验证 Director 能否返回结构化方案");
  await page.getByRole("button", { name: /发送/ }).click();
  await page.getByText("Director 通道已恢复，模型方案已返回。", { exact: true }).waitFor({ timeout: 20_000 });
  await page.getByRole("heading", { name: "Director 通道恢复验证" }).waitFor();
  const inspectStudio = () =>
    page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>(".studio-grid")!;
      const chat = document.querySelector<HTMLElement>(".chat-panel")!;
      const canvas = document.querySelector<HTMLElement>(".canvas-panel")!;
      const inspector = document.querySelector<HTMLElement>(".inspector")!;
      const toggle = document.querySelector<HTMLButtonElement>(".studio-inspector-toggle")!;
      const inspectorStyle = getComputedStyle(inspector);
      const inspectorRect = inspector.getBoundingClientRect();
      const toggleStyle = getComputedStyle(toggle);
      const toggleRect = toggle.getBoundingClientRect();
      return {
        documentScrollHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight,
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        gridWidth: Math.round(grid.getBoundingClientRect().width),
        chatWidth: Math.round(chat.getBoundingClientRect().width),
        canvasWidth: Math.round(canvas.getBoundingClientRect().width),
        inspectorVisible: inspectorStyle.display !== "none" && inspectorStyle.visibility !== "hidden" && inspectorRect.width > 0 && inspectorRect.height > 0,
        inspectorWidth: Math.round(inspectorRect.width),
        toggleVisible: toggleStyle.display !== "none" && toggleStyle.visibility !== "hidden" && toggleRect.width > 0 && toggleRect.height > 0
      };
    });
  const desktopLayout = await inspectStudio();
  if (desktopLayout.documentScrollHeight > desktopLayout.viewportHeight + 2) {
    throw new Error(`Director Studio scrolls the document on desktop: ${JSON.stringify(desktopLayout)}`);
  }
  if (desktopLayout.horizontalOverflow > 2 || !desktopLayout.inspectorVisible) {
    throw new Error(`Director Studio desktop layout is invalid: ${JSON.stringify(desktopLayout)}`);
  }
  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "director-studio.png") });
  }
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.getByRole("button", { name: "关闭验收与方案面板" }).last().click();
  let laptopLayout = await inspectStudio();
  if (!laptopLayout.toggleVisible || laptopLayout.inspectorVisible) {
    throw new Error(`Director Studio laptop inspector did not close cleanly: ${JSON.stringify(laptopLayout)}`);
  }
  await page.getByRole("button", { name: "打开验收与方案面板" }).click();
  laptopLayout = await inspectStudio();
  if (
    laptopLayout.documentScrollHeight > laptopLayout.viewportHeight + 2 ||
    laptopLayout.horizontalOverflow > 2 ||
    !laptopLayout.inspectorVisible ||
    laptopLayout.chatWidth < 260 ||
    laptopLayout.canvasWidth < 400
  ) {
    throw new Error(`Director Studio laptop layout is invalid: ${JSON.stringify(laptopLayout)}`);
  }
  await page.getByRole("button", { name: /直接提交主线修订/ }).waitFor();
  if (errors.length) throw new Error(`Director UI browser errors:\n${errors.join("\n")}`);
  process.stdout.write(`${JSON.stringify({ ok: true, userMessageVisible: true, assistantReplyVisible: true, structuredPatchVisible: true, desktopLayout, laptopLayout }, null, 2)}\n`);
} finally {
  if (browser) await browser.close();
  if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
  if (mock?.listening) await new Promise<void>((resolve) => mock!.close(() => resolve()));
  runtime.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
