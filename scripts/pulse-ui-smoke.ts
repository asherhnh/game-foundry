import { chromium } from "playwright-core";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-pulse-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true });
  if (!runtime.godot.doctor().available) {
    process.stdout.write(`${JSON.stringify({ ok: true, skipped: "Godot is not installed." })}\n`);
  } else {
    const created = createFoundryServer(runtime, "pulse-ui-smoke-token");
    server = created.server;
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(4317, "127.0.0.1", resolve);
    });
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
      headless: true
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("http://127.0.0.1:4317", { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "从你的项目开始。" }).waitFor();
    await page.getByRole("button", { name: /浏览示例项目/ }).click();
    await page.locator(".sample-projects summary").click();
    await page.locator(".project-card.sample").filter({ hasText: "Pulse Gate" }).getByRole("button", { name: "打开示例" }).click();
    await page.getByRole("heading", { name: "Pulse Gate" }).waitFor();
    await page.locator(".prompt-box textarea").fill("试试单键节拍时机");
    await page.getByRole("button", { name: /发送/ }).click();
    await page.getByRole("heading", { name: "校准单键节拍时机" }).waitFor();
    await page.locator(".memory-used").waitFor();
    await page.getByRole("button", { name: /放入 Iteration Lab 推演/ }).click();
    await page.getByRole("heading", { name: "Iteration Lab" }).waitFor();
    await page.getByRole("button", { name: /运行机制搜索/ }).click();
    await page.getByText("搜索候选 · 窄窗口时机", { exact: true }).waitFor();
    await page.getByText("目标静止，没有时机判断").waitFor();
    await page.locator(".search-survivor").first().getByRole("button", { name: /把幸存候选送进 Iteration Lab/ }).click();
    await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
    await page.getByRole("heading", { name: "Experiment Lab" }).waitFor();
    await page.getByRole("button", { name: /建立试玩实验/ }).click();
    await page.getByRole("heading", { name: /试玩验证/ }).waitFor();
    const scripted = await page.evaluate(async () => {
      const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
      if (!adminToken) throw new Error("Admin token meta is missing.");
      const headers = { "content-type": "application/json", "x-foundry-token": adminToken };
      const state = (await fetch("/api/state?projectId=demo_pulse", { headers }).then((response) => response.json())) as {
        experiments: Array<{ id: string; status: string; bindingStale: boolean }>;
      };
      const experiment = state.experiments.find((item) => item.status === "running" && !item.bindingStale);
      if (!experiment) throw new Error("No current pulse experiment.");
      const response = await fetch("/api/labs/pulse_timing/capture-scripted", {
        method: "POST",
        headers,
        body: JSON.stringify({ experimentId: experiment.id })
      });
      const payload = (await response.json()) as {
        error?: string;
        session?: { status: string; summary?: { completed: boolean; hits: number; requiredHits: number } };
      };
      if (!response.ok || !payload.session) throw new Error(payload.error ?? "Pulse capture failed.");
      return payload.session;
    });
    if (scripted.status !== "captured" || !scripted.summary?.completed) {
      throw new Error(`Unexpected pulse scripted result: ${JSON.stringify(scripted)}`);
    }
    await page.getByRole("button", { name: "刷新" }).click();
    await page.locator(".nav-item").filter({ hasText: "Experiment Lab" }).click();
    await page.getByText("脚本自检 · 节拍时机", { exact: true }).waitFor();
    await page.getByText("轨迹已校验", { exact: true }).waitFor();
    await page.getByText("自检预览：预期信号", { exact: true }).waitFor({ timeout: 15_000 });
    if ((await page.getByRole("button", { name: /并生成下一层/ }).count()) !== 0) {
      throw new Error("Scripted pulse self-test exposed a human decision button.");
    }
    if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          project: "demo_pulse",
          mechanism: "pulse_timing",
          godotCompleted: true,
          hits: scripted.summary.hits,
          requiredHits: scripted.summary.requiredHits,
          humanDecisionHiddenForScriptedSelfTest: true
        },
        null,
        2
      )}\n`
    );
  }
} finally {
  if (browser) await browser.close();
  if (server?.listening) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  runtime?.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
