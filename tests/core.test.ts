import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FoundryDatabase } from "../src/core/database.js";
import { EvidenceService, stableHash } from "../src/core/evidence.js";
import { GraphService, GraphValidationError, RevisionConflictError } from "../src/core/graph.js";
import { GraphEdge, GraphNode, RuleFinding } from "../src/core/schema.js";
import { analyzeDesign, evaluateGates, validateGraph } from "../src/core/rules.js";

function graphFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "foundry-core-"));
  const database = new FoundryDatabase(":memory:");
  const graph = new GraphService(database);
  const evidence = new EvidenceService(database, graph);
  const project = graph.createProject("Test Game", "project_test");
  graph.applyPatch(
    project.id,
    {
      id: "seed",
      baseRevision: 1,
      title: "seed",
      rationale: "test",
      confidence: 1,
      assumptions: [],
      operations: [
        { kind: "add_node", node: { id: "charter", type: "charter", title: "Charter", subtitle: "", data: {} } },
        { kind: "add_node", node: { id: "promise", type: "promise", title: "Promise", subtitle: "", data: {} } },
        { kind: "add_node", node: { id: "pillar", type: "pillar", title: "Pillar", subtitle: "", data: { observableSignal: "Player retries" } } },
        { kind: "add_node", node: { id: "loop", type: "loop", title: "Loop", subtitle: "", data: { outcome: "Clear one encounter", pacingPattern: "pressure then release" } } },
        { kind: "add_node", node: { id: "mechanic", type: "mechanic", title: "Mechanic", subtitle: "", data: { playerVerb: "Choose risk", tension: "1", feedback: "Visible meter" } } },
        { kind: "add_node", node: { id: "assumption", type: "assumption", title: "Assumption", subtitle: "", data: {} } },
        { kind: "add_node", node: { id: "experiment", type: "experiment", title: "Experiment", subtitle: "", data: { signals: ["retries"] } } },
        { kind: "add_edge", edge: { id: "e1", from: "promise", to: "pillar", type: "supports" } },
        { kind: "add_edge", edge: { id: "e2", from: "loop", to: "promise", type: "supports" } },
        { kind: "add_edge", edge: { id: "e3", from: "mechanic", to: "loop", type: "produces" } },
        { kind: "add_edge", edge: { id: "e4", from: "experiment", to: "assumption", type: "derived_from" } },
        { kind: "add_edge", edge: { id: "e5", from: "experiment", to: "mechanic", type: "validates" } }
      ]
    }
  );
  return { dir, database, graph, evidence, projectId: project.id };
}

test("graph patch uses compare-and-swap and rejects stale revisions", () => {
  const f = graphFixture();
  try {
    const stale = {
      id: "stale",
      baseRevision: 1,
      title: "stale",
      rationale: "test",
      confidence: 0.5,
      assumptions: [],
      operations: [{ kind: "update_node", id: "mechanic", data: { tension: 2 } }]
    };
    assert.throws(() => f.graph.applyPatch(f.projectId, stale), RevisionConflictError);
    assert.equal(f.graph.getProject(f.projectId).revision, 2);
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("rollback restores the previous snapshot as a new revision and invalidates evidence for the undone state", () => {
  const f = graphFixture();
  try {
    const baseline = f.graph.getState(f.projectId);
    assert.equal(f.graph.rollbackTarget(f.projectId), null);
    f.graph.applyPatch(f.projectId, {
      id: "risky_change",
      baseRevision: baseline.project.revision,
      title: "把张力参数推得过头",
      rationale: "验证回退不会改写旧修订。",
      confidence: 0.7,
      assumptions: [],
      operations: [{ kind: "update_node", id: "mechanic", data: { tension: "10" } }]
    });
    const risky = f.graph.getState(f.projectId);
    assert.equal(
      risky.nodes.find((node) => node.id === "mechanic")?.data.tension,
      "10"
    );
    f.evidence.attach(f.projectId, {
      id: "ev_risky_state",
      kind: "technical",
      status: "passed",
      subjectIds: ["mechanic"],
      dependencyIds: [],
      environmentDigest: stableHash({ engine: "fixture" }),
      artifactUri: "cas://risky-state",
      artifactSha256: stableHash("risky-state"),
      report: { passed: true }
    });
    assert.equal(f.evidence.freshness(f.projectId).find((item) => item.id === "ev_risky_state")?.fresh, true);
    assert.throws(
      () => f.graph.rollbackLast(f.projectId, baseline.project.revision),
      RevisionConflictError
    );
    assert.equal(f.graph.getProject(f.projectId).revision, risky.project.revision);

    const restored = f.graph.rollbackLast(f.projectId, risky.project.revision);
    assert.equal(restored.project.revision, risky.project.revision + 1);
    assert.equal(restored.nodes.find((node) => node.id === "mechanic")?.data.tension, "1");
    assert.deepEqual(
      restored.edges.map((edge) => edge.id).sort(),
      baseline.edges.map((edge) => edge.id).sort()
    );
    assert.equal(f.evidence.freshness(f.projectId).find((item) => item.id === "ev_risky_state")?.fresh, false);
    const revisions = f.graph.listRevisions(f.projectId);
    assert.deepEqual(
      revisions.slice(0, 3).map((item) => [item.revision, item.cause]),
      [
        [4, "rollback"],
        [3, "patch"],
        [2, "patch"]
      ]
    );
    assert.equal(revisions[0].sourceId, "2");
    assert.equal(f.graph.rollbackTarget(f.projectId), null);
    assert.ok(
      f.graph
        .getAudit(f.projectId)
        .some((entry) => entry.command === "graph.rollback" && entry.target === "r2")
    );
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("nested transactions use savepoints so an outer failure rolls back graph, snapshot, audit and evidence together", () => {
  const f = graphFixture();
  try {
    const before = f.graph.getState(f.projectId);
    const auditBefore = f.graph.getAudit(f.projectId, 100).length;
    assert.throws(
      () =>
        f.database.transaction(() => {
          f.graph.applyPatch(f.projectId, {
            id: "nested_change",
            baseRevision: before.project.revision,
            title: "嵌套写入后由外层失败撤销",
            rationale: "验证跨服务事务。",
            confidence: 1,
            assumptions: [],
            operations: [{ kind: "update_node", id: "mechanic", data: { tension: "80" } }]
          });
          f.evidence.attach(f.projectId, {
            id: "ev_nested",
            kind: "technical",
            status: "passed",
            subjectIds: ["mechanic"],
            dependencyIds: [],
            environmentDigest: stableHash({ engine: "fixture" }),
            artifactUri: "cas://nested",
            artifactSha256: stableHash("nested"),
            report: { ok: true }
          });
          throw new Error("injected outer failure");
        }),
      /injected outer failure/
    );
    const after = f.graph.getState(f.projectId);
    assert.equal(after.project.revision, before.project.revision);
    assert.equal(after.nodes.find((node) => node.id === "mechanic")?.data.tension, "1");
    assert.equal(f.evidence.list(f.projectId).some((item) => item.id === "ev_nested"), false);
    assert.equal(f.graph.getAudit(f.projectId, 100).length, auditBefore);
    assert.equal(f.graph.listRevisions(f.projectId).some((item) => item.sourceId === "nested_change"), false);

    const committed = f.database.transaction(() =>
      f.graph.applyPatch(f.projectId, {
        id: "after_nested_rollback",
        baseRevision: before.project.revision,
        title: "保存点回滚后事务仍可继续使用",
        rationale: "确认连接没有停留在失败事务中。",
        confidence: 1,
        assumptions: [],
        operations: [{ kind: "update_node", id: "mechanic", data: { tension: "2" } }]
      })
    );
    assert.equal(committed.project.revision, before.project.revision + 1);
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("hard dependency cycles are rejected atomically", () => {
  const f = graphFixture();
  try {
    const before = f.graph.getState(f.projectId);
    assert.throws(
      () =>
        f.graph.applyPatch(f.projectId, {
          id: "cycle",
          baseRevision: before.project.revision,
          title: "cycle",
          rationale: "test",
          confidence: 1,
          assumptions: [],
          operations: [
            { kind: "add_edge", edge: { id: "dep1", from: "loop", to: "mechanic", type: "depends_on" } },
            { kind: "add_edge", edge: { id: "dep2", from: "mechanic", to: "loop", type: "depends_on" } }
          ]
        }),
      GraphValidationError
    );
    const after = f.graph.getState(f.projectId);
    assert.equal(after.project.revision, before.project.revision);
    assert.equal(after.edges.some((edge) => edge.id === "dep1"), false);
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("evidence becomes stale when its dependency changes and blocks G1", () => {
  const f = graphFixture();
  try {
    const env = stableHash({ engine: "fixture", platform: process.platform });
    f.evidence.attach(f.projectId, {
      id: "ev-tech",
      kind: "technical",
      status: "passed",
      subjectIds: ["experiment"],
      dependencyIds: ["mechanic", "loop"],
      environmentDigest: env,
      artifactUri: "cas://tech",
      artifactSha256: stableHash("tech"),
      report: { pass: true }
    });
    f.evidence.attach(f.projectId, {
      id: "ev-behavior",
      kind: "player_behavior",
      status: "passed",
      subjectIds: ["mechanic"],
      dependencyIds: ["mechanic", "loop"],
      environmentDigest: env,
      artifactUri: "cas://behavior",
      artifactSha256: stableHash("behavior"),
      report: { players: 3 }
    });
    assert.equal(f.evidence.gates(f.projectId).find((gate) => gate.gate === "G1")?.status, "passed");
    f.graph.applyPatch(f.projectId, {
      id: "tighten",
      baseRevision: f.graph.getProject(f.projectId).revision,
      title: "tighten",
      rationale: "test",
      confidence: 0.8,
      assumptions: [],
      operations: [{ kind: "update_node", id: "mechanic", data: { tension: 2 } }]
    });
    const fresh = f.evidence.freshness(f.projectId);
    assert.ok(fresh.every((item) => item.fresh === false));
    const g1 = f.evidence.gates(f.projectId).find((gate) => gate.gate === "G1");
    assert.equal(g1?.status, "blocked");
    assert.ok(g1?.blockers.some((item) => item.code === "GF-G1-EVIDENCE-TECHNICAL"));
    assert.equal(g1?.evidenceIds.length, 0);
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("G1 requires passed player evidence to cover at least one active design experiment, not just exist somewhere", () => {
  const f = graphFixture();
  try {
    const env = stableHash({ engine: "fixture", platform: process.platform });
    for (const kind of ["technical", "player_behavior"] as const) {
      f.evidence.attach(f.projectId, {
        id: `ev_unrelated_${kind}`,
        kind,
        status: "passed",
        subjectIds: ["pillar"],
        dependencyIds: [],
        environmentDigest: env,
        artifactUri: `cas://unrelated-${kind}`,
        artifactSha256: stableHash(`unrelated-${kind}`),
        report: { unrelated: true }
      });
    }
    const blocked = f.evidence.gates(f.projectId).find((gate) => gate.gate === "G1");
    assert.equal(blocked?.status, "blocked");
    assert.ok(
      blocked?.blockers.some((item) => item.code === "GF-G1-EXPERIMENT-COVERAGE")
    );

    f.evidence.attach(f.projectId, {
      id: "ev_mechanic_player",
      kind: "player_behavior",
      status: "passed",
      subjectIds: ["mechanic"],
      dependencyIds: [],
      environmentDigest: env,
      artifactUri: "cas://mechanic-player",
      artifactSha256: stableHash("mechanic-player"),
      report: { covered: true }
    });
    const after = f.evidence.gates(f.projectId).find((gate) => gate.gate === "G1");
    assert.equal(
      after?.blockers.some((item) => item.code === "GF-G1-EXPERIMENT-COVERAGE"),
      false
    );
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("G1 blocks when player evidence cannot reach every active pillar through produces/supports", () => {
  const f = graphFixture();
  try {
    const state = f.graph.getState(f.projectId);
    const passed = [
      {
        id: "ev_tech",
        kind: "technical",
        status: "passed" as const,
        fresh: true,
        subjectIds: ["mechanic"]
      },
      {
        id: "ev_player",
        kind: "player_behavior",
        status: "passed" as const,
        fresh: true,
        subjectIds: ["mechanic"]
      }
    ];
    const withoutPillarSupport = state.edges.filter((edge) => !(edge.from === "promise" && edge.to === "pillar"));
    const blocked = evaluateGates(
      state.nodes,
      withoutPillarSupport,
      passed,
      state.project.revision
    ).find((gate) => gate.gate === "G1");
    assert.equal(blocked?.status, "blocked");
    assert.ok(
      blocked?.blockers.some(
        (item) => item.code === "GF-G1-PILLAR-COVERAGE" && item.nodeIds.includes("pillar")
      )
    );

    const connected = evaluateGates(state.nodes, state.edges, passed, state.project.revision).find(
      (gate) => gate.gate === "G1"
    );
    assert.equal(
      connected?.blockers.some((item) => item.code === "GF-G1-PILLAR-COVERAGE"),
      false
    );
  } finally {
    f.database.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("rule engine reports unsupported pillars and untested assumptions", () => {
  const now = new Date().toISOString();
  const nodes: GraphNode[] = [
    { id: "p", type: "pillar", title: "Unsupported", subtitle: "", status: "active", data: {}, createdAt: now, updatedAt: now },
    { id: "a", type: "assumption", title: "Untested", subtitle: "", status: "active", data: {}, createdAt: now, updatedAt: now }
  ];
  const findings: RuleFinding[] = validateGraph(nodes, [] as GraphEdge[]);
  assert.deepEqual(findings.map((item) => item.code).sort(), ["GF-WARN-101", "GF-WARN-102", "GF-WARN-206"]);
});

test("design health reports actionable coverage without a fake score", () => {
  const now = new Date().toISOString();
  const nodes: GraphNode[] = [
    {
      id: "p",
      type: "pillar",
      title: "Readable risk",
      subtitle: "",
      status: "active",
      data: { observableSignal: "Player stops before overload" },
      createdAt: now,
      updatedAt: now
    },
    {
      id: "m",
      type: "mechanic",
      title: "Heat",
      subtitle: "",
      status: "active",
      data: { playerVerb: "Attack or vent", tension: "Damage versus overload" },
      createdAt: now,
      updatedAt: now
    },
    {
      id: "e",
      type: "experiment",
      title: "Heat test",
      subtitle: "",
      status: "active",
      data: { signals: ["retries after overload"] },
      createdAt: now,
      updatedAt: now
    }
  ];
  const edges: GraphEdge[] = [
    { id: "1", from: "m", to: "e", type: "validates", createdAt: now },
    { id: "2", from: "m", to: "p", type: "supports", createdAt: now }
  ];
  const report = analyzeDesign(nodes, edges, []);
  const dimensions = Object.fromEntries(report.dimensions.map((item) => [item.id, item]));
  assert.equal(dimensions.player_verb.status, "covered");
  assert.equal(dimensions.decision_tension.status, "covered");
  assert.equal(dimensions.feedback_readability.status, "missing");
  assert.deepEqual(dimensions.feedback_readability.gaps, ["Heat"]);
  assert.equal(dimensions.pillar_observable.status, "covered");
  assert.equal(dimensions.experiment_signals.status, "covered");
  assert.equal(dimensions.evidence_coverage.status, "missing");
  assert.equal(dimensions.pillar_evidence.status, "missing");
  assert.equal("score" in report, false);
  const covered = analyzeDesign(nodes, edges, [
    {
      id: "ev_mechanic",
      kind: "player_behavior",
      status: "passed",
      fresh: true,
      subjectIds: ["m"]
    }
  ]);
  assert.equal(
    covered.dimensions.find((item) => item.id === "evidence_coverage")?.status,
    "covered"
  );
  assert.equal(
    covered.dimensions.find((item) => item.id === "evidence_coverage")?.gaps.length,
    0
  );
  assert.equal(
    covered.dimensions.find((item) => item.id === "pillar_evidence")?.status,
    "covered"
  );
});

test("design health exposes content demand over the hard scope cap", () => {
  const now = new Date().toISOString();
  const base = { subtitle: "", status: "active" as const, createdAt: now, updatedAt: now };
  const nodes: GraphNode[] = [
    { ...base, id: "c", type: "constraint", title: "Scope", data: { maxEnemies: 3, maxBosses: 1 } },
    { ...base, id: "s", type: "system", title: "Enemies", data: { types: 4, bosses: 2 } }
  ];
  const findings = validateGraph(nodes, [] as GraphEdge[]);
  assert.ok(findings.some((item) => item.code === "GF-HARD-401"));
  assert.ok(findings.some((item) => item.code === "GF-HARD-402"));
  const report = analyzeDesign(nodes, [] as GraphEdge[], []);
  const budget = report.dimensions.find((item) => item.id === "scope_budget");
  assert.equal(budget?.status, "missing");
  assert.match(budget?.gaps[0] ?? "", /敌人 4\/3/);
});
