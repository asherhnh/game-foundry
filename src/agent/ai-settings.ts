import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { FoundryDatabase, parseJson } from "../core/database.js";
import { commandInvocation, readVersion, resolveExecutableCommand } from "../adapters/tools.js";
import { inspectCodexConfig } from "./codex-config.js";
import { inspectClaudeConfig } from "./claude-config.js";

export type AIProviderKind = "demo" | "openai" | "deepseek" | "codex" | "claude_code";

export type AISettings = {
  provider: AIProviderKind;
  openai: {
    apiKey: string;
    baseUrl: string;
    model: string;
  };
  deepseek: {
    apiKey: string;
    baseUrl: string;
    model: string;
  };
  codex: {
    command: string;
    model: string;
  };
  claudeCode: {
    command: string;
    model: string;
  };
};

export type AISettingsPublic = {
  provider: AIProviderKind;
  openai: {
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    apiKeyHint: string;
  };
  deepseek: {
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    apiKeyHint: string;
  };
  codex: {
    command: string;
    model: string;
    available: boolean;
    authenticated: boolean | null;
    detectedPath: string | null;
    version: string | null;
    configPath: string | null;
    reusedUserConfig: boolean;
    effectiveModel: string | null;
    effectiveProvider: string | null;
    authSource: "provider-env" | "auth-json" | "none" | "cli" | "unknown";
  };
  claudeCode: {
    command: string;
    model: string;
    available: boolean;
    authenticated: boolean | null;
    detectedPath: string | null;
    version: string | null;
    configPath: string | null;
    globalConfigPath: string | null;
    reusedUserConfig: boolean;
    effectiveModel: string | null;
    effectiveProvider: string;
    baseUrl: string | null;
    effort: string;
    authSource: "api-key-env" | "auth-token-env" | "api-key-helper" | "local-cli" | "none";
  };
};

const SETTINGS_KEY = "ai.settings.v1";
const PROVIDERS: AIProviderKind[] = ["demo", "openai", "deepseek", "codex", "claude_code"];

export class AISettingsService {
  private readonly detectionCache = new Map<
    string,
    { available: boolean; authenticated: boolean | null; path: string | null; version: string | null }
  >();

  constructor(private readonly database: FoundryDatabase) {}

  private stored(): Partial<AISettings> {
    const row = this.database.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get(SETTINGS_KEY) as { value: string } | undefined;
    return parseJson<Partial<AISettings>>(row?.value, {});
  }

  get(): AISettings {
    const stored = this.stored();
    const provider =
      stored.provider && PROVIDERS.includes(stored.provider)
        ? stored.provider
        : process.env.OPENAI_API_KEY
          ? "openai"
          : "demo";
    return {
      provider,
      openai: {
        apiKey: stored.openai?.apiKey || process.env.OPENAI_API_KEY || "",
        baseUrl: stored.openai?.baseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
        model: stored.openai?.model || process.env.OPENAI_MODEL || "gpt-4.1-mini"
      },
      deepseek: {
        apiKey: stored.deepseek?.apiKey || process.env.DEEPSEEK_API_KEY || "",
        baseUrl: stored.deepseek?.baseUrl || process.env.FOUNDRY_DEEPSEEK_BASE_URL || "https://api.deepseek.com",
        model: stored.deepseek?.model || process.env.FOUNDRY_DEEPSEEK_MODEL || "deepseek-flash"
      },
      codex: {
        command: stored.codex?.command || process.env.FOUNDRY_CODEX_BIN || "codex",
        model: stored.codex?.model || ""
      },
      claudeCode: {
        command: stored.claudeCode?.command || process.env.FOUNDRY_CLAUDE_BIN || "claude",
        model: stored.claudeCode?.model || ""
      }
    };
  }

  publicSettings(): AISettingsPublic {
    const settings = this.get();
    const codex = this.detect("codex", settings.codex.command);
    const claude = this.detect("claude_code", settings.claudeCode.command);
    const codexConfig = inspectCodexConfig();
    const claudeConfig = inspectClaudeConfig();
    const providerEnvReady = codexConfig.envKeyNames.some((name) => Boolean(process.env[name]));
    const authJsonPresent = existsSync(`${codexConfig.homeDir}/auth.json`);
    const codexAuthenticated = providerEnvReady || authJsonPresent ? true : codex.authenticated;
    const authSource: AISettingsPublic["codex"]["authSource"] = providerEnvReady
      ? "provider-env"
      : authJsonPresent
        ? "auth-json"
        : codexAuthenticated === true
          ? "cli"
          : codexAuthenticated === false
            ? "none"
            : "unknown";
    const claudeAuthenticated =
      claudeConfig.authSource === "local-cli" ? claude.authenticated : true;
    const key = settings.openai.apiKey;
    const deepseekKey = settings.deepseek.apiKey;
    return {
      provider: settings.provider,
      openai: {
        baseUrl: settings.openai.baseUrl,
        model: settings.openai.model,
        hasApiKey: Boolean(key),
        apiKeyHint: key ? `••••${key.slice(-4)}` : ""
      },
      deepseek: {
        baseUrl: settings.deepseek.baseUrl,
        model: settings.deepseek.model,
        hasApiKey: Boolean(deepseekKey),
        apiKeyHint: deepseekKey ? `••••${deepseekKey.slice(-4)}` : ""
      },
      codex: {
        command: settings.codex.command,
        model: settings.codex.model,
        available: codex.available,
        authenticated: codexAuthenticated,
        detectedPath: codex.path,
        version: codex.version,
        configPath: codexConfig.exists ? codexConfig.configPath : null,
        reusedUserConfig: codexConfig.exists,
        effectiveModel: settings.codex.model || codexConfig.model,
        effectiveProvider: codexConfig.provider,
        authSource
      },
      claudeCode: {
        command: settings.claudeCode.command,
        model: settings.claudeCode.model,
        available: claude.available,
        authenticated: claudeAuthenticated,
        detectedPath: claude.path,
        version: claude.version,
        configPath: claudeConfig.settingsExists ? claudeConfig.settingsPath : null,
        globalConfigPath: existsSync(claudeConfig.globalConfigPath) ? claudeConfig.globalConfigPath : null,
        reusedUserConfig: claudeConfig.settingsExists || existsSync(claudeConfig.globalConfigPath),
        effectiveModel: settings.claudeCode.model || claudeConfig.model,
        effectiveProvider: claudeConfig.provider,
        baseUrl: claudeConfig.baseUrl,
        effort: claudeConfig.effort,
        authSource:
          claudeAuthenticated === false
            ? "none"
            : claudeConfig.authSource
      }
    };
  }

  private detect(kind: "codex" | "claude_code", command: string): {
    available: boolean;
    authenticated: boolean | null;
    path: string | null;
    version: string | null;
  } {
    const cacheKey = `${kind}:${command}`;
    const cached = this.detectionCache.get(cacheKey);
    if (cached) return cached;
    const resolved = resolveExecutableCommand(command);
    if (!resolved) {
      const missing = { available: false, authenticated: null, path: null, version: null };
      this.detectionCache.set(cacheKey, missing);
      return missing;
    }
    const version = readVersion(resolved, ["--version"]);
    const authenticated = this.probeAuthentication(kind, resolved);
    const detected = { available: true, authenticated, path: resolved, version };
    this.detectionCache.set(cacheKey, detected);
    return detected;
  }

  private probeAuthentication(kind: "codex" | "claude_code", executable: string): boolean | null {
    const args = kind === "codex" ? ["login", "status"] : ["auth", "status", "--json"];
    const invocation = commandInvocation(executable, args);
    const result = spawnSync(invocation.executable, invocation.args, {
      encoding: "utf8",
      windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      timeout: 8000
    });
    if (result.error || result.status === null) return null;
    if (kind === "codex") {
      if (result.status === 0) return true;
      return /not logged in|please log in|login required/i.test(`${result.stdout ?? ""}${result.stderr ?? ""}`)
        ? false
        : null;
    }
    try {
      const status = JSON.parse(`${result.stdout ?? ""}`) as { loggedIn?: unknown };
      return typeof status.loggedIn === "boolean" ? status.loggedIn : null;
    } catch {
      return null;
    }
  }

  save(input: {
    provider?: AIProviderKind;
    openai?: { apiKey?: string; baseUrl?: string; model?: string; clearApiKey?: boolean };
    deepseek?: { apiKey?: string; baseUrl?: string; model?: string; clearApiKey?: boolean };
    codex?: { command?: string; model?: string };
    claudeCode?: { command?: string; model?: string };
  }): AISettingsPublic {
    const current = this.stored();
    const provider = input.provider ?? current.provider ?? this.get().provider;
    if (!PROVIDERS.includes(provider)) throw new Error("不支持的 AI 提供方。");
    const baseUrl = (input.openai?.baseUrl ?? current.openai?.baseUrl ?? this.get().openai.baseUrl).trim();
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error("OpenAI 兼容接口地址必须以 http:// 或 https:// 开头。");
    let apiKey = current.openai?.apiKey ?? "";
    if (input.openai?.clearApiKey) apiKey = "";
    else if (input.openai?.apiKey?.trim()) apiKey = input.openai.apiKey.trim();
    const deepseekBaseUrl = (input.deepseek?.baseUrl ?? current.deepseek?.baseUrl ?? this.get().deepseek.baseUrl).trim();
    if (!/^https?:\/\//i.test(deepseekBaseUrl)) throw new Error("DeepSeek 接口地址必须以 http:// 或 https:// 开头。");
    let deepseekApiKey = current.deepseek?.apiKey ?? "";
    if (input.deepseek?.clearApiKey) deepseekApiKey = "";
    else if (input.deepseek?.apiKey?.trim()) deepseekApiKey = input.deepseek.apiKey.trim();
    const next: AISettings = {
      provider,
      openai: {
        apiKey,
        baseUrl,
        model: (input.openai?.model ?? current.openai?.model ?? this.get().openai.model).trim() || "gpt-4.1-mini"
      },
      deepseek: {
        apiKey: deepseekApiKey,
        baseUrl: deepseekBaseUrl,
        model: (input.deepseek?.model ?? current.deepseek?.model ?? this.get().deepseek.model).trim() || "deepseek-flash"
      },
      codex: {
        command: (input.codex?.command ?? current.codex?.command ?? this.get().codex.command).trim() || "codex",
        model: (input.codex?.model ?? current.codex?.model ?? "").trim()
      },
      claudeCode: {
        command:
          (input.claudeCode?.command ?? current.claudeCode?.command ?? this.get().claudeCode.command).trim() || "claude",
        model: (input.claudeCode?.model ?? current.claudeCode?.model ?? "").trim()
      }
    };
    this.database.db
      .prepare(
        `INSERT INTO meta(key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(SETTINGS_KEY, JSON.stringify(next));
    this.detectionCache.clear();
    return this.publicSettings();
  }
}
