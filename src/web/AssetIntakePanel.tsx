import { useEffect, useState } from "react";
import { Check, FileAudio, Image as ImageIcon, ScanSearch, X } from "lucide-react";

export type AssetCandidate = {
  id: string;
  projectId: string;
  sha256: string;
  kind: "image" | "audio" | "unknown";
  originalName: string;
  rawPath: string;
  cleanedPath: string | null;
  bytes: number;
  metadata: Record<string, unknown>;
  status: "pending_human" | "accepted" | "rejected";
  source: string;
  license: string;
  aiGenerated: boolean | null;
  role: string;
  reason: string;
};

export type AssetProviderDoctor = {
  name: string;
  configured: boolean;
  command: string | null;
  detail: string;
};

type Draft = { role: string; source: string; license: string; aiGenerated: boolean; rejectReason: string };

function CandidatePreview({ projectId, candidate }: { projectId: string; candidate: AssetCandidate }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const token = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
    if (!token || !candidate.cleanedPath) return;
    void fetch(`/api/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(candidate.id)}/cleaned`, {
      headers: { "x-foundry-token": token }
    })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob || !active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, candidate.id, candidate.cleanedPath]);
  if (!candidate.cleanedPath) return <div className="asset-intake-bad">技术校验未通过</div>;
  if (!url) return <div className="asset-intake-placeholder">正在校验清理后摘要…</div>;
  return candidate.kind === "image" ? <img src={url} alt={`${candidate.originalName} 清理后候选`} /> : <audio controls src={url} />;
}

export function AssetIntakePanel({
  projectId,
  assets,
  provider,
  working,
  onGenerate,
  onScan,
  onDecide
}: {
  projectId: string;
  assets: AssetCandidate[];
  provider: AssetProviderDoctor;
  working: boolean;
  onScan: () => void;
  onGenerate: (input: { prompt: string; kind: "image" | "audio"; count: number }) => void;
  onDecide: (
    candidateId: string,
    decision:
      | { decision: "accept"; role: string; source: string; license: string; aiGenerated: boolean }
      | { decision: "reject"; reason: string }
  ) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<"image" | "audio">("image");
  const [count, setCount] = useState(1);
  const pending = assets.filter((item) => item.status === "pending_human").length;
  const accepted = assets.filter((item) => item.status === "accepted").length;
  return (
    <section className="beta-section asset-intake">
      <div className="beta-section-title">
        <div><ScanSearch size={18} /><strong>05 · AI 素材收件与人工验收</strong><small>{pending} 待审 · {accepted} 已接受 · {assets.length} 总计</small></div>
        <button className="beta-secondary" disabled={working} onClick={onScan}><ScanSearch size={14} />扫描 assets/inbox</button>
      </div>
      <p className="asset-intake-help">把外部 AI 工具的 PNG 或 16-bit PCM WAV 放进项目 <code>assets/inbox/</code>。平台独立校验 CRC/结构、去重、清理 PNG 尾部垃圾与 WAV 静音并统一峰值；技术通过不等于好看，接受时必须登记用途、来源、授权与是否 AI 生成。</p>
      <div className={`asset-provider-box ${provider.configured ? "ready" : "blocked"}`}>
        <div><strong>{provider.name} · {provider.configured ? "已配置" : "未配置"}</strong><small>{provider.detail}</small></div>
        {provider.configured && <div className="asset-provider-form">
          <input aria-label="素材生成提示词" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="描述要生成的游戏素材；不要要求复制受版权保护的角色或商标" />
          <select aria-label="生成素材类型" value={kind} onChange={(event) => setKind(event.target.value as "image" | "audio")}><option value="image">PNG 图像</option><option value="audio">WAV 音频</option></select>
          <select aria-label="生成候选数量" value={count} onChange={(event) => setCount(Number(event.target.value))}>{[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value} 个候选</option>)}</select>
          <button disabled={working || !prompt.trim()} onClick={() => onGenerate({ prompt, kind, count })}>生成候选并送入技术筛选</button>
        </div>}
      </div>
      {!assets.length && <p className="beta-empty">收件箱尚无候选。平台不会用程序图形冒充 AI 素材；没有真实生成结果时保持为空。</p>}
      <div className="asset-intake-grid">
        {assets.map((candidate) => {
          const draft = drafts[candidate.id] ?? {
            role: candidate.role,
            source: candidate.source,
            license: candidate.license,
            aiGenerated: candidate.aiGenerated ?? true,
            rejectReason: candidate.status === "rejected" ? candidate.reason : ""
          };
          const update = (patch: Partial<Draft>) => setDrafts({ ...drafts, [candidate.id]: { ...draft, ...patch } });
          const canAccept = Boolean(candidate.cleanedPath && draft.role.trim() && draft.source.trim() && draft.license.trim());
          return (
            <article key={candidate.id} className={`asset-intake-card status-${candidate.status}`}>
              <div className="asset-intake-preview">
                {candidate.kind === "image" ? <ImageIcon size={15} /> : <FileAudio size={15} />}
                <CandidatePreview projectId={projectId} candidate={candidate} />
              </div>
              <div className="asset-intake-body">
                <div><strong>{candidate.originalName}</strong><span>{candidate.kind} · {candidate.status}</span></div>
                <small>SHA-256 {candidate.sha256}</small>
                {candidate.cleanedPath && <small>清理后 {candidate.bytes} 字节 · {JSON.stringify(candidate.metadata)}</small>}
                {candidate.status === "rejected" && <p className="asset-intake-bad">{candidate.reason}</p>}
                {candidate.status === "accepted" && <p className="asset-intake-ok">用途：{candidate.role} · {candidate.source} · {candidate.license} · {candidate.aiGenerated ? "AI 生成" : "非 AI"}</p>}
                {candidate.status !== "accepted" && candidate.cleanedPath && (
                  <>
                    <div className="asset-intake-fields">
                      <input aria-label={`${candidate.originalName} 用途`} value={draft.role} onChange={(event) => update({ role: event.target.value })} placeholder="用途：角色 / UI / VFX / SFX / 音乐" />
                      <input aria-label={`${candidate.originalName} 来源`} value={draft.source} onChange={(event) => update({ source: event.target.value })} placeholder="生成工具 / 模型 / 作者" />
                      <input aria-label={`${candidate.originalName} 授权`} value={draft.license} onChange={(event) => update({ license: event.target.value })} placeholder="授权或项目自有依据" />
                      <label><input type="checkbox" aria-label={`${candidate.originalName} AI 生成`} checked={draft.aiGenerated} onChange={(event) => update({ aiGenerated: event.target.checked })} />AI 生成</label>
                    </div>
                    <div className="asset-intake-actions">
                      <button disabled={working || !canAccept} onClick={() => onDecide(candidate.id, { decision: "accept", role: draft.role, source: draft.source, license: draft.license, aiGenerated: draft.aiGenerated })}><Check size={14} />接受候选</button>
                      <input aria-label={`${candidate.originalName} 拒绝理由`} value={draft.rejectReason} onChange={(event) => update({ rejectReason: event.target.value })} placeholder="拒绝理由" />
                      <button disabled={working || !draft.rejectReason.trim()} onClick={() => onDecide(candidate.id, { decision: "reject", reason: draft.rejectReason })}><X size={14} />拒绝</button>
                    </div>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
