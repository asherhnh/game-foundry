import { useEffect, useState } from "react";

export function LabScreenshot({
  sessionId,
  kind,
  label
}: {
  sessionId: string;
  kind: "start" | "result";
  label: string;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
    if (!adminToken) return;
    void fetch(`/api/labs/sessions/${encodeURIComponent(sessionId)}/screenshots/${kind}`, {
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
  }, [sessionId, kind]);

  if (!url) return <div className="capture-shot-placeholder">正在校验截图摘要…</div>;
  return (
    <figure className="capture-shot">
      <img src={url} alt={`${label} · ${sessionId}`} />
      <figcaption>{label} · Godot 视口原图</figcaption>
    </figure>
  );
}
