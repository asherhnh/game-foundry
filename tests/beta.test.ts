import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry } from "../src/core/foundry.js";
import type { WelfareCategory } from "../src/core/beta.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    return {
      summary: `Alpha build for ${input.goal}`,
      files: [
        {
          path: "game/project.godot",
          content: `config_version=5\n\n[application]\n\nconfig/name="Beta Test"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`
        },
        {
          path: "game/main.tscn",
          content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ProductionSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
        },
        {
          path: "game/main.gd",
          content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[foundry-beta-test] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n`
        }
      ],
      placeholders: [{ item: "占位图标", replacementPlan: "Beta 前替换", dueAt: "G4-1" }]
    };
  }
};

const welfareCategories: WelfareCategory[] = [
  "manipulative_monetization",
  "addiction",
  "privacy_consent",
  "fairness_culture",
  "accessibility",
  "dark_patterns"
];

test("G4 Beta closes test matrix, S1/S2, rights, materials and welfare before freezing a unique immutable RC", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-beta-"));
  const runtime = createFoundry(root, { seed: false, productionWorker: worker });
  try {
    const project = runtime.graph.createProject("G4 Beta 测试", undefined, { description: "用于 Beta 与 RC 验收" });
    runtime.graph.applyPatch(project.id, {
      id: "patch_beta_node",
      baseRevision: 1,
      title: "建立 G4 证据主体",
      rationale: "为 RC 证据提供有效节点。",
      confidence: 0.8,
      assumptions: [],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "mechanic:beta",
            type: "mechanic",
            title: "核心循环",
            subtitle: "机制",
            data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" }
          }
        }
      ]
    });
    runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
    runtime.production.startAlpha(project.id);
    const produced = await runtime.production.runWorkOrder(project.id, { goal: "构建 G4 Beta 构建基线" });
    assert.equal(produced.builds.length, 1);
    runtime.production.freezeAlpha(project.id, "Alpha freeze for Beta");
    assert.equal(runtime.graph.getProject(project.id).stage, "G4");
    const buildId = produced.builds[0].id;

    const started = runtime.beta.startBeta(project.id);
    assert.equal(started.beta?.status, "active");
    assert.ok(started.tests.filter((item) => item.applicability === "required").length >= 9);
    assert.equal(started.tests.filter((item) => item.applicability === "conditional").length, 6);
    assert.equal(started.rights.length, 7);
    assert.equal(started.beta?.welfare.length, 6);
    assert.ok(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G4")!.blockers.some((item) => item.code === "GF-G4-RC"));

    let state = runtime.beta.addTest(project.id, { title: "手柄热插拔后输入不丢失", applicability: "required" });
    const customRequired = state.tests.find((item) => item.title === "手柄热插拔后输入不丢失")!;
    assert.equal(customRequired.category, "project_specific");
    assert.equal(customRequired.status, "not_run");
    assert.equal(customRequired.buildId, buildId);
    assert.ok(state.freezeBlockers.some((item) => item.includes("手柄热插拔后输入不丢失")));
    state = runtime.beta.addTest(project.id, { title: "低配显卡 30 FPS", applicability: "conditional" });
    const customConditional = state.tests.find((item) => item.title === "低配显卡 30 FPS")!;
    assert.equal(customConditional.category, "project_specific");
    assert.throws(() => runtime.beta.addTest(project.id, { title: "手柄热插拔后输入不丢失", applicability: "required" }), /同名/);
    assert.throws(() => runtime.beta.addTest(project.id, { title: "   ", applicability: "required" }), /不能为空/);
    assert.throws(() => runtime.beta.removeTest(project.id, started.tests[0].id), /只能移除项目自定义测试/);
    state = runtime.beta.removeTest(project.id, customConditional.id);
    assert.equal(state.tests.some((item) => item.id === customConditional.id), false);
    assert.equal(state.tests.some((item) => item.id === customRequired.id), true);

    state = await runtime.beta.captureStoreMedia(project.id);
    assert.equal(state.media?.buildId, buildId);
    assert.match(state.media!.screenshot.sha256, /^[a-f0-9]{64}$/);
    assert.ok(state.media!.screenshot.width > 0 && state.media!.screenshot.height > 0);
    assert.ok(state.media!.screenshot.bytes > 1000);
    assert.ok(state.media!.video.frames >= 30);
    assert.ok(state.media!.video.durationSeconds >= 1);
    assert.match(state.media!.video.sha256, /^[a-f0-9]{64}$/);
    assert.equal(existsSync(runtime.beta.storeMediaFile(project.id, "screenshot")!), true);
    assert.equal(existsSync(runtime.beta.storeMediaFile(project.id, "video")!), true);
    assert.ok(runtime.evidence.list(project.id).some((item) => item.report.summary.includes("真实采集商店截图")));
    state = await runtime.beta.captureStoreMedia(project.id);
    assert.equal(
      runtime.evidence.list(project.id).filter((item) => item.id.startsWith(`ev:store-media:${buildId}:`)).length >= 2,
      true
    );

    for (const item of state.tests) {
      state =
        item.applicability === "required"
          ? runtime.beta.updateTest(project.id, item.id, { status: "passed", note: `Verified on ${buildId}` })
          : runtime.beta.updateTest(project.id, item.id, { status: "not_applicable", note: "当前本地离线单机构建不包含该功能。" });
    }
    assert.equal(state.tests.find((item) => item.id === customRequired.id)?.status, "passed");
    assert.equal(state.freezeBlockers.some((item) => item.includes("测试矩阵")), false);

    state = runtime.beta.addDefect(project.id, { summary: "启动后黑屏", severity: "S1", details: "Windows 11 首次启动" });
    const critical = state.defects[0];
    assert.throws(() => runtime.beta.dispositionDefect(project.id, critical.id, { status: "deferred", note: "以后修" }), /S1\/S2/);
    state = runtime.beta.dispositionDefect(project.id, critical.id, { status: "verified", note: "修复后完整回归通过", regressionBuildId: buildId });
    state = runtime.beta.addDefect(project.id, { summary: "HUD 文案轻微重叠", severity: "S3" });
    const minor = state.defects.find((item) => item.severity === "S3")!;
    assert.throws(() => runtime.beta.dispositionDefect(project.id, minor.id, { status: "deferred", note: "" }), /理由/);
    state = runtime.beta.dispositionDefect(project.id, minor.id, { status: "deferred", note: "不影响理解，Beta 后修复" });
    assert.equal(state.defects.every((defect) => defect.status !== "open"), true);

    for (const right of state.rights) {
      state = runtime.beta.updateAssetRight(project.id, right.id, {
        source: right.assetType === "ai" ? "Worker AI structured bundle" : `项目内部 ${right.assetName}`,
        license: right.assetType === "ai" ? "项目自有；模型输出经人工验收" : "CC0 / 项目自有",
        proofUri: `production/builds/${buildId}/MANIFEST.json`,
        aiGenerated: right.assetType === "ai",
        accepted: true,
        restriction: ""
      });
    }
    assert.equal(state.rights.every((right) => right.accepted), true);

    state = runtime.beta.prepareMaterials(project.id, { price: "$9.99", supportPath: "https://example.test/support" });
    assert.ok(state.beta?.materials.evidenceArtifacts.length);
    assert.ok(state.beta?.materials.evidenceArtifacts.some((item) => item.endsWith("STORE_MEDIA_MANIFEST.json")));
    assert.ok(state.beta?.materials.evidenceArtifacts.some((item) => item.endsWith("recording.avi")));
    assert.equal(state.beta?.materials.evidenceArtifacts.every((item) => existsSync(path.resolve(project.workspacePath!, item))), true);

    for (const category of welfareCategories) {
      state = runtime.beta.updateWelfare(project.id, category, "passed", "当前构建无对应风险；G5 发布前再次核对。");
    }
    assert.equal(state.readyToFreeze, true);
    assert.deepEqual(state.freezeBlockers, []);
    assert.ok(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G4")!.blockers.some((item) => item.code === "GF-G4-RC"));

    const frozen = runtime.beta.freezeRC(project.id, "唯一候选通过 G4 验收");
    assert.equal(frozen.beta?.status, "rc_frozen");
    assert.ok(frozen.beta?.manifest?.sha256);
    assert.match(frozen.beta!.manifest!.sha256, /^[a-f0-9]{64}$/);
    assert.equal(existsSync(frozen.beta!.manifest!.path), true);
    const disk = JSON.parse(readFileSync(frozen.beta!.manifest!.path, "utf8")) as {
      sha256: string;
      snapshot: { storeMedia: { manifestSha256: string; screenshotSha256: string; videoSha256: string } };
    };
    assert.equal(disk.sha256, frozen.beta!.manifest!.sha256);
    assert.equal(disk.snapshot.storeMedia.manifestSha256, state.media!.manifestSha256);
    assert.equal(disk.snapshot.storeMedia.videoSha256, state.media!.video.sha256);
    assert.equal(runtime.graph.getProject(project.id).stage, "G4");
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G4")?.status, "passed");
    assert.ok(runtime.evidence.list(project.id).some((item) => item.kind === "verifier"));
    assert.ok(runtime.evidence.list(project.id).some((item) => item.kind === "rights"));
    assert.throws(() => runtime.beta.updateTest(project.id, state.tests[0].id, { status: "failed" }), /RC 已冻结/);
    assert.throws(() => runtime.beta.addTest(project.id, { title: "太晚添加的测试", applicability: "required" }), /RC 已冻结/);
    assert.throws(() => runtime.beta.removeTest(project.id, customRequired.id), /RC 已冻结/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
