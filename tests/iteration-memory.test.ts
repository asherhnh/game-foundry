import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DemoDirectorGateway, OpenAICompatibleDirectorGateway } from "../src/agent/director.js";
import { createFoundry } from "../src/core/foundry.js";

test("Director receives current evidence, recent experiment outcomes, rejected candidates and rollbacks", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-director-memory-"));
  const runtime = createFoundry(root, { seed: true });
  try {
    const baseline = runtime.graph.getState(runtime.demoProjectId);
    const firstProposal = await runtime.director.propose("停手降温", baseline);
    const experimentScenario = runtime.iterations.createScenario({
      projectId: runtime.demoProjectId,
      name: firstProposal.patch.title,
      proposal: firstProposal
    });
    const failedExperiment = runtime.experiments.create({
      projectId: runtime.demoProjectId,
      scenarioId: experimentScenario.id,
      name: "预警是否被看见",
      hypothesis: "两名首次接触玩家都能看见危险预警。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "看见预警后主动停手",
      negativeSignal: "把预警误认为卡顿",
      ambiguousSignal: "看见但无法判断",
    });
    for (const participant of ["P1", "P2"]) {
      runtime.experiments.addObservation({
        experimentId: failedExperiment.id,
        participant,
        phase: "entry",
        behavior: "没有注意热量条，只认为角色突然不动",
        quote: "是不是卡了？",
        signal: "negative"
      });
    }
    runtime.experiments.decideOutcome(failedExperiment.id, "failed");
    runtime.iterations.abandon(experimentScenario.id);

    const search = runtime.mechanismSearch.run(runtime.graph.getState(runtime.demoProjectId));
    const candidate = search.labs[0].survivors.find((item) => item.id === "opening_window")!;
    const rejectedScenario = runtime.iterations.createScenario({
      projectId: runtime.demoProjectId,
      name: candidate.label,
      proposal: candidate.proposal
    });
    runtime.iterations.abandon(rejectedScenario.id);

    runtime.graph.applyPatch(runtime.demoProjectId, {
      id: "patch_temporary_memory_test",
      baseRevision: runtime.graph.getProject(runtime.demoProjectId).revision,
      title: "临时改动",
      rationale: "验证回退会进入 Director 记忆。",
      confidence: 1,
      assumptions: [],
      operations: [{ kind: "update_node", id: "constraint:scope", data: { note: "temporary" } }]
    });
    const currentRevision = runtime.graph.getProject(runtime.demoProjectId).revision;
    runtime.graph.rollbackLast(runtime.demoProjectId, currentRevision);

    const state = runtime.graph.getState(runtime.demoProjectId);
    const memory = runtime.iterationMemory.snapshot(runtime.demoProjectId, state);
    assert.equal(memory.asOfRevision, state.project.revision);
    assert.ok(memory.experiments.some((item) => item.name === "预警是否被看见" && item.outcome === "failed"));
    assert.ok(memory.rejectedCandidates.some((item) => item.label.includes("破绽窗口")));
    assert.ok(memory.rollbacks.length >= 1);
    assert.ok(memory.gateBlockers.some((item) => item.gate === "G1"));

    const demo = new DemoDirectorGateway(runtime.mechanisms);
    const proposal = await demo.propose("再造一个停手降温方向", state, memory);
    assert.equal(proposal.memoryUsed?.experimentsReviewed, memory.experiments.length);
    assert.ok((proposal.memoryUsed?.rejectedCandidates ?? 0) >= 1);
    assert.ok((proposal.memoryUsed?.rollbacks ?? 0) >= 1);
    assert.ok((proposal.memoryUsed?.gateBlockers ?? 0) >= 1);
    assert.match(proposal.memoryUsed?.latestLesson ?? "", /预警是否被看见.*failed/);
    assert.match(proposal.memoryConflict?.label ?? "", /停手.*降温/);

    const originalDirector = runtime.director.propose.bind(runtime.director);
    let feedbackMemory: unknown;
    runtime.director.propose = async (message, current, receivedMemory) => {
      if (receivedMemory) feedbackMemory = receivedMemory;
      return originalDirector(message, current, receivedMemory);
    };
    const stagedProposal = await originalDirector(
      "把释放做成需要积攒的爆发",
      runtime.graph.getState(runtime.demoProjectId)
    );
    const stagedScenario = runtime.iterations.createScenario({
      projectId: runtime.demoProjectId,
      name: stagedProposal.patch.title,
      proposal: stagedProposal
    });
    const feedbackExperiment = runtime.experiments.create({
      projectId: runtime.demoProjectId,
      scenarioId: stagedScenario.id,
      name: "积攒爆发是否仍退化成固定按键",
      hypothesis: "玩家会根据破绽窗口调整兑现时机。",
      targetPlayers: "首次接触玩家",
      positiveSignal: "根据窗口改变释放时机",
      negativeSignal: "等满后机械释放",
      ambiguousSignal: "能完成但说不清原因"
    });
    for (const participant of ["P1", "P2"]) {
      runtime.experiments.addObservation({
        experimentId: feedbackExperiment.id,
        participant,
        phase: "core_loop",
        behavior: "每次都等热量满后立刻释放，从不继续贪刀",
        signal: "negative"
      });
    }
    const feedbackLayer = await runtime.experiments.generateNextLayer(feedbackExperiment.id);
    runtime.director.propose = originalDirector;
    assert.ok(feedbackMemory);
    assert.match(feedbackLayer.proposal.memoryUsed?.latestLesson ?? "", /预警是否被看见|停手|回退/);
    assert.match(feedbackLayer.proposal.memoryConflict?.label ?? "", /破绽窗口/);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("the OpenAI-compatible Director includes authoritative iteration memory in its request", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-director-prompt-memory-"));
  const runtime = createFoundry(root, { seed: true });
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.OPENAI_API_KEY;
  try {
    const state = runtime.graph.getState(runtime.demoProjectId);
    const mechanic = state.nodes.find((node) => node.id === "mechanic:overheat")!;
    const memory = {
      asOfRevision: state.project.revision,
      freshEvidence: [],
      experiments: [],
      rejectedCandidates: [
        {
          label: "搜索候选 · 停手降温基线",
          status: "rejected",
          signature: "sig_rejected",
          summary: "已被人工否决；同一上下文不重复提交。"
        }
      ],
      rollbacks: [],
      gateBlockers: []
    };
    let capturedBody = "";
    process.env.OPENAI_API_KEY = "test-key";
    globalThis.fetch = async (_input, init) => {
      capturedBody = String(init?.body ?? "");
      const proposal = {
        reply: "保留 remembered rejection 边界。",
        strongestCounterargument: "旧候选可能仍值得在上下文改变后复测。",
        strongerAlternative: null,
        patch: {
          id: "patch_mock_model",
          baseRevision: state.project.revision,
          title: "模型接收迭代记忆",
          rationale: "验证提示词包含真实历史。",
          confidence: 0.6,
          assumptions: [],
          operations: [
            {
              kind: "update_node",
              id: mechanic.id,
              data: {
                variant: mechanic.data.variant,
                simulation: mechanic.data.simulation,
                recentDirection: "memory-aware"
              }
            }
          ]
        }
      };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };
    const gateway = new OpenAICompatibleDirectorGateway(runtime.mechanisms);
    const proposal = await gateway.propose("试试一个已经失败过的方向", state, memory, {
      id: "conv_scope_fixture",
      projectId: state.project.id,
      workspacePath: state.project.workspacePath!,
      title: "本轮会话",
      summary: "",
      memory: {},
      messages: [
        {
          role: "user",
          content: "只在本工作空间出现的历史需求",
          createdAt: "2026-01-01T00:00:00.000Z"
        }
      ]
    });
    assert.match(capturedBody, /Iteration memory/);
    assert.match(capturedBody, /停手降温基线/);
    assert.match(capturedBody, /Iteration memory is authoritative evidence/);
    assert.match(capturedBody, /只在本工作空间出现的历史需求/);
    assert.match(capturedBody, /Conversation memory is strictly scoped/);
    assert.match(capturedBody, new RegExp(state.project.id));
    assert.equal(proposal.memoryUsed?.rejectedCandidates, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
