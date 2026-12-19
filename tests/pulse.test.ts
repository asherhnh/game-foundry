import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";

function clonePulseHuman(
  runtime: ReturnType<typeof createFoundry>,
  templateId: string,
  newId: string,
  elapsedMs = 3200
): void {
  const row = runtime.database.db
    .prepare("SELECT * FROM microlab_sessions WHERE id = ?")
    .get(templateId) as Record<string, unknown>;
  const trace = JSON.parse(readFileSync(String(row.trace_path), "utf8")) as Record<string, any>;
  const tracePath = path.join(runtime.dataDir, "traces", `${newId}.json`);
  writeFileSync(
    tracePath,
    JSON.stringify(
      {
        ...trace,
        sessionId: newId,
        driverMode: "human",
        elapsedMs,
        actions: trace.actions.map((action: Record<string, unknown>) => ({
          ...action,
          elapsedMs: Number(action.elapsedMs) + 420
        }))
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
       ) VALUES (?,?,?,?,?,?,?,?,?,?,'human','pulse_timing','launched',?,?)`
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
      new Date().toISOString(),
      new Date().toISOString()
    );
}

function writeTinyPulseScreenshots(runtime: ReturnType<typeof createFoundry>, sessionId: string): void {
  const dir = path.join(runtime.dataDir, "screenshots");
  mkdirSync(dir, { recursive: true });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2SJ8AAAAASUVORK5CYII=",
    "base64"
  );
  writeFileSync(path.join(dir, `${sessionId}-start.png`), png);
  writeFileSync(path.join(dir, `${sessionId}-result.png`), png);
}

test("Pulse Timing is a real third Godot plugin with search, trace, evidence and gates", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-pulse-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const state = runtime.graph.getState(runtime.pulseProjectId);
    assert.equal(runtime.labs.descriptors(state).find((item) => item.id === "pulse_timing")?.active, true);
    const search = runtime.mechanismSearch.run(state).labs.find((lab) => lab.kind === "pulse_timing")!;
    assert.equal(search.totalCandidates, 6);
    assert.deepEqual(
      search.eliminated.map((item) => item.id).sort(),
      ["pulse_impossible", "pulse_reference", "pulse_static", "pulse_wide_slow"]
    );
    assert.deepEqual(
      search.survivors.map((item) => item.id).sort(),
      ["pulse_fast", "pulse_tight"]
    );
    assert.equal(
      search.eliminated.find((item) => item.id === "pulse_reference")?.reasons[0].code,
      "GF-SEARCH-ALREADY-ACTIVE"
    );
    assert.equal(
      search.eliminated.find((item) => item.id === "pulse_static")?.reasons[0].code,
      "GF-PULSE-STATIC"
    );
    assert.equal(
      search.eliminated.find((item) => item.id === "pulse_impossible")?.reasons[0].code,
      "GF-PULSE-WINDOW-TOO-NARROW"
    );

    const proposal = await runtime.director.propose("试试单键节拍", state);
    assert.equal(proposal.patch.title, "校准单键节拍时机");
    const update = proposal.patch.operations[0];
    assert.ok(update && update.kind === "update_node");
    const pulseData = update.data as { variant: string; simulation: { periodMs: number; requiredHits: number } };
    assert.equal(pulseData.variant, "pulse_fast");
    assert.equal(pulseData.simulation.periodMs, 850);
    assert.equal(pulseData.simulation.requiredHits, 4);
    const rejectedPulseScenario = runtime.iterations.createScenario({
      projectId: runtime.pulseProjectId,
      name: proposal.patch.title,
      proposal
    });
    runtime.iterations.abandon(rejectedPulseScenario.id);
    const memory = runtime.iterationMemory.snapshot(runtime.pulseProjectId, state);
    const repeatedProposal = await runtime.director.propose("再试一个节拍时机", state, memory);
    assert.match(repeatedProposal.memoryConflict?.label ?? "", /校准单键节拍时机/);
    const scenario = runtime.iterations.createScenario({
      projectId: runtime.pulseProjectId,
      name: proposal.patch.title,
      proposal
    });
    const experiment = runtime.experiments.create({
      projectId: runtime.pulseProjectId,
      scenarioId: scenario.id,
      name: "节拍窗口是否可读",
      hypothesis: "玩家会在命中区出现时敲击，并根据失误调整下一拍。",
      targetPlayers: "首次接触节拍机制的玩家",
      positiveSignal: "根据目标位置调整敲击时机",
      negativeSignal: "不看目标连续乱敲或放弃",
      ambiguousSignal: "完成但不理解命中区"
    });
    const scripted = runtime.pulseLab.runScriptedTrace(experiment.id);
    assert.match(scripted.id, /^pulse_timing_trace_/);
    assert.equal(scripted.status, "captured");
    assert.equal(scripted.summary?.completed, true);
    assert.equal(scripted.summary?.hits, scripted.summary?.requiredHits);
    assert.equal(scripted.driverMode, "scripted");
    const technical = runtime.evidence
      .list(runtime.pulseProjectId)
      .find((item) => item.id === `ev:pulse:${scenario.id}:r${scenario.previewRevision}`);
    assert.equal(technical?.kind, "technical");
    assert.equal(technical?.status, "passed");

    const humanOne = `pulse_human_1_${Date.now()}`;
    const humanTwo = `pulse_human_2_${Date.now()}`;
    clonePulseHuman(runtime, scripted.id, humanOne);
    clonePulseHuman(runtime, scripted.id, humanTwo);
    const reviewed = await runtime.pulseLab.reviewSession(humanOne);
    assert.equal(reviewed.review.recommendation.recommendedSignal, "positive");
    runtime.pulseLab.promoteSession(humanOne, { signal: "positive" });
    runtime.pulseLab.promoteSession(humanTwo, { signal: "positive" });
    const measured = runtime.experiments.get(experiment.id);
    assert.equal(measured.sampleFloor.met, true);
    assert.equal(measured.passGate.canPass, true);
    runtime.experiments.decideOutcome(experiment.id, "passed");
    const preview = runtime.iterations.getScenario(scenario.id);
    assert.equal(preview.gates.find((gate) => gate.gate === "G1")?.status, "passed");
    assert.ok(
      preview.gates
        .find((gate) => gate.gate === "G1")
        ?.evidenceIds.includes(`ev:${experiment.id}:passed`)
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Pulse Timing survives the full paired tournament, human decision, promotion and G1 path", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-pulse-tournament-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const tournament = runtime.tournaments.create({
      projectId: runtime.pulseProjectId,
      mechanismKind: "pulse_timing",
      maxSurvivors: 2,
      requiredSamples: 2,
      maxSamples: 2,
      orderSeed: 0,
      practiceRequired: false
    });
    assert.deepEqual(
      tournament.entrants.map((entrant) => entrant.candidateId),
      ["pulse_fast", "pulse_tight"]
    );
    const positiveEntrant = tournament.entrants[0];
    for (const round of [0, 1]) {
      const planned = runtime.tournaments
        .get(tournament.id)
        .trials.filter((trial) => trial.roundIndex === round)
        .sort((left, right) => left.orderIndex - right.orderIndex);
      for (const [index, trial] of planned.entries()) {
        const entrant = tournament.entrants.find((item) => item.id === trial.entrantId)!;
        const scripted = runtime.pulseLab.runScriptedTrace(entrant.experimentId);
        const humanId = `pulse_tournament_${round}_${index}`;
        clonePulseHuman(runtime, scripted.id, humanId, 2800 + round * 600 + index * 300);
        writeTinyPulseScreenshots(runtime, humanId);
        runtime.database.db
          .prepare("UPDATE tournament_trials SET session_id = ?, launched_at = ? WHERE id = ?")
          .run(humanId, new Date().toISOString(), trial.id);
        runtime.pulseLab.promoteSession(humanId, {
          signal: entrant.id === positiveEntrant.id ? "positive" : "negative"
        });
      }
    }
    const evaluated = runtime.tournaments.evaluate(tournament.id);
    assert.equal(evaluated.comparisonStatus, "divergent");
    assert.equal(evaluated.decisionCards.length, 1);
    const card = evaluated.decisionCards[0];
    runtime.tournaments.respond(card.id, positiveEntrant.id);
    const promoted = runtime.tournaments.promoteWinner(tournament.id);
    assert.equal(promoted.promoted, true);
    assert.equal(promoted.playerOutcome, "passed");
    assert.equal(promoted.tournament.promotionStatus, "promoted");
    assert.equal(runtime.iterations.getScenario(positiveEntrant.scenarioId).status, "committed");
    const technical = runtime.evidence
      .list(runtime.pulseProjectId)
      .find((item) => item.id === `ev:tournament:${tournament.id}:technical`);
    const player = runtime.evidence
      .list(runtime.pulseProjectId)
      .find((item) => item.id === `ev:${positiveEntrant.experimentId}:passed`);
    assert.equal(technical?.kind, "technical");
    assert.equal(player?.kind, "player_behavior");
    assert.equal(promoted.gates.find((gate) => gate.gate === "G1")?.status, "passed");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
