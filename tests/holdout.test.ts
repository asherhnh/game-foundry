import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { HOLDOUT_PROJECT_ID } from "../src/core/holdout.js";
import { JugTrace } from "../src/core/balance-lab.js";

function cloneJugHumanTrace(
  runtime: ReturnType<typeof createFoundry>,
  templateId: string,
  newId: string,
  elapsedMs = 42_000
): string {
  const row = runtime.database.db.prepare("SELECT * FROM microlab_sessions WHERE id = ?").get(templateId) as Record<string, unknown>;
  const trace = JSON.parse(readFileSync(String(row.trace_path), "utf8")) as JugTrace;
  const tracePath = path.join(runtime.dataDir, "traces", `${newId}.json`);
  writeFileSync(
    tracePath,
    JSON.stringify(
      {
        ...trace,
        sessionId: newId,
        driverMode: "human",
        elapsedMs,
        actions: trace.actions.map((action) => ({ ...action, elapsedMs: Math.min(elapsedMs, 1200 + action.seq * 1400) }))
      },
      null,
      2
    ),
    "utf8"
  );
  runtime.database.db
    .prepare(
      `INSERT INTO microlab_sessions(
         id,project_id,scenario_id,experiment_id,preview_revision,variant,prototype_dir,trace_path,build_digest,
         engine_version,driver_mode,lab_kind,status,created_at,updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'jug_puzzle','launched',?,?)`
    )
    .run(
      newId,
      String(row.project_id),
      String(row.scenario_id),
      String(row.experiment_id),
      Number(row.preview_revision),
      String(row.variant),
      String(row.prototype_dir),
      tracePath,
      String(row.build_digest),
      String(row.engine_version),
      "human",
      new Date().toISOString(),
      new Date().toISOString()
    );
  return tracePath;
}

function createOpenScenario(runtime: ReturnType<typeof createFoundry>) {
  const state = runtime.graph.getState(HOLDOUT_PROJECT_ID);
  const mechanic = state.nodes.find((node) => node.id === "mechanic:jug")!;
  const simulation = { ...(mechanic.data.simulation as Record<string, unknown>), maxTurns: 9 };
  return runtime.iterations.createScenario({
    projectId: HOLDOUT_PROJECT_ID,
    name: "给经典 5/3 谜题多一回合",
    proposal: {
      mode: "demo",
      reply: "holdout test",
      patch: {
        id: "patch_holdout_start",
        baseRevision: state.project.revision,
        title: "给经典 5/3 谜题多一回合",
        rationale: "建立可实验的开放推演基线。",
        confidence: 1,
        assumptions: [],
        operations: [
          {
            kind: "update_node",
            id: mechanic.id,
            data: { simulation }
          }
        ]
      } as any,
      strongestCounterargument: "test",
      strongerAlternative: null
    }
  });
}

function createExperiment(runtime: ReturnType<typeof createFoundry>, scenarioId: string) {
  return runtime.experiments.create({
    projectId: HOLDOUT_PROJECT_ID,
    scenarioId,
    name: "玩家能否解出双壶量水",
    hypothesis: "玩家能在回合上限内得到目标水量，并出现真实计划行为。",
    targetPlayers: "首次接触谜题的玩家",
    positiveSignal: "解出目标并愿意重开",
    negativeSignal: "连续无效动作或未解出就退出",
    ambiguousSignal: "一次碰巧解出但无法解释"
  });
}

test("turn-based water-jug holdout reuses graph, scenarios, trace review, evidence and gates without heat rules", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-holdout-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const allowedTypes = new Set(["charter", "promise", "pillar", "loop", "mechanic", "system", "constraint", "assumption", "experiment", "evidence", "decision", "artifact"]);
    assert.ok(runtime.graph.listProjects().some((project) => project.id === HOLDOUT_PROJECT_ID));
    const holdoutState = runtime.graph.getState(HOLDOUT_PROJECT_ID);
    assert.ok(holdoutState.nodes.every((node) => allowedTypes.has(node.type)));
    assert.ok(!holdoutState.nodes.some((node) => node.id === "mechanic:overheat"));

    const scenario = createOpenScenario(runtime);
    const experiment = createExperiment(runtime, scenario.id);
    const scripted = runtime.balanceLab.runScriptedTrace(experiment.id);
    assert.equal(scripted.status, "captured");
    assert.equal(scripted.driverMode, "scripted");
    assert.equal(scripted.trace?.labKind, "jug_puzzle");
    assert.equal(scripted.summary?.solved, true);
    const repeatedScripted = runtime.balanceLab.runScriptedTrace(experiment.id);
    assert.equal(repeatedScripted.status, "captured");
    assert.equal(scripted.summary?.finalTurns, 6);
    assert.equal(scripted.summary?.optimalTurns, 6);
    assert.equal(scripted.trace?.actions.at(-1)?.stateAfter.a, 4);
    const registryViews = runtime.labs.listSessions(HOLDOUT_PROJECT_ID);
    assert.equal(registryViews.length, 2);
    assert.equal(registryViews[0].labId, "jug_puzzle");
    assert.equal(registryViews[0].summaryCards.length, 8);
    assert.deepEqual(registryViews[0].timeline.map((item) => item.label), [
      "填满大壶",
      "大→小",
      "倒空小壶",
      "大→小",
      "填满大壶",
      "大→小"
    ]);
    const descriptors = runtime.labs.descriptors(holdoutState);
    assert.equal(descriptors.find((item) => item.id === "jug_puzzle")?.active, true);
    assert.equal(descriptors.find((item) => item.id === "heat_loop")?.active, false);
    const technical = runtime.evidence.list(HOLDOUT_PROJECT_ID).find((item) => item.id === `ev:jug:${scenario.id}:r${scenario.previewRevision}`);
    assert.equal(technical?.kind, "technical");
    assert.equal(technical?.status, "passed");
    assert.equal(technical?.graphRevision, scenario.previewRevision);

    const calibration = await runtime.balanceLab.reviewSession(scripted.id);
    assert.equal(calibration.review.recommendation.recommendedSignal, "positive");
    assert.match(calibration.review.nextPatch?.patch.title ?? "", /7\/4/);
    await assert.rejects(
      () => runtime.balanceLab.decideSession(scripted.id, { decision: "confirm" }),
      /cannot enter human decision/
    );

    const humanId = `jug_human_r3_${Date.now()}`;
    cloneJugHumanTrace(runtime, scripted.id, humanId);
    const human = runtime.balanceLab.captureSession(humanId);
    assert.equal(human.status, "captured");
    assert.equal(human.summary?.solved, true);
    const reviewed = await runtime.balanceLab.reviewSession(humanId);
    assert.equal(reviewed.review.recommendation.recommendedSignal, "positive");
    assert.equal(reviewed.review.nextPatch?.patch.operations[0].kind, "update_node");
    runtime.experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "exit",
      elapsedSeconds: 52,
      behavior: "重新开始后按同一倒水计划解出目标",
      quote: "第二次知道先倒哪一步了。",
      signal: "positive"
    });
    const decided = await runtime.balanceLab.decideSession(humanId, { decision: "confirm" });
    assert.equal(decided.review.status, "confirmed");
    assert.equal(decided.scenario.layerCount, 2);
    assert.equal(decided.scenario.previewRevision, scenario.previewRevision + 1);
    assert.equal(decided.scenario.state.nodes.find((node) => node.id === "mechanic:jug")?.data.variant, "jug_ten");
    assert.equal(
      (decided.scenario.state.nodes.find((node) => node.id === "mechanic:jug")?.data.simulation as Record<string, unknown>).capacityA,
      7
    );
    assert.equal(runtime.experiments.get(experiment.id).bindingStale, true);
    assert.throws(
      () => runtime.balanceLab.runScriptedTrace(experiment.id),
      /current revision/
    );
    assert.equal(decided.experiment.observations.length, 2);
    const decidedTraceObservation = decided.experiment.observations.find((item) => item.sourceSessionId === humanId)!;
    assert.equal(decidedTraceObservation.sourceKind, "godot_window_trace");
    assert.match(decidedTraceObservation.behavior, /解出目标，用了 6 回合/);

    const completedOld = runtime.experiments.decideOutcome(experiment.id, "passed");
    assert.equal(completedOld.outcome, "passed");
    const oldPlayerEvidence = runtime.evidence.list(HOLDOUT_PROJECT_ID).find((item) => item.id === `ev:${experiment.id}:passed`);
    assert.equal(oldPlayerEvidence?.graphRevision, scenario.previewRevision);
    const afterOld = runtime.iterations.getScenario(scenario.id);
    assert.equal(afterOld.gates.find((gate) => gate.gate === "G1")?.status, "blocked");
    assert.equal(afterOld.gates.find((gate) => gate.gate === "G1")?.evidenceIds.includes(technical!.id), false);

    const currentExperiment = createExperiment(runtime, scenario.id);
    const currentScripted = runtime.balanceLab.runScriptedTrace(currentExperiment.id);
    const currentHumanId = `jug_human_r4_${Date.now()}`;
    cloneJugHumanTrace(runtime, currentScripted.id, currentHumanId);
    runtime.balanceLab.promoteSession(currentHumanId, { signal: "positive" });
    runtime.experiments.addObservation({
      experimentId: currentExperiment.id,
      participant: "P2",
      phase: "exit",
      elapsedSeconds: 57,
      behavior: "没有提示，再次解出目标并能复述倒水顺序",
      quote: "先填满 7 升壶，然后倒进 4 升壶。",
      signal: "positive"
    });
    runtime.experiments.decideOutcome(currentExperiment.id, "passed");
    const currentPreview = runtime.iterations.getScenario(scenario.id);
    assert.equal(currentPreview.gates.find((gate) => gate.gate === "G1")?.status, "passed");

    runtime.iterations.promote(scenario.id);
    const promoted = runtime.evidence.list(HOLDOUT_PROJECT_ID);
    assert.equal(promoted.find((item) => item.id === `ev:${currentExperiment.id}:passed`)?.scenarioId, null);
    assert.equal(promoted.find((item) => item.id === `ev:${experiment.id}:passed`)?.scenarioId, scenario.id);
    assert.equal(runtime.evidence.gates(HOLDOUT_PROJECT_ID).find((gate) => gate.gate === "G1")?.status, "passed");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
