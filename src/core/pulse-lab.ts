import { z } from "zod";
import { ScenarioPreview } from "./iteration.js";
import { LabReviewRecord, LabSessionRecord } from "./lab-kernel.js";

export const PulseSimulationSchema = z
  .object({
    kind: z.literal("pulse_timing"),
    periodMs: z.number().int().min(400).max(3000),
    targetWidth: z.number().int().min(5).max(80),
    requiredHits: z.number().int().min(2).max(8),
    motionPattern: z.enum(["linear", "static"]).default("linear")
  })
  .strict();

export type PulseParameters = z.infer<typeof PulseSimulationSchema>;

export const PulseTraceSchema = z
  .object({
    schemaVersion: z.literal(1),
    labKind: z.literal("pulse_timing"),
    sessionId: z.string().min(1),
    experimentId: z.string().nullable(),
    scenarioId: z.string().min(1),
    previewRevision: z.number().int().positive(),
    variant: z.string(),
    engineVersion: z.string().min(1),
    buildDigest: z.string().min(8),
    driverMode: z.enum(["human", "scripted"]),
    elapsedMs: z.number().nonnegative(),
    terminalReason: z.enum(["completed", "exited", "failed"]),
    requiredHits: z.number().int().positive(),
    hits: z.number().int().nonnegative(),
    misses: z.number().int().nonnegative(),
    strikes: z.number().int().nonnegative(),
    droppedEvents: z.number().int().nonnegative(),
    actions: z.array(
      z.object({
        action: z.enum(["strike", "restart"]),
        elapsedMs: z.number().nonnegative(),
        hit: z.boolean().optional(),
        withinWindow: z.boolean().optional(),
        phase: z.number().optional(),
        finished: z.boolean().optional()
      })
    )
  })
  .strict();

export type PulseTrace = z.infer<typeof PulseTraceSchema>;

export type PulseTraceSummary = {
  elapsedSeconds: number;
  actionCount: number;
  strikes: number;
  hits: number;
  misses: number;
  hitRate: number;
  requiredHits: number;
  completed: boolean;
  terminalReason: string;
};

export type PulseSessionRecord = LabSessionRecord & {
  summary: PulseTraceSummary | null;
  review: LabReviewRecord<PulseTraceSummary> | null;
};

export function parametersFromPulseScenario(scenario: ScenarioPreview): PulseParameters {
  const mechanic = scenario.state.nodes.find(
    (node) =>
      node.type === "mechanic" &&
      (node.data.simulation as Record<string, unknown> | undefined)?.kind === "pulse_timing"
  );
  if (!mechanic) throw new Error("Scenario has no active pulse_timing mechanic.");
  return PulseSimulationSchema.parse(mechanic.data.simulation);
}

export function variantFromPulseScenario(scenario: ScenarioPreview): string {
  const mechanic = scenario.state.nodes.find(
    (node) =>
      node.type === "mechanic" &&
      (node.data.simulation as Record<string, unknown> | undefined)?.kind === "pulse_timing"
  );
  return String(mechanic?.data.variant ?? "pulse_reference");
}

export function summarizePulseTrace(trace: PulseTrace): PulseTraceSummary {
  return {
    elapsedSeconds: Number((trace.elapsedMs / 1000).toFixed(1)),
    actionCount: trace.actions.length,
    strikes: trace.strikes,
    hits: trace.hits,
    misses: trace.misses,
    hitRate: trace.strikes ? Number((trace.hits / trace.strikes).toFixed(2)) : 0,
    requiredHits: trace.requiredHits,
    completed: trace.terminalReason === "completed" && trace.hits >= trace.requiredHits,
    terminalReason: trace.terminalReason
  };
}

export function describePulseTrace(trace: PulseTrace): string {
  if (trace.terminalReason === "completed") {
    return `完成节拍目标，命中 ${trace.hits}/${trace.requiredHits}，共敲击 ${trace.strikes} 次，失误 ${trace.misses} 次。`;
  }
  if (trace.strikes === 0) return "没有敲击就退出，未形成时机判断。";
  return `未完成节拍目标即退出：命中 ${trace.hits}/${trace.requiredHits}，失误 ${trace.misses} 次。`;
}

export function recommendPulseTrace(
  trace: PulseTrace,
  parameters: PulseParameters
): {
  version: string;
  recommendedSignal: "positive" | "negative" | "ambiguous";
  confidence: number;
  rationale: string;
  evidenceFor: string[];
  strongestCounterargument: string;
  limitations: string[];
} {
  const completed = trace.terminalReason === "completed" && trace.hits >= trace.requiredHits;
  const accuracy = trace.strikes ? trace.hits / trace.strikes : 0;
  const evidenceFor: string[] = [];
  if (completed) evidenceFor.push(`在 ${parameters.requiredHits} 次目标内完成，命中 ${trace.hits} 次`);
  if (trace.misses > 0) evidenceFor.push(`出现 ${trace.misses} 次时机失误`);
  if (trace.strikes > parameters.requiredHits) {
    evidenceFor.push(`实际敲击 ${trace.strikes} 次，说明存在试探或连敲`);
  }
  const recommendedSignal = !completed
    ? "negative"
    : accuracy < 0.5
      ? "ambiguous"
      : "positive";
  return {
    version: "pulse-review-v1",
    recommendedSignal,
    confidence: completed ? (accuracy >= 0.75 ? 0.78 : 0.62) : 0.7,
    rationale: completed
      ? `真实窗口轨迹完成目标，命中率 ${Math.round(accuracy * 100)}%。`
      : `轨迹以 ${trace.terminalReason} 结束，未达到 ${parameters.requiredHits} 次命中。`,
    evidenceFor: evidenceFor.length ? evidenceFor : ["记录到一次未完成目标的真实窗口会话"],
    strongestCounterargument: "单次会话可能受初次熟悉、帧率或偶发手误影响，不能单独证明长期节奏质量。",
    limitations: [
      "轨迹只描述敲击时机与命中情况，不证明玩家觉得紧张或公平。",
      "是否在观察时机还是机械连敲，仍需要真人信号判断。"
    ]
  };
}
