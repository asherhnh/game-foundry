import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { DEMO_PROJECT_ID } from "../src/core/demo.js";
import { createFoundry } from "../src/core/foundry.js";
import { MicroLabTrace, recommendTraceSignal } from "../src/core/microtrace.js";

async function setupExperiment(runtime: ReturnType<typeof createFoundry>, title = "停手降温") {
  const director = new DemoDirectorGateway();
  const proposal = await director.propose(title, runtime.graph.getState(DEMO_PROJECT_ID));
  const scenario = runtime.iterations.createScenario({
    projectId: DEMO_PROJECT_ID,
    name: "trace scenario",
    proposal
  });
  const experiment = runtime.experiments.create({
    projectId: DEMO_PROJECT_ID,
    scenarioId: scenario.id,
    name: "真实窗口轨迹能否进入实验",
    hypothesis: "轨迹应记录真实语义动作，脚本回放不得冒充玩家证据。",
    targetPlayers: "首次接触玩家",
    positiveSignal: "能说出一次具体判断",
    negativeSignal: "固定循环或提前退出",
    ambiguousSignal: "能完成但无法解释"
  });
  return { scenario, experiment };
}

function cloneTraceSession(
  runtime: ReturnType<typeof createFoundry>,
  templateId: string,
  newId: string,
  mutate: (trace: MicroLabTrace) => MicroLabTrace,
  rowDriverMode?: "human" | "scripted"
): string {
  const row = runtime.database.db.prepare("SELECT * FROM microlab_sessions WHERE id = ?").get(templateId) as Record<string, unknown>;
  const trace = JSON.parse(readFileSync(String(row.trace_path), "utf8")) as MicroLabTrace;
  const tracePath = path.join(runtime.dataDir, "traces", `${newId}.json`);
  writeFileSync(tracePath, JSON.stringify(mutate({ ...trace, sessionId: newId }), null, 2), "utf8");
  runtime.database.db
    .prepare(
      `INSERT INTO microlab_sessions(
         id,project_id,scenario_id,experiment_id,preview_revision,variant,prototype_dir,trace_path,build_digest,
         engine_version,driver_mode,status,created_at,updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'launched',?,?)`
    )
    .run(
      newId,
      String(row.project_id),
      String(row.scenario_id),
      row.experiment_id === null ? null : String(row.experiment_id),
      Number(row.preview_revision),
      String(row.variant),
      String(row.prototype_dir),
      tracePath,
      String(row.build_digest),
      String(row.engine_version),
      rowDriverMode ?? String(row.driver_mode),
      new Date().toISOString(),
      new Date().toISOString()
    );
  return tracePath;
}

test("real Godot scripted trace is captured, hash-bound and never promoted as human evidence", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-microtrace-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const { experiment } = await setupExperiment(runtime);
    const session = runtime.microlab.runScriptedTrace(experiment.id, "threshold_85");
    assert.equal(session.status, "captured");
    assert.equal(session.driverMode, "scripted");
    assert.equal(session.trace?.driverMode, "scripted");
    assert.equal(session.trace?.schemaVersion, 1);
    assert.equal(session.trace?.clock, "monotonic_ms_since_window_ready");
    assert.equal(session.trace?.terminalReason, "completed");
    assert.equal(session.trace?.droppedEvents, 0);
    assert.equal(session.trace?.actions.length, 18);
    assert.equal(session.trace?.attempts.length, 1);
    assert.equal(session.trace?.attempts[0].finishReason, "horizon_reached");
    assert.equal(session.summary?.acceptedActions, 18);
    assert.equal(session.summary?.terminalReason, "completed");
    assert.match(session.traceSha256 ?? "", /^[a-f0-9]{64}$/);
    assert.equal(runtime.microlab.captureSession(session.id).traceSha256, session.traceSha256);
    assert.equal(runtime.microlab.listSessions(DEMO_PROJECT_ID, experiment.id).length, 1);
    const registryView = runtime.labs.listSessions(DEMO_PROJECT_ID).find((view) => view.session.id === session.id);
    assert.equal(registryView?.labId, "heat_loop");
    assert.equal(registryView?.summaryCards.length, 8);
    const demoDescriptors = runtime.labs.descriptors(runtime.graph.getState(DEMO_PROJECT_ID));
    assert.equal(demoDescriptors.find((item) => item.id === "heat_loop")?.active, true);
    assert.equal(demoDescriptors.find((item) => item.id === "jug_puzzle")?.active, false);
    const calibration = await runtime.microlab.reviewSession(session.id);
    assert.equal(calibration.review.status, "proposed");
    assert.equal(calibration.review.recommendation.recommendedSignal, "positive");
    assert.ok(calibration.review.recommendation.limitations.some((item) => /脚本驱动/.test(item)));
    assert.ok(calibration.review.nextPatch);
    assert.equal(runtime.iterations.getScenario(session.scenarioId).layerCount, 1);
    assert.throws(() => runtime.microlab.promoteSession(session.id, { signal: "positive" }), /cannot be promoted/);
    await assert.rejects(() => runtime.microlab.decideSession(session.id, { decision: "confirm" }), /cannot enter human decision/);
    assert.equal(runtime.experiments.get(experiment.id).observations.length, 0);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("validated human window trace promotes once, drives evidence, and rejects tamper or stale revisions", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-microtrace-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const { experiment } = await setupExperiment(runtime);
    const scenario = runtime.iterations.getScenario(experiment.scenarioId!);
    const seedSession = runtime.microlab.runScriptedTrace(experiment.id, "threshold_85");
    assert.equal(seedSession.status, "captured");

    const humanId = `trace_fixture_human_${Date.now()}`;
    cloneTraceSession(runtime, seedSession.id, humanId, (trace) => ({
      ...trace,
      driverMode: "human",
      elapsedMs: 12345,
      actions: trace.actions.map((action) => ({ ...action, elapsedMs: Math.min(12345, action.elapsedMs + 500) }))
    }), "human");
    const screenshotDir = path.join(root, ".foundry", "screenshots");
    mkdirSync(screenshotDir, { recursive: true });
    writeFileSync(
      path.join(screenshotDir, `${humanId}-start.png`),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2SJ8AAAAASUVORK5CYII=",
        "base64"
      )
    );
    const human = runtime.microlab.captureSession(humanId);
    assert.equal(human.status, "captured");
    assert.equal(human.driverMode, "human");
    assert.equal(human.stale, false);
    assert.match(human.screenshots.start?.sha256 ?? "", /^[a-f0-9]{64}$/);
    assert.equal(human.screenshots.result, null);
    assert.match(runtime.microlab.screenshotPath(humanId, "start") ?? "", new RegExp(`${humanId}-start\\.png$`));
    assert.equal(human.review, null);
    const reviewed = await runtime.microlab.reviewSession(humanId);
    assert.equal(reviewed.review.status, "proposed");
    assert.equal(reviewed.review.recommendation.recommendedSignal, "positive");
    assert.ok(reviewed.review.recommendation.confidence >= 0.55);
    assert.ok(reviewed.review.recommendation.evidenceFor.some((item) => /没有提前退出/.test(item)));
    assert.match(reviewed.review.recommendation.strongestCounterargument, /单次窗口采样/);
    assert.match(reviewed.review.nextPatch?.patch.title ?? "", /有限反击/);
    assert.equal(runtime.iterations.getScenario(scenario.id).layerCount, 1);
    assert.equal(runtime.experiments.get(experiment.id).observations.length, 0);
    runtime.experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "exit",
      elapsedSeconds: 44,
      behavior: "无提示完成同一条核心路径并主动重试",
      quote: "下一次想试试不一样的节奏。",
      signal: "positive"
    });

    const decided = await runtime.microlab.decideSession(humanId, { decision: "confirm" });
    assert.equal(decided.review.status, "confirmed");
    assert.equal(decided.finalSignal, "positive");
    assert.equal(decided.scenario.layerCount, 2);
    assert.equal(
      decided.scenario.state.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant,
      "staged_burst"
    );
    assert.equal(decided.scenario.patches.at(-1)?.id, decided.proposal.patch.id);
    assert.equal(decided.session.observationId, decided.observationId);
    assert.equal(decided.experiment.observations.length, 2);
    const observation = decided.experiment.observations.find((item) => item.sourceSessionId === humanId)!;
    assert.equal(observation.sourceKind, "godot_window_trace");
    assert.equal(observation.sourceSessionId, humanId);
    assert.equal(observation.participant, "P1");
    assert.equal(observation.elapsedSeconds, 12);
    assert.match(observation.behavior, /真实 Godot 窗口操作 18 次/);
    const duplicate = await runtime.microlab.decideSession(humanId, { decision: "confirm" });
    assert.equal(duplicate.observationId, decided.observationId);
    assert.equal(duplicate.scenario.layerCount, 2);
    assert.equal(runtime.experiments.get(experiment.id).observations.length, 2);
    await assert.rejects(
      () => runtime.microlab.decideSession(humanId, { decision: "override", signal: "negative" }),
      /already decided/
    );

    const completed = runtime.experiments.decideOutcome(experiment.id, "passed");
    assert.equal(completed.outcome, "passed");
    const evidence = runtime.evidence.list(DEMO_PROJECT_ID).find((item) => item.id === `ev:${experiment.id}:passed`);
    assert.deepEqual(evidence?.report.sourceSessionIds, [humanId]);
    assert.equal(
      (evidence?.report.observations as Array<Record<string, unknown>>).find((item) => item.sourceSessionId === humanId)?.sourceKind,
      "godot_window_trace"
    );

    const tamperedId = `trace_fixture_tampered_${Date.now()}`;
    cloneTraceSession(runtime, seedSession.id, tamperedId, (trace) => ({
      ...trace,
      buildDigest: "0".repeat(64)
    }));
    const tampered = runtime.microlab.captureSession(tamperedId);
    assert.equal(tampered.status, "rejected");
    assert.match(tampered.error ?? "", /binding mismatch: buildDigest/);

    const invalidId = `trace_fixture_invalid_${Date.now()}`;
    cloneTraceSession(runtime, seedSession.id, invalidId, (trace) => {
      const invalid = { ...trace, driverMode: "bot" };
      return invalid as unknown as MicroLabTrace;
    });
    const invalid = runtime.microlab.captureSession(invalidId);
    assert.equal(invalid.status, "rejected");
    assert.match(invalid.error ?? "", /schema validation failed/);

    const crashedId = `trace_fixture_crashed_${Date.now()}`;
    const template = runtime.database.db
      .prepare("SELECT * FROM microlab_sessions WHERE id = ?")
      .get(seedSession.id) as Record<string, unknown>;
    runtime.database.db
      .prepare(
        `INSERT INTO microlab_sessions(
           id,project_id,scenario_id,experiment_id,preview_revision,variant,prototype_dir,trace_path,build_digest,
           engine_version,driver_mode,pid,status,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'launched',?,?)`
      )
      .run(
        crashedId,
        String(template.project_id),
        String(template.scenario_id),
        String(template.experiment_id),
        Number(template.preview_revision),
        String(template.variant),
        String(template.prototype_dir),
        path.join(runtime.dataDir, "traces", `${crashedId}.json`),
        String(template.build_digest),
        String(template.engine_version),
        "human",
        2_147_483_647,
        new Date().toISOString(),
        new Date().toISOString()
      );
    const crashed = runtime.microlab.captureSession(crashedId);
    assert.equal(crashed.status, "rejected");
    assert.match(crashed.error ?? "", /没有写出可校验的轨迹/);

    const staleExperiment = runtime.experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "修订变化后旧轨迹失效",
      hypothesis: "旧修订的轨迹不能算到新修订头上。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "预期",
      negativeSignal: "问题",
      ambiguousSignal: "未知"
    });
    const staleSeed = runtime.microlab.runScriptedTrace(staleExperiment.id, "threshold_85");
    const staleHumanId = `trace_fixture_stale_human_${Date.now()}`;
    cloneTraceSession(
      runtime,
      staleSeed.id,
      staleHumanId,
      (trace) => ({ ...trace, driverMode: "human", elapsedMs: 4100 }),
      "human"
    );
    const freshDirector = new DemoDirectorGateway();
    const beforeLayer = runtime.iterations.getScenario(scenario.id);
    const nextLayer = await freshDirector.propose("停手降温", beforeLayer.state);
    runtime.iterations.addLayer(scenario.id, nextLayer);
    const stale = runtime.microlab.captureSession(staleHumanId);
    assert.equal(stale.status, "captured");
    assert.equal(stale.stale, true);
    assert.throws(() => runtime.microlab.promoteSession(staleHumanId, { signal: "negative" }), /revision changed/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Director trace review recommends, human can override once, and the next layer uses the overridden signal", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-microtrace-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const { experiment } = await setupExperiment(runtime);
    const seed = runtime.microlab.runScriptedTrace(experiment.id, "threshold_85");
    assert.ok(seed.trace);
    const negativeTrace: MicroLabTrace = {
      ...seed.trace,
      driverMode: "human",
      terminalReason: "quit_before_completion",
      elapsedMs: 3200,
      actions: [1, 2, 3, 4].map((seq) => ({
        seq,
        attempt: 1,
        logicalTurn: seq,
        elapsedMs: seq * 700,
        action: "attack" as const,
        accepted: true,
        heatBefore: (seq - 1) * 27,
        heatAfter: seq === 4 ? 25 : seq * 27,
        damage: seq === 4 ? 0 : 10,
        opening: false,
        overheated: seq === 4
      })),
      attempts: [
        {
          ...seed.trace.attempts[0],
          elapsedMs: 3200,
          logicalTurns: 4,
          damage: 30,
          attacks: 4,
          releases: 0,
          openingReleases: 0,
          waits: 0,
          overheats: 1,
          maxHeat: 108,
          finished: false,
          finishReason: "quit_before_completion"
        }
      ]
    };
    const negativeRecommendation = recommendTraceSignal(negativeTrace);
    assert.equal(negativeRecommendation.recommendedSignal, "negative");
    assert.ok(negativeRecommendation.evidenceAgainst.some((item) => /提前退出/.test(item)));
    assert.ok(negativeRecommendation.evidenceFor.some((item) => /过热发生后/.test(item)) === false);

    const humanId = `trace_fixture_override_${Date.now()}`;
    cloneTraceSession(
      runtime,
      seed.id,
      humanId,
      (trace) => ({ ...trace, driverMode: "human", elapsedMs: 7800 }),
      "human"
    );
    const reviewed = await runtime.microlab.reviewSession(humanId);
    assert.equal(reviewed.review.recommendation.recommendedSignal, "positive");
    const decided = await runtime.microlab.decideSession(humanId, { decision: "override", signal: "negative" });
    assert.equal(decided.finalSignal, "negative");
    assert.equal(decided.review.status, "overridden");
    assert.equal(decided.experiment.observations[0].signal, "negative");
    assert.equal(decided.experiment.observations[0].sourceKind, "godot_window_trace");
    assert.equal(decided.scenario.layerCount, 2);
    assert.equal(decided.scenario.patches.at(-1)?.id, decided.proposal.patch.id);
    assert.match(decided.proposal.patch.title, /有限反击/);
    const replay = await runtime.microlab.decideSession(humanId, { decision: "override", signal: "negative" });
    assert.equal(replay.observationId, decided.observationId);
    assert.equal(replay.scenario.layerCount, 2);
    assert.equal(runtime.experiments.get(experiment.id).observations.length, 1);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
