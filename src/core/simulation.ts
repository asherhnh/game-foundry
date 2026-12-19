import { GraphState } from "./graph.js";

export type HeatLoopParameters = {
  kind: "heat_loop";
  horizon: number;
  heatMax: number;
  heatPerAttack: number;
  attackDamage: number;
  releaseEnabled: boolean;
  releaseThreshold: number;
  releaseBonus: number;
  coolPerWait: number;
  overheatReset: number;
  openingFirst: number;
  openingEvery: number;
  openingBonusMultiplier: number;
};

export type StrategyResult = {
  id: string;
  label: string;
  description: string;
  threshold: number;
  damage: number;
  attacks: number;
  releases: number;
  waits: number;
  overheats: number;
  openingReleases: number;
  damagePerTurn: number;
  maxHeat: number;
};

export type SimulationFlag = {
  code: string;
  severity: "hard" | "warning" | "advisory";
  title: string;
  message: string;
  fix: string;
};

export type SimulationReport = {
  kind: "heat_loop";
  label: string;
  modelVersion: string;
  horizon: number;
  parameters: HeatLoopParameters;
  strategies: StrategyResult[];
  flags: SimulationFlag[];
  bestDamageStrategyId: string | null;
  safestStrategyId: string | null;
  note: string;
};

const DEFAULT_PARAMETERS: HeatLoopParameters = {
  kind: "heat_loop",
  horizon: 18,
  heatMax: 100,
  heatPerAttack: 24,
  attackDamage: 10,
  releaseEnabled: true,
  releaseThreshold: 60,
  releaseBonus: 30,
  coolPerWait: 16,
  overheatReset: 25,
  openingFirst: 0,
  openingEvery: 0,
  openingBonusMultiplier: 1
};

function numeric(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parametersFromState(state: GraphState): HeatLoopParameters | null {
  const mechanic = state.nodes.find((node) => node.id === "mechanic:overheat" && node.status === "active");
  if (!mechanic) return null;
  const raw = mechanic.data.simulation as Partial<HeatLoopParameters> | undefined;
  if (raw?.kind && raw.kind !== "heat_loop") return null;
  return {
    kind: "heat_loop",
    horizon: Math.max(6, Math.round(numeric(raw?.horizon, DEFAULT_PARAMETERS.horizon))),
    heatMax: numeric(raw?.heatMax, DEFAULT_PARAMETERS.heatMax),
    heatPerAttack: numeric(raw?.heatPerAttack, DEFAULT_PARAMETERS.heatPerAttack),
    attackDamage: numeric(raw?.attackDamage, DEFAULT_PARAMETERS.attackDamage),
    releaseEnabled: raw?.releaseEnabled ?? DEFAULT_PARAMETERS.releaseEnabled,
    releaseThreshold: numeric(raw?.releaseThreshold, DEFAULT_PARAMETERS.releaseThreshold),
    releaseBonus: numeric(raw?.releaseBonus, DEFAULT_PARAMETERS.releaseBonus),
    coolPerWait: numeric(raw?.coolPerWait, DEFAULT_PARAMETERS.coolPerWait),
    overheatReset: numeric(raw?.overheatReset, DEFAULT_PARAMETERS.overheatReset),
    openingFirst: Math.max(0, Math.round(numeric(raw?.openingFirst, DEFAULT_PARAMETERS.openingFirst))),
    openingEvery: Math.max(0, Math.round(numeric(raw?.openingEvery, DEFAULT_PARAMETERS.openingEvery))),
    openingBonusMultiplier: Math.max(1, numeric(raw?.openingBonusMultiplier, DEFAULT_PARAMETERS.openingBonusMultiplier))
  };
}

export function isOpeningTurn(parameters: HeatLoopParameters, turn: number): boolean {
  return (
    parameters.openingEvery > 0 &&
    parameters.openingFirst > 0 &&
    turn >= parameters.openingFirst &&
    (turn - parameters.openingFirst) % parameters.openingEvery === 0
  );
}

function releaseDamage(parameters: HeatLoopParameters, heat: number, opening: boolean): number {
  const ratio = Math.max(0, Math.min(1, heat / parameters.heatMax));
  const multiplier = opening && parameters.openingEvery > 0 ? parameters.openingBonusMultiplier : 1;
  return parameters.attackDamage + parameters.releaseBonus * ratio ** 3 * 3 * multiplier;
}

function simulateThreshold(parameters: HeatLoopParameters, threshold: number): StrategyResult {
  let heat = 0;
  let damage = 0;
  let attacks = 0;
  let releases = 0;
  let waits = 0;
  let overheats = 0;
  let openingReleases = 0;
  let maxHeat = 0;
  for (let turn = 1; turn <= parameters.horizon; turn += 1) {
    const shouldRelease =
      parameters.releaseEnabled &&
      heat >= parameters.releaseThreshold &&
      heat >= threshold;
    const shouldWait = !parameters.releaseEnabled && heat >= threshold;
    if (shouldRelease) {
      const opening = isOpeningTurn(parameters, turn);
      damage += releaseDamage(parameters, heat, opening);
      if (opening) openingReleases += 1;
      heat = 0;
      releases += 1;
    } else if (shouldWait) {
      heat = Math.max(0, heat - parameters.coolPerWait);
      waits += 1;
    } else {
      attacks += 1;
      heat += parameters.heatPerAttack;
      maxHeat = Math.max(maxHeat, heat);
      if (heat >= parameters.heatMax) {
        overheats += 1;
        heat = parameters.overheatReset;
      } else {
        damage += parameters.attackDamage;
      }
    }
  }
  const label = parameters.releaseEnabled
    ? threshold >= parameters.heatMax
      ? `永不释放 · 允许过热`
      : `达到危险阈值 ≥ ${threshold} 后释放`
    : threshold >= parameters.heatMax
      ? `永不停手 · 允许过热`
      : `达到危险阈值 ≥ ${threshold} 后停手降温`;
  return {
    id: `threshold_${threshold}`,
    label,
    description: parameters.releaseEnabled
      ? `攻击蓄热；热量达到 max(${threshold}, ${parameters.releaseThreshold}) 时释放。`
      : `只通过停手管理热量；达到 ${threshold} 后停止攻击直到回落。`,
    threshold,
    damage: Number(damage.toFixed(1)),
    attacks,
    releases,
    waits,
    overheats,
    openingReleases,
    damagePerTurn: Number((damage / parameters.horizon).toFixed(2)),
    maxHeat: Number(maxHeat.toFixed(1))
  };
}

function simulateOpeningSafe(parameters: HeatLoopParameters): StrategyResult {
  let heat = 0;
  let damage = 0;
  let attacks = 0;
  let releases = 0;
  let waits = 0;
  let overheats = 0;
  let openingReleases = 0;
  let maxHeat = 0;
  for (let turn = 1; turn <= parameters.horizon; turn += 1) {
    const opening = isOpeningTurn(parameters, turn);
    const canRelease = parameters.releaseEnabled && heat >= parameters.releaseThreshold;
    const attackWouldOverheat = heat + parameters.heatPerAttack >= parameters.heatMax;
    const shouldRelease = canRelease && (opening || attackWouldOverheat);
    const shouldWait = !canRelease && attackWouldOverheat && parameters.coolPerWait > 0;
    if (shouldRelease) {
      damage += releaseDamage(parameters, heat, opening);
      if (opening) openingReleases += 1;
      heat = 0;
      releases += 1;
    } else if (shouldWait) {
      heat = Math.max(0, heat - parameters.coolPerWait);
      waits += 1;
    } else {
      attacks += 1;
      heat += parameters.heatPerAttack;
      maxHeat = Math.max(maxHeat, heat);
      if (heat >= parameters.heatMax) {
        overheats += 1;
        heat = parameters.overheatReset;
      } else {
        damage += parameters.attackDamage;
      }
    }
  }
  return {
    id: "opening_safe",
    label: "看破绽窗口 · 过热前保底释放",
    description: `破绽回合释放获得 ×${parameters.openingBonusMultiplier} 爆发；若继续攻击会过热，则提前保底兑现。`,
    threshold: 0,
    damage: Number(damage.toFixed(1)),
    attacks,
    releases,
    waits,
    overheats,
    openingReleases,
    damagePerTurn: Number((damage / parameters.horizon).toFixed(2)),
    maxHeat: Number(maxHeat.toFixed(1))
  };
}

function dominates(candidate: StrategyResult, other: StrategyResult): boolean {
  const betterOrEqual =
    candidate.damage >= other.damage &&
    candidate.overheats <= other.overheats &&
    candidate.waits <= other.waits;
  const strictlyBetter =
    candidate.damage > other.damage ||
    candidate.overheats < other.overheats ||
    candidate.waits < other.waits;
  return betterOrEqual && strictlyBetter;
}

export function analyzeSimulation(state: GraphState): SimulationReport | null {
  const parameters = parametersFromState(state);
  if (!parameters) return null;
  const thresholds = [55, 70, 85, 100].filter((value, index, all) => index === 0 || value !== all[index - 1]);
  const naiveStrategies = thresholds.map((threshold) => simulateThreshold(parameters, threshold));
  const openingEnabled = parameters.releaseEnabled && parameters.openingEvery > 0 && parameters.openingFirst > 0;
  const openingStrategy = openingEnabled ? simulateOpeningSafe(parameters) : null;
  const strategies = openingStrategy ? [...naiveStrategies, openingStrategy] : naiveStrategies;
  const flags: SimulationFlag[] = [];
  const best = [...strategies].sort((a, b) => b.damage - a.damage || a.overheats - b.overheats)[0] ?? null;
  const safest = [...strategies].sort((a, b) => a.overheats - b.overheats || b.damage - a.damage)[0] ?? null;
  const bestNaive = [...naiveStrategies].sort((a, b) => b.damage - a.damage || a.overheats - b.overheats)[0] ?? null;
  const timingMatters = Boolean(openingStrategy && bestNaive && openingStrategy.damage > bestNaive.damage);

  const dominator = naiveStrategies.find((candidate) => naiveStrategies.every((other) => candidate.id === other.id || dominates(candidate, other)));
  if (dominator) {
    flags.push({
      code: "GF-SIM-DOMINANT",
      severity: "warning",
      title: "存在无取舍的支配策略",
      message: `“${dominator.label}”在伤害、过热和停手上同时不差于其它策略，玩家没有理由尝试别的节奏。`,
      fix: "让更高风险策略提供足够高的爆发回报，或让安全循环付出更明显的输出或时间成本。"
    });
  }

  if (!timingMatters && best && best.overheats === 0 && strategies.some((strategy) => strategy.overheats > 0 && strategy.damage < best.damage)) {
    flags.push({
      code: "GF-SIM-RISK-NOT-REWARDED",
      severity: "warning",
      title: "承担过热风险没有收益",
      message: `最高伤害策略“${best.label}”没有过热，而允许过热的策略伤害更低。风险只带来惩罚。`,
      fix: "提高高风险释放的爆发收益，或降低安全循环的持续输出。"
    });
  }

  const bestByThreshold = new Map<string, string>();
  for (const strategy of naiveStrategies) {
    const signature = `${strategy.damage}/${strategy.overheats}/${strategy.waits}`;
    bestByThreshold.set(signature, strategy.id);
  }
  if (!timingMatters && bestByThreshold.size === 1) {
    flags.push({
      code: "GF-SIM-NO-MEANINGFUL-THRESHOLD",
      severity: "advisory",
      title: "不同危险阈值产生完全相同的结果",
      message: "当前策略阈值没有形成可见差异，玩家可能不会感受到节奏选择。",
      fix: "检查释放门槛、热量增量和冷却速度是否都被同一固定循环吞没。"
    });
  }

  if (timingMatters && openingStrategy && bestNaive) {
    flags.push({
      code: "GF-SIM-OPENING-TIMING-MATTERS",
      severity: "advisory",
      title: "释放时机改变了固定阈值的结果",
      message: `看窗口并在过热前兑现的脚本伤害 ${openingStrategy.damage}，高于最佳固定热量阈值 ${bestNaive.damage}。玩家需要同时读破绽窗口与热量，而不能只等满后按键。`,
      fix: "用可玩微原型观察玩家是否真的看窗口和热量两条信息；若仍只按固定阈值操作，再改反馈或窗口节奏。"
    });
  }

  if (flags.length === 0 && best) {
    flags.push({
      code: "GF-SIM-TRADEOFF-VISIBLE",
      severity: "advisory",
      title: "模拟中出现可解释的风险收益差异",
      message: `最高伤害来自“${best.label}”；它承担 ${best.overheats} 次过热。该结果仅用于筛选下一步真人实验。`,
      fix: "用可玩原型验证玩家是否能感知并利用这段差异，不要把模拟结果当作乐趣证据。"
    });
  }

  return {
    kind: "heat_loop",
    label: "余烬热量循环 · 策略沙盒",
    modelVersion: "heat-loop-v2",
    horizon: parameters.horizon,
    parameters,
    strategies,
    flags,
    bestDamageStrategyId: best?.id ?? null,
    safestStrategyId: safest?.id ?? null,
    note: "确定性策略模拟只暴露数值与规则退化，不代表真实玩家体验、操作手感或最终平衡。"
  };
}
