import { z } from "zod";

const FiniteNumber = z.number().finite();
const NonNegativeNumber = FiniteNumber.min(0);
const NonNegativeInteger = z.number().int().min(0);
const PositiveInteger = z.number().int().min(1);

export const MicroTraceActionSchema = z
  .object({
    seq: PositiveInteger,
    attempt: PositiveInteger,
    logicalTurn: PositiveInteger,
    elapsedMs: NonNegativeInteger,
    action: z.enum(["attack", "wait", "release", "restart"]),
    accepted: z.boolean(),
    heatBefore: NonNegativeNumber,
    heatAfter: NonNegativeNumber,
    damage: NonNegativeNumber,
    opening: z.boolean(),
    overheated: z.boolean()
  })
  .strict();
export type MicroTraceAction = z.infer<typeof MicroTraceActionSchema>;

export const MicroTraceAttemptSchema = z
  .object({
    attempt: PositiveInteger,
    elapsedMs: NonNegativeInteger,
    logicalTurns: NonNegativeInteger,
    damage: NonNegativeNumber,
    attacks: NonNegativeInteger,
    releases: NonNegativeInteger,
    openingReleases: NonNegativeInteger,
    waits: NonNegativeInteger,
    overheats: NonNegativeInteger,
    maxHeat: NonNegativeNumber,
    finished: z.boolean(),
    finishReason: z.enum([
      "running",
      "horizon_reached",
      "target_defeated",
      "restarted",
      "quit_before_completion"
    ])
  })
  .strict();
export type MicroTraceAttempt = z.infer<typeof MicroTraceAttemptSchema>;

export const MicroLabTraceSchema = z
  .object({
    schemaVersion: z.literal(1),
    sessionId: z.string().min(1).max(128),
    scenarioId: z.string().min(1),
    experimentId: z.string().max(128),
    previewRevision: PositiveInteger,
    variant: z.string().min(1),
    engineVersion: z.string().min(1),
    buildDigest: z.string().min(16),
    driverMode: z.enum(["human", "scripted"]),
    clock: z.literal("monotonic_ms_since_window_ready"),
    elapsedMs: NonNegativeInteger,
    terminalReason: z.enum(["completed", "quit_before_completion"]),
    droppedEvents: NonNegativeInteger,
    actions: z.array(MicroTraceActionSchema).max(2000),
    attempts: z.array(MicroTraceAttemptSchema).min(1).max(20)
  })
  .strict();
export type MicroLabTrace = z.infer<typeof MicroLabTraceSchema>;

export type MicroTraceSummary = {
  elapsedSeconds: number;
  actionCount: number;
  acceptedActions: number;
  attacks: number;
  waits: number;
  acceptedReleases: number;
  rejectedReleases: number;
  openingReleases: number;
  restarts: number;
  overheats: number;
  maxHeat: number;
  attempts: number;
  finalDamage: number;
  finalTurns: number;
  terminalReason: MicroLabTrace["terminalReason"];
  droppedEvents: number;
};

export type TraceSignal = "positive" | "negative" | "ambiguous";

export type TraceRecommendation = {
  version: "trace-review-v1";
  recommendedSignal: TraceSignal;
  confidence: number;
  rationale: string;
  strongestCounterargument: string;
  evidenceFor: string[];
  evidenceAgainst: string[];
  limitations: string[];
};

export function summarizeTrace(trace: MicroLabTrace): MicroTraceSummary {
  const accepted = trace.actions.filter((action) => action.accepted);
  const acceptedReleases = accepted.filter((action) => action.action === "release");
  const lastAttempt = trace.attempts.at(-1);
  return {
    elapsedSeconds: Math.round(trace.elapsedMs / 1000),
    actionCount: trace.actions.length,
    acceptedActions: accepted.length,
    attacks: accepted.filter((action) => action.action === "attack").length,
    waits: accepted.filter((action) => action.action === "wait").length,
    acceptedReleases: acceptedReleases.length,
    rejectedReleases: trace.actions.filter((action) => action.action === "release" && !action.accepted).length,
    openingReleases: acceptedReleases.filter((action) => action.opening).length,
    restarts: accepted.filter((action) => action.action === "restart").length,
    overheats: trace.attempts.reduce((total, attempt) => total + attempt.overheats, 0),
    maxHeat: Math.max(0, ...trace.attempts.map((attempt) => attempt.maxHeat)),
    attempts: trace.attempts.length,
    finalDamage: lastAttempt?.damage ?? 0,
    finalTurns: lastAttempt?.logicalTurns ?? 0,
    terminalReason: trace.terminalReason,
    droppedEvents: trace.droppedEvents
  };
}

export function describeTraceBehavior(trace: MicroLabTrace): string {
  const summary = summarizeTrace(trace);
  const finish =
    trace.terminalReason === "completed"
      ? `完成 ${summary.attempts} 次尝试`
      : `未完成即退出，共 ${summary.attempts} 次尝试`;
  const rejected = summary.rejectedReleases > 0 ? `、无效释放 ${summary.rejectedReleases} 次` : "";
  const restarts = summary.restarts > 0 ? `、重开 ${summary.restarts} 次` : "";
  const dropped = summary.droppedEvents > 0 ? `；有 ${summary.droppedEvents} 条事件因缓冲区上限被丢弃` : "";
  return `真实 Godot 窗口操作 ${summary.actionCount} 次：攻击 ${summary.attacks}、停手 ${summary.waits}、有效释放 ${summary.acceptedReleases}（破绽 ${summary.openingReleases}）${rejected}${restarts}；${finish}，总用时 ${summary.elapsedSeconds} 秒，最终伤害 ${summary.finalDamage}，最高热量 ${summary.maxHeat}，过热 ${summary.overheats} 次${dropped}。`;
}

export function recommendTraceSignal(trace: MicroLabTrace): TraceRecommendation {
  const summary = summarizeTrace(trace);
  const accepted = trace.actions.filter((action) => action.accepted);
  const usedKinds = new Set(
    accepted
      .map((action) => action.action)
      .filter((action) => action !== "restart")
  );
  const firstOverheatIndex = trace.actions.findIndex((action) => action.overheated);
  const adaptedAfterOverheat =
    firstOverheatIndex >= 0 &&
    trace.actions
      .slice(firstOverheatIndex + 1)
      .some((action) => action.accepted && (action.action === "wait" || action.action === "release"));

  const evidenceFor: string[] = [];
  const evidenceAgainst: string[] = [];
  let positiveScore = 0;
  let negativeScore = 0;
  let ambiguousScore = 0;

  if (trace.terminalReason === "completed") {
    positiveScore += 2;
    evidenceFor.push(`完成了 ${summary.finalTurns} 个逻辑回合，没有提前退出`);
  } else {
    negativeScore += 3;
    evidenceAgainst.push(`提前退出，仅完成 ${summary.finalTurns} 个逻辑回合`);
  }

  if (usedKinds.size >= 2) {
    positiveScore += 2;
    evidenceFor.push(`实际操作包含 ${usedKinds.size} 类有效动作，不是单一按键循环`);
  } else if (summary.acceptedActions >= 4) {
    negativeScore += 2;
    evidenceAgainst.push(`连续使用 ${summary.acceptedActions} 次动作却只有 1 类有效操作`);
  }

  if (firstOverheatIndex >= 0) {
    if (adaptedAfterOverheat) {
      positiveScore += 2;
      evidenceFor.push("过热发生后，后续动作出现了主动停手或释放调整");
    } else {
      negativeScore += 1;
      evidenceAgainst.push("过热发生后没有观察到调整动作");
    }
  }

  if (trace.variant === "opening_window") {
    if (summary.openingReleases > 0) {
      positiveScore += 3;
      evidenceFor.push(`在破绽窗口内完成了 ${summary.openingReleases} 次高倍释放`);
    } else if (summary.acceptedReleases > 0) {
      negativeScore += 3;
      evidenceAgainst.push(`完成了 ${summary.acceptedReleases} 次释放，但没有任何一次命中破绽窗口`);
    } else if (trace.terminalReason === "completed") {
      negativeScore += 1;
      evidenceAgainst.push("完整跑完后仍没有使用破绽窗口释放");
    }
  }

  if (summary.restarts > 0) {
    positiveScore += 2;
    evidenceFor.push(`主动重开 ${summary.restarts} 次，说明还愿意再试一局`);
  }
  if (summary.rejectedReleases === 1) {
    evidenceAgainst.push("出现了 1 次无效释放，可能仍未完全读懂释放条件");
  } else if (summary.rejectedReleases > 1) {
    negativeScore += 2;
    evidenceAgainst.push(`出现了 ${summary.rejectedReleases} 次无效释放，释放条件没有被稳定理解`);
  }
  if (summary.overheats === 1) {
    evidenceAgainst.push("出现 1 次过热，风险控制并非完全稳定");
  } else if (summary.overheats > 1) {
    negativeScore += 2;
    evidenceAgainst.push(`出现 ${summary.overheats} 次过热，风险重复失控`);
  }
  if (trace.droppedEvents > 0) {
    ambiguousScore += 1;
    evidenceAgainst.push(`有 ${trace.droppedEvents} 条动作因缓冲区上限丢失，轨迹并不完整`);
  }
  if (positiveScore === 0 && negativeScore === 0) {
    ambiguousScore += 3;
    evidenceFor.push("轨迹没有显示出足够明确的符合或违背预设信号的行为模式");
  }

  let recommendedSignal: TraceSignal = "ambiguous";
  if (positiveScore >= 4 && positiveScore > negativeScore + 1) recommendedSignal = "positive";
  else if (negativeScore >= 3 && negativeScore > positiveScore) recommendedSignal = "negative";

  const topScore = Math.max(positiveScore, negativeScore, ambiguousScore, 1);
  const secondScore = recommendedSignal === "positive"
    ? Math.max(negativeScore, ambiguousScore)
    : recommendedSignal === "negative"
      ? Math.max(positiveScore, ambiguousScore)
      : Math.max(positiveScore, negativeScore);
  const confidence =
    recommendedSignal === "ambiguous"
      ? 0.56
      : Math.min(0.86, Number((0.55 + Math.min(0.26, (topScore - secondScore) * 0.05)).toFixed(2)));

  const limitations = [
    "只覆盖本次 Micro Lab 窗口与当前构建，不证明完整游戏可玩性或长期乐趣",
    summary.attempts === 1 ? "只有 1 次尝试、1 个参与者编码，样本不足以证明新玩家普遍能理解" : `只有 ${summary.attempts} 次尝试，仍不足以证明普遍理解`,
    "没有采集口头解释，因此不能把完成行为自动升级为“玩家理解了为什么”"
  ];
  if (trace.driverMode !== "human") limitations.unshift("这是脚本驱动轨迹，只能验证采集链路，不能作为玩家信号");

  const signalLabel = recommendedSignal === "positive"
    ? "预期信号"
    : recommendedSignal === "negative"
      ? "问题信号"
      : "无法判断";
  const strongestBase = evidenceAgainst[0] ?? limitations[0];
  return {
    version: "trace-review-v1",
    recommendedSignal,
    confidence,
    rationale: `${evidenceFor.slice(0, 3).join("；")}。因此建议先判为“${signalLabel}”，再由你确认或改判。`,
    strongestCounterargument: `${strongestBase}；同时这只是单次窗口采样，轨迹只能支持 real-input 级别判断，不能自动证明完整玩法成立。`,
    evidenceFor,
    evidenceAgainst,
    limitations
  };
}
