import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  allowedProviderEnv,
  inspectCodexConfig,
  prepareCodexRuntime,
  sanitizeCodexConfig
} from "../src/agent/codex-config.js";

test("Codex config sanitizer preserves model providers and strips interactive sidecars", () => {
  const raw = `model = "customer-model"
model_provider = "acme"
model_reasoning_effort = "low"
notify = ["notify.exe", "done"]
web_search = "live"

[model_providers.acme]
name = "Acme"
base_url = "https://models.example/v1"
env_key = "ACME_API_KEY"
wire_api = "responses"

[profiles.fast]
model = "customer-fast"

[mcp_servers.slow]
command = "slow-server"

[plugins."desktop@market"]
enabled = true

[marketplaces.remote]
source = "https://example.invalid"

[features]
responses = true
`;
  const sanitized = sanitizeCodexConfig(raw);
  assert.match(sanitized, /model = "customer-model"/);
  assert.match(sanitized, /\[model_providers\.acme\]/);
  assert.match(sanitized, /env_key = "ACME_API_KEY"/);
  assert.match(sanitized, /\[profiles\.fast\]/);
  assert.match(sanitized, /\[features\]/);
  assert.doesNotMatch(sanitized, /notify|mcp_servers|plugins|marketplaces|slow-server/);
});

test("Codex runtime reuses current provider config, auth and provider env without leaking other secrets", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "foundry-codex-config-fixture-"));
  try {
    writeFileSync(
      path.join(home, "config.toml"),
      `model = "deepseek-flash"\nmodel_provider = "deepseek"\nnotify = ["noise.exe"]\n\n[model_providers.deepseek]\nbase_url = "https://api.deepseek.com/"\nenv_key = "DEEPSEEK_API_KEY"\n\n[plugins.demo]\nenabled = true\n`,
      "utf8"
    );
    writeFileSync(path.join(home, "auth.json"), "{\"fixture\":true}", "utf8");
    writeFileSync(path.join(home, "models.json"), "{}", "utf8");
    writeFileSync(path.join(home, "fast.config.toml"), "model = \"fast\"\n", "utf8");
    const skillDir = path.join(home, "skills", "demo-game-skill");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: demo-game-skill\ndescription: demo\n---\n", "utf8");
    const systemSkillDir = path.join(home, "skills", ".system", "system-skill");
    mkdirSync(systemSkillDir, { recursive: true });
    writeFileSync(path.join(systemSkillDir, "SKILL.md"), "---\nname: system-skill\ndescription: system\n---\n", "utf8");
    mkdirSync(path.join(home, "skills", "not-a-skill"), { recursive: true });

    const summary = inspectCodexConfig({ CODEX_HOME: home }, home);
    assert.equal(summary.model, "deepseek-flash");
    assert.equal(summary.provider, "deepseek");
    assert.deepEqual(summary.envKeyNames, ["DEEPSEEK_API_KEY"]);

    const env = {
      CODEX_HOME: home,
      DEEPSEEK_API_KEY: "secret-value",
      UNRELATED_SECRET: "must-not-pass"
    };
    const runtime = prepareCodexRuntime("", { env, homeOverride: home });
    try {
      assert.equal(runtime.env.CODEX_HOME, runtime.home);
      assert.notEqual(runtime.home, home);
      const copiedConfig = readFileSync(path.join(runtime.home, "config.toml"), "utf8");
      assert.match(copiedConfig, /model_provider = "deepseek"/);
      assert.match(copiedConfig, /\[model_providers\.deepseek\]/);
      assert.doesNotMatch(copiedConfig, /plugins|notify/);
      assert.equal(existsSync(path.join(runtime.home, "auth.json")), true);
      assert.equal(existsSync(path.join(runtime.home, "models.json")), true);
      assert.equal(existsSync(path.join(runtime.home, "fast.config.toml")), true);
      assert.equal(runtime.linkedSkillGroups, 2);
      assert.match(readFileSync(path.join(runtime.home, "skills", "demo-game-skill", "SKILL.md"), "utf8"), /demo-game-skill/);
      assert.equal(existsSync(path.join(runtime.home, "skills", "not-a-skill")), false);
      assert.deepEqual(allowedProviderEnv(runtime.envKeyNames, env), {
        DEEPSEEK_API_KEY: "secret-value"
      });
    } finally {
      rmSync(runtime.home, { recursive: true, force: true });
    }
    assert.equal(existsSync(path.join(skillDir, "SKILL.md")), true, "removing the isolated runtime must never delete the source skill");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
