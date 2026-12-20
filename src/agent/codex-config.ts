import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const BLOCKED_SECTION_ROOTS = new Set([
  "plugins",
  "mcp_servers",
  "marketplaces",
  "desktop",
  "hooks",
  "analytics",
  "feedback",
  "apps"
]);

const BLOCKED_ROOT_KEYS = new Set([
  "notify",
  "mcp_servers",
  "plugins",
  "marketplaces",
  "desktop",
  "analytics",
  "feedback"
]);

export type CodexConfigSummary = {
  homeDir: string;
  configPath: string;
  exists: boolean;
  model: string | null;
  provider: string | null;
  envKeyNames: string[];
};

function unquoteToml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function resolveCodexHome(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CODEX_HOME?.trim();
  return path.resolve(configured || path.join(os.homedir(), ".codex"));
}

/**
 * Codex CLI exec should inherit the user's model/provider/auth settings, but it
 * should not cold-start desktop plugins, marketplace sync or MCP processes for
 * a one-shot structured response. This keeps model/provider/profiles/features
 * and strips only interactive/runtime sidecar sections.
 */
export function sanitizeCodexConfig(raw: string): string {
  const output: string[] = [];
  let skipSection = false;
  let skippingRootValue = false;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (const line of raw.split(/\r?\n/)) {
    if (skippingRootValue) {
      for (const char of line) {
        if (char === "[") bracketDepth += 1;
        if (char === "]") bracketDepth -= 1;
        if (char === "{") braceDepth += 1;
        if (char === "}") braceDepth -= 1;
      }
      if (bracketDepth <= 0 && braceDepth <= 0) skippingRootValue = false;
      continue;
    }

    const section = /^\s*\[\[?([^\]]+)\]\]?\s*(?:#.*)?$/.exec(line);
    if (section) {
      const root = section[1].split(".")[0].trim().replace(/^["']|["']$/g, "");
      skipSection = BLOCKED_SECTION_ROOTS.has(root);
      if (!skipSection) output.push(line);
      continue;
    }
    if (skipSection) continue;

    const rootAssignment = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*=/.exec(line);
    if (rootAssignment && BLOCKED_ROOT_KEYS.has(rootAssignment[1])) {
      for (const char of line.slice(line.indexOf("=") + 1)) {
        if (char === "[") bracketDepth += 1;
        if (char === "]") bracketDepth -= 1;
        if (char === "{") braceDepth += 1;
        if (char === "}") braceDepth -= 1;
      }
      skippingRootValue = bracketDepth > 0 || braceDepth > 0;
      continue;
    }
    output.push(line);
  }
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function inspectCodexConfig(
  env: NodeJS.ProcessEnv = process.env,
  homeOverride?: string
): CodexConfigSummary {
  const homeDir = path.resolve(homeOverride || resolveCodexHome(env));
  const configPath = path.join(homeDir, "config.toml");
  if (!existsSync(configPath)) {
    return { homeDir, configPath, exists: false, model: null, provider: null, envKeyNames: [] };
  }
  const raw = readFileSync(configPath, "utf8");
  let model: string | null = null;
  let provider: string | null = null;
  const envKeyNames = new Set<string>();
  let topLevel = true;
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*\[\[?[^\]]+\]\]?/.test(line)) {
      topLevel = false;
    }
    if (topLevel) {
      const modelMatch = /^\s*model\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line);
      if (modelMatch) model = unquoteToml(modelMatch[1]);
      const providerMatch = /^\s*model_provider\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line);
      if (providerMatch) provider = unquoteToml(providerMatch[1]);
    }
    const envKeyMatch = /^\s*env_key\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/.exec(line);
    if (envKeyMatch) envKeyNames.add(envKeyMatch[1]);
  }
  return {
    homeDir,
    configPath,
    exists: true,
    model,
    provider,
    envKeyNames: [...envKeyNames]
  };
}

export function codexReasoningEffort(): string {
  return process.env.FOUNDRY_REASONING_EFFORT?.trim() || "max";
}

function containsSkillManifest(directory: string, depth = 0): boolean {
  if (existsSync(path.join(directory, "SKILL.md"))) return true;
  if (depth >= 2) return false;
  try {
    return readdirSync(directory, { withFileTypes: true }).some(
      (entry) => entry.isDirectory() && containsSkillManifest(path.join(directory, entry.name), depth + 1)
    );
  } catch {
    return false;
  }
}

/**
 * Expose the user's local Skills to the isolated Codex home without granting
 * writes. Directory junctions/copies are removed with the temporary home.
 */
export function attachLocalCodexSkills(home: string, sourceHome: string): number {
  const sourceRoot = path.join(sourceHome, "skills");
  if (!existsSync(sourceRoot)) return 0;
  const targetRoot = path.join(home, "skills");
  mkdirSync(targetRoot, { recursive: true });
  let linked = 0;
  for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const source = path.join(sourceRoot, entry.name);
    if (!containsSkillManifest(source)) continue;
    const target = path.join(targetRoot, entry.name);
    try {
      symlinkSync(source, target, process.platform === "win32" ? "junction" : "dir");
    } catch {
      cpSync(source, target, { recursive: true, dereference: true });
    }
    linked += 1;
  }
  return linked;
}

export function prepareCodexRuntime(
  modelOverride = "",
  options: { env?: NodeJS.ProcessEnv; homeOverride?: string } = {}
): {
  home: string;
  model: string;
  env: NodeJS.ProcessEnv;
  envKeyNames: string[];
  summary: CodexConfigSummary;
  linkedSkillGroups: number;
} {
  const env = options.env ?? process.env;
  const summary = inspectCodexConfig(env, options.homeOverride);
  const home = mkdtempSync(path.join(os.tmpdir(), "foundry-codex-home-"));
  if (summary.exists) {
    const raw = readFileSync(summary.configPath, "utf8");
    writeFileSync(path.join(home, "config.toml"), sanitizeCodexConfig(raw), "utf8");
  } else if (modelOverride) {
    writeFileSync(path.join(home, "config.toml"), `model = ${JSON.stringify(modelOverride)}\n`, "utf8");
  }
  for (const filename of ["auth.json", "models.json"]) {
    const source = path.join(summary.homeDir, filename);
    if (existsSync(source)) copyFileSync(source, path.join(home, filename));
  }
  if (existsSync(summary.homeDir)) {
    for (const entry of readdirSync(summary.homeDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".config.toml")) continue;
      copyFileSync(path.join(summary.homeDir, entry.name), path.join(home, entry.name));
    }
  }
  const linkedSkillGroups = attachLocalCodexSkills(home, summary.homeDir);
  return {
    home,
    model: modelOverride.trim(),
    env: { ...env, CODEX_HOME: home },
    envKeyNames: summary.envKeyNames,
    summary,
    linkedSkillGroups
  };
}

export function allowedProviderEnv(
  envKeyNames: string[],
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    envKeyNames.flatMap((name) =>
      env[name] === undefined ? [] : [[name, env[name]]]
    )
  );
}
