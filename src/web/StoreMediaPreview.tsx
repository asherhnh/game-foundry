import { useEffect, useState } from "react";

export function StoreMediaPreview({
  projectId,
  kind,
  label
}: {
  projectId: string;
  kind: "screenshot" | "video";
  label: string;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
    if (!adminToken) return;
    void fetch(`/api/beta/media/${encodeURIComponent(projectId)}/${kind}`, {
      headers: { "x-foundry-token": adminToken }
    })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.blob();
      })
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
  }, [projectId, kind]);

  if (!url) return <div className="beta-empty">正在校验真实画面摘要…</div>;
  if (kind === "screenshot") {
    return (
      <figure className="store-media-shot">
        <img src={url} alt={`${label} · 当前 Alpha 构建真实截图`} />
        <figcaption>{label} · Godot Movie Maker 真实视口原帧</figcaption>
      </figure>
    );
  }
  return (
    <a className="store-media-video" href={url} download="game-foundry-capture.avi">
      打开／下载真实录屏 AVI（{label}）
    </a>
  );
}
