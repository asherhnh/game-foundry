import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import type { ResearchConnector } from "../src/core/research.js";

const fakeConnector: ResearchConnector = {
  async searchComparables() {
    const sources = Array.from({ length: 4 }, (_, index) => ({
      id: `rs_${index}`,
      title: `Comparable ${index} — Steam 商店`,
      url: `https://store.steampowered.com/app/${1000 + index}/`,
      publisher: `Studio ${index}`,
      sourceType: "steam_store" as const,
      fetchedAt: "2026-01-01T00:00:00.000Z",
      contentSha256: `sha_${index}`,
      excerpt: "A comparable indie action game.",
      snapshot: { appId: String(1000 + index), name: `Comparable ${index}`, priceUsd: 9.99 + index, recommendationsTotal: 4000 - index * 200 }
    }));
    const comparables = sources.map((source, index) => ({
      appId: String(1000 + index),
      title: `Comparable ${index}`,
      url: source.url,
      sourceId: source.id,
      developers: [`Studio ${index}`],
      publishers: [`Studio ${index}`],
      releaseDate: "2025-06-01",
      comingSoon: false,
      isFree: false,
      priceUsd: 9.99 + index,
      discountPercent: 0,
      genres: ["Indie", "Action"],
      categories: ["Single-player"],
      recommendationsTotal: 4000 - index * 200,
      shortDescription: "A comparable indie action game."
    }));
    return { sources, comparables, warnings: [] };
  }
};

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-agent-board-"));
  const runtime = createFoundry(root, { seed: false, researchConnector: fakeConnector });
  const project = runtime.graph.createProject("Board 测试项目", undefined, { description: "验证常设董事会 Agent" });
  return { root, runtime, project };
}

test("Board demo flow: mandate draft, research, automatic BoardMemo, human decision and thesis", async () => {
  const { root, runtime, project } = setup();
  try {
    const thread = runtime.agents.createThread(project.id, { title: "第一次董事会", kind: "board", lastRoom: "board" });
    const first = runtime.agents.startTurn(project.id, thread.id, {
      message: "我只有一个模糊想法：单机动作肉鸽，每周 10 小时，预算 500 元，4 周内做出可发布小作品。",
      clientMessageId: "turn-1",
      room: "board"
    });
    const duplicate = runtime.agents.startTurn(project.id, thread.id, {
      message: "重复请求不应再次调用模型",
      clientMessageId: "turn-1",
      room: "board"
    });
    assert.equal(duplicate.runId, first.runId);
    assert.equal(duplicate.deduplicated, true);
    await runtime.agents.whenIdle();
    const run1 = runtime.agents.getRun(project.id, first.runId);
    assert.equal(run1.status, "completed");
    assert.ok(run1.result?.mandateDraft);
    assert.equal(run1.result?.mandateDraft?.weeklyHours, 10);
    assert.equal(run1.result?.mandateDraft?.cashBudgetCents, 50000);
    assert.equal(runtime.agents.getThread(project.id, thread.id).messages.filter((message) => message.id === "turn-1").length, 1);

    const mandate = runtime.board.saveMandate(project.id, run1.result!.mandateDraft!, { expectedVersion: null });
    assert.equal(mandate.version, 1);
    assert.equal(mandate.weeklyHours, 10);
    assert.equal(mandate.cashBudgetCents, 50000);
    assert.equal(runtime.board.getLedgerPosition(project.id).stale, true);

    const second = runtime.agents.startTurn(project.id, thread.id, {
      message: "帮我调研这个方向，先看市场样本和最强反证。",
      clientMessageId: "turn-2",
      room: "board"
    });
    await runtime.agents.whenIdle();
    const run2 = runtime.agents.getRun(project.id, second.runId);
    assert.equal(run2.status, "completed", run2.error ?? undefined);
    assert.ok(run2.result?.actions.some((action) => action.toolId === "research.run" && action.status === "auto_applied"));
    const research = runtime.research.stateFor(project.id);
    assert.ok(research.brief);
    assert.equal(research.brief?.comparables.length, 4);

    await runtime.board.whenIdle();
    const board = runtime.board.getState(project.id);
    assert.equal(board.reviews.length, 1);
    assert.equal(board.reviews[0].triggerType, "r0_brief_ready");
    assert.equal(board.reviews[0].status, "ready");
    const memo = board.openReview?.memo;
    assert.ok(memo);
    assert.equal(memo?.options.length, 3);
    assert.ok(memo?.options.some((option) => option.recommended));
    assert.ok(memo?.keyFindings.length >= 3);
    assert.ok(memo?.killCriteria.length > 0);

    const noChange = await runtime.board.requestManualReview(project.id);
    assert.equal(noChange.noChange, true);
    assert.equal(noChange.review, null);
    assert.equal(runtime.board.getState(project.id).reviews.length, 1);

    const recommended = memo!.options.find((option) => option.recommended)!;
    const rejectedOverride = assert.throws(() =>
      runtime.board.decideReview(project.id, board.openReview!.id, { optionId: memo!.options.find((option) => !option.recommended)!.id })
    );
    void rejectedOverride;
    const alternate = memo!.options.find((option) => !option.recommended)!;
    const decided = runtime.board.decideReview(project.id, board.openReview!.id, {
      optionId: alternate.id,
      overrideReason: "我想先用更便宜的验证确认需求再做决定。",
      conditions: "只验证一个最弱假设"
    });
    assert.equal(decided.latestReview?.status, "decided");
    assert.equal(decided.decisions[0].optionId, alternate.id);
    assert.match(decided.decisions[0].overrideReason, /更便宜的验证/);
    assert.match(decided.decisions[0].boardReservation, /Board/);
    assert.ok(decided.thesis);
    assert.equal(decided.thesis?.status, "approved");
    assert.ok((decided.thesis?.approvedTranche.hours ?? 0) >= 0);
    void recommended;
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Ledger, financial privacy, anchors and post-G0 experiment trigger", async () => {
  const { root, runtime, project } = setup();
  try {
    const other = runtime.graph.createProject("另一个项目", undefined, { description: "隔离测试" });
    runtime.board.saveMandate(project.id, {
      objective: "验证一个很小的可发布作品",
      successDefinition: "4 周内做出可发布小作品",
      totalHours: 20,
      cashBudgetCents: 50000,
      aiBudgetCents: 10000,
      financialPrivacy: true
    });
    runtime.board.addLedgerEntry(project.id, { kind: "actual_time", hours: 4, note: "第一周" });
    runtime.board.addLedgerEntry(project.id, { kind: "actual_cash", amountCents: 5000, note: "素材采购" });
    const position = runtime.board.getLedgerPosition(project.id);
    assert.equal(position.hoursRemaining, 16);
    assert.equal(position.cashSpentCents, 5000);
    assert.equal(position.cashRemainingCents, 45000);
    assert.equal(position.stale, false);
    assert.throws(() => runtime.board.confirmLedger(project.id, { hours: 1, cashCents: 100, aiCents: 100 }), /最多填写两项/);

    const context = await runtime.agents.contextPreview(project.id, { room: "board", role: "board_agent" });
    assert.equal(context.board.ledger?.cashSpentCents, null);
    assert.equal(context.board.ledger?.cashBudgetCents, null);
    assert.equal(context.board.ledger?.hoursRemaining, 16);
    assert.equal(context.board.mandate?.cashBudgetCents, null);
    assert.equal(JSON.stringify(context).includes("另一个项目"), false);
    await assert.rejects(() => runtime.agents.contextPreview(project.id, { room: "board", role: "board_agent", anchors: [{ type: "node", id: "missing-node" }] }), /不属于当前项目/);

    const thread = runtime.agents.createThread(project.id, { title: "G1 复盘线程", kind: "board", lastRoom: "board" });
    const thread2 = runtime.agents.createThread(other.id, { title: "另一个线程", kind: "board", lastRoom: "board" });
    assert.equal(runtime.agents.listThreads(project.id).some((item) => item.id === thread2.id), false);
    assert.ok(runtime.agents.listThreads(project.id).some((item) => item.id === thread.id));

    // Simulate a project that has passed G0 and produces its first G1 experiment outcome.
    const initial = runtime.graph.getProject(project.id);
    runtime.graph.applyPatch(project.id, {
      id: "patch_agent_board_node",
      baseRevision: initial.revision,
      title: "建立实验节点",
      rationale: "为 G1 实验提供主体节点。",
      confidence: 0.8,
      assumptions: [],
      operations: [{ kind: "add_node", node: { id: "mechanic:board_loop", type: "mechanic", title: "核心机制", subtitle: "实验主体", data: {} } }]
    });
    await runtime.research.run(project.id, { idea: "单机动作肉鸽", query: "action roguelike" });
    await runtime.board.whenIdle();
    runtime.database.db.prepare("UPDATE projects SET stage = 'G1', updated_at = ? WHERE id = ?").run(new Date().toISOString(), project.id);
    runtime.database.db.prepare("UPDATE research_briefs SET decision = 'proceed' WHERE project_id = ?").run(project.id);
    const experiment = runtime.experiments.create({
      projectId: project.id,
      name: "首个 G1 实验",
      hypothesis: "玩家会理解并主动使用释放窗口。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "主动等待并释放",
      negativeSignal: "无脑连点",
      ambiguousSignal: "说不清"
    });
    runtime.experiments.addObservation({ experimentId: experiment.id, participant: "P1", phase: "core_loop", behavior: "主动等待后释放", quote: "我在等更好的时机", signal: "positive" });
    runtime.experiments.addObservation({ experimentId: experiment.id, participant: "P2", phase: "core_loop", behavior: "同样等待并解释取舍", quote: "晚一点放更稳", signal: "positive" });
    runtime.experiments.decideOutcome(experiment.id, "passed");
    await runtime.board.whenIdle();
    const finalBoardState = runtime.board.getState(project.id);
    assert.ok(finalBoardState.reviews.some((review) => review.triggerType === "first_experiment_outcome"));
    const review = finalBoardState.reviews.find((item) => item.triggerType === "first_experiment_outcome");
    assert.ok(review?.memo);
    assert.match(String(review?.memo?.previousReviewCheck ?? ""), /上次建议|证据/);
    assert.ok(review?.memo?.keyFindings.some((finding) => finding.basis === "fact" && finding.refs.includes(experiment.id)));
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
