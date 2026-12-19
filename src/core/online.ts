import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService } from "./graph.js";
import { ReleaseRecord, ReleaseService } from "./release.js";
import type { OnlineGateContext } from "./rules.js";

export type FeedbackSource = "store" | "community" | "defect" | "creator" | "telemetry" | "player_note";
export type FeedbackDecision = "accepted" | "deferred" | "rejected" | "needs_evidence";
export type FeedbackCategory = "defect" | "feature_request" | "balance" | "narrative" | "performance" | "other";
export type OnlineFeedback = {
  id: string;
  projectId: string;
  releaseId: string | null;
  source: FeedbackSource;
  summary: string;
  detail: string;
  evidenceUri: string;
  reporter: string;
  affectedVersion: string;
  status: "new" | "triaged" | FeedbackDecision;
  category: FeedbackCategory | null;
  severity: "S1" | "S2" | "S3" | "S4" | null;
  triageNote: string;
  createdAt: string;
  updatedAt: string;
};

export type OnlineIteration = {
  id: string;
  projectId: string;
  feedbackId: string;
  problemStatement: string;
  status: "proposed" | "in_design" | "released" | "rejected";
  createdAt: string;
};

export type IncidentTrigger = "data_loss" | "security" | "privacy" | "payment_error" | "player_harm" | "crash";
export type OnlineIncident = {
  id: string;
  projectId: string;
  releaseId: string;
  title: string;
  triggerType: IncidentTrigger;
  severity: "S1" | "S2";
  status: "open" | "rolled_back" | "needs_user" | "resolved";
  evidence: string;
  mitigationNote: string;
  createdAt: string;
  updatedAt: string;
};

export type OnlineHotfix = {
  id: string;
  projectId: string;
  incidentId: string;
  baseReleaseId: string;
  title: string;
  scope: string[];
  status: "proposed" | "patched" | "failed" | "rejected";
  patchReleaseId: string | null;
  resultNote: string;
  createdAt: string;
  updatedAt: string;
};

export type ReleaseObservation = {
  id: string;
  projectId: string;
  releaseId: string;
  status: "watching" | "passed" | "rollback_recommended";
  windowHours: number;
  summary: string;
  startedAt: string;
  endsAt: string;
  closedAt: string | null;
  outcome: "passed" | "rollback_recommended" | null;
};

export type OnlineState = {
  tracked: boolean;
  currentRelease: ReleaseRecord | null;
  published: boolean;
  feedback: OnlineFeedback[];
  iterations: OnlineIteration[];
  incidents: OnlineIncident[];
  hotfixes: OnlineHotfix[];
  observations: ReleaseObservation[];
  observationVerified: boolean;
  blockers: string[];
  connector: FeedbackConnectorStatus;
};

export type FeedbackConnectorStatus = {
  configured: boolean;
  endpoint: string | null;
  source: FeedbackSource;
  detail: string;
};

type FeedbackRow = {
  id: string;
  project_id: string;
  release_id: string | null;
  source: FeedbackSource;
  summary: string;
  detail: string;
  evidence_uri: string;
  reporter: string;
  affected_version: string;
  status: OnlineFeedback["status"];
  category: FeedbackCategory | null;
  severity: OnlineFeedback["severity"];
  triage_note: string;
  created_at: string;
  updated_at: string;
};
type IterationRow = { id: string; project_id: string; feedback_id: string; problem_statement: string; status: OnlineIteration["status"]; created_at: string };
type IncidentRow = { id: string; project_id: string; release_id: string; title: string; trigger_type: IncidentTrigger; severity: "S1" | "S2"; status: OnlineIncident["status"]; evidence: string; mitigation_note: string; created_at: string; updated_at: string };
type HotfixRow = { id: string; project_id: string; incident_id: string; base_release_id: string; title: string; scope_json: string; status: OnlineHotfix["status"]; patch_release_id: string | null; result_note: string; created_at: string; updated_at: string };
type ObservationRow = { id: string; project_id: string; release_id: string; status: ReleaseObservation["status"]; window_hours: number; summary: string; started_at: string; ends_at: string; closed_at: string | null; outcome: ReleaseObservation["outcome"] };

const EMERGENCY_TRIGGERS: IncidentTrigger[] = ["data_loss", "security", "privacy", "payment_error", "player_harm", "crash"];
const FEEDBACK_SOURCES: FeedbackSource[] = ["store", "community", "defect", "creator", "telemetry", "player_note"];
const AUTO_HOTFIX_SCOPE: Record<IncidentTrigger, string | null> = {
  crash: "阻断启动/崩溃修复",
  data_loss: "数据损坏修复",
  security: null,
  privacy: null,
  payment_error: null,
  player_harm: null
};

function mapFeedback(row: FeedbackRow): OnlineFeedback {
  return {
    id: row.id,
    projectId: row.project_id,
    releaseId: row.release_id,
    source: row.source,
    summary: row.summary,
    detail: row.detail,
    evidenceUri: row.evidence_uri,
    reporter: row.reporter,
    affectedVersion: row.affected_version,
    status: row.status,
    category: row.category,
    severity: row.severity,
    triageNote: row.triage_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function connectorConfiguration(): { endpoint: string; token: string; source: FeedbackSource } | null {
  const rawUrl = process.env.FOUNDRY_FEEDBACK_URL?.trim();
  const token = process.env.FOUNDRY_FEEDBACK_TOKEN?.trim();
  const sourceRaw = process.env.FOUNDRY_FEEDBACK_SOURCE?.trim() || "community";
  if (!rawUrl || !token || !FEEDBACK_SOURCES.includes(sourceRaw as FeedbackSource)) return null;
  try {
    const url = new URL(rawUrl);
    const loopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) return null;
    return { endpoint: url.toString(), token, source: sourceRaw as FeedbackSource };
  } catch {
    return null;
  }
}

export class OnlineService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly release: ReleaseService
  ) {}

  private feedback(projectId: string): OnlineFeedback[] {
    return (this.database.db.prepare("SELECT * FROM online_feedback WHERE project_id = ? ORDER BY created_at DESC, rowid DESC").all(projectId) as FeedbackRow[]).map(mapFeedback);
  }

  private iterations(projectId: string): OnlineIteration[] {
    return (this.database.db.prepare("SELECT * FROM online_feedback_iterations WHERE project_id = ? ORDER BY created_at DESC").all(projectId) as IterationRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      feedbackId: row.feedback_id,
      problemStatement: row.problem_statement,
      status: row.status,
      createdAt: row.created_at
    }));
  }

  private incidents(projectId: string): OnlineIncident[] {
    return (this.database.db.prepare("SELECT * FROM online_incidents WHERE project_id = ? ORDER BY created_at DESC, rowid DESC").all(projectId) as IncidentRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      releaseId: row.release_id,
      title: row.title,
      triggerType: row.trigger_type,
      severity: row.severity,
      status: row.status,
      evidence: row.evidence,
      mitigationNote: row.mitigation_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  private hotfixes(projectId: string): OnlineHotfix[] {
    return (this.database.db.prepare("SELECT * FROM online_hotfixes WHERE project_id = ? ORDER BY created_at DESC").all(projectId) as HotfixRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      incidentId: row.incident_id,
      baseReleaseId: row.base_release_id,
      title: row.title,
      scope: parseJson<string[]>(row.scope_json, []),
      status: row.status,
      patchReleaseId: row.patch_release_id,
      resultNote: row.result_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  private observations(projectId: string): ReleaseObservation[] {
    return (this.database.db.prepare("SELECT * FROM release_observations WHERE project_id = ? ORDER BY started_at DESC, rowid DESC").all(projectId) as ObservationRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      releaseId: row.release_id,
      status: row.status,
      windowHours: Number(row.window_hours),
      summary: row.summary,
      startedAt: row.started_at,
      endsAt: row.ends_at,
      closedAt: row.closed_at,
      outcome: row.outcome
    }));
  }

  private currentRelease(projectId: string): ReleaseRecord | null {
    const active = this.release.stateFor(projectId).activeRelease;
    return active?.status === "published" && active.externalVersion === active.version ? active : null;
  }

  private observationPassed(projectId: string, releaseId: string): boolean {
    return this.observations(projectId).some((item) => item.releaseId === releaseId && item.status === "passed");
  }

  stateFor(projectId: string): OnlineState {
    const tracked = !this.graph.getProject(projectId).isSample;
    const current = this.currentRelease(projectId);
    const incidents = this.incidents(projectId);
    const blockers: string[] = [];
    if (!current) blockers.push("尚无可核对的已发布版本。");
    const unresolved = incidents.filter((item) => item.releaseId === current?.id && ["open", "needs_user"].includes(item.status));
    if (unresolved.length) blockers.push(`未处置关键事件：${unresolved.map((item) => item.title).join("、")}。`);
    const observationVerified = Boolean(current && this.observationPassed(projectId, current.id));
    const connector = connectorConfiguration();
    return {
      tracked,
      currentRelease: current,
      published: Boolean(current),
      feedback: this.feedback(projectId),
      iterations: this.iterations(projectId),
      incidents,
      hotfixes: this.hotfixes(projectId),
      observations: this.observations(projectId),
      observationVerified,
      blockers,
      connector: connector
        ? {
            configured: true,
            endpoint: `${new URL(connector.endpoint).origin}${new URL(connector.endpoint).pathname}`,
            source: connector.source,
            detail: "外部反馈连接器已配置；token 仅从环境变量读取，不进入前端、审计或错误文本。"
          }
        : {
            configured: false,
            endpoint: null,
            source: "community",
            detail: "未配置 FOUNDRY_FEEDBACK_URL 与 FOUNDRY_FEEDBACK_TOKEN；支持 HTTPS，或 localhost HTTP 测试端点。"
          }
    };
  }

  gateContext(projectId: string): OnlineGateContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) return { tracked: false, published: false, observationVerified: false, blockers: [] };
    const state = this.stateFor(projectId);
    return {
      tracked: true,
      published: state.published,
      observationVerified: state.observationVerified,
      blockers: state.blockers
    };
  }

  addFeedback(
    projectId: string,
    input: { source: FeedbackSource; summary: string; detail?: string; evidenceUri?: string; reporter?: string; affectedVersion?: string }
  ): OnlineState {
    const current = this.currentRelease(projectId);
    if (!current) throw new Error("只有存在已核对发布版本的项目可以导入线上反馈。");
    const summary = input.summary.trim();
    if (!summary) throw new Error("反馈摘要不能为空。");
    if (!["store", "community", "defect", "creator", "telemetry", "player_note"].includes(input.source)) throw new Error("未知反馈来源。");
    const fingerprint = stableHash({
      source: input.source,
      summary,
      detail: input.detail?.trim() ?? "",
      reporter: input.reporter?.trim() ?? ""
    });
    const existing = this.database.db.prepare("SELECT id FROM online_feedback WHERE project_id = ? AND fingerprint = ?").get(projectId, fingerprint);
    if (existing) return this.stateFor(projectId);
    const id = `feedback_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO online_feedback(
           id,project_id,release_id,source,summary,detail,evidence_uri,reporter,affected_version,fingerprint,status,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?, 'new', ?, ?)`
      )
      .run(id, projectId, current.id, input.source, summary, input.detail?.trim() ?? "", input.evidenceUri?.trim() ?? "", input.reporter?.trim() ?? "", input.affectedVersion?.trim() || current.version, fingerprint, now, now);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Worker AI", "online.feedback.add", id, { source: input.source, summary, affectedVersion: current.version }, now);
    return this.stateFor(projectId);
  }

  importFeedbackInbox(projectId: string): { state: OnlineState; imported: number; skipped: number } {
    const project = this.graph.getProject(projectId);
    if (!project.workspacePath) throw new Error("项目尚未配置工作目录。");
    const inbox = path.join(project.workspacePath, "feedback", "inbox.json");
    if (!existsSync(inbox)) return { state: this.stateFor(projectId), imported: 0, skipped: 0 };
    const parsed = JSON.parse(readFileSync(inbox, "utf8")) as unknown;
    if (!Array.isArray(parsed)) throw new Error("feedback/inbox.json 必须是数组。");
    const before = this.feedback(projectId).length;
    let processed = 0;
    for (const item of parsed.slice(0, 200)) {
      if (!item || typeof item !== "object") continue;
      const raw = item as Record<string, unknown>;
      if (typeof raw.summary !== "string" || typeof raw.source !== "string") continue;
      this.addFeedback(projectId, {
        source: raw.source as FeedbackSource,
        summary: raw.summary,
        detail: typeof raw.detail === "string" ? raw.detail : "",
        evidenceUri: typeof raw.evidenceUri === "string" ? raw.evidenceUri : "",
        reporter: typeof raw.reporter === "string" ? raw.reporter : "",
        affectedVersion: typeof raw.affectedVersion === "string" ? raw.affectedVersion : ""
      });
      processed += 1;
    }
    const after = this.feedback(projectId).length;
    return { state: this.stateFor(projectId), imported: after - before, skipped: Math.max(0, processed - (after - before)) };
  }

  async syncExternalFeedback(projectId: string): Promise<{ state: OnlineState; imported: number; skipped: number; received: number }> {
    const current = this.currentRelease(projectId);
    if (!current) throw new Error("只有存在已核对发布版本的项目可以拉取外部反馈。");
    const config = connectorConfiguration();
    if (!config) throw new Error("外部反馈连接器未配置或配置无效：需要 FOUNDRY_FEEDBACK_URL 与 FOUNDRY_FEEDBACK_TOKEN。");
    let response: Response;
    try {
      response = await fetch(config.endpoint, {
        method: "GET",
        redirect: "error",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${config.token}`,
          "user-agent": "GameFoundry-FeedbackConnector/1"
        },
        signal: AbortSignal.timeout(20_000)
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      throw new Error(`外部反馈连接请求失败（${name}）；未自动重试，token 未写入日志。`);
    }
    if (!response.ok) throw new Error(`外部反馈连接器返回 HTTP ${response.status}；token 未写入日志。`);
    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length > 2 * 1024 * 1024) throw new Error("外部反馈响应超过 2 MiB 上限。");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new Error("外部反馈响应不是有效 JSON。");
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items)
        ? (parsed as { items: unknown[] }).items
        : null;
    if (!items) throw new Error("外部反馈响应必须是数组或 { items: [] }。");
    const before = this.feedback(projectId).length;
    let processed = 0;
    for (const item of items.slice(0, 200)) {
      if (!item || typeof item !== "object") continue;
      const rawItem = item as Record<string, unknown>;
      if (typeof rawItem.summary !== "string" || !rawItem.summary.trim()) continue;
      const source = typeof rawItem.source === "string" && FEEDBACK_SOURCES.includes(rawItem.source as FeedbackSource)
        ? (rawItem.source as FeedbackSource)
        : config.source;
      this.addFeedback(projectId, {
        source,
        summary: rawItem.summary,
        detail: typeof rawItem.detail === "string" ? rawItem.detail : "",
        evidenceUri: typeof rawItem.evidenceUri === "string" ? rawItem.evidenceUri : "",
        reporter: typeof rawItem.reporter === "string" ? rawItem.reporter : "",
        affectedVersion: typeof rawItem.affectedVersion === "string" ? rawItem.affectedVersion : ""
      });
      processed += 1;
    }
    const after = this.feedback(projectId).length;
    const imported = after - before;
    const safeEndpoint = `${new URL(config.endpoint).origin}${new URL(config.endpoint).pathname}`;
    this.graph.appendAudit(
      projectId,
      this.graph.getProject(projectId).revision,
      "Worker AI",
      "online.feedback.sync_external",
      safeEndpoint,
      { received: items.length, processed, imported, skipped: Math.max(0, processed - imported) },
      nowIso()
    );
    return { state: this.stateFor(projectId), imported, skipped: Math.max(0, processed - imported), received: items.length };
  }

  triageFeedback(
    projectId: string,
    feedbackId: string,
    input: { decision: FeedbackDecision; category: FeedbackCategory; severity: "S1" | "S2" | "S3" | "S4"; note?: string }
  ): OnlineState {
    const feedback = this.feedback(projectId).find((item) => item.id === feedbackId);
    if (!feedback) throw new Error("未知反馈。");
    const note = input.note?.trim() ?? "";
    if (input.decision === "needs_evidence" && !note) throw new Error("要求补证据时必须写明缺少什么。");
    const now = nowIso();
    this.database.db
      .prepare("UPDATE online_feedback SET status = ?, category = ?, severity = ?, triage_note = ?, updated_at = ? WHERE project_id = ? AND id = ?")
      .run(input.decision, input.category, input.severity, note, now, projectId, feedbackId);
    if (input.decision === "accepted") {
      const iterationId = `online_iter_${randomUUID().slice(0, 10)}`;
      const problem = `反馈“${feedback.summary}”是否能转化为一个可证伪问题：在不破坏现有玩家行为的前提下，下一轮验证是否能让预设负面行为减少？${note ? ` 约束：${note}` : ""}`;
      this.database.db
        .prepare("INSERT INTO online_feedback_iterations(id,project_id,feedback_id,problem_statement,status,created_at,updated_at) VALUES (?,?,?,?, 'proposed', ?, ?)")
        .run(iterationId, projectId, feedbackId, problem, now, now);
    }
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Verifier AI", "online.feedback.triage", feedbackId, { ...input, note }, now);
    return this.stateFor(projectId);
  }

  createIncident(projectId: string, input: { title: string; triggerType: IncidentTrigger; severity: "S1" | "S2"; evidence?: string }): OnlineState {
    const current = this.currentRelease(projectId);
    if (!current) throw new Error("没有已发布版本。");
    const title = input.title.trim();
    if (!title || !EMERGENCY_TRIGGERS.includes(input.triggerType)) throw new Error("事件标题或触发类型无效。");
    const id = `incident_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.db
      .prepare("INSERT INTO online_incidents(id,project_id,release_id,title,trigger_type,severity,status,evidence,mitigation_note,created_at,updated_at) VALUES (?,?,?,?,?,?, 'open', ?, '', ?, ?)")
      .run(id, projectId, current.id, title, input.triggerType, input.severity, input.evidence?.trim() ?? "", now, now);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Worker AI", "online.incident.create", id, { ...input, releaseId: current.id }, now);
    return this.stateFor(projectId);
  }

  async mitigateIncident(projectId: string, incidentId: string): Promise<OnlineState> {
    const incident = this.incidents(projectId).find((item) => item.id === incidentId);
    const current = this.currentRelease(projectId);
    if (!incident || !current || incident.releaseId !== current.id) throw new Error("事件不属于当前已发布版本。");
    if (!["open", "needs_user"].includes(incident.status)) return this.stateFor(projectId);
    const now = nowIso();
    try {
      const rolled = await this.release.rollback(projectId, current.id);
      const verified = rolled.releases.find((item) => item.status === "published" && item.id !== current.id);
      if (!verified) throw new Error("回退后未找到已核对频道版本。");
      this.database.db
        .prepare("UPDATE online_incidents SET status = 'rolled_back', mitigation_note = ?, updated_at = ? WHERE project_id = ? AND id = ?")
        .run(`自动止损：已回退到 ${verified.version} 并核对频道。`, now, projectId, incidentId);
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.incident.rollback", incidentId, { from: current.version, to: verified.version }, now);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.database.db
        .prepare("UPDATE online_incidents SET status = 'needs_user', mitigation_note = ?, updated_at = ? WHERE project_id = ? AND id = ?")
        .run(`无法自动回退：${message}`, now, projectId, incidentId);
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.incident.needs_user", incidentId, { error: message }, now);
    }
    return this.stateFor(projectId);
  }

  proposeHotfix(projectId: string, incidentId: string, title: string, scope: string[]): OnlineState {
    const incident = this.incidents(projectId).find((item) => item.id === incidentId);
    const current = this.currentRelease(projectId);
    if (!incident || !current || incident.releaseId !== current.id) throw new Error("事件不属于当前已发布版本。");
    const autoScope = AUTO_HOTFIX_SCOPE[incident.triggerType];
    const allowlist = current.approval?.scope.hotfixAllowlist ?? [];
    if (!autoScope || !allowlist.includes(autoScope)) throw new Error("该事件不在自动热修允许清单内，只能人工决策或止损回退。");
    const cleanTitle = title.trim();
    const cleanScope = scope.map((item) => item.trim()).filter(Boolean);
    if (!cleanTitle || !cleanScope.length) throw new Error("窄热修必须写明标题与范围。");
    if (cleanScope.some((item) => item !== autoScope)) throw new Error(`本次只允许范围：“${autoScope}”，不得扩权。`);
    const id = `hotfix_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.db
      .prepare("INSERT INTO online_hotfixes(id,project_id,incident_id,base_release_id,title,scope_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?, 'proposed', ?, ?)")
      .run(id, projectId, incidentId, current.id, cleanTitle, JSON.stringify(cleanScope), now, now);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.hotfix.propose", id, { incidentId, scope: cleanScope }, now);
    return this.stateFor(projectId);
  }

  async executeHotfix(projectId: string, hotfixId: string): Promise<OnlineState> {
    const hotfix = this.hotfixes(projectId).find((item) => item.id === hotfixId);
    const incident = hotfix ? this.incidents(projectId).find((item) => item.id === hotfix.incidentId) : null;
    const current = this.currentRelease(projectId);
    if (!hotfix || !incident) throw new Error("未知窄热修或事件。");
    if (!current || current.id !== hotfix.baseReleaseId) throw new Error("线上版本已变化，旧热修候选失效。");
    const autoScope = AUTO_HOTFIX_SCOPE[incident.triggerType];
    const allowlist = current.approval?.scope.hotfixAllowlist ?? [];
    if (!autoScope || !allowlist.includes(autoScope) || hotfix.scope.some((item) => item !== autoScope)) throw new Error("热修超出窄允许清单。");
    const now = nowIso();
    const patchNumber = this.hotfixes(projectId).filter((item) => item.status === "patched").length + 1;
    const patchVersion = `${current.version}-hotfix.${patchNumber}`;
    try {
      let state = this.release.startRelease(projectId, patchVersion);
      const candidate = state.activeRelease!;
      state = await this.release.exportCandidate(projectId, candidate.id);
      if (state.activeRelease?.status !== "exported") {
        const error = state.activeRelease?.notes || "热修包未通过导出验证。";
        this.database.db.prepare("UPDATE online_hotfixes SET status = 'failed', result_note = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(error, now, projectId, hotfixId);
        return this.stateFor(projectId);
      }
      this.release.decideGo(projectId, candidate.id, "go", `G6 窄热修自动授权：${autoScope}`, {
        actor: "Director AI",
        approvalEvidence: `hotfix:${hotfixId}`
      });
      state = await this.release.publish(projectId, candidate.id);
      if (state.activeRelease?.status !== "published") {
        const error = state.activeRelease?.notes || "热修发布未核对成功。";
        this.database.db.prepare("UPDATE online_hotfixes SET status = 'failed', result_note = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(error, now, projectId, hotfixId);
        return this.stateFor(projectId);
      }
      this.database.transaction(() => {
        this.database.db.prepare("UPDATE online_hotfixes SET status = 'patched', patch_release_id = ?, result_note = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(candidate.id, `已发布 ${patchVersion} 并核对频道。`, now, projectId, hotfixId);
        this.database.db.prepare("UPDATE online_incidents SET status = 'resolved', mitigation_note = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(`窄热修 ${patchVersion} 已发布并验证。`, now, projectId, incident.id);
        this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.hotfix.published", hotfixId, { patchVersion, patchReleaseId: candidate.id, incidentId: incident.id }, now);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.database.db.prepare("UPDATE online_hotfixes SET status = 'failed', result_note = ?, updated_at = ? WHERE project_id = ? AND id = ?").run(message, now, projectId, hotfixId);
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.hotfix.failed", hotfixId, { error: message }, now);
    }
    return this.stateFor(projectId);
  }

  startObservation(projectId: string, input: { windowHours?: number; summary?: string } = {}): OnlineState {
    const current = this.currentRelease(projectId);
    if (!current) throw new Error("没有已核对发布版本。");
    const hours = Math.max(1, Math.min(720, Math.trunc(input.windowHours ?? 24)));
    const latest = this.observations(projectId).find((item) => item.releaseId === current.id);
    if (latest && latest.status === "watching") return this.stateFor(projectId);
    const now = new Date();
    const id = `observe_${randomUUID().slice(0, 10)}`;
    this.database.db
      .prepare("INSERT INTO release_observations(id,project_id,release_id,status,window_hours,summary,started_at,ends_at) VALUES (?,?,?, 'watching', ?,?,?,?)")
      .run(id, projectId, current.id, hours, input.summary?.trim() ?? "", now.toISOString(), new Date(now.getTime() + hours * 3600_000).toISOString());
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.observation.start", id, { releaseId: current.id, hours }, now.toISOString());
    return this.stateFor(projectId);
  }

  closeObservation(projectId: string, observationId: string, outcome: "passed" | "rollback_recommended", summary: string): OnlineState {
    const observation = this.observations(projectId).find((item) => item.id === observationId);
    const current = this.currentRelease(projectId);
    if (!observation || observation.status !== "watching" || !current || observation.releaseId !== current.id) throw new Error("观察窗口不属于当前已发布版本或已关闭。");
    const cleanSummary = summary.trim();
    if (!cleanSummary) throw new Error("关闭观察窗口必须写明新错误、回响与支持边界。");
    if (outcome === "passed") {
      const unresolved = this.incidents(projectId).filter((item) => item.releaseId === current.id && ["open", "needs_user"].includes(item.status));
      if (unresolved.length) throw new Error(`仍有未处置关键事件，不能通过观察窗口：${unresolved.map((item) => item.title).join("、")}`);
    }
    const now = nowIso();
    this.database.db.prepare("UPDATE release_observations SET status = ?, summary = ?, closed_at = ?, outcome = ? WHERE project_id = ? AND id = ?").run(outcome, cleanSummary, now, outcome, projectId, observationId);
    if (outcome === "passed") {
      const subject = this.graph.getNodes(projectId).find((node) => node.status === "active" && node.id === "mechanic:beta")?.id ?? this.graph.getNodes(projectId).find((node) => node.status === "active")?.id;
      if (subject) {
        this.evidence.attach(projectId, {
          id: `ev:observation:${observationId}`,
          graphRevision: this.graph.getProject(projectId).revision,
          kind: "technical",
          status: "passed",
          subjectIds: [subject],
          dependencyIds: [],
          environmentDigest: stableHash({ releaseId: current.id, version: current.version, windowHours: observation.windowHours }),
          artifactUri: `foundry://observations/${observationId}.json`,
          artifactSha256: stableHash({ observationId, summary: cleanSummary, currentRelease: current.packageSha256 }),
          report: { summary: `观察窗口通过：${cleanSummary}`, releaseId: current.id, version: current.version, outcome }
        });
      }
    }
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "online.observation.close", observationId, { outcome, summary: cleanSummary }, now);
    return this.stateFor(projectId);
  }
}
