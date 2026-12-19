export type VisualMetrics = {
  meanLuminance: number;
  meanChroma: number;
  nonBackgroundRatio: number;
  dominantColorShare: number;
  distinctCoarseColors: number;
};

export type VisualAnnotation = {
  brightness: "暗" | "中" | "亮";
  colorfulness: "低" | "中" | "高";
  visualDensity: "低" | "中" | "高";
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function analyzeRgba(data: Uint8ClampedArray | number[], width: number, height: number): VisualMetrics {
  const pixels = Math.floor(width * height);
  if (pixels <= 0 || data.length < pixels * 4) {
    return {
      meanLuminance: 0,
      meanChroma: 0,
      nonBackgroundRatio: 0,
      dominantColorShare: 1,
      distinctCoarseColors: 0
    };
  }
  let luminanceTotal = 0;
  let chromaTotal = 0;
  const buckets = new Map<number, number>();
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    const red = Number(data[offset]);
    const green = Number(data[offset + 1]);
    const blue = Number(data[offset + 2]);
    luminanceTotal += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    chromaTotal += Math.max(red, green, blue) - Math.min(red, green, blue);
    const key = ((red >> 5) << 10) | ((green >> 5) << 5) | (blue >> 5);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const dominant = Math.max(...buckets.values());
  const dominantColorShare = dominant / pixels;
  return {
    meanLuminance: Number((luminanceTotal / pixels).toFixed(2)),
    meanChroma: Number((chromaTotal / pixels).toFixed(2)),
    nonBackgroundRatio: Number((1 - dominantColorShare).toFixed(4)),
    dominantColorShare: Number(dominantColorShare.toFixed(4)),
    distinctCoarseColors: buckets.size
  };
}

export function changedPixelRatio(
  before: Uint8ClampedArray | number[],
  after: Uint8ClampedArray | number[],
  width: number,
  height: number,
  channelThreshold = 45
): number {
  const pixels = Math.floor(width * height);
  if (pixels <= 0 || before.length < pixels * 4 || after.length < pixels * 4) return 0;
  let changed = 0;
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    const difference =
      Math.abs(Number(before[offset]) - Number(after[offset])) +
      Math.abs(Number(before[offset + 1]) - Number(after[offset + 1])) +
      Math.abs(Number(before[offset + 2]) - Number(after[offset + 2]));
    if (difference > channelThreshold) changed += 1;
  }
  return Number((changed / pixels).toFixed(4));
}

export function annotateVisual(metrics: VisualMetrics): VisualAnnotation {
  return {
    brightness: metrics.meanLuminance < 45 ? "暗" : metrics.meanLuminance < 145 ? "中" : "亮",
    colorfulness: metrics.meanChroma < 18 ? "低" : metrics.meanChroma < 55 ? "中" : "高",
    visualDensity: metrics.nonBackgroundRatio < 0.12 ? "低" : metrics.nonBackgroundRatio < 0.35 ? "中" : "高"
  };
}

export function describeChangeRatio(ratio: number): "几乎无变化" | "小幅变化" | "明显变化" | "大幅变化" {
  const normalized = clamp01(ratio);
  if (normalized < 0.005) return "几乎无变化";
  if (normalized < 0.04) return "小幅变化";
  if (normalized < 0.15) return "明显变化";
  return "大幅变化";
}
