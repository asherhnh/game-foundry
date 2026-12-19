import { randomUUID } from "node:crypto";
import { z } from "zod";
import { GraphNode, DesignPatch, DesignPatchSchema } from "../core/schema.js";
import { GraphState } from "../core/graph.js";
import { analyzeSimulation } from "../core/simulation.js";
import { solveJugPuzzle } from "../core/balance-lab.js";
import { PulseSimulationSchema } from "../core/pulse-lab.js";
import type { DirectorProposal } from "./director.js";

export type MechanismProposalContext = {
  message: string;
  state: GraphState;
  mechanic: GraphNode;
};

export type MechanismTemplate = {
  id: string;
  label: string;
  summary: string;
};

export type MechanismCandidate = {
  id: string;
  label: string;
  summary: string;
  variant: string;
  simulation: Record<string, unknown>;
};

export type MechanismEvaluationFlag = {
  code: string;
  severity: "hard" | "warning" | "advisory";
  title: string;
  message: string;
};

export type MechanismEvaluation = {
  signature: string;
  score: number;
  metrics: Array<{ label: string; value: string }>;
  flags: MechanismEvaluationFlag[];
  eliminatedBy: MechanismEvaluationFlag[];
};

export type MechanismSearchProvider = {
  brief: {
    hypothesis: string;
    targetPlayers: string;
    positiveSignal: string;
    negativeSignal: string;
    ambiguousSignal: string;
  };
  enumerate(mechanic: GraphNode): MechanismCandidate[];
  evaluate(mechanic: GraphNode, candidate: MechanismCandidate): MechanismEvaluation;
  propose(context: MechanismProposalContext, candidate: MechanismCandidate): DirectorProposal;
};

export interface MechanismAdapter {
  kind: string;
  label: string;
  templates: MechanismTemplate[];
  simulationSchema: z.ZodTypeAny;
  findMechanic(state: GraphState): GraphNode | null;
  propose(context: MechanismProposalContext): DirectorProposal | null;
  search?: MechanismSearchProvider;
}

export type MechanismContract = {
  kind: string;
  label: string;
  templates: MechanismTemplate[];
  parameterKeys: string[];
};

function parameterKeys(schema: z.ZodTypeAny): string[] {
  const candidate = schema as z.ZodObject<z.ZodRawShape>;
  return candidate.shape ? Object.keys(candidate.shape) : [];
}

export class MechanismRegistry {
  constructor(private readonly adapters: MechanismAdapter[]) {}

  extend(adapter: MechanismAdapter): MechanismRegistry {
    if (this.adapters.some((item) => item.kind === adapter.kind)) {
      throw new Error(`Mechanism adapter already registered: ${adapter.kind}`);
    }
    return new MechanismRegistry([...this.adapters, adapter]);
  }

  active(state: GraphState): Array<{ adapter: MechanismAdapter; mechanic: GraphNode }> {
    return this.adapters
      .map((adapter) => ({ adapter, mechanic: adapter.findMechanic(state) }))
      .filter((item): item is { adapter: MechanismAdapter; mechanic: GraphNode } => Boolean(item.mechanic));
  }

  get(kind: string): MechanismAdapter {
    const adapter = this.adapters.find((item) => item.kind === kind);
    if (!adapter) throw new Error(`Unknown mechanism adapter: ${kind}`);
    return adapter;
  }

  validate(kind: string, simulation: unknown): Record<string, unknown> {
    return this.get(kind).simulationSchema.parse(simulation) as Record<string, unknown>;
  }

  describeContracts(): MechanismContract[] {
    return this.adapters.map((adapter) => ({
      kind: adapter.kind,
      label: adapter.label,
      templates: adapter.templates,
      parameterKeys: parameterKeys(adapter.simulationSchema)
    }));
  }
}

export function validateMechanismProposal(
  registry: MechanismRegistry,
  mechanic: GraphNode,
  proposal: DirectorProposal
): void {
  const updates = proposal.patch.operations.filter(
    (operation): operation is Extract<DesignPatch["operations"][number], { kind: "update_node" }> =>
      operation.kind === "update_node" && operation.id === mechanic.id
  );
  if (updates.length !== 1) {
    throw new Error(`Mechanism proposal must update exactly one active mechanic node: ${mechanic.id}`);
  }
  const simulation = updates[0].data?.simulation;
  if (!simulation) throw new Error("Mechanism proposal is missing validated simulation parameters.");
  const kind = proposalSimulationKind(mechanic);
  if (!kind) throw new Error("Active mechanic has no simulation kind.");
  const parsed = registry.validate(kind, simulation);
  if (parsed.kind !== kind) {
    throw new Error("Mechanism proposal changed the simulation kind.");
  }
}

function proposalSimulationKind(mechanic: GraphNode): string {
  return String((mechanic.data.simulation as Record<string, unknown> | undefined)?.kind ?? "");
}

const HeatSimulationSchema = z
  .object({
    kind: z.literal("heat_loop"),
    horizon: z.number().int().min(6),
    heatMax: z.number().positive(),
    heatPerAttack: z.number().positive(),
    attackDamage: z.number().nonnegative(),
    releaseEnabled: z.boolean(),
    releaseThreshold: z.number().nonnegative(),
    releaseBonus: z.number().nonnegative(),
    coolPerWait: z.number().nonnegative(),
    overheatReset: z.number().nonnegative(),
    openingFirst: z.number().int().nonnegative().default(0),
    openingEvery: z.number().int().nonnegative().default(0),
    openingBonusMultiplier: z.number().min(1).default(1)
  })
  .strict();

const JugSimulationSchema = z
  .object({
    kind: z.literal("jug_puzzle"),
    capacityA: z.number().int().min(2).max(20),
    capacityB: z.number().int().min(1).max(20),
    target: z.number().int().min(1).max(20),
    maxTurns: z.number().int().min(3).max(30)
  })
  .strict();

function findMechanic(state: GraphState, kind: string): GraphNode | null {
  return (
    state.nodes.find(
      (node) =>
        node.type === "mechanic" &&
        node.status === "active" &&
        (node.data.simulation as Record<string, unknown> | undefined)?.kind === kind
    ) ?? null
  );
}

function heatProposal(context: MechanismProposalContext): DirectorProposal | null {
  const { message: trimmed, state, mechanic } = context;
  const revision = state.project.revision;
  const mechanicId = mechanic.id;
  if (!/过热|热量|停手|降温|积攒|高光|爆发|overheat/i.test(trimmed)) {
    if (/冲刺|闪避|dash/i.test(trimmed) && state.nodes.some((node) => node.id === "mechanic:dash")) {
      const patch = DesignPatchSchema.parse({
        id: `patch_${randomUUID().slice(0, 8)}`,
        baseRevision: revision,
        title: "调整冲刺的风险与收益",
        rationale: "让冲刺不只是位移，而是承担可观察的时机判断。",
        confidence: 0.78,
        assumptions: ["冲刺穿过攻击帧会形成可读的惊险反馈"],
        operations: [
          {
            kind: "update_node",
            id: "mechanic:dash",
            subtitle: "短距离冲刺；接触攻击帧可触发精准闪避收益",
            data: {
              playerVerb: "看准攻击节奏主动冲刺",
              tension: "提前或延迟都会失去反击窗口",
              recentDirection: trimmed,
              evidenceNeeded: "player_behavior"
            }
          }
        ]
      });
      return {
        mode: "demo",
        reply: "我把它落成了冲刺时机取舍，而不是简单增加无敌时间。下一次可玩实验应只看玩家是否敢贴近攻击节奏。",
        patch,
        strongestCounterargument: "精准闪避奖励可能让玩家只等冲刺，而不使用主攻击。",
        strongerAlternative: "不增加反击奖励，只用视听反馈验证玩家是否自然贴近风险。"
      };
    }
    return null;
  }

  const patch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: revision,
    title: "收紧过热机制的风险表达",
    rationale: "把“风险换收益”从说明文字变成玩家可以看到、主动管理的资源压力。",
    confidence: 0.82,
    assumptions: ["G1 玩家会在两次失败内理解热量消退节奏", "过热惩罚不会压过继续攻击的正反馈"],
    operations: [
      {
        kind: "update_node",
        id: mechanicId,
        subtitle: "攻击蓄热；过热受伤；主动释放清空并强化下一次攻击",
        data: {
          playerVerb: "继续攻击或主动释放",
          tension: "更高输出与失控风险",
          feedback: "热量条变红并发出高频脉冲；主动释放产生爆发动画、音效与短时攻击强化",
          variant: "active_release",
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
          },
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  const passivePatch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: revision,
    title: "让过热更硬核：停手才降温",
    rationale: "不增加新的主动按钮，让玩家通过停手窗口管理热量，保持动作规则更纯粹。",
    confidence: 0.71,
    assumptions: ["玩家能读懂停手降温", "过热惩罚足够清晰但不会造成长时间空转"],
    operations: [
      {
        kind: "update_node",
        id: mechanicId,
        subtitle: "攻击蓄热；停止攻击后才缓慢降温；过热后短暂虚弱",
        data: {
          playerVerb: "继续攻击还是主动停手",
          tension: "输出节奏与冷却窗口",
          feedback: "接近危险阈值时出现清晰视听预警；停手后热量条回落可读",
          variant: "passive_decay",
          simulation: {
            kind: "heat_loop",
            horizon: 18,
            heatMax: 100,
            heatPerAttack: 24,
            attackDamage: 10,
            releaseEnabled: false,
            releaseThreshold: 100,
            releaseBonus: 0,
            coolPerWait: 18,
            overheatReset: 25
          },
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  const stagedPatch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: revision,
    title: "让释放成为有限反击资源",
    rationale: "把主动释放设计成需要积累的热能爆发，而不是随时可用的清空按钮。",
    confidence: 0.68,
    assumptions: ["玩家会为一次反击保留热量", "爆发窗口能形成值得展示的瞬间"],
    operations: [
      {
        kind: "update_node",
        id: mechanicId,
        subtitle: "攻击蓄热；达到危险阈值后可释放一次强化反击并清空热量",
        data: {
          playerVerb: "把热量留到危险阈值再释放",
          tension: "提前止损还是冒险积攒",
          feedback: "阈值闪烁提示可释放；爆发形成明显慢动作、音效和高光反击",
          variant: "staged_burst",
          simulation: {
            kind: "heat_loop",
            horizon: 18,
            heatMax: 100,
            heatPerAttack: 22,
            attackDamage: 10,
            releaseEnabled: true,
            releaseThreshold: 82,
            releaseBonus: 48,
            coolPerWait: 14,
            overheatReset: 25
          },
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  const openingPatch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: revision,
    title: "把“满了就按”改成破绽窗口押注",
    rationale: "上一轮只改释放阈值，真人仍会退化成“等满就按”。这次把高倍收益绑定到可预判的破绽回合，让提前保底和等窗口成为两种不同选择。",
    confidence: 0.66,
    assumptions: ["玩家能同时读到热量与破绽回合两类信息", "窗口倍率足以让等待值得冒险，但不会吞掉保底释放的意义"],
    operations: [
      {
        kind: "update_node",
        id: mechanicId,
        subtitle: "攻击蓄热；破绽回合按节奏开放；窗口释放获得高倍爆发，普通释放只兑现保底",
        data: {
          playerVerb: "盯住破绽窗口，决定提前保底兑现还是继续蓄热等窗口",
          tension: "安全兑现与窗口高倍回报之间的时机判断",
          feedback: "热量条上方显示破绽倒计时；窗口开放时高亮，窗口内释放触发慢动作、音效与强化反击",
          variant: "opening_window",
          simulation: {
            kind: "heat_loop",
            horizon: 18,
            heatMax: 100,
            heatPerAttack: 22,
            attackDamage: 10,
            releaseEnabled: true,
            releaseThreshold: 55,
            releaseBonus: 26,
            coolPerWait: 16,
            overheatReset: 20,
            openingFirst: 4,
            openingEvery: 5,
            openingBonusMultiplier: 3
          },
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  const openingRetunePatch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: revision,
    title: "提前破绽窗口并削弱保底释放",
    rationale: "如果上一版权重仍让玩家形成固定按键节奏，就缩短蓄热和窗口周期，迫使玩家更频繁地重新判断现在兑现还是等下一拍。",
    confidence: 0.63,
    assumptions: ["更短的蓄热周期会制造更多可感知判断", "保底释放降低后玩家不会直接放弃释放"],
    operations: [
      {
        kind: "update_node",
        id: mechanicId,
        subtitle: "攻击蓄热更慢；破绽每 4 回合出现一次；窗口爆发更高，保底释放更弱",
        data: {
          playerVerb: "每次破绽临近都重新判断兑现或蓄热",
          tension: "更频繁的窗口选择与更低的保底收益",
          feedback: "破绽倒计时更短、窗口高亮更醒目；普通释放的收益和反馈明显弱于窗口释放",
          variant: "opening_window",
          simulation: {
            kind: "heat_loop",
            horizon: 18,
            heatMax: 100,
            heatPerAttack: 14,
            attackDamage: 10,
            releaseEnabled: true,
            releaseThreshold: 50,
            releaseBonus: 26,
            coolPerWait: 16,
            overheatReset: 20,
            openingFirst: 3,
            openingEvery: 4,
            openingBonusMultiplier: 3
          },
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  const currentVariant = String(mechanic.data.variant ?? "");
  const fixedStrategyFeedback = /固定最优|无脑|每次都|满了就|没什么好想|固定循环|太像按钮|没有.{0,8}取舍/.test(trimmed);
  const needsOpeningWindow =
    fixedStrategyFeedback && (currentVariant === "staged_burst" || currentVariant === "opening_window");
  const responsiveOpeningPatch = currentVariant === "opening_window" ? openingRetunePatch : openingPatch;
  const traceFeedback = /真人试玩反馈|真实 Godot 窗口操作/.test(trimmed);
  const preferPassive = /停手|降温|硬核|更纯粹/.test(trimmed);
  const preferStaged = !preferPassive && /积攒|高光|爆发/.test(trimmed);
  const activeChoice = {
    id: "active_release",
    summary: "主动释放清空热量并强化下一次攻击，保留清晰的操作选择。",
    patch,
    strongestCounterargument: "过早加入主动释放可能把原本的紧张决策变成固定最优循环。",
    strongerAlternative: "先只测试提高过热惩罚，若重试和主动管理行为仍不足，再加入主动释放。"
  };
  const passiveChoice = {
    id: "passive_decay",
    summary: "停手才降温，不新增按钮，先验证原有动作是否足够。",
    patch: passivePatch,
    strongestCounterargument: "只靠停手降温可能让战斗节奏变慢，玩家也可能无脑等冷却。",
    strongerAlternative: "用更短的危险阈值和清晰视听预警，先测试玩家是否会主动收手。"
  };
  const stagedChoice = {
    id: "staged_burst",
    summary: "把释放改成需要积攒的爆发，强化值得展示的瞬间。",
    patch: stagedPatch,
    strongestCounterargument: "积攒爆发可能让玩家长期回避释放，普通战斗反而缺少及时止损。",
    strongerAlternative: "把释放阈值做成动态窗口，避免所有战斗都等待同一条能量条。"
  };
  const openingChoice = {
    id: "opening_window",
    summary: "让高倍释放只在可预判的破绽窗口兑现，普通释放保留较低保底。",
    patch: responsiveOpeningPatch,
    strongestCounterargument: "同时读热量和窗口可能提高认知负担，玩家也可能只在窗口附近机械连按。",
    strongerAlternative: "先只显示窗口倒计时并在窗口变化时加提示，观察玩家是否能说出一次“提前兑现还是等窗口”的理由。"
  };
  let chosenPatch: DesignPatch;
  let orderedAlternatives: NonNullable<DirectorProposal["alternatives"]>;
  let reply: string;
  let strongestCounterargument: string;
  let strongerAlternative: string;
  if (traceFeedback) {
    const evolution = currentVariant === "passive_decay" || currentVariant === "active_release" ? stagedChoice : openingChoice;
    chosenPatch = evolution.patch;
    reply =
      currentVariant === "passive_decay" || currentVariant === "active_release"
        ? "真实窗口已经证明你能做出停手/释放判断。下一步不再重复同一机制，而是加入有限反击资源，检验主动管理热量后是否还会出现新的取舍。"
        : currentVariant === "opening_window"
          ? "真实窗口已经跑过破绽窗口。这次改变窗口节奏并削弱保底收益，检验结果是玩家真的在判断时机，还是背下了一条固定按键表。"
          : "真实窗口已经跑过固定阈值方案。这次把高倍释放绑定到破绽窗口，检验只改阈值是否仍会退化成“满了就按”。";
    strongestCounterargument = evolution.strongestCounterargument;
    strongerAlternative = evolution.strongerAlternative;
    orderedAlternatives = [
      { ...evolution, label: "主推荐" },
      ...(evolution.id === "opening_window"
        ? [
            { ...activeChoice, label: "更直接" },
            { ...passiveChoice, label: "更纯粹" }
          ]
        : [
            { ...openingChoice, label: "窗口押注" },
            { ...passiveChoice, label: "更纯粹" }
          ])
    ];
  } else if (needsOpeningWindow) {
    chosenPatch = responsiveOpeningPatch;
    reply =
      currentVariant === "opening_window"
        ? "窗口机制已经存在，但固定节奏仍可能被背下来。我把节奏再压缩、削弱保底，让每次兑现都更像重新判断。"
        : "上一轮已经把热量积到阈值，但固定“满了就按”仍没有形成取舍。这次不再继续改同一个阈值，而是把高倍释放绑定到可预判的破绽窗口：普通释放是保底，等窗口才是押注。";
    strongestCounterargument = openingChoice.strongestCounterargument;
    strongerAlternative = openingChoice.strongerAlternative;
    orderedAlternatives = [
      { ...openingChoice, label: "主推荐" },
      { ...activeChoice, label: "更直接" },
      { ...passiveChoice, label: "更纯粹" }
    ];
  } else if (preferPassive) {
    chosenPatch = passivePatch;
    reply = "这次我把主动释放拿掉，改成停手降温，让决策留在输出节奏本身。同时保留另外两个方向作为可比较备选。";
    strongestCounterargument = "只靠停手降温可能让战斗节奏变慢，玩家也可能无脑等冷却。";
    strongerAlternative = "用更短的危险阈值和清晰视听预警，先测试玩家是否会主动收手。";
    orderedAlternatives = [
      { ...passiveChoice, label: "主推荐" },
      { ...activeChoice, label: "更主动" },
      { ...stagedChoice, label: "更高光" }
    ];
  } else if (preferStaged) {
    chosenPatch = stagedPatch;
    reply = "我把它推向需要积攒的爆发窗口：风险会更晚兑现，但成功后更有值得展示的一击。";
    strongestCounterargument = "积攒爆发可能让玩家长期回避释放，普通战斗反而缺少及时止损。";
    strongerAlternative = "把释放阈值做成动态窗口，避免所有战斗都等待同一条能量条。";
    orderedAlternatives = [
      { ...stagedChoice, label: "主推荐" },
      { ...activeChoice, label: "更直接" },
      { ...passiveChoice, label: "更纯粹" }
    ];
  } else {
    chosenPatch = patch;
    reply = "我把这句话落成了一个可验证的机制改动：保留继续攻击的收益，但加入主动释放这一明确选择。现在先看局部影响和可玩验证，不把它当作文档结论。";
    strongestCounterargument = "过早加入主动释放可能把原本的紧张决策变成固定最优循环。";
    strongerAlternative = "先只测试提高过热惩罚，若重试和主动管理行为仍不足，再加入主动释放。";
    orderedAlternatives = [
      { ...activeChoice, label: "主推荐" },
      { ...passiveChoice, label: "更纯粹" },
      { ...stagedChoice, label: "更高光" }
    ];
  }
  return {
    mode: "demo",
    reply,
    patch: chosenPatch,
    strongestCounterargument,
    strongerAlternative,
    alternatives: orderedAlternatives
  };
}

function jugProposal(context: MechanismProposalContext): DirectorProposal {
  const { message: trimmed, state, mechanic } = context;
  const currentVariant = String(mechanic.data.variant ?? "jug_classic");
  const nextIsHarder = currentVariant !== "jug_classic";
  const nextSimulation = nextIsHarder
    ? { kind: "jug_puzzle", capacityA: 7, capacityB: 4, target: 5, maxTurns: 8 }
    : { kind: "jug_puzzle", capacityA: 7, capacityB: 4, target: 5, maxTurns: 10 };
  const patch = DesignPatchSchema.parse({
    id: `patch_${randomUUID().slice(0, 8)}`,
    baseRevision: state.project.revision,
    title: nextIsHarder ? "把 7/4 量水谜题压到 8 回合上限" : "把 5/3 量水谜题换成 7/4，目标改为 5 升",
    rationale: nextIsHarder
      ? "上一版已经允许更长的试错窗口。这次只压缩回合上限，检验玩家是否已经形成可复用的倒水计划。"
      : "上一版只覆盖最短的经典量水路径。这次改变容量、目标与回合上限，检验机制是否仍然可读且需要计划，而不是记住一串固定按键。",
    confidence: nextIsHarder ? 0.67 : 0.72,
    assumptions: nextIsHarder
      ? ["7/4 量水最优路径正好 8 步", "回合压力会促使玩家提前规划而不是机械尝试"]
      : ["7/4 壶在 10 回合内可解出 5 升", "容量变化会带来新的状态空间而不是只换外观"],
    operations: [
      {
        kind: "update_node",
        id: mechanic.id,
        subtitle: nextIsHarder ? "7 升与 4 升壶；目标 5 升；只有 8 个有效动作窗口" : "7 升与 4 升壶；目标 5 升；10 回合内完成",
        data: {
          playerVerb: "在两壶之间规划填满、倒空和互倒顺序",
          tension: nextIsHarder ? "最优路径没有容错，必须提前规划" : "更大的状态空间与更长的组合路径",
          feedback: "每次动作后两壶水量立刻更新；回合上限与目标始终可见",
          variant: nextIsHarder ? "jug_narrow" : "jug_ten",
          simulation: nextSimulation,
          recentDirection: trimmed,
          evidenceNeeded: "player_behavior"
        }
      }
    ]
  });
  return {
    mode: "demo",
    reply: nextIsHarder
      ? "量水解已经验证过基本规则。我把同一组 7/4 壶压到 8 回合：这正好是最优解长度，玩家不能再靠随意试错拖过去。"
      : "我用同一套机制模型换了容量和目标：从 5/3 量 4 升变成 7/4 量 5 升。节点、场景、实验和证据规则都不变，只替换机制参数。",
    patch,
    strongestCounterargument: nextIsHarder
      ? "8 回合只有最优解，零容错可能把学习压力变成挫败，而非计划感。"
      : "更长的路径可能只增加重复操作时间，没有增加真正的决策深度。",
    strongerAlternative: nextIsHarder
      ? "先保留 9 回合上限，允许一次无效动作，再观察玩家是否仍能解出。"
      : "同时比较 8/5 量 6 升的 6 步路径，确认更长路径是否真的更有判断。"
  };
}

const heatSearchCandidates: MechanismCandidate[] = [
  {
    id: "active_baseline",
    label: "搜索候选 · 主动释放基线",
    summary: "攻击蓄热，达到 60 后主动释放；保留继续攻击与兑现之间的选择。",
    variant: "active_release",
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
  },
  {
    id: "passive_baseline",
    label: "搜索候选 · 停手降温基线",
    summary: "不提供主动释放，只通过停手降温管理危险热量。",
    variant: "passive_decay",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 24,
      attackDamage: 10,
      releaseEnabled: false,
      releaseThreshold: 100,
      releaseBonus: 0,
      coolPerWait: 18,
      overheatReset: 25
    }
  },
  {
    id: "staged_baseline",
    label: "搜索候选 · 积攒爆发基线",
    summary: "把释放推迟到 82 热量的高倍爆发，用更长蓄热换一次高光。",
    variant: "staged_burst",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 22,
      attackDamage: 10,
      releaseEnabled: true,
      releaseThreshold: 82,
      releaseBonus: 48,
      coolPerWait: 14,
      overheatReset: 25
    }
  },
  {
    id: "opening_window",
    label: "搜索候选 · 破绽窗口",
    summary: "只在可预判破绽窗口提供高倍收益，普通释放仅兑现保底。",
    variant: "opening_window",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 22,
      attackDamage: 10,
      releaseEnabled: true,
      releaseThreshold: 55,
      releaseBonus: 26,
      coolPerWait: 16,
      overheatReset: 20,
      openingFirst: 4,
      openingEvery: 5,
      openingBonusMultiplier: 3
    }
  },
  {
    id: "opening_fast",
    label: "搜索候选 · 高频破绽窗口",
    summary: "缩短蓄热与破绽周期，并削弱普通保底释放。",
    variant: "opening_window",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 14,
      attackDamage: 10,
      releaseEnabled: true,
      releaseThreshold: 50,
      releaseBonus: 26,
      coolPerWait: 16,
      overheatReset: 20,
      openingFirst: 3,
      openingEvery: 4,
      openingBonusMultiplier: 3
    }
  },
  {
    id: "passive_fast_cool",
    label: "搜索候选 · 快速降温",
    summary: "提高每次停手的降温量与过热后的恢复代价，拉大安全与贪热差异。",
    variant: "passive_decay",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 24,
      attackDamage: 10,
      releaseEnabled: false,
      releaseThreshold: 100,
      releaseBonus: 0,
      coolPerWait: 28,
      overheatReset: 12
    }
  },
  {
    id: "no_cost_loop",
    label: "搜索候选 · 无成本停手退化方案",
    summary: "停手不付时间或伤害成本，用于验证搜索能否淘汰无风险循环。",
    variant: "passive_decay",
    simulation: {
      kind: "heat_loop",
      horizon: 18,
      heatMax: 100,
      heatPerAttack: 24,
      attackDamage: 10,
      releaseEnabled: false,
      releaseThreshold: 100,
      releaseBonus: 0,
      coolPerWait: 0,
      overheatReset: 25
    }
  }
];

const heatSearch: MechanismSearchProvider = {
  brief: {
    hypothesis: "玩家会形成可解释的停手、释放或窗口判断，而不是固定按键循环。",
    targetPlayers: "首次接触该机制的目标玩家",
    positiveSignal: "出现主动调整、重试，并能说出一次具体取舍",
    negativeSignal: "固定循环、连续无效动作或未完成就退出",
    ambiguousSignal: "能够完成但无法解释选择或结果只能偶然复现"
  },
  enumerate: () => heatSearchCandidates,
  evaluate: (mechanic, candidate) => {
    const probeState = {
      nodes: [{ ...mechanic, data: { ...mechanic.data, simulation: candidate.simulation } }],
      edges: []
    } as unknown as GraphState;
    const report = analyzeSimulation(probeState);
    if (!report) {
      const flag = {
        code: "GF-SEARCH-NO-SIMULATION",
        severity: "hard" as const,
        title: "候选无法被策略模型解析",
        message: candidate.label
      };
      return { signature: candidate.id, score: 0, metrics: [], flags: [flag], eliminatedBy: [flag] };
    }
    const blocking: MechanismEvaluationFlag[] = report.flags
      .filter(
      (flag) =>
        flag.severity !== "advisory" ||
        ["GF-SIM-DOMINANT", "GF-SIM-RISK-NOT-REWARDED", "GF-SIM-NO-MEANINGFUL-THRESHOLD"].includes(flag.code)
      )
      .map((flag) => ({
        code: flag.code,
        severity: flag.severity,
        title: flag.title,
        message: flag.message
      }));
    if (
      candidate.simulation.releaseEnabled === false &&
      Number(candidate.simulation.coolPerWait) <= 0
    ) {
      blocking.push({
        code: "GF-SEARCH-WAIT-NO-EFFECT",
        severity: "warning",
        title: "停手不产生任何降温效果",
        message: "唯一的管理动作不会改变状态，属于规则退化候选。"
      });
    }
    const strategySignatures = report.strategies.map(
      (strategy) => `${strategy.damage}/${strategy.overheats}/${strategy.waits}/${strategy.releases}/${strategy.openingReleases}`
    );
    const damages = report.strategies.map((strategy) => strategy.damage);
    const spread = Number((Math.max(...damages) - Math.min(...damages)).toFixed(1));
    const distinct = new Set(strategySignatures).size;
    const metrics = [
      { label: "最高伤害", value: String(report.strategies.find((item) => item.id === report.bestDamageStrategyId)?.damage ?? "—") },
      { label: "策略差异", value: String(distinct) },
      { label: "伤害跨度", value: String(spread) }
    ];
    const flags: MechanismEvaluationFlag[] = report.flags.map((flag) => ({
      code: flag.code,
      severity: flag.severity,
      title: flag.title,
      message: flag.message
    }));
    return {
      signature: [...strategySignatures].sort().join("|"),
      score: blocking.length ? 0 : distinct + (report.flags.some((flag) => flag.code === "GF-SIM-OPENING-TIMING-MATTERS") ? 4 : 0) + Math.min(4, spread / 50),
      metrics,
      flags: [
        ...flags,
        ...blocking.filter((flag) => !flags.some((existing) => existing.code === flag.code))
      ],
      eliminatedBy: blocking
    };
  },
  propose: ({ state, mechanic }, candidate) => ({
    mode: "demo",
    reply: "该候选来自插件有界搜索，并已通过策略模拟筛选；它仍是待真人验证的机制假设。",
    strongestCounterargument: "策略模拟只能排除退化规则，不能证明玩家能感知差异或觉得有趣。",
    strongerAlternative: "先为排名前二的幸存候选各生成一个可玩窗口，比较真实动作轨迹后再取舍。",
    patch: DesignPatchSchema.parse({
      id: `patch_search_${randomUUID().slice(0, 8)}`,
      baseRevision: state.project.revision,
      title: candidate.label,
      rationale: candidate.summary,
      confidence: 0.62,
      assumptions: ["策略空间差异值得用真实窗口验证", "玩家是否感知差异仍未验证"],
      operations: [
        {
          kind: "update_node",
          id: mechanic.id,
          subtitle: candidate.summary,
          data: {
            variant: candidate.variant,
            simulation: candidate.simulation,
            recentDirection: "插件有界搜索幸存候选",
            evidenceNeeded: "player_behavior"
          }
        }
      ]
    })
  })
};

const jugSearchCandidates: MechanismCandidate[] = [
  { id: "jug_classic", label: "搜索候选 · 5/3 量 4 · 8 回合", summary: "经典 6 步路径，留 2 回合容错。", variant: "jug_classic", simulation: { kind: "jug_puzzle", capacityA: 5, capacityB: 3, target: 4, maxTurns: 8 } },
  { id: "jug_ten", label: "搜索候选 · 7/4 量 5 · 10 回合", summary: "8 步最优路径，留 2 回合容错。", variant: "jug_ten", simulation: { kind: "jug_puzzle", capacityA: 7, capacityB: 4, target: 5, maxTurns: 10 } },
  { id: "jug_narrow", label: "搜索候选 · 7/4 量 5 · 8 回合", summary: "只有 8 回合，正好等于最优路径，零容错。", variant: "jug_narrow", simulation: { kind: "jug_puzzle", capacityA: 7, capacityB: 4, target: 5, maxTurns: 8 } },
  { id: "jug_alt", label: "搜索候选 · 8/5 量 6 · 8 回合", summary: "另一组 6 步最优路径的容量组合。", variant: "jug_alt", simulation: { kind: "jug_puzzle", capacityA: 8, capacityB: 5, target: 6, maxTurns: 8 } },
  { id: "jug_loose", label: "搜索候选 · 5/3 量 4 · 20 回合", summary: "容错过大，用于验证搜索能否淘汰失去回合压力的方案。", variant: "jug_classic_loose", simulation: { kind: "jug_puzzle", capacityA: 5, capacityB: 3, target: 4, maxTurns: 20 } },
  { id: "jug_unsolvable", label: "搜索候选 · 6/4 量 5 · 8 回合", summary: "该容量组合在回合上限内无解，应被搜索直接淘汰。", variant: "jug_invalid", simulation: { kind: "jug_puzzle", capacityA: 6, capacityB: 4, target: 5, maxTurns: 8 } }
];

const jugSearch: MechanismSearchProvider = {
  brief: {
    hypothesis: "玩家能在回合上限内通过计划与修正解开量水目标，而不是只碰运气。",
    targetPlayers: "首次接触双壶量水谜题的玩家",
    positiveSignal: "在合理冗余内解出，并愿意重开或能解释倒水顺序",
    negativeSignal: "反复无效动作、超出回合上限或提前退出",
    ambiguousSignal: "偶然解出但无法复现或解释"
  },
  enumerate: () => jugSearchCandidates,
  evaluate: (_mechanic, candidate) => {
    const simulation = candidate.simulation as unknown as {
      capacityA: number;
      capacityB: number;
      target: number;
      maxTurns: number;
    };
    const parameters = {
      kind: "jug_puzzle" as const,
      capacityA: simulation.capacityA,
      capacityB: simulation.capacityB,
      target: simulation.target,
      maxTurns: simulation.maxTurns
    };
    const solution = solveJugPuzzle(parameters);
    if (!solution) {
      const flag = { code: "GF-SEARCH-JUG-UNSOLVABLE", severity: "hard" as const, title: "回合上限内无解", message: candidate.label };
      return { signature: `${candidate.id}:unsolvable`, score: 0, metrics: [{ label: "可解", value: "否" }], flags: [flag], eliminatedBy: [flag] };
    }
    const slack = parameters.maxTurns - solution.length;
    const flags: MechanismEvaluationFlag[] = [];
    const eliminatedBy: MechanismEvaluationFlag[] = [];
    if (slack > 5) {
      const flag = { code: "GF-SEARCH-JUG-TOO-LOOSE", severity: "warning" as const, title: "回合宽裕到失去压力", message: `最优 ${solution.length} 回合，上限 ${parameters.maxTurns}，冗余 ${slack} 回合。` };
      flags.push(flag);
      eliminatedBy.push(flag);
    }
    if (slack === 0) {
      flags.push({ code: "GF-SEARCH-ZERO-SLACK", severity: "advisory", title: "零容错", message: "最优路径恰好占满回合上限，风险与挫败需要真人验证。" });
    }
    return {
      signature: `${solution.length}:${slack}:${parameters.target}:${parameters.capacityA}/${parameters.capacityB}`,
      score: eliminatedBy.length ? 0 : slack === 0 ? 4 : slack <= 2 ? 5 : 2,
      metrics: [
        { label: "最少回合", value: String(solution.length) },
        { label: "回合冗余", value: String(slack) },
        { label: "目标水量", value: String(parameters.target) }
      ],
      flags,
      eliminatedBy
    };
  },
  propose: ({ state, mechanic }, candidate) => ({
    mode: "demo",
    reply: "该量水候选来自插件有界搜索，并由 BFS 验证可解性和回合冗余。",
    strongestCounterargument: `BFS 只证明最短路径，不能证明玩家会规划而不是试错；候选 ${candidate.id} 仍需真人窗口轨迹。`,
    strongerAlternative: "同时试玩一个零冗余候选和一个两回合冗余候选，比较无效动作与重试行为。",
    patch: DesignPatchSchema.parse({
      id: `patch_search_${randomUUID().slice(0, 8)}`,
      baseRevision: state.project.revision,
      title: candidate.label,
      rationale: candidate.summary,
      confidence: 0.64,
      assumptions: ["BFS 已确认可解", "真实可读性与挫败尚未验证"],
      operations: [
        {
          kind: "update_node",
          id: mechanic.id,
          subtitle: candidate.summary,
          data: {
            variant: candidate.variant,
            simulation: candidate.simulation,
            recentDirection: "插件有界搜索幸存候选",
            evidenceNeeded: "player_behavior"
          }
        }
      ]
    })
  })
};

function pulseProposal(context: MechanismProposalContext): DirectorProposal {
  const { message, state, mechanic } = context;
  const current = PulseSimulationSchema.parse(mechanic.data.simulation);
  const wantRelaxed = /放松|更宽|简单|慢一点|新手/.test(message);
  const wantHarder = /更窄|更快|更难|极限|紧张/.test(message);
  const parameters: z.infer<typeof PulseSimulationSchema> = wantRelaxed
    ? { kind: "pulse_timing", periodMs: 1800, targetWidth: 36, requiredHits: 3, motionPattern: "linear" }
    : wantHarder
      ? { kind: "pulse_timing", periodMs: 1400, targetWidth: 15, requiredHits: 3, motionPattern: "linear" }
      : current.motionPattern === "static" || current.targetWidth > 28
        ? { kind: "pulse_timing", periodMs: 1500, targetWidth: 24, requiredHits: 3, motionPattern: "linear" }
        : { kind: "pulse_timing", periodMs: 850, targetWidth: 28, requiredHits: 4, motionPattern: "linear" };
  const variant = wantRelaxed
    ? "pulse_relaxed"
    : wantHarder
      ? "pulse_tight"
      : current.motionPattern === "static" || current.targetWidth > 28
        ? "pulse_reference"
        : "pulse_fast";
  const windowMs = Math.round((parameters.periodMs * parameters.targetWidth) / 100);
  return {
    mode: "demo",
    reply: wantRelaxed
      ? "先放宽命中窗口，检验玩家是否从“碰运气”转成有意识的时机选择。"
      : wantHarder
        ? "缩短命中窗口并提高压力，检验时机判断是否仍可读而不是纯手速。"
        : "把节拍改成线性移动目标，让玩家观察节奏并在命中区出现时敲击。",
    strongestCounterargument: "单键时机可能退化成背节拍或连敲，动作完成不等于形成取舍。",
    strongerAlternative: "保持同一周期，只改变命中区宽度，观察失误结构是否随之变化。",
    patch: DesignPatchSchema.parse({
      id: `patch_${randomUUID().slice(0, 8)}`,
      baseRevision: state.project.revision,
      title: wantRelaxed ? "放宽节拍命中窗口" : wantHarder ? "收紧节拍窗口与周期" : "校准单键节拍时机",
      rationale: "用可观察的命中、失误与节奏重置，检验玩家是否在观察时机而非机械连敲。",
      confidence: 0.68,
      assumptions: ["命中窗口足够可读", "节奏失误会改变下一次判断而非直接放弃"],
      operations: [
        {
          kind: "update_node",
          id: mechanic.id,
          subtitle: `线性移动目标；命中区 ${parameters.targetWidth}%；需要 ${parameters.requiredHits} 次命中`,
          data: {
            playerVerb: "观察移动目标，在命中区出现时敲击",
            tension: "提前敲击抢节奏，还是等待目标进入命中区",
            feedback: "命中区高亮、命中／失误计数和剩余目标数即时更新",
            variant,
            simulation: parameters,
            recentDirection: message,
            evidenceNeeded: "player_behavior"
          }
        }
      ]
    })
  };
}

const pulseSearchCandidates: MechanismCandidate[] = [
  {
    id: "pulse_reference",
    label: "搜索候选 · 标准节拍窗口",
    summary: "1.5 秒周期、24% 命中区、3 次命中。",
    variant: "pulse_reference",
    simulation: { kind: "pulse_timing", periodMs: 1500, targetWidth: 24, requiredHits: 3, motionPattern: "linear" }
  },
  {
    id: "pulse_tight",
    label: "搜索候选 · 窄窗口时机",
    summary: "1.4 秒周期、15% 命中区、3 次命中。",
    variant: "pulse_tight",
    simulation: { kind: "pulse_timing", periodMs: 1400, targetWidth: 15, requiredHits: 3, motionPattern: "linear" }
  },
  {
    id: "pulse_fast",
    label: "搜索候选 · 快速四拍",
    summary: "0.85 秒周期、28% 命中区、4 次命中。",
    variant: "pulse_fast",
    simulation: { kind: "pulse_timing", periodMs: 850, targetWidth: 28, requiredHits: 4, motionPattern: "linear" }
  },
  {
    id: "pulse_wide_slow",
    label: "搜索候选 · 宽松慢拍",
    summary: "1.8 秒周期、45% 命中区，命中窗口过宽。",
    variant: "pulse_wide_slow",
    simulation: { kind: "pulse_timing", periodMs: 1800, targetWidth: 45, requiredHits: 3, motionPattern: "linear" }
  },
  {
    id: "pulse_impossible",
    label: "搜索候选 · 极窄快拍",
    summary: "0.65 秒周期、8% 命中区，只留下约 52ms 窗口。",
    variant: "pulse_impossible",
    simulation: { kind: "pulse_timing", periodMs: 650, targetWidth: 8, requiredHits: 4, motionPattern: "linear" }
  },
  {
    id: "pulse_static",
    label: "搜索候选 · 静止目标",
    summary: "目标不再移动，任何时刻敲击都能命中。",
    variant: "pulse_static",
    simulation: { kind: "pulse_timing", periodMs: 1500, targetWidth: 20, requiredHits: 3, motionPattern: "static" }
  }
];

const pulseSearch: MechanismSearchProvider = {
  brief: {
    hypothesis: "玩家会观察移动节奏并选择敲击时机，而不是无视目标机械连敲。",
    targetPlayers: "首次接触单键节拍机制的玩家",
    positiveSignal: "根据移动目标调整敲击时机，并在失误后重试校准",
    negativeSignal: "不观察目标连续乱敲、拒绝重试或无法完成",
    ambiguousSignal: "完成但不理解命中区，结果依赖偶然而非时机判断"
  },
  enumerate: () => pulseSearchCandidates,
  evaluate: (_mechanic, candidate) => {
    const parameters = PulseSimulationSchema.parse(candidate.simulation);
    const windowMs = Math.round((parameters.periodMs * parameters.targetWidth) / 100);
    const flag = (code: string, title: string, message: string): MechanismEvaluationFlag => ({
      code,
      severity: "warning",
      title,
      message
    });
    const blocking: MechanismEvaluationFlag[] = [];
    if (parameters.motionPattern === "static") {
      blocking.push(flag("GF-PULSE-STATIC", "目标静止，没有时机判断", "任意时刻敲击都等价，机制退化成连续按键。"));
    }
    if (windowMs < 120) {
      blocking.push(flag("GF-PULSE-WINDOW-TOO-NARROW", "命中窗口低于可操作下限", `当前窗口约 ${windowMs}ms，主要变成手速考验。`));
    }
    if (windowMs > 640) {
      blocking.push(flag("GF-PULSE-NO-PRESSURE", "命中窗口过宽", `当前窗口约 ${windowMs}ms，提前或迟钝敲击都能命中。`));
    }
    return {
      signature: `${parameters.motionPattern}:${parameters.periodMs}:${parameters.targetWidth}:${parameters.requiredHits}`,
      score: blocking.length ? 0 : Number((4 + Math.min(2, parameters.requiredHits / 4) + Math.max(0, 0.8 - Math.abs(windowMs - 280) / 500)).toFixed(2)),
      metrics: [
        { label: "命中窗口", value: `${windowMs}ms` },
        { label: "目标数", value: String(parameters.requiredHits) },
        { label: "周期", value: `${parameters.periodMs}ms` }
      ],
      flags: blocking.length
        ? blocking
        : [{
            code: "GF-PULSE-HUMAN-CHECK",
            severity: "advisory",
            title: "窗口处于可观察范围",
            message: `约 ${windowMs}ms 的窗口仍需真人验证是可读节奏还是单纯反应速度。`
          }],
      eliminatedBy: blocking
    };
  },
  propose: ({ state, mechanic }, candidate) => ({
    mode: "demo",
    reply: "该节拍候选来自插件有界搜索，窗口时长通过确定性边界筛选；是否可读仍待真人轨迹。",
    strongestCounterargument: "120–640ms 只是可操作边界，不能证明玩家能感知节奏或愿意重试。",
    strongerAlternative: "同时比较标准窗口与窄窗口，观察失误是否来自抢拍而不是手速不足。",
    patch: DesignPatchSchema.parse({
      id: `patch_pulse_${randomUUID().slice(0, 8)}`,
      baseRevision: state.project.revision,
      title: candidate.label,
      rationale: candidate.summary,
      confidence: 0.64,
      assumptions: ["移动目标与命中区可读", "敲击时机差异会被真实行为轨迹记录下来"],
      operations: [
        {
          kind: "update_node",
          id: mechanic.id,
          subtitle: candidate.summary,
          data: {
            variant: candidate.variant,
            simulation: candidate.simulation,
            recentDirection: "插件有界搜索幸存候选",
            evidenceNeeded: "player_behavior"
          }
        }
      ]
    })
  })
};

export const heatMechanismAdapter: MechanismAdapter = {
  kind: "heat_loop",
  label: "余烬热量机制",
  templates: [
    { id: "active_release", label: "主动释放", summary: "继续攻击或主动释放" },
    { id: "passive_decay", label: "停手降温", summary: "不新增按钮，靠停手管理热量" },
    { id: "staged_burst", label: "积攒爆发", summary: "达到危险阈值后释放强化反击" },
    { id: "opening_window", label: "破绽窗口", summary: "高倍爆发绑定可预判窗口" }
  ],
  simulationSchema: HeatSimulationSchema,
  findMechanic: (state) => findMechanic(state, "heat_loop"),
  propose: (context) => heatProposal(context),
  search: heatSearch
};

export const jugMechanismAdapter: MechanismAdapter = {
  kind: "jug_puzzle",
  label: "双壶量水机制",
  templates: [
    { id: "jug_classic", label: "5/3 量 4", summary: "经典 6 步最短解" },
    { id: "jug_ten", label: "7/4 量 5 · 10 回合", summary: "更长组合路径" },
    { id: "jug_narrow", label: "7/4 量 5 · 8 回合", summary: "只允许最优路径" }
  ],
  simulationSchema: JugSimulationSchema,
  findMechanic: (state) => findMechanic(state, "jug_puzzle"),
  propose: (context) => jugProposal(context),
  search: jugSearch
};

export const pulseMechanismAdapter: MechanismAdapter = {
  kind: "pulse_timing",
  label: "节拍时机机制",
  templates: [
    { id: "pulse_reference", label: "标准节拍", summary: "1.5 秒周期、3 次命中" },
    { id: "pulse_tight", label: "窄窗口", summary: "短窗口与更高时机压力" },
    { id: "pulse_fast", label: "快速四拍", summary: "更短周期、4 次命中" }
  ],
  simulationSchema: PulseSimulationSchema,
  findMechanic: (state) =>
    state.nodes.find(
      (node) =>
        node.type === "mechanic" &&
        (node.data.simulation as Record<string, unknown> | undefined)?.kind === "pulse_timing"
    ) ?? null,
  propose: (context) => pulseProposal(context),
  search: pulseSearch
};
