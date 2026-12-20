import { chromium } from "playwright-core";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-project-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true });
  const created = createFoundryServer(runtime, "project-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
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
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Project UI server did not bind.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const api = async <T,>(route: string, init?: RequestInit): Promise<T> => {
    return page.evaluate(
      async ({ route, method, body }) => {
        const token = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
        if (!token) throw new Error("Admin token missing.");
        const response = await fetch(route, {
          method,
          headers: { "content-type": "application/json", "x-foundry-token": token },
          body
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
        return payload;
      },
      { route, method: init?.method ?? "GET", body: init?.body ? String(init.body) : undefined }
    ) as Promise<T>;
  };

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "从你的项目开始。" }).waitFor();
  if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) !== 0) {
    throw new Error("Fresh install loaded sample business data by default.");
  }
  const initial = await api<any>("/api/projects");
  if (initial.activeProjectId !== null || initial.projects.length !== 3 || !initial.projects.every((item: any) => item.isSample)) {
    throw new Error("Fresh install project separation is wrong.");
  }

  await page.getByRole("button", { name: /新建我的项目/ }).click();
  await page.getByLabel("项目名称").fill("雾港快递");
  await page.getByLabel("一句说明（可选）").fill("验证每次投递路线选择");
  await page.getByRole("button", { name: /Pulse Gate/ }).click();
  const pickedWorkspace = path.join(tempRoot, "picked-project-workspace");
  mkdirSync(pickedWorkspace, { recursive: true });
  await page.getByRole("button", { name: /选择目录/ }).click();
  await page.getByRole("dialog", { name: "选择项目文件夹" }).waitFor();
  await page.getByLabel("文件夹路径").fill(tempRoot);
  await page.getByRole("button", { name: "前往", exact: true }).click();
  await page.locator(".dir-picker-row").filter({ hasText: "picked-project-workspace" }).waitFor();
  await page.locator(".dir-picker-row").filter({ hasText: "picked-project-workspace" }).click();
  await page.locator(".dir-picker-current code").filter({ hasText: pickedWorkspace }).waitFor();
  await page.getByRole("button", { name: "选择当前文件夹" }).click();
  await page.getByRole("dialog", { name: "选择项目文件夹" }).waitFor({ state: "detached" });
  if ((await page.locator(".workspace-input-row input").inputValue()) !== pickedWorkspace) {
    throw new Error("Directory picker did not fill the project workspace input.");
  }
  await page.getByRole("button", { name: /创建并打开/ }).click();
  try {
    await page.getByRole("heading", { name: "雾港快递" }).waitFor({ timeout: 8000 });
  } catch (error) {
    console.error((await page.locator("body").innerText()).slice(0, 3000));
    console.error(errors.join("\n"));
    throw error;
  }
  let state = await api<any>("/api/state?projectId=" + encodeURIComponent((await api<any>("/api/projects")).activeProjectId));
  if (state.project.isSample || state.nodes.length !== 8 || state.scenarios.length !== 0 || state.experiments.length !== 0 || state.evidence.length !== 0 || state.tournaments.length !== 0) {
    throw new Error("Template project copied runtime data or did not copy the intent graph.");
  }
  if (state.project.workspacePath !== pickedWorkspace || !existsSync(pickedWorkspace)) {
    throw new Error(`Picked project workspace was not bound: ${state.project.workspacePath}`);
  }
  const projectId = state.project.id as string;

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "雾港快递" }).waitFor();

  await page.getByRole("button", { name: "打开项目中心" }).click();
  await page.locator(".sample-projects summary").click();
  await page.locator(".project-card.sample").filter({ hasText: "Pulse Gate" }).getByRole("button", { name: "打开示例" }).click();
  await page.getByRole("heading", { name: "Pulse Gate" }).waitFor();
  await page.getByText("示例模板", { exact: true }).waitFor();

  await page.getByRole("button", { name: "打开项目中心" }).click();
  await page.locator(".project-card").filter({ hasText: "雾港快递" }).getByRole("button", { name: "打开", exact: true }).click();
  await page.getByRole("heading", { name: "雾港快递" }).waitFor();

  await page.getByRole("button", { name: "打开项目中心" }).click();
  const userCard = page.locator(".project-card").filter({ hasText: "雾港快递" });
  await userCard.getByRole("button", { name: "编辑信息" }).click();
  await page.locator(".project-rename-form input").fill("雾港快递 2.0");
  await page.locator(".project-rename-form textarea").fill("验证项目说明可以随时修改并持久化。");
  await page.locator(".project-rename-form").getByRole("button", { name: "保存" }).click();
  await page.getByRole("heading", { name: "雾港快递 2.0" }).waitFor();
  await page.getByText("已更新项目信息：「雾港快递 2.0」。", { exact: false }).waitFor();
  const editedListing = await api<any>("/api/projects");
  if (editedListing.projects.find((item: any) => item.id === projectId)?.description !== "验证项目说明可以随时修改并持久化。") {
    throw new Error("Project description edit was not persisted.");
  }

  await page.locator(".project-card").filter({ hasText: "雾港快递 2.0" }).getByRole("button", { name: "归档" }).click();
  await page.getByRole("heading", { name: "从你的项目开始。" }).waitFor();
  let listing = await api<any>("/api/projects");
  let archived = listing.projects.find((item: any) => item.id === projectId);
  if (!archived?.archivedAt || listing.activeProjectId !== null) throw new Error("Archive did not preserve project and clear active id.");

  await page.locator(".project-modal-tabs").getByRole("button", { name: /^已归档/ }).click();
  await page.locator(".project-archive-card").filter({ hasText: "雾港快递 2.0" }).getByRole("button", { name: "恢复" }).click();
  await page.getByText("已恢复「雾港快递 2.0」", { exact: false }).waitFor();
  await page.getByRole("button", { name: /项目列表/ }).click();
  await page.locator(".project-card").filter({ hasText: "雾港快递 2.0" }).getByRole("button", { name: "打开", exact: true }).click();
  await page.getByRole("heading", { name: "雾港快递 2.0" }).waitFor();

  await page.getByRole("button", { name: "打开项目中心" }).click();
  await page.locator(".project-card").filter({ hasText: "雾港快递 2.0" }).getByRole("button", { name: "归档" }).click();
  await page.locator(".project-modal-tabs").getByRole("button", { name: /^已归档/ }).click();
  const archivedCard = page.locator(".project-archive-card").filter({ hasText: "雾港快递 2.0" });
  await archivedCard.getByRole("button", { name: "永久删除" }).click();
  await archivedCard.getByLabel("确认项目名称").fill("雾港快递 2.0");
  await archivedCard.getByRole("button", { name: "确认永久删除" }).click();
  await page.getByText("项目及其从属数据已永久删除。", { exact: false }).waitFor();
  listing = await api<any>("/api/projects");
  if (listing.projects.some((item: any) => item.id === projectId)) throw new Error("Confirmed delete did not remove project.");
  const sample = listing.projects.find((item: any) => item.id === "demo_pulse");
  if (!sample?.isSample) throw new Error("Sample project was affected by user project lifecycle.");

  // Regression: archiving a project with a pending proposal must never carry that proposal into the fallback project.
  const proposalProject = await api<any>("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "提案隔离检查", description: "", templateId: "demo_pulse" })
  });
  const fallbackProject = await api<any>("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "备用项目", description: "归档回退目标", templateId: "blank" })
  });
  await api<any>(`/api/projects/${encodeURIComponent(proposalProject.project.id)}/active`, {
    method: "POST",
    body: "{}"
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "提案隔离检查" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Director Studio" }).click();
  await page.locator(".prompt-box textarea").fill("把节拍变得更难");
  await page.getByRole("button", { name: /发送/ }).click();
  await page.getByRole("heading", { name: "收紧节拍窗口与周期" }).waitFor();
  await page.getByRole("button", { name: "打开项目中心" }).click();
  await page.locator(".project-card").filter({ hasText: "提案隔离检查" }).getByRole("button", { name: "归档" }).click();
  await page.getByRole("heading", { name: "备用项目" }).waitFor();
  if ((await page.getByRole("heading", { name: "收紧节拍窗口与周期" }).count()) !== 0) {
    throw new Error("Pending proposal from archived project leaked into the fallback project.");
  }
  const fallbackState = await api<any>(`/api/state?projectId=${encodeURIComponent(fallbackProject.project.id)}`);
  if (fallbackState.project.revision !== 1) {
    throw new Error("Archived project's pending proposal modified the fallback project.");
  }

  // Laptop viewport regression: proposal actions must remain reachable when the side inspector moves below.
  const responsiveProject = await api<any>("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "窄屏操作检查", description: "", templateId: "demo_pulse" })
  });
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "窄屏操作检查" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Director Studio" }).click();
  await page.locator(".prompt-box textarea").fill("把节拍变得更难");
  await page.getByRole("button", { name: /发送/ }).click();
  await page.getByRole("heading", { name: "收紧节拍窗口与周期" }).waitFor();
  const inspectorBox = await page.locator(".inspector").boundingBox();
  if (!inspectorBox || inspectorBox.width < 250 || inspectorBox.height < 100) {
    throw new Error("Proposal inspector is hidden or collapsed at 1100px viewport.");
  }
  await page.locator(".inspector .proposal button").filter({ hasText: /直接提交主线/ }).waitFor();
  if ((await page.locator(".impact-projection-tabs button").count()) !== 4) {
    throw new Error("Director Studio must expose all four impact-map projections.");
  }
  if ((await page.locator(".impact-projection-tabs button:disabled").count()) > 0) {
    throw new Error("Impact-map projections still contain disabled placeholders.");
  }

  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        freshInstallShowsOnboarding: true,
        templateCopiedGraphOnly: true,
        activeProjectSurvivedReload: true,
        sampleAndUserProjectsSeparated: true,
        renameArchiveRestoreConfirmedDelete: true,
        pendingProposalClearedOnArchiveSwitch: true,
        laptopInspectorActionsVisible: true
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
