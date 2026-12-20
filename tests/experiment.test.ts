import test from "node:test";
import assert from "node:assert/strict";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { FoundryDatabase } from "../src/core/database.js";
import { DEMO_PROJECT_ID, seedDemo } from "../src/core/demo.js";
import { EvidenceService } from "../src/core/evidence.js";
import { ExperimentService } from "../src/core/experiment.js";
import { GraphService } from "../src/core/graph.js";
import { IterationService } from "../src/core/iteration.js";
import { analyzeDesign } from "../src/core/rules.js";

function setup() {
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  seedDemo(database, graph, evidence);
  const director = new DemoDirectorGateway();
  const iterations = new IterationService(database, graph, evidence);
  const experiments = new ExperimentService(database, graph, evidence, iterations, director);
  return { database, graph, evidence, director, iterations, experiments };
}

test("player observations drive a concrete next scenario layer", async () => {
  const { database, graph, director, iterations, experiments } = setup();
  try {
    const proposal = await director.propose("把过热做得更紧张", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    const experiment = experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "余烬选择是否可读",
      hypothesis: "玩家会在贪刀和释放之间形成真实取舍，而不是机械重复最优按钮。",
      targetPlayers: "3 名首次接触目标体验的玩家",
      positiveSignal: "主动解释一次取舍并愿意重试",
      negativeSignal: "只执行固定循环、无法说出为什么释放",
      ambiguousSignal: "能完成但事后说不出决策"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "core_loop",
      elapsedSeconds: 42,
      behavior: "每次都等热量满后立刻释放，从不继续贪刀",
      quote: "反正满了就按，没什么好想的。",
      signal: "negative"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "failure",
      elapsedSeconds: 61,
      behavior: "第一次过热后立刻重试，并尝试晚一点释放",
      quote: "再来一次，我想试试再贪一刀。",
      signal: "positive"
    });
    const observed = experiments.get(experiment.id);
    assert.equal(observed.summary.negative, 1);
    assert.equal(observed.summary.positive, 1);
    assert.equal(observed.summary.participantCount, 2);
    assert.equal(observed.sampleFloor.met, true);
    assert.equal(observed.passGate.canPass, false);
    assert.ok(observed.passGate.blockers.some((blocker) => blocker.code === "POSITIVE_NOT_DOMINANT"));
    assert.throws(() => experiments.decideOutcome(experiment.id, "passed"), /未多于负面信号/);
    const prompt = experiments.feedbackPrompt(experiment.id);
    assert.match(prompt, /固定最优/);
    assert.match(prompt, /积攒的爆发/);
    const next = await experiments.generateNextLayer(experiment.id);
    assert.match(next.proposal.patch.title, /积攒|有限反击/);
    assert.equal(next.scenario.layerCount, 2);
    assert.equal(next.scenario.state.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant, "staged_burst");
    assert.equal(graph.getProject(DEMO_PROJECT_ID).revision, scenario.baseRevision);
    const staleExperiment = experiments.get(experiment.id);
    assert.equal(staleExperiment.bindingStale, true);
    assert.equal(staleExperiment.scenarioRevision, scenario.previewRevision);
    assert.equal(staleExperiment.latestScenarioRevision, next.scenario.previewRevision);
    assert.throws(
      () =>
        experiments.addObservation({
          experimentId: experiment.id,
          participant: "P3",
          phase: "core_loop",
          behavior: "新修订上的行为不应写进旧修订实验",
          signal: "positive"
        }),
      /current revision/
    );
    await assert.rejects(
      () => experiments.generateNextLayer(experiment.id),
      /current revision|older scenario revision/
    );
  } finally {
    database.close();
  }
});

test("fixed-strategy feedback changes the mechanism instead of reapplying the staged burst", async () => {
  const { database, graph, director, iterations, experiments } = setup();
  try {
    const first = await director.propose("停手降温", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: first.patch.title, proposal: first });
    const second = await director.propose("把释放做成积攒爆发", scenario.state);
    iterations.addLayer(scenario.id, second);
    assert.equal(
      iterations.getScenario(scenario.id).state.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant,
      "staged_burst"
    );

    const experiment = experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "积攒爆发是否真的形成取舍",
      hypothesis: "玩家会在兑现和继续蓄热之间犹豫，而不是固定等满后立刻释放。",
      targetPlayers: "首次接触目标体验的玩家",
      positiveSignal: "能说出一次等待或提前释放的理由",
      negativeSignal: "每次都等满后立刻释放",
      ambiguousSignal: "能完成但无法解释"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "core_loop",
      elapsedSeconds: 38,
      behavior: "每次都等热量满后立刻释放，从不继续贪刀",
      quote: "反正满了就按，没什么好想的。",
      signal: "negative"
    });

    const next = await experiments.generateNextLayer(experiment.id);
    assert.equal(next.scenario.layerCount, 3);
    assert.match(next.prompt, /固定最优/);
    assert.match(next.proposal.patch.title, /窗口|破绽/);
    const mechanic = next.scenario.state.nodes.find((node) => node.id === "mechanic:overheat");
    assert.equal(mechanic?.data.variant, "opening_window");
    assert.equal((mechanic?.data.simulation as Record<string, unknown>).openingEvery, 5);
    assert.notEqual(next.scenario.patches.at(-1)?.id, next.scenario.patches.at(-2)?.id);
    assert.equal(next.scenario.simulation?.bestDamageStrategyId, "opening_safe");
    assert.ok(next.scenario.simulation?.flags.some((flag) => flag.code === "GF-SIM-OPENING-TIMING-MATTERS"));
    const opening = next.scenario.simulation?.strategies.find((item) => item.id === "opening_safe");
    const bestFixed = Math.max(
      ...(next.scenario.simulation?.strategies ?? [])
        .filter((item) => item.id !== "opening_safe")
        .map((item) => item.damage)
    );
    assert.ok(opening && opening.damage > bestFixed);
    assert.equal(graph.getProject(DEMO_PROJECT_ID).revision, scenario.baseRevision);
  } finally {
    database.close();
  }
});

test("experiment outcome becomes scenario-bound evidence, then promotes with the scenario", async () => {
  const { database, graph, evidence, director, iterations, experiments } = setup();
  try {
    const proposal = await director.propose("把过热做得更紧张", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    const experiment = experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "玩家能否说出释放判断",
      hypothesis: "至少两名玩家能在结束后解释一次何时释放。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "能说出具体取舍并主动重试",
      negativeSignal: "无法解释选择",
      ambiguousSignal: "只说好玩"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "exit",
      elapsedSeconds: 55,
      behavior: "主动重试，并说明想留热量打反击",
      quote: "我想再试一次，把释放留到危险的时候。",
      signal: "positive"
    });
    assert.equal(experiments.get(experiment.id).sampleFloor.met, false);
    assert.throws(() => experiments.decideOutcome(experiment.id, "passed"), /还差 1 名不同参与者/);
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "p1",
      phase: "retry",
      elapsedSeconds: 48,
      behavior: "同一参与者重复一次，不能冒充第二名玩家",
      signal: "positive"
    });
    assert.equal(experiments.get(experiment.id).summary.participantCount, 1);
    assert.throws(() => experiments.decideOutcome(experiment.id, "passed"), /还差 1 名不同参与者/);
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "exit",
      elapsedSeconds: 49,
      behavior: "主动重试并说明提前释放是为了避免过热",
      quote: "我想留一点热量，但不值得冒第二次过热。",
      signal: "positive"
    });
    assert.equal(experiments.get(experiment.id).sampleFloor.met, true);
    const originalAttach = evidence.attach.bind(evidence);
    evidence.attach = () => {
      throw new Error("injected evidence write failure");
    };
    assert.throws(
      () => experiments.decideOutcome(experiment.id, "passed"),
      /injected evidence write failure/
    );
    evidence.attach = originalAttach;
    const afterFailedDecision = experiments.get(experiment.id);
    assert.equal(afterFailedDecision.status, "running");
    assert.equal(afterFailedDecision.outcome, null);
    assert.equal(evidence.list(DEMO_PROJECT_ID).some((item) => item.id === `ev:${experiment.id}:passed`), false);
    const completed = experiments.decideOutcome(experiment.id, "passed");
    assert.equal(completed.status, "completed");
    assert.equal(completed.outcome, "passed");
    const scenarioEvidence = evidence.list(DEMO_PROJECT_ID).filter((item) => item.scenarioId === scenario.id);
    assert.equal(scenarioEvidence.length, 1);
    assert.equal(scenarioEvidence[0].status, "passed");
    assert.equal((scenarioEvidence[0].report.sampleFloor as { met: boolean }).met, true);
    assert.match(scenarioEvidence[0].report.summary as string, /样本门槛 2 名（已满足）/);
    assert.equal(evidence.freshness(DEMO_PROJECT_ID).some((item) => item.id === scenarioEvidence[0].id), false);
    const preview = iterations.getScenario(scenario.id);
    assert.equal(preview.gates.find((gate) => gate.gate === "G1")?.evidenceIds.includes(scenarioEvidence[0].id), true);
    iterations.promote(scenario.id);
    const promoted = evidence.list(DEMO_PROJECT_ID).find((item) => item.id === scenarioEvidence[0].id);
    assert.equal(promoted?.scenarioId, null);
    assert.equal(evidence.freshness(DEMO_PROJECT_ID).find((item) => item.id === scenarioEvidence[0].id)?.fresh, true);
    const promotedState = graph.getState(DEMO_PROJECT_ID);
    const health = analyzeDesign(promotedState.nodes, promotedState.edges, evidence.freshness(DEMO_PROJECT_ID));
    assert.equal(
      health.dimensions.find((dimension) => dimension.id === "pillar_evidence")?.status,
      "covered"
    );
  } finally {
    database.close();
  }
});

test("meeting the participant floor is not enough to pass when no expected behavior was observed", async () => {
  const { database, graph, evidence, director, iterations, experiments } = setup();
  try {
    const proposal = await director.propose("把过热做得更紧张", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    const experiment = experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "首次接触是否完全读不懂预警",
      hypothesis: "至少两名目标玩家能理解危险预警。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "看到预警后主动改变行为",
      negativeSignal: "完全没注意预警并误以为是卡顿",
      ambiguousSignal: "看到但说不清含义"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "entry",
      elapsedSeconds: 18,
      behavior: "没有注意热量条，只认为角色突然停住",
      quote: "是不是卡了？",
      signal: "negative"
    });
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "entry",
      elapsedSeconds: 21,
      behavior: "同样没有注意预警，以为画面失去响应",
      quote: "它怎么不动了？",
      signal: "negative"
    });
    const measured = experiments.get(experiment.id);
    assert.equal(measured.sampleFloor.met, true);
    assert.equal(measured.passGate.canPass, false);
    assert.ok(measured.passGate.blockers.some((blocker) => blocker.code === "NO_POSITIVE_SIGNAL"));
    assert.throws(() => experiments.decideOutcome(experiment.id, "passed"), /预期行为信号/);
    const stopped = experiments.decideOutcome(experiment.id, "failed");
    assert.equal(stopped.outcome, "failed");
    const failedEvidence = evidence.list(DEMO_PROJECT_ID).find((item) => item.id === `ev:${experiment.id}:failed`);
    assert.equal(failedEvidence?.status, "failed");
    assert.equal((failedEvidence?.report.sampleFloor as { met: boolean }).met, true);
    assert.equal((failedEvidence?.report.sampleFloor as { remaining: number }).remaining, 0);
  } finally {
    database.close();
  }
});

test("experiment design is editable before the first observation and locks afterwards", async () => {
  const { database, graph, director, iterations, experiments } = setup();
  try {
    const proposal = await director.propose("让释放窗口更值得等待", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    const experiment = experiments.create({
      projectId: DEMO_PROJECT_ID,
      scenarioId: scenario.id,
      name: "试玩验证：默认",
      hypothesis: "默认假设",
      targetPlayers: "首次接触玩家",
      positiveSignal: "主动重试",
      negativeSignal: "立即放弃",
      ambiguousSignal: "说不清",
      evidenceKind: "echo",
      requiredParticipants: 1
    });
    const echoEdited = experiments.updateDesign(experiment.id, {
      name: "  回响验证：释放窗口  ",
      hypothesis: "玩家能复述等待高风险窗口的取舍。",
      targetPlayers: "玩过当前方案的目标玩家",
      positiveSignal: "能主动说出一次等待或释放的取舍",
      negativeSignal: "只记得按钮与画面",
      ambiguousSignal: "只说不错但说不出细节",
      requiredParticipants: 2
    });
    assert.equal(echoEdited.name, "回响验证：释放窗口");
    assert.equal(echoEdited.evidenceKind, "echo");
    assert.equal(echoEdited.requiredParticipants, 2);
    assert.equal(echoEdited.hypothesis, "玩家能复述等待高风险窗口的取舍。");
    assert.equal(echoEdited.positiveSignal, "能主动说出一次等待或释放的取舍");
    assert.equal(echoEdited.observations.length, 0);

    const switched = experiments.updateDesign(experiment.id, { evidenceKind: "player_behavior", requiredParticipants: 1 });
    assert.equal(switched.evidenceKind, "player_behavior");
    assert.equal(switched.requiredParticipants, 2);
    assert.throws(() => experiments.updateDesign(experiment.id, { name: "   " }), /不能为空/);
    assert.throws(() => experiments.updateDesign(experiment.id, { requiredParticipants: 0 }), /正整数/);
    assert.throws(() => experiments.updateDesign(experiment.id, { hypothesis: "x".repeat(601) }), /600/);
    assert.throws(() => experiments.updateDesign("exp_missing", { name: "x" }), /Unknown experiment/);

    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P1",
      phase: "core_loop",
      elapsedSeconds: 38,
      behavior: "在危险窗口前停手并等下一次机会",
      quote: "这次我忍住了，想等更稳的时候再放。",
      signal: "positive"
    });
    assert.throws(() => experiments.updateDesign(experiment.id, { hypothesis: "事后修改判定标准" }), /已锁定/);
    experiments.addObservation({
      experimentId: experiment.id,
      participant: "P2",
      phase: "core_loop",
      elapsedSeconds: 44,
      behavior: "同样选择等待并解释了自己的取舍",
      quote: "我等了一下再用，比较稳。",
      signal: "positive"
    });
    const completed = experiments.decideOutcome(experiment.id, "passed");
    assert.equal(completed.status, "completed");
    assert.throws(() => experiments.updateDesign(experiment.id, { name: "完成后改名" }), /已完成或已放弃/);
  } finally {
    database.close();
  }
});
