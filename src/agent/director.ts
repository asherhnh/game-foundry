import { createHash, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DesignPatchSchema } from "../core/schema.js";
import { applyOperations, GraphState } from "../core/graph.js";
import { stableHash } from "../core/evidence.js";
import {
  MechanismRegistry,
  validateMechanismProposal
} from "./mechanism-adapters.js";
import { createDefaultGameMechanismCatalog } from "../core/mechanism-plugins.js";
import { AISettingsService } from "./ai-settings.js";
import { commandInvocation, resolveExecutableCommand } from "../adapters/tools.js";
import { codexReasoningEffort, prepareCodexRuntime } from "./codex-config.js";
import { claudeExecArgs, claudeRuntimeEnv } from "./claude-config.js";
import type { DirectorConversationContext } from "../core/conversation.js";

export type DirectorProposal = {
  mode: "demo" | "model";
  reply: string;
  patch: DesignPatch;
  strongestCounterargument: string;
  strongerAlternative: string | null;
  memoryUsed?: {
    asOfRevision: number;
    freshEvidence: number;
    experimentsReviewed: number;
    rejectedCandidates: number;
    rollbacks: number;
    gateBlockers: number;
    researchSources: number;
    researchBriefId: string | null;
    latestLesson: string | null;
  };
  memoryConflict?: {
    label: string;
    summary: string;
  };
  alternatives?: Array<{
    id: string;
    label: string;
    summary: string;
    patch: DesignPatch;
    strongestCounterargument: string;
    strongerAlternative: string;
  }>;
};

export type DirectorMemory = {
  asOfRevision: number;
  freshEvidence: Array<{
    id: string;
    kind: string;
    status: string;
    summary: string;
  }>;
  experiments: Array<{
    name: string;
    status: string;
    outcome: string | null;
    positive: number;
    negative: number;
    ambiguous: number;
    keyBehaviors: string[];
  }>;
  rejectedCandidates: Array<{
    label: string;
    status: string;
    signature: string;
    summary: string;
  }>;
  rollbacks: Array<{
    revision: number;
    restoredRevision: number;
    summary: string;
  }>;
  gateBlockers: Array<{
    gate: string;
    status: string;
    code: string;
    title: string;
    fix: string;
  }>;
  research?: {
    briefId: string;
    idea: string;
    query: string;
    status: string;
    decision: string | null;
    decisionNote: string;
    stale: boolean;
    recommendation: string;
    strongestCounterargument: string;
    comparables: Array<{
      title: string;
      priceUsd: number | null;
      releaseDate: string | null;
      genres: string[];
      recommendationsTotal: number | null;
    }>;
    findings: Array<{
      category: string;
      statement: string;
      basis: "fact" | "inference";
      confidence: number;
      sourceIds: string[];
    }>;
  } | null;
};

export function killChildTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.unref();
  } else {
    child.kill("SIGKILL");
  }
}

export function isCompleteJsonResult(content: string): boolean {
  const trimmed = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!trimmed) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } catch {
    return false;
  }
}

export function runChild(
  invocation: { executable: string; args: string[]; windowsVerbatimArguments?: boolean },
  options: {
    cwd: string;
    input: string;
    timeout: number;
    env?: NodeJS.ProcessEnv;
    earlyCompletionFile?: string;
    earlyCompletionValidator?: (content: string) => boolean;
  }
): Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; timedOut: boolean; spawnError: string | null }> {
  return new Promise((resolve) => {
    const child = spawn(invocation.executable, invocation.args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let earlyWatcher: NodeJS.Timeout | null = null;
    let earlyFallback: NodeJS.Timeout | null = null;
    let earlyStdout: string | null = null;
    const finish = (result: { status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; timedOut: boolean; spawnError: string | null }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (earlyWatcher) clearInterval(earlyWatcher);
      if (earlyFallback) clearTimeout(earlyFallback);
      resolve(result);
    };
    const append = (current: string, chunk: Buffer) => (current + chunk.toString("utf8")).slice(-10 * 1024 * 1024);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });
    timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, options.timeout);
    if (options.earlyCompletionFile) {
      earlyWatcher = setInterval(() => {
        try {
          const content = readFileSync(options.earlyCompletionFile!, "utf8");
          if (!content.trim()) return;
          if (options.earlyCompletionValidator && !options.earlyCompletionValidator(content)) return;
          if (earlyWatcher) clearInterval(earlyWatcher);
          earlyWatcher = null;
          earlyStdout = content;
          killChildTree(child);
          earlyFallback = setTimeout(() => {
            finish({ status: 0, signal: null, stdout: content, stderr, timedOut: false, spawnError: null });
          }, 2_000);
          earlyFallback.unref?.();
        } catch {
          // The output file may not exist yet or may still be mid-write.
        }
      }, 150);
      earlyWatcher.unref?.();
    }
    child.once("error", (error) => {
      finish({ status: null, signal: null, stdout, stderr, timedOut, spawnError: error.message });
    });
    child.once("close", (status, signal) => {
      finish({
        status: earlyStdout !== null ? 0 : status,
        signal,
        stdout: earlyStdout ?? stdout,
        stderr,
        timedOut,
        spawnError: null
      });
    });
    child.stdin?.end(options.input);
  });
}

export interface DirectorGateway {
  propose(
    message: string,
    state: GraphState,
    memory?: DirectorMemory,
    conversation?: DirectorConversationContext
  ): Promise<DirectorProposal>;
}

type DesignPatch = ReturnType<typeof DesignPatchSchema.parse>;

function withMemory(
  proposal: DirectorProposal,
  state: GraphState,
  memory?: DirectorMemory,
  mechanisms?: MechanismRegistry
): DirectorProposal {
  if (!memory) return proposal;
  const latestExperiment = memory.experiments.find((experiment) => experiment.outcome !== null);
  const latestCandidate = memory.rejectedCandidates[0];
  const latestRollback = memory.rollbacks[0];
  const latestLesson = latestExperiment
    ? `实验「${latestExperiment.name}」结论 ${latestExperiment.outcome}：${latestExperiment.keyBehaviors[0] ?? `${latestExperiment.positive} 正 / ${latestExperiment.negative} 负 / ${latestExperiment.ambiguous} 模糊`}`
    : latestRollback
      ? latestRollback.summary
      : latestCandidate
        ? latestCandidate.summary
        : null;
  const next = applyOperations(state.nodes, state.edges, proposal.patch).nodes;
  let conflict: DirectorProposal["memoryConflict"];
  for (const node of state.nodes) {
    if (node.type !== "mechanic" || typeof node.data.simulation !== "object" || node.data.simulation === null) continue;
    const updated = next.find((item) => item.id === node.id);
    if (!updated || typeof updated.data.simulation !== "object" || updated.data.simulation === null) continue;
    let simulation = updated.data.simulation;
    const kind = String((simulation as { kind?: unknown }).kind ?? "");
    if (mechanisms && kind) {
      try {
        simulation = mechanisms.validate(kind, simulation);
      } catch {
        continue;
      }
    }
    const signature = stableHash({
      variant: String(updated.data.variant ?? ""),
      simulation
    });
    const remembered = memory.rejectedCandidates.find((candidate) => candidate.signature === signature);
    if (remembered) {
      conflict = { label: remembered.label, summary: remembered.summary };
      break;
    }
  }
  return {
    ...proposal,
    memoryUsed: {
      asOfRevision: memory.asOfRevision,
      freshEvidence: memory.freshEvidence.length,
      experimentsReviewed: memory.experiments.length,
      rejectedCandidates: memory.rejectedCandidates.length,
      rollbacks: memory.rollbacks.length,
      gateBlockers: memory.gateBlockers.length,
      researchSources: memory.research?.comparables.length ?? 0,
      researchBriefId: memory.research?.briefId ?? null,
      latestLesson
    },
    ...(conflict ? { memoryConflict: conflict } : {})
  };
}

function shortId(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 8);
}

function directorSystemPrompt(mechanisms: MechanismRegistry): string {
  const contracts = JSON.stringify(mechanisms.describeContracts());
  return `You are Game Foundry Director. Return strict JSON only: {"reply":string,"strongestCounterargument":string,"strongerAlternative":string|null,"patch":DesignPatch}. DesignPatch schema: {id,baseRevision,title,rationale,confidence(0..1),assumptions:string[],operations:[{kind:"add_node",node:{id,type,title,subtitle,data}}|{kind:"update_node",id,title?,subtitle?,data?}|{kind:"add_edge",edge:{id,from,to,type}}]}. patch and operations are REQUIRED; operations MUST contain at least one valid operation. If the user only greets, asks a question, or gives context with no explicit design change, still propose one low-confidence, clearly labeled mechanism/assumption candidate relevant to the current project so the response is actionable—never return an empty operations array or omit patch. Node types: charter,promise,pillar,loop,mechanic,system,constraint,assumption,experiment,evidence,decision,artifact. Edge types: supports,depends_on,produces,consumes,validates,blocks,replaces,derived_from. Use baseRevision from current project. Do not create cycles. Conversation memory is strictly scoped to the supplied projectId and workspacePath; never import decisions, messages or facts from another project or workspace. Registered mechanism contracts: ${contracts}. When updating an existing mechanic, keep its simulation.kind unchanged and provide parameters that satisfy that contract. When adding or updating a system with numeric behavior, also provide data.systemModel so algorithms and data structures enter the same revision: {schemaVersion:1,name,description,definitions:{enums,attributes,classes},parameters,flow:{nodes,edges},analysis:{dimensions:[{id,label,expression,unit,description}],views:[{id,label,x,y,lag,note}]},simulation:{ticks,seed,note}}. Flow node kinds are source,pool,drain,gate,converter,register,delay,sink; formula strings must use registered identifiers/functions and flow edges must stay acyclic. Analysis dimensions are safe derived formulas over attributes, parameters, node outputs, registers, pools, sinks and t. When the user message contains human playtest feedback, propose a materially different testable mechanism; never reapply parameters that just failed. Iteration memory is authoritative evidence from prior rounds: do not re-propose a candidate rejected or rolled back in the same context; if you revisit a tested direction, explain what new evidence or changed constraint makes it different.`;
}

function parseModelProposal(
  content: string,
  mechanisms: MechanismRegistry,
  state: GraphState,
  memory?: DirectorMemory
): DirectorProposal {
  let cleaned = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenced) cleaned = fenced[1];
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI provider returned no JSON proposal.");
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Omit<DirectorProposal, "mode" | "patch"> & {
    patch: unknown;
  };
  const patchResult = DesignPatchSchema.safeParse(parsed.patch);
  if (!patchResult.success) {
    const issues = patchResult.error.issues.map((issue) => `${issue.path.join(".") || "patch"}: ${issue.message}`).join("; ");
    throw new Error(`AI provider returned a schema-invalid DesignPatch：${issues}。原始响应摘要：${cleaned.slice(0, 500)}`);
  }
  const proposal: DirectorProposal = {
    mode: "model",
    reply: parsed.reply,
    strongestCounterargument: parsed.strongestCounterargument,
    strongerAlternative: parsed.strongerAlternative ?? null,
    patch: patchResult.data
  };
  for (const { mechanic } of mechanisms.active(state)) {
    const touchesMechanic = proposal.patch.operations.some(
      (operation) => operation.kind === "update_node" && operation.id === mechanic.id
    );
    if (touchesMechanic) validateMechanismProposal(mechanisms, mechanic, proposal);
  }
  return withMemory(proposal, state, memory, mechanisms);
}

function modelUserPrompt(
  message: string,
  state: GraphState,
  memory?: DirectorMemory,
  conversation?: DirectorConversationContext
): string {
  const conversationContext = conversation
    ? {
        conversationId: conversation.id,
        projectId: conversation.projectId,
        workspacePath: conversation.workspacePath,
        title: conversation.title,
        summary: conversation.summary,
        memory: conversation.memory,
        previousMessages: conversation.messages
      }
    : null;
  return `Current graph:${JSON.stringify(state)}\n\nIteration memory:${JSON.stringify(memory ?? null)}\n\nConversation context (current project workspace only):${JSON.stringify(conversationContext)}\n\nUser message:${message}`;
}

export class DemoDirectorGateway implements DirectorGateway {
  constructor(
    private readonly mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory, _conversation?: DirectorConversationContext): Promise<DirectorProposal> {
    const trimmed = message.trim();
    for (const { adapter, mechanic } of this.mechanisms.active(state)) {
      const proposal = adapter.propose({ message: trimmed, state, mechanic });
      if (!proposal) continue;
      validateMechanismProposal(this.mechanisms, mechanic, proposal);
      return withMemory(proposal, state, memory, this.mechanisms);
    }

    const revision = state.project.revision;
    const id = `mechanic:idea_${shortId(trimmed)}`;
    const title = trimmed.length > 28 ? `${trimmed.slice(0, 28)}…` : trimmed || "新的核心机制候选";
    const loop = state.nodes.find((node) => node.type === "loop" && node.status === "active");
    const patch = DesignPatchSchema.parse({
      id: `patch_${randomUUID().slice(0, 8)}`,
      baseRevision: revision,
      title: `把“${title}”变成核心机制候选`,
      rationale: "先把想法变成能连接到循环、并能由可玩实验否定的结构。",
      confidence: 0.64,
      assumptions: ["这个方向会改变玩家的风险判断", "它可以在一个核心循环内被验证"],
      operations: [
        {
          kind: "add_node",
          node: {
            id,
            type: "mechanic",
            title,
            subtitle: "尚未经过可玩实验的核心机制候选",
            data: {
              playerVerb: "待通过微原型明确",
              risk: "尚未验证是否只是新鲜感",
              recentDirection: trimmed
            }
          }
        },
        ...(loop
          ? [
              {
                kind: "add_edge" as const,
                edge: { id: `edge:${id}:loop`, from: id, to: loop.id, type: "produces" as const }
              }
            ]
          : [])
      ]
    });
    return withMemory({
      mode: "demo",
      reply: "我先不替你把它写成结论，而是建成一个可被实验否定的机制候选，并接到核心循环。下一步最便宜的办法是做一个可玩微原型。",
      patch,
      strongestCounterargument: "目前只有语言描述，没有行为证据；它可能只是听起来吸引人。",
      strongerAlternative: "先用 2 至 3 个明显不同的微原型比较，再决定是否保留这条机制。"
    }, state, memory, this.mechanisms);
  }
}

export class OpenAICompatibleDirectorGateway implements DirectorGateway {
  constructor(
    private readonly mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms(),
    private readonly config?: {
      apiKey?: string;
      baseUrl?: string;
      model?: string;
    }
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory, conversation?: DirectorConversationContext): Promise<DirectorProposal> {
    const apiKey = this.config?.apiKey || process.env.OPENAI_API_KEY;
    const baseUrl = this.config?.baseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    const model = this.config?.model || process.env.OPENAI_MODEL || "gpt-4.1-mini";
    const reasoningEffort = process.env.FOUNDRY_REASONING_EFFORT?.trim() || "max";
    if (!apiKey) throw new Error("OPENAI_API_KEY not configured.");
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(Number(process.env.FOUNDRY_AI_TIMEOUT_MS ?? 300_000)),
      body: JSON.stringify({
        model,
        reasoning_effort: reasoningEffort,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: directorSystemPrompt(this.mechanisms) },
          {
            role: "user",
            content: modelUserPrompt(message, state, memory, conversation)
          }
        ]
      })
    });
    if (!response.ok) throw new Error(`Model gateway ${response.status}: ${await response.text()}`);
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("Model gateway returned no content.");
    return parseModelProposal(content, this.mechanisms, state, memory);
  }
}

export class LocalCliDirectorGateway implements DirectorGateway {
  constructor(
    private readonly kind: "codex" | "claude_code",
    private readonly command: string,
    private readonly model: string,
    private readonly mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory, conversation?: DirectorConversationContext): Promise<DirectorProposal> {
    const prompt =
      `${directorSystemPrompt(this.mechanisms)}\n\n` +
      modelUserPrompt(message, state, memory, conversation) +
      "\n\nReturn only the JSON object; do not edit files or use tools.";
    const workdir =
      state.project.workspacePath && existsSync(state.project.workspacePath)
        ? state.project.workspacePath
        : process.cwd();
    const timeout = Number(process.env.FOUNDRY_AI_TIMEOUT_MS ?? 300_000);
    const resolvedCommand = resolveExecutableCommand(this.command);
    if (!resolvedCommand) throw new Error(`未找到本地 AI CLI：${this.command}`);
    if (this.model && !/^[A-Za-z0-9._:/@+\-\[\]]+$/.test(this.model)) {
      throw new Error("模型名称包含不支持的字符。");
    }
    if (this.kind === "codex") {
      const tempDir = mkdtempSync(path.join(os.tmpdir(), "foundry-codex-output-"));
      const outputFile = path.join(tempDir, "last-message.txt");
      const runtime = prepareCodexRuntime(this.model);
      const args = [
        "exec",
        "--skip-git-repo-check",
        "--ephemeral",
        "--disable",
        "plugins",
        "-c",
        `model_reasoning_effort="${codexReasoningEffort()}"`,
        "--sandbox",
        "read-only",
        "--color",
        "never",
        "--output-last-message",
        outputFile
      ];
      if (runtime.model) args.push("--model", runtime.model);
      args.push("-");
      try {
        const invocation = commandInvocation(resolvedCommand, args);
        const result = await runChild(invocation, {
          cwd: workdir,
          input: prompt,
          timeout,
          env: runtime.env,
          earlyCompletionFile: outputFile,
          earlyCompletionValidator: isCompleteJsonResult
        });
        if (result.spawnError) throw new Error(`Codex CLI 无法运行：${result.spawnError}`);
        if (result.timedOut) {
          throw new Error(`Codex CLI 在 ${timeout}ms 内未返回；已终止进程树。请检查模型 Provider 网络或调低推理强度。`);
        }
        if (result.status !== 0) {
          throw new Error(`Codex CLI 失败（${result.status}）：${`${result.stderr}${result.stdout}`.slice(-1200)}`);
        }
        const content = existsSync(outputFile) ? readFileSync(outputFile, "utf8") : result.stdout;
        if (!content.trim()) throw new Error("Codex CLI 没有返回方案内容。");
        return parseModelProposal(content, this.mechanisms, state, memory);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
        rmSync(runtime.home, { recursive: true, force: true });
      }
    }

    const args = claudeExecArgs(this.model);
    const invocation = commandInvocation(resolvedCommand, args);
    const result = await runChild(invocation, { cwd: workdir, input: prompt, timeout, env: claudeRuntimeEnv() });
    if (result.spawnError) throw new Error(`Claude Code CLI 无法运行：${result.spawnError}`);
    if (result.timedOut) throw new Error(`Claude Code CLI 在 ${timeout}ms 内未返回；已终止进程树。`);
    if (result.status !== 0) {
      throw new Error(`Claude Code CLI 失败（${result.status}）：${`${result.stderr}${result.stdout}`.slice(-1200)}`);
    }
    const content = result.stdout.trim();
    if (!content) throw new Error("Claude Code CLI 没有返回方案内容。");
    return parseModelProposal(content, this.mechanisms, state, memory);
  }
}

export class ConfigurableDirectorGateway implements DirectorGateway {
  constructor(
    private readonly mechanisms: MechanismRegistry,
    private readonly settings: AISettingsService
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory, conversation?: DirectorConversationContext): Promise<DirectorProposal> {
    const config = this.settings.get();
    if (config.provider === "demo") {
      return new DemoDirectorGateway(this.mechanisms).propose(message, state, memory, conversation);
    }
    if (config.provider === "openai") {
      return new OpenAICompatibleDirectorGateway(this.mechanisms, config.openai).propose(message, state, memory, conversation);
    }
    if (config.provider === "deepseek") {
      return new OpenAICompatibleDirectorGateway(this.mechanisms, config.deepseek).propose(message, state, memory, conversation);
    }
    if (config.provider === "codex") {
      return new LocalCliDirectorGateway(
        "codex",
        config.codex.command,
        config.codex.model,
        this.mechanisms
      ).propose(message, state, memory, conversation);
    }
    return new LocalCliDirectorGateway(
      "claude_code",
      config.claudeCode.command,
      config.claudeCode.model,
      this.mechanisms
    ).propose(message, state, memory, conversation);
  }
}

export function createDirectorGateway(
  mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
): DirectorGateway {
  return process.env.OPENAI_API_KEY
    ? new OpenAICompatibleDirectorGateway(mechanisms)
    : new DemoDirectorGateway(mechanisms);
}
