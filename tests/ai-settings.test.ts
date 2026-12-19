import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { commandInvocation, resolveExecutableCommand } from "../src/adapters/tools.js";

test("AI settings persist local providers, mask API keys and detect installed Codex/Claude CLI", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-ai-settings-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const initial = runtime.aiSettings.publicSettings();
    assert.equal(initial.provider, "demo");
    assert.equal("apiKey" in initial.openai, false);

    const savedOpenAI = runtime.aiSettings.save({
      provider: "openai",
      openai: {
        apiKey: "sk-test-secret-1234",
        baseUrl: "https://example.test/v1",
        model: "test-model"
      }
    });
    assert.equal(savedOpenAI.provider, "openai");
    assert.equal(savedOpenAI.openai.hasApiKey, true);
    assert.equal(savedOpenAI.openai.apiKeyHint, "••••1234");
    assert.equal(JSON.stringify(savedOpenAI).includes("sk-test-secret"), false);
    assert.equal(runtime.aiSettings.get().openai.apiKey, "sk-test-secret-1234");

    const savedCli = runtime.aiSettings.save({
      provider: "codex",
      openai: { apiKey: "", clearApiKey: true },
      codex: { command: "codex", model: "" },
      claudeCode: { command: "claude", model: "" }
    });
    assert.equal(savedCli.provider, "codex");
    assert.equal(savedCli.openai.hasApiKey, false);
    if (resolveExecutableCommand("codex")) {
      assert.equal(savedCli.codex.available, true);
      assert.ok(savedCli.codex.detectedPath);
      assert.ok(savedCli.codex.version);
      assert.notEqual(typeof savedCli.codex.authenticated, "undefined");
    }
    if (resolveExecutableCommand("claude")) {
      assert.equal(savedCli.claudeCode.available, true);
      assert.ok(savedCli.claudeCode.detectedPath);
      assert.ok(savedCli.claudeCode.version);
      assert.notEqual(typeof savedCli.claudeCode.authenticated, "undefined");
    }
    if (process.platform === "win32") {
      const invocation = commandInvocation("C:\\Tools\\claude.cmd", ["--tools", ""]);
      assert.equal(invocation.windowsVerbatimArguments, true);
      assert.match(invocation.args.at(-1) ?? "", /--tools ""$/);
    }
    assert.throws(
      () => runtime.aiSettings.save({ provider: "openai", openai: { baseUrl: "file:///bad" } }),
      /http/
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("configured OpenAI-compatible Director uses the saved endpoint, model and key without exposing the key", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-ai-gateway-"));
  const runtime = createFoundry(root, { seed: false });
  let captured: { url?: string; authorization?: string; body?: { model?: string; reasoning_effort?: string } } = {};
  const mock = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      captured = {
        url: request.url,
        authorization: request.headers.authorization,
        body: JSON.parse(raw) as { model?: string; reasoning_effort?: string }
      };
      const project = runtime.graph.listProjects().find((item) => item.name === "API 配置验收")!;
      const state = runtime.graph.getState(project.id);
      const proposal = {
        reply: "已生成一个可验证的机制候选。",
        strongestCounterargument: "尚无行为证据。",
        strongerAlternative: null,
        patch: {
          id: "patch_mock_provider",
          baseRevision: state.project.revision,
          title: "接入保存的模型",
          rationale: "验证配置真正进入 Director 请求。",
          confidence: 0.71,
          assumptions: ["测试接口返回结构合法"],
          operations: [
            {
              kind: "add_node",
              node: {
                id: "mechanic:mock_provider",
                type: "mechanic",
                title: "可验证机制",
                subtitle: "模型返回的候选",
                data: { risk: "仅用于接口验收" }
              }
            }
          ]
        }
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }));
    });
  });
  try {
    const project = runtime.graph.createProject("API 配置验收");
    await new Promise<void>((resolve, reject) => {
      mock.once("error", reject);
      mock.listen(0, "127.0.0.1", resolve);
    });
    const address = mock.address();
    if (!address || typeof address !== "object") throw new Error("Mock model server did not bind.");
    const saved = runtime.aiSettings.save({
      provider: "openai",
      openai: {
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        model: "foundry-mock",
        apiKey: "sk-runtime-secret-5678"
      }
    });
    assert.equal(JSON.stringify(saved).includes("sk-runtime-secret"), false);
    const proposal = await runtime.director.propose("做一个最小机制", runtime.graph.getState(project.id));
    assert.equal(proposal.mode, "model");
    assert.equal(captured.url, "/v1/chat/completions");
    assert.equal(captured.authorization, "Bearer sk-runtime-secret-5678");
    assert.equal(captured.body?.model, "foundry-mock");
    assert.equal(captured.body?.reasoning_effort, "max");

    const savedDeepSeek = runtime.aiSettings.save({
      provider: "deepseek",
      deepseek: {
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        model: "deepseek-mock",
        apiKey: "sk-deepseek-runtime-4321"
      }
    });
    assert.equal(savedDeepSeek.provider, "deepseek");
    assert.equal(savedDeepSeek.deepseek.hasApiKey, true);
    assert.equal(savedDeepSeek.deepseek.apiKeyHint, "••••4321");
    assert.equal(JSON.stringify(savedDeepSeek).includes("sk-deepseek-runtime"), false);
    const deepseekProposal = await runtime.director.propose("再做一个最小机制", runtime.graph.getState(project.id));
    assert.equal(deepseekProposal.mode, "model");
    assert.equal(captured.url, "/v1/chat/completions");
    assert.equal(captured.authorization, "Bearer sk-deepseek-runtime-4321");
    assert.equal(captured.body?.model, "deepseek-mock");
    assert.equal(captured.body?.reasoning_effort, "max");
  } finally {
    await new Promise<void>((resolve) => mock.close(() => resolve()));
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
