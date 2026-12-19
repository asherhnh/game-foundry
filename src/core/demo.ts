import { FoundryDatabase } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService } from "./graph.js";
import { createHeatLoopSystemModel } from "./system-model.js";

export const DEMO_PROJECT_ID = "demo_ember";

export function seedDemo(database: FoundryDatabase, graph: GraphService, evidence: EvidenceService): void {
  if (graph.listProjects().some((project) => project.id === DEMO_PROJECT_ID)) return;
  graph.createProject("Ember Ring", DEMO_PROJECT_ID, {
    isSample: true,
    description: "示例模板：余烬热量、停手、释放与破绽窗口的资源管理微实验。"
  });
  graph.applyPatch(
    DEMO_PROJECT_ID,
    {
      id: "patch_seed_charter",
      baseRevision: 1,
      title: "建立 Ember Ring 项目宪章",
      rationale: "用一款 10 至 15 分钟的完整单屏动作游戏验证 Game Foundry 的薄纵向闭环。",
      confidence: 0.9,
      assumptions: ["小体量也能覆盖设计、资产、测试、存档与发布"],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "charter:ember",
            type: "charter",
            title: "Ember Ring",
            subtitle: "单屏 2D 动作 · 10–15 分钟 · Windows · unlisted itch.io",
            data: {
              meaning: "让玩家用小而清晰的余烬资源做出高风险换血判断。",
              attention: "玩家会向朋友描述：我差一点被热量烧死，但最后用释放反杀了 Boss。"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "promise:risk",
            type: "promise",
            title: "风险换收益",
            subtitle: "每次贪一次攻击，都更接近失控，也更接近一次强反击。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "pillar:heat",
            type: "pillar",
            title: "可读的高风险决策",
            subtitle: "玩家能提前看见危险，也总有一个主动止损动作。",
            data: { observableSignal: "玩家在危险阈值前主动停手或释放，并在失败后愿意立即重试" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "loop:arena",
            type: "loop",
            title: "战斗 → 选择升级 → 再战",
            subtitle: "一个竞技场、三波敌人、一次短 Boss。",
            data: {
              durationMinutes: [10, 15],
              outcome: "击败三波敌人后选择一项升级，最终击败短 Boss",
              pacingPattern: "短兵压力 → 过热临界 → 释放或升级形成节奏释放"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "mechanic:overheat",
            type: "mechanic",
            title: "余烬过热",
            subtitle: "攻击蓄热；过热受伤；主动释放清空并强化下一次攻击。",
            data: {
              playerVerb: "继续攻击或主动释放",
              tension: "输出与失控风险",
              feedback: "热量条变红并发出高频脉冲；释放有爆发动画与音效",
              variant: "active_release",
              systemModel: createHeatLoopSystemModel(),
              simulation: {
                kind: "heat_loop",
                horizon: 18,
                heatMax: 100,
                heatPerAttack: 24,
                attackDamage: 10,
                releaseEnabled: true,
                releaseThreshold: 60,
                releaseBonus: 30,
                coolPerWait: 16,
                overheatReset: 25
              }
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "mechanic:dash",
            type: "mechanic",
            title: "贴帧冲刺",
            subtitle: "短距离冲刺，穿过攻击帧时获得短暂反击窗口。",
            data: {
              playerVerb: "看准节奏贴近危险",
              tension: "提前冲刺失去反击窗口，过晚冲刺受伤",
              feedback: "贴帧时短暂慢动作与清晰闪光反馈"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "system:enemies",
            type: "system",
            title: "三类敌人与短 Boss",
            subtitle: "近战压迫、远程封路、范围预警；Boss 组合两者。",
            data: { types: 3, bosses: 1 }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "constraint:scope",
            type: "constraint",
            title: "单屏与短流程硬上限",
            subtitle: "1 角色、1 竞技场、1 攻击、1 位移、3 敌人、3 升级、1 Boss。",
            data: { maxBosses: 1, maxEnemies: 3, durationMinutes: 15 }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "assumption:retry",
            type: "assumption",
            title: "过热惩罚不会阻止立即重试",
            subtitle: "失败后玩家理解原因，并愿意马上再打一局。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "experiment:heat",
            type: "experiment",
            title: "余烬压力微实验",
            subtitle: "验证玩家能否读懂过热、主动释放，并敢于继续贪刀。",
            data: { signals: ["主动释放", "失败后立即重试", "能说出一次取舍"] }
          }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:promise:pillar", from: "promise:risk", to: "pillar:heat", type: "supports" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:loop:promise", from: "loop:arena", to: "promise:risk", type: "supports" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:overheat:loop", from: "mechanic:overheat", to: "loop:arena", type: "produces" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:dash:loop", from: "mechanic:dash", to: "loop:arena", type: "produces" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:enemies:loop", from: "system:enemies", to: "loop:arena", type: "produces" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:scope:charter", from: "constraint:scope", to: "charter:ember", type: "derived_from" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:experiment:assumption", from: "experiment:heat", to: "assumption:retry", type: "derived_from" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:experiment:overheat", from: "experiment:heat", to: "mechanic:overheat", type: "validates" }
        }
      ]
    },
    "Director AI seed"
  );

  const deps = ["mechanic:overheat", "mechanic:dash", "loop:arena", "system:enemies"];
  evidence.attach(DEMO_PROJECT_ID, {
    id: "ev:demo:technical",
    kind: "technical",
    status: "not_run",
    subjectIds: ["experiment:heat"],
    dependencyIds: deps,
    environmentDigest: stableHash({ os: process.platform, godot: "not-installed", renderer: "gl_compatibility" }),
    artifactUri: "foundry://demo/technical/heat-smoke.json",
    artifactSha256: stableHash({ fixture: "heat-smoke", result: "passed" }),
    report: {
      summary: "Fixture placeholder. Replace with real Godot + GdUnit4 and windowed evidence after M0.",
      note: "Not a real engine pass and cannot satisfy a gate."
    }
  });
  evidence.attach(DEMO_PROJECT_ID, {
    id: "ev:demo:behavior",
    kind: "player_behavior",
    status: "not_run",
    subjectIds: ["assumption:retry"],
    dependencyIds: deps,
    environmentDigest: stableHash({ session: "demo-fixture", players: 3 }),
    artifactUri: "foundry://demo/behavior/heat-session.json",
    artifactSha256: stableHash({ fixture: "heat-behavior", result: "passed" }),
    report: {
      summary: "Fixture placeholder. Real first-contact player evidence has not been collected.",
      externalValidation: "unverified; fixture is not player evidence."
    }
  });
}
