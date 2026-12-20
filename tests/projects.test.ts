import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";

test("fresh install separates sample templates from user projects and has no active project", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-projects-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const projects = runtime.graph.listProjects(true);
    assert.equal(projects.length, 3);
    assert.ok(projects.every((project) => project.isSample));
    assert.deepEqual(
      projects.map((project) => project.id).sort(),
      ["demo_ember", "demo_pulse", "holdout_lantern_jug"]
    );
    assert.equal(runtime.graph.getActiveProjectId(), null);
    assert.throws(() => runtime.graph.renameProject(runtime.demoProjectId, "我的项目"), /示例项目/);
    assert.throws(() => runtime.graph.archiveProject(runtime.demoProjectId), /示例项目/);
    assert.throws(() => runtime.graph.deleteProject(runtime.demoProjectId, "Ember Ring"), /示例项目/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("project lifecycle supports create, clone graph-only template, rename, archive, restore and confirmed delete", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-project-lifecycle-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const blank = runtime.graph.createProject("  我的新游戏  ", undefined, {
      description: "单人项目"
    });
    assert.equal(blank.name, "我的新游戏");
    assert.equal(blank.revision, 1);
    assert.equal(blank.isSample, false);
    assert.equal(blank.description, "单人项目");
    assert.ok(blank.workspacePath?.startsWith(path.join(root, "workspaces")));
    runtime.graph.setActiveProjectId(blank.id);
    assert.equal(runtime.graph.getActiveProjectId(), blank.id);
    assert.equal(runtime.graph.getNodes(blank.id).length, 0);

    const pulse = runtime.graph.cloneProject(runtime.pulseProjectId, "节拍新作", "从 Pulse 开始");
    assert.equal(pulse.isSample, false);
    assert.equal(pulse.revision, 2);
    assert.ok(pulse.workspacePath?.startsWith(path.join(root, "workspaces")));
    const sourceState = runtime.graph.getState(runtime.pulseProjectId);
    const clonedState = runtime.graph.getState(pulse.id);
    assert.equal(clonedState.nodes.length, sourceState.nodes.length);
    assert.equal(clonedState.edges.length, sourceState.edges.length);
    assert.equal(clonedState.nodes.find((node) => node.type === "charter")?.title, "节拍新作");
    assert.deepEqual(
      clonedState.edges.map((edge) => edge.id).sort(),
      sourceState.edges.map((edge) => edge.id).sort()
    );
    assert.equal(runtime.iterations.listScenarios(pulse.id).length, 0);
    assert.equal(runtime.experiments.list(pulse.id).length, 0);
    assert.equal(runtime.evidence.list(pulse.id).length, 0);
    assert.equal(runtime.tournaments.list(pulse.id).length, 0);
    assert.equal(runtime.labs.listSessions(pulse.id).length, 0);

    assert.throws(() => runtime.graph.cloneProject(runtime.pulseProjectId, "节拍新作"), /同名/);
    assert.throws(() => runtime.graph.renameProject(blank.id, "   "), /不能为空/);
    const renamed = runtime.graph.renameProject(blank.id, "改名为正式项目");
    assert.equal(renamed.name, "改名为正式项目");
    const described = runtime.graph.updateProjectMeta(blank.id, { description: "  一句话说明这个项目最值得验证的体验。  " });
    assert.equal(described.name, "改名为正式项目");
    assert.equal(described.description, "一句话说明这个项目最值得验证的体验。");
    assert.equal(runtime.graph.updateProjectMeta(blank.id, { name: "正式项目", description: "" }).description, "");
    assert.throws(() => runtime.graph.updateProjectMeta(blank.id, { description: "x".repeat(401) }), /400/);
    assert.throws(() => runtime.graph.updateProjectMeta(runtime.demoProjectId, { description: "示例不可改" }), /示例项目/);
    assert.throws(() => runtime.graph.updateProjectMeta(blank.id, {}), /没有需要更新/);
    runtime.graph.setActiveProjectId(pulse.id);
    const archived = runtime.graph.archiveProject(pulse.id);
    assert.ok(archived.archivedAt);
    assert.equal(runtime.graph.getActiveProjectId(), null);
    assert.equal(runtime.graph.listProjects(false).some((project) => project.id === pulse.id), false);
    assert.equal(runtime.graph.listProjects(true).some((project) => project.id === pulse.id), true);
    assert.throws(() => runtime.graph.setActiveProjectId(pulse.id), /归档项目/);

    const restored = runtime.graph.restoreProject(pulse.id);
    assert.equal(restored.archivedAt, null);
    runtime.graph.setActiveProjectId(pulse.id);

    const scenario = runtime.iterations.createScenario({
      projectId: pulse.id,
      name: "将被级联删除的推演",
      proposal: (await runtime.director.propose("试试节拍", clonedState))
    });
    assert.ok(scenario.id);
    const materialized = runtime.pulseLab.materialize(scenario.id);
    assert.ok(materialized.prototypeDir.startsWith(pulse.workspacePath!));
    const customWorkspace = path.join(root, "custom-projects", "renamed-project");
    const updatedWorkspace = runtime.graph.updateProjectWorkspace(blank.id, customWorkspace);
    assert.equal(updatedWorkspace.workspacePath, customWorkspace);
    assert.equal(path.dirname(customWorkspace), path.dirname(updatedWorkspace.workspacePath!));
    assert.throws(
      () => runtime.graph.cloneProject(runtime.pulseProjectId, "目录冲突", "", customWorkspace),
      /已被项目/
    );
    assert.throws(() => runtime.graph.deleteProject(pulse.id, pulse.name), /先归档/);
    runtime.graph.archiveProject(pulse.id);
    assert.throws(() => runtime.graph.deleteProject(pulse.id, "错误名称"), /不一致/);
    runtime.graph.deleteProject(pulse.id, pulse.name);
    assert.equal(runtime.graph.listProjects(true).some((project) => project.id === pulse.id), false);
    assert.throws(() => runtime.iterations.getScenario(scenario.id), /Unknown scenario/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
