import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, CircleAlert, Clock3, FileText, Landmark, Loader2, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { AgentWorkspace, MandateDraftCard, type AgentApi, type AgentProviderInfo } from "./AgentWorkspace";
import "./agent-workspace.css";

type Props = {
  projectId: string;
  projectName: string;
  state: any;
  api: AgentApi;
  refresh: (projectId?: string | null) => Promise<void>;
  onOpenResearchEvidence: () => void;
};

const RECOMMENDATION_LABEL: Record<string, string> = {
  conditional_continue: "附条件继续",
  narrow_scope: "缩范围后继续",
  validate_first: "先做最便宜验证再决定",
  pivot: "转方向",
  pause: "暂停",
  stop: "停止"
};

function money(cents: number | null | undefined, currency = "CNY"): string {
  if (cents === null || cents === undefined) return "未知";
  const amount = cents / 100;
  const symbol = currency === "USD" ? "$" : currency === "CNY" || currency === "RMB" ? "¥" : "";
  return `${symbol}${amount.toFixed(amount % 1 === 0 ? 0 : 2)}${symbol ? "" : ` ${currency}`}`;
}

function dateShort(value: string | null | undefined): string {
  if (!value) return "未设定";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function trancheSummary(tranche: any): string {
  const hours = tranche?.hours === null || tranche?.hours === undefined ? "工时未知" : `${tranche.hours} 小时`;
  const cash = tranche?.cashCents === null || tranche?.cashCents === undefined ? "" : ` · 现金 ≤ ${money(tranche.cashCents)}`;
  const ai = tranche?.aiBudgetCents === null || tranche?.aiBudgetCents === undefined ? "" : ` · AI ≤ ${money(tranche.aiBudgetCents)}`;
  const deadline = tranche?.deadline ? ` · 至 ${dateShort(tranche.deadline)}` : "";
  return `${hours}${cash}${ai}${deadline}`;
}

function BoardMemoCard({ projectId, review, api, onDecided }: { projectId: string; review: any; api: AgentApi; onDecided: (board: any) => Promise<void> | void }) {
  const memo = review.memo;
  const recommended = useMemo(() => (memo?.options ?? []).find((item: any) => item.recommended) ?? memo?.options?.[0], [memo]);
  const [selectedId, setSelectedId] = useState<string>(recommended?.id ?? "A");
  const [overrideReason, setOverrideReason] = useState("");
  const [conditions, setConditions] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const selected = (memo?.options ?? []).find((item: any) => item.id === selectedId) ?? recommended;
  const isOverride = Boolean(selected && recommended && selected.id !== recommended.id);
  if (!memo || !selected) return null;
  const confidenceLabel = memo.confidence === "high" ? "高置信" : memo.confidence === "medium" ? "中等置信" : "低置信";

  async function decide() {
    if (isOverride && !overrideReason.trim()) {
      setError("覆盖 Board 建议时必须写明理由。");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await api<{ board: any }>(`/api/board/reviews/${encodeURIComponent(review.id)}/decide`, {
        method: "POST",
        body: JSON.stringify({
          projectId,
          optionId: selected.id,
          conditions: conditions.trim(),
          overrideReason: overrideReason.trim()
        })
      });
      await onDecided(result.board);
    } catch (decideError) {
      setError(decideError instanceof Error ? decideError.message : String(decideError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="board-memo-card" aria-label="BoardMemo">
      <header className="board-memo-head">
        <div>
          <small>BOARD MEMO · {String(memo.triggerLabel ?? review.triggerType)} · 截至 r{review.asOfRevision}</small>
          <h3>建议：{memo.recommendationLabel ?? RECOMMENDATION_LABEL[memo.recommendation] ?? memo.recommendation}</h3>
          <p>{memo.request}</p>
        </div>
        <span className={`board-confidence ${memo.confidence}`}>{confidenceLabel}</span>
      </header>
      {memo.previousReviewCheck && <div className="board-previous-check"><RefreshCw size={13} /><span>{memo.previousReviewCheck}</span></div>}
      <div className="board-evidence-strip">
        {(memo.keyFindings ?? []).slice(0, 3).map((finding: any, index: number) => (
          <div key={index}>
            <small>{finding.basis === "fact" ? "事实" : finding.basis === "inference" ? "推断" : "假设"}{finding.refs?.length ? ` · ${finding.refs.slice(0, 2).join(" / ")}` : ""}</small>
            <p>{finding.statement}</p>
          </div>
        ))}
      </div>
      <div className="board-memo-counter">
        <div><small>最强反证</small><p>{memo.strongestCounterargument}</p></div>
        <div><small>最弱假设</small><p>{memo.weakestAssumption}</p></div>
      </div>
      <div className="board-options" role="group" aria-label="Board 选项">
        {(memo.options ?? []).map((option: any) => (
          <button key={option.id} type="button" className={`board-option ${selectedId === option.id ? "selected" : ""}`} aria-pressed={selectedId === option.id} onClick={() => { setSelectedId(option.id); setError(null); }}>
            <span className="board-option-head"><b>{option.id}</b><strong>{option.label}</strong>{option.recommended && <em>推荐</em>}</span>
            <p>{option.summary}</p>
            <small>{option.costSummary || trancheSummary(option.tranche)}</small>
            <small>风险：{option.risk}</small>
          </button>
        ))}
      </div>
      <div className="board-memo-rules">
        <div><small>KILL · 止损标准</small><ul>{(memo.killCriteria ?? []).slice(0, 3).map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></div>
        <div><small>SCALE · 加码标准</small><ul>{(memo.scaleCriteria ?? []).slice(0, 3).map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></div>
      </div>
      <div className="board-memo-next">
        <span><b>下一证据</b>{memo.nextEvidence}</span>
        <span><b>下次触发</b>{memo.nextReviewTrigger}</span>
        <span><b>拟批资源</b>{trancheSummary(selected.tranche)}</span>
      </div>
      {isOverride && (
        <label className="board-override-field">覆盖建议理由（必填；会保留 Board 异议并在下次复议先复核）
          <textarea aria-label="覆盖建议理由" rows={2} value={overrideReason} onChange={(event) => { setOverrideReason(event.target.value); setError(null); }} placeholder="例如：先用更便宜的验证确认需求，再决定是否追加投入。" />
        </label>
      )}
      <div className="board-condition-row">
        <input aria-label="附加条件" value={conditions} onChange={(event) => setConditions(event.target.value)} placeholder="附加条件（可选），例如：只验证一个最弱假设" />
        <button type="button" className="agent-link-button" onClick={() => setShowDetails((current) => !current)}>{showDetails ? "收起细节" : "查看完整依据"}</button>
      </div>
      {showDetails && <pre className="board-memo-detail">{JSON.stringify({ evidenceDigest: memo.evidenceDigest, resourceDigest: memo.resourceDigest, thesisDraft: memo.thesisDraft }, null, 2).slice(0, 2400)}</pre>}
      {error && <p className="agent-inline-error" role="alert">{error}</p>}
      <div className="board-memo-actions">
        <button type="button" className="agent-primary-button" disabled={submitting} onClick={() => void decide()}><ShieldCheck size={14} />{submitting ? "记录中…" : `确认决定：${selected.label}`}</button>
        <small>确认后记录为你的表决；Board 建议不是自动决定。技术门禁仍独立计算。</small>
      </div>
    </article>
  );
}

function EmptyLine({ children }: { children: React.ReactNode }) {
  return <p className="board-empty-line">{children}</p>;
}

export function BoardRoom({ projectId, projectName, state, api, refresh, onOpenResearchEvidence }: Props) {
  const fallbackBoard = { mandate: null, ledger: null, thesis: null, thesisHistory: [], reviews: [], openReview: null, latestReview: null, decisions: [] };
  const [liveBoard, setLiveBoard] = useState<any>(() => state?.board ?? fallbackBoard);
  const boardRef = useRef<any>(liveBoard);
  const board = liveBoard;
  const research = state?.research ?? { tracked: false, brief: null };
  const [archiveTab, setArchiveTab] = useState<"thesis" | "ledger" | "research" | "history">("thesis");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [editingMandate, setEditingMandate] = useState(false);
  const [hoursInput, setHoursInput] = useState("");
  const [cashInput, setCashInput] = useState("");
  const [ledgerNotice, setLedgerNotice] = useState<string | null>(null);
  const provider: AgentProviderInfo | null = state?.agentProvider ?? null;

  useEffect(() => {
    if (!state?.board) return;
    boardRef.current = state.board;
    setLiveBoard(state.board);
  }, [state?.board, projectId]);

  const pendingReview = board.openReview && ["queued", "running"].includes(board.openReview.status);
  useEffect(() => {
    let cancelled = false;
    let inflight = false;
    const poll = async () => {
      if (inflight || cancelled) return;
      inflight = true;
      try {
        const result = await api<{ board: any }>(`/api/board/state?projectId=${encodeURIComponent(projectId)}`);
        if (cancelled || !result.board) return;
        const current = boardRef.current;
        const previousPending = current?.openReview && ["queued", "running"].includes(current.openReview.status) ? current.openReview : null;
        boardRef.current = result.board;
        setLiveBoard(result.board);
        const becameReady =
          previousPending &&
          result.board.openReview?.id === previousPending.id &&
          result.board.openReview?.status === "ready";
        if (becameReady) void refresh(projectId);
      } catch {
        // Background polling is best-effort; user actions surface their own errors.
      } finally {
        inflight = false;
      }
    };
    const timer = window.setInterval(() => void poll(), pendingReview ? 700 : 2200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReview, projectId]);

  function applyBoard(next: any): void {
    if (!next) return;
    boardRef.current = next;
    setLiveBoard(next);
  }

  const brief = research.brief ?? null;
  const ledger = board.ledger;
  const thesis = board.thesis;
  const mandate = board.mandate;

  async function summonBoard() {
    if (working) return;
    setWorking(true);
    setMessage(null);
    setError(null);
    try {
      const result = await api<{ noChange: boolean; reason: string | null; board: any }>("/api/board/reviews", { method: "POST", body: JSON.stringify({ projectId }) });
      applyBoard(result.board);
      void refresh(projectId);
      if (result.noChange) setMessage(`无需复议 · ${result.reason ?? "没有新证据或资源变化，本次不生成纪要。"}`);
      else setMessage("Board 正在复议：读取调研、证据与资源账本，生成一页决策卡…");
    } catch (summonError) {
      setError(summonError instanceof Error ? summonError.message : String(summonError));
    } finally {
      setWorking(false);
    }
  }

  async function confirmLedger() {
    if (working) return;
    const hours = hoursInput.trim() === "" ? undefined : Number(hoursInput);
    const cash = cashInput.trim() === "" ? undefined : Math.round(Number(cashInput) * 100);
    if (hours === undefined && cash === undefined) {
      setLedgerNotice("填写实际工时或实际花费中的任意一项即可（最多两项）。");
      return;
    }
    setWorking(true);
    setLedgerNotice(null);
    try {
      const result = await api<{ board: any }>("/api/board/ledger/entries", { method: "POST", body: JSON.stringify({ projectId, hours, cashCents: cash, note: "董事会复议前资源确认" }) });
      applyBoard(result.board);
      setHoursInput("");
      setCashInput("");
      void refresh(projectId);
      setLedgerNotice("资源账本已更新；不会进行逐日打卡，下次复议再确认。");
    } catch (ledgerError) {
      setLedgerNotice(ledgerError instanceof Error ? ledgerError.message : String(ledgerError));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="board-room-view">
      <header className="board-room-head">
        <div>
          <small>BOARD ROOM · INVESTMENT &amp; GREENLIGHT COMMITTEE</small>
          <h2>Board Room</h2>
          <p>董事会／立项委员会：在有限时间与预算下判断 {projectName} 是否值得投下一档；只给建议，你拍板。</p>
        </div>
        <div className="board-room-head-actions">
          <button type="button" className="agent-ghost-button" onClick={onOpenResearchEvidence}><FileText size={14} />调研证据</button>
          <button type="button" className="agent-primary-button" disabled={working || !board.tracked} onClick={() => void summonBoard()}>{working ? <Loader2 size={14} className="agent-spin" /> : <Landmark size={14} />}召开董事会</button>
        </div>
      </header>
      {(message || error) && (
        <div className={error ? "board-room-message error" : "board-room-message"} role={error ? "alert" : "status"}>
          {error ? <CircleAlert size={14} /> : <Sparkles size={14} />}
          <span>{error ?? message}</span>
        </div>
      )}
      <div className="board-room-layout">
        <main className="board-room-main">
          {board.openReview?.status === "ready" && board.openReview?.memo && (
            <BoardMemoCard
              projectId={projectId}
              review={board.openReview}
              api={api}
              onDecided={async (nextBoard) => {
                applyBoard(nextBoard);
                void refresh(projectId);
                await api("/api/agent/actions?projectId=" + encodeURIComponent(projectId)).catch(() => undefined);
              }}
            />
          )}
          {board.openReview && ["queued", "running"].includes(board.openReview.status) && (
            <div className="board-review-running"><Loader2 className="agent-spin" size={16} /><span>Board 正在复议：整理论据、替代方案与止损线…</span></div>
          )}
          <AgentWorkspace
            projectId={projectId}
            room="board"
            role="board_agent"
            api={api}
            provider={provider}
            embedded
            boardState={board}
            onChange={async () => {
              const result = await api<{ board: any }>(`/api/board/state?projectId=${encodeURIComponent(projectId)}`);
              applyBoard(result.board);
              void refresh(projectId);
            }}
          />
        </main>
        <aside className="board-archive" aria-label="投资档案">
          <div className="board-archive-tabs" role="tablist" aria-label="投资档案">
            {([["thesis", "论题"], ["ledger", "资源账本"], ["research", "调研"], ["history", "历史"] ] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={archiveTab === id} className={archiveTab === id ? "active" : ""} onClick={() => setArchiveTab(id)}>{label}</button>
            ))}
          </div>
          <div className="board-archive-body">
            {archiveTab === "thesis" && (
              <div className="board-archive-section">
                {mandate ? (
                  <div className="board-card">
                    <div className="board-card-head"><strong>投资授权书 v{mandate.version}</strong><button type="button" className="agent-link-button" onClick={() => setEditingMandate((current) => !current)}>{editingMandate ? "收起" : "编辑"}</button></div>
                    <p><b>目标</b> {mandate.objective}</p>
                    <p><b>成功定义</b> {mandate.successDefinition}</p>
                    <p><b>截止</b> {dateShort(mandate.deadline)} · <b>每周</b> {mandate.weeklyHours ?? "未知"} 小时 · <b>总工时</b> {mandate.totalHours ?? "未知"}</p>
                    <p><b>现金预算</b> {money(mandate.cashBudgetCents, mandate.currency)} · <b>AI 预算</b> {money(mandate.aiBudgetCents, mandate.currency)}</p>
                    <p><b>风险承受</b> {mandate.riskTolerance || "未填写"}</p>
                    {mandate.redLines?.length > 0 && <p><b>底线</b> {mandate.redLines.join("；")}</p>}
                    {mandate.financialPrivacy && <p className="agent-context-privacy">财务明细仅本地预算校验，不发送给模型。</p>}
                    {editingMandate && <MandateDraftCard api={api} projectId={projectId} expectedVersion={mandate.version} initialMandate={mandate} onConfirmed={async () => { setEditingMandate(false); await refresh(projectId); }} />}
                  </div>
                ) : (
                  <EmptyLine>还没有投资授权书。先用左侧 Board 对话确认目标、时间、预算与底线；Board 才有判断依据。</EmptyLine>
                )}
                {thesis ? (
                  <div className="board-card">
                    <div className="board-card-head"><strong>投资论题 v{thesis.version}</strong><span className={`board-thesis-status ${thesis.status}`}>{thesis.status === "approved" ? "已批准" : thesis.status === "draft" ? "草稿" : "已替代"}</span></div>
                    <p><b>目标玩家</b> {thesis.content.targetPlayer}</p>
                    <p><b>问题</b> {thesis.content.problem}</p>
                    <p><b>品类 / 范围</b> {thesis.content.category} · {thesis.content.scope}</p>
                    <p><b>为什么是现在</b> {thesis.content.whyNow}</p>
                    <p><b>最强反证</b> {thesis.content.strongestCounterargument}</p>
                    <p><b>下一最便宜验证</b> {thesis.content.nextCheapestTest}</p>
                    {thesis.approvedTranche?.hours !== undefined && <p><b>已批下一档</b> {trancheSummary(thesis.approvedTranche)}</p>}
                  </div>
                ) : (
                  <EmptyLine>还没有版本化的投资论题。Board 首次复议后会生成论题草稿，你拍板后成为已批准版本。</EmptyLine>
                )}
              </div>
            )}
            {archiveTab === "ledger" && (
              <div className="board-archive-section">
                {ledger ? (
                  <>
                    <div className="board-ledger-grid">
                      <span><small>工时</small><b>{ledger.hoursSpent} / {ledger.totalHours ?? "未知"}</b><em>剩余 {ledger.hoursRemaining ?? "未知"} 小时</em></span>
                      <span><small>现金</small><b>{money(ledger.cashSpentCents, ledger.currency)} / {money(ledger.cashBudgetCents, ledger.currency)}</b><em>{ledger.cashRemainingCents === null ? "上限未知" : `剩余 ${money(ledger.cashRemainingCents, ledger.currency)}`}</em></span>
                      <span><small>AI／工具</small><b>{money(ledger.aiSpentCents, ledger.currency)} / {money(ledger.aiBudgetCents, ledger.currency)}</b><em>{ledger.aiRemainingCents === null ? "上限未知" : `剩余 ${money(ledger.aiRemainingCents, ledger.currency)}`}</em></span>
                      <span><small>截止</small><b>{dateShort(ledger.deadline)}</b><em>{ledger.deadlineDaysLeft === null ? "未设定" : `${ledger.deadlineDaysLeft} 天`}</em></span>
                    </div>
                    <p className="board-ledger-meta">自动归集：{ledger.auto.jobCount} 个 Job · 阶段已过 {ledger.auto.stageAgeDays} 天 · 最近人工确认 {ledger.manualLastConfirmedAt ? dateShort(ledger.manualLastConfirmedAt) : "尚无"}{ledger.stale ? " · 已超 7 天，数据可能过期" : ""}</p>
                    {ledger.alerts?.length > 0 && <div className="board-ledger-alerts"><CircleAlert size={13} /><span>{ledger.alerts.join("；")}</span></div>}
                    <div className="board-ledger-form">
                      <label>实际投入工时<input aria-label="实际投入工时" type="number" min={0} value={hoursInput} onChange={(event) => setHoursInput(event.target.value)} placeholder="例如 4" /></label>
                      <label>实际花费（元）<input aria-label="实际花费（元）" type="number" min={0} value={cashInput} onChange={(event) => setCashInput(event.target.value)} placeholder="例如 50" /></label>
                      <button type="button" className="agent-primary-button" disabled={working} onClick={() => void confirmLedger()}>确认本次资源</button>
                    </div>
                    {ledgerNotice && <p className="board-small-note">{ledgerNotice}</p>}
                    <p className="board-small-note">不做逐日打卡：只在董事会复议时最多确认工时与花费两项；未知保持未知，不估算成事实。</p>
                  </>
                ) : <EmptyLine>尚无资源账本。先确认投资授权书。</EmptyLine>}
              </div>
            )}
            {archiveTab === "research" && (
              <div className="board-archive-section">
                {brief ? (
                  <div className="board-card">
                    <div className="board-card-head"><strong>调研摘要</strong><span className={`board-thesis-status ${brief.stale ? "draft" : "approved"}`}>{brief.stale ? "已过期" : brief.status === "ready" ? "有效" : "样本不足"}</span></div>
                    <p><b>想法</b> {brief.idea}</p>
                    <p><b>检索词</b> {brief.query} · <b>有效比较</b> {brief.comparables.length} 款 · <b>来源快照</b> {brief.sources.length} 份</p>
                    <p><b>推荐</b> {brief.recommendationLabel}</p>
                    <p><b>最强反证</b> {brief.strongestCounterargument}</p>
                    <p><b>下一步最便宜的验证</b> {brief.nextValidation}</p>
                    {brief.decision && <p><b>你的决策</b> {brief.decision === "proceed" ? "带反证推进" : brief.decision === "narrow" ? "先缩范围" : "停止"}{brief.decisionNote ? ` · ${brief.decisionNote}` : ""}</p>}
                    <button type="button" className="agent-ghost-button" onClick={onOpenResearchEvidence}>打开完整调研证据 →</button>
                  </div>
                ) : <EmptyLine>还没有调研快照。在左侧和 Board 对话，确认授权书后说“帮我调研这个方向”。</EmptyLine>}
              </div>
            )}
            {archiveTab === "history" && (
              <div className="board-archive-section">
                {board.decisions.length === 0 && board.reviews.length === 0 && <EmptyLine>还没有董事会决议。第一次调研完成后会自动生成一份 BoardMemo；没有新变化时不会生成空纪要。</EmptyLine>}
                {board.decisions.map((decision: any) => (
                  <div key={decision.id} className="board-history-item">
                    <small>{new Date(decision.decidedAt).toLocaleString("zh-CN")} · 决议</small>
                    <strong>{RECOMMENDATION_LABEL[decision.decision] ?? decision.decision}</strong>
                    <p>{trancheSummary(decision.approvedTranche)}</p>
                    {decision.overrideReason && <p className="board-override-note">覆盖理由：{decision.overrideReason}</p>}
                    {decision.boardReservation && <p className="board-reservation-note">Board 保留：{decision.boardReservation}</p>}
                  </div>
                ))}
                {board.reviews.filter((review: any) => review.status !== "decided").slice(0, 6).map((review: any) => (
                  <div key={review.id} className="board-history-item">
                    <small>{new Date(review.createdAt).toLocaleString("zh-CN")} · {review.status}</small>
                    <strong>{review.memo?.triggerLabel ?? review.triggerType}</strong>
                    <p>{review.memo?.recommendationLabel ?? "等待复议结果"}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
