import { chromium } from "playwright-core";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-settings-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true });
  const project = runtime.graph.createProject("设置验收项目", undefined, {
    description: "验证 AI 配置与工作空间目录"
  });
  runtime.graph.setActiveProjectId(project.id);
  const created = createFoundryServer(runtime, "settings-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Settings UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  let expectMissingFolderError = false;
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (expectMissingFolderError && message.text().includes("400")) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "设置验收项目" }).waitFor();
  const inspectTypography = () =>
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
  const desktopLayout = await inspectTypography();
  const minimumFont = desktopLayout.minimumFont;
  if (minimumFont < 12) throw new Error(`Visible leaf text is still too small: ${minimumFont}px`);
  if (desktopLayout.horizontalOverflow > 2) throw new Error(`Desktop Studio overflows by ${desktopLayout.horizontalOverflow}px.`);

  await page.locator(".nav-item").filter({ hasText: "环境设置" }).click();
  await page.getByRole("heading", { name: "环境设置" }).waitFor();
  await page.getByRole("button", { name: /本地 Codex CLI/ }).click();
  await page.getByLabel("模型覆盖（可选）").fill("codex-test-model");
  await page.getByRole("button", { name: /保存 AI 配置/ }).click();
  await page.getByText("已保存 AI 配置：本地 Codex CLI", { exact: false }).waitFor();
  let settings = runtime.aiSettings.publicSettings();
  if (settings.provider !== "codex" || settings.codex.model !== "codex-test-model") {
    throw new Error("Codex CLI settings did not persist.");
  }
  if (settings.codex.effectiveModel !== "codex-test-model") {
    throw new Error("Codex model override was not reflected as the effective model.");
  }
  if (existsSync(path.join(os.homedir(), ".codex", "config.toml")) && !settings.codex.reusedUserConfig) {
    throw new Error("Existing user Codex config was not detected for reuse.");
  }
  await page.getByText(/配置文件/).waitFor();

  await page.getByRole("button", { name: /本地 Claude Code/ }).click();
  await page.locator(".cli-probe").waitFor();
  const claudeSettings = runtime.aiSettings.publicSettings().claudeCode;
  if (claudeSettings.effort !== "max" || !claudeSettings.effectiveProvider) {
    throw new Error("Claude Code local configuration summary was not exposed as read-only parameters.");
  }

  await page.getByRole("button", { name: /OpenAI 兼容 API/ }).click();
  await page.getByLabel("API Base URL").fill("https://example.test/v1");
  await page.getByLabel("模型").fill("vision-test-model");
  await page.getByLabel("API Key").fill("sk-ui-secret-9988");
  await page.getByRole("button", { name: /保存 AI 配置/ }).click();
  await page.getByText("已保存 AI 配置：OpenAI 兼容 API", { exact: false }).waitFor();
  settings = runtime.aiSettings.publicSettings();
  if (settings.provider !== "openai" || settings.openai.apiKeyHint !== "••••9988" || !settings.openai.hasApiKey) {
    throw new Error("OpenAI settings did not persist securely.");
  }
  if (JSON.stringify(settings).includes("sk-ui-secret")) throw new Error("Public settings leaked API key.");
  if ((await page.locator('.settings-form-grid input[type="password"]').inputValue()) !== "") {
    throw new Error("Saved API key remained in the password field.");
  }

  const workspace = path.join(tempRoot, "user-projects", "settings-workspace");
  const workspaceInput = page.locator(".settings-workspace-path input");
  await workspaceInput.fill(workspace);
  await page.getByRole("button", { name: "保存目录", exact: true }).click();
  await page.getByText(`项目工作目录已更新：${workspace}`, { exact: false }).waitFor();
  if (!existsSync(workspace) || runtime.graph.getProject(project.id).workspacePath !== workspace) {
    throw new Error("Project workspace path was not persisted or created.");
  }

  // 选择目录：内置网页文件夹选择器（浏览、上一级、新建文件夹、选择并保存）。
  const pickerParent = path.join(tempRoot, "picker-parent");
  mkdirSync(path.join(pickerParent, "existing-child"), { recursive: true });
  await page.getByRole("button", { name: /选择目录/ }).click();
  const picker = page.getByRole("dialog", { name: "选择项目文件夹" });
  await picker.waitFor();
  await page.getByLabel("文件夹路径").fill(pickerParent);
  await picker.getByRole("button", { name: "前往", exact: true }).click();
  const existingChild = page.locator(".dir-picker-row").filter({ hasText: "existing-child" });
  await existingChild.waitFor();
  await existingChild.click();
  await page.locator(".dir-picker-current code").filter({ hasText: path.join(pickerParent, "existing-child") }).waitFor();
  await picker.getByRole("button", { name: /上一级/ }).click();
  await page.locator(".dir-picker-current code").filter({ hasText: pickerParent }).waitFor();
  await page.getByLabel("新文件夹名称").fill("picked-workspace");
  await picker.getByRole("button", { name: "新建文件夹" }).click();
  await page.getByText("已新建并进入：picked-workspace", { exact: true }).waitFor();
  const pickedWorkspace = path.join(pickerParent, "picked-workspace");
  if (!existsSync(pickedWorkspace)) throw new Error("Directory picker did not create the new folder on disk.");
  await page.locator(".dir-picker-current code").filter({ hasText: pickedWorkspace }).waitFor();
  await picker.getByRole("button", { name: "选择当前文件夹" }).click();
  await picker.waitFor({ state: "detached" });
  if ((await workspaceInput.inputValue()) !== pickedWorkspace) throw new Error("Directory picker did not fill the settings workspace input.");
  await page.getByRole("button", { name: "保存目录", exact: true }).click();
  await page.getByText(`项目工作目录已更新：${pickedWorkspace}`, { exact: false }).waitFor();
  if (runtime.graph.getProject(project.id).workspacePath !== pickedWorkspace) {
    throw new Error("Picked workspace was not saved through the settings API.");
  }

  // 路径错误要显示明确原因，取消不改动已有输入。
  await page.getByRole("button", { name: /选择目录/ }).click();
  await picker.waitFor();
  await page.getByLabel("文件夹路径").fill(path.join(pickerParent, "missing-folder"));
  expectMissingFolderError = true;
  await picker.getByRole("button", { name: "前往", exact: true }).click();
  await page.getByText(/文件夹不存在/).waitFor();
  await page.waitForTimeout(120);
  expectMissingFolderError = false;
  await picker.getByRole("button", { name: "取消", exact: true }).click();
  await picker.waitFor({ state: "detached" });
  if ((await workspaceInput.inputValue()) !== pickedWorkspace) throw new Error("Cancelling the directory picker changed the workspace input.");

  const settingsLayout = await inspectTypography();
  if (settingsLayout.minimumFont < 12) throw new Error(`Settings text is too small: ${settingsLayout.minimumFont}px`);
  if (settingsLayout.horizontalOverflow > 2) throw new Error(`Desktop Settings overflows by ${settingsLayout.horizontalOverflow}px.`);

  await page.setViewportSize({ width: 1100, height: 820 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "设置验收项目" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "环境设置" }).click();
  await page.getByRole("heading", { name: "环境设置" }).waitFor();
  const laptopLayout = await inspectTypography();
  if (laptopLayout.minimumFont < 12) throw new Error(`Laptop Settings text is too small: ${laptopLayout.minimumFont}px`);
  if (laptopLayout.horizontalOverflow > 2) throw new Error(`Laptop Settings overflows by ${laptopLayout.horizontalOverflow}px.`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        minimumVisibleFontPx: minimumFont,
        settingsMinimumFontPx: settingsLayout.minimumFont,
        laptopSettingsOverflowPx: laptopLayout.horizontalOverflow,
        aiProviders: ["demo", "openai", "deepseek", "codex", "claude_code"],
        codexConfigReused: settings.codex.reusedUserConfig,
        codexEffectiveProvider: settings.codex.effectiveProvider,
        codexAuthSource: settings.codex.authSource,
        claudeConfigReused: claudeSettings.reusedUserConfig,
        claudeEffectiveProvider: claudeSettings.effectiveProvider,
        claudeEffort: claudeSettings.effort,
        openaiKeyMasked: true,
        projectWorkspaceConfigured: true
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
