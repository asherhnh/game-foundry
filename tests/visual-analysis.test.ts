import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeRgba,
  annotateVisual,
  changedPixelRatio,
  describeChangeRatio
} from "../src/web/visual-analysis.js";

test("visual analysis reports deterministic pixel facts without aesthetic judgment", () => {
  const dark = new Uint8ClampedArray([
    10, 10, 10, 255,
    10, 10, 10, 255,
    10, 10, 10, 255,
    10, 10, 10, 255
  ]);
  const darkMetrics = analyzeRgba(dark, 2, 2);
  assert.equal(darkMetrics.meanLuminance, 10);
  assert.equal(darkMetrics.meanChroma, 0);
  assert.equal(darkMetrics.nonBackgroundRatio, 0);
  assert.equal(darkMetrics.distinctCoarseColors, 1);
  assert.deepEqual(annotateVisual(darkMetrics), { brightness: "暗", colorfulness: "低", visualDensity: "低" });

  const twoTone = new Uint8ClampedArray([
    0, 0, 0, 255,
    200, 120, 40, 255,
    0, 0, 0, 255,
    200, 120, 40, 255
  ]);
  const metrics = analyzeRgba(twoTone, 2, 2);
  assert.equal(metrics.dominantColorShare, 0.5);
  assert.equal(metrics.nonBackgroundRatio, 0.5);
  assert.equal(metrics.distinctCoarseColors, 2);
  assert.equal(annotateVisual(metrics).visualDensity, "高");

  const changed = new Uint8ClampedArray([
    255, 255, 255, 255,
    255, 255, 255, 255,
    255, 255, 255, 255,
    255, 255, 255, 255
  ]);
  assert.equal(changedPixelRatio(dark, dark, 2, 2), 0);
  assert.equal(changedPixelRatio(dark, changed, 2, 2), 1);
  assert.equal(describeChangeRatio(0), "几乎无变化");
  assert.equal(describeChangeRatio(0.02), "小幅变化");
  assert.equal(describeChangeRatio(0.08), "明显变化");
  assert.equal(describeChangeRatio(0.3), "大幅变化");
});
