import { useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  CircleAlert,
  Clock3,
  Inbox,
  MessageSquareText,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wrench
} from "lucide-react";

export type OnlineFeedback = {
  id: string;
  source: string;
  summary: string;
  detail: string;
  reporter: string;
  affectedVersion: string;
  status: "new" | "triaged" | "accepted" | "deferred" | "rejected" | "needs_evidence";
  category: string | null;
  severity: string | null;
  triageNote: string;
};
export type OnlineState = {
  tracked: boolean;
  currentRelease: { id: string; version: string; packageSha256: string | null; publishedAt: string | null } | null;
  published: boolean;
  feedback: OnlineFeedback[];
  iterations: Array<{ id: string; feedbackId: string; problemStatement: string; status: string }>;
  incidents: Array<{ id: string; releaseId: string; title: string; triggerType: string; severity: string; status: string; evidence: string; mitigationNote: string }>;
  hotfixes: Array<{ id: string; incidentId: string; title: string; scope: string[]; status: string; patchReleaseId: string | null; resultNote: string }>;
  observations: Array<{ id: string; releaseId: string; status: string; windowHours: number; summary: string; startedAt: string; endsAt: string; outcome: string | null }>;
  observationVerified: boolean;
  blockers: string[];
  connector: { configured: boolean; endpoint: string | null; source: string; detail: string };
};
type Gate = { gate: string; status: string; blockers: Array<{ code: string; title: string; message: string }> };
type Props = {
  projectId: string;
  isSample: boolean;
  online: OnlineState;
  gates: Gate[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  sendToDirector: (prompt: string) => void;
};

const triggerLabels: Record<string, string> = {
  crash: "启动／运行崩溃",
  data_loss: "数据丢失／损坏",
  security: "安全事件",
  privacy: "隐私问题",
  payment_error: "付费错误",
  player_harm: "玩家伤害"
};
const autoHotfixScope: Record<string, string | null> = {
  crash: "阻断启动/崩溃修复",
  data_loss: "数据损坏修复",
  security: null,
  privacy: null,
  payment_error: null,
  player_harm: null
};

export function OnlineRoom({ projectId, isSample, online, gates, api, refresh, setBusy, setError, sendToDirector }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [feedbackSource, setFeedbackSource] = useState("community");
  const [feedbackSummary, setFeedbackSummary] = useState("");
  const [feedbackDetail, setFeedbackDetail] = useState("");
  const [feedbackReporter, setFeedbackReporter] = useState("");
  const [triageDrafts, setTriageDrafts] = useState<Record<string, { category: string; severity: string; note: string }>>({});
  const [incidentTitle, setIncidentTitle] = useState("");
  const [incidentTrigger, setIncidentTrigger] = useState("crash");
  const [incidentEvidence, setIncidentEvidence] = useState("");
  const [observationHours, setObservationHours] = useState("24");
  const [observationSummary, setObservationSummary] = useState("");
  const current = online.currentRelease;
  const currentObservation = current ? online.observations.find((item) => item.releaseId === current.id) : null;
  const g6 = gates.find((gate) => gate.gate === "G6");
  const dockTitle = g6?.status === "passed" ? "线上迭代闭环已通过" : current ? "G6 仍在收集线上证据" : "等待 G5 发布与频道核对";
  const dockSummary =
    g6?.status === "passed"
      ? "已发布版本、观察窗口、事件止损与下一动作形成闭环。"
      : g6?.blockers.length
        ? `${g6.blockers.length} 项阻塞 · ${g6.blockers[0].title}：${g6.blockers[0].message}`
        : current
          ? "观察、反馈分诊与关键事件止损均在线进行；新内容与价值判断仍回到人。"
          : online.blockers[0] ?? "先完成发布与频道回读，Online Room 才有可观察对象。";

  async function act(path: string, init: RequestInit, success: string) {
    setBusy(true);
    setWorking(true);
    setError(null);
    setMessage(null);
    try {
      await api(path, init);
      await refresh(projectId);
      setMessage(success);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : String(actionError));
    } finally {
      setWorking(false);
      setBusy(false);
    }
  }

  async function addFeedback() {
    if (!feedbackSummary.trim()) return;
    await act("/api/online/feedback", { method: "POST", body: JSON.stringify({ projectId, source: feedbackSource, summary: feedbackSummary, detail: feedbackDetail, reporter: feedbackReporter, affectedVersion: current?.version }) }, "反馈已进入分诊队列。");
    setFeedbackSummary("");
    setFeedbackDetail("");
    setFeedbackReporter("");
  }

  async function importInbox() {
    const result = await api<{ imported: number; skipped: number }>("/api/online/feedback/import", { method: "POST", body: JSON.stringify({ projectId }) }).catch((error) => {
      setError(error instanceof Error ? error.message : String(error));
      return null;
    });
    if (result) {
      await refresh(projectId);
      setMessage(`反馈收件箱导入完成：新增 ${result.imported}，去重 ${result.skipped}。`);
    }
  }

  async function syncExternalFeedback() {
    const result = await api<{ imported: number; skipped: number; received: number }>("/api/online/feedback/sync-external", {
      method: "POST",
      body: JSON.stringify({ projectId })
    }).catch((error) => {
      setError(error instanceof Error ? error.message : String(error));
      return null;
    });
    if (result) {
      await refresh(projectId);
      setMessage(`外部反馈拉取完成：收到 ${result.received}，新增 ${result.imported}，去重/跳过 ${result.skipped}。`);
    }
  }

  async function triage(feedback: OnlineFeedback, decision: "accepted" | "deferred" | "rejected" | "needs_evidence") {
    const draft = triageDrafts[feedback.id] ?? { category: feedback.category ?? "defect", severity: feedback.severity ?? "S3", note: feedback.triageNote };
    await act("/api/online/feedback/triage", { method: "POST", body: JSON.stringify({ projectId, feedbackId: feedback.id, decision, ...draft }) }, decision === "accepted" ? "反馈已接受并转成可证伪问题。" : "反馈分诊决定已记录。");
  }

  async function addIncident() {
    if (!incidentTitle.trim()) return;
    await act("/api/online/incidents", { method: "POST", body: JSON.stringify({ projectId, title: incidentTitle, triggerType: incidentTrigger, severity: "S1", evidence: incidentEvidence }) }, "关键线上事件已登记。");
    setIncidentTitle("");
    setIncidentEvidence("");
  }

  async function mitigate(incidentId: string) {
    await act("/api/online/incidents/mitigate", { method: "POST", body: JSON.stringify({ projectId, incidentId }) }, "已尝试自动止损并核对频道结果。");
  }

  async function proposeHotfix(incident: OnlineState["incidents"][number]) {
    const scope = autoHotfixScope[incident.triggerType];
    if (!scope) return;
    await act("/api/online/hotfixes", { method: "POST", body: JSON.stringify({ projectId, incidentId: incident.id, title: `窄热修：${incident.title}`, scope: [scope] }) }, "窄热修已登记，尚未执行或发布。");
  }

  async function executeHotfix(hotfixId: string) {
    await act("/api/online/hotfixes/execute", { method: "POST", body: JSON.stringify({ projectId, hotfixId }) }, "窄热修已走导出、验证、发布与频道核对。");
  }

  async function startObservation() {
    await act("/api/online/observations/start", { method: "POST", body: JSON.stringify({ projectId, windowHours: Number(observationHours), summary: observationSummary }) }, "发布后观察窗口已启动。");
    setObservationSummary("");
  }

  async function closeObservation(observationId: string, outcome: "passed" | "rollback_recommended") {
    await act("/api/online/observations/close", { method: "POST", body: JSON.stringify({ projectId, observationId, outcome, summary: observationSummary }) }, outcome === "passed" ? "观察窗口通过并写入线上证据。" : "观察窗口建议回退；请对未处置事件执行止损。");
    setObservationSummary("");
  }

  return (
    <div className="wide-view online-view room-workbench">
      <section className="panel online-shell room-shell">
        <div className="online-head">
          <div><small>G6 · LIVE FEEDBACK &amp; ITERATION</small><h2>Online Room</h2><p>线上反馈先成为可证伪问题，再决定接受、暂缓、拒绝或补证据。S1/S2 事件优先自动回退止损；只有批准清单内的阻断与数据损坏可以走窄热修，新内容、价格和价值立场必须回到人。</p></div>
          <span className={`online-status ${online.observationVerified ? "passed" : current ? "active" : "blocked"}`}>{online.observationVerified ? "观察窗口已通过" : current ? `线上版本 ${current.version}` : "尚无已核对发布"}</span>
        </div>
        {isSample && <div className="online-note"><CircleAlert size={16} />示例项目只读。</div>}
        {message && <div className="online-message"><Check size={15} />{message}</div>}
        <div className="room-scroll">
        {!current && <div className="online-start-card"><ShieldAlert size={26} /><div><h3>先完成 G5 发布与频道核对</h3><p>{online.blockers.join(" ")}</p></div></div>}

        {current && (
          <>
            <div className="online-anchor"><Activity size={18} /><div><small>CURRENT LIVE RELEASE</small><strong>{current.version}</strong><span>{current.packageSha256}</span></div><span>{current.publishedAt ? new Date(current.publishedAt).toLocaleString("zh-CN") : ""}</span></div>

            <section className="online-section online-observation">
              <div className="online-section-title"><div><Clock3 size={18} /><strong>01 · 发布后观察窗口</strong><small>{currentObservation ? currentObservation.status : "尚未启动"}</small></div></div>
              {(!currentObservation || currentObservation.status !== "watching") && currentObservation?.status !== "passed" && <div className="online-inline"><input aria-label="观察窗口小时" type="number" min={1} max={720} value={observationHours} onChange={(event) => setObservationHours(event.target.value)} /><input aria-label="观察窗口说明" value={observationSummary} onChange={(event) => setObservationSummary(event.target.value)} placeholder="观察范围，例如启动、核心路径、错误与回退" /><button disabled={working} onClick={() => void startObservation()}><Clock3 size={14} />启动观察窗口</button></div>}
              {currentObservation?.status === "watching" && <div className="online-observe-watch"><div><strong>{currentObservation.windowHours} 小时观察进行中</strong><small>开始 {new Date(currentObservation.startedAt).toLocaleString("zh-CN")} · 计划结束 {new Date(currentObservation.endsAt).toLocaleString("zh-CN")}</small></div><textarea aria-label="观察关闭结论" rows={2} value={observationSummary} onChange={(event) => setObservationSummary(event.target.value)} placeholder="写新错误对比、受影响区域、残余问题与回退决定" /><div><button className="ok" disabled={working || !observationSummary.trim()} onClick={() => void closeObservation(currentObservation.id, "passed")}><Check size={14} />观察通过</button><button className="bad" disabled={working || !observationSummary.trim()} onClick={() => void closeObservation(currentObservation.id, "rollback_recommended")}><RotateCcw size={14} />建议回退</button></div></div>}
              {currentObservation?.status === "passed" && <div className="online-success"><Check size={16} /><span>{currentObservation.summary}</span></div>}
              {currentObservation?.status === "rollback_recommended" && <div className="online-danger"><CircleAlert size={16} /><span>{currentObservation.summary}</span></div>}
            </section>

            <div className="online-two-columns">
              <section className="online-section">
                <div className="online-section-title"><div><MessageSquareText size={18} /><strong>02 · 反馈收件与分诊</strong><small>{online.feedback.length} 条</small></div><div className="online-feedback-actions"><button className="online-import" disabled={working} onClick={() => void importInbox()}><Inbox size={14} />导入 feedback/inbox.json</button><button className="online-import" disabled={working || !online.connector.configured} title={online.connector.detail} onClick={() => void syncExternalFeedback()}><Inbox size={14} />{online.connector.configured ? "拉取外部反馈" : "外部反馈未配置"}</button></div></div>
                <small className="online-connector-note">{online.connector.detail}</small>
                <div className="online-feedback-form"><select aria-label="反馈来源" value={feedbackSource} onChange={(event) => setFeedbackSource(event.target.value)}><option value="community">社区</option><option value="store">商店</option><option value="defect">缺陷入口</option><option value="creator">创作者</option><option value="telemetry">遥测（已告知）</option><option value="player_note">玩家描述</option></select><input aria-label="反馈摘要" value={feedbackSummary} onChange={(event) => setFeedbackSummary(event.target.value)} placeholder="只写会影响下一决定的事实" /><input aria-label="反馈细节" value={feedbackDetail} onChange={(event) => setFeedbackDetail(event.target.value)} placeholder="复现、原话或证据位置" /><input aria-label="反馈来源标识" value={feedbackReporter} onChange={(event) => setFeedbackReporter(event.target.value)} placeholder="匿名标识（可选）" /><button disabled={working || !feedbackSummary.trim()} onClick={() => void addFeedback()}>登记反馈</button></div>
                <div className="online-feedback-list">
                  {online.feedback.length ? online.feedback.slice(0, 20).map((feedback) => {
                    const draft = triageDrafts[feedback.id] ?? { category: feedback.category ?? "defect", severity: feedback.severity ?? "S3", note: feedback.triageNote };
                    return <article key={feedback.id}><div><span>{feedback.source}</span><strong>{feedback.summary}</strong><em>{feedback.status}</em></div><p>{feedback.detail || feedback.triageNote || "没有更多细节"}</p>{(feedback.status === "new" || feedback.status === "triaged" || feedback.status === "needs_evidence") && <div className="online-triage"><select aria-label="反馈类别" value={draft.category} onChange={(event) => setTriageDrafts({ ...triageDrafts, [feedback.id]: { ...draft, category: event.target.value } })}><option value="defect">缺陷</option><option value="feature_request">新功能／内容</option><option value="balance">平衡／体验</option><option value="narrative">叙事</option><option value="performance">性能</option><option value="other">其他</option></select><select aria-label="反馈严重度" value={draft.severity} onChange={(event) => setTriageDrafts({ ...triageDrafts, [feedback.id]: { ...draft, severity: event.target.value } })}><option>S1</option><option>S2</option><option>S3</option><option>S4</option></select><input aria-label="分诊说明" value={draft.note} onChange={(event) => setTriageDrafts({ ...triageDrafts, [feedback.id]: { ...draft, note: event.target.value } })} placeholder="理由、约束或缺少的证据" /><div><button disabled={working} onClick={() => void triage(feedback, "accepted")}>接受转问题</button><button disabled={working} onClick={() => void triage(feedback, "deferred")}>暂缓</button><button disabled={working} onClick={() => void triage(feedback, "rejected")}>拒绝</button><button disabled={working} onClick={() => void triage(feedback, "needs_evidence")}>补证据</button></div></div>}</article>;
                  }) : <p className="online-empty">没有反馈。可手动登记，或把 JSON 放入项目的 feedback/inbox.json 后导入。</p>}
                </div>
                {online.iterations.length > 0 && <div className="online-iterations"><strong>已生成的可证伪问题</strong>{online.iterations.map((iteration) => <article key={iteration.id}><p>{iteration.problemStatement}</p><button onClick={() => sendToDirector(iteration.problemStatement)}><Sparkles size={14} />送入 Director Studio</button></article>)}</div>}
              </section>

              <section className="online-section">
                <div className="online-section-title"><div><ShieldAlert size={18} /><strong>03 · 关键事件、止损与窄热修</strong><small>{online.incidents.length} 个事件</small></div></div>
                <div className="online-incident-form"><input aria-label="事件标题" value={incidentTitle} onChange={(event) => setIncidentTitle(event.target.value)} placeholder="例如：启动后崩溃并丢档" /><select aria-label="事件类型" value={incidentTrigger} onChange={(event) => setIncidentTrigger(event.target.value)}>{Object.entries(triggerLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><input aria-label="事件证据" value={incidentEvidence} onChange={(event) => setIncidentEvidence(event.target.value)} placeholder="证据、频率或来源" /><button disabled={working || !incidentTitle.trim()} onClick={() => void addIncident()}>登记 S1 事件</button></div>
                <div className="online-incident-list">
                  {online.incidents.length ? online.incidents.map((incident) => {
                    const fix = online.hotfixes.find((item) => item.incidentId === incident.id);
                    const canHotfix = Boolean(autoHotfixScope[incident.triggerType]);
                    return <article key={incident.id} className={`status-${incident.status}`}><div><b>{incident.severity}</b><strong>{incident.title}</strong><span>{incident.status}</span></div><p>{triggerLabels[incident.triggerType]} · {incident.evidence || incident.mitigationNote || "尚无补充"}</p>{["open", "needs_user"].includes(incident.status) && <div className="online-incident-actions"><button disabled={working} onClick={() => void mitigate(incident.id)}><RotateCcw size={14} />自动止损／回退</button>{canHotfix && !fix && <button disabled={working} onClick={() => void proposeHotfix(incident)}><Wrench size={14} />生成窄热修</button>}</div>}{fix && <div className="online-hotfix-line"><span>{fix.status === "patched" ? "热修已发布并核对" : fix.status === "failed" ? "热修受阻" : "窄热修候选"}</span><code>{fix.scope.join(" / ")}</code>{fix.status === "proposed" && <button disabled={working} onClick={() => void executeHotfix(fix.id)}><ArrowRight size={14} />执行热修</button>}{fix.resultNote && <small>{fix.resultNote}</small>}</div>}</article>;
                  }) : <p className="online-empty">没有关键事件。数据丢失、安全、隐私、付费错误、玩家伤害与崩溃才会进入自动止损分轨。</p>}
                </div>
              </section>
            </div>

            <section className="online-gate-card"><div><small>G6 GATE</small><h3>{g6?.status === "passed" ? "线上迭代闭环已通过" : "G6 仍被阻塞"}</h3>{g6?.status !== "passed" && g6?.blockers.length ? <ul>{g6.blockers.map((item) => <li key={item.code}><CircleAlert size={14} /><span><b>{item.title}</b>{item.message}</span></li>)}</ul> : <p>已发布版本、观察窗口、事件止损与下一动作形成闭环。</p>}</div></section>
          </>
        )}
        </div>
        <div className="room-command-dock">
          <div className="room-dock-copy">
            <small>G6 GATE · LIVE LOOP</small>
            <strong>{dockTitle}</strong>
            <span>{dockSummary}</span>
          </div>
          <div className="room-dock-actions">
            {g6?.status === "passed" ? <span className="room-dock-state done"><Check size={14} />闭环已通过</span> : currentObservation?.status === "watching" ? <span className="room-dock-state waiting"><Clock3 size={14} />观察窗口进行中</span> : <span className="room-dock-state waiting">等待线上证据</span>}
          </div>
        </div>
      </section>
    </div>
  );
}
