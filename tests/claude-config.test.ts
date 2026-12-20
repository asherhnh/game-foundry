import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  allowedClaudeProviderEnv,
  claudeExecArgs,
  claudeRuntimeEnv,
  inspectClaudeConfig
} from "../src/agent/claude-config.js";

test("Claude config inspection reads local model/provider/auth settings without exposing secrets", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-claude-config-fixture-"));
  const configDir = path.join(root, ".claude");
  try {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      path.join(configDir, "settings.json"),
      JSON.stringify({
        model: "claude-fixture",
        apiKeyHelper: "helper-command",
        env: {
          ANTHROPIC_BASE_URL: "https://gateway.example",
          ANTHROPIC_MODEL: "gateway-model",
          ANTHROPIC_API_KEY: "must-not-leak"
        }
      }),
      "utf8"
    );
    writeFileSync(path.join(root, ".claude.json"), JSON.stringify({ model: "global-model" }), "utf8");
    const summary = inspectClaudeConfig({}, configDir);
    assert.equal(summary.provider, "gateway.example");
    assert.equal(summary.baseUrl, "https://gateway.example");
    assert.equal(summary.model, "gateway-model");
    assert.equal(summary.authSource, "api-key-env");
    assert.equal(JSON.stringify(summary).includes("must-not-leak"), false);
    assert.equal(summary.providerEnvNames.includes("ANTHROPIC_API_KEY"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude exec reuses local configuration while disabling persistence and tools", () => {
  const args = claudeExecArgs("", "max");
  assert.ok(args.includes("--safe-mode"));
  assert.ok(args.includes("--no-session-persistence"));
  assert.ok(args.includes("--strict-mcp-config"));
  assert.ok(args.includes("--effort"));
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args.includes("--restricted"), false);
  assert.equal(args.includes("--model"), false);
  const withModel = claudeExecArgs("claude-custom", "max");
  assert.equal(withModel[withModel.indexOf("--model") + 1], "claude-custom");
});

test("Claude worker environment only exposes provider-related variables", () => {
  const env = allowedClaudeProviderEnv({
    ANTHROPIC_API_KEY: "provider-key",
    ANTHROPIC_BASE_URL: "https://provider.example",
    UNRELATED_SECRET: "do-not-pass"
  });
  assert.equal(env.ANTHROPIC_API_KEY, "provider-key");
  assert.equal(env.ANTHROPIC_BASE_URL, "https://provider.example");
  assert.equal(env.UNRELATED_SECRET, undefined);
  const runtimeEnv = claudeRuntimeEnv({
    ANTHROPIC_API_KEY: "provider-key",
    PATH: "C:\\Tools",
    UNRELATED_SECRET: "do-not-pass"
  });
  assert.equal(runtimeEnv.ANTHROPIC_API_KEY, "provider-key");
  assert.equal(runtimeEnv.PATH, "C:\\Tools");
  assert.equal(runtimeEnv.UNRELATED_SECRET, undefined);
});
