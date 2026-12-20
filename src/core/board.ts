import { randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService, GraphState } from "./graph.js";
import { JobQueue } from "../jobs/queue.js";
import { GrantService } from "../security/grants.js";
import { ResearchService, ResearchState } from "./research.js";
import { ExperimentRecord, ExperimentService } from "./experiment.js";
import type { AgentContextPack } from "./agent-context.js";

export type BoardRecommendation = "conditional_continue" | "narrow_scope" | "validate_first" | "pivot" | "pause" | "stop";
export type BoardTriggerType = "r0_brief_ready" | "manual_on_demand" | "first_experiment_outcome" | "budget_or_deadline_deviation";

export type ApprovedTranche = {
  hours: number | null;
  cashCents: number | null;
  aiBudgetCents: number | null;
  deadline: string | null;
};

export type InvestmentMandate = {
  id: string;
  projectId: string;
  version: number;
  objective: string;
  successDefinition: string;
  deadline: string | null;
  weeklyHours: number | null;
  totalHours: number | null;
  cashBudgetCents: number | null;
  aiBudgetCents: number | null;
  currency: string;
  riskTolerance: string;
  maxLossCents: number | null;
  redLines: string[];
  financialPrivacy: boolean;
  approvedBy: string | null;
  createdAt: string;
};

export type InvestmentMandateInput = Partial<Omit<InvestmentMandate, "id" | "projectId" | "version" | "createdAt">>;

export type LedgerEntry = {
  id: string;
  projectId: string;
  kind: "actual_time" | "actual_cash" | "actual_ai" | "adjustment";
  hours: number | null;
  amountCents: number | null;
  note: string;
  occurredAt: string;
};

export type ResourcePosition = {
  mandateVersion: number | null;
  currency: string;
  weeklyHours: number | null;
  totalHours: number | null;
  hoursSpent: number;
  hoursRemaining: number | null;
  cashBudgetCents: number | null;
  cashSpentCents: number;
  cashRemainingCents: number | null;
  aiBudgetCents: number | null;
  aiSpentCents: number;
  aiRemainingCents: number | null;
  deadline: string | null;
  deadlineDaysLeft: number | null;
  deadlineBreached: boolean;
  manualLastConfirmedAt: string | null;
  stale: boolean;
  auto: {
    jobsCostCents: number;
    jobsBudgetCents: number;
    grantsSpentCents: number;
    grantsMaxCents: number;
    jobCount: number;
    stageAgeDays: number;
    stage: string;
  };
  alerts: string[];
  digest: string;
};

export type ThesisAlternative = {
  name: string;
  targetPlayer: string;
  minimalValidation: string;
  cost: string;
};

export type ThesisAssumption = {
  statement: string;
  confidence: number;
  status: "unverified" | "verified" | "refuted";
  test: string;
};

export type InvestmentThesisContent = {
  targetPlayer: string;
  problem: string;
  category: string;
  scope: string;
  platform: string;
  whyNow: string;
  whyUs: string;
  alternatives: ThesisAlternative[];
  assumptions: ThesisAssumption[];
  evidenceRefs: string[];
  strongestCounterargument: string;
  nextCheapestTest: string;
  killCriteria: string[];
  scaleCriteria: string[];
};

export type InvestmentThesis = {
  id: string;
  projectId: string;
  version: number;
  status: "draft" | "approved" | "superseded";
  content: InvestmentThesisContent;
  approvedTranche: Partial<ApprovedTranche>;
  sourceReviewId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
};

export type BoardFinding = {
  basis: "fact" | "inference" | "assumption";
  statement: string;
  refs: string[];
};

export type BoardOption = {
  id: string;
  label: string;
  summary: string;
  decision: BoardRecommendation;
  recommended: boolean;
  tranche: ApprovedTranche;
  costSummary: string;
  risk: string;
  evidenceGained: string;
};

export type BoardMemo = {
  triggerType: BoardTriggerType | string;
  triggerLabel: string;
  asOfRevision: number;
  evidenceDigest: string;
  resourceDigest: string;
  generatedAt: string;
  request: string;
  requestedTranche: ApprovedTranche;
  recommendation: BoardRecommendation;
  recommendationLabel: string;
  confidence: "low" | "medium" | "high";
  keyFindings: BoardFinding[];
  strongestCounterargument: string;
  weakestAssumption: string;
  options: BoardOption[];
  killCriteria: string[];
  scaleCriteria: string[];
  nextEvidence: string;
  nextReviewTrigger: string;
  previousReviewCheck: string | null;
  thesisDraft: InvestmentThesisContent;
  boardReservation: string;
  source: "demo" | "model";
};

export type BoardReview = {
  id: string;
  projectId: string;
  triggerType: string;
  triggerKey: string;
  asOfRevision: number;
  evidenceDigest: string;
  resourceDigest: string;
  mandateVersion: number | null;
  thesisVersion: number | null;
  status: "queued" | "running" | "ready" | "decided" | "failed" | "expired";
  memo: BoardMemo | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
};

export type BoardDecision = {
  id: string;
  projectId: string;
  reviewId: string;
  optionId: string;
  decision: BoardRecommendation | string;
  approvedTranche: ApprovedTranche;
  conditions: string;
  overrideReason: string;
  boardReservation: string;
  decidedBy: string;
  decidedAt: string;
};

export type BoardState = {
  tracked: boolean;
  mandate: InvestmentMandate | null;
  ledger: ResourcePosition | null;
  thesis: InvestmentThesis | null;
  thesisHistory: InvestmentThesis[];
  reviews: BoardReview[];
  openReview: BoardReview | null;
  latestReview: BoardReview | null;
  decisions: BoardDecision[];
  noChangeReason: string | null;
};

type MandateRow = {
  id: string;
  project_id: string;
  version: number;
  objective: string;
  success_definition: string;
  deadline: string | null;
  weekly_hours: number | null;
  total_hours: number | null;
  cash_budget_cents: number | null;
  ai_budget_cents: number | null;
  currency: string;
  risk_tolerance: string;
  max_loss_cents: number | null;
  red_lines_json: string;
  financial_privacy: number;
  approved_by: string | null;
  created_at: string;
};

type ReviewRow = {
  id: string;
  project_id: string;
  trigger_type: string;
  trigger_key: string;
  as_of_revision: number;
  evidence_digest: string;
  resource_digest: string;
  mandate_version: number | null;
  thesis_version: number | null;
  status: BoardReview["status"];
  memo_json: string | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
};

const RECOMMENDATION_LABEL: Record<BoardRecommendation, string> = {
  conditional_continue: "附条件继续",
  narrow_scope: "缩范围后继续",
  validate_first: "先做最便宜验证再决定",
  pivot: "转方向",
  pause: "暂停",
  stop: "停止"
};

const TRIGGER_LABEL: Record<string, string> = {
  r0_brief_ready: "调研完成",
  manual_on_demand: "手动召开董事会",
  first_experiment_outcome: "首个 G1 实验结论",
  budget_or_deadline_deviation: "预算／工期偏差"
};

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function daysBetween(fromIso: string | null, toMs: number): number | null {
  if (!fromIso) return null;
  const parsed = Date.parse(fromIso);
  if (!Number.isFinite(parsed)) return null;
  return Math.ceil((parsed - toMs) / 86_400_000);
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function mapMandate(row: MandateRow): InvestmentMandate {
  return {
    id: row.id,
    projectId: row.project_id,
    version: Number(row.version),
    objective: row.objective,
    successDefinition: row.success_definition,
    deadline: row.deadline,
    weeklyHours: row.weekly_hours === null ? null : Number(row.weekly_hours),
    totalHours: row.total_hours === null ? null : Number(row.total_hours),
    cashBudgetCents: row.cash_budget_cents === null ? null : Number(row.cash_budget_cents),
    aiBudgetCents: row.ai_budget_cents === null ? null : Number(row.ai_budget_cents),
    currency: row.currency,
    riskTolerance: row.risk_tolerance,
    maxLossCents: row.max_loss_cents === null ? null : Number(row.max_loss_cents),
    redLines: parseJson<string[]>(row.red_lines_json, []),
    financialPrivacy: Boolean(row.financial_privacy),
    approvedBy: row.approved_by,
    createdAt: row.created_at
  };
}

function mapThesis(row: Record<string, unknown>): InvestmentThesis {
  const content = parseJson<Partial<InvestmentThesisContent>>(row.content_json, {});
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    version: Number(row.version),
    status: row.status as InvestmentThesis["status"],
    content: {
      targetPlayer: content.targetPlayer ?? "",
      problem: content.problem ?? "",
      category: content.category ?? "",
      scope: content.scope ?? "",
      platform: content.platform ?? "",
      whyNow: content.whyNow ?? "",
      whyUs: content.whyUs ?? "",
      alternatives: content.alternatives ?? [],
      assumptions: content.assumptions ?? [],
      evidenceRefs: content.evidenceRefs ?? [],
      strongestCounterargument: content.strongestCounterargument ?? "",
      nextCheapestTest: content.nextCheapestTest ?? "",
      killCriteria: content.killCriteria ?? [],
      scaleCriteria: content.scaleCriteria ?? []
    },
    approvedTranche: parseJson<Partial<ApprovedTranche>>(row.approved_tranche_json, {}),
    sourceReviewId: row.source_review_id ? String(row.source_review_id) : null,
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    createdAt: String(row.created_at)
  };
}

function mapDecision(row: Record<string, unknown>): BoardDecision {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    reviewId: String(row.review_id),
    optionId: String(row.option_id),
    decision: String(row.decision),
    approvedTranche: parseJson<ApprovedTranche>(row.approved_tranche_json, { hours: null, cashCents: null, aiBudgetCents: null, deadline: null }),
    conditions: String(row.conditions ?? ""),
    overrideReason: String(row.override_reason ?? ""),
    boardReservation: String(row.board_reservation ?? ""),
    decidedBy: String(row.decided_by),
    decidedAt: String(row.decided_at)
  };
}

export class BoardService {
  private research?: ResearchService;
  private experiments?: ExperimentService;
  private contextBuilder?: (projectId: string, triggerType: string) => Promise<AgentContextPack>;
  private memoGenerator?: (review: BoardReview, context: AgentContextPack) => Promise<BoardMemo | null>;
  private activeJobs = new Set<Promise<void>>();
  private idleResolvers: Array<() => void> = [];

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly jobs: JobQueue,
    private readonly grants: GrantService
  ) {
    this.recoverReviews();
  }

  setResearch(research: ResearchService): void {
    this.research = research;
  }

  setExperiments(experiments: ExperimentService): void {
    this.experiments = experiments;
  }

  setContextBuilder(builder: (projectId: string, triggerType: string) => Promise<AgentContextPack>): void {
    this.contextBuilder = builder;
  }

  setMemoGenerator(generator: (review: BoardReview, context: AgentContextPack) => Promise<BoardMemo | null>): void {
    this.memoGenerator = generator;
  }

  getMandate(projectId: string): InvestmentMandate | null {
    const row = this.database.db
      .prepare("SELECT * FROM investment_mandates WHERE project_id = ? ORDER BY version DESC LIMIT 1")
      .get(projectId) as MandateRow | undefined;
    return row ? mapMandate(row) : null;
  }

  saveMandate(projectId: string, input: InvestmentMandateInput, options: { expectedVersion?: number | null; approvedBy?: string } = {}): InvestmentMandate {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，不能设置投资授权书。");
    const current = this.getMandate(projectId);
    const currentVersion = current?.version ?? 0;
    if (options.expectedVersion !== undefined && options.expectedVersion !== null && options.expectedVersion !== currentVersion) {
      throw new Error(`投资授权书已被更新到 v${currentVersion}，请刷新后再保存。`);
    }
    const base = current ?? {
      objective: "",
      successDefinition: "",
      deadline: null,
      weeklyHours: null,
      totalHours: null,
      cashBudgetCents: null,
      aiBudgetCents: null,
      currency: "CNY",
      riskTolerance: "",
      maxLossCents: null,
      redLines: [],
      financialPrivacy: true
    };
    const pickString = (key: "objective" | "successDefinition" | "riskTolerance", max: number): string => {
      const value = input[key] !== undefined ? input[key] : base[key];
      if (value === null || value === undefined) return "";
      if (typeof value !== "string") throw new Error(`${key} 必须是文本。`);
      const trimmed = value.trim();
      if (trimmed.length > max) throw new Error(`${key} 不能超过 ${max} 个字符。`);
      return trimmed;
    };
    const objective = pickString("objective", 240);
    const successDefinition = pickString("successDefinition", 400);
    if (!objective && !successDefinition) throw new Error("至少填写所有者目标或成功定义之一，Board 才有判断依据。");
    const currencyRaw = input.currency !== undefined ? input.currency : base.currency;
    const currency = typeof currencyRaw === "string" && currencyRaw.trim() ? currencyRaw.trim().slice(0, 8).toUpperCase() : "CNY";
    let deadline: string | null = input.deadline !== undefined ? input.deadline : base.deadline;
    if (deadline) {
      const parsed = Date.parse(deadline);
      if (!Number.isFinite(parsed)) throw new Error("截止日格式无效。");
      deadline = new Date(parsed).toISOString();
    }
    const nonNegative = (label: string, value: unknown): number | null => {
      if (value === undefined) return null;
      if (value === null || value === "") return null;
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0) throw new Error(`${label} 必须是非负数字。`);
      return numeric;
    };
    const weeklyHours = input.weeklyHours !== undefined ? nonNegative("每周可用工时", input.weeklyHours) : base.weeklyHours;
    const totalHours = input.totalHours !== undefined ? nonNegative("总可用工时", input.totalHours) : base.totalHours;
    const cashBudgetCents = input.cashBudgetCents !== undefined ? nonNegative("现金预算", input.cashBudgetCents) : base.cashBudgetCents;
    const aiBudgetCents = input.aiBudgetCents !== undefined ? nonNegative("AI／工具预算", input.aiBudgetCents) : base.aiBudgetCents;
    const maxLossCents = input.maxLossCents !== undefined ? nonNegative("最大可损失金额", input.maxLossCents) : base.maxLossCents;
    let redLines = base.redLines;
    if (input.redLines !== undefined) {
      if (!Array.isArray(input.redLines)) throw new Error("不可突破底线必须是列表。");
      redLines = input.redLines.map((item) => String(item).trim()).filter(Boolean).slice(0, 12);
    }
    const financialPrivacy = input.financialPrivacy !== undefined ? Boolean(input.financialPrivacy) : base.financialPrivacy;
    const version = currentVersion + 1;
    const now = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO investment_mandates(
             id,project_id,version,objective,success_definition,deadline,weekly_hours,total_hours,
             cash_budget_cents,ai_budget_cents,currency,risk_tolerance,max_loss_cents,red_lines_json,
             financial_privacy,approved_by,created_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          `mandate_${randomUUID().slice(0, 10)}`,
          projectId,
          version,
          objective,
          successDefinition,
          deadline,
          weeklyHours,
          totalHours,
          cashBudgetCents === null ? null : Math.round(cashBudgetCents),
          aiBudgetCents === null ? null : Math.round(aiBudgetCents),
          currency,
          pickString("riskTolerance", 240),
          maxLossCents === null ? null : Math.round(maxLossCents),
          JSON.stringify(redLines),
          financialPrivacy ? 1 : 0,
          options.approvedBy ?? "Human",
          now
        );
      this.graph.appendAudit(
        projectId,
        project.revision,
        options.approvedBy ?? "Human",
        "board.mandate.confirmed",
        projectId,
        { version, objective, successDefinition, weeklyHours, totalHours, cashBudgetCents, aiBudgetCents, currency, maxLossCents },
        now
      );
    });
    return this.getMandate(projectId)!;
  }

  private ledgerEntries(projectId: string): LedgerEntry[] {
    const rows = this.database.db
      .prepare("SELECT * FROM resource_ledger_entries WHERE project_id = ? ORDER BY occurred_at DESC, created_at DESC")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      kind: String(row.kind) as LedgerEntry["kind"],
      hours: row.hours === null ? null : Number(row.hours),
      amountCents: row.amount_cents === null ? null : Number(row.amount_cents),
      note: String(row.note ?? ""),
      occurredAt: String(row.occurred_at)
    }));
  }

  getLedgerPosition(projectId: string): ResourcePosition {
    const project = this.graph.getProject(projectId);
    const mandate = this.getMandate(projectId);
    const entries = this.ledgerEntries(projectId);
    const manualHours = entries.filter((entry) => entry.kind === "actual_time").reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
    const manualCash = entries.filter((entry) => entry.kind === "actual_cash").reduce((sum, entry) => sum + (entry.amountCents ?? 0), 0);
    const manualAi = entries.filter((entry) => entry.kind === "actual_ai").reduce((sum, entry) => sum + (entry.amountCents ?? 0), 0);
    const jobTotals = this.database.db
      .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(cost_cents),0) AS cost, COALESCE(SUM(budget_cents),0) AS budget FROM jobs WHERE project_id = ?")
      .get(projectId) as { count: number; cost: number; budget: number };
    const grantTotals = this.database.db
      .prepare("SELECT COALESCE(SUM(spent_cents),0) AS spent, COALESCE(SUM(max_cost_cents),0) AS max FROM grants WHERE project_id = ?")
      .get(projectId) as { spent: number; max: number };
    const jobsCostCents = Number(jobTotals.cost ?? 0);
    const grantsSpentCents = Number(grantTotals.spent ?? 0);
    const agentTotals = this.database.db
      .prepare("SELECT COALESCE(SUM(CAST(json_extract(usage_json, '$.costCents') AS INTEGER)), 0) AS cost FROM agent_turn_runs WHERE project_id = ?")
      .get(projectId) as { cost: number };
    const agentCostCents = Number(agentTotals.cost ?? 0);
    const cashSpentCents = jobsCostCents + grantsSpentCents + manualCash;
    const aiSpentCents = manualAi + agentCostCents;
    const totalHours = mandate?.totalHours ?? null;
    const weeklyHours = mandate?.weeklyHours ?? null;
    const hoursRemaining = totalHours === null ? null : Math.max(0, totalHours - manualHours);
    const cashBudgetCents = mandate?.cashBudgetCents ?? null;
    const aiBudgetCents = mandate?.aiBudgetCents ?? null;
    const cashRemainingCents = cashBudgetCents === null ? null : cashBudgetCents - cashSpentCents;
    const aiRemainingCents = aiBudgetCents === null ? null : aiBudgetCents - aiSpentCents;
    const deadlineDaysLeft = mandate ? daysBetween(mandate.deadline, Date.now()) : null;
    const deadlineBreached = deadlineDaysLeft !== null && deadlineDaysLeft <= 0 && !["G5", "G6", "STOPPED"].includes(project.stage);
    const lastManual = entries.find((entry) => entry.kind === "actual_time" || entry.kind === "actual_cash" || entry.kind === "actual_ai");
    const manualLastConfirmedAt = lastManual?.occurredAt ?? null;
    const stale = Boolean((totalHours !== null || cashBudgetCents !== null || aiBudgetCents !== null) && (!manualLastConfirmedAt || Date.now() - Date.parse(manualLastConfirmedAt) > 7 * 86_400_000));
    const stageCreated = Date.parse(project.updatedAt || project.createdAt);
    const stageAgeDays = Number.isFinite(stageCreated) ? Math.max(0, Math.round((Date.now() - stageCreated) / 86_400_000)) : 0;
    const alerts: string[] = [];
    if (deadlineBreached) alerts.push("已到或超过截止日，仍在投入阶段");
    if (cashBudgetCents !== null && cashBudgetCents > 0 && cashSpentCents >= cashBudgetCents * 1.2) alerts.push(`现金消耗达到或超过预算 20%（已用 ${cashSpentCents} / 上限 ${cashBudgetCents} 分）`);
    if (aiBudgetCents !== null && aiBudgetCents > 0 && aiSpentCents >= aiBudgetCents * 1.2) alerts.push("AI／工具消耗达到或超过预算 20%");
    if (cashRemainingCents !== null && cashRemainingCents < 0) alerts.push("现金预算已超支");
    if (aiRemainingCents !== null && aiRemainingCents < 0) alerts.push("AI／工具预算已超支");
    const digest = stableHash({
      mandateVersion: mandate?.version ?? 0,
      hours: manualHours,
      cashSpentCents,
      aiSpentCents,
      deadlineDaysLeft,
      stale,
      alerts
    });
    return {
      mandateVersion: mandate?.version ?? null,
      currency: mandate?.currency ?? "CNY",
      weeklyHours,
      totalHours,
      hoursSpent: manualHours,
      hoursRemaining,
      cashBudgetCents,
      cashSpentCents,
      cashRemainingCents,
      aiBudgetCents,
      aiSpentCents,
      aiRemainingCents,
      deadline: mandate?.deadline ?? null,
      deadlineDaysLeft,
      deadlineBreached,
      manualLastConfirmedAt,
      stale,
      auto: {
        jobsCostCents,
        jobsBudgetCents: Number(jobTotals.budget ?? 0),
        grantsSpentCents,
        grantsMaxCents: Number(grantTotals.max ?? 0),
        jobCount: Number(jobTotals.count ?? 0),
        stageAgeDays,
        stage: project.stage
      },
      alerts,
      digest
    };
  }

  addLedgerEntry(
    projectId: string,
    input: { kind: "actual_time" | "actual_cash" | "actual_ai" | "adjustment"; hours?: number | null; amountCents?: number | null; note?: string }
  ): ResourcePosition {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，不能登记资源账本。");
    const kind = input.kind === "adjustment" ? "actual_time" : input.kind;
    if (!["actual_time", "actual_cash", "actual_ai"].includes(kind)) throw new Error("资源账本类型无效。");
    let hours: number | null = null;
    let amountCents: number | null = null;
    if (kind === "actual_time") {
      hours = numberOrNull(input.hours);
      if (hours === null || hours < 0 || hours > 10000) throw new Error("实际投入工时必须在 0 到 10000 之间。");
    } else {
      const amount = numberOrNull(input.amountCents);
      if (amount === null || amount < 0) throw new Error("实际花费金额必须是非负整数（分）。");
      amountCents = Math.round(amount);
    }
    const now = nowIso();
    const id = `ledger_${randomUUID().slice(0, 10)}`;
    this.database.db
      .prepare(
        `INSERT INTO resource_ledger_entries(
           id,project_id,mandate_version,kind,category,amount_cents,hours,note,source,source_ref,occurred_at,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(id, projectId, this.getMandate(projectId)?.version ?? null, kind, kind, amountCents, hours, (input.note ?? "").trim().slice(0, 300), "user", id, now, now);
    this.graph.appendAudit(projectId, project.revision, "Human via Board Room", "board.ledger.entry", id, { kind, hours, amountCents }, now);
    this.checkBudgetDeadlineTrigger(projectId);
    return this.getLedgerPosition(projectId);
  }

  confirmLedger(projectId: string, input: { hours?: number | null; cashCents?: number | null; aiCents?: number | null; note?: string }): ResourcePosition {
    let fields = 0;
    if (input.hours !== undefined && input.hours !== null) fields += 1;
    const extraAmounts = [input.cashCents, input.aiCents].filter((value) => value !== undefined && value !== null).length;
    if (fields + extraAmounts > 2) throw new Error("资源确认最多填写两项：实际工时与实际花费。");
    if (input.hours !== undefined && input.hours !== null) this.addLedgerEntry(projectId, { kind: "actual_time", hours: input.hours, note: input.note });
    if (input.cashCents !== undefined && input.cashCents !== null) this.addLedgerEntry(projectId, { kind: "actual_cash", amountCents: input.cashCents, note: input.note });
    if (input.aiCents !== undefined && input.aiCents !== null) this.addLedgerEntry(projectId, { kind: "actual_ai", amountCents: input.aiCents, note: input.note });
    return this.getLedgerPosition(projectId);
  }

  private thesisRows(projectId: string): InvestmentThesis[] {
    const rows = this.database.db.prepare("SELECT * FROM investment_theses WHERE project_id = ? ORDER BY version DESC").all(projectId) as Array<Record<string, unknown>>;
    return rows.map(mapThesis);
  }

  getThesis(projectId: string): InvestmentThesis | null {
    const rows = this.thesisRows(projectId);
    return rows.find((item) => item.status === "approved") ?? rows.find((item) => item.status === "draft") ?? rows[0] ?? null;
  }

  saveThesisDraft(projectId: string, content: InvestmentThesisContent, sourceReviewId?: string | null): InvestmentThesis {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const existing = this.thesisRows(projectId);
    const version = (existing[0]?.version ?? 0) + 1;
    const now = nowIso();
    const id = `thesis_${randomUUID().slice(0, 10)}`;
    this.database.db
      .prepare(
        `INSERT INTO investment_theses(id,project_id,version,status,content_json,approved_tranche_json,source_review_id,created_at)
         VALUES (?,?,?, 'draft', ?, '{}', ?, ?)`
      )
      .run(id, projectId, version, JSON.stringify(content), sourceReviewId ?? null, now);
    return mapThesis(this.database.db.prepare("SELECT * FROM investment_theses WHERE id = ?").get(id) as Record<string, unknown>);
  }

  private privateFinancials(mandate: InvestmentMandate | null): boolean {
    return mandate?.financialPrivacy ?? true;
  }

  private buildEvidenceDigest(projectId: string): { evidenceDigest: string; research: ResearchState | null; experiments: ExperimentRecord[] } {
    const state = this.graph.getState(projectId);
    const research = this.research ? this.research.stateFor(projectId) : null;
    const experiments = this.experiments ? this.experiments.list(projectId) : [];
    const brief = research?.brief ?? null;
    const evidenceDigest = stableHash({
      revision: state.project.revision,
      brief: brief
        ? {
            id: brief.id,
            status: brief.status,
            recommendation: brief.recommendation,
            decision: brief.decision,
            stale: brief.stale,
            comparables: brief.comparables.map((item) => [item.appId, item.title]),
            sources: brief.sources.map((item) => item.contentSha256)
          }
        : null,
      experiments: experiments
        .filter((item) => item.outcome !== null)
        .map((item) => [item.id, item.outcome, item.summary.positive, item.summary.negative, item.summary.ambiguous, item.summary.participantCount]),
      gates: this.evidence.gates(projectId).map((gate) => [gate.gate, gate.status, gate.blockers.map((item) => item.code)])
    });
    return { evidenceDigest, research, experiments };
  }

  private previousReviewCheck(projectId: string, evidenceDigest: string): string | null {
    const previous = this.database.db
      .prepare("SELECT * FROM board_reviews WHERE project_id = ? AND status IN ('ready','decided') ORDER BY created_at DESC LIMIT 1")
      .get(projectId) as ReviewRow | undefined;
    if (!previous) return null;
    const memo = parseJson<BoardMemo | null>(previous.memo_json, null);
    const decision = this.database.db
      .prepare("SELECT * FROM board_decisions WHERE project_id = ? AND review_id = ? ORDER BY decided_at DESC LIMIT 1")
      .get(projectId, previous.id) as Record<string, unknown> | undefined;
    if (!memo) return null;
    const sameEvidence = previous.evidence_digest === evidenceDigest;
    const decided = decision ? mapDecision(decision) : null;
    return `${sameEvidence ? "证据未变化" : "证据已更新"}；上次建议：${memo.recommendationLabel}${decided ? `；你的决定：${RECOMMENDATION_LABEL[decided.decision as BoardRecommendation] ?? decided.decision}${decided.overrideReason ? "（覆盖建议）" : ""}` : ""}。`;
  }

  private deterministicMemo(projectId: string, review: BoardReview, evidenceDigest: string, research: ResearchState | null, experiments: ExperimentRecord[]): BoardMemo {
    const mandate = this.getMandate(projectId);
    const ledger = this.getLedgerPosition(projectId);
    const thesis = this.getThesis(projectId);
    const brief = research?.brief ?? null;
    const currencyDivisor = 100;
    const budgetHours = mandate?.totalHours ?? mandate?.weeklyHours ?? null;
    const remainingHours = ledger.hoursRemaining ?? budgetHours ?? null;
    const defaultHours = remainingHours === null ? 8 : Math.max(1, Math.min(8, Math.round(remainingHours)));
    const cheaperHours = Math.max(1, Math.min(defaultHours, Math.round(defaultHours / 2) || 1));
    const remainingCash = ledger.cashRemainingCents ?? mandate?.cashBudgetCents ?? null;
    const remainingAi = ledger.aiRemainingCents ?? mandate?.aiBudgetCents ?? null;
    const tranche = (hours: number): ApprovedTranche => ({
      hours,
      cashCents: remainingCash !== null ? Math.max(0, Math.min(remainingCash, Math.round(hours * 100))) : null,
      aiBudgetCents: remainingAi !== null ? Math.max(0, Math.min(remainingAi, Math.round(hours * 50))) : null,
      deadline: addDaysIso(Math.max(3, Math.min(14, hours)))
    });
    const latestExperiment = experiments.find((item) => item.outcome !== null) ?? null;
    const isExperimentTrigger = review.triggerType === "first_experiment_outcome";
    const briefRecommendation = brief?.recommendation ?? "insufficient";
    let recommendation: BoardRecommendation = "conditional_continue";
    if (isExperimentTrigger) {
      if (latestExperiment?.outcome === "passed") recommendation = "conditional_continue";
      else if (latestExperiment?.outcome === "failed") recommendation = "narrow_scope";
      else recommendation = "validate_first";
    } else if (briefRecommendation === "narrow") recommendation = "narrow_scope";
    else if (briefRecommendation === "insufficient") recommendation = "validate_first";
    else if (brief?.decision === "stop") recommendation = "stop";
    else if (briefRecommendation === "proceed") recommendation = "conditional_continue";
    const findings: BoardFinding[] = [];
    if (isExperimentTrigger && latestExperiment) {
      findings.push({
        basis: "fact",
        statement: `实验「${latestExperiment.name}」结论：${latestExperiment.outcome ?? "未判定"}；观察 ${latestExperiment.summary.observationCount} 条，正向 ${latestExperiment.summary.positive} / 负向 ${latestExperiment.summary.negative} / 模糊 ${latestExperiment.summary.ambiguous}。`,
        refs: [latestExperiment.id]
      });
    }
    if (brief) {
      for (const finding of brief.findings.slice(0, 4)) {
        if (findings.length >= 4) break;
        findings.push({
          basis: finding.basis,
          statement: finding.statement,
          refs: finding.sourceIds.slice(0, 4)
        });
      }
      if (findings.length < 3) {
        findings.push({
          basis: "inference",
          statement: `当前有效可比样本 ${brief.comparables.length} 款，只说明曝光与可比结构，不能推断销量或利润。`,
          refs: brief.comparables.slice(0, 3).map((item) => item.sourceId)
        });
      }
    } else if (latestExperiment) {
      findings.push({
        basis: "fact",
        statement: `实验「${latestExperiment.name}」结论：${latestExperiment.outcome ?? "未判定"}；观察 ${latestExperiment.summary.observationCount} 条，正向 ${latestExperiment.summary.positive} / 负向 ${latestExperiment.summary.negative} / 模糊 ${latestExperiment.summary.ambiguous}。`,
        refs: [latestExperiment.id]
      });
    } else {
      findings.push({
        basis: "assumption",
        statement: "当前没有可复议的调研或实验证据；需要先完成 R0 调研或一个可验证实验。",
        refs: []
      });
    }
    while (findings.length < 3) {
      findings.push({
        basis: "assumption",
        statement: findings.length === 1 ? "目标玩家会在当前方案里做出与承诺一致的行为，而不是只完成流程。" : "资源消耗速度不会超过当前授权上限。",
        refs: []
      });
    }
    const strength = brief?.status === "ready" && !brief.stale ? "medium" : "low";
    const canAfford = remainingHours === null || remainingHours >= cheaperHours;
    const options: BoardOption[] = [];
    const addOption = (id: string, label: string, summary: string, decision: BoardRecommendation, hours: number, recommended: boolean, risk: string): void => {
      options.push({
        id,
        label,
        summary,
        decision,
        recommended,
        tranche: tranche(hours),
        costSummary: `${hours} 小时${remainingCash === null ? "；现金预算未知" : `；现金 ≤ ${(Math.min(remainingCash, hours * 100) / currencyDivisor).toFixed(0)} ${mandate?.currency ?? "CNY"}`}${remainingAi === null ? "；AI 预算未知" : `；AI ≤ ${(Math.min(remainingAi, hours * 50) / currencyDivisor).toFixed(0)}`}`,
        risk,
        evidenceGained: decision === "narrow_scope" || decision === "conditional_continue" ? "验证最关键假设是否值得继续投入" : "用最低成本判断是否应该继续"
      });
    };
    if (recommendation === "conditional_continue") {
      addOption("A", "附条件继续", `再投 ${defaultHours} 小时，把 G0 宪章与最小原型验证绑定到下一档期限。`, "conditional_continue", defaultHours, true, "核心假设尚未被玩家行为验证。");
      addOption("B", "先做最便宜验证", `只投 ${cheaperHours} 小时，先验证最弱假设，再决定是否加码。`, "validate_first", cheaperHours, false, "验证范围更窄，可能延后成型。");
      addOption("C", "暂停", "保留调研与当前资料，不再投下一档资源。", "pause", 0, false, "可能错过窗口，但不再消耗资源。");
    } else if (recommendation === "narrow_scope") {
      addOption("A", "缩范围后继续", `把范围收窄到一个核心循环与一个目标玩家群，只投 ${defaultHours} 小时。`, "narrow_scope", defaultHours, true, "缩小范围可能降低市场覆盖面。");
      addOption("B", "先做最便宜验证", `只投 ${cheaperHours} 小时验证被缩掉的风险是否真的存在。`, "validate_first", cheaperHours, false, "更慢，但不急于承诺范围。");
      addOption("C", "停止", "把下一档时间与金钱留给别的方向。", "stop", 0, false, "沉没成本不再追加。");
    } else if (recommendation === "validate_first") {
      addOption("A", "先做最便宜验证", `先投 ${cheaperHours} 小时，只验证最弱假设 ${thesis?.content.nextCheapestTest || "目标玩家是否理解并采取预期行为"}。`, "validate_first", cheaperHours, true, "验证结果可能仍不足以支持立项。");
      addOption("B", "附条件继续到下一个证据点", `投 ${defaultHours} 小时直接进入下一个证据点，但要带 kill criteria。`, "conditional_continue", defaultHours, false, "投入更大，证据还不足。");
      addOption("C", "暂停", "不投下一档，先补调研或等资源变化。", "pause", 0, false, "问题被暂时搁置。");
    } else if (recommendation === "stop") {
      addOption("A", "停止", "当前证据不足以支持继续投入，保留资料，停止追加资源。", "stop", 0, true, "可能错过尚未验证的机会。");
      addOption("B", "先做最便宜验证再决定", `只用 ${cheaperHours} 小时检查是否有证据能推翻停止建议。`, "validate_first", cheaperHours, false, "低成本但可能延长决策周期。");
      addOption("C", "暂停", "先不追加资源，等待新证据。", "pause", 0, false, "团队进入等待。");
    } else {
      addOption("A", `${RECOMMENDATION_LABEL[recommendation]}`, `按当前证据建议投入 ${defaultHours} 小时验证下一档证据点。`, recommendation, defaultHours, true, "关键假设仍有不确定性。");
      addOption("B", "先做最便宜验证", `只投 ${cheaperHours} 小时。`, "validate_first", cheaperHours, false, "更慢但更省资源。");
      addOption("C", "暂停", "暂不投入下一档。", "pause", 0, false, "资源留在别处。");
    }
    const alternatives: ThesisAlternative[] = [
      {
        name: options[1]?.label ?? "先做最便宜验证",
        targetPlayer: brief?.idea ? "愿意尝试该品类但未被当前方案说服的玩家" : "目标品类中未被满足的玩家",
        minimalValidation: options[1]?.evidenceGained ?? "用一个最小可玩或可读样例验证最弱假设",
        cost: options[1]?.costSummary ?? "低于当前建议的一档资源"
      },
      {
        name: options[2]?.label ?? "暂停",
        targetPlayer: "当前目标玩家的替代机会",
        minimalValidation: "不继续投入当前方向，保留证据与资产",
        cost: "0 新增资源"
      }
    ];
    const assumptions: ThesisAssumption[] = (brief?.findings.filter((item) => item.basis === "inference").slice(0, 3) ?? []).map((item) => ({
      statement: item.statement,
      confidence: item.confidence,
      status: "unverified" as const,
      test: "用目标玩家行为或实验结论验证"
    }));
    if (!assumptions.length) {
      assumptions.push({
        statement: latestExperiment ? "实验结果能代表目标玩家的真实选择，而不是偶然或测试环境影响。" : "目标玩家存在值得被解决的问题，且愿意为解决方案改变行为。",
        confidence: strength === "medium" ? 0.55 : 0.35,
        status: "unverified",
        test: thesis?.content.nextCheapestTest || "用一个最小可玩样本观察目标玩家行为"
      });
    }
    const killCriteria = thesis?.content.killCriteria?.length
      ? thesis.content.killCriteria
      : [
          "连续 2 轮目标玩家实验没有出现正向行为，或核心假设被明确推翻",
          "现金或 AI 预算消耗超过授权上限 20%，或到达截止日仍没有拿到下一证据点",
          "需要超出当前资源档或平台范围才能继续验证"
        ];
    const scaleCriteria = thesis?.content.scaleCriteria?.length
      ? thesis.content.scaleCriteria
      : [
          "至少 2 名目标玩家在真实试玩中出现预期行为并说出具体取舍",
          "证据能回溯到真实构建、实验或来源快照，且下一档 runway 覆盖到下一证据点"
        ];
    const weakest = assumptions[0]?.statement ?? "目标玩家会因当前机制改变行为。";
    const previousCheck = this.previousReviewCheck(projectId, evidenceDigest);
    const recommendationLabel = RECOMMENDATION_LABEL[recommendation];
    const label = isExperimentTrigger
      ? `董事会复议 · 首个 G1 实验结论`
      : review.triggerType === "manual_on_demand"
        ? "董事会复议 · 手动召开"
        : review.triggerType === "budget_or_deadline_deviation"
          ? "董事会复议 · 预算或工期偏差"
          : "董事会复议 · 调研完成";
    return {
      triggerType: review.triggerType,
      triggerLabel: TRIGGER_LABEL[review.triggerType] ?? review.triggerType,
      asOfRevision: review.asOfRevision,
      evidenceDigest,
      resourceDigest: ledger.digest,
      generatedAt: nowIso(),
      request: `请审议：是否批准下一档资源，${recommendationLabel}？`,
      requestedTranche: tranche(defaultHours),
      recommendation,
      recommendationLabel,
      confidence: strength === "medium" ? "medium" : "low",
      keyFindings: findings.slice(0, 3),
      strongestCounterargument: brief?.strongestCounterargument || (latestExperiment ? `单个实验结论不足以代表所有目标玩家：${latestExperiment.summary.negative} 个负向与 ${latestExperiment.summary.ambiguous} 个模糊观察仍需复核。` : thesis?.content.strongestCounterargument || "当前没有足够市场或玩家证据证明这个方向值得继续投入。"),
      weakestAssumption: weakest,
      options,
      killCriteria,
      scaleCriteria,
      nextEvidence: brief?.nextValidation || thesis?.content.nextCheapestTest || (latestExperiment ? "在真实玩家样本中复验实验里出现的正向行为是否稳定。" : "完成一次有来源快照的品类调研。"),
      nextReviewTrigger: "新实验结论、下一门禁阻塞、预算或工期偏差 ≥20%，或手动召开董事会",
      previousReviewCheck: previousCheck,
      thesisDraft: {
        targetPlayer: thesis?.content.targetPlayer || (brief?.idea ? `想在“${brief.query}”品类获得该体验的玩家` : "待通过调研确认的目标玩家"),
        problem: thesis?.content.problem || brief?.idea || "待确认的玩家问题",
        category: thesis?.content.category || brief?.query || "未定品类",
        scope: thesis?.content.scope || (brief?.decisionNote || (mandate?.redLines?.[0] ?? "单核心循环的小范围验证")),
        platform: thesis?.content.platform || "Windows PC（待确认）",
        whyNow: thesis?.content.whyNow || brief?.recommendationReason || "等待验证",
        whyUs: thesis?.content.whyUs || "单人 + AI 受控生产，以最小可玩证据换取低浪费验证",
        alternatives,
        assumptions,
        evidenceRefs: brief?.sources.slice(0, 6).map((item) => item.id) ?? (latestExperiment ? [latestExperiment.id] : []),
        strongestCounterargument: brief?.strongestCounterargument || thesis?.content.strongestCounterargument || "当前证据还不足以证明方向成立。",
        nextCheapestTest: brief?.nextValidation || thesis?.content.nextCheapestTest || "完成下一项最小可验证实验",
        killCriteria,
        scaleCriteria
      },
      boardReservation: `Board 建议「${recommendationLabel}」；若人类选择不同方向，将记录覆盖理由并在下次复议首先复核。`,
      source: "demo"
    };
  }

  private scheduleReview(reviewId: string): void {
    const task = new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!this.database.isOpen) {
          resolve();
          return;
        }
        try {
          void this.processReview(reviewId)
            .catch(() => undefined)
            .finally(resolve);
        } catch {
          resolve();
        }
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

  private recoverReviews(): void {
    const now = nowIso();
    const running = this.database.db
      .prepare("SELECT * FROM board_reviews WHERE status = 'running' ORDER BY created_at ASC")
      .all() as ReviewRow[];
    for (const row of running) {
      const error = "Board 复议在服务重启时被中断；未自动重放已付费模型调用，可重新召开董事会。";
      const updated = this.database.db
        .prepare("UPDATE board_reviews SET status = 'failed', error = ?, completed_at = ?, updated_at = ? WHERE id = ? AND status = 'running'")
        .run(error, now, now, row.id);
      if (Number(updated.changes) === 0) continue;
      this.graph.appendAudit(
        row.project_id,
        this.graph.getProject(row.project_id).revision,
        "Board Service",
        "board.review.interrupted",
        row.id,
        { trigger: row.trigger_type },
        now
      );
    }
    const queued = this.database.db
      .prepare("SELECT id FROM board_reviews WHERE status = 'queued' ORDER BY created_at ASC")
      .all() as Array<{ id: string }>;
    for (const row of queued) this.scheduleReview(row.id);
  }

  async whenIdle(): Promise<void> {
    while (this.activeJobs.size) {
      await Promise.all([...this.activeJobs]);
    }
  }

  private async processReview(reviewId: string): Promise<void> {
    if (!this.database.isOpen) return;
    const row = this.database.db.prepare("SELECT * FROM board_reviews WHERE id = ?").get(reviewId) as ReviewRow | undefined;
    if (!row || row.status !== "queued") return;
    const started = nowIso();
    this.database.db.prepare("UPDATE board_reviews SET status = 'running', started_at = ?, updated_at = ? WHERE id = ?").run(started, started, reviewId);
    try {
      const review = this.mapReview({ ...row, status: "running", started_at: started, updated_at: started });
      const evidenceInfo = this.buildEvidenceDigest(review.projectId);
      let memo: BoardMemo | null = null;
      if (this.memoGenerator && this.contextBuilder) {
        try {
          const context = await this.contextBuilder(review.projectId, review.triggerType);
          memo = await this.memoGenerator(review, context);
        } catch (modelError) {
          const message = modelError instanceof Error ? modelError.message : String(modelError);
          this.graph.appendAudit(
            review.projectId,
            this.graph.getProject(review.projectId).revision,
            "Board Agent",
            "board.review.model_fallback",
            reviewId,
            { error: message.slice(0, 500) },
            nowIso()
          );
          memo = null;
        }
      }
      if (!memo) memo = this.deterministicMemo(review.projectId, review, evidenceInfo.evidenceDigest, evidenceInfo.research, evidenceInfo.experiments);
      const completed = nowIso();
      this.database.transaction(() => {
        this.database.db
          .prepare("UPDATE board_reviews SET status = 'ready', memo_json = ?, evidence_digest = ?, resource_digest = ?, completed_at = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(memo), evidenceInfo.evidenceDigest, this.getLedgerPosition(review.projectId).digest, completed, completed, reviewId);
        this.graph.appendAudit(review.projectId, this.graph.getProject(review.projectId).revision, "Board Agent", "board.review.ready", reviewId, { trigger: review.triggerType, recommendation: memo?.recommendation }, completed);
      });
    } catch (error) {
      if (!this.database.isOpen) return;
      const failedAt = nowIso();
      this.database.db
        .prepare("UPDATE board_reviews SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
        .run(error instanceof Error ? error.message : String(error), failedAt, reviewId);
    }
  }

  private mapReview(row: ReviewRow): BoardReview {
    return {
      id: row.id,
      projectId: row.project_id,
      triggerType: row.trigger_type,
      triggerKey: row.trigger_key,
      asOfRevision: Number(row.as_of_revision),
      evidenceDigest: row.evidence_digest,
      resourceDigest: row.resource_digest,
      mandateVersion: row.mandate_version === null ? null : Number(row.mandate_version),
      thesisVersion: row.thesis_version === null ? null : Number(row.thesis_version),
      status: row.status,
      memo: parseJson<BoardMemo | null>(row.memo_json, null),
      error: row.error,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      updatedAt: row.updated_at
    };
  }

  private createReview(projectId: string, triggerType: string, triggerKey: string, evidenceDigest: string, resourceDigest: string): BoardReview {
    const project = this.graph.getProject(projectId);
    const now = nowIso();
    const id = `review_${randomUUID().slice(0, 10)}`;
    const mandate = this.getMandate(projectId);
    const thesis = this.getThesis(projectId);
    this.database.db
      .prepare(
        `INSERT INTO board_reviews(
           id,project_id,trigger_type,trigger_key,as_of_revision,evidence_digest,resource_digest,
           mandate_version,thesis_version,status,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?, 'queued', ?, ?)`
      )
      .run(id, projectId, triggerType, triggerKey, project.revision, evidenceDigest, resourceDigest, mandate?.version ?? null, thesis?.version ?? null, now, now);
    const created = this.database.db.prepare("SELECT * FROM board_reviews WHERE id = ?").get(id) as ReviewRow;
    this.scheduleReview(id);
    return this.mapReview(created);
  }

  private recentReadyReview(projectId: string, evidenceDigest: string, resourceDigest: string): ReviewRow | undefined {
    return this.database.db
      .prepare(
        `SELECT * FROM board_reviews
         WHERE project_id = ? AND status IN ('ready','decided') AND evidence_digest = ? AND resource_digest = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectId, evidenceDigest, resourceDigest) as ReviewRow | undefined;
  }

  private autoCallLimitReached(projectId: string): boolean {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const row = this.database.db
      .prepare(`SELECT COUNT(*) AS count FROM board_reviews WHERE project_id = ? AND trigger_type <> 'manual_on_demand' AND created_at >= ?`)
      .get(projectId, since) as { count: number };
    if (Number(row.count) >= 2) return true;
    return this.aiBudgetExhausted(projectId);
  }

  private aiBudgetExhausted(projectId: string): boolean {
    const ledger = this.getLedgerPosition(projectId);
    return ledger.aiBudgetCents !== null && ledger.aiRemainingCents !== null && ledger.aiRemainingCents <= 0;
  }

  async requestManualReview(projectId: string): Promise<{ review: BoardReview | null; noChange: boolean; reason: string | null; state: BoardState }> {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，不能召开董事会复议。");
    if (!this.getMandate(projectId)) {
      return { review: null, noChange: true, reason: "先在第一次董事会确认投资授权书，再召开正式复议。", state: this.getState(projectId) };
    }
    const evidenceInfo = this.buildEvidenceDigest(projectId);
    const ledger = this.getLedgerPosition(projectId);
    const brief = evidenceInfo.research?.brief ?? null;
    const hasExperimentOutcome = evidenceInfo.experiments.some((item) => item.outcome !== null);
    if (!brief && !hasExperimentOutcome) {
      return { review: null, noChange: true, reason: "还没有调研证据或实验结论可复议。先在对话中确认投资授权书并发起第一次调研。", state: this.getState(projectId) };
    }
    const existing = this.recentReadyReview(projectId, evidenceInfo.evidenceDigest, ledger.digest);
    if (existing) {
      return { review: null, noChange: true, reason: "没有新的证据或资源变化，无需复议；本次不生成纪要。", state: this.getState(projectId) };
    }
    if (this.aiBudgetExhausted(projectId)) {
      return { review: null, noChange: true, reason: "AI／工具预算已用尽，无法召开新的复议；补充预算后再继续。", state: this.getState(projectId) };
    }
    const triggerBase = `manual:${evidenceInfo.evidenceDigest}:${ledger.digest}`;
    const triggerPrefix = `${triggerBase}:retry:`;
    const duplicate = this.database.db
      .prepare(
        `SELECT id FROM board_reviews
         WHERE project_id = ? AND (trigger_key = ? OR trigger_key LIKE ?)
           AND status IN ('queued','running','ready','decided')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectId, triggerBase, `${triggerPrefix}%`) as { id: string } | undefined;
    if (duplicate) return { review: this.getReview(projectId, duplicate.id), noChange: false, reason: null, state: this.getState(projectId) };
    const attempts = this.database.db
      .prepare("SELECT COUNT(*) AS count FROM board_reviews WHERE project_id = ? AND (trigger_key = ? OR trigger_key LIKE ?)")
      .get(projectId, triggerBase, `${triggerPrefix}%`) as { count: number };
    const triggerKey = Number(attempts.count) === 0 ? triggerBase : `${triggerPrefix}${Number(attempts.count)}`;
    const review = this.createReview(projectId, "manual_on_demand", triggerKey, evidenceInfo.evidenceDigest, ledger.digest);
    return { review, noChange: false, reason: null, state: this.getState(projectId) };
  }

  private getReview(projectId: string, reviewId: string): BoardReview {
    const row = this.database.db.prepare("SELECT * FROM board_reviews WHERE id = ? AND project_id = ?").get(reviewId, projectId) as ReviewRow | undefined;
    if (!row) throw new Error("未知董事会复议。");
    return this.mapReview(row);
  }

  private queueEvent(projectId: string, triggerType: BoardTriggerType, triggerKey: string, payload: Record<string, unknown>, evidenceDigest: string): void {
    const now = nowIso();
    try {
      this.database.db
        .prepare(
          `INSERT OR IGNORE INTO agent_trigger_events(id,project_id,trigger_type,trigger_key,payload_json,evidence_digest,status,created_at)
           VALUES (?,?,?,?,?,?,'pending',?)`
        )
        .run(`trig_${randomUUID().slice(0, 10)}`, projectId, triggerType, triggerKey, JSON.stringify(payload), evidenceDigest, now);
    } catch {
      return;
    }
    this.scheduleTriggerProcessing(projectId);
  }

  private scheduleTriggerProcessing(projectId: string): void {
    const task = new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!this.database.isOpen) {
          resolve();
          return;
        }
        try {
          this.processTriggerEvents(projectId);
        } catch {
          // A shutdown can race with a committed trigger. Its pending event is
          // durable and will be reconciled on the next start.
        } finally {
          resolve();
          if (!this.activeJobs.size) {
            const resolvers = this.idleResolvers.splice(0);
            for (const done of resolvers) done();
          }
        }
      }, 0);
    });
    this.activeJobs.add(task);
    void task.finally(() => this.activeJobs.delete(task));
  }

  private processTriggerEvents(projectId: string): void {
    const events = this.database.db
      .prepare("SELECT * FROM agent_trigger_events WHERE project_id = ? AND status = 'pending' ORDER BY created_at ASC")
      .all(projectId) as Array<{ id: string; trigger_type: string; trigger_key: string; payload_json: string; evidence_digest: string }>;
    for (const event of events) {
      if (this.autoCallLimitReached(projectId)) {
        this.database.db.prepare("UPDATE agent_trigger_events SET status = 'filtered', processed_at = ? WHERE id = ?").run(nowIso(), event.id);
        continue;
      }
      const evidenceInfo = this.buildEvidenceDigest(projectId);
      const resourceDigest = this.getLedgerPosition(projectId).digest;
      if (this.recentReadyReview(projectId, evidenceInfo.evidenceDigest, resourceDigest)) {
        this.database.db.prepare("UPDATE agent_trigger_events SET status = 'filtered', processed_at = ? WHERE id = ?").run(nowIso(), event.id);
        continue;
      }
      const exists = this.database.db
        .prepare("SELECT id FROM board_reviews WHERE project_id = ? AND trigger_key = ? AND status IN ('queued','running','ready','decided')")
        .get(projectId, event.trigger_key);
      if (!exists) {
        const project = this.graph.getProject(projectId);
        const now = nowIso();
        const id = `review_${randomUUID().slice(0, 10)}`;
        this.database.db
          .prepare(
            `INSERT INTO board_reviews(id,project_id,trigger_type,trigger_key,as_of_revision,evidence_digest,resource_digest,mandate_version,thesis_version,status,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?, 'queued', ?, ?)`
          )
          .run(id, projectId, event.trigger_type, event.trigger_key, project.revision, evidenceInfo.evidenceDigest, resourceDigest, this.getMandate(projectId)?.version ?? null, this.getThesis(projectId)?.version ?? null, now, now);
        this.scheduleReview(id);
      }
      this.database.db.prepare("UPDATE agent_trigger_events SET status = 'queued', processed_at = ? WHERE id = ?").run(nowIso(), event.id);
    }
  }

  notifyResearchBriefReady(projectId: string, briefId: string): void {
    if (!this.database.isOpen) return;
    const project = this.graph.getProject(projectId);
    if (project.isSample) return;
    if (!this.getMandate(projectId)) return;
    const evidenceDigest = this.buildEvidenceDigest(projectId).evidenceDigest;
    this.queueEvent(projectId, "r0_brief_ready", `r0_brief:${briefId}`, { briefId }, evidenceDigest);
  }

  notifyExperimentOutcome(projectId: string, experiment: ExperimentRecord): void {
    if (!this.database.isOpen) return;
    const project = this.graph.getProject(projectId);
    if (project.isSample) return;
    if (["R0", "G0", "STOPPED"].includes(project.stage)) return;
    if (!this.getMandate(projectId)) return;
    const evidenceDigest = this.buildEvidenceDigest(projectId).evidenceDigest;
    this.queueEvent(projectId, "first_experiment_outcome", `experiment_outcome:${experiment.id}`, { experimentId: experiment.id, outcome: experiment.outcome }, evidenceDigest);
  }

  checkBudgetDeadlineTrigger(projectId: string): void {
    if (!this.database.isOpen) return;
    const project = this.graph.getProject(projectId);
    if (project.isSample || ["G5", "G6", "STOPPED"].includes(project.stage)) return;
    if (!this.getMandate(projectId)) return;
    const ledger = this.getLedgerPosition(projectId);
    const budgetOver = ledger.alerts.some((item) => item.includes("超过预算") || item.includes("超支"));
    const deadlineMissed = ledger.deadlineBreached;
    if (!budgetOver && !deadlineMissed) return;
    const key = `budget_deadline:${ledger.digest}`;
    this.queueEvent(projectId, "budget_or_deadline_deviation", key, { alerts: ledger.alerts, deadlineBreached: ledger.deadlineBreached }, this.buildEvidenceDigest(projectId).evidenceDigest);
  }

  decideReview(
    projectId: string,
    reviewId: string,
    input: { optionId?: string; decision?: BoardRecommendation; approvedTranche?: Partial<ApprovedTranche>; conditions?: string; overrideReason?: string },
    decidedBy = "Human"
  ): BoardState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const review = this.getReview(projectId, reviewId);
    if (review.status !== "ready" || !review.memo) throw new Error("这份董事会复议当前不在可决定状态。");
    const memo = review.memo;
    const option = memo.options.find((item) => item.id === input.optionId) ?? memo.options[0];
    if (!option) throw new Error("BoardMemo 没有可选项。");
    const decision = (input.decision ?? option.decision) as BoardRecommendation;
    if (!RECOMMENDATION_LABEL[decision]) throw new Error("未知的董事会决定。");
    const isOverride = option.id !== (memo.options.find((item) => item.recommended)?.id ?? memo.options[0].id);
    if (isOverride && !(input.overrideReason ?? "").trim()) {
      throw new Error("覆盖 Board 建议时必须填写理由。");
    }
    const mergedTranche: ApprovedTranche = {
      hours: input.approvedTranche?.hours !== undefined ? numberOrNull(input.approvedTranche.hours) : option.tranche.hours,
      cashCents: input.approvedTranche?.cashCents !== undefined ? numberOrNull(input.approvedTranche.cashCents) : option.tranche.cashCents,
      aiBudgetCents: input.approvedTranche?.aiBudgetCents !== undefined ? numberOrNull(input.approvedTranche.aiBudgetCents) : option.tranche.aiBudgetCents,
      deadline: input.approvedTranche?.deadline !== undefined ? input.approvedTranche.deadline : option.tranche.deadline
    };
    for (const value of [mergedTranche.hours, mergedTranche.cashCents, mergedTranche.aiBudgetCents]) {
      if (value !== null && (!Number.isFinite(value) || value < 0)) throw new Error("批准资源必须是非负数字。");
    }
    const now = nowIso();
    const decisionId = `bdec_${randomUUID().slice(0, 10)}`;
    const existingDecision = this.database.db.prepare("SELECT id FROM board_decisions WHERE review_id = ?").get(reviewId) as { id: string } | undefined;
    if (existingDecision) throw new Error("这份复议已经拍板，不能重复决定。");
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO board_decisions(id,project_id,review_id,option_id,decision,approved_tranche_json,conditions,override_reason,board_reservation,decided_by,decided_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          decisionId,
          projectId,
          reviewId,
          option.id,
          decision,
          JSON.stringify(mergedTranche),
          (input.conditions ?? "").trim().slice(0, 800),
          (input.overrideReason ?? "").trim().slice(0, 800),
          memo.boardReservation.slice(0, 800),
          decidedBy,
          now
        );
      this.database.db.prepare("UPDATE board_reviews SET status = 'decided', updated_at = ? WHERE id = ?").run(now, reviewId);
      const previous = this.thesisRows(projectId);
      const version = (previous[0]?.version ?? 0) + 1;
      this.database.db.prepare("UPDATE investment_theses SET status = 'superseded' WHERE project_id = ? AND status = 'approved'").run(projectId);
      this.database.db
        .prepare(
          `INSERT INTO investment_theses(id,project_id,version,status,content_json,approved_tranche_json,source_review_id,approved_by,approved_at,created_at)
           VALUES (?,?,?, 'approved', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `thesis_${randomUUID().slice(0, 10)}`,
          projectId,
          version,
          JSON.stringify(memo.thesisDraft),
          JSON.stringify(mergedTranche),
          reviewId,
          decidedBy,
          now,
          now
        );
      this.graph.appendAudit(
        projectId,
        project.revision,
        decidedBy,
        "board.decision",
        reviewId,
        { decision, optionId: option.id, approvedTranche: mergedTranche, override: isOverride, overrideReason: input.overrideReason ?? "" },
        now
      );
    });
    return this.getState(projectId);
  }

  getState(projectId: string): BoardState {
    const project = this.graph.getProject(projectId);
    const reviews = this.database.db.prepare("SELECT * FROM board_reviews WHERE project_id = ? ORDER BY created_at DESC LIMIT 30").all(projectId) as ReviewRow[];
    const decisions = this.database.db
      .prepare("SELECT * FROM board_decisions WHERE project_id = ? ORDER BY decided_at DESC LIMIT 30")
      .all(projectId) as Array<Record<string, unknown>>;
    const mappedReviews = reviews.map((row) => this.mapReview(row));
    const thesisHistory = this.thesisRows(projectId);
    const mandate = this.getMandate(projectId);
    return {
      tracked: !project.isSample,
      mandate,
      ledger: this.getLedgerPosition(projectId),
      thesis: thesisHistory.find((item) => item.status === "approved") ?? thesisHistory.find((item) => item.status === "draft") ?? null,
      thesisHistory,
      reviews: mappedReviews,
      openReview: mappedReviews.find((item) => item.status === "ready" || item.status === "queued" || item.status === "running") ?? null,
      latestReview: mappedReviews[0] ?? null,
      decisions: decisions.map(mapDecision),
      noChangeReason: null
    };
  }
}

export const BOARD_RECOMMENDATION_LABEL = RECOMMENDATION_LABEL;
