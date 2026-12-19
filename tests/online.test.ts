import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway } from "../src/agent/production-worker.js";
import { createFoundry } from "../src/core/foundry.js";
import type { WelfareCategory } from "../src/core/beta.js";
import type { ReleaseToolkit } from "../src/core/release.js";

const worker: ProductionWorkerGateway = {
  async generate(input) {
    return {
      summary: `Online test artifact ${input.goal}`,
      files: [
        { path: "game/project.godot", content: `config_version=5\n\n[application]\n\nconfig/name="Online Test"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n` },
        { path: "game/main.tscn", content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="OnlineSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n` },
        { path: "game/main.gd", content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[online-test] ready")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n` }
      ],
      placeholders: []
    };
  }
};

class FakeReleaseToolkit implements ReleaseToolkit {
  channelVersion: string | null = null;
  doctor() {
    return {
      godot: { name: "Godot", available: true, path: "godot.exe", version: "4.7.2", source: "path" as const, exportTemplatesPresent: true, pinnedVersion: "4.7.2-stable", matchesPin: true, renderer: "gl_compatibility" as const, testFramework: "GdUnit4" as const, detail: "ready" },
      itch: { name: "Butler", available: true, path: "butler.exe", version: "fake", source: "path" as const, channel: "windows" as const, visibility: "unlisted" as const, credentialsPresent: true, pagePrepared: true, dryRunOnly: false, detail: "ready" }
    };
  }
  async exportWindows(input: any) {
    const packageDir = path.join(input.outputRoot, "package");
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(path.join(packageDir, "OnlineTest.exe"), `fake exe ${input.version}`, "utf8");
    writeFileSync(path.join(packageDir, "data.pck"), `fake pck ${input.version}`, "utf8");
    const archivePath = path.join(input.outputRoot, `online-${input.version}.zip`);
    writeFileSync(archivePath, `zip ${input.version}`, "utf8");
    return { ok: true, packageDir, archivePath, archiveSha256: createHash("sha256").update(readFileSync(archivePath)).digest("hex") };
  }
  async verifyPackage(input: any) { return { ok: existsSync(path.join(input.packageDir, "OnlineTest.exe")) }; }
  async publish(input: any) { this.channelVersion = input.version; return { ok: true, externalVersion: input.version }; }
  async channelStatus() { return { exists: Boolean(this.channelVersion), version: this.channelVersion, artifactSha256: null }; }
  async rollback(input: any) { return this.publish({ version: input.version, packageDir: input.packageDir }); }
}

const welfareCategories: WelfareCategory[] = ["manipulative_monetization", "addiction", "privacy_consent", "fairness_culture", "accessibility", "dark_patterns"];

async function preparePublished(runtime: ReturnType<typeof createFoundry>) {
  const project = runtime.graph.createProject("G6 线上迭代测试", undefined, { description: "线上反馈与热修测试" });
  runtime.graph.applyPatch(project.id, { id: "patch_online_node", baseRevision: 1, title: "建立证据主体", rationale: "online test", confidence: 0.8, assumptions: [], operations: [{ kind: "add_node", node: { id: "mechanic:beta", type: "mechanic", title: "核心循环", subtitle: "机制", data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" } } }] });
  runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
  runtime.production.startAlpha(project.id);
  const produced = await runtime.production.runWorkOrder(project.id, { goal: "生成线上迭代基线" });
  runtime.production.freezeAlpha(project.id);
  const buildId = produced.builds[0].id;
  runtime.beta.startBeta(project.id);
  let beta = runtime.beta.stateFor(project.id);
  for (const item of beta.tests) runtime.beta.updateTest(project.id, item.id, item.applicability === "required" ? { status: "passed", note: `Verified on ${buildId}` } : { status: "not_applicable", note: "当前离线单机构建不适用。" });
  for (const right of beta.rights) runtime.beta.updateAssetRight(project.id, right.id, { source: right.assetType === "ai" ? "Worker AI" : `项目自有 ${right.assetName}`, license: "项目自有", proofUri: `production/builds/${buildId}/MANIFEST.json`, aiGenerated: right.assetType === "ai", accepted: true });
  runtime.beta.prepareMaterials(project.id, { price: "$9.99", supportPath: "https://example.test/support" });
  for (const category of welfareCategories) runtime.beta.updateWelfare(project.id, category, "passed", "当前构建无该类阻断。");
  runtime.beta.freezeRC(project.id);
  return project;
}

async function publishVersion(runtime: ReturnType<typeof createFoundry>, projectId: string, version: string) {
  runtime.release.startRelease(projectId, version);
  const candidate = runtime.release.stateFor(projectId).activeRelease!;
  await runtime.release.exportCandidate(projectId, candidate.id);
  runtime.release.decideGo(projectId, candidate.id, "go", `approve ${version}`);
  return runtime.release.publish(projectId, candidate.id);
}

test("G6 deduplicates feedback, creates falsifiable iteration, auto-rolls back critical incidents, executes narrow hotfix, and passes after observation", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-online-"));
  const toolkit = new FakeReleaseToolkit();
  const runtime = createFoundry(root, { seed: false, productionWorker: worker, releaseToolkit: toolkit });
  try {
    const project = await preparePublished(runtime);
    await publishVersion(runtime, project.id, "v0.1.0");
    await publishVersion(runtime, project.id, "v0.2.0");
    assert.equal(runtime.graph.getProject(project.id).stage, "G6");
    assert.equal(runtime.release.stateFor(project.id).activeRelease?.version, "v0.2.0");

    let online = runtime.online.addFeedback(project.id, { source: "community", summary: "释放后的收招动作看不清", detail: "玩家两次提到不知道角色何时能再次操作", reporter: "player-7" });
    online = runtime.online.addFeedback(project.id, { source: "community", summary: "释放后的收招动作看不清", detail: "玩家两次提到不知道角色何时能再次操作", reporter: "player-7" });
    assert.equal(online.feedback.length, 1);
    const feedback = online.feedback[0];
    assert.throws(() => runtime.online.triageFeedback(project.id, feedback.id, { decision: "needs_evidence", category: "balance", severity: "S3" }), /缺少什么/);
    online = runtime.online.triageFeedback(project.id, feedback.id, { decision: "accepted", category: "balance", severity: "S3", note: "只验证收招可读性，不新增系统" });
    assert.equal(online.iterations.length, 1);
    assert.match(online.iterations[0].problemStatement, /可证伪问题/);
    assert.equal(online.iterations[0].status, "proposed");

    const inboxDir = path.join(project.workspacePath!, "feedback");
    mkdirSync(inboxDir, { recursive: true });
    writeFileSync(path.join(inboxDir, "inbox.json"), JSON.stringify([{ source: "store", summary: "窗口模式文本太小", detail: "1280x720", reporter: "p2" }, { source: "store", summary: "窗口模式文本太小", detail: "1280x720", reporter: "p2" }]), "utf8");
    const imported = runtime.online.importFeedbackInbox(project.id);
    assert.equal(imported.imported, 1);
    assert.equal(imported.skipped, 1);

    online = runtime.online.createIncident(project.id, { title: "v0.2 保存后崩溃并丢档", triggerType: "data_loss", severity: "S1", evidence: "3 reports" });
    const rollbackIncident = online.incidents[0];
    online = await runtime.online.mitigateIncident(project.id, rollbackIncident.id);
    assert.equal(online.incidents.find((item) => item.id === rollbackIncident.id)?.status, "rolled_back");
    assert.equal(toolkit.channelVersion, "v0.1.0");
    assert.equal(runtime.release.stateFor(project.id).activeRelease?.version, "v0.1.0");

    await publishVersion(runtime, project.id, "v0.3.0");
    online = runtime.online.createIncident(project.id, { title: "v0.3 启动崩溃", triggerType: "crash", severity: "S1", evidence: "crash.log" });
    const hotfixIncident = online.incidents.find((item) => item.status === "open")!;
    assert.throws(() => runtime.online.proposeHotfix(project.id, hotfixIncident.id, "新增首领", ["新增首领"]), /只允许范围/);
    online = runtime.online.proposeHotfix(project.id, hotfixIncident.id, "修复启动崩溃", ["阻断启动/崩溃修复"]);
    const hotfix = online.hotfixes[0];
    online = await runtime.online.executeHotfix(project.id, hotfix.id);
    const patched = online.hotfixes[0];
    assert.equal(patched.status, "patched");
    assert.equal(online.incidents.find((item) => item.id === hotfixIncident.id)?.status, "resolved");
    const hotfixRelease = runtime.release.stateFor(project.id).activeRelease!;
    assert.match(hotfixRelease.version, /hotfix\.1$/);
    assert.equal(toolkit.channelVersion, hotfixRelease.version);
    assert.equal(hotfixRelease.approval?.approvedBy, "Director AI");

    online = runtime.online.createIncident(project.id, { title: "疑似隐私问题", triggerType: "privacy", severity: "S1", evidence: "report" });
    const privacyIncident = online.incidents.find((item) => item.status === "open")!;
    assert.throws(() => runtime.online.proposeHotfix(project.id, privacyIncident.id, "自动热修隐私", ["已批准功能恢复到有效行为"]), /不在自动热修允许清单/);
    online = await runtime.online.mitigateIncident(project.id, privacyIncident.id);
    assert.equal(online.incidents.find((item) => item.id === privacyIncident.id)?.status, "rolled_back");
    assert.equal(toolkit.channelVersion, "v0.3.0");

    online = runtime.online.startObservation(project.id, { windowHours: 24, summary: "观察 v0.3 启动、核心路径与退出" });
    const observation = online.observations.find((item) => item.status === "watching")!;
    assert.equal(online.observationVerified, false);
    assert.ok(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G6")!.blockers.some((item) => item.code === "GF-G6-OBSERVATION"));
    assert.throws(() => runtime.online.closeObservation(project.id, observation.id, "passed", ""), /必须写明/);
    online = runtime.online.closeObservation(project.id, observation.id, "passed", "24h 内无新增 S1/S2，核心路径与回退正常。");
    assert.equal(online.observationVerified, true);
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G6")?.status, "passed");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("G6 external feedback connector requires a bearer token, deduplicates real HTTP items and never persists the secret", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-online-connector-"));
  const toolkit = new FakeReleaseToolkit();
  const runtime = createFoundry(root, { seed: false, productionWorker: worker, releaseToolkit: toolkit });
  const token = "connector-secret-token-9472";
  const items = [
    { source: "store", summary: "第一次攻击反馈不够明显", detail: "两名玩家没有注意到命中停顿", reporter: "r1" },
    { source: "community", summary: "暂停菜单的字太小", detail: "1280x720 窗口", reporter: "r2" },
    { source: "store", summary: "第一次攻击反馈不够明显", detail: "两名玩家没有注意到命中停顿", reporter: "r1" }
  ];
  const server = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ items }));
  });
  const previous = {
    url: process.env.FOUNDRY_FEEDBACK_URL,
    token: process.env.FOUNDRY_FEEDBACK_TOKEN,
    source: process.env.FOUNDRY_FEEDBACK_SOURCE
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address !== "object") throw new Error("Feedback connector fixture did not bind.");
    delete process.env.FOUNDRY_FEEDBACK_URL;
    delete process.env.FOUNDRY_FEEDBACK_TOKEN;
    delete process.env.FOUNDRY_FEEDBACK_SOURCE;
    const project = await preparePublished(runtime);
    await publishVersion(runtime, project.id, "v0.1.0");
    assert.equal(runtime.online.stateFor(project.id).connector.configured, false);
    await assert.rejects(() => runtime.online.syncExternalFeedback(project.id), /未配置/);

    process.env.FOUNDRY_FEEDBACK_URL = `http://127.0.0.1:${address.port}/reviews?api_key=query-secret`;
    process.env.FOUNDRY_FEEDBACK_TOKEN = token;
    process.env.FOUNDRY_FEEDBACK_SOURCE = "store";
    const status = runtime.online.stateFor(project.id);
    assert.equal(status.connector.configured, true);
    assert.equal(status.connector.endpoint, `http://127.0.0.1:${address.port}/reviews`);
    assert.equal(JSON.stringify(status).includes(token), false);
    assert.equal(JSON.stringify(status).includes("query-secret"), false);

    const first = await runtime.online.syncExternalFeedback(project.id);
    assert.equal(first.received, 3);
    assert.equal(first.imported, 2);
    assert.equal(first.skipped, 1);
    assert.equal(first.state.feedback.length, 2);
    assert.ok(first.state.feedback.some((item) => item.source === "community" && item.summary === "暂停菜单的字太小"));
    const second = await runtime.online.syncExternalFeedback(project.id);
    assert.equal(second.imported, 0);
    assert.equal(second.skipped, 3);
    const audit = runtime.graph.getAudit(project.id, 50);
    assert.equal(JSON.stringify(audit).includes(token), false);
    assert.equal(JSON.stringify(audit).includes("query-secret"), false);
    const syncAudit = audit.find((item) => item.command === "online.feedback.sync_external");
    assert.equal(syncAudit?.target, `http://127.0.0.1:${address.port}/reviews`);

    process.env.FOUNDRY_FEEDBACK_TOKEN = "wrong-secret-value";
    await assert.rejects(
      () => runtime.online.syncExternalFeedback(project.id),
      (error: unknown) => error instanceof Error && /HTTP 401/.test(error.message) && !error.message.includes("wrong-secret-value")
    );
  } finally {
    for (const [key, value] of [
      ["FOUNDRY_FEEDBACK_URL", previous.url],
      ["FOUNDRY_FEEDBACK_TOKEN", previous.token],
      ["FOUNDRY_FEEDBACK_SOURCE", previous.source]
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
