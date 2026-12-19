import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { createFoundry } from "../src/core/foundry.js";
import { DEMO_PROJECT_ID } from "../src/core/demo.js";

test("Godot micro lab runs a scenario policy and invalidates its evidence after a new layer", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-microlab-"));
  const runtime = createFoundry(root, { seed: true });
  const doctor = runtime.godot.doctor();
  if (!doctor.available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const director = new DemoDirectorGateway();
    const first = await director.propose("停手降温", runtime.graph.getState(DEMO_PROJECT_ID));
    const scenario = runtime.iterations.createScenario({
      projectId: DEMO_PROJECT_ID,
      name: first.patch.title,
      proposal: first
    });
    const run = runtime.microlab.runAuto(scenario.id, "threshold_85");
    assert.equal(run.status, "passed", `${run.stdout}\n${run.stderr}`);
    assert.equal(run.result?.variant, "passive_decay");
    assert.equal(run.result?.policy, "threshold_85");
    assert.ok(Number(run.result?.damage) > 0);
    const simulatedPassive = scenario.simulation?.strategies.find((strategy) => strategy.id === "threshold_85");
    assert.ok(simulatedPassive);
    assert.equal(run.result?.turns, scenario.simulation?.horizon);
    assert.equal(Number(run.result?.damage), simulatedPassive.damage);
    assert.equal(run.result?.attacks, simulatedPassive.attacks);
    assert.equal(run.result?.releases, simulatedPassive.releases);
    assert.equal(run.result?.waits, simulatedPassive.waits);
    assert.equal(run.result?.overheats, simulatedPassive.overheats);
    assert.ok(run.evidenceId);
    const repeatedAuto = runtime.microlab.runAuto(scenario.id, "threshold_85");
    assert.equal(repeatedAuto.evidenceId, run.evidenceId);
    const evidence = runtime.evidence.list(DEMO_PROJECT_ID).find((item) => item.id === run.evidenceId);
    assert.equal(evidence?.kind, "technical");
    assert.equal(evidence?.status, "passed");
    assert.equal(evidence?.scenarioId, scenario.id);
    const preview = runtime.iterations.getScenario(scenario.id);
    assert.equal(preview.gates.find((gate) => gate.gate === "G1")?.evidenceIds.includes(run.evidenceId!), true);

    const experiment = runtime.experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "停手降温是否可读",
      hypothesis: "玩家能看懂预警并主动停手。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "主动停手并重试",
      negativeSignal: "持续过热或放弃",
      ambiguousSignal: "完成但说不清原因"
    });
    runtime.experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "core_loop",
      elapsedSeconds: 35,
      behavior: "在危险预警后主动停手，并解释想等热量回落",
      quote: "我先等一下，不然会过热。",
      signal: "positive"
    });
    runtime.experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "core_loop",
      elapsedSeconds: 41,
      behavior: "看见危险预警后停手，并在热量回落后继续攻击",
      quote: "等它退一点再打更稳。",
      signal: "positive"
    });
    runtime.experiments.decideOutcome(experiment.id, "passed");
    const withHumanEvidence = runtime.iterations.getScenario(scenario.id);
    assert.equal(withHumanEvidence.gates.find((gate) => gate.gate === "G1")?.status, "passed");

    const second = await director.propose("改成积攒爆发", scenario.state);
    runtime.iterations.addLayer(scenario.id, second);
    const layered = runtime.iterations.getScenario(scenario.id);
    assert.equal(layered.gates.find((gate) => gate.gate === "G1")?.evidenceIds.includes(run.evidenceId!), false);
    assert.equal(layered.gates.find((gate) => gate.gate === "G1")?.status, "blocked");
    assert.ok(
      layered.gates.find((gate) => gate.gate === "G1")?.blockers.some((item) => item.code === "GF-G1-EVIDENCE-TECHNICAL")
    );

    const strategyExperiment = runtime.experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "积攒爆发是否退化成满热按键",
      hypothesis: "玩家会在释放和继续蓄热之间出现真实取舍。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "能说出一次延后或提前释放的理由",
      negativeSignal: "每次满热后立即释放",
      ambiguousSignal: "能完成但无法解释"
    });
    runtime.experiments.addObservation({
      experimentId: strategyExperiment.id,
      participant: "P1",
      phase: "core_loop",
      elapsedSeconds: 38,
      behavior: "每次都等热量满后立刻释放，从不继续贪刀",
      quote: "反正满了就按，没什么好想的。",
      signal: "negative"
    });
    const feedbackLayer = await runtime.experiments.generateNextLayer(strategyExperiment.id);
    assert.equal(feedbackLayer.scenario.layerCount, 3);
    assert.equal(
      feedbackLayer.scenario.state.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant,
      "opening_window"
    );
    const openingRun = runtime.microlab.runAuto(scenario.id);
    assert.equal(openingRun.status, "passed", `${openingRun.stdout}\n${openingRun.stderr}`);
    assert.equal(openingRun.policy, "opening_safe");
    assert.equal(openingRun.result?.variant, "opening_window");
    assert.ok(Number(openingRun.result?.openingReleases) > 0);
    const simulatedOpening = feedbackLayer.scenario.simulation?.strategies.find(
      (strategy) => strategy.id === "opening_safe"
    );
    assert.ok(simulatedOpening);
    assert.equal(openingRun.result?.turns, feedbackLayer.scenario.simulation?.horizon);
    assert.equal(Number(openingRun.result?.damage), simulatedOpening.damage);
    assert.equal(openingRun.result?.attacks, simulatedOpening.attacks);
    assert.equal(openingRun.result?.releases, simulatedOpening.releases);
    assert.equal(openingRun.result?.openingReleases, simulatedOpening.openingReleases);
    assert.equal(openingRun.result?.waits, simulatedOpening.waits);
    assert.equal(openingRun.result?.overheats, simulatedOpening.overheats);
    const openingEvidence = runtime.evidence.list(DEMO_PROJECT_ID).find((item) => item.id === openingRun.evidenceId);
    assert.equal(openingEvidence?.scenarioId, scenario.id);
    assert.equal(openingEvidence?.graphRevision, feedbackLayer.scenario.previewRevision);
    assert.equal(runtime.experiments.get(strategyExperiment.id).bindingStale, true);
    assert.throws(
      () => runtime.microlab.runScriptedTrace(strategyExperiment.id),
      /current revision/
    );
    assert.throws(
      () => runtime.microlab.launchWindow(scenario.id, strategyExperiment.id),
      /current revision/
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
