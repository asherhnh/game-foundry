import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImpactModel,
  buildProjectionGraph,
  type ImpactMapState,
  type ImpactPatch,
  type ImpactReport
} from "../src/web/impact-map-model.js";

function fixtureState(): ImpactMapState {
  return {
    project: { name: "Fixture", stage: "G2", revision: 3 },
    nodes: [
      { id: "promise:one", type: "promise", title: "风险判断", subtitle: "承诺", status: "active", data: {} },
      { id: "loop:core", type: "loop", title: "风险循环", subtitle: "循环", status: "active", data: {} },
      { id: "mechanic:heat", type: "mechanic", title: "过热", subtitle: "机制", status: "active", data: {} },
      { id: "experiment:heat", type: "experiment", title: "过热实验", subtitle: "实验", status: "active", data: {} }
    ],
    edges: [
      { id: "e:mechanic-loop", from: "mechanic:heat", to: "loop:core", type: "produces" },
      { id: "e:loop-promise", from: "loop:core", to: "promise:one", type: "supports" },
      { id: "e:experiment-mechanic", from: "experiment:heat", to: "mechanic:heat", type: "validates" }
    ],
    gates: [
      { gate: "G1", status: "passed", blockers: [], warnings: [], evidenceIds: ["ev:heat"] },
      { gate: "G2", status: "blocked", blockers: [{ code: "NO_SLICE", nodeIds: ["mechanic:heat"] }], warnings: [], evidenceIds: [] },
      { gate: "G3", status: "blocked", blockers: [], warnings: [], evidenceIds: [] },
      { gate: "G4", status: "blocked", blockers: [], warnings: [], evidenceIds: [] },
      { gate: "G5", status: "blocked", blockers: [], warnings: [], evidenceIds: [] },
      { gate: "G6", status: "blocked", blockers: [], warnings: [], evidenceIds: [] }
    ],
    evidence: [
      {
        id: "ev:heat",
        kind: "technical",
        status: "passed",
        fresh: true,
        subjectIds: ["experiment:heat"],
        dependencyIds: ["mechanic:heat", "loop:core"],
        report: { summary: "heat trace" }
      }
    ],
    slice: {
      tracked: true,
      g1Passed: true,
      g2Status: "blocked",
      slice: { status: "frozen" },
      technicalVerified: true,
      technicalMissing: [],
      behaviorVerified: true,
      echoVerified: false,
      hook: { required: true, verified: false },
      qualityApproved: true,
      capacity: { valid: true, overCapacity: false, summary: "within capacity" }
    },
    production: { tracked: false, alpha: null, workOrders: [], builds: [], readyToFreeze: false, freezeBlockers: [] },
    beta: { tracked: false, beta: null, tests: [], defects: [], rights: [], media: null, readyToFreeze: false, freezeBlockers: [] },
    release: { tracked: false, rcReady: false, rcBlockers: [], releases: [], activeRelease: null, blockers: [] },
    online: {
      tracked: false,
      currentRelease: null,
      published: false,
      feedback: [],
      incidents: [],
      observations: [],
      observationVerified: false,
      blockers: []
    }
  };
}

test("impact model computes transitive design, evidence and production effects", () => {
  const state = fixtureState();
  const patch: ImpactPatch = {
    id: "patch:heat",
    baseRevision: 3,
    title: "收紧过热",
    rationale: "改变释放窗口张力",
    confidence: 0.8,
    assumptions: [],
    operations: [
      {
        kind: "update_node",
        id: "mechanic:heat",
        data: { tension: "更紧的释放窗口" },
        reason: "让玩家更早决策"
      }
    ]
  };
  const report: ImpactReport = {
    addedNodes: [],
    removedNodes: [],
    updatedNodes: ["mechanic:heat"],
    addedEdges: [],
    removedEdges: [],
    invalidatedEvidence: ["ev:heat"],
    gateBefore: { G1: "passed", G2: "blocked" },
    gateAfter: { G1: "blocked", G2: "blocked" },
    changedGates: ["G1"]
  };
  const model = buildImpactModel(state, patch, report);
  assert.equal(model.counts.directNodeChanges, 1);
  assert.equal(model.counts.cascadedNodes, 3);
  assert.ok(model.closureIds.has("loop:core"));
  assert.ok(model.closureIds.has("promise:one"));
  assert.ok(model.closureIds.has("experiment:heat"));
  assert.equal(model.designNodes.find((node) => node.id === "mechanic:heat")?.role, "direct");
  assert.equal(model.designNodes.find((node) => node.id === "loop:core")?.role, "downstream");
  assert.equal(model.designNodes.find((node) => node.id === "experiment:heat")?.role, "revalidate");
  assert.ok(model.invalidatedEvidenceIds.has("ev:heat"));
  assert.ok(model.affectedGateIds.has("G1"));
  assert.ok(model.affectedGateIds.has("G2"));
  assert.equal(model.stages.find((stage) => stage.gate === "G1")?.affected, true);
  assert.equal(model.stages.find((stage) => stage.gate === "G2")?.downstreamRisk, true);
});

test("all four projections are real filtered views, not disabled placeholders", () => {
  const state = fixtureState();
  const model = buildImpactModel(state, null, null);
  const systems = buildProjectionGraph(model, "systems", "all");
  const experience = buildProjectionGraph(model, "experience", "all");
  const evidence = buildProjectionGraph(model, "evidence", "all");
  const production = buildProjectionGraph(model, "production", "all");

  assert.equal(systems.projection, "systems");
  assert.equal(systems.nodes.length, state.nodes.length);
  assert.ok(experience.nodes.length > 0);
  assert.ok(evidence.nodes.some((node) => node.source === "evidence"));
  assert.ok(evidence.nodes.some((node) => node.source === "gate"));
  assert.equal(production.nodes.length, 6);
  assert.ok(production.nodes.every((node) => node.source === "stage"));
  assert.ok(production.edges.length >= 5);
  for (const graph of [systems, experience, evidence, production]) {
    assert.ok(graph.width > 0 && graph.height > 0);
    assert.ok(graph.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)));
  }
});

test("stale proposals are flagged and excluded from the impact model", () => {
  const state = fixtureState();
  const stalePatch: ImpactPatch = {
    id: "patch:stale",
    baseRevision: 2,
    title: "过期补丁",
    rationale: "基于旧修订",
    confidence: 0.6,
    assumptions: [],
    operations: [{ kind: "update_node", id: "mechanic:heat", title: "不应出现" }]
  };
  const model = buildImpactModel(state, stalePatch, null);
  assert.equal(model.stale, true);
  assert.equal(model.proposal, null);
  assert.equal(model.counts.directNodeChanges, 0);
  assert.equal(model.designNodes.some((node) => node.title === "不应出现"), false);
});

