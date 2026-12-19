import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { HOLDOUT_PROJECT_ID } from "../src/core/holdout.js";

const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-holdout-cli-"));
const runtime = createFoundry(tempRoot, { seed: true });
try {
  const state = runtime.graph.getState(HOLDOUT_PROJECT_ID);
  const mechanic = state.nodes.find((node) => node.id === "mechanic:jug");
  if (!mechanic) throw new Error("Holdout jug mechanic is missing.");
  const scenario = runtime.iterations.createScenario({
    projectId: HOLDOUT_PROJECT_ID,
    name: "给经典 5/3 谜题多一回合",
    proposal: {
      mode: "demo",
      reply: "Holdout baseline",
      patch: {
        id: "patch_holdout_cli",
        baseRevision: state.project.revision,
        title: "给经典 5/3 谜题多一回合",
        rationale: "建立开放推演，用于真实 Godot holdout 运行。",
        confidence: 1,
        assumptions: [],
        operations: [
          {
            kind: "update_node",
            id: mechanic.id,
            data: { simulation: { ...(mechanic.data.simulation as Record<string, unknown>), maxTurns: 9 } }
          }
        ]
      },
      strongestCounterargument: "这不是玩家证据。",
      strongerAlternative: null
    }
  });
  const experiment = runtime.experiments.create({
    projectId: HOLDOUT_PROJECT_ID,
    scenarioId: scenario.id,
    name: "双壶量水 holdout 自检",
    hypothesis: "同一个平台闭环能否运行非热量循环的回合制谜题。",
    targetPlayers: "首次接触谜题的玩家",
    positiveSignal: "解出目标并愿意重开",
    negativeSignal: "连续无效动作或未解出就退出",
    ambiguousSignal: "一次碰巧解出但无法解释"
  });
  const session = runtime.balanceLab.runScriptedTrace(experiment.id);
  const reviewed = await runtime.balanceLab.reviewSession(session.id);
  process.stdout.write(
    `${JSON.stringify(
      {
        holdout: HOLDOUT_PROJECT_ID,
        mechanism: "jug_puzzle",
        scenarioRevision: scenario.previewRevision,
        godot: {
          status: session.status,
          engineVersion: session.engineVersion,
          solved: session.summary?.solved,
          turns: session.summary?.finalTurns,
          optimalTurns: session.summary?.optimalTurns,
          actions: session.trace?.actions.map((action) => action.action),
          traceSha256: session.traceSha256
        },
        directorReview: {
          version: reviewed.review.recommendation.version,
          recommendedSignal: reviewed.review.recommendation.recommendedSignal,
          confidence: reviewed.review.recommendation.confidence,
          nextPatch: reviewed.review.nextPatch?.patch.title,
          scriptOnly: true
        },
        note: "脚本 holdout 只证明不同机制模型、真实 Godot 适配器、Director 分析、场景层与证据链可复用；脚本轨迹不能成为玩家证据。"
      },
      null,
      2
    )}\n`
  );
} finally {
  runtime.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
