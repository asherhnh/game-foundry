import { FoundryDatabase } from "./database.js";
import { EvidenceService } from "./evidence.js";
import { GraphService } from "./graph.js";

export const PULSE_PROJECT_ID = "demo_pulse";

export function seedPulse(database: FoundryDatabase, graph: GraphService, _evidence: EvidenceService): void {
  if (graph.listProjects().some((project) => project.id === PULSE_PROJECT_ID)) return;
  graph.createProject("Pulse Gate", PULSE_PROJECT_ID, {
    isSample: true,
    description: "示例模板：单键节拍时机、移动目标与命中窗口实验。"
  });
  graph.applyPatch(
    PULSE_PROJECT_ID,
    {
      id: "patch_seed_pulse_timing",
      baseRevision: 1,
      title: "建立 Pulse Gate 节拍时机实验",
      rationale: "用单键时机判断验证插件平台能够承载与资源管理、规划谜题不同的决策形状。",
      confidence: 0.82,
      assumptions: ["线性移动目标在真实窗口中可读", "命中与失误能够形成可判断的行为信号"],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "charter:pulse",
            type: "charter",
            title: "Pulse Gate",
            subtitle: "单屏单键节拍时机实验",
            data: { targetExperience: "读节奏，而不是机械连敲" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "promise:pulse",
            type: "promise",
            title: "每次敲击都要等一个值得的时机",
            subtitle: "玩家观察移动目标，在命中区出现时做出一次清晰输入。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "pillar:pulse",
            type: "pillar",
            title: "时机可读且失误可解释",
            subtitle: "命中区与移动目标清晰可见，失误后玩家知道该更早、更晚还是继续等待。",
            data: { observableSignal: "失误后下一次敲击时机发生调整，玩家能说出一次抢拍或等待" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "loop:pulse",
            type: "loop",
            title: "观察移动 → 等待命中区 → 敲击 → 读取结果",
            subtitle: "重复至达到目标命中数；每次结果都改变下一次等待策略。",
            data: {
              durationMinutes: [1, 3],
              outcome: "在有限目标次数内完成节拍命中",
              pacingPattern: "观察 → 等待 → 敲击 → 命中／失误反馈"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "mechanic:pulse",
            type: "mechanic",
            title: "单键节拍时机",
            subtitle: "线性移动目标穿过中央命中区时按 Space 敲击。",
            data: {
              playerVerb: "观察移动节奏并在命中区敲击",
              tension: "提前抢拍还是等待目标进入命中区",
              feedback: "命中区高亮、命中与失误计数实时反馈",
              variant: "pulse_reference",
              simulation: {
                kind: "pulse_timing",
                periodMs: 1500,
                targetWidth: 24,
                requiredHits: 3,
                motionPattern: "linear"
              },
              evidenceNeeded: "player_behavior"
            }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "constraint:pulse",
            type: "constraint",
            title: "单键单一节奏实验",
            subtitle: "不增加第二按键、随机变向或长流程。",
            data: { maxEnemies: 0, maxBosses: 0, note: "one-button timing micro lab" }
          }
        },
        {
          kind: "add_node",
          node: {
            id: "assumption:pulse",
            type: "assumption",
            title: "窗口可读性尚未验证",
            subtitle: "120–640ms 只是可操作边界，不等于玩家理解节奏。",
            data: {}
          }
        },
        {
          kind: "add_node",
          node: {
            id: "experiment:pulse",
            type: "experiment",
            title: "节拍窗口是否形成时机判断",
            subtitle: "观察命中、失误、重试以及下一次敲击是否随反馈调整。",
            data: { signals: ["在命中区敲击并调整时机", "无视目标连续乱敲或放弃", "完成但无法解释失误"] }
          }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:constraint", from: "constraint:pulse", to: "charter:pulse", type: "derived_from" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:mechanic", from: "mechanic:pulse", to: "loop:pulse", type: "produces" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:loop", from: "loop:pulse", to: "promise:pulse", type: "supports" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:promise", from: "promise:pulse", to: "pillar:pulse", type: "supports" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:experiment", from: "experiment:pulse", to: "mechanic:pulse", type: "validates" }
        },
        {
          kind: "add_edge",
          edge: { id: "edge:pulse:assumption", from: "experiment:pulse", to: "assumption:pulse", type: "derived_from" }
        }
      ]
    },
    "System seed"
  );
}
