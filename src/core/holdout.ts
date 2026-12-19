import { FoundryDatabase } from "./database.js";
import { EvidenceService } from "./evidence.js";
import { GraphService } from "./graph.js";

export const HOLDOUT_PROJECT_ID = "holdout_lantern_jug";

export function seedHoldout(database: FoundryDatabase, graph: GraphService, evidence: EvidenceService): void {
  if (graph.listProjects().some((project) => project.id === HOLDOUT_PROJECT_ID)) return;
  graph.createProject("Lantern Measure · Holdout", HOLDOUT_PROJECT_ID, {
    isSample: true,
    description: "示例模板：双壶量水的规划谜题与 BFS 最短路径验证。"
  });
  graph.applyPatch(
    HOLDOUT_PROJECT_ID,
    {
      id: "patch_seed_holdout_jug",
      baseRevision: 1,
      title: "建立回合制量水谜题 holdout",
      rationale: "用一个与热量循环不同形状的计划型谜题验证平台核心不依赖 Ember Ring 专用节点或规则。",
      confidence: 1,
      assumptions: ["玩家能读懂两只壶的容量、当前水量与目标水量"],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "charter:lantern",
            type: "charter",
            title: "灯量试炼",
            subtitle: "用 5 升与 3 升两只无刻度壶，在有限步数内量出 4 升。",
            data: { targetExperience: "先观察状态，再规划互倒顺序" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "promise:measure",
            type: "promise",
            title: "先想再倒",
            subtitle: "每次倒水都改变后续可能性，成功来自计划而不是连按。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "pillar:visible",
            type: "pillar",
            title: "状态完全可见",
            subtitle: "容量、当前水量、目标水量和剩余回合始终显示。",
            data: { observableSignal: "玩家能在行动前说出下一次互倒会得到什么" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "loop:measure",
            type: "loop",
            title: "观察两壶 → 选择倒水动作 → 检查目标",
            subtitle: "单个谜题回合；没有战斗和随机数。",
            data: {
              durationMinutes: [2, 5],
              outcome: "让 5 升壶中恰好留下 4 升水",
              pacingPattern: "观察 → 试倒 → 修正 → 解开"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "mechanic:jug",
            type: "mechanic",
            title: "双壶量水",
            subtitle: "填满、倒空或互倒两只壶，在回合上限内得到目标水量。",
            data: {
              playerVerb: "选择填满、倒空或互倒哪一只壶",
              tension: "保留中间水量还是回到简单状态",
              feedback: "每次动作后两壶数字与目标条件立即更新",
              variant: "jug_classic",
              simulation: {
                kind: "jug_puzzle",
                capacityA: 5,
                capacityB: 3,
                target: 4,
                maxTurns: 8
              },
              evidenceNeeded: "player_behavior"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "constraint:scope",
            type: "constraint",
            title: "只做一个静态谜题",
            subtitle: "不做随机生成、提示系统、计时压力和关卡树。",
            data: { maxEnemies: 0, maxBosses: 0, note: "single static puzzle" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "assumption:plan",
            type: "assumption",
            title: "玩家会形成计划",
            subtitle: "成功前存在观察与试错，而不是无意识按键。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "experiment:jug",
            type: "experiment",
            title: "玩家能否在回合上限内解开量水谜题",
            subtitle: "记录实际倒水序列、无效动作、重试与是否解出。",
            data: {
              positiveSignal: "解出目标并在重开后复现",
              negativeSignal: "连续无效动作或未解出就退出",
              ambiguousSignal: "一次碰巧解出但无法复现",
              signals: ["解出目标并愿意重开", "连续无效动作或未解出就退出", "一次碰巧解出但无法解释"]
            }
          }
        },
        { kind: "add_edge", edge: { id: "edge:holdout:promise", from: "promise:measure", to: "pillar:visible", type: "supports" } },
        { kind: "add_edge", edge: { id: "edge:holdout:loop", from: "loop:measure", to: "promise:measure", type: "supports" } },
        { kind: "add_edge", edge: { id: "edge:holdout:mechanic", from: "mechanic:jug", to: "loop:measure", type: "produces" } },
        { kind: "add_edge", edge: { id: "edge:holdout:scope", from: "constraint:scope", to: "charter:lantern", type: "derived_from" } },
        { kind: "add_edge", edge: { id: "edge:holdout:experiment", from: "experiment:jug", to: "mechanic:jug", type: "validates" } },
        { kind: "add_edge", edge: { id: "edge:holdout:assumption", from: "experiment:jug", to: "assumption:plan", type: "derived_from" } }
      ]
    },
    "Holdout seed"
  );
  void evidence;
}
