import test from "node:test";
import assert from "node:assert/strict";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { FoundryDatabase } from "../src/core/database.js";
import { EvidenceService, stableHash } from "../src/core/evidence.js";
import { GraphService, RevisionConflictError } from "../src/core/graph.js";
import { seedDemo, DEMO_PROJECT_ID } from "../src/core/demo.js";
import { IterationService } from "../src/core/iteration.js";

function setup() {
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  seedDemo(database, graph, evidence);
  const iterations = new IterationService(database, graph, evidence);
  return { database, graph, evidence, iterations };
}

test("sketches never mutate main state or gates", () => {
  const { database, graph, evidence, iterations } = setup();
  try {
    const before = graph.getState(DEMO_PROJECT_ID);
    const gatesBefore = evidence.gates(DEMO_PROJECT_ID);
    const proposal = {
      mode: "demo" as const,
      reply: "candidate",
      patch: {
        id: "sketch_patch",
        baseRevision: before.project.revision,
        title: "A loose idea",
        rationale: "not committed",
        confidence: 0.4,
        assumptions: ["may be weak"],
        operations: [
          {
            kind: "add_node" as const,
            node: { id: "mechanic:loose", type: "mechanic" as const, title: "Loose idea", subtitle: "", data: {} }
          }
        ]
      },
      strongestCounterargument: "Only a sketch.",
      strongerAlternative: null
    };
    const sketch = iterations.saveSketch(DEMO_PROJECT_ID, "try something loose", proposal);
    assert.equal(sketch.status, "open");
    assert.equal(graph.getState(DEMO_PROJECT_ID).project.revision, before.project.revision);
    assert.deepEqual(evidence.gates(DEMO_PROJECT_ID), gatesBefore);
    assert.equal(iterations.listScenarios(DEMO_PROJECT_ID).length, 0);
  } finally {
    database.close();
  }
});

test("scenario layers preview impact without touching main, then promote atomically", async () => {
  const { database, graph, evidence, iterations } = setup();
  try {
    const deps = ["mechanic:overheat", "mechanic:dash", "loop:arena", "system:enemies"];
    evidence.attach(DEMO_PROJECT_ID, {
      id: "ev:iteration:technical",
      kind: "technical",
      status: "passed",
      subjectIds: ["experiment:heat"],
      dependencyIds: deps,
      environmentDigest: stableHash({ env: "test" }),
      artifactUri: "cas://iteration/tech",
      artifactSha256: stableHash("iteration-tech"),
      report: { pass: true }
    });
    const before = graph.getState(DEMO_PROJECT_ID);
    const proposal = await new DemoDirectorGateway().propose("把过热做得更紧张", before);
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    assert.equal(scenario.baseRevision, before.project.revision);
    assert.equal(scenario.previewRevision, before.project.revision + 1);
    assert.deepEqual(scenario.impact.updatedNodes, ["mechanic:overheat"]);
    assert.ok(scenario.impact.invalidatedEvidence.includes("ev:iteration:technical"));
    assert.equal(scenario.impact.invalidatedEvidence.length, 3);
    assert.equal(graph.getState(DEMO_PROJECT_ID).project.revision, before.project.revision);
    assert.equal(iterations.listScenarios(DEMO_PROJECT_ID)[0].status, "open");

    const promoted = iterations.promote(scenario.id);
    assert.equal(promoted.state.project.revision, before.project.revision + 1);
    assert.equal(iterations.getScenario(scenario.id).status, "committed");
    assert.equal(evidence.freshness(DEMO_PROJECT_ID).find((item) => item.id === "ev:iteration:technical")?.fresh, false);
    assert.equal(promoted.gates.find((gate) => gate.gate === "G1")?.status, "blocked");
  } finally {
    database.close();
  }
});

test("dry-run patch impact matches a scenario preview without mutating main", async () => {
  const { database, graph, evidence, iterations } = setup();
  try {
    const deps = ["mechanic:overheat", "mechanic:dash", "loop:arena", "system:enemies"];
    evidence.attach(DEMO_PROJECT_ID, {
      id: "ev:iteration:dry-run",
      kind: "technical",
      status: "passed",
      subjectIds: ["experiment:heat"],
      dependencyIds: deps,
      environmentDigest: stableHash({ env: "test" }),
      artifactUri: "cas://iteration/dry-run",
      artifactSha256: stableHash("iteration-dry-run"),
      report: { pass: true }
    });
    const before = graph.getState(DEMO_PROJECT_ID);
    const proposal = await new DemoDirectorGateway().propose("把过热做得更紧张", before);
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    evidence.attach(DEMO_PROJECT_ID, {
      id: "ev:foreign-scenario",
      scenarioId: "scenario:other-preview",
      kind: "technical",
      status: "passed",
      subjectIds: ["mechanic:overheat"],
      dependencyIds: deps,
      environmentDigest: stableHash({ env: "other-scenario" }),
      artifactUri: "cas://iteration/foreign-scenario",
      artifactSha256: stableHash("iteration-foreign-scenario"),
      report: { pass: true }
    });
    const dryRun = iterations.previewPatchImpact(DEMO_PROJECT_ID, proposal.patch);
    assert.deepEqual(dryRun.impact, scenario.impact);
    assert.equal(dryRun.impact.invalidatedEvidence.includes("ev:foreign-scenario"), false);
    assert.deepEqual(dryRun.findings, scenario.findings);
    assert.equal(dryRun.state.project.revision, before.project.revision + 1);
    assert.equal(graph.getState(DEMO_PROJECT_ID).project.revision, before.project.revision);
    assert.equal(iterations.listScenarios(DEMO_PROJECT_ID).length, 1);
    assert.throws(
      () => iterations.previewPatchImpact(DEMO_PROJECT_ID, { ...proposal.patch, baseRevision: before.project.revision - 1 }),
      RevisionConflictError
    );
  } finally {
    database.close();
  }
});

test("promotion refuses to merge across a changed main revision", async () => {
  const { database, graph, iterations } = setup();
  try {
    const before = graph.getState(DEMO_PROJECT_ID);
    const proposal = await new DemoDirectorGateway().propose("把过热做得更紧张", before);
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: proposal.patch.title, proposal });
    graph.applyPatch(DEMO_PROJECT_ID, {
      id: "advance-main",
      baseRevision: before.project.revision,
      title: "advance main",
      rationale: "concurrent main change",
      confidence: 1,
      assumptions: [],
      operations: [{ kind: "update_node", id: "constraint:scope", data: { note: "main moved" } }]
    });
    assert.throws(() => iterations.promote(scenario.id), RevisionConflictError);
    assert.equal(iterations.getScenario(scenario.id).status, "open");
  } finally {
    database.close();
  }
});

test("director alternatives are executable patches and scenarios accept ordered next layers", async () => {
  const { database, graph, iterations } = setup();
  try {
    const director = new DemoDirectorGateway();
    const first = await director.propose("把过热做得更紧张", graph.getState(DEMO_PROJECT_ID));
    assert.equal(first.alternatives?.length, 3);
    assert.equal(new Set(first.alternatives?.map((item) => item.patch.id)).size, 3);
    assert.notDeepEqual(first.alternatives?.[0].patch.operations, first.alternatives?.[1].patch.operations);

    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: first.patch.title, proposal: first });
    const second = await director.propose("让停手降温更自然，不要主动释放按钮", scenario.state);
    assert.equal(second.patch.baseRevision, scenario.previewRevision);
    assert.match(second.patch.title, /停手/);
    const layered = iterations.addLayer(scenario.id, second);
    assert.equal(layered.layerCount, 2);
    assert.equal(layered.previewRevision, scenario.baseRevision + 2);
    assert.equal(graph.getState(DEMO_PROJECT_ID).project.revision, scenario.baseRevision);
    assert.equal(layered.state.nodes.find((node) => node.id === "mechanic:overheat")?.data.variant, "passive_decay");
  } finally {
    database.close();
  }
});

test("a scenario rejects a no-op layer that only changes timestamps or labels", async () => {
  const { database, graph, iterations } = setup();
  try {
    const director = new DemoDirectorGateway();
    const first = await director.propose("把过热做得更紧张", graph.getState(DEMO_PROJECT_ID));
    const scenario = iterations.createScenario({ projectId: DEMO_PROJECT_ID, name: first.patch.title, proposal: first });
    const duplicate = {
      ...first,
      patch: {
        ...first.patch,
        id: "patch_duplicate_attempt",
        baseRevision: scenario.previewRevision,
        title: "只是换个标题的重复方案"
      }
    };
    assert.throws(() => iterations.addLayer(scenario.id, duplicate), /没有改变节点、关系或机制参数/);
    assert.equal(iterations.getScenario(scenario.id).layerCount, 1);
  } finally {
    database.close();
  }
});
