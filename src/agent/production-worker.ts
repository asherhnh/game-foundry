import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { commandInvocation, resolveExecutableCommand } from "../adapters/tools.js";
import { AISettingsService } from "./ai-settings.js";
import {
  allowedProviderEnv,
  codexReasoningEffort,
  prepareCodexRuntime
} from "./codex-config.js";

export const WorkerFileSchema = z.object({
  path: z.string().min(1).max(240),
  content: z.string().max(400_000)
});
export const WorkerPlaceholderSchema = z.object({
  item: z.string().min(1).max(160),
  replacementPlan: z.string().min(1).max(300),
  dueAt: z.string().min(1).max(60)
});
export const ProductionWorkerOutputSchema = z.object({
  summary: z.string().min(1).max(500),
  files: z.array(WorkerFileSchema).min(1).max(20),
  placeholders: z.array(WorkerPlaceholderSchema).max(20).default([]),
  assetIds: z.array(z.string().min(1).max(80)).max(20).optional().default([])
});
export type ProductionWorkerOutput = {
  summary: string;
  files: Array<{ path: string; content: string }>;
  placeholders: Array<{ item: string; replacementPlan: string; dueAt: string }>;
  assetIds?: string[];
};

export type AcceptedWorkerAsset = {
  id: string;
  role: string;
  kind: "image" | "audio";
  resourcePath: string;
};

export type ProductionWorkerInput = {
  projectName: string;
  goal: string;
  allowedPaths: string[];
  sliceContext: string;
  acceptance: string[];
  acceptedAssets?: AcceptedWorkerAsset[];
};

export interface ProductionWorkerGateway {
  generate(input: ProductionWorkerInput): Promise<ProductionWorkerOutput>;
}

function workerSystemPrompt(): string {
  return `You are Game Foundry Production Worker. Produce a small, verifiable Godot 4 deliverable inside the allowed write scopes. Return strict JSON only: {"summary":string,"files":[{"path":string,"content":string}],"placeholders":[{"item":string,"replacementPlan":string,"dueAt":string}],"assetIds"?:string[]}. Use forward slashes. Paths must stay under allowedPaths. For a new Godot project include game/project.godot, game/main.tscn and game/main.gd with a valid main scene that starts and exits cleanly. If acceptedAssets are supplied, you may reference only their resourcePath values in code and put their ids in assetIds; never invent or copy other asset paths. Do not include secrets, absolute paths, network calls, shell commands, binary data, or files outside scope. Keep the deliverable within the work order's observable acceptance.`;
}

function parseWorkerOutput(content: string): ProductionWorkerOutput {
  let cleaned = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenced) cleaned = fenced[1];
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Production Worker returned no JSON deliverable.");
  return ProductionWorkerOutputSchema.parse(JSON.parse(cleaned.slice(start, end + 1))) as ProductionWorkerOutput;
}

function workerProcessEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const allowed = [
    "PATH",
    "PATHEXT",
    "SystemRoot",
    "WINDIR",
    "ComSpec",
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP"
  ];
  return {
    ...Object.fromEntries(allowed.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]]))),
    ...extra
  };
}

function demoDeliverable(input: ProductionWorkerInput): ProductionWorkerOutput {
  const base = (input.allowedPaths.find((scope) => scope.startsWith("game")) ?? input.allowedPaths[0] ?? "game/")
    .replace(/\\/g, "/")
    .replace(/\/?$/, "/");
  const name = input.projectName.replace(/["\r\n]/g, " ").slice(0, 80);
  const goal = input.goal.replace(/[\r\n]/g, " ").slice(0, 240);
  const accepted = input.acceptedAssets ?? [];
  const image = accepted.find((asset) => asset.kind === "image");
  const audio = accepted.find((asset) => asset.kind === "audio");
  return {
    summary: `生成了可由 Godot 4 直接启动的最小生产切片，用于验证“${goal}”的工作单、隔离 Worker、独立 Verifier、Integrator 与构建哈希链。`,
    files: [
      {
        path: `${base}project.godot`,
        content: `; Engine configuration file.\nconfig_version=5\n\n[application]\n\nconfig/name=${JSON.stringify(name)}\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[display]\n\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\nwindow/size/window_width_override=1280\nwindow/size/window_height_override=720\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.mobile="gl_compatibility"\n`
      },
      {
        path: `${base}main.tscn`,
        content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ProductionSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
      },
      {
        path: `${base}main.gd`,
        content: `extends Node2D\n\nconst WORK_ORDER := ${JSON.stringify(goal)}\nconst FOUNDRY_IMAGE := ${JSON.stringify(image?.resourcePath ?? "")}\nconst FOUNDRY_AUDIO := ${JSON.stringify(audio?.resourcePath ?? "")}\nvar loop_count := 0\n\nfunc _ready() -> void:\n\tvar label := Label.new()\n\tlabel.position = Vector2(48, 48)\n\tlabel.text = "Game Foundry Alpha Slice\\nSpace: verify production input\\nEsc: quit"\n\tadd_child(label)\n\tif FOUNDRY_IMAGE != "" and ResourceLoader.exists(FOUNDRY_IMAGE):\n\t\tvar texture := load(FOUNDRY_IMAGE) as Texture2D\n\t\tif texture != null:\n\t\t\tvar sprite := Sprite2D.new()\n\t\t\tsprite.texture = texture\n\t\t\tsprite.position = Vector2(980, 360)\n\t\t\tadd_child(sprite)\n\tif FOUNDRY_AUDIO != "" and ResourceLoader.exists(FOUNDRY_AUDIO):\n\t\tvar stream := load(FOUNDRY_AUDIO) as AudioStream\n\t\tif stream != null:\n\t\t\tvar player := AudioStreamPlayer.new()\n\t\t\tplayer.stream = stream\n\t\t\tadd_child(player)\n\t\t\tplayer.play()\n\tprint("[foundry] production build ready: ", WORK_ORDER)\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and not event.echo:\n\t\tif event.keycode == KEY_ESCAPE:\n\t\t\tget_tree().quit()\n\t\telif event.keycode == KEY_SPACE:\n\t\t\tloop_count += 1\n\t\t\tprint("[foundry] production loop accepted: ", loop_count)\n`
      }
    ],
    placeholders: [],
    assetIds: [image?.id, audio?.id].filter((id): id is string => Boolean(id))
  };
}

async function openAiWorker(
  api: { apiKey: string; baseUrl: string; model: string },
  input: ProductionWorkerInput
): Promise<ProductionWorkerOutput> {
  if (!api.apiKey) throw new Error("模型 API Key 未配置。");
  const response = await fetch(`${api.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${api.apiKey}`
    },
    signal: AbortSignal.timeout(Number(process.env.FOUNDRY_AI_TIMEOUT_MS ?? 300_000)),
    body: JSON.stringify({
      model: api.model,
      reasoning_effort: process.env.FOUNDRY_REASONING_EFFORT?.trim() || "max",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: workerSystemPrompt() },
        { role: "user", content: JSON.stringify(input) }
      ]
    })
  });
  if (!response.ok) throw new Error(`Production Worker model ${response.status}: ${await response.text()}`);
  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("Production Worker model returned empty content.");
  return parseWorkerOutput(content);
}

function localCliWorker(
  config: ReturnType<AISettingsService["get"]>,
  input: ProductionWorkerInput
): ProductionWorkerOutput {
  const prompt = `${workerSystemPrompt()}\n\nWork order input:\n${JSON.stringify(input)}\n\nReturn only the JSON object. Do not call tools or modify files.`;
  const timeout = Number(process.env.FOUNDRY_AI_TIMEOUT_MS ?? 300_000);
  if (config.provider === "codex") {
    const resolved = resolveExecutableCommand(config.codex.command);
    if (!resolved) throw new Error(`未找到 Codex CLI：${config.codex.command}`);
    if (config.codex.model && !/^[A-Za-z0-9._:/@+\-\[\]]+$/.test(config.codex.model)) throw new Error("模型名称包含不支持的字符。");
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "foundry-worker-"));
    const outputFile = path.join(tempDir, "last-message.txt");
    const runtime = prepareCodexRuntime(config.codex.model);
    const args = [
      "exec",
      "--skip-git-repo-check",
      "--ephemeral",
      "-c",
      `model_reasoning_effort="${codexReasoningEffort()}"`,
      "--sandbox",
      "read-only",
      "--color",
      "never",
      "--output-last-message",
      outputFile
    ];
    if (config.codex.model) args.push("--model", config.codex.model);
    args.push("-");
    try {
      const invocation = commandInvocation(resolved, args);
      const result = spawnSync(invocation.executable, invocation.args, {
        input: prompt,
        encoding: "utf8",
        windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        env: workerProcessEnv({
          ...allowedProviderEnv(runtime.envKeyNames),
          CODEX_HOME: runtime.home
        }),
        timeout,
        maxBuffer: 10 * 1024 * 1024
      });
      if (result.error) throw new Error(`Codex Worker 无法运行：${result.error.message}`);
      if (result.status !== 0) throw new Error(`Codex Worker 失败（${result.status}）：${`${result.stderr ?? ""}${result.stdout ?? ""}`.slice(-1200)}`);
      const content = existsSync(outputFile) ? readFileSync(outputFile, "utf8") : `${result.stdout ?? ""}`;
      return parseWorkerOutput(content);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtime.home, { recursive: true, force: true });
    }
  }
  const resolved = resolveExecutableCommand(config.claudeCode.command);
  if (!resolved) throw new Error(`未找到 Claude Code CLI：${config.claudeCode.command}`);
  const args = ["-p", "--restricted", "--tools", "", "--output-format", "text"];
  args.push("--effort", process.env.FOUNDRY_REASONING_EFFORT?.trim() || "max");
  if (config.claudeCode.model) args.push("--model", config.claudeCode.model);
  const invocation = commandInvocation(resolved, args);
  const result = spawnSync(invocation.executable, invocation.args, {
    input: prompt,
    encoding: "utf8",
    windowsHide: true,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    env: workerProcessEnv(),
    timeout,
    maxBuffer: 10 * 1024 * 1024
  });
  if (result.error) throw new Error(`Claude Worker 无法运行：${result.error.message}`);
  if (result.status !== 0) throw new Error(`Claude Worker 失败（${result.status}）：${`${result.stderr ?? ""}${result.stdout ?? ""}`.slice(-1200)}`);
  return parseWorkerOutput(`${result.stdout ?? ""}`);
}

export class ConfigurableProductionWorkerGateway implements ProductionWorkerGateway {
  constructor(private readonly settings: AISettingsService) {}

  async generate(input: ProductionWorkerInput): Promise<ProductionWorkerOutput> {
    const config = this.settings.get();
    if (config.provider === "demo") return demoDeliverable(input);
    if (config.provider === "openai") return openAiWorker(config.openai, input);
    if (config.provider === "deepseek") return openAiWorker(config.deepseek, input);
    return localCliWorker(config, input);
  }
}
