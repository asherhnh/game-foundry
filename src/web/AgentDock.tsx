import { useEffect, useState } from "react";
import { Bot, Landmark, Loader2, X } from "lucide-react";
import { AgentWorkspace, type AgentApi, type AgentProviderInfo, type AgentRoomName } from "./AgentWorkspace";

type Props = {
  projectId: string;
  room: AgentRoomName;
  roomLabel: string;
  api: AgentApi;
  provider?: AgentProviderInfo | null;
  onChange: () => Promise<void> | void;
  onOpenBoard: () => void;
};

export function AgentDock({ projectId, room, roomLabel, api, provider, onChange, onOpenBoard }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refreshPending() {
    try {
      const result = await api<{ decisions: { total: number } }>(`/api/decisions?projectId=${encodeURIComponent(projectId)}`);
      setPending(Number(result.decisions?.total ?? 0));
    } catch {
      // Pending badge is optional; the drawer still works.
    }
  }

  useEffect(() => {
    void refreshPending();
  }, [projectId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  async function summonBoard() {
    if (submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const result = await api<{ noChange: boolean; reason: string | null }>("/api/board/reviews", { method: "POST", body: JSON.stringify({ projectId }) });
      await onChange();
      await refreshPending();
      if (result.noChange) setNotice(`无需复议 · ${result.reason ?? "没有新证据或资源变化，本次不生成纪要。"}`);
      else setNotice("已提交董事会复议；Board 正在整理论据与选项，结果会出现在 Board Room。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {!open && (
        <button type="button" className="agent-dock-pill" aria-label="打开全局 Agent" onClick={() => { setOpen(true); void refreshPending(); }}>
          <Bot size={15} />
          <span>Agent</span>
          {pending > 0 && <em>{pending} 待确认</em>}
        </button>
      )}
      {open && (
        <div className="agent-dock-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <aside className="agent-dock-drawer" role="dialog" aria-modal="true" aria-label="全局 Agent">
            <header className="agent-dock-drawer-head">
              <div><small>GLOBAL AGENT · {roomLabel}</small><strong>项目 Agent</strong></div>
              <button type="button" aria-label="关闭全局 Agent" onClick={() => setOpen(false)}><X size={16} /></button>
            </header>
            <div className="agent-dock-board-row">
              <button type="button" className="agent-ghost-button" disabled={submitting} onClick={() => void summonBoard()}>{submitting ? <Loader2 size={13} className="agent-spin" /> : <Landmark size={13} />}提交董事会复议</button>
              <button type="button" className="agent-link-button" onClick={() => { setOpen(false); onOpenBoard(); }}>打开 Board Room →</button>
            </div>
            {notice && <div className="agent-dock-notice" role="status"><span>{notice}</span>{!notice.startsWith("无需复议") && <button type="button" onClick={() => { setOpen(false); onOpenBoard(); }}>去 Board Room 查看</button>}</div>}
            <AgentWorkspace
              projectId={projectId}
              room={room}
              role="project_agent"
              api={api}
              provider={provider}
              embedded
              onChange={async () => {
                await refreshPending();
                await onChange();
              }}
            />
          </aside>
        </div>
      )}
    </>
  );
}
