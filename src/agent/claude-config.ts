import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type ClaudeConfigSummary = {
  configDir: string;
  settingsPath: string;
  globalConfigPath: string;
  settingsExists: boolean;
  model: string | null;
  provider: string;
  baseUrl: string | null;
  effort: string;
  authSource: "api-key-env" | "auth-token-env" | "api-key-helper" | "local-cli";
  providerEnvNames: string[];
};

type JsonRecord = Record<string, unknown>;

function readJsonObject(filePath: string): JsonRecord {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonRecord)
      : {};
  } catch {
    return {};
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function resolveClaudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), ".claude"));
}

export function claudeReasoningEffort(): string {
  return process.env.FOUNDRY_REASONING_EFFORT?.trim() || "max";
}

export function inspectClaudeConfig(
  env: NodeJS.ProcessEnv = process.env,
  configDirOverride?: string
): ClaudeConfigSummary {
  const configDir = path.resolve(configDirOverride || resolveClaudeConfigDir(env));
  const settingsPath = path.join(configDir, "settings.json");
  const globalConfigPath = path.join(path.dirname(configDir), ".claude.json");
  const settings = readJsonObject(settingsPath);
  const globalConfig = readJsonObject(globalConfigPath);
  const settingsEnv =
    settings.env && typeof settings.env === "object" && !Array.isArray(settings.env)
      ? (settings.env as JsonRecord)
      : {};
  const configuredEnvNames = Object.keys(settingsEnv);
  const providerEnvNames = new Set<string>(
    configuredEnvNames.filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_|AWS_BEARER_TOKEN_BEDROCK$|GOOGLE_APPLICATION_CREDENTIALS$)/.test(name))
  );
  for (const name of [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CONFIG_DIR"
  ]) {
    providerEnvNames.add(name);
  }
  const baseUrl =
    stringValue(settingsEnv.ANTHROPIC_BASE_URL) ??
    stringValue(env.ANTHROPIC_BASE_URL) ??
    null;
  const model =
    stringValue(env.ANTHROPIC_MODEL) ??
    stringValue(settingsEnv.ANTHROPIC_MODEL) ??
    stringValue(settings.model) ??
    stringValue(globalConfig.model) ??
    null;
  const authSource = stringValue(env.ANTHROPIC_API_KEY) || stringValue(settingsEnv.ANTHROPIC_API_KEY)
    ? "api-key-env"
    : stringValue(env.ANTHROPIC_AUTH_TOKEN) ||
        stringValue(env.CLAUDE_CODE_OAUTH_TOKEN) ||
        stringValue(settingsEnv.ANTHROPIC_AUTH_TOKEN)
      ? "auth-token-env"
      : stringValue(settings.apiKeyHelper)
        ? "api-key-helper"
        : "local-cli";
  let provider = "anthropic";
  if (baseUrl) {
    try {
      provider = new URL(baseUrl).host;
    } catch {
      provider = baseUrl;
    }
  }
  return {
    configDir,
    settingsPath,
    globalConfigPath,
    settingsExists: existsSync(settingsPath),
    model,
    provider,
    baseUrl,
    effort: claudeReasoningEffort(),
    authSource,
    providerEnvNames: [...providerEnvNames]
  };
}

export function claudeExecArgs(modelOverride = "", effort = claudeReasoningEffort()): string[] {
  const args = [
    "-p",
    "--safe-mode",
    "--strict-mcp-config",
    "--tools",
    "",
    "--no-session-persistence",
    "--output-format",
    "text",
    "--effort",
    effort
  ];
  if (modelOverride.trim()) args.push("--model", modelOverride.trim());
  return args;
}

export function allowedClaudeProviderEnv(
  env: NodeJS.ProcessEnv = process.env,
  configDirOverride?: string
): NodeJS.ProcessEnv {
  const summary = inspectClaudeConfig(env, configDirOverride);
  const settings = readJsonObject(summary.settingsPath);
  const settingsEnv =
    settings.env && typeof settings.env === "object" && !Array.isArray(settings.env)
      ? (settings.env as JsonRecord)
      : {};
  const result: NodeJS.ProcessEnv = {};
  for (const name of summary.providerEnvNames) {
    if (env[name] !== undefined) {
      result[name] = env[name];
    } else if (typeof settingsEnv[name] === "string") {
      result[name] = settingsEnv[name] as string;
    }
  }
  return result;
}

export function claudeRuntimeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result = allowedClaudeProviderEnv(env);
  for (const name of ["PATH", "PATHEXT", "SYSTEMROOT", "SystemRoot", "COMSPEC", "ComSpec", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
    if (env[name] !== undefined) result[name] = env[name];
  }
  return result;
}
