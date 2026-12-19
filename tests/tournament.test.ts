import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { LabRegistry } from "../src/core/lab-registry.js";
import { TournamentService } from "../src/core/tournament.js";

function cloneHumanTrace(
  runtime: ReturnType<typeof createFoundry>,
  templateId: string,
  newId: string,
  elapsedMs: number
): string {
  const row = runtime.database.db.prepare("SELECT * FROM microlab_sessions WHERE id = ?").get(templateId) as Record<string, unknown>;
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
          elapsedMs: Math.min(elapsedMs, Number(action.elapsedMs) + 800)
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
       ) VALUES (?,?,?,?,?,?,?,?,?,?, 'human','heat_loop','launched',?,?)`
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
  return tracePath;
}

function bindTrialSession(
  runtime: ReturnType<typeof createFoundry>,
  tournamentId: string,
  entrantId: string,
  roundIndex: number,
  sessionId: string
): void {
  runtime.database.db
    .prepare(
      "UPDATE tournament_trials SET session_id = ?, launched_at = ? WHERE tournament_id = ? AND entrant_id = ? AND round_index = ?"
    )
    .run(sessionId, new Date().toISOString(), tournamentId, entrantId, roundIndex);
}

function writeTinyScreenshots(runtime: ReturnType<typeof createFoundry>, sessionId: string): void {
  const dir = path.join(runtime.rootDir, ".foundry", "screenshots");
  mkdirSync(dir, { recursive: true });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2SJ8AAAAASUVORK5CYII=",
    "base64"
  );
  writeFileSync(path.join(dir, `${sessionId}-start.png`), png);
  writeFileSync(path.join(dir, `${sessionId}-result.png`), png);
}

test("survivor tournament creates isolated entrants, waits for two real traces, then emits one divergent DecisionCard", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-tournament-"));
  const runtime = createFoundry(root, { seed: true });
  if (!runtime.godot.doctor().available) {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
    t.skip("Godot is not installed in this environment.");
    return;
  }
  try {
    const tournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      orderSeed: 0
    });
    assert.equal(tournament.entrants.length, 2);
    assert.equal(new Set(tournament.entrants.map((item) => item.candidateId)).size, 2);
    assert.equal(new Set(tournament.entrants.map((item) => item.scenarioId)).size, 2);
    assert.equal(new Set(tournament.entrants.map((item) => item.experimentId)).size, 2);
    assert.equal(tournament.trials.length, 7);
    const practiceTrial = tournament.trials.find((item) => item.isPractice)!;
    assert.equal(practiceTrial.status, "ready");
    assert.equal(practiceTrial.entrantId, tournament.entrants[0].id);
    assert.deepEqual(
      tournament.trials.filter((item) => item.roundIndex === 0).map((item) => item.entrantId),
      [tournament.entrants[0].id, tournament.entrants[1].id]
    );
    assert.deepEqual(
      tournament.trials.filter((item) => item.roundIndex === 1).map((item) => item.entrantId),
      [tournament.entrants[1].id, tournament.entrants[0].id]
    );
    assert.equal(tournament.trials.find((item) => item.roundIndex === 0 && item.orderIndex === 0)?.status, "locked");
    assert.equal(tournament.trials.find((item) => item.roundIndex === 0 && item.orderIndex === 1)?.status, "locked");
    assert.equal(tournament.trials.find((item) => item.roundIndex === 1 && item.orderIndex === 0)?.status, "locked");
    assert.throws(
      () => runtime.tournaments.launchTrial(tournament.trials.find((item) => item.roundIndex === 0 && item.orderIndex === 1)!.id),
      /locked until the previous ordered trial/
    );
    assert.ok(tournament.entrants.every((item) => item.scenarioId && item.experimentId));
    const waiting = runtime.tournaments.evaluate(tournament.id);
    assert.equal(waiting.comparisonStatus, "needs_more_traces");
    assert.equal(waiting.decisionCards.length, 0);
    const playerPractice = runtime.tournaments.playerNext(runtime.demoProjectId);
    assert.equal(playerPractice.done, false);
    if (!playerPractice.done) {
      assert.equal(playerPractice.stage, "practice");
      assert.equal(playerPractice.status, "ready");
      assert.deepEqual(Object.keys(playerPractice).sort(), [
        "blindCode",
        "done",
        "orderIndex",
        "participant",
        "stage",
        "status",
        "trialId"
      ]);
      assert.equal("label" in playerPractice, false);
      assert.equal("candidateId" in playerPractice, false);
    }

    const practiceEntrant = tournament.entrants.find((item) => item.id === practiceTrial.entrantId)!;
    const practiceScripted = runtime.microlab.runScriptedTrace(practiceEntrant.experimentId);
    const practiceHumanId = `trace_tournament_practice_${Date.now()}`;
    cloneHumanTrace(runtime, practiceScripted.id, practiceHumanId, 12_000);
    bindTrialSession(runtime, tournament.id, practiceEntrant.id, -1, practiceHumanId);
    runtime.microlab.promoteSession(practiceHumanId, { signal: "positive" });
    const afterPractice = runtime.tournaments.get(tournament.id);
    assert.equal(afterPractice.trials.find((item) => item.id === practiceTrial.id)?.status, "completed");
    assert.equal(afterPractice.trials.find((item) => item.roundIndex === 0 && item.orderIndex === 0)?.status, "ready");
    const playerFirst = runtime.tournaments.playerNext(runtime.demoProjectId);
    assert.equal(playerFirst.done, false);
    if (!playerFirst.done) {
      assert.equal(playerFirst.stage, "experiment");
      assert.equal(playerFirst.participant, "P1");
      assert.equal(playerFirst.blindCode, "候选 A");
      assert.equal("label" in playerFirst, false);
    }

    let traceSequence = 0;
    const signalsByEntrant = new Map([
      [tournament.entrants[0].id, "negative" as const],
      [tournament.entrants[1].id, "positive" as const]
    ]);
    for (const round of [0, 1]) {
      const roundTrials = runtime.tournaments
        .get(tournament.id)
        .trials.filter((item) => item.roundIndex === round)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      for (const trial of roundTrials) {
        const liveTrial = runtime.tournaments.get(tournament.id).trials.find((item) => item.id === trial.id)!;
        assert.equal(liveTrial.status, "ready");
        const entrant = tournament.entrants.find((item) => item.id === trial.entrantId)!;
        const signal = signalsByEntrant.get(entrant.id)!;
        const scripted = runtime.microlab.runScriptedTrace(entrant.experimentId);
        const humanId = `trace_tournament_${round}_${traceSequence++}`;
        cloneHumanTrace(runtime, scripted.id, humanId, 20_000 + round * 4000 + traceSequence * 500);
        writeTinyScreenshots(runtime, humanId);
        bindTrialSession(runtime, tournament.id, entrant.id, round, humanId);
        runtime.microlab.promoteSession(humanId, { signal });
      }
      if (round === 0) {
        const transient = runtime.tournaments.evaluate(tournament.id);
        assert.equal(transient.comparisonStatus, "sampling_transient");
        assert.equal(transient.decisionCards.length, 0);
      }
    }
    const evaluated = runtime.tournaments.evaluate(tournament.id);
    assert.equal(evaluated.comparisonStatus, "divergent");
    assert.equal(evaluated.decisionCards.length, 1);
    const card = evaluated.decisionCards[0];
    assert.equal(card.status, "open");
    for (const entrant of evaluated.entrants) {
      assert.ok(entrant.observed.every((observed) => observed.screenshots.start && observed.screenshots.result));
    }
    assert.match(card.question, /2 轮配对试玩中重复出现同方向分歧/);
    assert.equal(card.options.length, 3);
    assert.match(card.recommendation, /优先保留/);
    assert.equal(card.confidence, 0.75);
    assert.match(card.strongestCounterargument, /2 名玩家的计划配对/);
    assert.ok(card.evidenceIds.length >= 2);
    assert.ok(card.evidenceIds.some((id) => id.startsWith("session:")));
    const answered = runtime.tournaments.respond(card.id, tournament.entrants[1].id);
    assert.equal(answered.status, "answered");
    assert.equal(answered.response, tournament.entrants[1].id);
    const selectedTournament = runtime.tournaments.get(tournament.id);
    assert.equal(selectedTournament.decisionStatus, "selected");
    assert.equal(selectedTournament.selectedEntrantId, tournament.entrants[1].id);
    assert.equal(runtime.iterations.getScenario(tournament.entrants[1].scenarioId).status, "open");
    assert.equal(runtime.experiments.get(tournament.entrants[1].experimentId).status, "running");
    assert.equal(runtime.iterations.getScenario(tournament.entrants[0].scenarioId).status, "abandoned");
    assert.equal(runtime.experiments.get(tournament.entrants[0].experimentId).status, "abandoned");
    assert.throws(() => runtime.tournaments.respond(card.id, "none"), /already answered/);
    assert.equal(runtime.tournaments.evaluate(tournament.id).decisionCards[0].status, "answered");
    const afterChoiceSearch = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const afterChoiceLab = afterChoiceSearch.labs[0];
    assert.equal(afterChoiceLab.historySuppressed, 2);
    assert.deepEqual(afterChoiceLab.survivors.map((candidate) => candidate.id), ["passive_fast_cool"]);
    assert.equal(
      afterChoiceLab.eliminated.find((item) => item.id === "opening_window")?.reasons[0].code,
      "GF-SEARCH-PRIOR-REJECTION"
    );
    assert.equal(
      afterChoiceLab.eliminated.find((item) => item.id === "passive_baseline")?.reasons[0].code,
      "GF-SEARCH-IN_FLIGHT"
    );
    const shadowExperiment = runtime.experiments.create({
      projectId: runtime.demoProjectId,
      scenarioId: tournament.entrants[1].scenarioId,
      name: "提升后不应继续采集的旁路实验",
      hypothesis: "场景一旦提升，所有仍在运行的旁路实验都必须关闭。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "出现预期行为",
      negativeSignal: "出现阻断",
      ambiguousSignal: "无法解释"
    });
    const beforePromotion = runtime.graph.getProject(runtime.demoProjectId).revision;
    const originalPromote = runtime.iterations.promote.bind(runtime.iterations);
    runtime.iterations.promote = (scenarioId: string) => {
      originalPromote(scenarioId);
      throw new Error("injected failure after graph merge");
    };
    assert.throws(
      () => runtime.tournaments.promoteWinner(tournament.id),
      /injected failure after graph merge/
    );
    runtime.iterations.promote = originalPromote;
    assert.equal(runtime.graph.getProject(runtime.demoProjectId).revision, beforePromotion);
    assert.equal(runtime.iterations.getScenario(tournament.entrants[1].scenarioId).status, "open");
    const afterFailedPromotionExperiment = runtime.experiments.get(tournament.entrants[1].experimentId);
    assert.equal(afterFailedPromotionExperiment.status, "running");
    assert.equal(afterFailedPromotionExperiment.outcome, null);
    assert.equal(
      runtime.evidence.list(runtime.demoProjectId).some((item) => item.id === `ev:tournament:${tournament.id}:technical`),
      false
    );
    assert.equal(runtime.tournaments.get(tournament.id).promotionStatus, "not_promoted");
    assert.equal(runtime.experiments.get(shadowExperiment.id).status, "running");
    const promotedWinner = runtime.tournaments.promoteWinner(tournament.id);
    assert.equal(promotedWinner.promoted, true);
    assert.equal(promotedWinner.state.project.revision, beforePromotion + 1);
    assert.equal(promotedWinner.tournament.promotionStatus, "promoted");
    assert.equal(promotedWinner.tournament.promotedRevision, beforePromotion + 1);
    assert.ok(promotedWinner.tournament.promotedAt);
    assert.equal(runtime.iterations.getScenario(tournament.entrants[1].scenarioId).status, "committed");
    const winnerExperiment = runtime.experiments.get(tournament.entrants[1].experimentId);
    assert.equal(winnerExperiment.status, "completed");
    assert.equal(winnerExperiment.outcome, "passed");
    assert.equal(runtime.experiments.get(shadowExperiment.id).status, "abandoned");
    assert.equal(promotedWinner.playerOutcome, "passed");
    const tournamentTechnical = runtime.evidence
      .list(runtime.demoProjectId)
      .find((item) => item.id === `ev:tournament:${tournament.id}:technical`);
    assert.equal(tournamentTechnical?.kind, "technical");
    assert.equal(tournamentTechnical?.status, "passed");
    assert.equal(tournamentTechnical?.scenarioId, null);
    assert.equal(tournamentTechnical?.graphRevision, beforePromotion + 1);
    assert.equal(promotedWinner.gates.find((gate) => gate.gate === "G1")?.status, "passed");
    const repeatedPromotion = runtime.tournaments.promoteWinner(tournament.id);
    assert.equal(repeatedPromotion.promoted, false);
    assert.equal(repeatedPromotion.playerOutcome, "passed");
    assert.equal(repeatedPromotion.state.project.revision, beforePromotion + 1);
    const afterPromotionSearch = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const afterPromotionLab = afterPromotionSearch.labs[0];
    assert.equal(afterPromotionLab.historySuppressed, 1);
    assert.equal(
      afterPromotionLab.eliminated.find((item) => item.id === "opening_window")?.reasons[0].code,
      "GF-SEARCH-PRIOR-REJECTION"
    );
    assert.deepEqual(afterPromotionLab.survivors.map((candidate) => candidate.id), ["passive_fast_cool"]);

    const convergedTournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      orderSeed: 0,
      practiceRequired: false,
      includeSettled: true
    });
    const identicalViews: any[] = [];
    for (const [index, entrant] of convergedTournament.entrants.entries()) {
      for (const sample of [0, 1]) {
        const sessionId = `fake_equal_${index}_${sample}`;
        runtime.experiments.addObservation({
          experimentId: entrant.experimentId,
          participant: `P${sample + 1}`,
          phase: "core_loop",
          elapsedSeconds: 20 + sample,
          behavior: "相同行为签名",
          signal: "positive",
          sourceKind: "godot_window_trace",
          sourceSessionId: sessionId
        });
        const observation = runtime.experiments
          .get(entrant.experimentId)
          .observations.find((item) => item.sourceSessionId === sessionId)!;
        bindTrialSession(runtime, convergedTournament.id, entrant.id, sample, sessionId);
        identicalViews.push({
          labId: "heat_loop",
          labLabel: "Ember Heat Lab",
          driverLabel: "真实窗口输入",
          scriptBoundary: "",
          controls: "",
          session: {
            id: sessionId,
            experimentId: entrant.experimentId,
            status: "captured",
            driverMode: "human",
            observationId: observation.id,
            createdAt: new Date(Date.now() + sample).toISOString()
          },
          summaryCards: [
            { label: "用时", value: `${20 + index + sample}s` },
            { label: "动作", value: "6" },
            { label: "停手", value: "2" }
          ],
          timeline: [
            { label: "攻击", detail: "", tone: "neutral" as const },
            { label: "停手", detail: "", tone: "neutral" as const }
          ]
        });
      }
    }
    const fakeLabs = { listSessions: () => identicalViews } as unknown as LabRegistry;
    const comparisonService = new TournamentService(
      runtime.database,
      runtime.graph,
      runtime.iterations,
      runtime.experiments,
      runtime.evidence,
      fakeLabs,
      runtime.mechanisms,
      runtime.mechanismSearch
    );
    const converged = comparisonService.evaluate(convergedTournament.id);
    assert.equal(converged.comparisonStatus, "converged");
    assert.equal(converged.decisionCards.length, 0);

    const unstableTournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      requiredSamples: 2,
      maxSamples: 2,
      orderSeed: 0,
      practiceRequired: false,
      includeSettled: true
    });
    const unstableViews: any[] = [];
    for (const [entrantIndex, entrant] of unstableTournament.entrants.entries()) {
      for (const sample of [0, 1]) {
        const sessionId = `fake_unstable_${entrantIndex}_${sample}`;
        const signal =
          (entrantIndex === 0 && sample === 0) || (entrantIndex === 1 && sample === 1)
            ? "positive"
            : "negative";
        runtime.experiments.addObservation({
          experimentId: entrant.experimentId,
          participant: `P${sample + 1}`,
          phase: "core_loop",
          elapsedSeconds: 20 + sample,
          behavior: signal === "positive" ? "主动调整" : "固定循环",
          signal,
          sourceKind: "godot_window_trace",
          sourceSessionId: sessionId
        });
        const observation = runtime.experiments
          .get(entrant.experimentId)
          .observations.find((item) => item.sourceSessionId === sessionId)!;
        bindTrialSession(runtime, unstableTournament.id, entrant.id, sample, sessionId);
        unstableViews.push({
          labId: "heat_loop",
          labLabel: "Ember Heat Lab",
          driverLabel: "真实窗口输入",
          scriptBoundary: "",
          controls: "",
          session: {
            id: sessionId,
            experimentId: entrant.experimentId,
            status: "captured",
            driverMode: "human",
            observationId: observation.id,
            createdAt: new Date(Date.now() + sample).toISOString()
          },
          summaryCards: [
            { label: "用时", value: "20s" },
            { label: "攻击", value: signal === "positive" ? "6" : "12" },
            { label: "停手", value: signal === "positive" ? "3" : "0" }
          ],
          timeline: [
            { label: signal === "positive" ? "停手" : "攻击", detail: "", tone: "neutral" as const }
          ]
        });
      }
    }
    const unstableLabs = { listSessions: () => unstableViews } as unknown as LabRegistry;
    const unstableService = new TournamentService(
      runtime.database,
      runtime.graph,
      runtime.iterations,
      runtime.experiments,
      runtime.evidence,
      unstableLabs,
      runtime.mechanisms,
      runtime.mechanismSearch
    );
    const unstable = unstableService.evaluate(unstableTournament.id);
    assert.equal(unstable.comparisonStatus, "unstable_no_decision");
    assert.equal(unstable.decisionCards.length, 0);

    const orderTournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      orderSeed: 0,
      practiceRequired: false,
      includeSettled: true
    });
    const orderViews: any[] = [];
    for (const [entrantIndex, entrant] of orderTournament.entrants.entries()) {
      for (const round of [0, 1]) {
        const trial = orderTournament.trials.find(
          (item) => item.entrantId === entrant.id && item.roundIndex === round
        )!;
        const sessionId = `fake_order_${entrantIndex}_${round}`;
        const signal = entrantIndex === 0 ? "positive" : "negative";
        runtime.experiments.addObservation({
          experimentId: entrant.experimentId,
          participant: `P${round + 1}`,
          phase: "core_loop",
          elapsedSeconds: trial.orderIndex === 0 ? 50 : 20,
          behavior: signal === "positive" ? "主动调整" : "固定循环",
          signal,
          sourceKind: "godot_window_trace",
          sourceSessionId: sessionId
        });
        const observation = runtime.experiments
          .get(entrant.experimentId)
          .observations.find((item) => item.sourceSessionId === sessionId)!;
        bindTrialSession(runtime, orderTournament.id, entrant.id, round, sessionId);
        runtime.tournaments.setTrialContext(trial.id, {
          fatigue: trial.orderIndex === 0 ? "fatigued" : "fresh",
          familiarity: trial.orderIndex === 0 ? "new" : "fluent"
        });
        orderViews.push({
          labId: "heat_loop",
          labLabel: "Ember Heat Lab",
          driverLabel: "真实窗口输入",
          scriptBoundary: "",
          controls: "",
          session: {
            id: sessionId,
            experimentId: entrant.experimentId,
            status: "captured",
            driverMode: "human",
            observationId: observation.id,
            createdAt: new Date(Date.now() + round).toISOString()
          },
          summaryCards: [
            { label: "用时", value: `${trial.orderIndex === 0 ? 50 : 20}s` },
            { label: "攻击", value: signal === "positive" ? "6" : "12" },
            { label: "停手", value: signal === "positive" ? "3" : "0" }
          ],
          timeline: [
            { label: signal === "positive" ? "停手" : "攻击", detail: "", tone: "neutral" as const }
          ]
        });
      }
    }
    const orderLabs = { listSessions: () => orderViews } as unknown as LabRegistry;
    const orderService = new TournamentService(
      runtime.database,
      runtime.graph,
      runtime.iterations,
      runtime.experiments,
      runtime.evidence,
      orderLabs,
      runtime.mechanisms,
      runtime.mechanismSearch
    );
    const orderChecked = orderService.get(orderTournament.id);
    assert.equal(orderChecked.orderEffect.status, "suspected_late_advantage");
    assert.match(orderChecked.orderEffect.summary, /2 个候选报告“熟练”/);
    assert.equal(orderChecked.orderEffect.byEntrant.filter((item) => item.improvedWhenLate).length, 2);
    assert.deepEqual(
      orderChecked.trials.filter((trial) => trial.roundIndex === 2).map((trial) => trial.entrantId),
      [orderTournament.entrants[0].id, orderTournament.entrants[1].id]
    );
    const orderEvaluated = orderService.evaluate(orderTournament.id);
    assert.equal(orderEvaluated.comparisonStatus, "order_effect_suspected");
    assert.equal(orderEvaluated.decisionCards.length, 0);
    assert.equal(orderEvaluated.reorderCount, 1);
    assert.deepEqual(
      orderEvaluated.trials.filter((trial) => trial.roundIndex === 2).map((trial) => trial.entrantId),
      [orderTournament.entrants[1].id, orderTournament.entrants[0].id]
    );

    const launchPlanTournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      orderSeed: 0,
      practiceRequired: false,
      includeSettled: true
    });
    const fakeLaunchViews: any[] = [];
    const fakeLaunchLabs = {
      listSessions: () => fakeLaunchViews,
      get: () => ({
        launchWindow: () => {
          const session = {
            id: "planned_window_session",
            experimentId: launchPlanTournament.entrants[0].experimentId,
            status: "launched",
            driverMode: "human",
            observationId: null,
            createdAt: new Date().toISOString()
          };
          fakeLaunchViews.push({ session });
          return { sessionId: session.id, session };
        }
      })
    } as unknown as LabRegistry;
    const launchService = new TournamentService(
      runtime.database,
      runtime.graph,
      runtime.iterations,
      runtime.experiments,
      runtime.evidence,
      fakeLaunchLabs,
      runtime.mechanisms,
      runtime.mechanismSearch
    );
    const firstTrial = launchPlanTournament.trials.find((trial) => trial.roundIndex === 0 && trial.orderIndex === 0)!;
    const secondTrial = launchPlanTournament.trials.find((trial) => trial.roundIndex === 0 && trial.orderIndex === 1)!;
    const readyForPlayer = launchService.playerNext(runtime.demoProjectId);
    assert.equal(readyForPlayer.done, false);
    if (!readyForPlayer.done) {
      assert.equal(readyForPlayer.trialId, firstTrial.id);
      assert.equal(readyForPlayer.status, "ready");
    }
    const playerLaunched = launchService.playerLaunch(firstTrial.id, runtime.demoProjectId);
    assert.equal(playerLaunched.launched, true);
    assert.deepEqual(Object.keys(playerLaunched).sort(), ["launched", "trial"]);
    assert.equal(playerLaunched.trial.status, "in_progress");
    assert.equal("sessionId" in playerLaunched.trial, false);
    const inProgress = launchService.get(launchPlanTournament.id);
    assert.equal(inProgress.trials.find((trial) => trial.id === firstTrial.id)?.status, "in_progress");
    assert.equal(inProgress.trials.find((trial) => trial.id === firstTrial.id)?.traceCaptured, false);
    assert.equal(inProgress.trials.find((trial) => trial.id === secondTrial.id)?.status, "locked");
    fakeLaunchViews[0].session.status = "captured";
    const awaitingDecision = launchService.get(launchPlanTournament.id);
    assert.equal(awaitingDecision.trials.find((trial) => trial.id === firstTrial.id)?.status, "in_progress");
    assert.equal(awaitingDecision.trials.find((trial) => trial.id === firstTrial.id)?.traceCaptured, true);
    assert.equal(awaitingDecision.trials.find((trial) => trial.id === secondTrial.id)?.status, "locked");
    assert.throws(() => launchService.launchTrial(secondTrial.id), /locked until the previous ordered trial/);

    const staleTournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      orderSeed: 0,
      practiceRequired: false,
      includeSettled: true
    });
    runtime.database.db
      .prepare("UPDATE mechanism_tournaments SET selected_entrant_id = ?, decision_status = 'selected' WHERE id = ?")
      .run(staleTournament.entrants[0].id, staleTournament.id);
    const currentRevision = runtime.graph.getProject(runtime.demoProjectId).revision;
    runtime.graph.applyPatch(runtime.demoProjectId, {
      id: "patch_advance_before_winner",
      baseRevision: currentRevision,
      title: "主线在提升前变化",
      rationale: "验证锦标赛提升使用 CAS。",
      confidence: 1,
      assumptions: [],
      operations: [
        {
          kind: "update_node",
          id: "constraint:scope",
          data: { note: `stale-${Date.now()}` }
        }
      ]
    });
    assert.throws(() => runtime.tournaments.promoteWinner(staleTournament.id), /based on revision/);
    assert.equal(runtime.tournaments.get(staleTournament.id).promotionStatus, "not_promoted");

    // Restore the promoted state first, then undo that promotion. The rollback is a new revision:
    // historical records remain, but tournament/scenario status and evidence freshness must follow main.
    const afterStaleRevision = runtime.graph.getProject(runtime.demoProjectId).revision;
    assert.equal(afterStaleRevision, beforePromotion + 2);
    const restoredWinner = runtime.graph.restoreRevision(
      runtime.demoProjectId,
      beforePromotion + 1,
      afterStaleRevision,
      "Test cleanup",
      "先撤销与验证无关的 stale 补丁"
    );
    assert.equal(restoredWinner.project.revision, beforePromotion + 3);
    assert.equal(
      runtime.evidence.freshness(runtime.demoProjectId).find((item) => item.id === `ev:tournament:${tournament.id}:technical`)?.fresh,
      true
    );
    const rolledBack = runtime.graph.rollbackLast(runtime.demoProjectId, restoredWinner.project.revision);
    assert.equal(rolledBack.project.revision, beforePromotion + 4);
    assert.equal(
      rolledBack.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant,
      "active_release"
    );
    const rolledBackTournament = runtime.tournaments.get(tournament.id);
    assert.equal(rolledBackTournament.promotionStatus, "rolled_back");
    assert.ok(rolledBackTournament.rolledBackAt);
    assert.equal(runtime.iterations.getScenario(tournament.entrants[1].scenarioId).status, "rolled_back");
    assert.equal(
      runtime.evidence.freshness(runtime.demoProjectId).find((item) => item.id === `ev:tournament:${tournament.id}:technical`)?.fresh,
      false
    );
    assert.equal(
      runtime.evidence
        .freshness(runtime.demoProjectId)
        .find((item) => item.id === `ev:${tournament.entrants[1].experimentId}:passed`)?.fresh,
      false
    );
    assert.throws(
      () => runtime.tournaments.promoteWinner(tournament.id),
      /rolled back/
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
