import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, Bot, Check, ChevronDown, CircleAlert, Landmark, Loader2, Pencil, Plus, RotateCcw, Send, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import "./agent-workspace.css";

export type AgentRoleName = "board_agent" | "project_agent";
export type AgentRoomName = "board" | "research" | "studio" | "iterations" | "experiments" | "systems" | "slice" | "production" | "beta" | "release" | "online" | "evidence";
export type AgentProviderInfo = { kind: string; model: string; effort: string };
export type AgentApi = <T>(path: string, init?: RequestInit) => Promise<T>;

type AgentThreadSummary = {
  id: string;
  title: string;
  status: "active" | "archived";
  kind: "director" | "agent" | "board";
  lastRoom: string;
  messageCount: number;
  updatedAt: string;
};

type AgentAction = {
  id: string;
  toolId: string;
  riskTier: "read" | "reversible" | "gated";
  title: string;
  summary: string;
  status: "auto_applied" | "awaiting_confirmation" | "applying" | "applied" | "rejected" | "failed" | "expired";
  result: Record<string, unknown> | null;
  error: string | null;
  baseRevision: number | null;
  expiresAt: string | null;
};

type AgentMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata: Record<string, any>;
  createdAt: string;
};

type AgentThread = AgentThreadSummary & { messages: AgentMessage[] };

type AgentRun = {
  id: string;
  status: "queued" | "running" | "completed" | "failed" | "interrupted";
  phase: string;
  error: string | null;
  result: {
    status: "completed" | "failed";
    reply: string;
    error?: string | null;
    actions?: AgentAction[];
    designProposal?: Record<string, any> | null;
  } | null;
};

type Props = {
  projectId: string;
  room: AgentRoomName;
  role: AgentRoleName;
  api: AgentApi;
  provider?: AgentProviderInfo | null;
  onChange?: () => Promise<void> | void;
  onDesignProposal?: (proposal: Record<string, any>, messageId: string, metadata?: Record<string, any>) => Promise<void> | void;
  onActionConfirmed?: (action: AgentAction) => Promise<void> | void;
  embedded?: boolean;
  className?: string;
  boardState?: {
    mandate: Record<string, any> | null;
    openReview: Record<string, any> | null;
    latestReview: Record<string, any> | null;
    reviews: Array<Record<string, any>>;
  } | null;
};

const PHASE_LABEL: Record<string, string> = {
  queued: "排队中",
  context: "读取项目上下文",
  model: "生成回复与动作",
  validating: "校验工具权限",
  executing: "执行低风险动作",
  done: "完成",
  failed: "失败"
};

const ROOM_LABEL: Record<string, string> = {
  board: "Board Room",
  research: "调研证据",
  studio: "Director Studio",
  iterations: "Iteration Lab",
  experiments: "Experiment Lab",
  systems: "Systems & Numbers",
  slice: "Slice Room",
  production: "Production Room",
  beta: "Beta & RC",
  release: "Release Room",
  online: "Online Room",
  evidence: "Evidence"
};

function newClientId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? `agent-${crypto.randomUUID()}` : `agent-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function displayTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatMoney(cents: number | null | undefined, currency = "CNY"): string {
  if (cents === null || cents === undefined) return "未知";
  const amount = cents / 100;
  if (currency === "CNY" || currency === "RMB") return `¥${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
  if (currency === "USD") return `$${amount.toFixed(amount % 1 === 0 ? 0 : 2)}`;
  return `${amount.toFixed(amount % 1 === 0 ? 0 : 2)} ${currency}`;
}

export function MandateDraftCard({
  api,
  projectId,
  expectedVersion,
  initialDraft,
  initialMandate,
  onConfirmed,
  onError
}: {
  api: AgentApi;
  projectId: string;
  expectedVersion: number | null;
  initialDraft?: Record<string, any> | null;
  initialMandate?: Record<string, any> | null;
  onConfirmed: () => Promise<void> | void;
  onError?: (message: string) => void;
}) {
  const source = initialMandate ?? initialDraft ?? {};
  const [objective, setObjective] = useState(String(source.objective ?? ""));
  const [successDefinition, setSuccessDefinition] = useState(String(source.successDefinition ?? ""));
  const [deadline, setDeadline] = useState(source.deadline ? String(source.deadline).slice(0, 10) : "");
  const [weeklyHours, setWeeklyHours] = useState(source.weeklyHours === null || source.weeklyHours === undefined ? "" : String(source.weeklyHours));
  const [totalHours, setTotalHours] = useState(source.totalHours === null || source.totalHours === undefined ? "" : String(source.totalHours));
  const [cashBudget, setCashBudget] = useState(() => (initialMandate ? (initialMandate.cashBudgetCents === null || initialMandate.cashBudgetCents === undefined ? "" : String(Number(initialMandate.cashBudgetCents) / 100)) : (source.cashBudgetCents === null || source.cashBudgetCents === undefined ? "" : String(Number(source.cashBudgetCents) / 100))));
  const [aiBudget, setAiBudget] = useState(() => (initialMandate ? (initialMandate.aiBudgetCents === null || initialMandate.aiBudgetCents === undefined ? "" : String(Number(initialMandate.aiBudgetCents) / 100)) : (source.aiBudgetCents === null || source.aiBudgetCents === undefined ? "" : String(Number(source.aiBudgetCents) / 100))));
  const [riskTolerance, setRiskTolerance] = useState(String(source.riskTolerance ?? ""));
  const [redLines, setRedLines] = useState(Array.isArray(source.redLines) ? source.redLines.join("\n") : "");
  const [financialPrivacy, setFinancialPrivacy] = useState(source.financialPrivacy !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const numberOrNull = (value: string): number | null => (value.trim() === "" || !Number.isFinite(Number(value)) ? null : Number(value));
      const yuanOrNull = (value: string): number | null => {
        const numeric = numberOrNull(value);
        return numeric === null ? null : Math.round(numeric * 100);
      };
      await api("/api/board/mandate", {
        method: "PUT",
        body: JSON.stringify({
          projectId,
          expectedVersion,
          objective,
          successDefinition,
          deadline: deadline ? new Date(`${deadline}T23:59:59`).toISOString() : null,
          weeklyHours: numberOrNull(weeklyHours),
          totalHours: numberOrNull(totalHours),
          cashBudgetCents: yuanOrNull(cashBudget),
          aiBudgetCents: yuanOrNull(aiBudget),
          riskTolerance,
          redLines: redLines.split(/\r?\n|，|,/).map((item) => item.trim()).filter(Boolean),
          financialPrivacy
        })
      });
      await onConfirmed();
    } catch (confirmError) {
      const message = confirmError instanceof Error ? confirmError.message : String(confirmError);
      setError(message);
      onError?.(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mandate-draft-card" aria-label="投资授权书草案">
      <header>
        <div><Landmark size={15} /><strong>{initialMandate ? "编辑投资授权书" : "投资授权书草案 · 请确认"}</strong></div>
        <small>{initialMandate ? `v${initialMandate.version}` : "确认后 Board 才有判断依据"}</small>
      </header>
      <div className="mandate-grid">
        <label>所有者目标<input aria-label="所有者目标" value={objective} onChange={(event) => setObjective(event.target.value)} placeholder="例如：用有限时间验证一个方向" /></label>
        <label>成功定义<input aria-label="成功定义" value={successDefinition} onChange={(event) => setSuccessDefinition(event.target.value)} placeholder="例如：4 周内做出可发布小作品" /></label>
        <label>截止日<input aria-label="授权书截止日" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label>
        <label>每周可用工时<input aria-label="每周可用工时" type="number" min={0} value={weeklyHours} onChange={(event) => setWeeklyHours(event.target.value)} placeholder="未知" /></label>
        <label>总可用工时<input aria-label="总可用工时" type="number" min={0} value={totalHours} onChange={(event) => setTotalHours(event.target.value)} placeholder="未知" /></label>
        <label>现金预算（元）<input aria-label="现金预算（元）" type="number" min={0} value={cashBudget} onChange={(event) => setCashBudget(event.target.value)} placeholder="未知" /></label>
        <label>AI／工具预算（元）<input aria-label="AI 预算（元）" type="number" min={0} value={aiBudget} onChange={(event) => setAiBudget(event.target.value)} placeholder="未知" /></label>
        <label>风险承受<input aria-label="风险承受" value={riskTolerance} onChange={(event) => setRiskTolerance(event.target.value)} placeholder="例如：最多损失 500 元，不加班" /></label>
        <label className="mandate-wide">不可突破底线（每行一条）<textarea aria-label="不可突破底线" rows={2} value={redLines} onChange={(event) => setRedLines(event.target.value)} placeholder="例如：单人可完成；不做联机；不熬夜" /></label>
        <label className="mandate-check"><input aria-label="财务明细不发送给模型" type="checkbox" checked={financialPrivacy} onChange={(event) => setFinancialPrivacy(event.target.checked)} />财务明细仅本地预算校验，不发送给模型</label>
      </div>
      {error && <p className="agent-inline-error" role="alert">{error}</p>}
      <div className="mandate-actions">
        <button type="button" className="agent-primary-button" disabled={saving || (!objective.trim() && !successDefinition.trim())} onClick={() => void confirm()}><Check size={14} />{saving ? "保存中…" : initialMandate ? "保存新版本" : "确认投资授权书"}</button>
        <small>未知项可留空；Board 最多追问一个最关键数字，不会编造。</small>
      </div>
    </section>
  );
}

function ActionCard({
  action,
  busy,
  onConfirm,
  onReject
}: {
  action: AgentAction;
  busy: boolean;
  onConfirm: (action: AgentAction) => void;
  onReject: (action: AgentAction) => void;
}) {
  const [showDetail, setShowDetail] = useState(false);
  if (action.riskTier === "read") return null;
  if (action.status === "auto_applied") {
    return (
      <div className="agent-receipt done">
        <Check size={13} />
        <span><b>已执行：{action.title}</b><small>{action.summary}</small></span>
      </div>
    );
  }
  if (action.status === "applied") {
    return (
      <div className="agent-receipt done">
        <Check size={13} />
        <span><b>已完成：{action.title}</b><small>{action.result?.revision ? `已写入 r${String(action.result.revision)}。` : action.summary}</small></span>
      </div>
    );
  }
  if (action.status === "rejected") return <div className="agent-receipt muted"><X size={13} /><span>已放弃：{action.title}</span></div>;
  if (action.status === "failed" || action.status === "expired") {
    return <div className="agent-receipt bad"><CircleAlert size={13} /><span><b>{action.status === "expired" ? "确认已失效" : "动作失败"}：{action.title}</b><small>{action.error ?? action.summary}</small></span></div>;
  }
  if (action.status === "applying") return <div className="agent-receipt"><Loader2 className="agent-spin" size={13} /><span>正在执行：{action.title}</span></div>;
  const isRerunResearch = action.toolId === "research.run";
  const isCommit = action.toolId === "design.commitPatch";
  const isMandate = action.toolId === "mandate.requestChange";
  const title = isRerunResearch ? "需要你确认 · 会替代旧调研" : isCommit ? "需要你确认 · 会修改主线" : isMandate ? "需要你确认 · 会修改授权书" : "需要你确认";
  const primaryLabel = isRerunResearch ? "确认重新调研（退回 R0）" : isCommit ? `确认提交主线 r${action.baseRevision === null ? "?" : Number(action.baseRevision) + 1}` : isMandate ? "确认修改授权书" : "确认执行";
  return (
    <article className="agent-action-card">
      <header><span><ShieldCheck size={14} /><b>{title}</b></span><code>{action.toolId}</code></header>
      <strong>{action.title}</strong>
      <p>{action.summary}</p>
      {Boolean(action.result?.rationale) && <p className="agent-action-rationale">{String(action.result?.rationale)}</p>}
      {isRerunResearch && <p className="agent-action-warning"><CircleAlert size={13} />会替代旧调研、把项目阶段退回 R0，并使现有 R0／G0 批准失效。</p>}
      {showDetail && action.result && <pre className="agent-action-detail">{JSON.stringify(action.result, null, 2).slice(0, 1800)}</pre>}
      <div className="agent-action-buttons">
        <button type="button" className="agent-primary-button" disabled={busy} onClick={() => onConfirm(action)}><Check size={13} />{primaryLabel}</button>
        <button type="button" className="agent-ghost-button" disabled={busy} onClick={() => onReject(action)}>放弃</button>
        {Boolean(action.result) && <button type="button" className="agent-link-button" onClick={() => setShowDetail((current) => !current)}>{showDetail ? "收起" : "查看详情"}</button>}
      </div>
    </article>
  );
}

export function AgentWorkspace({ projectId, room, role, api, provider: providerProp, onChange, onDesignProposal, onActionConfirmed, embedded = false, className = "", boardState }: Props) {
  const [threads, setThreads] = useState<AgentThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [thread, setThread] = useState<AgentThread | null>(null);
  const [actions, setActions] = useState<AgentAction[]>([]);
  const [provider, setProvider] = useState<AgentProviderInfo | null>(providerProp ?? null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmDeleteThread, setConfirmDeleteThread] = useState(false);
  const [contextPanel, setContextPanel] = useState<{ digest: string; approxTokens: number; sections: string[]; omitted: string[]; refs: string[]; financialNote?: string } | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const handledProposalRef = useRef("");
  const actionMap = useMemo(() => new Map(actions.map((action) => [action.id, action])), [actions]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void initialize();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, room, role]);

  useEffect(() => {
    if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [thread?.messages.length, busy, phase]);

  useEffect(() => {
    if (!onDesignProposal || !thread) return;
    for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
      const message = thread.messages[index];
      const metadata = message.metadata ?? {};
      const candidate = metadata.designProposal ?? metadata.proposal;
      if (!candidate || typeof candidate !== "object" || !(candidate as Record<string, any>).patch) continue;
      const actionRefs: AgentAction[] = Array.isArray(metadata.actions) ? metadata.actions.map((entry: AgentAction) => actionMap.get(entry.id) ?? entry) : [];
      const commitAction = actionRefs.find((action) => action.toolId === "design.commitPatch");
      if (commitAction && ["applied", "rejected"].includes(commitAction.status)) return;
      const key = `${thread.id}:${message.id}`;
      if (handledProposalRef.current === key) return;
      handledProposalRef.current = key;
      void onDesignProposal(candidate as Record<string, any>, message.id, metadata);
      return;
    }
  }, [thread?.id, thread?.messages.length, onDesignProposal, actionMap]);

  const activeThread = thread;
  const archived = activeThread?.status === "archived";
  const lastMandateDraft = useMemo(() => {
    if (role !== "board_agent") return null;
    for (let index = (thread?.messages.length ?? 0) - 1; index >= 0; index -= 1) {
      const draft = thread?.messages[index]?.metadata?.mandateDraft;
      if (draft && typeof draft === "object") return { messageId: thread!.messages[index].id, draft: draft as Record<string, any> };
    }
    return null;
  }, [thread?.messages, role]);

  async function initialize() {
    setLoading(true);
    setError(null);
    setThread(null);
    setActiveThreadId(null);
    try {
      const listing = await api<{ threads: AgentThreadSummary[]; provider: AgentProviderInfo; pending: { total: number } }>(`/api/agent/threads?projectId=${encodeURIComponent(projectId)}&includeArchived=1`);
      if (!mountedRef.current) return;
      setProvider(listing.provider ?? providerProp ?? null);
      let list = listing.threads ?? [];
      const storageKey = `gameFoundry.agentThread.${projectId}.${room}`;
      const isBoard = role === "board_agent";
      let preferred =
        window.localStorage.getItem(storageKey) ||
        (isBoard ? null : window.localStorage.getItem(`gameFoundry.agentThread.${projectId}.project`));
      const compatible = list.filter((item) => (isBoard ? item.kind === "board" : item.kind !== "board"));
      let target = compatible.find((item) => item.id === preferred && item.status === "active") ?? compatible.find((item) => item.status === "active");
      if (!target) {
        const created = await api<{ thread: AgentThreadSummary }>("/api/agent/threads", {
          method: "POST",
          body: JSON.stringify({ projectId, title: role === "board_agent" ? "第一次董事会" : "新会话", kind: role === "board_agent" ? "board" : "agent", lastRoom: room })
        });
        target = created.thread;
        list = [created.thread, ...list];
      }
      if (!mountedRef.current) return;
      setThreads(list);
      await selectThread(target.id, false);
    } catch (loadError) {
      if (mountedRef.current) setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }

  async function reloadThread(threadId = activeThreadId) {
    if (!threadId) return null;
    const result = await api<{ thread: AgentThread }>(`/api/agent/threads/${encodeURIComponent(threadId)}?projectId=${encodeURIComponent(projectId)}`);
    if (!mountedRef.current) return result.thread;
    setThread(result.thread);
    return result.thread;
  }

  async function reloadActions() {
    const result = await api<{ actions: AgentAction[] }>(`/api/agent/actions?projectId=${encodeURIComponent(projectId)}`);
    if (mountedRef.current) setActions(result.actions ?? []);
  }

  async function selectThread(threadId: string, updateList = true) {
    if (updateList) setLoading(true);
    setError(null);
    setContextPanel(null);
    try {
      const result = await api<{ thread: AgentThread }>(`/api/agent/threads/${encodeURIComponent(threadId)}?projectId=${encodeURIComponent(projectId)}`);
      if (!mountedRef.current) return;
      setActiveThreadId(threadId);
      setThread(result.thread);
      setTitleDraft(result.thread.title);
      setRenaming(false);
      setConfirmDeleteThread(false);
      window.localStorage.setItem(`gameFoundry.agentThread.${projectId}.${room}`, threadId);
      if (role !== "board_agent") window.localStorage.setItem(`gameFoundry.agentThread.${projectId}.project`, threadId);
      const actionResult = await api<{ actions: AgentAction[] }>(`/api/agent/actions?projectId=${encodeURIComponent(projectId)}`);
      if (mountedRef.current) setActions(actionResult.actions ?? []);
    } catch (selectError) {
      if (mountedRef.current) setError(selectError instanceof Error ? selectError.message : String(selectError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }

  async function createThread() {
    if (busy) return;
    try {
      const result = await api<{ thread: AgentThreadSummary }>("/api/agent/threads", {
        method: "POST",
        body: JSON.stringify({ projectId, title: "新会话", kind: role === "board_agent" ? "board" : "agent", lastRoom: room })
      });
      setThreads((current) => [result.thread, ...current]);
      await selectThread(result.thread.id, false);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : String(createError));
    }
  }

  async function saveRename() {
    if (!activeThreadId || !titleDraft.trim()) return;
    try {
      const result = await api<{ thread: AgentThreadSummary }>(`/api/agent/threads/${encodeURIComponent(activeThreadId)}`, {
        method: "PATCH",
        body: JSON.stringify({ projectId, title: titleDraft })
      });
      setThreads((current) => current.map((item) => (item.id === result.thread.id ? { ...item, ...result.thread } : item)));
      setRenaming(false);
      await reloadThread();
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : String(renameError));
    }
  }

  async function toggleArchive() {
    if (!activeThreadId || !activeThread) return;
    const nextStatus = activeThread.status === "archived" ? "active" : "archived";
    try {
      await api(`/api/agent/threads/${encodeURIComponent(activeThreadId)}`, { method: "PATCH", body: JSON.stringify({ projectId, status: nextStatus }) });
      await initialize();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : String(archiveError));
    }
  }

  async function deleteThread() {
    if (!activeThreadId) return;
    try {
      await api(`/api/agent/threads/${encodeURIComponent(activeThreadId)}?projectId=${encodeURIComponent(projectId)}`, { method: "DELETE" });
      setConfirmDeleteThread(false);
      await initialize();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    }
  }

  async function waitForRun(runId: string) {
    for (let attempt = 0; attempt < 900; attempt += 1) {
      if (!mountedRef.current) return;
      const { run } = await api<{ run: AgentRun }>(`/api/agent/runs/${encodeURIComponent(runId)}?projectId=${encodeURIComponent(projectId)}`);
      if (!mountedRef.current) return;
      setPhase(run.phase);
      if (run.status === "completed" || run.status === "failed" || run.status === "interrupted") {
        await reloadThread();
        await reloadActions();
        await onChange?.();
        setBusy(false);
        setPhase(null);
        if (run.status === "failed" || run.status === "interrupted") {
          setError(run.error ?? run.result?.error ?? "Agent 调用失败，可显式重试。");
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    setBusy(false);
    setPhase(null);
    setError("Agent 响应超时；用户消息已保留，可稍后重试或显式重新生成。");
  }

  async function sendMessage(messageOverride?: string) {
    const text = (messageOverride ?? input).trim();
    if (!text || busy || !activeThreadId || archived) return;
    setBusy(true);
    setError(null);
    setInput("");
    setPhase("queued");
    try {
      const result = await api<{ runId: string; userMessageId: string }>(`/api/agent/threads/${encodeURIComponent(activeThreadId)}/turns`, {
        method: "POST",
        body: JSON.stringify({ projectId, message: text, clientMessageId: newClientId(), room, role })
      });
      await reloadThread();
      await waitForRun(result.runId);
    } catch (sendError) {
      setBusy(false);
      setPhase(null);
      setError(sendError instanceof Error ? sendError.message : String(sendError));
      if (activeThreadId) await reloadThread().catch(() => undefined);
    }
  }

  async function confirmAction(action: AgentAction) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ action?: AgentAction }>(`/api/agent/actions/${encodeURIComponent(action.id)}/confirm`, { method: "POST", body: JSON.stringify({ projectId }) });
      await reloadActions();
      await reloadThread();
      if (result.action) await onActionConfirmed?.(result.action);
      await onChange?.();
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : String(confirmError));
      await reloadActions().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function rejectAction(action: AgentAction) {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/agent/actions/${encodeURIComponent(action.id)}/reject`, { method: "POST", body: JSON.stringify({ projectId, reason: "用户放弃" }) });
      await reloadActions();
      await reloadThread();
    } catch (rejectError) {
      setError(rejectError instanceof Error ? rejectError.message : String(rejectError));
    } finally {
      setBusy(false);
    }
  }

  async function toggleContext() {
    if (contextPanel) {
      setContextPanel(null);
      return;
    }
    setContextLoading(true);
    setError(null);
    try {
      const { context } = await api<{ context: any }>(`/api/agent/context-preview?projectId=${encodeURIComponent(projectId)}&room=${encodeURIComponent(room)}&role=${encodeURIComponent(role)}`);
      setContextPanel({
        digest: String(context.contextMeta?.digest ?? ""),
        approxTokens: Number(context.contextMeta?.approxTokens ?? 0),
        sections: context.contextMeta?.includedSections ?? [],
        omitted: context.contextMeta?.omittedSections ?? [],
        refs: (context.anchors ?? []).map((item: any) => `${item.type}:${item.id}`),
        financialNote: context.board?.mandate?.financialNote ?? context.board?.ledger?.financialNote ?? context.board?.ledger?.runwaySummary
      });
    } catch (contextError) {
      setError(contextError instanceof Error ? contextError.message : String(contextError));
    } finally {
      setContextLoading(false);
    }
  }

  const roleLabel = role === "board_agent" ? "Board · 投资委员会" : "Agent";
  const quickPrompts = role === "board_agent"
    ? (thread?.messages.length ?? 0) === 0
      ? ["我只有一个模糊想法", "帮我比较两个方向", "我已经有一个点子"]
      : ["为什么给出这个建议？", "帮我调研这个方向", "基于当前调研起草 G0 宪章草案", "重新召开董事会"]
    : ["我现在最该做什么？", "解释当前门禁", "这算有效证据吗？", "提交董事会复议"];

  function applyQuickPrompt(prompt: string) {
    if (prompt === "我只有一个模糊想法" || prompt === "我已经有一个点子") setInput(`${prompt}：`);
    else if (prompt === "帮我比较两个方向") setInput("帮我比较两个方向：……（填两个方向，并说明各自的验证成本）");
    else if (prompt === "重新召开董事会") setInput("请重新召开董事会复议。");
    else setInput(prompt);
  }

  return (
    <section className={`agent-workspace ${embedded ? "embedded" : ""} ${className}`.trim()} aria-label="Agent 工作区">
      <header className="agent-header">
        <div className="agent-role-badge"><Bot size={15} /><span>{roleLabel}</span></div>
        {renaming ? (
          <div className="agent-thread-rename">
            <input aria-label="线程标题" autoFocus maxLength={120} value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void saveRename(); if (event.key === "Escape") setRenaming(false); }} />
            <button type="button" aria-label="保存线程标题" onClick={() => void saveRename()}><Check size={13} /></button>
            <button type="button" aria-label="取消重命名线程" onClick={() => setRenaming(false)}><X size={13} /></button>
          </div>
        ) : (
          <label className="agent-thread-select">
            <select aria-label="Agent 线程" value={activeThreadId ?? ""} disabled={loading || threads.length === 0} onChange={(event) => { if (event.target.value) void selectThread(event.target.value); }}>
              {!activeThreadId && <option value="">{loading ? "加载线程…" : "暂无线程"}</option>}
              {threads.map((item) => <option key={item.id} value={item.id}>{item.status === "archived" ? "［已归档］" : ""}{item.title} · {item.messageCount}</option>)}
            </select>
            <ChevronDown size={13} />
          </label>
        )}
        <div className="agent-thread-actions">
          <button type="button" aria-label="新建线程" title="新建线程" disabled={busy} onClick={() => void createThread()}><Plus size={14} /></button>
          <button type="button" aria-label="重命名线程" title="重命名线程" disabled={!activeThread || busy} onClick={() => { setTitleDraft(activeThread?.title ?? ""); setRenaming(true); }}><Pencil size={13} /></button>
          <button type="button" aria-label={archived ? "恢复线程" : "归档线程"} title={archived ? "恢复线程" : "归档线程"} disabled={!activeThread || busy} onClick={() => void toggleArchive()}>{archived ? <RotateCcw size={13} /> : <Archive size={13} />}</button>
          <button type="button" aria-label="删除线程" title="删除线程" disabled={!activeThread || busy} onClick={() => setConfirmDeleteThread(true)}><Trash2 size={13} /></button>
        </div>
      </header>
      {confirmDeleteThread && activeThread && (
        <div className="agent-delete-thread"><span>永久删除线程「{activeThread.title}」及其消息？</span><button type="button" onClick={() => void deleteThread()}>确认删除</button><button type="button" onClick={() => setConfirmDeleteThread(false)}>取消</button></div>
      )}
      <div className="agent-context-bar">
        <span className="agent-context-chip"><strong>{ROOM_LABEL[room] ?? room}</strong></span>
        {boardState?.mandate && <span className="agent-context-chip">授权书 v{String(boardState.mandate.version)}</span>}
        {boardState?.openReview && <span className="agent-context-chip hot">待拍板 1</span>}
        <button type="button" className="agent-context-toggle" aria-label="查看上下文" disabled={contextLoading} onClick={() => void toggleContext()}>{contextLoading ? <Loader2 size={12} className="agent-spin" /> : <Sparkles size={12} />}上下文</button>
        <span className="agent-provider" title="只读：当前 Agent 使用的本地／API 配置">{provider ? `${provider.kind} · ${provider.model} · 思考 ${provider.effort}` : "读取模型配置…"}</span>
      </div>
      {contextPanel && (
        <div className="agent-context-panel" role="region" aria-label="本次带给 Agent 的参数">
          <div className="agent-context-panel-head"><strong>本次带入 Agent 的参数</strong><button type="button" aria-label="关闭上下文" onClick={() => setContextPanel(null)}><X size={13} /></button></div>
          <p>将发送给 {provider ? `${provider.kind} · ${provider.model} · 思考 ${provider.effort}` : "当前模型"}；估算 {contextPanel.approxTokens} tokens。</p>
          <p>已包含：{contextPanel.sections.join("、") || "—"}</p>
          {contextPanel.omitted.length > 0 && <p>因预算省略：{contextPanel.omitted.join("、")}</p>}
          {contextPanel.refs.length > 0 && <p>锚点：{contextPanel.refs.join("、")}</p>}
          {contextPanel.financialNote && <p className="agent-context-privacy">{contextPanel.financialNote}</p>}
          <p className="agent-context-digest">digest <code>{contextPanel.digest}</code></p>
        </div>
      )}
      <div className="agent-messages" ref={messagesRef}>
        {error && <div className="agent-error-banner" role="alert"><CircleAlert size={14} /><span>{error}</span><button type="button" onClick={() => setError(null)}><X size={13} /></button></div>}
        {!loading && activeThread && activeThread.messages.length === 0 && (
          <div className="agent-empty">
            <div className="agent-empty-icon">{role === "board_agent" ? <Landmark size={22} /> : <Bot size={22} />}</div>
            <strong>{role === "board_agent" ? "第一次董事会" : `${ROOM_LABEL[room] ?? "项目"} · 项目 Agent`}</strong>
            <p>{role === "board_agent" ? "先聊你的想法。Board 会在有限时间与预算下判断这个方向值不值得投下一档；没有新证据时不会写空纪要。" : "可以直接问当前房间、门禁或下一步；只读分析会自动进行，任何会修改主线或冻结的动作都需要你确认。"}</p>
            <div className="agent-quick-prompts">{quickPrompts.map((prompt) => <button type="button" key={prompt} onClick={() => applyQuickPrompt(prompt)}>{prompt}</button>)}</div>
          </div>
        )}
        {activeThread?.messages.map((item) => {
          const meta = item.metadata ?? {};
          const isAgentTurn = meta.kind === "agent_turn";
          const messageActions: AgentAction[] = isAgentTurn && Array.isArray(meta.actions) ? meta.actions.map((entry: AgentAction) => actionMap.get(entry.id) ?? entry) : [];
          const suggestions: Array<{ label: string; prompt: string }> = isAgentTurn && Array.isArray(meta.suggestions) ? meta.suggestions : [];
          return (
            <article key={item.id} className={`agent-message ${item.role}`}>
              <div className="agent-message-head"><span>{item.role === "user" ? "YOU" : item.role === "system" ? "SYS" : isAgentTurn && meta.role === "board_agent" ? "BOARD" : "AGENT"}</span><small>{displayTime(item.createdAt)}</small></div>
              <p>{item.content}</p>
              {isAgentTurn && Array.isArray(meta.contextSummary?.included) && (
                <div className="agent-read-line"><Sparkles size={12} />已读：{meta.contextSummary.included.slice(0, 5).join(" · ")}{meta.contextSummary.omitted?.length ? `；省略 ${meta.contextSummary.omitted.length} 项` : ""}</div>
              )}
              {messageActions.filter((action) => action.riskTier !== "read").map((action) => (
                <ActionCard key={action.id} action={action} busy={busy} onConfirm={(entry) => void confirmAction(entry)} onReject={(entry) => void rejectAction(entry)} />
              ))}
              {role === "board_agent" && meta.mandateDraft && !boardState?.mandate && item.id === lastMandateDraft?.messageId && (
                <MandateDraftCard api={api} projectId={projectId} expectedVersion={null} initialDraft={meta.mandateDraft as Record<string, any>} onConfirmed={async () => { await onChange?.(); await reloadThread(); await reloadActions(); }} onError={(message) => setError(message)} />
              )}
              {suggestions.length > 0 && !busy && (
                <div className="agent-quick-prompts inline">{suggestions.map((suggestion) => <button type="button" key={`${item.id}-${suggestion.label}`} onClick={() => setInput(suggestion.prompt)}>{suggestion.label}</button>)}</div>
              )}
            </article>
          );
        })}
        {busy && (
          <div className="agent-progress" role="status">
            <Loader2 className="agent-spin" size={14} />
            <span>{phase ? `${role === "board_agent" ? "Board" : "Agent"}：${PHASE_LABEL[phase] ?? phase}` : "正在处理…"}</span>
          </div>
        )}
      </div>
      {activeThread && activeThread.messages.length > 0 && !busy && (
        <div className="agent-quick-prompts footer">{quickPrompts.slice(0, 3).map((prompt) => <button type="button" key={`footer-${prompt}`} onClick={() => applyQuickPrompt(prompt)}>{prompt}</button>)}</div>
      )}
      <div className="agent-composer">
        <textarea
          aria-label="Agent 消息"
          rows={3}
          value={input}
          disabled={loading || archived || busy}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void sendMessage();
            }
          }}
          placeholder={archived ? "已归档线程只读；点击右上角恢复后才能继续" : role === "board_agent" ? "例如：我只有一个模糊想法，单人动作肉鸽，4 周内做出可发布小作品，每周 10 小时，预算 500 元" : "输入问题或目标；涉及主线、冻结、发布时会先请你确认"}
        />
        <button type="button" aria-label="发送消息" disabled={loading || archived || busy || !input.trim()} onClick={() => void sendMessage()}><Send size={15} />发送</button>
      </div>
      <footer className="agent-footnote">只读分析自动；低风险可逆动作给回执；主线／冻结／发布／花费必须你确认；人保留最终决定权。</footer>
    </section>
  );
}
