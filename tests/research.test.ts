import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import {
  ResearchComparable,
  ResearchConnector,
  ResearchSource,
  SteamResearchConnector
} from "../src/core/research.js";

function sampleResearch(count = 4): { sources: ResearchSource[]; comparables: ResearchComparable[]; warnings: string[] } {
  const comparables: ResearchComparable[] = [];
  const sources: ResearchSource[] = [];
  const titles = ["Baseline One", "Baseline Two", "Baseline Three", "Baseline Four", "Baseline Five", "Baseline Six"];
  for (let index = 0; index < count; index += 1) {
    const sourceId = `rs_test_${index + 1}`;
    const url = `https://store.steampowered.com/app/${1000 + index}/`;
    const snapshot = {
      appId: String(1000 + index),
      name: titles[index],
      priceUsd: 9.99 + index * 5,
      recommendationsTotal: 7000 - index * 500
    };
    sources.push({
      id: sourceId,
      title: `${titles[index]} — Steam 商店`,
      url,
      publisher: `Studio ${index + 1}`,
      sourceType: "steam_store",
      fetchedAt: "2026-01-01T00:00:00.000Z",
      contentSha256: `sha_${index + 1}`,
      excerpt: "A comparable game used for deterministic research tests.",
      snapshot
    });
    comparables.push({
      appId: String(1000 + index),
      title: titles[index],
      url,
      sourceId,
      developers: [`Studio ${index + 1}`],
      publishers: [`Studio ${index + 1}`],
      releaseDate: index < 2 ? "2025-06-01" : "2023-04-01",
      comingSoon: false,
      isFree: index === 3,
      priceUsd: index === 3 ? null : 9.99 + index * 5,
      discountPercent: 0,
      genres: ["Indie", "Action"],
      categories: index === 2 ? ["Single-player", "Multi-player"] : ["Single-player"],
      recommendationsTotal: 7000 - index * 500,
      shortDescription: "A comparable game used for deterministic research tests."
    });
  }
  return { sources, comparables, warnings: [] };
}

const fakeConnector: ResearchConnector = {
  async searchComparables() {
    return sampleResearch();
  }
};

const g0Patch = {
  id: "patch_g0_fixture",
  baseRevision: 1,
  title: "建立 G0 草案",
  rationale: "为调研门与立项门联调提供完整宪章结构。",
  confidence: 0.8,
  assumptions: ["测试夹具不代表真实创意判断"],
  operations: [
    {
      kind: "add_node",
      node: {
        id: "charter:main",
        type: "charter",
        title: "调研门测试项目",
        subtitle: "范围：单人可完成的小型原型",
        data: { purpose: "验证 R0 调研与 G0 人工确认" }
      }
    },
    {
      kind: "add_node",
      node: {
        id: "promise:main",
        type: "promise",
        title: "短局中做出一次有代价的风险选择",
        subtitle: "玩家承诺",
        data: { summary: "短局中做出一次有代价的风险选择" }
      }
    },
    {
      kind: "add_node",
      node: {
        id: "pillar:main",
        type: "pillar",
        title: "风险判断",
        subtitle: "体验支柱",
        data: { observableSignal: "玩家会主动等待更危险但收益更高的窗口" }
      }
    },
    {
      kind: "add_node",
      node: {
        id: "loop:main",
        type: "loop",
        title: "观察—冒险—兑现—复盘",
        subtitle: "核心循环",
        data: { pacingPattern: "每轮 20–60 秒" }
      }
    },
    { kind: "add_edge", edge: { id: "e1", from: "mechanic:placeholder", to: "loop:main", type: "produces" } }
  ]
};

test("R0 research snapshots, human research decision and G0 confirmation form a real gate", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-research-flow-"));
  const runtime = createFoundry(root, { seed: false, researchConnector: fakeConnector });
  try {
    const project = runtime.graph.createProject("调研门测试项目", undefined, {
      description: "单人动作 roguelike，用短局验证风险判断"
    });
    assert.equal(project.stage, "R0");
    runtime.graph.applyPatch(project.id, {
      ...g0Patch,
      operations: g0Patch.operations.filter(
        (operation) => !(operation.kind === "add_edge" && operation.edge.from === "mechanic:placeholder")
      )
    });
    const g0Before = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")!;
    assert.equal(g0Before.status, "blocked");
    assert.ok(g0Before.blockers.some((item) => item.code === "GF-G0-RESEARCH"));

    const researched = await runtime.research.run(project.id, { query: "action roguelike" });
    assert.equal(researched.brief?.status, "ready");
    assert.equal(researched.brief?.comparables.length, 4);
    assert.equal(researched.brief?.sources.length, 4);
    assert.ok(researched.brief?.findings.some((item) => item.basis === "fact"));
    assert.ok(researched.brief?.findings.some((item) => item.basis === "inference"));
    assert.equal(researched.brief?.stale, false);
    assert.equal(runtime.graph.getProject(project.id).stage, "R0");
    assert.ok(
      runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")!.blockers.some(
        (item) => item.code === "GF-G0-RESEARCH"
      )
    );

    const approvedResearch = runtime.research.decide(project.id, researched.brief!.id, "proceed");
    assert.equal(approvedResearch.researchApproved, true);
    assert.equal(runtime.graph.getProject(project.id).stage, "G0");
    const awaitingHuman = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")!;
    assert.ok(awaitingHuman.blockers.some((item) => item.code === "GF-G0-CONFIRM"));

    const confirmed = runtime.research.confirmG0(project.id, researched.brief!.id, "接受当前创作脊柱与单人范围");
    assert.equal(confirmed.g0ApprovalFresh, true);
    assert.equal(runtime.graph.getProject(project.id).stage, "G1");
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")?.status, "passed");

    const memory = runtime.iterationMemory.snapshot(project.id, runtime.graph.getState(project.id));
    assert.equal(memory.research?.query, "action roguelike");
    assert.equal(memory.gateBlockers.some((item) => item.code === "GF-G0-CONFIRM"), false);

    runtime.graph.applyPatch(project.id, {
      id: "patch_change_pillar",
      baseRevision: 2,
      title: "改变体验支柱",
      rationale: "验证旧立项确认失效。",
      confidence: 0.7,
      assumptions: [],
      operations: [{ kind: "update_node", id: "pillar:main", title: "风险判断与资源管理" }]
    });
    const changed = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")!;
    assert.ok(changed.blockers.some((item) => item.code === "GF-G0-CONFIRM"));
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("research expires, superseded briefs invalidate approval, narrow requires a limit, and stop blocks G0", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-research-expiry-"));
  let now = new Date("2026-01-01T00:00:00.000Z");
  const runtime = createFoundry(root, {
    seed: false,
    researchConnector: fakeConnector,
    researchClock: () => now
  });
  try {
    const project = runtime.graph.createProject("过期测试", undefined, { description: "puzzle" });
    runtime.graph.applyPatch(project.id, { ...g0Patch, operations: g0Patch.operations.filter((op) => op.kind !== "add_edge") });
    const first = await runtime.research.run(project.id, { query: "puzzle" });
    runtime.research.decide(project.id, first.brief!.id, "proceed");
    runtime.research.confirmG0(project.id, first.brief!.id);
    now = new Date("2026-02-15T00:00:00.000Z");
    assert.equal(runtime.research.stateFor(project.id).brief?.stale, true);
    assert.ok(
      runtime.evidence.gates(project.id).find((gate) => gate.gate === "G0")!.blockers.some(
        (item) => item.code === "GF-G0-RESEARCH" && item.title.includes("过期")
      )
    );

    const second = await runtime.research.run(project.id, { query: "puzzle" });
    assert.equal(second.historyCount, 2);
    assert.equal(runtime.graph.getProject(project.id).stage, "R0");
    assert.equal(second.g0ApprovalFresh, false);
    assert.throws(() => runtime.research.decide(project.id, second.brief!.id, "narrow", ""), /范围限制/);
    runtime.research.decide(project.id, second.brief!.id, "narrow", "只做单机、单一谜题机制");
    assert.equal(runtime.graph.getProject(project.id).stage, "G0");

    const stoppedProject = runtime.graph.createProject("停止测试", undefined, { description: "puzzle" });
    const stoppedBrief = await runtime.research.run(stoppedProject.id, { query: "puzzle" });
    runtime.research.decide(stoppedProject.id, stoppedBrief.brief!.id, "stop");
    assert.equal(runtime.graph.getProject(stoppedProject.id).stage, "STOPPED");
    assert.ok(
      runtime.evidence.gates(stoppedProject.id).find((gate) => gate.gate === "G0")!.blockers.some(
        (item) => item.code === "GF-G0-RESEARCH"
      )
    );
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("insufficient comparable evidence cannot pass R0", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-research-thin-"));
  const thinConnector: ResearchConnector = {
    async searchComparables() {
      return sampleResearch(2);
    }
  };
  const runtime = createFoundry(root, { seed: false, researchConnector: thinConnector });
  try {
    const project = runtime.graph.createProject("薄样本测试", undefined, { description: "very narrow concept" });
    const state = await runtime.research.run(project.id, { query: "xyzzy" });
    assert.equal(state.brief?.status, "insufficient");
    assert.equal(state.brief?.recommendation, "insufficient");
    assert.throws(() => runtime.research.decide(project.id, state.brief!.id, "proceed"), /证据充分/);
    assert.equal(runtime.graph.getProject(project.id).stage, "R0");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Steam connector captures structured store snapshots and hashes each source", async () => {
  const requested: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    if (url.includes("/api/storesearch/")) {
      return new Response(
        JSON.stringify({ items: [{ id: 1145360, name: "Hades" }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        "1145360": {
          success: true,
          data: {
            name: "Hades",
            type: "game",
            short_description: "Defy the god of the dead in this rogue-like dungeon crawler.",
            developers: ["Supergiant Games"],
            publishers: ["Supergiant Games"],
            genres: [{ description: "Action" }, { description: "Indie" }],
            categories: [{ description: "Single-player" }],
            release_date: { date: "Sep 17, 2020", coming_soon: false },
            is_free: false,
            price_overview: { initial: 2499, final: 624, discount_percent: 75 },
            recommendations: { total: 280000 },
            platforms: { windows: true, mac: true, linux: false }
          }
        }
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;
  const connector = new SteamResearchConnector(fakeFetch, () => new Date("2026-01-01T00:00:00.000Z"));
  const result = await connector.searchComparables("action roguelike", 6);
  assert.equal(result.comparables.length, 1);
  assert.equal(result.sources.length, 1);
  assert.equal(result.comparables[0].priceUsd, 24.99);
  assert.equal(result.comparables[0].recommendationsTotal, 280000);
  assert.match(result.sources[0].contentSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.sources[0].fetchedAt, "2026-01-01T00:00:00.000Z");
  assert.ok(requested[0].includes("term=action%20roguelike"));
  assert.ok(requested[1].includes("appids=1145360"));
});
