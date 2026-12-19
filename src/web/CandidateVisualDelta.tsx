import { useEffect, useState } from "react";
import {
  analyzeRgba,
  annotateVisual,
  changedPixelRatio,
  describeChangeRatio,
  VisualMetrics
} from "./visual-analysis";

type LoadedFrame = {
  url: string;
  metrics: VisualMetrics;
  pixels: Uint8ClampedArray;
};

const ANALYSIS_WIDTH = 240;
const ANALYSIS_HEIGHT = 135;

async function loadFrame(sessionId: string, kind: "start" | "result", adminToken: string): Promise<LoadedFrame | null> {
  const response = await fetch(`/api/labs/sessions/${encodeURIComponent(sessionId)}/screenshots/${kind}`, {
    headers: { "x-foundry-token": adminToken }
  });
  if (!response.ok) return null;
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = ANALYSIS_WIDTH;
  canvas.height = ANALYSIS_HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    return null;
  }
  context.drawImage(bitmap, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  bitmap.close();
  const pixels = context.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT).data;
  return {
    url: URL.createObjectURL(blob),
    metrics: analyzeRgba(pixels, ANALYSIS_WIDTH, ANALYSIS_HEIGHT),
    pixels
  };
}

export function CandidateVisualDelta({
  sessionId,
  label,
  blindCode,
  participant,
  hasStart,
  hasResult
}: {
  sessionId: string;
  label: string;
  blindCode: string;
  participant: string;
  hasStart: boolean;
  hasResult: boolean;
}) {
  const [start, setStart] = useState<LoadedFrame | null>(null);
  const [result, setResult] = useState<LoadedFrame | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    async function load() {
      const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
      if (!adminToken) {
        setLoading(false);
        return;
      }
      const [startFrame, resultFrame] = await Promise.all([
        hasStart ? loadFrame(sessionId, "start", adminToken) : Promise.resolve(null),
        hasResult ? loadFrame(sessionId, "result", adminToken) : Promise.resolve(null)
      ]);
      for (const frame of [startFrame, resultFrame]) {
        if (frame?.url) urls.push(frame.url);
      }
      if (!active) {
        urls.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      setStart(startFrame);
      setResult(resultFrame);
      setLoading(false);
    }
    void load().catch(() => setLoading(false));
    return () => {
      active = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [sessionId, hasStart, hasResult]);

  const changeRatio =
    start && result ? changedPixelRatio(start.pixels, result.pixels, ANALYSIS_WIDTH, ANALYSIS_HEIGHT) : null;
  const startAnnotation = start ? annotateVisual(start.metrics) : null;
  const resultAnnotation = result ? annotateVisual(result.metrics) : null;

  return (
    <div className="decision-candidate-media">
      <div>
        <small>{blindCode} · 最新一轮 {participant}</small>
        <strong>{label}</strong>
      </div>
      <div className="visual-frame-pair">
        <figure className="visual-frame">
          {start ? <img src={start.url} alt={`${label} 开场`} /> : <div className="capture-shot-placeholder">{loading ? "加载中…" : "无开场截图"}</div>}
          <figcaption>开场</figcaption>
        </figure>
        <figure className="visual-frame">
          {result ? <img src={result.url} alt={`${label} 结果`} /> : <div className="capture-shot-placeholder">无结果帧</div>}
          <figcaption>结果</figcaption>
        </figure>
      </div>
      {startAnnotation && start && (
        <div className="visual-facts">
          <span><b>开场</b> 亮度 {startAnnotation.brightness} · 色彩 {startAnnotation.colorfulness} · 信息密度 {startAnnotation.visualDensity} · 非背景 {Math.round(start.metrics.nonBackgroundRatio * 100)}%</span>
          {resultAnnotation && result && (
            <span><b>结果</b> 亮度 {resultAnnotation.brightness} · 色彩 {resultAnnotation.colorfulness} · 信息密度 {resultAnnotation.visualDensity} · 非背景 {Math.round(result.metrics.nonBackgroundRatio * 100)}%</span>
          )}
          {changeRatio !== null && <span><b>开场→结果</b> {describeChangeRatio(changeRatio)} · {Math.round(changeRatio * 100)}% 像素发生明显变化</span>}
        </div>
      )}
      <p className="visual-boundary">仅描述像素可见差异，不判断美丑、可读性优劣或玩家喜好；最终由人决定。</p>
    </div>
  );
}
