import { useState } from "react";
import {
  Archive,
  ArrowRight,
  Check,
  CircleAlert,
  PackageCheck,
  Play,
  RotateCcw,
  ShieldCheck,
  UploadCloud
} from "lucide-react";

export type ReleaseRecord = {
  id: string;
  projectId: string;
  version: string;
  buildId: string;
  rcVersion: string;
  rcManifestSha256: string;
  status: "preparing" | "exported" | "approved" | "no_go" | "published" | "failed" | "unknown_outcome" | "rolled_back" | "archived";
  packageDir: string;
  packageSha256: string | null;
  archivePath: string | null;
  archiveSha256: string | null;
  channel: "windows";
  visibility: "unlisted";
  approval: { approvedAt: string; note: string; artifactSha256: string; scope: { maxPublishes: number; rollbackAllowed: boolean; hotfixAllowlist: string[] } } | null;
  publishedAt: string | null;
  externalVersion: string | null;
  rollbackReleaseId: string | null;
  notes: string;
  createdAt: string;
};
export type ReleaseState = {
  tracked: boolean;
  rcReady: boolean;
  rcBlockers: string[];
  tools: {
    godot: { available?: boolean; exportTemplatesPresent?: boolean; detail?: string };
    itch: { available?: boolean; credentialsPresent?: boolean; pagePrepared?: boolean; dryRunOnly?: boolean; detail?: string };
  };
  releases: ReleaseRecord[];
  activeRelease: ReleaseRecord | null;
  canPublishVerified: boolean;
  blockers: string[];
};
type Gate = { gate: string; status: string; blockers: Array<{ code: string; title: string; message: string; fix?: string }> };
type Props = {
  projectId: string;
  projectStage: string;
  isSample: boolean;
  release: ReleaseState;
  gates: Gate[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  goTo: (view: "beta") => void;
};

function statusLabel(status: ReleaseRecord["status"]): string {
  const labels: Record<ReleaseRecord["status"], string> = {
    preparing: "待导出",
    exported: "已导出 · 待人工 GO",
    approved: "GO 已签署 · 待发布",
    no_go: "NO-GO",
    published: "已发布并核对",
    failed: "发布前失败",
    unknown_outcome: "结果未知",
    rolled_back: "已回退",
    archived: "已归档 · 可回退"
  };
  return labels[status];
}

export function ReleaseRoom({
  projectId,
  projectStage,
  isSample,
  release,
  gates,
  api,
  refresh,
  setBusy,
  setError,
  goTo
}: Props) {
  const [version, setVersion] = useState("v0.1.0");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const active = release.activeRelease;
  const published = active?.status === "published";
  const previousAvailable = release.releases.some((item) => item.status === "archived" && item.packageDir);
  const g5 = gates.find((gate) => gate.gate === "G5");
  const canStart = release.rcReady && (!active || ["published", "failed", "no_go", "rolled_back", "archived"].includes(active.status));
  const needsExport = active?.status === "preparing" || active?.status === "failed";
  const dockTitle = published
    ? "发布完成并经频道验证"
    : active?.status === "exported"
      ? "等待人工作出 GO / NO-GO 决定"
      : active?.status === "approved"
        ? "一次性 GO 已签署，等待发布"
        : needsExport
          ? "Windows 发布包待导出验证"
          : !release.rcReady
            ? "等待冻结唯一 RC"
            : active
              ? statusLabel(active.status)
              : "RC 已就绪，下一步创建发布候选";
  const dockSummary = published
    ? `${active?.externalVersion ?? active?.version ?? "—"} · windows · unlisted 已回读`
    : active?.status === "exported"
      ? "请核对成品、残余风险与回退方案后签署 GO，或用 NO-GO 终止本次发布。"
      : active?.status === "approved"
        ? `GO 绑定包摘要 ${active.approval?.artifactSha256.slice(0, 16)}…；包或 RC 变化会立即使授权失效。`
        : needsExport
          ? "导出后会在干净目录启动验证；验证通过前不能进入人工 GO。"
          : !release.rcReady
            ? release.rcBlockers[0] ?? "先完成 G4 唯一 RC 冻结。"
            : active
              ? active.notes || "当前没有可由底栏执行的发布动作。"
              : "填写版本号并创建候选，随后再导出、人工 GO 与发布。";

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

  async function startRelease() {
    await act("/api/release/start", { method: "POST", body: JSON.stringify({ projectId, version }) }, `发布候选 ${version} 已创建；尚未导出或授权。`);
  }

  async function exportCandidate() {
    if (!active) return;
    await act("/api/release/export", { method: "POST", body: JSON.stringify({ projectId, releaseId: active.id }) }, "Windows 发布包已导出、在干净目录启动验证并计算摘要。");
  }

  async function decide(decision: "go" | "no_go") {
    if (!active) return;
    await act("/api/release/decision", { method: "POST", body: JSON.stringify({ projectId, releaseId: active.id, decision, note }) }, decision === "go" ? "已由人签署一次性 GO，授权范围仅 windows / unlisted。" : "已记录人工 NO-GO；没有执行发布。");
  }

  async function publish() {
    if (!active) return;
    await act("/api/release/publish", { method: "POST", body: JSON.stringify({ projectId, releaseId: active.id }) }, "已通过 Release Broker 发布并回读频道版本。");
  }

  async function rollback() {
    if (!active) return;
    await act("/api/release/rollback", { method: "POST", body: JSON.stringify({ projectId, releaseId: active.id }) }, "已回退到上一已发布版本并核对频道。");
  }

  return (
    <div className="wide-view release-room-view room-workbench">
      <section className="panel release-shell room-shell">
        <div className="release-head">
          <div><small>G5 · RELEASE &amp; HUMAN GO</small><h2>Release Room</h2><p>冻结 RC 只是候选。发布必须经过：发布包导出与干净目录验证 → 人一次性 GO → Broker 发布 → 频道版本回读；任何一环缺失都保持阻塞。</p></div>
          <span className={`release-state status-${active?.status ?? "none"}`}>{published ? "已发布并验证" : active ? statusLabel(active.status) : release.rcReady ? "RC 已就绪" : "RC 尚未冻结"}</span>
        </div>
        {isSample && <div className="release-note"><CircleAlert size={16} />示例项目只读。</div>}
        {message && <div className="release-message"><Check size={15} />{message}</div>}

        <div className="room-scroll">
        <div className="release-tools">
          <article className={release.tools.godot.available && release.tools.godot.exportTemplatesPresent ? "ready" : "blocked"}><small>WINDOWS EXPORT</small><strong>{release.tools.godot.available && release.tools.godot.exportTemplatesPresent ? "Godot 导出就绪" : "导出阻塞"}</strong><p>{release.tools.godot.detail ?? "未取得 Godot 状态"}</p></article>
          <article className={release.tools.itch.available && release.tools.itch.credentialsPresent && release.tools.itch.pagePrepared ? "ready" : "blocked"}><small>ITCH / BUTLER</small><strong>{release.tools.itch.available && release.tools.itch.credentialsPresent && release.tools.itch.pagePrepared ? "可经 Broker 发布" : "Butler / 凭据 / 页面阻塞"}</strong><p>{release.tools.itch.detail ?? "未取得 Butler 状态"}</p></article>
        </div>

        {!isSample && !release.rcReady && <div className="release-start-card"><ShieldCheck size={26} /><div><h3>先冻结唯一 RC</h3><p>{release.rcBlockers.join(" ")}</p></div><button className="release-secondary" onClick={() => goTo("beta")}><ArrowRight size={14} />打开 Beta &amp; RC</button></div>}
        {!isSample && release.rcReady && canStart && (
          <section className="release-create">
            <div><PackageCheck size={19} /><strong>{projectStage === "G6" || active?.status === "published" ? "准备下一个版本" : "创建发布候选"}</strong><small>RC 清单 {active?.rcManifestSha256.slice(0, 16) ?? release.releases[0]?.rcManifestSha256.slice(0, 16)}…</small></div>
            <input aria-label="发布版本号" value={version} onChange={(event) => setVersion(event.target.value)} placeholder="例如 v0.1.0" />
            <button className="release-primary" disabled={working || !version.trim()} onClick={() => void startRelease()}><Play size={15} />创建发布候选</button>
          </section>
        )}

        {active && (
          <>
            <section className="release-active-card">
              <div className="release-active-head"><div><small>ACTIVE RELEASE · {active.channel.toUpperCase()} · {active.visibility.toUpperCase()}</small><h3>{active.version}</h3><p>RC {active.rcVersion} · Build {active.buildId}</p></div><span>{statusLabel(active.status)}</span></div>
              {active.notes && <div className="release-error"><CircleAlert size={15} />{active.notes}</div>}
              <div className="release-evidence-grid">
                <div><small>RC MANIFEST SHA-256</small><code>{active.rcManifestSha256}</code></div>
                <div><small>PACKAGE TREE SHA-256</small><code>{active.packageSha256 ?? "尚未导出"}</code></div>
                <div><small>ARCHIVE SHA-256</small><code>{active.archiveSha256 ?? "无归档"}</code></div>
              </div>
              {needsExport && <div className="release-action-row"><small>导出与干净目录验证固定在底栏；未通过导出和启动验证的包不能进入 GO 决策。</small></div>}
              {active.status === "exported" && (
                <div className="release-decision">
                  <div><small>唯一待决问题</small><h3>是否批准 {active.version} 发布到 itch.io 的 windows / unlisted 频道？</h3><p><b>AI 推荐：</b>仅在你确认成品、残余风险和回退方案后 GO。</p><p><b>最强反证：</b>测试与 RC 通过不等于市场成功；发布后仍可能出现真实硬件与玩家环境问题。</p><p><b>授权范围：</b>单次发布 windows/unlisted；允许回退到上一版；热修只限阻断启动、数据损坏和已批准功能恢复。</p></div>
                  <textarea aria-label="GO 或 NO-GO 说明" rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="可写发布取舍、已知问题或 NO-GO 原因" />
                  <div><button className="release-go" disabled={working} onClick={() => void decide("go")}><Check size={15} />人工 GO · 批准发布</button><button className="release-no-go" disabled={working} onClick={() => void decide("no_go")}><CircleAlert size={15} />NO-GO · 不发布</button></div>
                </div>
              )}
              {active.status === "approved" && <div className="release-action-row"><small>GO 绑定包摘要 {active.approval?.artifactSha256.slice(0, 16)}…；发布动作固定在底栏。</small></div>}
              {published && <div className="release-published"><Check size={18} /><div><strong>频道已核对：{active.externalVersion} · windows · unlisted</strong><small>发布于 {active.publishedAt ? new Date(active.publishedAt).toLocaleString("zh-CN") : "—"} · 包目录 {active.packageDir}</small></div>{previousAvailable && <button className="release-rollback" disabled={working} onClick={() => void rollback()}><RotateCcw size={15} />回退到上一版</button>}</div>}
            </section>
            <section className="release-gate-card"><div><small>G5 GATE</small><h3>{g5?.status === "passed" ? "发布完成并经频道验证" : "发布尚未完成"}</h3>{g5?.status !== "passed" && g5?.blockers.length ? <ul>{g5.blockers.map((item) => <li key={item.code}><CircleAlert size={14} /><span><b>{item.title}</b>{item.message}</span></li>)}</ul> : <p>人工 GO、包哈希、频道版本与归档均已绑定。</p>}</div></section>
          </>
        )}

        <section className="release-history">
          <div><Archive size={18} /><strong>发布记录与回退链</strong><small>{release.releases.length} 条</small></div>
          {release.releases.length ? release.releases.map((item) => <article key={item.id}><span>{item.version}</span><strong>{statusLabel(item.status)}</strong><code>{item.packageSha256?.slice(0, 16) ?? "未导出"}</code>{item.externalVersion && <small>频道 {item.externalVersion}</small>}{item.rollbackReleaseId && <small>回退目标 {item.rollbackReleaseId}</small>}</article>) : <p>还没有发布候选。</p>}
        </section>
        </div>
        {!isSample && (
          <div className="room-command-dock">
            <div className="room-dock-copy">
              <small>G5 GATE · NEXT ACTION</small>
              <strong>{dockTitle}</strong>
              <span>{dockSummary}</span>
            </div>
            <div className="room-dock-actions">
              {needsExport && <button className="release-primary" disabled={working} onClick={() => void exportCandidate()}><PackageCheck size={15} />{working ? "Godot 导出与干净目录验证中…" : "导出并验证 Windows 发布包"}</button>}
              {active?.status === "approved" && <button className="release-primary" disabled={working} onClick={() => void publish()}><UploadCloud size={15} />{working ? "Butler 发布与频道核对中…" : "发布到 unlisted itch.io · windows"}</button>}
              {active?.status === "exported" && <span className="room-dock-state waiting">等待人工决定</span>}
              {published && <span className="room-dock-state done"><Check size={14} />频道已核对</span>}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
