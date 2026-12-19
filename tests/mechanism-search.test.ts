import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";

test("plugin-bounded mechanism search eliminates degenerate candidates before Godot or human testing", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-search-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const heat = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    assert.equal(heat.labs.length, 1);
    const heatLab = heat.labs[0];
    assert.equal(heatLab.kind, "heat_loop");
    assert.equal(heatLab.totalCandidates, 7);
    assert.deepEqual(
      heatLab.eliminated.map((item) => item.id).sort(),
      ["active_baseline", "no_cost_loop", "opening_fast", "staged_baseline"]
    );
    assert.deepEqual(
      heatLab.eliminated.find((item) => item.id === "no_cost_loop")?.reasons.map((reason) => reason.code),
      ["GF-SEARCH-WAIT-NO-EFFECT"]
    );
    assert.equal(heatLab.survivors[0].id, "opening_window");
    assert.deepEqual(
      heatLab.survivors.map((item) => item.id).sort(),
      ["opening_window", "passive_baseline", "passive_fast_cool"]
    );
    for (const survivor of heatLab.survivors) {
      const update = survivor.proposal.patch.operations.find((operation) => operation.kind === "update_node");
      assert.ok(update && update.kind === "update_node");
      const parsed = runtime.mechanisms.validate("heat_loop", update.data?.simulation);
      assert.equal(parsed.kind, "heat_loop");
    }

    const jug = runtime.mechanismSearch.run(runtime.graph.getState(runtime.holdoutProjectId));
    const jugLab = jug.labs[0];
    assert.equal(jugLab.kind, "jug_puzzle");
    assert.equal(jugLab.totalCandidates, 6);
    assert.deepEqual(
      jugLab.eliminated.map((item) => item.id).sort(),
      ["jug_classic", "jug_loose", "jug_unsolvable"]
    );
    assert.equal(
      jugLab.eliminated.find((item) => item.id === "jug_classic")?.reasons[0].code,
      "GF-SEARCH-ALREADY-ACTIVE"
    );
    assert.equal(
      jugLab.eliminated.find((item) => item.id === "jug_unsolvable")?.reasons[0].code,
      "GF-SEARCH-JUG-UNSOLVABLE"
    );
    assert.equal(jugLab.eliminated.find((item) => item.id === "jug_loose")?.reasons[0].code, "GF-SEARCH-JUG-TOO-LOOSE");
    assert.deepEqual(
      jugLab.survivors.map((item) => item.id).sort(),
      ["jug_alt", "jug_narrow", "jug_ten"]
    );
    assert.ok(jugLab.survivors.every((item) => item.metrics.some((metric) => metric.label === "最少回合")));
    assert.match(heat.note, /不修改主线、不生成证据/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("mechanism search remembers trials and only reopens them after the surrounding design context changes", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-search-memory-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const tournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 3,
      practiceRequired: false
    });
    const testedIds = tournament.entrants.map((entrant) => entrant.candidateId).sort();
    assert.deepEqual(testedIds, ["opening_window", "passive_baseline", "passive_fast_cool"]);

    const whileInFlight = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const blockedLab = whileInFlight.labs[0];
    assert.equal(blockedLab.historySuppressed, 3);
    assert.equal(blockedLab.survivors.length, 0);
    for (const candidateId of testedIds) {
      assert.equal(
        blockedLab.eliminated.find((item) => item.id === candidateId)?.reasons[0].code,
        "GF-SEARCH-IN_FLIGHT"
      );
    }
    assert.ok(blockedLab.previousTests.every((note) => note.status === "in_flight" && !note.contextChanged));

    const explicitRetest = runtime.mechanismSearch.run(
      runtime.graph.getState(runtime.demoProjectId),
      { includeSettled: true }
    );
    assert.deepEqual(
      explicitRetest.labs[0].survivors.map((candidate) => candidate.id).sort(),
      testedIds
    );
    assert.ok(
      explicitRetest.labs[0].survivors.every((candidate) =>
        candidate.flags.some((flag) => flag.code === "GF-SEARCH-HISTORY-RETEST")
      )
    );

    const state = runtime.graph.getState(runtime.demoProjectId);
    runtime.graph.applyPatch(runtime.demoProjectId, {
      id: "patch_context_changed",
      baseRevision: state.project.revision,
      title: "加入不同的战斗节奏约束",
      rationale: "验证周边设计改变后，旧试验不再被机械地当成当前结论。",
      confidence: 1,
      assumptions: [],
      operations: [
        {
          kind: "update_node",
          id: "constraint:scope",
          data: { note: "强调短局内可读的节奏变化" }
        }
      ]
    });
    const afterContextChange = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const reopenedLab = afterContextChange.labs[0];
    assert.equal(reopenedLab.historySuppressed, 0);
    assert.deepEqual(reopenedLab.survivors.map((candidate) => candidate.id).sort(), testedIds);
    assert.ok(reopenedLab.previousTests.every((note) => note.contextChanged));
    assert.ok(
      reopenedLab.survivors.every((candidate) =>
        candidate.flags.some((flag) => flag.code === "GF-SEARCH-HISTORY-CONTEXT-CHANGED")
      )
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a standalone search survivor sent into Iteration Lab is remembered without waiting for a tournament", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-search-scenario-memory-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const first = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const lab = first.labs[0];
    const candidate = lab.survivors.find((item) => item.id === "passive_baseline")!;
    const scenario = runtime.iterations.createScenario({
      projectId: runtime.demoProjectId,
      name: candidate.label,
      proposal: candidate.proposal
    });

    const afterCreate = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const afterCreateLab = afterCreate.labs[0];
    const remembered = afterCreateLab.eliminated.find((item) => item.id === "passive_baseline")!;
    assert.equal(remembered.reasons[0].code, "GF-SEARCH-IN_FLIGHT");
    assert.equal(afterCreateLab.historySuppressed, 1);
    assert.equal(afterCreateLab.previousTests.length, 1);
    assert.equal(afterCreateLab.previousTests[0].sourceKind, "scenario");
    assert.equal(afterCreateLab.previousTests[0].scenarioId, scenario.id);
    assert.equal(afterCreateLab.previousTests[0].status, "in_flight");
    assert.equal(afterCreateLab.survivors.length, 2);
    assert.equal(afterCreateLab.survivors.some((item) => item.id === "passive_baseline"), false);

    runtime.iterations.abandon(scenario.id);
    const afterAbandon = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const rejected = afterAbandon.labs[0].eliminated.find((item) => item.id === "passive_baseline")!;
    assert.equal(rejected.reasons[0].code, "GF-SEARCH-PRIOR-REJECTION");
    assert.match(rejected.reasons[0].message, /被放弃/);
    assert.equal(afterAbandon.labs[0].previousTests[0].status, "rejected");

    const retest = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId), {
      includeSettled: true
    });
    assert.equal(retest.labs[0].survivors.length, 3);
    assert.ok(
      retest.labs[0].survivors
        .find((item) => item.id === "passive_baseline")
        ?.flags.some((flag) => flag.code === "GF-SEARCH-HISTORY-RETEST")
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a tournament creation failure rolls back its tournament row, entrant scenarios and experiments together", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-tournament-create-atomic-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const originalCreate = runtime.experiments.create.bind(runtime.experiments);
    let calls = 0;
    runtime.experiments.create = (input) => {
      calls += 1;
      if (calls === 2) throw new Error("injected second entrant failure");
      return originalCreate(input);
    };
    assert.throws(
      () =>
        runtime.tournaments.create({
          projectId: runtime.demoProjectId,
          mechanismKind: "heat_loop",
          maxSurvivors: 3,
          practiceRequired: false
        }),
      /injected second entrant failure/
    );
    runtime.experiments.create = originalCreate;
    assert.equal(runtime.tournaments.list(runtime.demoProjectId).length, 0);
    assert.equal(runtime.iterations.listScenarios(runtime.demoProjectId).length, 0);
    assert.equal(runtime.experiments.list(runtime.demoProjectId).length, 0);
    assert.equal(
      (
        runtime.database.db
          .prepare("SELECT COUNT(*) AS count FROM tournament_entrants")
          .get() as { count: number }
      ).count,
      0
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
