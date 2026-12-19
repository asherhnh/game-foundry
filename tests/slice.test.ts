import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { ResearchComparable, ResearchConnector, ResearchSource } from "../src/core/research.js";
import { computeCapacityForecast } from "../src/core/slice.js";

const researchFixture: { sources: ResearchSource[]; comparables: ResearchComparable[]; warnings: string[] } = {
  sources: [],
  comparables: [],
  warnings: []
};
for (let index = 0; index < 4; index += 1) {
  const sourceId = `rs_slice_${index + 1}`;
  const url = `https://store.steampowered.com/app/${3000 + index}/`;
  const title = `Comparable ${index + 1}`;
  researchFixture.sources.push({
    id: sourceId,
    title,
    url,
    publisher: "Fixture Studio",
    sourceType: "steam_store",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    contentSha256: `${index + 2}`.repeat(64),
    excerpt: "Comparable action game.",
    snapshot: { appId: String(3000 + index), title }
  });
  researchFixture.comparables.push({
    appId: String(3000 + index),
    title,
    url,
    sourceId,
    developers: ["Fixture Studio"],
    publishers: ["Fixture Studio"],
    releaseDate: "2025-01-01",
    comingSoon: false,
    isFree: false,
    priceUsd: 12.99,
    discountPercent: 0,
    genres: ["Action", "Indie"],
    categories: ["Single-player"],
    recommendationsTotal: 1500,
    shortDescription: "Comparable action game."
  });
}
const researchConnector: ResearchConnector = {
  async searchComparables() {
    return structuredClone(researchFixture);
  }
};

const g1GraphPatch = {
  id: "patch_g0_g1_fixture",
  baseRevision: 1,
  title: "建立 G0/G1 测试基线",
  rationale: "为 G2 切片验收提供已通过 G1 的真实状态。",
  confidence: 0.8,
  assumptions: [],
  operations: [
    { kind: "add_node", node: { id: "charter:main", type: "charter", title: "G2 测试项目", subtitle: "宪章", data: {} } },
    { kind: "add_node", node: { id: "promise:main", type: "promise", title: "短局风险判断", subtitle: "承诺", data: {} } },
    { kind: "add_node", node: { id: "pillar:main", type: "pillar", title: "有代价的选择", subtitle: "支柱", data: { observableSignal: "玩家主动等待高风险窗口" } } },
    { kind: "add_node", node: { id: "loop:main", type: "loop", title: "观察—冒险—兑现", subtitle: "循环", data: { pacingPattern: "每轮 30 秒" } } },
    { kind: "add_node", node: { id: "mechanic:main", type: "mechanic", title: "蓄热与释放", subtitle: "机制", data: { playerVerb: "蓄热并选择释放", tension: "收益与过热", feedback: "热量条与音效" } } },
    { kind: "add_node", node: { id: "experiment:main", type: "experiment", title: "风险窗口是否可读", subtitle: "实验", data: { signals: ["玩家会主动等待高风险窗口"] } } },
    { kind: "add_edge", edge: { id: "e:m-l", from: "mechanic:main", to: "loop:main", type: "produces" } },
    { kind: "add_edge", edge: { id: "e:l-p", from: "loop:main", to: "promise:main", type: "supports" } },
    { kind: "add_edge", edge: { id: "e:p-pi", from: "promise:main", to: "pillar:main", type: "supports" } },
    { kind: "add_edge", edge: { id: "e:ex-m", from: "experiment:main", to: "mechanic:main", type: "validates" } }
  ]
};

async function prepareG1(runtime: ReturnType<typeof createFoundry>, name: string) {
  const project = runtime.graph.createProject(name, undefined, {
    description: "单人动作 roguelike，用短局验证风险判断"
  });
  runtime.graph.applyPatch(project.id, g1GraphPatch);
  const researched = await runtime.research.run(project.id, { query: "action roguelike" });
  runtime.research.decide(project.id, researched.brief!.id, "proceed");
  runtime.research.confirmG0(project.id, researched.brief!.id);
  assert.equal(runtime.graph.getProject(project.id).stage, "G1");
  const state = runtime.graph.getState(project.id);
  const timestamp = new Date().toISOString();
  runtime.evidence.attach(project.id, {
    id: "ev:g1:technical",
    graphRevision: state.project.revision,
    kind: "technical",
    status: "passed",
    subjectIds: ["mechanic:main"],
    dependencyIds: [],
    environmentDigest: "g1-fixture",
    artifactUri: "foundry://fixture/g1-technical.json",
    artifactSha256: "a".repeat(64),
    report: { summary: "G1 technical fixture" },
    createdAt: timestamp
  });
  runtime.evidence.attach(project.id, {
    id: "ev:g1:player",
    graphRevision: state.project.revision,
    kind: "player_behavior",
    status: "passed",
    subjectIds: ["mechanic:main"],
    dependencyIds: [],
    environmentDigest: "g1-fixture",
    artifactUri: "foundry://fixture/g1-player.json",
    artifactSha256: "b".repeat(64),
    report: { summary: "G1 player fixture" },
    createdAt: timestamp
  });
  assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G1")?.status, "passed");
  return { project, state };
}

test("G2 vertical slice passes only with frozen contract, platform checks, echo, hook, quality approval and capacity fit", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-slice-flow-"));
  const runtime = createFoundry(root, { seed: false, researchConnector });
  try {
    const { project } = await prepareG1(runtime, "G2 流程测试");
    assert.throws(() => runtime.slices.advanceToG3(project.id), /G2/);
    const started = runtime.slices.startG2(project.id);
    assert.equal(started.slice?.status, "draft");
    assert.equal(runtime.graph.getProject(project.id).stage, "G2");
    assert.ok(
      runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")!.blockers.some(
        (item) => item.code === "GF-G2-CONTRACT"
      )
    );

    const changed = {
      ...started.slice!.contract,
      targetPlatform: "Windows 11",
      loopExposure: 2,
      commercialOrPublic: true
    };
    runtime.slices.updateContract(project.id, changed);
    const frozen = runtime.slices.freezeContract(project.id);
    assert.equal(frozen.slice?.status, "frozen");
    const oldEvidenceOnly = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")!;
    assert.ok(oldEvidenceOnly.blockers.some((item) => item.code === "GF-G2-BEHAVIOR"));
    assert.ok(oldEvidenceOnly.blockers.some((item) => item.code === "GF-G2-ECHO"));
    const grade = runtime.graph.getProject(project.id);
    const echoExperiment = runtime.experiments.create({
      projectId: project.id,
      name: "G2 回响验证",
      hypothesis: "玩家能说出一次记住的风险兑现瞬间",
      targetPlayers: "首次接触目标玩家",
      positiveSignal: "玩家主动描述记住的瞬间",
      negativeSignal: "玩家说不出任何瞬间",
      ambiguousSignal: "只能复述规则",
      evidenceKind: "echo",
      requiredParticipants: 1,
      subjectIds: ["mechanic:main"]
    });
    runtime.experiments.addObservation({
      experimentId: echoExperiment.id,
      participant: "E1",
      phase: "exit",
      behavior: "主动描述在过热前一刻释放并翻盘",
      quote: "我记得差一点爆掉那次",
      signal: "positive"
    });
    runtime.experiments.decideOutcome(echoExperiment.id, "passed");
    const slicePlayerExperiment = runtime.experiments.create({
      projectId: project.id,
      name: "G2 切片真人行为验收",
      hypothesis: "首次接触玩家无需提示完成两轮并主动选择高风险窗口",
      targetPlayers: "首次接触目标玩家",
      positiveSignal: "无需提示完成两轮并主动等待风险窗口",
      negativeSignal: "无法理解目标或退出",
      ambiguousSignal: "完成但无法解释选择",
      evidenceKind: "player_behavior",
      requiredParticipants: 2,
      subjectIds: ["mechanic:main"]
    });
    for (const participant of ["P1", "P2"]) {
      runtime.experiments.addObservation({
        experimentId: slicePlayerExperiment.id,
        participant,
        phase: "core_loop",
        behavior: "无需提示完成两轮并主动等待高风险窗口",
        quote: "我想再等一轮再放",
        signal: "positive"
      });
    }
    runtime.experiments.decideOutcome(slicePlayerExperiment.id, "passed");

    let blocked = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")!;
    assert.ok(blocked.blockers.some((item) => item.code === "GF-G2-PLATFORM"));
    assert.ok(blocked.blockers.some((item) => item.code === "GF-G2-HOOK"));
    assert.ok(blocked.blockers.some((item) => item.code === "GF-G2-QUALITY"));
    assert.ok(blocked.blockers.some((item) => item.code === "GF-G2-CAPACITY"));
    assert.equal(blocked.blockers.some((item) => item.code === "GF-G2-EVIDENCE-ECHO"), false);
    assert.equal(blocked.blockers.some((item) => item.code === "GF-G2-BEHAVIOR"), false);
    assert.equal(blocked.blockers.some((item) => item.code === "GF-G2-ECHO"), false);

    runtime.slices.recordTechnicalCheck(project.id, {
      checkType: "platform_input",
      status: "passed",
      summary: "Windows 11 键盘输入完成 2 轮核心循环，1280×720 无输入丢失。"
    });
    runtime.slices.recordTechnicalCheck(project.id, {
      checkType: "performance",
      status: "passed",
      summary: "1280×720 实测平均 60 FPS，未见阻断卡顿。",
      metrics: { averageFps: 60 }
    });
    assert.equal(runtime.slices.stateFor(project.id).technicalVerified, true);

    for (const participant of ["H1", "H2", "H3"]) {
      runtime.slices.recordHookObservation(project.id, {
        participant,
        firstContact: true,
        understand: true,
        remembersMoment: true,
        wantsContinue: true,
        canDescribe: true,
        quote: "会向朋友说，这是在爆掉边缘决定何时释放的小游戏。"
      });
    }
    assert.equal(runtime.slices.stateFor(project.id).hook.verified, true);

    const sampleRelative = "labs/vertical-slice/final-quality.txt";
    const samplePath = path.join(project.workspacePath!, sampleRelative);
    mkdirSync(path.dirname(samplePath), { recursive: true });
    writeFileSync(samplePath, "final-quality-sample-v1", "utf8");
    runtime.slices.registerQualitySample(project.id, sampleRelative);
    runtime.slices.approveQuality(project.id, true, "接受该品质样例作为垂直切片基线");
    assert.equal(runtime.slices.stateFor(project.id).qualityApproved, true);

    assert.throws(
      () =>
        runtime.slices.saveCapacity(project.id, {
          mode: "formula",
          acceptedUnits: [{ label: "敌人", hours: 8, passed: true }],
          remainingUnits: 2,
          integrationHours: 4,
          bufferPercent: 25,
          optimisticHours: null,
          normalHours: null,
          pessimisticHours: null,
          availableHours: 100,
          cutPlan: ""
        }),
      /至少 3 个/
    );
    runtime.slices.saveCapacity(project.id, {
      mode: "formula",
      acceptedUnits: [{ label: "已验收敌人", hours: 10, passed: true }],
      remainingUnits: 5,
      integrationHours: 10,
      bufferPercent: 25,
      optimisticHours: null,
      normalHours: null,
      pessimisticHours: null,
      availableHours: 100,
      cutPlan: ""
    });
    assert.equal(runtime.slices.stateFor(project.id).capacity?.totalHours, 75);

    runtime.slices.saveCapacity(project.id, {
      mode: "formula",
      acceptedUnits: [{ label: "已验收敌人", hours: 10, passed: true }],
      remainingUnits: 12,
      integrationHours: 10,
      bufferPercent: 25,
      optimisticHours: null,
      normalHours: null,
      pessimisticHours: null,
      availableHours: 100,
      cutPlan: "先砍 7 个低价值变体"
    });
    assert.ok(
      runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")!.blockers.some(
        (item) => item.code === "GF-G2-CAPACITY"
      )
    );
    runtime.slices.saveCapacity(project.id, {
      mode: "formula",
      acceptedUnits: [{ label: "已验收敌人", hours: 10, passed: true }],
      remainingUnits: 5,
      integrationHours: 10,
      bufferPercent: 25,
      optimisticHours: null,
      normalHours: null,
      pessimisticHours: null,
      availableHours: 100,
      cutPlan: "保留 5 个核心单位，砍掉低价值变体"
    });

    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")?.status, "passed");
    writeFileSync(samplePath, "tampered", "utf8");
    const tampered = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")!;
    assert.ok(tampered.blockers.some((item) => item.code === "GF-G2-QUALITY"));
    assert.throws(() => runtime.slices.advanceToG3(project.id), /G2 尚未通过/);
    writeFileSync(samplePath, "final-quality-sample-v1", "utf8");
    assert.equal(runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2")?.status, "passed");

    const advanced = runtime.slices.advanceToG3(project.id);
    assert.equal(advanced.slice?.status, "approved");
    assert.equal(runtime.graph.getProject(project.id).stage, "G3");
    assert.ok(advanced.slice?.approvedAt);
    assert.equal(grade.stage, "G2");
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("main-line patch preview keeps tracked slice context and ignores scenario-only evidence", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-slice-preview-"));
  const runtime = createFoundry(root, { seed: false, researchConnector });
  try {
    const { project } = await prepareG1(runtime, "G2 预览上下文测试");
    runtime.slices.startG2(project.id);
    const state = runtime.graph.getState(project.id);
    runtime.evidence.attach(project.id, {
      id: "ev:scenario-only-preview",
      scenarioId: "scenario:foreign",
      graphRevision: state.project.revision,
      kind: "technical",
      status: "passed",
      subjectIds: ["mechanic:main"],
      dependencyIds: ["mechanic:main"],
      environmentDigest: "scenario-only",
      artifactUri: "cas://scenario-only",
      artifactSha256: "e".repeat(64),
      report: { summary: "scenario-only evidence" }
    });
    const before = runtime.evidence.gates(project.id).find((gate) => gate.gate === "G2");
    assert.equal(before?.status, "blocked");
    const preview = runtime.iterations.previewPatchImpact(project.id, {
      id: "patch:preview-context",
      baseRevision: state.project.revision,
      title: "修改主机制数据",
      rationale: "验证预览不会丢失已启动但未完成的 G2 上下文。",
      confidence: 0.8,
      assumptions: [],
      operations: [{ kind: "update_node", id: "mechanic:main", data: { tension: "更紧的窗口" } }]
    });
    assert.equal(preview.impact.gateAfter.G2, "blocked");
    assert.equal(preview.impact.changedGates.includes("G2"), false);
    assert.equal(preview.impact.invalidatedEvidence.includes("ev:scenario-only-preview"), false);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("capacity forecast enforces measured unit costs, buffers and three-point ordering", () => {
  assert.equal(
    computeCapacityForecast({
      mode: "formula",
      acceptedUnits: [{ label: "accepted", hours: 10, passed: true }],
      remainingUnits: 5,
      integrationHours: 10,
      bufferPercent: 25,
      optimisticHours: null,
      normalHours: null,
      pessimisticHours: null,
      availableHours: 100,
      cutPlan: ""
    }).totalHours,
    75
  );
  const unmeasured = computeCapacityForecast({
    mode: "formula",
    acceptedUnits: [{ label: "candidate", hours: 10, passed: false }],
    remainingUnits: 5,
    integrationHours: 10,
    bufferPercent: 25,
    optimisticHours: null,
    normalHours: null,
    pessimisticHours: null,
    availableHours: 100,
    cutPlan: ""
  });
  assert.equal(unmeasured.valid, false);
  const threePoint = computeCapacityForecast({
    mode: "three_point",
    acceptedUnits: [],
    remainingUnits: 2,
    integrationHours: 0,
    bufferPercent: 25,
    optimisticHours: 20,
    normalHours: 30,
    pessimisticHours: 45,
    availableHours: 28,
    cutPlan: ""
  });
  assert.equal(threePoint.valid, true);
  assert.equal(threePoint.overCapacity, true);
  const invalid = computeCapacityForecast({
    mode: "three_point",
    acceptedUnits: [],
    remainingUnits: 2,
    integrationHours: 0,
    bufferPercent: 25,
    optimisticHours: 40,
    normalHours: 30,
    pessimisticHours: 20,
    availableHours: 28,
    cutPlan: ""
  });
  assert.equal(invalid.valid, false);
});
