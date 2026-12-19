import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProductionWorkerGateway, ProductionWorkerInput } from "../src/agent/production-worker.js";
import { createFoundry } from "../src/core/foundry.js";

function goodGodotFiles(input: ProductionWorkerInput) {
  const goal = input.goal.replace(/[\r\n"]/g, " ").slice(0, 120);
  return {
    summary: `Worker produced production artifact for ${goal}`,
    files: [
      {
        path: "game/project.godot",
        content: `config_version=5\n\n[application]\n\nconfig/name="Production Test"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`
      },
      {
        path: "game/main.tscn",
        content: `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1_worker"]\n\n[node name="ProductionSlice" type="Node2D"]\nscript = ExtResource("1_worker")\n`
      },
      {
        path: "game/main.gd",
        content: `extends Node2D\n\nfunc _ready() -> void:\n\tprint("[foundry-test] production ready ${goal}")\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:\n\t\tget_tree().quit()\n`
      }
    ],
    placeholders: [
      { item: "最终图标", replacementPlan: "Beta 前替换为正式绘制图标", dueAt: "G4-2" }
    ]
  };
}

const fakeWorker: ProductionWorkerGateway = {
  async generate(input) {
    if (input.goal.includes("ESCAPE")) {
      return {
        summary: "malicious path",
        files: [{ path: "../outside.gd", content: "extends Node" }],
        placeholders: []
      };
    }
    if (input.goal.includes("INVALID")) {
      const good = goodGodotFiles(input);
      good.files[2].content = "extends Node2D\nfunc _ready(:\n\tpass\n";
      good.placeholders = [];
      return good;
    }
    return goodGodotFiles(input);
  }
};

test("G3 production runs WorkOrder through scoped Worker, independent Verifier, Integrator, immutable builds and Alpha freeze", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-production-"));
  const runtime = createFoundry(root, { seed: false, productionWorker: fakeWorker });
  try {
    const project = runtime.graph.createProject("G3 生产测试", undefined, {
      description: "可玩的单人动作原型"
    });
    runtime.graph.applyPatch(project.id, {
      id: "patch_production_node",
      baseRevision: 1,
      title: "建立生产目标节点",
      rationale: "测试生产构建证据绑定。",
      confidence: 0.8,
      assumptions: [],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "mechanic:production",
            type: "mechanic",
            title: "核心循环",
            subtitle: "机制",
            data: { playerVerb: "选择并执行", tension: "风险与收益", feedback: "画面与音效反馈" }
          }
        }
      ]
    });
    runtime.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
    const before = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G3")!;
    assert.ok(before.blockers.some((item) => item.code === "GF-G3-ALPHA-START"));

    const alpha = runtime.production.startAlpha(project.id);
    assert.equal(alpha.alpha?.status, "active");
    assert.ok(alpha.alpha!.betaRiskTests.length >= 3);
    assert.equal(alpha.readyToFreeze, false);

    const escaped = await runtime.production.runWorkOrder(project.id, { goal: "ESCAPE attempted write" });
    assert.equal(escaped.workOrders[0].status, "failed");
    assert.match(escaped.workOrders[0].error ?? "", /越出允许目录/);
    assert.equal(existsSync(path.join(project.workspacePath!, "outside.gd")), false);
    assert.equal(escaped.builds.length, 0);

    const invalid = await runtime.production.runWorkOrder(project.id, { goal: "INVALID Godot script" });
    assert.equal(invalid.workOrders[0].status, "rejected");
    assert.match(invalid.workOrders[0].error ?? "", /Godot|脚本|Parse|验证/i);
    assert.equal(invalid.builds.filter((build) => build.status === "integrated").length, 0);
    assert.equal(invalid.builds.some((build) => build.status === "integrated"), false);

    const produced = await runtime.production.runWorkOrder(project.id, {
      goal: "交付可启动、带真实输入的 Alpha 垂直切片"
    });
    const integrated = produced.workOrders.find((order) => order.status === "integrated")!;
    assert.ok(integrated);
    assert.ok(integrated.buildId);
    assert.equal(produced.builds.length, 1);
    const build = produced.builds[0];
    assert.equal(build.status, "integrated");
    assert.match(build.artifactSha256, /^[a-f0-9]{64}$/);
    assert.equal(build.manifest.workOrderId, integrated.id);
    assert.equal(existsSync(path.join(build.directory, "game", "project.godot")), true);
    assert.equal(existsSync(path.join(build.directory, "MANIFEST.json")), true);
    const manifest = JSON.parse(readFileSync(path.join(build.directory, "MANIFEST.json"), "utf8")) as {
      treeSha256: string;
      verifier: { verified: boolean; godot: { exitCode: number } };
    };
    assert.equal(manifest.treeSha256, build.artifactSha256);
    assert.equal(manifest.verifier.verified, true);
    assert.equal(manifest.verifier.godot.exitCode, 0);
    assert.equal(produced.alpha?.currentBuildId, build.id);
    assert.equal(produced.alpha?.placeholders.length, 1);
    assert.match(produced.alpha!.placeholders[0].replacementPlan, /正式/);

    const roles = runtime.database.db.prepare("SELECT role, status FROM agent_runs WHERE project_id = ? ORDER BY rowid").all(project.id) as Array<{ role: string; status: string }>;
    assert.ok(roles.some((run) => run.role === "WORKER" && run.status === "succeeded"));
    assert.ok(roles.some((run) => run.role === "INTEGRATOR" && run.status === "succeeded"));
    assert.ok(roles.some((run) => run.role === "VERIFIER" && run.status === "passed"));
    const grants = runtime.grants.list(project.id);
    assert.ok(grants.some((grant) => grant.action === "fs.write" && grant.usedCount === 3));
    assert.ok(grants.some((grant) => grant.action === "git.write" && grant.usedCount === 3));
    assert.ok(grants.some((grant) => grant.action === "tests.run" && grant.usedCount === 1));
    const job = runtime.jobs.list(project.id).find((item) => item.state === "succeeded");
    assert.ok(job);
    const workerPolicy = runtime.database.db
      .prepare("SELECT tools_policy_json FROM agent_runs WHERE project_id = ? AND role = 'WORKER' AND status = 'succeeded'")
      .get(project.id) as { tools_policy_json: string };
    const policy = JSON.parse(workerPolicy.tools_policy_json) as {
      osSandbox: string;
      sandboxAttestation: { appContainerSid: string; capabilityCount: number; networkCapabilities: string };
    };
    assert.equal(policy.osSandbox, "windows-appcontainer");
    assert.match(policy.sandboxAttestation.appContainerSid, /^S-1-15-2-/);
    assert.equal(policy.sandboxAttestation.capabilityCount, 0);
    assert.equal(policy.sandboxAttestation.networkCapabilities, "none");
    assert.equal(
      existsSync(path.join(project.workspacePath!, "production", "work-orders", integrated.id, "sandbox", "worker-receipt.json")),
      true
    );

    assert.ok(produced.freezeBlockers.length === 0);
    const g3BeforeFreeze = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G3")!;
    assert.ok(g3BeforeFreeze.blockers.some((item) => item.code === "GF-G3-FREEZE"));
    const frozen = runtime.production.freezeAlpha(project.id, "Alpha 构建通过生产链验收");
    assert.equal(frozen.alpha?.status, "frozen");
    assert.equal(runtime.graph.getProject(project.id).stage, "G4");
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G3")?.status, "passed");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
