import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-conversation-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
const runtime = createFoundry(tempRoot, { seed: true });
let mock: ReturnType<typeof createServer> | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
let fallbackCounter = 0;

try {
  const demo = runtime.graph.listProjects().find((project) => project.name === "Ember Ring")!;
  const isolated = runtime.graph.createProject("隔离项目 B", undefined, {
    workspacePath: path.join(tempRoot, "workspaces", "isolated-b"),
    description: "用于验证会话和工作空间记忆隔离"
  });
  runtime.graph.setActiveProjectId(demo.id);
  mock = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const turn = body.includes("第一会话") ? 1 : body.includes("第二会话") ? 2 : body.includes("B 项目独立会话") ? 3 : (fallbackCounter += 1);
      if (body.includes("You are Game Foundry's Project Agent")) {
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: `会话记忆验证回复 ${turn}`,
                    suggestions: [],
                    toolCalls: [{ toolId: "design.proposePatch", args: { prompt: turn === 1 ? "第一会话：验证工作空间记忆隔离" : turn === 2 ? "第二会话只讨论冲刺窗口" : "B 项目独立会话，不应看到 A 项目" }, reason: "生成会话内设计提案" }]
                  })
                }
              }
            ]
          })
        );
        return;
      }
      const activeId = runtime.graph.getActiveProjectId() ?? demo.id;
      const state = runtime.graph.getState(activeId);
      const nodeId = `assumption:conversation_fixture_${turn}`;
      const proposal = {
        reply: `会话记忆验证回复 ${turn}`,
        strongestCounterargument: "仅用于验证会话持久化，不代表真实设计结论。",
        strongerAlternative: null,
        patch: {
          id: `patch_conversation_fixture_${turn}`,
          baseRevision: state.project.revision,
          title: `会话记忆验证 ${turn}`,
          rationale: "验证会话、消息、提案恢复和工作空间隔离。",
          confidence: 0.7,
          assumptions: [],
          operations: [
            {
              kind: "add_node",
              node: {
                id: nodeId,
                type: "assumption",
                title: "会话隔离假设",
                subtitle: "仅存在于当前项目工作空间",
                data: { fixture: true }
              }
            }
          ]
        }
      };
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] })
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    mock!.once("error", reject);
    mock!.listen(0, "127.0.0.1", resolve);
  });
  const mockAddress = mock.address();
  if (!mockAddress || typeof mockAddress !== "object") throw new Error("Conversation mock did not bind.");
  runtime.aiSettings.save({
    provider: "deepseek",
    deepseek: {
      baseUrl: `http://127.0.0.1:${mockAddress.port}/v1`,
      model: "conversation-smoke",
      apiKey: "local-test-key"
    }
  });
  const created = createFoundryServer(runtime, "conversation-ui-smoke-token");
  server = created.server;
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address !== "object") throw new Error("Conversation UI server did not bind.");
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

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.getByLabel("Agent 线程").waitFor();
  await page.getByLabel("Agent 消息").fill("第一会话：验证工作空间记忆隔离");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.getByText("会话记忆验证回复 1", { exact: true }).waitFor({ timeout: 20_000 });
  await page.getByRole("heading", { name: "会话记忆验证 1" }).waitFor();

  const demoConversations = runtime.conversations.list(demo.id, true);
  if (demoConversations.length !== 1 || demoConversations[0].messageCount !== 2) {
    throw new Error("Director messages were not persisted into the project conversation.");
  }
  const firstConversationId = demoConversations[0].id;
  if (demoConversations[0].title !== "第一会话：验证工作空间记忆隔离") {
    throw new Error("First user message did not become the automatic conversation title.");
  }

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
  await page.getByText("会话记忆验证回复 1", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "会话记忆验证 1" }).waitFor();
  await page.getByRole("button", { name: "重命名线程", exact: true }).click();
  await page.getByRole("textbox", { name: "线程标题", exact: true }).fill("释放节奏主会话");
  await page.getByRole("textbox", { name: "线程标题", exact: true }).press("Enter");
  await page.getByRole("button", { name: "重命名线程", exact: true }).waitFor();

  await page.getByRole("button", { name: "新建线程" }).click();
  await page.getByRole("button", { name: "重命名线程", exact: true }).click();
  await page.getByRole("textbox", { name: "线程标题", exact: true }).fill("冲刺验证会话");
  await page.getByRole("textbox", { name: "线程标题", exact: true }).press("Enter");
  await page.getByRole("button", { name: "重命名线程", exact: true }).waitFor();
  await page.getByLabel("Agent 消息").fill("第二会话只讨论冲刺窗口");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.getByText("会话记忆验证回复 2", { exact: true }).waitFor({ timeout: 20_000 });
  await page.getByRole("heading", { name: "会话记忆验证 2" }).waitFor();

  const afterSecond = runtime.conversations.list(demo.id, true);
  if (afterSecond.length !== 2) throw new Error("New conversation was not persisted.");
  const secondConversation = afterSecond.find((item) => item.id !== firstConversationId)!;
  await page.getByLabel("Agent 线程").selectOption(firstConversationId);
  await page.getByText("会话记忆验证回复 1", { exact: true }).waitFor();
  if ((await page.getByText("会话记忆验证回复 2", { exact: true }).count()) !== 0) {
    throw new Error("Messages from another conversation leaked into the selected conversation.");
  }

  await page.getByLabel("Agent 线程").selectOption(secondConversation.id);
  await page.getByText("会话记忆验证回复 2", { exact: true }).waitFor();
  await page.getByRole("button", { name: "归档线程" }).click();
  await page.getByText("会话记忆验证回复 1", { exact: true }).waitFor();
  const archived = runtime.conversations.get(demo.id, secondConversation.id);
  if (archived.status !== "archived") throw new Error("Conversation archive did not persist.");
  await page.getByLabel("Agent 线程").selectOption(secondConversation.id);
  await page.getByRole("button", { name: "恢复线程" }).click();
  await page.getByLabel("Agent 线程").selectOption(secondConversation.id);
  await page.getByRole("button", { name: "归档线程" }).waitFor();
  await page.getByRole("button", { name: "删除线程" }).click();
  await page.getByRole("button", { name: "确认删除" }).click();
  await page.getByLabel("Agent 线程").selectOption(firstConversationId);
  await page.getByText("会话记忆验证回复 1", { exact: true }).waitFor();
  if (runtime.conversations.list(demo.id, true).some((item) => item.id === secondConversation.id)) {
    throw new Error("Conversation delete did not persist.");
  }

  const demoMemoryPath = path.join(demo.workspacePath!, ".foundry", "memory", "project-context.json");
  const demoMemory = readFileSync(demoMemoryPath, "utf8");
  if (!demoMemory.includes("第一会话：验证工作空间记忆隔离") || demoMemory.includes("隔离项目 B")) {
    throw new Error("Project A workspace memory is missing or contaminated.");
  }

  await page.getByRole("button", { name: "打开项目中心" }).click();
  await page.locator(".project-card").filter({ hasText: "隔离项目 B" }).getByRole("button", { name: "打开" }).click();
  await page.getByRole("heading", { name: "隔离项目 B" }).waitFor();
  await page.locator(".nav-item").filter({ hasText: "Director Studio" }).click();
  await page.getByLabel("Agent 线程").waitFor();
  await page.getByLabel("Agent 消息").fill("B 项目独立会话，不应看到 A 项目");
  await page.getByRole("button", { name: "发送消息" }).click();
  await page.getByText("会话记忆验证回复 3", { exact: true }).waitFor({ timeout: 20_000 });
  if ((await page.getByText("第一会话：验证工作空间记忆隔离", { exact: true }).count()) !== 0) {
    throw new Error("Conversation memory leaked across project workspaces.");
  }
  const isolatedMemoryPath = path.join(isolated.workspacePath!, ".foundry", "memory", "project-context.json");
  const isolatedMemory = readFileSync(isolatedMemoryPath, "utf8");
  if (!isolatedMemory.includes("B 项目独立会话") || isolatedMemory.includes("第一会话：验证工作空间记忆隔离")) {
    throw new Error("Project B workspace memory is missing or contaminated.");
  }
  if (!existsSync(isolatedMemoryPath)) throw new Error("Project B workspace memory file was not created.");

  if (process.env.FOUNDRY_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "conversation-isolation.png") });
  }
  if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        persistedAcrossReload: true,
        proposalRestoredFromConversation: true,
        renamed: true,
        conversationSwitchIsolated: true,
        archivedRestoredDeleted: true,
        workspaceMemoryFiles: 2,
        crossProjectLeak: false,
        conversationsInDemo: runtime.conversations.list(demo.id, true).length,
        conversationsInIsolated: runtime.conversations.list(isolated.id, true).length
      },
      null,
      2
    )}\n`
  );
} finally {
  if (browser) await browser.close();
  if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
  if (mock?.listening) await new Promise<void>((resolve) => mock!.close(() => resolve()));
  runtime.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
