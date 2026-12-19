import { z } from "zod";
import { DirectorProposal } from "../agent/director.js";
import { ScenarioPreview } from "./iteration.js";
import type { LabScreenshots } from "./lab-kernel.js";

export const JUG_ACTION_VALUES = [
  "fill_a",
  "empty_a",
  "pour_a_b",
  "fill_b",
  "empty_b",
  "pour_b_a",
  "restart"
] as const;
export type JugAction = (typeof JUG_ACTION_VALUES)[number];

export type JugParameters = {
  kind: "jug_puzzle";
  capacityA: number;
  capacityB: number;
  target: number;
  maxTurns: number;
};

type JugState = { a: number; b: number };

const FiniteNumber = z.number().finite();
const NonNegativeNumber = FiniteNumber.min(0);
const NonNegativeInteger = z.number().int().min(0);
const PositiveInteger = z.number().int().min(1);

const JugStateSchema = z.object({ a: NonNegativeNumber, b: NonNegativeNumber }).strict();
const JugTraceActionSchema = z
  .object({
    seq: PositiveInteger,
    attempt: PositiveInteger,
    logicalTurn: NonNegativeInteger,
    elapsedMs: NonNegativeInteger,
    action: z.enum(JUG_ACTION_VALUES),
    accepted: z.boolean(),
    stateBefore: JugStateSchema,
    stateAfter: JugStateSchema,
    solved: z.boolean()
  })
  .strict();
const JugTraceAttemptSchema = z
  .object({
    attempt: PositiveInteger,
    elapsedMs: NonNegativeInteger,
    logicalTurns: NonNegativeInteger,
    acceptedActions: NonNegativeInteger,
    invalidActions: NonNegativeInteger,
    solved: z.boolean(),
    finishReason: z.enum(["running", "solved", "turn_limit", "restarted", "quit_before_completion"])
  })
  .strict();

export const JugTraceSchema = z
  .object({
    schemaVersion: z.literal(1),
    labKind: z.literal("jug_puzzle"),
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
    terminalReason: z.enum(["solved", "failed", "quit_before_completion"]),
    droppedEvents: NonNegativeInteger,
    actions: z.array(JugTraceActionSchema).max(2000),
    attempts: z.array(JugTraceAttemptSchema).min(1).max(20)
  })
  .strict();
export type JugTrace = z.infer<typeof JugTraceSchema>;
type JugTraceAction = z.infer<typeof JugTraceActionSchema>;

export type JugTraceSummary = {
  elapsedSeconds: number;
  actionCount: number;
  acceptedActions: number;
  invalidActions: number;
  restarts: number;
  attempts: number;
  solved: boolean;
  finalTurns: number;
  optimalTurns: number;
  terminalReason: JugTrace["terminalReason"];
  droppedEvents: number;
};

export type JugTraceRecommendation = {
  version: "jug-trace-review-v1";
  recommendedSignal: "positive" | "negative" | "ambiguous";
  confidence: number;
  rationale: string;
  strongestCounterargument: string;
  evidenceFor: string[];
  evidenceAgainst: string[];
  limitations: string[];
};

export type JugTraceReview = {
  version: 1;
  recommendation: JugTraceRecommendation;
  nextPatch: DirectorProposal | null;
  status: "proposed" | "generating" | "confirmed" | "overridden";
  finalSignal: "positive" | "negative" | "ambiguous" | null;
  observationId: string | null;
  generatedAt: string;
  decidedAt: string | null;
};

type SessionRow = {
  id: string;
  project_id: string;
  scenario_id: string;
  experiment_id: string | null;
  preview_revision: number;
  variant: string;
  prototype_dir: string;
  trace_path: string;
  build_digest: string;
  engine_version: string;
  driver_mode: "human" | "scripted";
  pid: number | null;
  status: "launched" | "captured" | "rejected";
  trace_sha256: string | null;
  report_json: string | null;
  review_json: string | null;
  observation_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type JugSessionRecord = {
  id: string;
  projectId: string;
  scenarioId: string;
  experimentId: string | null;
  previewRevision: number;
  variant: string;
  prototypeDir: string;
  buildDigest: string;
  engineVersion: string;
  driverMode: "human" | "scripted";
  status: "launched" | "captured" | "rejected";
  traceSha256: string | null;
  trace: JugTrace | null;
  summary: JugTraceSummary | null;
  review: JugTraceReview | null;
  screenshots: LabScreenshots;
  observationId: string | null;
  stale: boolean;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parametersFromMechanic(scenario: ScenarioPreview): JugParameters {
  const mechanic = scenario.state.nodes.find(
    (node) => node.type === "mechanic" && (node.data.simulation as Record<string, unknown> | undefined)?.kind === "jug_puzzle"
  );
  if (!mechanic) throw new Error("No jug_puzzle mechanic is attached to this scenario.");
  const raw = mechanic.data.simulation as Partial<JugParameters>;
  const capacityA = clamp(Math.round(Number(raw.capacityA ?? 5)), 2, 20);
  const capacityB = clamp(Math.round(Number(raw.capacityB ?? 3)), 1, 20);
  const target = clamp(Math.round(Number(raw.target ?? 4)), 1, capacityA);
  const maxTurns = clamp(Math.round(Number(raw.maxTurns ?? 8)), 3, 30);
  return { kind: "jug_puzzle", capacityA, capacityB, target, maxTurns };
}

export function parametersFromJugScenario(scenario: ScenarioPreview): JugParameters {
  return parametersFromMechanic(scenario);
}

export function variantFromJugScenario(scenario: ScenarioPreview): string {
  const mechanic = scenario.state.nodes.find(
    (node) => node.type === "mechanic" && (node.data.simulation as Record<string, unknown> | undefined)?.kind === "jug_puzzle"
  );
  return String(mechanic?.data.variant ?? "jug_classic");
}

export function applyJugAction(parameters: JugParameters, state: JugState, action: JugAction): {
  accepted: boolean;
  state: JugState;
} {
  let a = state.a;
  let b = state.b;
  if (action === "fill_a") a = parameters.capacityA;
  else if (action === "empty_a") a = 0;
  else if (action === "fill_b") b = parameters.capacityB;
  else if (action === "empty_b") b = 0;
  else if (action === "pour_a_b") {
    const amount = Math.min(a, parameters.capacityB - b);
    a -= amount;
    b += amount;
  } else if (action === "pour_b_a") {
    const amount = Math.min(b, parameters.capacityA - a);
    a += amount;
    b -= amount;
  } else {
    return { accepted: true, state: { a: 0, b: 0 } };
  }
  return { accepted: a !== state.a || b !== state.b, state: { a, b } };
}

export function solveJugPuzzle(parameters: JugParameters): JugAction[] | null {
  const start: JugState = { a: 0, b: 0 };
  const queue: Array<{ state: JugState; path: JugAction[] }> = [{ state: start, path: [] }];
  const seen = new Set<string>([`${start.a},${start.b}`]);
  const actions: JugAction[] = ["fill_a", "pour_a_b", "empty_b", "fill_b", "pour_b_a", "empty_a"];
  while (queue.length) {
    const current = queue.shift()!;
    if (current.state.a === parameters.target) return current.path;
    if (current.path.length >= parameters.maxTurns) continue;
    for (const action of actions) {
      const result = applyJugAction(parameters, current.state, action);
      if (!result.accepted) continue;
      const key = `${result.state.a},${result.state.b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ state: result.state, path: [...current.path, action] });
    }
  }
  return null;
}

function actionLabel(action: JugAction): string {
  const labels: Record<JugAction, string> = {
    fill_a: "填满大壶",
    empty_a: "倒空大壶",
    pour_a_b: "大壶倒入小壶",
    fill_b: "填满小壶",
    empty_b: "倒空小壶",
    pour_b_a: "小壶倒入大壶",
    restart: "重开"
  };
  return labels[action];
}

export function summarizeJugTrace(trace: JugTrace, parameters: JugParameters): JugTraceSummary {
  const accepted = trace.actions.filter((action) => action.accepted && action.action !== "restart");
  const lastAttempt = trace.attempts.at(-1);
  return {
    elapsedSeconds: Math.round(trace.elapsedMs / 1000),
    actionCount: trace.actions.length,
    acceptedActions: accepted.length,
    invalidActions: trace.actions.filter((action) => !action.accepted).length,
    restarts: trace.actions.filter((action) => action.action === "restart" && action.accepted).length,
    attempts: trace.attempts.length,
    solved: lastAttempt?.solved ?? false,
    finalTurns: lastAttempt?.logicalTurns ?? 0,
    optimalTurns: solveJugPuzzle(parameters)?.length ?? 0,
    terminalReason: trace.terminalReason,
    droppedEvents: trace.droppedEvents
  };
}

export function describeJugTrace(trace: JugTrace, parameters: JugParameters): string {
  const summary = summarizeJugTrace(trace, parameters);
  const accepted = trace.actions.filter((action) => action.accepted && action.action !== "restart");
  const counts = new Map<JugAction, number>();
  for (const action of accepted) counts.set(action.action, (counts.get(action.action) ?? 0) + 1);
  const actions = [...counts.entries()].map(([action, count]) => `${actionLabel(action)} ${count}`).join("、") || "没有有效动作";
  const outcome = summary.solved
    ? `解出目标，用了 ${summary.finalTurns} 回合（最优 ${summary.optimalTurns} 回合）`
    : trace.terminalReason === "failed"
      ? `回合耗尽仍未解出`
      : `在解出前退出`;
  return `真实 Godot 窗口操作 ${summary.actionCount} 次：${actions}${summary.invalidActions ? `、无效动作 ${summary.invalidActions}` : ""}${summary.restarts ? `、重开 ${summary.restarts}` : ""}；${outcome}，总用时 ${summary.elapsedSeconds} 秒。`;
}

export function recommendJugTrace(trace: JugTrace, parameters: JugParameters): JugTraceRecommendation {
  const summary = summarizeJugTrace(trace, parameters);
  const evidenceFor: string[] = [];
  const evidenceAgainst: string[] = [];
  let positive = 0;
  let negative = 0;
  if (summary.solved) {
    positive += 4;
    evidenceFor.push(`在 ${summary.finalTurns} 回合内解出目标，最优解为 ${summary.optimalTurns} 回合`);
    if (summary.finalTurns <= summary.optimalTurns) {
      positive += 2;
      evidenceFor.push("实际解谜步数达到当前模型的最优上界");
    }
  } else if (trace.terminalReason === "failed") {
    negative += 4;
    evidenceAgainst.push(`用完 ${parameters.maxTurns} 回合仍未解出目标`);
  } else {
    negative += 3;
    evidenceAgainst.push(`在解出前退出，只完成 ${summary.finalTurns} 回合`);
  }
  if (summary.restarts > 0) {
    positive += 2;
    evidenceFor.push(`主动重开 ${summary.restarts} 次，存在继续试验意愿`);
  }
  if (summary.invalidActions === 1) evidenceAgainst.push("出现 1 次无效动作，规则理解还不够稳定");
  else if (summary.invalidActions > 1) {
    negative += 2;
    evidenceAgainst.push(`出现 ${summary.invalidActions} 次无效动作，反复选择不会改变状态的按钮`);
  }
  if (summary.droppedEvents > 0) {
    negative += 1;
    evidenceAgainst.push(`丢失 ${summary.droppedEvents} 条动作，轨迹不完整`);
  }
  const recommendedSignal = positive >= 4 && positive > negative + 1
    ? "positive"
    : negative >= 3 && negative > positive
      ? "negative"
      : "ambiguous";
  const confidence = recommendedSignal === "ambiguous" ? 0.56 : Math.min(0.86, 0.62 + Math.min(0.22, Math.abs(positive - negative) * 0.04));
  const limitations = [
    "只覆盖这一道双壶量水谜题与当前构建，不证明后续关卡、节奏或完整游戏可玩性",
    summary.attempts === 1 ? "只有 1 次尝试、1 个参与者编码，不能证明新玩家普遍理解规则" : `只有 ${summary.attempts} 次尝试，样本不足以证明普遍理解`,
    "没有口头解释记录，即使步数最优也不能自动证明玩家理解每一步为何成立"
  ];
  if (trace.driverMode !== "human") limitations.unshift("这是脚本驱动轨迹，只能校准分析器，不能作为玩家行为信号");
  return {
    version: "jug-trace-review-v1",
    recommendedSignal,
    confidence: Number(confidence.toFixed(2)),
    rationale: `${evidenceFor.slice(0, 3).join("；")}。因此建议先判为“${recommendedSignal === "positive" ? "预期信号" : recommendedSignal === "negative" ? "问题信号" : "无法判断"}”，由人确认或改判。`,
    strongestCounterargument: `${evidenceAgainst[0] ?? limitations[0]}；同时这是单次谜题采样，只能支持 real-input 级别的机制信号，不能自动证明完整玩法成立。`,
    evidenceFor,
    evidenceAgainst,
    limitations
  };
}
