import { FoundryDatabase } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService, GraphState } from "./graph.js";
import { ResearchService, ResearchState } from "./research.js";
import { ExperimentService } from "./experiment.js";
import { IterationMemoryService } from "./iteration-memory.js";
import { BoardService, InvestmentMandate, InvestmentThesis, ResourcePosition } from "./board.js";
import type { DirectorMemory } from "../agent/director.js";
import type { DirectorConversationContext } from "./conversation.js";

export type AgentRoom =
  | "board"
  | "research"
  | "studio"
  | "iterations"
  | "experiments"
  | "systems"
  | "slice"
  | "production"
  | "beta"
  | "release"
  | "online"
  | "evidence";

export type AgentRole = "project_agent" | "board_agent";

export type AgentAnchor = {
  type:
    | "research_brief"
    | "research_source"
    | "node"
    | "evidence"
    | "scenario"
    | "experiment"
    | "system_model"
    | "slice"
    | "work_order"
    | "build"
    | "defect"
    | "feedback"
    | "incident"
    | "release"
    | "gate";
  id: string;
};

export type AgentCapability = {
  tool: string;
  risk: "read" | "reversible" | "gated";
  description: string;
};

export type AgentContextPack = {
  schemaVersion: "agent-context.v1";
  projectId: string;
  revision: number;
  stage: string;
  room: AgentRoom;
  role: AgentRole;
  anchors: Array<{ type: string; id: string; label: string; summary?: string }>;
  project: { name: string; description: string; stage: string; revision: number };
  board: {
    mandate: Record<string, unknown> | null;
    thesis: Record<string, unknown> | null;
    ledger: Record<string, unknown> | null;
    openReviewId: string | null;
    latestReview: { id: string; status: string; memo: Record<string, unknown> | null } | null;
  };
  spine: Array<{ id: string; type: string; title: string; subtitle: string }>;
  research: Record<string, unknown> | null;
  gates: { current: string; blockers: Array<{ gate: string; code: string; title: string; message: string; fix?: string }>; warnings: Array<{ gate: string; code: string; title: string; message: string; fix?: string }>; staleEvidence: number };
  roomState: Record<string, unknown>;
  evidence: Array<{ id: string; kind: string; status: string; fresh: boolean; summary: string }>;
  memory: {
    threadSummary: string;
    recentMessages: Array<{ role: "user" | "assistant"; content: string }>;
    iteration?: Pick<DirectorMemory, "experiments" | "rejectedCandidates" | "rollbacks" | "gateBlockers">;
  };
  capabilities: AgentCapability[];
  untrustedData: Array<{ source: string; text: string }>;
  contextMeta: {
    approxTokens: number;
    includedSections: string[];
    omittedSections: string[];
    digest: string;
    generatedAt: string;
  };
};

type RuntimeSources = {
  iterations?: {
    listScenarios(projectId: string): Array<Record<string, unknown>>;
    getScenario(id: string): { id: string; name: string; status: string; previewRevision: number; layerCount: number; projectId?: string };
  };
  slices?: { stateFor(projectId: string): Record<string, unknown> };
  production?: { stateFor(projectId: string): Record<string, unknown> };
  beta?: { stateFor(projectId: string): Record<string, unknown> };
  release?: { stateFor(projectId: string): Record<string, unknown> };
  online?: { stateFor(projectId: string): Record<string, unknown> };
};

function approxTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/u.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk + other / 4);
}

function clip(text: unknown, max: number): string {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function emptyContext(
  projectId: string,
  room: AgentRoom,
  role: AgentRole,
  capabilities: AgentCapability[]
): AgentContextPack {
  return {
    schemaVersion: "agent-context.v1",
    projectId,
    revision: 0,
    stage: "UNKNOWN",
    room,
    role,
    anchors: [],
    project: { name: "", description: "", stage: "UNKNOWN", revision: 0 },
    board: { mandate: null, thesis: null, ledger: null, openReviewId: null, latestReview: null },
    spine: [],
    research: null,
    gates: { current: "UNKNOWN", blockers: [], warnings: [], staleEvidence: 0 },
    roomState: {},
    evidence: [],
    memory: { threadSummary: "", recentMessages: [] },
    capabilities,
    untrustedData: [],
    contextMeta: { approxTokens: 0, includedSections: [], omittedSections: [], digest: "", generatedAt: new Date().toISOString() }
  };
}

export class AgentContextService {
  private research?: ResearchService;
  private experiments?: ExperimentService;
  private iterationMemory?: IterationMemoryService;
  private board?: BoardService;
  private sources: RuntimeSources = {};

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService
  ) {}

  setSources(sources: {
    research?: ResearchService;
    experiments?: ExperimentService;
    iterationMemory?: IterationMemoryService;
    board?: BoardService;
  } & RuntimeSources): void {
    this.research = sources.research;
    this.experiments = sources.experiments;
    this.iterationMemory = sources.iterationMemory;
    this.board = sources.board;
    this.sources = sources;
  }

  private validateAnchors(projectId: string, state: GraphState, anchors: AgentAnchor[]): Array<{ type: string; id: string; label: string; summary?: string }> {
    const out: Array<{ type: string; id: string; label: string; summary?: string }> = [];
    const researchState = this.research?.stateFor(projectId) ?? null;
    const experiments = this.experiments?.list(projectId) ?? [];
    for (const anchor of anchors.slice(0, 8)) {
      if (!anchor || typeof anchor.id !== "string" || typeof anchor.type !== "string") throw new Error("无效的上下文锚点。");
      if (anchor.type === "research_brief") {
        if (!researchState?.brief || researchState.brief.id !== anchor.id) throw new Error(`调研锚点不属于当前项目：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: `调研：${researchState.brief.idea}`, summary: `${researchState.brief.comparables.length} 个样本，${researchState.brief.recommendationLabel}` });
      } else if (anchor.type === "research_source") {
        const source = researchState?.brief?.sources.find((item) => item.id === anchor.id);
        if (!source) throw new Error(`调研来源不属于当前项目的调研快照：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: source.title, summary: source.excerpt });
      } else if (anchor.type === "node") {
        const node = state.nodes.find((item) => item.id === anchor.id);
        if (!node) throw new Error(`节点锚点不属于当前项目：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: node.title, summary: `${node.type} · ${node.subtitle}` });
      } else if (anchor.type === "evidence") {
        const item = this.evidence.list(projectId).find((entry) => entry.id === anchor.id);
        if (!item) throw new Error(`证据锚点不属于当前项目：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: `${item.kind} · ${item.status}`, summary: clip(item.report.summary, 300) });
      } else if (anchor.type === "experiment") {
        const experiment = experiments.find((item) => item.id === anchor.id);
        if (!experiment) throw new Error(`实验锚点不属于当前项目：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: `实验：${experiment.name}`, summary: `${experiment.status}${experiment.outcome ? ` · ${experiment.outcome}` : ""} · ${experiment.evidenceKind}` });
      } else if (anchor.type === "scenario") {
        const scenario = this.sources.iterations?.getScenario(anchor.id);
        if (!scenario) throw new Error(`推演锚点不存在：${anchor.id}`);
        if (scenario.projectId && scenario.projectId !== projectId) throw new Error(`推演锚点不属于当前项目：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: `推演：${scenario.name}`, summary: `${scenario.status} · r${scenario.previewRevision} · ${scenario.layerCount} 层` });
      } else if (anchor.type === "gate") {
        if (!/^G[0-6]$/.test(anchor.id)) throw new Error(`无效门禁锚点：${anchor.id}`);
        out.push({ type: anchor.type, id: anchor.id, label: `门禁 ${anchor.id}` });
      } else {
        out.push({ type: anchor.type, id: anchor.id, label: `${anchor.type}:${anchor.id}` });
      }
    }
    return out;
  }

  private roomProjection(state: GraphState, room: AgentRoom, projectId: string): Record<string, unknown> {
    if (room === "board" || room === "research") {
      const research = this.research?.stateFor(projectId);
      return {
        researchTracked: Boolean(research?.tracked),
        researchStatus: research?.brief?.status ?? "not_run",
        researchRecommendation: research?.brief?.recommendation ?? null,
        researchDecision: research?.brief?.decision ?? null,
        missingNodeTypes: research?.missingNodeTypes ?? []
      };
    }
    if (room === "studio") {
      return {
        nodeCount: state.nodes.length,
        edgeCount: state.edges.length,
        nodeTypes: state.nodes.reduce<Record<string, number>>((acc, node) => {
          acc[node.type] = (acc[node.type] ?? 0) + 1;
          return acc;
        }, {})
      };
    }
    if (room === "iterations") {
      return { scenarios: (this.sources.iterations?.listScenarios(projectId) ?? []).slice(0, 6).map((item) => ({ id: item.id, name: item.name, status: item.status, layerCount: item.layerCount, previewRevision: item.previewRevision })) };
    }
    if (room === "experiments") {
      const list = this.experiments?.list(projectId) ?? [];
      return {
        experiments: list.slice(0, 6).map((item) => ({
          id: item.id,
          name: item.name,
          status: item.status,
          outcome: item.outcome,
          evidenceKind: item.evidenceKind,
          bindingStale: item.bindingStale,
          observations: item.summary.observationCount,
          positive: item.summary.positive,
          negative: item.summary.negative,
          ambiguous: item.summary.ambiguous,
          requiredParticipants: item.requiredParticipants,
          hypothesis: clip(item.hypothesis, 180)
        }))
      };
    }
    if (room === "systems") {
      return {
        systemModels: state.nodes
          .filter((node) => node.type === "system" || typeof node.data.systemModel === "object")
          .slice(0, 6)
          .map((node) => {
            const model = node.data.systemModel as { name?: string; parameters?: unknown[]; flow?: { nodes?: unknown[] } } | undefined;
            return { nodeId: node.id, name: model?.name ?? node.title, parameters: model?.parameters?.length ?? 0, flowNodes: model?.flow?.nodes?.length ?? 0 };
          })
      };
    }
    if (room === "slice") {
      const slice = this.sources.slices?.stateFor(projectId) as Record<string, unknown> | undefined;
      return slice ? { phase: slice.phase ?? slice.status ?? null, blockers: slice.freezeBlockers ?? slice.blockers ?? [] } : {};
    }
    if (room === "production") {
      const production = this.sources.production?.stateFor(projectId) as Record<string, unknown> | undefined;
      return production ? { alpha: production.alpha ? { status: (production.alpha as Record<string, unknown>).status, currentBuildId: (production.alpha as Record<string, unknown>).currentBuildId } : null, freezeBlockers: production.freezeBlockers ?? [] } : {};
    }
    if (room === "beta") {
      const beta = this.sources.beta?.stateFor(projectId) as Record<string, unknown> | undefined;
      return beta ? { started: beta.tracked, status: beta.beta ? (beta.beta as Record<string, unknown>).status : "not_started", readyToFreeze: beta.readyToFreeze ?? false, freezeBlockers: beta.freezeBlockers ?? [] } : {};
    }
    if (room === "release") {
      const release = this.sources.release?.stateFor(projectId) as Record<string, unknown> | undefined;
      return release ? { release: clip(JSON.stringify(release), 1200) } : {};
    }
    if (room === "online") {
      const online = this.sources.online?.stateFor(projectId) as Record<string, unknown> | undefined;
      return online ? { online: clip(JSON.stringify(online), 1400) } : {};
    }
    return {};
  }

  async build(input: {
    projectId: string;
    room: AgentRoom;
    role: AgentRole;
    anchors?: AgentAnchor[];
    conversation?: DirectorConversationContext;
    capabilities: AgentCapability[];
    tokenBudget?: number;
  }): Promise<AgentContextPack> {
    const state = this.graph.getState(input.projectId);
    const pack = emptyContext(input.projectId, input.room, input.role, input.capabilities);
    const project = state.project;
    pack.revision = project.revision;
    pack.stage = project.stage;
    pack.project = { name: project.name, description: project.description ?? "", stage: project.stage, revision: project.revision };
    pack.anchors = this.validateAnchors(input.projectId, state, input.anchors ?? []);
    pack.spine = state.nodes
      .filter((node) => ["charter", "promise", "pillar", "loop"].includes(node.type))
      .slice(0, 12)
      .map((node) => ({ id: node.id, type: node.type, title: node.title, subtitle: clip(node.subtitle, 160) }));

    const mandate = this.board?.getMandate(input.projectId) ?? null;
    const thesis = this.board?.getThesis(input.projectId) ?? null;
    const ledger = this.board?.getLedgerPosition(input.projectId) ?? null;
    pack.board.mandate = mandate ? this.mandateForModel(mandate) : null;
    pack.board.thesis = thesis ? this.thesisSummary(thesis) : null;
    pack.board.ledger = ledger ? this.ledgerForModel(ledger, mandate) : null;
    const boardReviews = this.board?.getState(input.projectId).reviews ?? [];
    pack.board.openReviewId = boardReviews.find((item) => item.status === "ready")?.id ?? null;
    const latestReview = boardReviews[0];
    pack.board.latestReview = latestReview
      ? { id: latestReview.id, status: latestReview.status, memo: latestReview.memo as unknown as Record<string, unknown> | null }
      : null;

    const research = this.research?.stateFor(input.projectId) ?? null;
    pack.research = research ? this.researchSummary(research) : null;
    if (research?.brief?.sources?.length) {
      for (const source of research.brief.sources.slice(0, 4)) {
        pack.untrustedData.push({ source: `research_source:${source.id}`, text: clip(`${source.title}｜${source.excerpt}`, 500) });
      }
    }
    const gates = this.evidence.gates(input.projectId);
    const currentGate = gates.find((gate) => gate.gate === project.stage) ?? gates.find((gate) => gate.gate === "G1") ?? gates[0];
    const flatten = (items: typeof gates[number]["blockers"]) =>
      items.slice(0, 8).map((item) => ({ gate: currentGate?.gate ?? "", code: item.code, title: item.title, message: clip(item.message, 220), fix: item.fix }));
    const evidenceRows = this.evidence.list(input.projectId);
    const freshMap = new Map(this.evidence.freshness(input.projectId).map((item) => [item.id, item.fresh]));
    pack.gates = {
      current: project.stage,
      blockers: flatten(gates.flatMap((gate) => gate.status === "passed" ? [] : gate.blockers)),
      warnings: flatten(gates.flatMap((gate) => gate.warnings)),
      staleEvidence: [...freshMap.values()].filter((fresh) => !fresh).length
    };
    pack.evidence = evidenceRows.slice(0, 8).map((item) => ({
      id: item.id,
      kind: item.kind,
      status: item.status,
      fresh: freshMap.get(item.id) ?? false,
      summary: clip(item.report.summary, 240)
    }));
    pack.roomState = this.roomProjection(state, input.room, input.projectId);
    if (input.conversation) {
      pack.memory.threadSummary = input.conversation.summary || input.conversation.title || "";
      pack.memory.recentMessages = input.conversation.messages.slice(-12).map((message) => ({ role: message.role, content: clip(message.content, 1200) }));
    }
    if (this.iterationMemory && ["studio", "iterations", "experiments", "systems"].includes(input.room) && input.role !== "board_agent") {
      try {
        const memory = this.iterationMemory.snapshot(input.projectId, state);
        pack.memory.iteration = {
          experiments: memory.experiments.slice(0, 4),
          rejectedCandidates: memory.rejectedCandidates.slice(0, 4),
          rollbacks: memory.rollbacks.slice(0, 3),
          gateBlockers: memory.gateBlockers.slice(0, 6)
        };
      } catch {
        // Memory is optional context; never block a turn on it.
      }
    }

    // Priority trimming: keep core/board/gates/research/room/expression, drop low-priority optional parts first.
    const budget = Math.max(1500, input.tokenBudget ?? Number(process.env.FOUNDRY_AGENT_CONTEXT_BUDGET ?? 12000));
    const included = new Set<string>(["project", "board", "spine", "research", "gates", "roomState", "anchors", "capabilities"]);
    const omitted: string[] = [];
    const estimate = () => approxTokens(JSON.stringify(pack));
    if (pack.memory.iteration && estimate() > budget) {
      delete pack.memory.iteration;
      included.delete("memory.iteration");
      omitted.push("memory.iteration");
    }
    while (pack.memory.recentMessages.length && estimate() > budget) {
      pack.memory.recentMessages.shift();
    }
    if (estimate() > budget && pack.evidence.length) {
      pack.evidence = pack.evidence.slice(0, 3);
      omitted.push("evidence.lowPriority");
    }
    if (estimate() > budget && pack.untrustedData.length) {
      pack.untrustedData = pack.untrustedData.slice(0, 1);
      omitted.push("untrusted.lowPriority");
    }
    if (estimate() > budget && pack.spine.length) {
      pack.spine = pack.spine.slice(0, 6);
      omitted.push("spine.lowPriority");
    }
    for (const key of ["evidence", "untrustedData", "spine", "memory.recentMessages", "roomState"]) {
      if (!omitted.includes(key) && key !== "roomState") included.add(key);
    }
    pack.contextMeta = {
      approxTokens: estimate(),
      includedSections: [...included],
      omittedSections: omitted,
      digest: "",
      generatedAt: new Date().toISOString()
    };
    const withoutTime = { ...pack, contextMeta: { ...pack.contextMeta, digest: "", generatedAt: "" } };
    pack.contextMeta.digest = stableHash(withoutTime);
    return pack;
  }

  private mandateForModel(mandate: InvestmentMandate): Record<string, unknown> {
    const privateFinancials = mandate.financialPrivacy;
    return {
      version: mandate.version,
      objective: mandate.objective,
      successDefinition: mandate.successDefinition,
      deadline: mandate.deadline,
      weeklyHours: mandate.weeklyHours,
      totalHours: mandate.totalHours,
      currency: mandate.currency,
      riskTolerance: mandate.riskTolerance,
      redLines: mandate.redLines,
      financialPrivacy: privateFinancials,
      cashBudgetCents: privateFinancials ? null : mandate.cashBudgetCents,
      aiBudgetCents: privateFinancials ? null : mandate.aiBudgetCents,
      maxLossCents: privateFinancials ? null : mandate.maxLossCents,
      financialNote: privateFinancials ? "金额明细仅在本地用于确定性预算检查，不发送给模型。" : "金额明细可用于本次分析。"
    };
  }

  private thesisSummary(thesis: InvestmentThesis): Record<string, unknown> {
    return {
      version: thesis.version,
      status: thesis.status,
      content: {
        targetPlayer: thesis.content.targetPlayer,
        problem: thesis.content.problem,
        category: thesis.content.category,
        scope: thesis.content.scope,
        whyNow: thesis.content.whyNow,
        whyUs: thesis.content.whyUs,
        alternatives: thesis.content.alternatives,
        assumptions: thesis.content.assumptions.slice(0, 5),
        strongestCounterargument: thesis.content.strongestCounterargument,
        nextCheapestTest: thesis.content.nextCheapestTest,
        killCriteria: thesis.content.killCriteria,
        scaleCriteria: thesis.content.scaleCriteria
      },
      approvedTranche: thesis.approvedTranche
    };
  }

  private ledgerForModel(position: ResourcePosition, mandate: InvestmentMandate | null): Record<string, unknown> {
    const privateFinancials = mandate?.financialPrivacy ?? true;
    return {
      currency: position.currency,
      totalHours: position.totalHours,
      weeklyHours: position.weeklyHours,
      hoursSpent: position.hoursSpent,
      hoursRemaining: position.hoursRemaining,
      deadline: position.deadline,
      deadlineDaysLeft: position.deadlineDaysLeft,
      deadlineBreached: position.deadlineBreached,
      stale: position.stale,
      manualLastConfirmedAt: position.manualLastConfirmedAt,
      alerts: position.alerts,
      auto: position.auto,
      cashSpentCents: privateFinancials ? null : position.cashSpentCents,
      cashBudgetCents: privateFinancials ? null : position.cashBudgetCents,
      cashRemainingCents: privateFinancials ? null : position.cashRemainingCents,
      aiSpentCents: privateFinancials ? null : position.aiSpentCents,
      aiBudgetCents: privateFinancials ? null : position.aiBudgetCents,
      aiRemainingCents: privateFinancials ? null : position.aiRemainingCents,
      financialPrivacy: privateFinancials,
      financialNote: privateFinancials ? "金额明细仅在本地用于确定性预算检查，不发送给模型。" : "金额明细可用于本次分析。",
      runwaySummary: `${position.hoursRemaining === null ? "工时未知" : `剩余 ${position.hoursRemaining} 小时`}${position.deadlineDaysLeft === null ? "；截止日未知" : `；距截止 ${position.deadlineDaysLeft} 天`}${position.stale ? "；人工确认已超过 7 天，资源数据可能过期" : ""}`
    };
  }

  private researchSummary(research: ResearchState): Record<string, unknown> {
    const brief = research.brief;
    if (!brief) {
      return {
        tracked: research.tracked,
        status: research.tracked ? "not_run" : "sample_readonly",
        idea: "",
        query: "",
        brief: null
      };
    }
    return {
      tracked: research.tracked,
      briefId: brief.id,
      status: brief.status,
      idea: brief.idea,
      query: brief.query,
      recommendation: brief.recommendation,
      recommendationLabel: brief.recommendationLabel,
      recommendationReason: brief.recommendationReason,
      strongestCounterargument: brief.strongestCounterargument,
      nextValidation: brief.nextValidation,
      decision: brief.decision,
      decisionNote: brief.decisionNote,
      stale: brief.stale,
      validUntil: brief.validUntil,
      comparableCount: brief.comparables.length,
      sourceCount: brief.sources.length,
      comparables: brief.comparables.slice(0, 6).map((item) => ({ appId: item.appId, title: item.title, priceUsd: item.priceUsd, releaseDate: item.releaseDate, genres: item.genres.slice(0, 3), recommendationsTotal: item.recommendationsTotal })),
      findings: brief.findings.slice(0, 8).map((item) => ({ category: item.category, basis: item.basis, statement: clip(item.statement, 260), confidence: item.confidence, sourceIds: item.sourceIds.slice(0, 4) })),
      sourceIds: brief.sources.slice(0, 8).map((item) => item.id),
      missingNodeTypes: research.missingNodeTypes ?? [],
      g0ApprovalFresh: research.g0ApprovalFresh ?? false
    };
  }
}
