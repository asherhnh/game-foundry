import { useEffect, useRef, useState } from "react";

type PlayerTrial =
  | { done: true }
  | {
      done: false;
      trialId: string;
      blindCode: string;
      stage: "practice" | "experiment";
      participant: string;
      orderIndex: number;
      status: "ready" | "in_progress";
    };

export function PlayerRunner({ initialTicket }: { initialTicket: string }) {
  const projectId = new URLSearchParams(window.location.search).get("projectId") ?? "demo_ember";
  const ticketRef = useRef(initialTicket);
  const [trial, setTrial] = useState<PlayerTrial | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-foundry-player-token": ticketRef.current,
        ...(init?.headers ?? {})
      }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error("无法读取试玩顺序，请交回主持人检查。");
    return payload as T;
  }

  async function loadTrial() {
    if (!ticketRef.current) return;
    try {
      const next = await api<PlayerTrial>(`/api/player/next?projectId=${encodeURIComponent(projectId)}`);
      setTrial(next);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }

  useEffect(() => {
    let active = true;
    async function boot() {
      if (!ticketRef.current) {
        setError("缺少受限期票，请由主持人重新打开纯玩家入口。");
        return;
      }
      if (active) await loadTrial();
    }
    void boot();
    const timer = window.setInterval(() => {
      if (active) void loadTrial();
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  async function launch() {
    if (!trial || trial.done || trial.status !== "ready" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api<{ launched: true; trial: Extract<PlayerTrial, { done: false }> }>(
        "/api/player/launch",
        {
          method: "POST",
          body: JSON.stringify({ trialId: trial.trialId, projectId })
        }
      );
      setTrial(response.trial);
    } catch (launchError) {
      setError(launchError instanceof Error ? launchError.message : String(launchError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="player-shell">
      <section className="player-card">
        <small>GAME FOUNDRY · PLAYER TRIAL</small>
        {!trial ? (
          <div className="player-state"><h1>正在读取试玩顺序</h1><p>本页不会显示候选名称、机制说明、信号、推荐或历史结果。</p></div>
        ) : trial.done ? (
          <div className="player-state"><h1>当前试玩已完成</h1><p>请把设备交回主持人；本页不会显示结果或候选信息。</p></div>
        ) : trial.status === "ready" ? (
          <>
            <div className="player-stage">
              <span>{trial.stage === "practice" ? "固定练习局 · 不计分" : `${trial.participant} · 第 ${trial.orderIndex + 1} 位`}</span>
              {trial.stage === "experiment" && <strong>{trial.blindCode}</strong>}
            </div>
            <h1>{trial.stage === "practice" ? "先熟悉一次操作" : "按顺序完成这一轮"}</h1>
            <p>点击后只会打开当前分配的游戏窗口。关闭窗口后请等待主持人完成判定，本页会自动显示下一步。</p>
            <button onClick={() => void launch()} disabled={busy}>{busy ? "正在打开…" : "打开游戏"}</button>
          </>
        ) : (
          <div className="player-state player-waiting">
            <div className="player-pulse" />
            <h1>游戏已打开</h1>
            <p>完成或关闭游戏窗口后，请把设备交回主持人判定。本页不会显示信号、结果或候选名称。</p>
          </div>
        )}
        {error && <div className="player-error">{error}</div>}
        <footer>BLIND PLAYER ENTRY · 仅盲码与当前顺序</footer>
      </section>
    </main>
  );
}
