import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry } from "../src/core/foundry.js";
import type { WelfareCategory } from "../src/core/beta.js";
import type {
  ChannelStatusResult,
  ExportPackageResult,
  PublishResult,
  ReleaseToolkit,
  VerifyPackageResult
} from "../src/core/release.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    return {
      summary: `Release test artifact for ${input.goal}`,
      files: [
        {
          path: "game/project.godot",
          content: `config_version=5\n\n[application]\n\nconfig/name="Release Test"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`
        },
        {
          path: "game/main.tscn",
          content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ReleaseSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
        },
        {
          path: "game/main.gd",
          content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[release-test] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n`
        }
      ],
      placeholders: []
    };
  }
};

class FakeReleaseToolkit implements ReleaseToolkit {
  channelVersion: string | null = null;
  publishCalls: Array<{ version: string; packageDir: string }> = [];
  exportCalls = 0;
  rollbackCalls = 0;

  doctor() {
    return {
      godot: {
        name: "Godot 4 + GdUnit4",
        available: true,
        path: "C:/fake/godot.exe",
        version: "4.7.2",
        source: "path" as const,
        exportTemplatesPresent: true,
        pinnedVersion: "4.7.2-stable",
        matchesPin: true,
        renderer: "gl_compatibility" as const,
        testFramework: "GdUnit4" as const,
        detail: "fake godot ready"
      },
      itch: {
        name: "itch.io / Butler",
        available: true,
        path: "C:/fake/butler.exe",
        version: "fake",
        source: "path" as const,
        channel: "windows" as const,
        visibility: "unlisted" as const,
        credentialsPresent: true,
        pagePrepared: true,
        dryRunOnly: false,
        detail: "fake butler ready"
      }
    };
  }

  async exportWindows(input: any): Promise<ExportPackageResult> {
    this.exportCalls += 1;
    const packageDir = path.join(input.outputRoot, "package");
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(path.join(packageDir, "ReleaseTest.exe"), `fake exe ${input.version}`, "utf8");
    writeFileSync(path.join(packageDir, "data.pck"), `fake pck ${input.version}`, "utf8");
    const archivePath = path.join(input.outputRoot, `release-${input.version}.zip`);
    writeFileSync(archivePath, `zip ${input.version}`, "utf8");
    return {
      ok: true,
      packageDir,
      archivePath,
      archiveSha256: createHash("sha256").update(readFileSync(archivePath)).digest("hex")
    };
  }

  async verifyPackage(input: any): Promise<VerifyPackageResult> {
    return { ok: existsSync(path.join(input.packageDir, "ReleaseTest.exe")) };
  }

  async publish(input: any): Promise<PublishResult> {
    this.publishCalls.push({ version: input.version, packageDir: input.packageDir });
    this.channelVersion = input.version;
    return { ok: true, externalVersion: input.version };
  }

  async channelStatus(_input: any): Promise<ChannelStatusResult> {
    return { exists: Boolean(this.channelVersion), version: this.channelVersion, artifactSha256: null };
  }

  async rollback(input: any): Promise<PublishResult> {
    this.rollbackCalls += 1;
    return this.publish({ version: input.version, packageDir: input.packageDir });
  }
}

const welfareCategories: WelfareCategory[] = [
  "manipulative_monetization",
  "addiction",
  "privacy_consent",
  "fairness_culture",
  "accessibility",
  "dark_patterns"
];

async function prepareFrozenRc(runtime: ReturnType<typeof createFoundry>) {
  const project = runtime.graph.createProject("G5 发布测试", undefined, { description: "发布候选测试" });
  runtime.graph.applyPatch(project.id, {
    id: "patch_release_node",
    baseRevision: 1,
    title: "建立发布证据主体",
    rationale: "用于 release 测试。",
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
  const produced = await runtime.production.runWorkOrder(project.id, { goal: "构建 release 测试 Alpha" });
  runtime.production.freezeAlpha(project.id);
  const buildId = produced.builds[0].id;
  runtime.beta.startBeta(project.id);
  let state = runtime.beta.stateFor(project.id);
  for (const item of state.tests) {
    runtime.beta.updateTest(
      project.id,
      item.id,
      item.applicability === "required"
        ? { status: "passed", note: `Verified on ${buildId}` }
        : { status: "not_applicable", note: "当前本地离线单机构建不适用。" }
    );
  }
  for (const right of state.rights) {
    runtime.beta.updateAssetRight(project.id, right.id, {
      source: right.assetType === "ai" ? "Worker AI" : `项目自有 ${right.assetName}`,
      license: "项目自有",
      proofUri: `production/builds/${buildId}/MANIFEST.json`,
      aiGenerated: right.assetType === "ai",
      accepted: true
    });
  }
  runtime.beta.prepareMaterials(project.id, { price: "$9.99", supportPath: "https://example.test/support" });
  for (const category of welfareCategories) runtime.beta.updateWelfare(project.id, category, "passed", "当前构建无该类阻断。");
  runtime.beta.freezeRC(project.id, "RC frozen for release test");
  assert.equal(runtime.graph.getProject(project.id).stage, "G4");
  return project;
}

test("G5 release requires RC integrity, clean export, human GO, verified Butler publish and supports rollback", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-release-"));
  const toolkit = new FakeReleaseToolkit();
  const runtime = createFoundry(root, { seed: false, productionWorker: worker, releaseToolkit: toolkit });
  try {
    const project = await prepareFrozenRc(runtime);
    const started = runtime.release.startRelease(project.id, "v0.1.0");
    assert.equal(runtime.graph.getProject(project.id).stage, "G5");
    const first = started.activeRelease!;
    assert.equal(first.status, "preparing");
    assert.throws(() => runtime.release.decideGo(project.id, first.id, "go"), /导出包/);

    const rcPath = runtime.beta.stateFor(project.id).beta!.manifest!.path;
    const rcOriginal = readFileSync(rcPath, "utf8");
    writeFileSync(rcPath, rcOriginal.replace('"rc-1"', '"tampered"'), "utf8");
    await assert.rejects(() => runtime.release.exportCandidate(project.id, first.id), /RC 已失效/);
    writeFileSync(rcPath, rcOriginal, "utf8");

    const exported = await runtime.release.exportCandidate(project.id, first.id);
    assert.equal(exported.activeRelease?.status, "exported");
    assert.match(exported.activeRelease!.packageSha256!, /^[a-f0-9]{64}$/);
    assert.equal(existsSync(path.join(exported.activeRelease!.packageDir, "ReleaseTest.exe")), true);
    assert.ok(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G5")!.blockers.some((item) => item.code === "GF-G5-PUBLISH"));
    await assert.rejects(() => runtime.release.publish(project.id, first.id), /GO/);

    runtime.release.decideGo(project.id, first.id, "go", "批准 unlisted 测试发布");
    const published = await runtime.release.publish(project.id, first.id);
    assert.equal(published.activeRelease?.status, "published");
    assert.equal(published.activeRelease?.externalVersion, "v0.1.0");
    assert.equal(toolkit.channelVersion, "v0.1.0");
    assert.equal(runtime.graph.getProject(project.id).stage, "G6");
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G5")?.status, "passed");
    assert.equal(runtime.evidence.list(project.id).some((item) => item.report.releaseId === first.id && item.kind === "technical"), true);

    runtime.release.startRelease(project.id, "v0.2.0");
    const second = runtime.release.stateFor(project.id).activeRelease!;
    await runtime.release.exportCandidate(project.id, second.id);
    runtime.release.decideGo(project.id, second.id, "go", "批准第二次测试发布");
    const secondPublished = await runtime.release.publish(project.id, second.id);
    assert.equal(secondPublished.activeRelease?.version, "v0.2.0");
    assert.equal(secondPublished.releases.find((item) => item.version === "v0.1.0")?.status, "archived");
    assert.equal(toolkit.publishCalls.length, 2);

    const rolledBack = await runtime.release.rollback(project.id, second.id);
    assert.equal(rolledBack.releases.find((item) => item.version === "v0.2.0")?.status, "rolled_back");
    assert.equal(rolledBack.releases.find((item) => item.version === "v0.1.0")?.status, "published");
    assert.equal(rolledBack.releases.find((item) => item.version === "v0.2.0")?.rollbackReleaseId, first.id);
    assert.equal(toolkit.channelVersion, "v0.1.0");
    assert.equal(toolkit.rollbackCalls, 1);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
