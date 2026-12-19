import test from "node:test";
import assert from "node:assert/strict";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { FoundryDatabase } from "../src/core/database.js";
import { DEMO_PROJECT_ID, seedDemo } from "../src/core/demo.js";
import { EvidenceService } from "../src/core/evidence.js";
import { applyOperations, GraphService } from "../src/core/graph.js";
import { IterationService } from "../src/core/iteration.js";
import { analyzeSimulation } from "../src/core/simulation.js";

test("strategy sandbox distinguishes dominant, risk-reward and non-rewarded variants", async () => {
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  seedDemo(database, graph, evidence);
  try {
    const state = graph.getState(DEMO_PROJECT_ID);
    const proposal = await new DemoDirectorGateway().propose("把过热做得更紧张", state);
    const results = Object.fromEntries(
      (proposal.alternatives ?? []).map((alternative) => {
        const next = applyOperations(state.nodes, state.edges, alternative.patch);
        return [alternative.id, analyzeSimulation({ ...state, nodes: next.nodes, edges: next.edges })];
      })
    );
    assert.ok(results.active_release?.flags.some((flag) => flag.code === "GF-SIM-DOMINANT"));
    assert.ok(results.active_release?.flags.some((flag) => flag.code === "GF-SIM-RISK-NOT-REWARDED"));
    assert.equal(results.passive_decay?.flags.some((flag) => flag.severity === "warning"), false);
    assert.ok(results.passive_decay?.flags.some((flag) => flag.code === "GF-SIM-TRADEOFF-VISIBLE"));
    const passiveStrategies = results.passive_decay?.strategies ?? [];
    const safest = passiveStrategies.find((item) => item.id === results.passive_decay?.safestStrategyId);
    const best = passiveStrategies.find((item) => item.id === results.passive_decay?.bestDamageStrategyId);
    assert.ok(best && safest && best.damage > safest.damage && best.overheats > safest.overheats);
  } finally {
    database.close();
  }
});

test("scenario simulation recomputes when a later layer changes the mechanic", async () => {
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  seedDemo(database, graph, evidence);
  const director = new DemoDirectorGateway();
  const iterations = new IterationService(database, graph, evidence);
  try {
    const first = await director.propose("停手降温", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: first.patch.title, proposal: first });
    assert.ok(scenario.simulation?.flags.some((flag) => flag.code === "GF-SIM-TRADEOFF-VISIBLE"));
    const second = await director.propose("改成积攒爆发", scenario.state);
    const layered = iterations.addLayer(scenario.id, second);
    assert.ok(layered.simulation?.flags.some((flag) => flag.code === "GF-SIM-RISK-NOT-REWARDED"));
    assert.equal(layered.simulation?.parameters.releaseThreshold, 82);
  } finally {
    database.close();
  }
});

test("opening-window variant makes timing outperform every fixed heat threshold", async () => {
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  seedDemo(database, graph, evidence);
  const director = new DemoDirectorGateway();
  const iterations = new IterationService(database, graph, evidence);
  try {
    const passive = await director.propose("停手降温", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: passive.patch.title, proposal: passive });
    const staged = await director.propose("把释放做成积攒爆发", scenario.state);
    iterations.addLayer(scenario.id, staged);
    const feedback = await director.propose(
      "真人反馈：每次都等热量满后立刻释放；反正满了就按，没什么好想的。请改成需要积攒的爆发窗口，让玩家等待更值得冒险的一刻。",
      iterations.getScenario(scenario.id).state
    );
    const layered = iterations.addLayer(scenario.id, feedback);
    const simulation = layered.simulation;
    assert.ok(simulation);
    assert.equal(simulation.parameters.openingEvery, 5);
    assert.equal(simulation.bestDamageStrategyId, "opening_safe");
    assert.ok(simulation.flags.some((flag) => flag.code === "GF-SIM-OPENING-TIMING-MATTERS"));
    assert.equal(simulation.flags.some((flag) => flag.code === "GF-SIM-DOMINANT"), false);
    const opening = simulation.strategies.find((item) => item.id === "opening_safe");
    const fixed = simulation.strategies.filter((item) => item.id.startsWith("threshold_"));
    assert.ok(opening && opening.damage > Math.max(...fixed.map((item) => item.damage)));
    assert.ok(opening.openingReleases > 0);
    assert.ok(fixed.some((item) => item.overheats > 0));
  } finally {
    database.close();
  }
});
