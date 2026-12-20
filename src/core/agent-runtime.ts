import { randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { GraphService } from "./graph.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { ConversationMessage, ConversationService, ConversationSummary } from "./conversation.js";
import { ResearchService } from "./research.js";
import { ExperimentService } from "./experiment.js";
import { IterationService } from "./iteration.js";
import { IterationMemoryService } from "./iteration-memory.js";
import { BoardService } from "./board.js";
import { AgentContextPack, AgentContextService, AgentRole, AgentRoom, AgentAnchor, AgentCapability } from "./agent-context.js";
import { AgentModelClient, AgentToolCall, deriveMandateDraftFromHistory } from "../agent/agent-model-client.js";
import { DirectorGateway, DirectorProposal } from "../agent/director.js";
import { DesignPatchSchema } from "./schema.js";

export type AgentActionStatus = "auto_applied" | "awaiting_confirmation" | "applying" | "applied" | "rejected" | "failed" | "expired";

export type AgentActionRecord = {
  id: string;
  projectId: string;
  threadId: string | null;
  runId: string | null;
  toolId: string;
  riskTier: "read" | "reversible" | "gated";
  title: string;
  summary: string;
  args: Record<string, unknown>;
  argsDigest: string;
  contextDigest: string | null;
  baseRevision: number | null;
  status: AgentActionStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  expiresAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
  updatedAt: string;
};

export type AgentRunRecord = {
  id: string;
  projectId: string;
  threadId: string;
  clientMessageId: string;
  role: AgentRole;
  room: AgentRoom;
  status: "queued" | "running" | "completed" | "failed" | "interrupted";
  phase: string;
  contextDigest: string | null;
  result: AgentTurnResult | null;
  provider: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
};

export type AgentTurnResult = {
  turnId: string;
  runId: string;
  threadId: string;
  role: AgentRole;
  room: AgentRoom;
  status: "completed" | "failed";
  reply: string;
  suggestions: Array<{ label: string; prompt: string }>;
  actions: AgentActionRecord[];
  designProposal?: DirectorProposal | null;
  mandateDraft?: Record<string, unknown> | null;
  contextUsed: { digest: string; sections: string[]; refs: string[]; omitted: string[]; approxTokens: number };
  provider: { kind: string; model: string; effort: string } | null;
  error?: string | null;
  boardReviewId?: string | null;
};

type RunRow = {
  id: string;
  project_id: string;
  thread_id: string;
  client_message_id: string;
  role: string;
  room: string;
  mode: string;
  status: string;
  phase: string;
  request_json: string;
  context_digest: string | null;
  context_summary_json: string;
  result_json: string | null;
  usage_json: string;
  provider: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
};

type ActionRow = {
  id: string;
  project_id: string;
  thread_id: string | null;
  run_id: string | null;
  tool_id: string;
  risk_tier: string;
  title: string;
  summary: string;
  args_json: string;
  args_digest: string;
  context_digest: string | null;
  base_revision: number | null;
  status: string;
  result_json: string | null;
  error: string | null;
  idempotency_key: string | null;
  expires_at: string | null;
  created_at: string;
  confirmed_at: string | null;
  updated_at: string;
};

const ACTION_EXPIRY_MS = 30 * 60 * 1000;

function capabilitiesFor(role: AgentRole): AgentCapability[] {
  const common: AgentCapability[] = [
    { tool: "context.read", risk: "read", description: "按白名单读取当前项目上下文片段。" },
    { tool: "rules.explainGate", risk: "read", description: "解释当前门禁阻塞与修复建议。" },
    { tool: "research.plan", risk: "reversible", description: "生成调研计划草案，不抓取也不写入调研结论。" }
  ];
  if (role === "board_agent") {
    return [
      ...common,
      { tool: "research.run", risk: "reversible", description: "仅初始未批准 R0 且用户明确要求时可自动运行；否则需人工确认。" },
      { tool: "charter.draftPatch", risk: "reversible", description: "生成 G0 宪章 DesignPatch 草案与待确认的提交动作，不直接改主线。" },
      { tool: "thesis.saveDraft", risk: "reversible", description: "保存投资论题草稿。" },
      { tool: "design.commitPatch", risk: "gated", description: "提交设计补丁到主线；必须人工确认。" },
      { tool: "mandate.requestChange", risk: "gated", description: "修改投资授权书；必须人工确认。" }
    ];
  }
  return [
    ...common,
    { tool: "research.run", risk: "reversible", description: "仅初始未批准 R0 且用户明确要求时可自动运行；否则需人工确认。" },
    { tool: "design.proposePatch", risk: "reversible", description: "调用 Director 生成设计补丁草案与待确认提交动作，不直接改主线。" },
    { tool: "charter.draftPatch", risk: "reversible", description: "生成 G0 宪章 DesignPatch 草案与待确认提交动作。" },
    { tool: "thesis.saveDraft", risk: "reversible", description: "保存投资论题草稿。" },
    { tool: "design.commitPatch", risk: "gated", description: "提交设计补丁到主线；必须人工确认。" }
  ];
}

function mapAction(row: ActionRow): AgentActionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    runId: row.run_id,
    toolId: row.tool_id,
    riskTier: row.risk_tier as AgentActionRecord["riskTier"],
    title: row.title,
    summary: row.summary,
    args: parseJson<Record<string, unknown>>(row.args_json, {}),
    argsDigest: row.args_digest,
    contextDigest: row.context_digest,
    baseRevision: row.base_revision === null ? null : Number(row.base_revision),
    status: row.status as AgentActionStatus,
    result: parseJson<Record<string, unknown> | null>(row.result_json, null),
    error: row.error,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    updatedAt: row.updated_at
  };
}

function mapRun(row: RunRow): AgentRunRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    clientMessageId: row.client_message_id,
    role: row.role as AgentRole,
    room: row.room as AgentRoom,
    status: row.status as AgentRunRecord["status"],
    phase: row.phase,
    contextDigest: row.context_digest,
    result: parseJson<AgentTurnResult | null>(row.result_json, null),
    provider: row.provider,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at
  };
}

function clip(text: unknown, max: number): string {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export class AgentRuntime {
  private activeJobs = new Set<Promise<void>>();
  private idleResolvers: Array<() => void> = [];

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly conversations: ConversationService,
    private readonly research: ResearchService,
    private readonly experiments: ExperimentService,
    private readonly iterations: IterationService,
    private readonly iterationMemory: IterationMemoryService,
    private readonly director: DirectorGateway,
    private readonly board: BoardService,
    private readonly contextService: AgentContextService,
    private readonly modelClient: AgentModelClient
  ) {
    this.recoverRuns();
  }

  providerInfo(): { kind: string; model: string; effort: string } {
    return this.modelClient.providerInfo();
  }

  listThreads(projectId: string, includeArchived = false): ConversationSummary[] {
    this.graph.getProject(projectId);
    return this.conversations.list(projectId, includeArchived);
  }

  getThread(projectId: string, threadId: string) {
    return this.conversations.get(projectId, threadId);
  }

  createThread(projectId: string, input: { title?: string; kind?: "director" | "agent" | "board"; lastRoom?: string } = {}) {
    this.graph.getProject(projectId);
    return this.conversations.create(projectId, { title: input.title, kind: input.kind ?? "agent", lastRoom: input.lastRoom ?? "board" });
  }

  renameThread(projectId: string, threadId: string, title: string) {
    return this.conversations.rename(projectId, threadId, title);
  }

  archiveThread(projectId: string, threadId: string) {
    return this.conversations.archive(projectId, threadId);
  }

  restoreThread(projectId: string, threadId: string) {
    return this.conversations.restore(projectId, threadId);
  }

  deleteThread(projectId: string, threadId: string) {
    return this.conversations.delete(projectId, threadId);
  }

  async contextPreview(projectId: string, input: { room?: AgentRoom; role?: AgentRole; anchors?: AgentAnchor[] } = {}): Promise<AgentContextPack> {
    const role = input.role === "board_agent" ? "board_agent" : "project_agent";
    const room = input.room ?? "board";
    return this.contextService.build({
      projectId,
      room,
      role,
      anchors: input.anchors ?? [],
      capabilities: capabilitiesFor(role)
    });
  }

  startTurn(
    projectId: string,
    threadId: string,
    input: { message: string; clientMessageId: string; room?: AgentRoom; role?: AgentRole; anchors?: AgentAnchor[] }
  ): { runId: string; userMessageId: string; deduplicated: boolean; run: AgentRunRecord } {
    const project = this.graph.getProject(projectId);
    const message = (input.message ?? "").trim();
    if (!message) throw new Error("消息不能为空。");
    if (message.length > 20_000) throw new Error("消息过长。");
    const clientMessageId = (input.clientMessageId ?? "").trim();
    if (!clientMessageId || clientMessageId.length > 120) throw new Error("clientMessageId 必填且不能超过 120 字符。");
    const room = input.room ?? "board";
    const role: AgentRole = input.role ?? (room === "board" ? "board_agent" : "project_agent");
    const existing = this.database.db
      .prepare("SELECT * FROM agent_turn_runs WHERE thread_id = ? AND client_message_id = ?")
      .get(threadId, clientMessageId) as RunRow | undefined;
    if (existing) {
      return { runId: existing.id, userMessageId: existing.client_message_id, deduplicated: true, run: mapRun(existing) };
    }
    const conversation = this.conversations.get(projectId, threadId);
    if (conversation.status === "archived") throw new Error("已归档会话只读；恢复后才能继续发送消息。");
    const userMessage = this.conversations.appendMessage(projectId, threadId, {
      id: clientMessageId,
      role: "user",
      content: message,
      metadata: { source: "agent", kind: "agent_user", room, role, anchors: input.anchors ?? [] }
    });
    const runId = `run_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    const request = { message, room, role, anchors: input.anchors ?? [], clientMessageId };
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO agent_turn_runs(id,project_id,thread_id,client_message_id,role,room,mode,status,phase,request_json,created_at)
           VALUES (?,?,?,?,?,?,?, 'queued', 'queued', ?, ?)`
        )
        .run(runId, projectId, threadId, clientMessageId, role, room, role === "board_agent" ? "board" : "project", JSON.stringify(request), now);
      this.database.db
        .prepare("UPDATE conversations SET last_room = ?, kind = CASE WHEN ? = 'board_agent' THEN 'board' ELSE kind END, updated_at = ? WHERE id = ? AND project_id = ?")
        .run(room, role, now, threadId, projectId);
      this.graph.appendAudit(projectId, project.revision, role === "board_agent" ? "Board Agent" : "Project Agent", "agent.turn.queued", runId, { threadId, room, role }, now);
    });
    this.scheduleRun(runId);
    const row = this.database.db.prepare("SELECT * FROM agent_turn_runs WHERE id = ?").get(runId) as RunRow;
    return { runId, userMessageId: userMessage.message.id, deduplicated: false, run: mapRun(row) };
  }

  getRun(projectId: string, runId: string): AgentRunRecord {
    const row = this.database.db.prepare("SELECT * FROM agent_turn_runs WHERE id = ? AND project_id = ?").get(runId, projectId) as RunRow | undefined;
    if (!row) throw new Error("未知 Agent Run。");
    return mapRun(row);
  }

  private scheduleRun(runId: string): void {
    const task = new Promise<void>((resolve) => {
      setTimeout(() => {
        void this.processRun(runId).finally(resolve);
      }, 0);
    });
    this.activeJobs.add(task);
    void task.finally(() => {
      this.activeJobs.delete(task);
      if (!this.activeJobs.size) {
        const resolvers = this.idleResolvers.splice(0);
        for (const done of resolvers) done();
      }
    });
  }

  private recoverRuns(): void {
    const now = nowIso();
    const running = this.database.db
      .prepare("SELECT * FROM agent_turn_runs WHERE status = 'running' ORDER BY created_at ASC")
      .all() as RunRow[];
    for (const row of running) {
      this.database.transaction(() => {
        const updated = this.database.db
          .prepare("UPDATE agent_turn_runs SET status = 'interrupted', phase = 'interrupted', error = ?, completed_at = ? WHERE id = ? AND status = 'running'")
          .run("Agent 调用在服务重启时被中断；用户消息已保留，可显式重试，不会自动重复调用。", now, row.id);
        if (Number(updated.changes) === 0) return;
        try {
          this.conversations.appendMessage(row.project_id, row.thread_id, {
            role: "system",
            content: "Agent 调用在服务重启时被中断；用户消息已保留，可显式重试，不会自动重复调用或扣费。",
            metadata: { kind: "agent_error", runId: row.id, retryable: true, interrupted: true }
          });
        } catch {
          // The run state is still safely marked interrupted if its old thread was removed.
        }
        this.graph.appendAudit(
          row.project_id,
          this.graph.getProject(row.project_id).revision,
          "Agent Runtime",
          "agent.turn.interrupted",
          row.id,
          { phase: row.phase },
          now
        );
      });
    }
    const queued = this.database.db
      .prepare("SELECT id FROM agent_turn_runs WHERE status = 'queued' ORDER BY created_at ASC")
      .all() as Array<{ id: string }>;
    for (const row of queued) this.scheduleRun(row.id);
  }

  async whenIdle(): Promise<void> {
    while (this.activeJobs.size) await Promise.all([...this.activeJobs]);
  }

  private updateRun(runId: string, patch: Partial<{ status: string; phase: string; contextDigest: string | null; contextSummary: string; resultJson: string | null; usageJson: string; provider: string | null; error: string | null; startedAt: string | null; completedAt: string | null }>): void {
    const columns: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string> = {
      status: "status",
      phase: "phase",
      contextDigest: "context_digest",
      contextSummary: "context_summary_json",
      resultJson: "result_json",
      usageJson: "usage_json",
      provider: "provider",
      error: "error",
      startedAt: "started_at",
      completedAt: "completed_at"
    };
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in map) || value === undefined) continue;
      columns.push(`${map[key]} = ?`);
      values.push(value as string | number | null);
    }
    if (!columns.length) return;
    this.database.db.prepare(`UPDATE agent_turn_runs SET ${columns.join(", ")} WHERE id = ?`).run(...values, runId);
  }

  private actionValues(input: {
    projectId: string;
    threadId?: string | null;
    runId?: string | null;
    toolId: string;
    riskTier: "read" | "reversible" | "gated";
    title: string;
    summary: string;
    args: Record<string, unknown>;
    contextDigest?: string | null;
    baseRevision?: number | null;
    status: AgentActionStatus;
    result?: Record<string, unknown> | null;
    error?: string | null;
    idempotencyKey?: string | null;
    expiresAt?: string | null;
  }): AgentActionRecord {
    const now = nowIso();
    const id = `act_${randomUUID().slice(0, 10)}`;
    const argsJson = JSON.stringify(input.args);
    const argsDigest = stableHash(input.args);
    this.database.db
      .prepare(
        `INSERT INTO agent_actions(
           id,project_id,thread_id,run_id,tool_id,risk_tier,title,summary,args_json,args_digest,context_digest,
           base_revision,status,result_json,error,idempotency_key,expires_at,created_at,confirmed_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        input.projectId,
        input.threadId ?? null,
        input.runId ?? null,
        input.toolId,
        input.riskTier,
        input.title,
        input.summary,
        argsJson,
        argsDigest,
        input.contextDigest ?? null,
        input.baseRevision ?? null,
        input.status,
        input.result ? JSON.stringify(input.result) : null,
        input.error ?? null,
        input.idempotencyKey ?? null,
        input.expiresAt ?? null,
        now,
        input.status === "auto_applied" || input.status === "applied" ? now : null,
        now
      );
    const row = this.database.db.prepare("SELECT * FROM agent_actions WHERE id = ?").get(id) as ActionRow;
    return mapAction(row);
  }

  private getActionRow(projectId: string, actionId: string): ActionRow {
    const row = this.database.db.prepare("SELECT * FROM agent_actions WHERE id = ? AND project_id = ?").get(actionId, projectId) as ActionRow | undefined;
    if (!row) throw new Error("未知 Agent 动作。");
    return row;
  }

  private async executeToolCalls(
    projectId: string,
    threadId: string,
    runId: string,
    role: AgentRole,
    message: string,
    context: AgentContextPack,
    calls: AgentToolCall[]
  ): Promise<{ actions: AgentActionRecord[]; designProposal: DirectorProposal | null }> {
    const actions: AgentActionRecord[] = [];
    let designProposal: DirectorProposal | null = null;
    let visibleExternal = 0;
    const project = this.graph.getProject(projectId);
    const capabilities = new Set(context.capabilities.map((item) => item.tool));
    for (const call of calls.slice(0, 6)) {
      const toolId = call.toolId;
      const args = call.args ?? {};
      if (!capabilities.has(toolId)) {
        this.graph.appendAudit(projectId, project.revision, "Agent Runtime", "agent.tool.rejected", toolId, { reason: "not in capabilities" }, nowIso());
        continue;
      }
      try {
        if (toolId === "context.read") {
          const section = String(args.section ?? "gates");
          const result = section === "research" ? { research: context.research } : section === "board" ? { board: context.board } : section === "evidence" ? { evidence: context.evidence } : section === "room" ? { roomState: context.roomState } : { gates: context.gates };
          actions.push(this.actionValues({ projectId, threadId, runId, toolId, riskTier: "read", title: `读取上下文：${section}`, summary: "只读工具调用", args, contextDigest: context.contextMeta.digest, status: "auto_applied", result }));
          continue;
        }
        if (toolId === "rules.explainGate") {
          actions.push(this.actionValues({ projectId, threadId, runId, toolId, riskTier: "read", title: "解释当前门禁", summary: "只读工具调用", args, contextDigest: context.contextMeta.digest, status: "auto_applied", result: { gates: context.gates } }));
          continue;
        }
        if (toolId === "research.plan") {
          const research = context.research as Record<string, unknown> | null;
          const plan = {
            idea: clip(args.idea ?? message, 300),
            query: clip(args.query ?? research?.query ?? "", 80),
            steps: ["抓取公开商店样本并保存来源快照", "把外部事实与 AI 推断分开", "计算最强反证与最便宜的下一步验证", "由人决定推进、缩范围或停止"]
          };
          actions.push(this.actionValues({ projectId, threadId, runId, toolId, riskTier: "reversible", title: "调研计划", summary: "只生成计划，尚未抓取来源。", args: plan, contextDigest: context.contextMeta.digest, status: "auto_applied", result: { plan } }));
          continue;
        }
        if (toolId === "research.run") {
          const researchState = this.research.stateFor(projectId);
          const canAuto = !project.isSample && !researchState.researchApproved && project.stage === "R0" && visibleExternal < 1;
          if (canAuto) {
            visibleExternal += 1;
            const state = await this.research.run(projectId, { idea: clip(args.idea ?? message, 500), query: clip(args.query ?? "", 80) });
            const brief = state.brief;
            actions.push(
              this.actionValues({
                projectId,
                threadId,
                runId,
                toolId,
                riskTier: "reversible",
                title: "抓取并分析公开调研样本",
                summary: brief ? `已抓取 ${brief.comparables.length} 个有效样本，保存 ${brief.sources.length} 份来源快照。` : "调研完成。",
                args,
                contextDigest: context.contextMeta.digest,
                status: "auto_applied",
                result: { briefId: brief?.id ?? null, comparableCount: brief?.comparables.length ?? 0, sourceCount: brief?.sources.length ?? 0, recommendation: brief?.recommendation ?? null, recommendationLabel: brief?.recommendationLabel ?? null, decision: brief?.decision ?? null }
              })
            );
          } else {
            const summary = project.isSample
              ? "示例项目只读，不能运行调研。"
              : "会替代旧调研、把项目阶段退回 R0，并使现有 R0/G0 批准失效。";
            actions.push(
              this.actionValues({
                projectId,
                threadId,
                runId,
                toolId,
                riskTier: "gated",
                title: "重新运行品类调研",
                summary,
                args: { idea: clip(args.idea ?? message, 500), query: clip(args.query ?? "", 80) },
                contextDigest: context.contextMeta.digest,
                baseRevision: project.revision,
                status: "awaiting_confirmation",
                expiresAt: new Date(Date.now() + ACTION_EXPIRY_MS).toISOString(),
                result: { warning: summary, invalidatesApprovals: !project.isSample }
              })
            );
          }
          continue;
        }
        if (toolId === "thesis.saveDraft") {
          const raw = (args.content && typeof args.content === "object" ? args.content : args) as Record<string, unknown>;
          const thesis = this.board.saveThesisDraft(projectId, {
            targetPlayer: clip(raw.targetPlayer ?? "", 200),
            problem: clip(raw.problem ?? "", 300),
            category: clip(raw.category ?? "", 100),
            scope: clip(raw.scope ?? "", 240),
            platform: clip(raw.platform ?? "", 80),
            whyNow: clip(raw.whyNow ?? "", 260),
            whyUs: clip(raw.whyUs ?? "", 260),
            alternatives: Array.isArray(raw.alternatives) ? (raw.alternatives as Array<Record<string, unknown>>).slice(0, 3).map((item) => ({ name: clip(item.name, 80), targetPlayer: clip(item.targetPlayer, 160), minimalValidation: clip(item.minimalValidation, 200), cost: clip(item.cost, 120) })) : [],
            assumptions: Array.isArray(raw.assumptions) ? (raw.assumptions as Array<Record<string, unknown>>).slice(0, 5).map((item) => ({ statement: clip(item.statement, 260), confidence: Math.max(0, Math.min(1, Number(item.confidence ?? 0.4))), status: item.status === "verified" || item.status === "refuted" ? item.status : "unverified", test: clip(item.test, 200) })) : [],
            evidenceRefs: Array.isArray(raw.evidenceRefs) ? raw.evidenceRefs.map(String).slice(0, 12) : [],
            strongestCounterargument: clip(raw.strongestCounterargument ?? "", 320),
            nextCheapestTest: clip(raw.nextCheapestTest ?? "", 260),
            killCriteria: Array.isArray(raw.killCriteria) ? raw.killCriteria.map((item) => clip(item, 200)).slice(0, 6) : [],
            scaleCriteria: Array.isArray(raw.scaleCriteria) ? raw.scaleCriteria.map((item) => clip(item, 200)).slice(0, 6) : []
          });
          actions.push(this.actionValues({ projectId, threadId, runId, toolId, riskTier: "reversible", title: "保存投资论题草稿", summary: `已保存为论题草稿 v${thesis.version}。`, args, contextDigest: context.contextMeta.digest, status: "auto_applied", result: { thesisId: thesis.id, version: thesis.version } }));
          continue;
        }
        if (toolId === "charter.draftPatch" || toolId === "design.proposePatch") {
          const state = this.graph.getState(projectId);
          const prompt = clip(args.prompt ?? message, 4000);
          let proposal: DirectorProposal;
          if (toolId === "charter.draftPatch") {
            const existingTypes = new Set(state.nodes.map((node) => node.type));
            const missing: Array<{ id: string; type: "charter" | "promise" | "pillar" | "loop"; title: string; subtitle: string; data: Record<string, unknown> }> = [];
            const brief = context.research as Record<string, unknown> | null;
            const idea = clip(brief?.idea || project.name, 90);
            const query = clip(brief?.query || "待确认品类", 40);
            const mandate = this.board.getMandate(projectId);
            const thesis = this.board.getThesis(projectId);
            const suffix = randomUUID().slice(0, 6);
            if (!existingTypes.has("charter")) missing.push({ id: `charter:board_${suffix}`, type: "charter", title: `${project.name} · 立项宪章`, subtitle: clip(mandate?.successDefinition || idea, 120), data: { opportunity: idea, category: query } });
            if (!existingTypes.has("promise")) missing.push({ id: `promise:board_${suffix}`, type: "promise", title: `玩家承诺：${clip(thesis?.content.problem || idea, 48)}`, subtitle: "玩家应获得的可感知体验承诺", data: { promise: thesis?.content.whyNow || idea } });
            if (!existingTypes.has("pillar")) missing.push({ id: `pillar:board_${suffix}`, type: "pillar", title: "体验支柱：有代价的选择", subtitle: "以可观察行为验证玩家不是机械重复", data: { observableSignal: thesis?.content.nextCheapestTest || "目标玩家会因该机制改变下一次行为，并能说出一次具体取舍" } });
            if (!existingTypes.has("loop")) missing.push({ id: `loop:board_${suffix}`, type: "loop", title: "核心循环：观察—选择—兑现—反馈", subtitle: "最小可玩闭环", data: { pacingPattern: "每轮 30–90 秒，两轮内出现一次可验证取舍" } });
            if (missing.length) {
              const patch = DesignPatchSchema.parse({
                id: `patch_board_charter_${suffix}`,
                baseRevision: state.project.revision,
                title: `G0 立项宪章草案：${project.name}`,
                rationale: "把当前调研与投资论题落成可被人确认、可被后续实验验证的宪章结构；不引入项目专用规则。",
                confidence: 0.62,
                assumptions: ["调研快照提供了可比样本，但不代表销量或利润", "体验支柱可以被真实玩家行为否定"],
                operations: missing.map((node) => ({ kind: "add_node" as const, node }))
              });
              proposal = {
                mode: "demo",
                reply: "我根据调研与投资论题起草了 G0 宪章结构：宪章、玩家承诺、体验支柱与核心循环。你确认后才会进入主线。",
                patch,
                strongestCounterargument: String(brief?.strongestCounterargument ?? "目前证据只支持继续验证，不支持把方向当成已成立。"),
                strongerAlternative: null
              };
            } else {
              const memory = this.iterationMemory.snapshot(projectId, state);
              const conversationContext = this.conversations.contextForDirector(projectId, threadId);
              proposal = await this.director.propose(prompt, state, memory, conversationContext);
            }
          } else {
            const memory = this.iterationMemory.snapshot(projectId, state);
            const conversationContext = this.conversations.contextForDirector(projectId, threadId);
            proposal = await this.director.propose(prompt, state, memory, conversationContext);
          }
          designProposal = proposal;
          actions.push(
            this.actionValues({
              projectId,
              threadId,
              runId,
              toolId: "charter.draftPatch",
              riskTier: "reversible",
              title: `生成草稿：${proposal.patch.title}`,
              summary: "只生成设计草案与影响预览，尚未修改主线。",
              args: { prompt },
              contextDigest: context.contextMeta.digest,
              status: "auto_applied",
              result: { patchTitle: proposal.patch.title, operationCount: proposal.patch.operations.length, reply: proposal.reply }
            })
          );
          const baseRevision = project.revision;
          actions.push(
            this.actionValues({
              projectId,
              threadId,
              runId,
              toolId: "design.commitPatch",
              riskTier: "gated",
              title: `提交设计草案：${proposal.patch.title}`,
              summary: `${proposal.patch.operations.length} 处改动 · 基于修订 r${baseRevision} · 会修改主线并使相关旧证据重新判定。`,
              args: { patch: proposal.patch, rationale: proposal.patch.rationale, reply: proposal.reply },
              contextDigest: context.contextMeta.digest,
              baseRevision,
              status: "awaiting_confirmation",
              expiresAt: new Date(Date.now() + ACTION_EXPIRY_MS).toISOString(),
              result: { title: proposal.patch.title, rationale: proposal.patch.rationale, operationCount: proposal.patch.operations.length, confidence: proposal.patch.confidence, strongestCounterargument: proposal.strongestCounterargument, strongerAlternative: proposal.strongerAlternative, previewOnly: true }
            })
          );
          continue;
        }
        if (toolId === "design.commitPatch") {
          const patch = DesignPatchSchema.parse(args.patch);
          actions.push(
            this.actionValues({
              projectId,
              threadId,
              runId,
              toolId,
              riskTier: "gated",
              title: `提交设计草案：${patch.title}`,
              summary: `${patch.operations.length} 处改动 · 基于修订 r${patch.baseRevision} · 会修改主线并使相关旧证据重新判定。`,
              args: { patch, rationale: patch.rationale },
              contextDigest: context.contextMeta.digest,
              baseRevision: patch.baseRevision,
              status: "awaiting_confirmation",
              expiresAt: new Date(Date.now() + ACTION_EXPIRY_MS).toISOString(),
              result: { title: patch.title, rationale: patch.rationale, operationCount: patch.operations.length, confidence: patch.confidence }
            })
          );
          continue;
        }
        if (toolId === "mandate.requestChange") {
          actions.push(
            this.actionValues({
              projectId,
              threadId,
              runId,
              toolId,
              riskTier: "gated",
              title: "修改投资授权书",
              summary: "会生成新的投资授权书版本并影响后续董事会判断。",
              args,
              contextDigest: context.contextMeta.digest,
              status: "awaiting_confirmation",
              expiresAt: new Date(Date.now() + ACTION_EXPIRY_MS).toISOString(),
              result: { request: args }
            })
          );
          continue;
        }
        this.graph.appendAudit(projectId, project.revision, "Agent Runtime", "agent.tool.rejected", toolId, { reason: "handler unavailable" }, nowIso());
      } catch (toolError) {
        actions.push(
          this.actionValues({
            projectId,
            threadId,
            runId,
            toolId,
            riskTier: "reversible",
            title: `工具执行失败：${toolId}`,
            summary: toolError instanceof Error ? toolError.message : String(toolError),
            args,
            contextDigest: context.contextMeta.digest,
            status: "failed",
            error: toolError instanceof Error ? toolError.message : String(toolError)
          })
        );
      }
    }
    return { actions, designProposal };
  }

  private async processRun(runId: string): Promise<void> {
    const row = this.database.db.prepare("SELECT * FROM agent_turn_runs WHERE id = ?").get(runId) as RunRow | undefined;
    if (!row || row.status !== "queued") return;
    const startedAt = nowIso();
    this.updateRun(runId, { status: "running", phase: "context", startedAt });
    const request = parseJson<{ message: string; room: AgentRoom; role: AgentRole; anchors: AgentAnchor[] }>(row.request_json, { message: "", room: "board", role: "project_agent", anchors: [] });
    try {
      const context = await this.contextService.build({
        projectId: row.project_id,
        room: request.room,
        role: request.role,
        anchors: request.anchors,
        conversation: this.conversations.contextForDirector(row.project_id, row.thread_id),
        capabilities: capabilitiesFor(request.role)
      });
      this.updateRun(runId, { phase: "model", contextDigest: context.contextMeta.digest, contextSummary: JSON.stringify({ included: context.contextMeta.includedSections, omitted: context.contextMeta.omittedSections, approxTokens: context.contextMeta.approxTokens, refs: context.anchors.map((item) => `${item.type}:${item.id}`) }) });
      const recentUserMessages = this.conversations
        .get(row.project_id, row.thread_id)
        .messages.filter((message) => message.role === "user")
        .slice(-8)
        .map((message) => message.content);
      const previousMandateDraft =
        request.role === "board_agent" && !context.board.mandate
          ? deriveMandateDraftFromHistory(recentUserMessages)
          : null;
      const response = await this.modelClient.chat({ role: request.role, context, message: request.message, previousMandateDraft });
      this.updateRun(runId, { phase: "validating", provider: `${response.provider.kind}:${response.provider.model}` });
      for (const rejected of response.rejectedToolCalls ?? []) {
        this.graph.appendAudit(row.project_id, this.graph.getProject(row.project_id).revision, "Agent Runtime", "agent.tool.rejected", rejected.toolId, { reason: rejected.reason }, nowIso());
      }
      this.updateRun(runId, { phase: "executing" });
      const { actions, designProposal } = await this.executeToolCalls(row.project_id, row.thread_id, runId, request.role, request.message, context, response.toolCalls);
      const result: AgentTurnResult = {
        turnId: runId,
        runId,
        threadId: row.thread_id,
        role: request.role,
        room: request.room,
        status: "completed",
        reply: response.reply,
        suggestions: response.suggestions,
        actions,
        designProposal,
        mandateDraft: response.mandateDraft ?? null,
        contextUsed: {
          digest: context.contextMeta.digest,
          sections: context.contextMeta.includedSections,
          refs: context.anchors.map((item) => `${item.type}:${item.id}`),
          omitted: context.contextMeta.omittedSections,
          approxTokens: context.contextMeta.approxTokens
        },
        provider: response.provider,
        boardReviewId: null
      };
      const completedAt = nowIso();
      this.database.transaction(() => {
        this.conversations.appendMessage(row.project_id, row.thread_id, {
          role: "assistant",
          content: response.reply,
          provider: response.provider.kind,
          metadata: {
            kind: "agent_turn",
            role: request.role,
            room: request.room,
            runId,
            contextDigest: context.contextMeta.digest,
            contextSummary: { included: context.contextMeta.includedSections, omitted: context.contextMeta.omittedSections, approxTokens: context.contextMeta.approxTokens, refs: context.anchors.map((item) => `${item.type}:${item.id}`) },
            actions,
            suggestions: response.suggestions,
            mandateDraft: response.mandateDraft ?? null,
            designProposal: designProposal ?? null
          }
        });
        this.updateRun(runId, { status: "completed", phase: "done", resultJson: JSON.stringify(result), usageJson: JSON.stringify(response.usage ?? {}), error: null, completedAt });
        this.graph.appendAudit(row.project_id, this.graph.getProject(row.project_id).revision, "Agent Runtime", "agent.turn.completed", runId, { role: request.role, room: request.room, actions: actions.map((item) => `${item.toolId}:${item.status}`) }, completedAt);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedAt = nowIso();
      const failedResult: AgentTurnResult = {
        turnId: runId,
        runId,
        threadId: row.thread_id,
        role: request.role,
        room: request.room,
        status: "failed",
        reply: "",
        suggestions: [],
        actions: [],
        contextUsed: { digest: "", sections: [], refs: [], omitted: [], approxTokens: 0 },
        provider: null,
        error: message
      };
      try {
        this.database.transaction(() => {
          this.conversations.appendMessage(row.project_id, row.thread_id, {
            role: "system",
            content: `Agent 调用失败：${message}。用户消息已保留，可显式重试。`,
            metadata: { kind: "agent_error", runId, retryable: true }
          });
          this.updateRun(runId, { status: "failed", phase: "failed", resultJson: JSON.stringify(failedResult), error: message, completedAt: failedAt });
        });
      } catch {
        this.updateRun(runId, { status: "failed", phase: "failed", resultJson: JSON.stringify(failedResult), error: message, completedAt: failedAt });
      }
    }
  }

  listActions(projectId: string): AgentActionRecord[] {
    const rows = this.database.db.prepare("SELECT * FROM agent_actions WHERE project_id = ? ORDER BY created_at DESC LIMIT 80").all(projectId) as ActionRow[];
    return rows.map(mapAction);
  }

  getAction(projectId: string, actionId: string): AgentActionRecord {
    return mapAction(this.getActionRow(projectId, actionId));
  }

  async confirmAction(projectId: string, actionId: string): Promise<AgentActionRecord> {
    const row = this.getActionRow(projectId, actionId);
    if (row.status === "applied" || row.status === "rejected" || row.status === "failed" || row.status === "expired") return mapAction(row);
    if (row.status !== "awaiting_confirmation" && row.status !== "applying") throw new Error("这个动作当前不需要确认。");
    if (row.status === "applying") throw new Error("这个动作正在执行，请稍候。");
    const project = this.graph.getProject(projectId);
    const now = nowIso();
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
      this.database.db.prepare("UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE id = ?").run(now, actionId);
      throw new Error("上下文或确认已过期，请让 Agent 基于最新状态重新生成。");
    }
    if (row.base_revision !== null && Number(row.base_revision) !== project.revision) {
      this.database.db.prepare("UPDATE agent_actions SET status = 'expired', updated_at = ? WHERE id = ?").run(now, actionId);
      throw new Error("当前主线已更新，此确认已失效。请让 Agent 基于最新修订重新生成。");
    }
    const args = parseJson<Record<string, unknown>>(row.args_json, {});
    if (row.tool_id === "design.commitPatch") {
      const patch = DesignPatchSchema.parse(args.patch);
      this.database.transaction(() => {
        const updated = this.database.db
          .prepare("UPDATE agent_actions SET status = 'applied', confirmed_at = ?, updated_at = ? WHERE id = ? AND status = 'awaiting_confirmation'")
          .run(now, now, actionId);
        if (Number(updated.changes) === 0) return;
        const state = this.graph.applyPatch(projectId, patch, "Agent via human confirmation");
        const result = { revision: state.project.revision, patchTitle: patch.title, operationCount: patch.operations.length };
        this.database.db.prepare("UPDATE agent_actions SET result_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(result), now, actionId);
        this.graph.appendAudit(projectId, state.project.revision, "Human confirmation", "agent.action.confirmed", actionId, { toolId: row.tool_id, ...result }, now);
      });
      return this.getAction(projectId, actionId);
    }
    const claimed = this.database.db
      .prepare("UPDATE agent_actions SET status = 'applying', updated_at = ? WHERE id = ? AND status = 'awaiting_confirmation'")
      .run(now, actionId);
    if (Number(claimed.changes) === 0) return this.getAction(projectId, actionId);
    try {
      let result: Record<string, unknown>;
      if (row.tool_id === "research.run") {
        const state = await this.research.run(projectId, { idea: clip(args.idea, 500), query: clip(args.query ?? "", 80) });
        const brief = state.brief;
        result = { briefId: brief?.id ?? null, comparableCount: brief?.comparables.length ?? 0, sourceCount: brief?.sources.length ?? 0, recommendation: brief?.recommendation ?? null, stage: state.researchApproved ? "approved" : "R0" };
      } else if (row.tool_id === "mandate.requestChange") {
        const mandate = this.board.saveMandate(projectId, args as Parameters<BoardService["saveMandate"]>[1]);
        result = { mandateVersion: mandate.version };
      } else {
        throw new Error(`这个动作不支持人工确认执行：${row.tool_id}`);
      }
      const doneAt = nowIso();
      this.database.db.prepare("UPDATE agent_actions SET status = 'applied', result_json = ?, confirmed_at = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(result), doneAt, doneAt, actionId);
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Human confirmation", "agent.action.confirmed", actionId, { toolId: row.tool_id, ...result }, doneAt);
      return this.getAction(projectId, actionId);
    } catch (error) {
      const failedAt = nowIso();
      this.database.db.prepare("UPDATE agent_actions SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(error instanceof Error ? error.message : String(error), failedAt, actionId);
      return this.getAction(projectId, actionId);
    }
  }

  rejectAction(projectId: string, actionId: string, reason = ""): AgentActionRecord {
    const row = this.getActionRow(projectId, actionId);
    if (row.status !== "awaiting_confirmation") return mapAction(row);
    const now = nowIso();
    this.database.db
      .prepare("UPDATE agent_actions SET status = 'rejected', error = ?, confirmed_at = ?, updated_at = ? WHERE id = ?")
      .run(reason.trim().slice(0, 500), now, now, actionId);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Human confirmation", "agent.action.rejected", actionId, { reason: reason.trim().slice(0, 500) }, now);
    return this.getAction(projectId, actionId);
  }

  getPendingDecisions(projectId: string): { agentActions: AgentActionRecord[]; boardReviews: Array<Record<string, unknown>>; total: number } {
    const actions = this.listActions(projectId).filter((item) => item.status === "awaiting_confirmation");
    const boardState = this.board.getState(projectId);
    const boardReviews = boardState.reviews.filter((item) => item.status === "ready").map((item) => ({ id: item.id, triggerType: item.triggerType, createdAt: item.createdAt, memo: item.memo }));
    return { agentActions: actions, boardReviews, total: actions.length + boardReviews.length };
  }

  async generateBoardMemo(review: { triggerType: string; triggerLabel: string; asOfRevision: number; evidenceDigest: string; resourceDigest: string }, context: AgentContextPack) {
    return this.modelClient.generateBoardMemo(context, review);
  }
}
