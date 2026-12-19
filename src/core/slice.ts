import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService, GraphState } from "./graph.js";
import type { SliceGateContext } from "./rules.js";

export const SliceContractSchema = z.object({
  name: z.string().trim().min(1).max(120),
  representativeContentFamily: z.string().trim().min(1).max(120),
  scenarioId: z.string().trim().nullable().default(null),
  subjectIds: z.array(z.string().trim().min(1)).min(1),
  loopExposure: z.number().int().min(1).max(20),
  singleRoundReason: z.string().trim().max(300).default(""),
  targetPlatform: z.string().trim().min(1).max(80),
  targetInput: z.string().trim().min(1).max(120),
  targetResolution: z.string().trim().min(1).max(40),
  targetFps: z.number().int().min(15).max(240),
  qualityDescription: z.string().trim().min(1).max(500),
  exclusions: z.array(z.string().trim().min(1).max(120)).default([]),
  commercialOrPublic: z.boolean().default(true)
});
export type SliceContract = z.infer<typeof SliceContractSchema>;

export const CapacityInputSchema = z.object({
  mode: z.enum(["formula", "three_point"]),
  acceptedUnits: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(100),
        hours: z.number().positive().max(10000),
        passed: z.boolean()
      })
    )
    .max(30)
    .default([]),
  remainingUnits: z.number().int().min(0).max(10000),
  integrationHours: z.number().min(0).max(100000).default(0),
  bufferPercent: z.number().min(20).max(300).default(25),
  optimisticHours: z.number().positive().max(100000).nullable().default(null),
  normalHours: z.number().positive().max(100000).nullable().default(null),
  pessimisticHours: z.number().positive().max(100000).nullable().default(null),
  availableHours: z.number().positive().max(100000),
  cutPlan: z.string().trim().max(500).default("")
});
export type CapacityInput = z.infer<typeof CapacityInputSchema>;

export type CapacityForecast = {
  valid: boolean;
  blockers: string[];
  totalHours: number | null;
  unitCostHours: number | null;
  overCapacity: boolean;
  summary: string;
};

export type SliceQuality = {
  artifactUri: string;
  relativePath: string;
  sha256: string;
  registeredAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  note: string;
};

export type SliceStatus = "draft" | "frozen" | "approved";

export type VerticalSlice = {
  id: string;
  projectId: string;
  status: SliceStatus;
  graphRevision: number;
  contract: SliceContract;
  contractDigest: string;
  quality: SliceQuality | null;
  capacityInput: CapacityInput | null;
  createdAt: string;
  updatedAt: string;
  frozenAt: string | null;
  frozenEvidenceSeq: number;
  approvedAt: string | null;
  approvedBy: string | null;
};

export type SliceTechnicalCheck = {
  id: string;
  checkType: string;
  status: "passed" | "failed" | "blocked" | "not_run";
  summary: string;
  fresh: boolean;
  createdAt: string;
};

export type HookObservation = {
  id: string;
  participant: string;
  firstContact: boolean;
  understand: boolean;
  remembersMoment: boolean;
  wantsContinue: boolean;
  canDescribe: boolean;
  quote: string;
  createdAt: string;
};

export type HookSummary = {
  required: boolean;
  distinctFirstContactParticipants: number;
  verified: boolean;
  dimensions: {
    understand: { positive: number; negative: number };
    remembersMoment: { positive: number; negative: number };
    wantsContinue: { positive: number; negative: number };
    canDescribe: { positive: number; negative: number };
  };
  observations: HookObservation[];
  summary: string;
};

export type SliceState = {
  tracked: boolean;
  slice: VerticalSlice | null;
  g1Passed: boolean;
  g2Status: string;
  technicalChecks: SliceTechnicalCheck[];
  technicalVerified: boolean;
  technicalMissing: string[];
  behaviorVerified: boolean;
  behaviorSummary: string;
  echoVerified: boolean;
  echoSummary: string;
  hook: HookSummary;
  qualityApproved: boolean;
  qualityReason: string;
  capacity: CapacityForecast | null;
};

type SliceRow = {
  id: string;
  project_id: string;
  status: SliceStatus;
  graph_revision: number;
  contract_json: string;
  quality_json: string;
  capacity_json: string;
  created_at: string;
  updated_at: string;
  frozen_at: string | null;
  frozen_evidence_seq: number;
  approved_at: string | null;
  approved_by: string | null;
};

type HookRow = {
  id: string;
  participant: string;
  first_contact: number;
  understand: number;
  remembers_moment: number;
  wants_continue: number;
  can_describe: number;
  quote: string;
  created_at: string;
};

const REQUIRED_TECHNICAL_CHECKS = ["platform_input", "performance"];

function hashFile(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function activeSubjectIds(state: GraphState): string[] {
  const preferred = state.nodes
    .filter((node) => ["mechanic", "loop", "pillar", "promise"].includes(node.type) && node.status === "active")
    .map((node) => node.id);
  const ids = [...new Set(preferred)].slice(0, 4);
  if (!ids.length) throw new Error("G2 切片需要至少一个有效意图节点作为证据绑定对象。");
  return ids;
}

export function defaultSliceContract(state: GraphState): SliceContract {
  const mechanic = state.nodes.find((node) => node.type === "mechanic" && node.status === "active");
  const loop = state.nodes.find((node) => node.type === "loop" && node.status === "active");
  const pillar = state.nodes.find((node) => node.type === "pillar" && node.status === "active");
  const simulationKind = String((mechanic?.data.simulation as { kind?: unknown } | undefined)?.kind ?? "");
  const allText = JSON.stringify(state.nodes).toLowerCase();
  const targetInput =
    simulationKind === "pulse_timing" || /pulse|节拍/.test(allText)
      ? "Space / Enter / Esc"
      : simulationKind === "jug_puzzle" || /jug|量水/.test(allText)
        ? "Keyboard 1–6 / Enter / Esc"
        : simulationKind === "heat_loop" || /heat|过热/.test(allText)
          ? "Space / S / R / Enter / Esc"
          : "Keyboard";
  const observable = pillar?.data.observableSignal;
  return SliceContractSchema.parse({
    name: `${state.project.name} · 垂直切片`,
    representativeContentFamily: loop?.title || mechanic?.title || "核心玩法循环",
    scenarioId: null,
    subjectIds: activeSubjectIds(state),
    loopExposure: 2,
    singleRoundReason: "",
    targetPlatform: "Windows 10/11",
    targetInput,
    targetResolution: "1280×720",
    targetFps: 60,
    qualityDescription: pillar
      ? `达到“${pillar.title}”：${typeof observable === "string" && observable ? observable : "玩家无需提示即可理解并出现预设行为"}`
      : "达到预先约定的最终品质样例，保持创作脊柱差异点。",
    exclusions: ["完整外围菜单", "多平台", "联网", "商店页与营销站"],
    commercialOrPublic: true
  });
}

function computeHook(observations: HookObservation[], required: boolean): HookSummary {
  const firstContact = observations.filter((item) => item.firstContact);
  const distinct = new Set(firstContact.map((item) => item.participant.trim().toLowerCase())).size;
  const count = (key: "understand" | "remembersMoment" | "wantsContinue" | "canDescribe") => ({
    positive: firstContact.filter((item) => item[key]).length,
    negative: firstContact.filter((item) => !item[key]).length
  });
  const dimensions = {
    understand: count("understand"),
    remembersMoment: count("remembersMoment"),
    wantsContinue: count("wantsContinue"),
    canDescribe: count("canDescribe")
  };
  const allDimensions =
    Object.values(dimensions).every((item) => item.positive >= 2 && item.positive > item.negative) &&
    Object.values(dimensions).every((item) => item.positive + item.negative === firstContact.length);
  const verified = firstContact.length > 0 && distinct >= 3 && allDimensions;
  const summary = !required
    ? "非商业／非公开传播项目不强制真实展示钩子验证。"
    : distinct === 0
      ? "尚未记录首次接触目标玩家对真实切片的反馈。"
      : verified
        ? `${distinct} 名首次接触参与者在理解、记忆、继续与转述四个维度均达到多数正向。`
        : `当前 ${distinct} 名首次接触参与者尚未全部达到门槛：至少 3 名不同参与者，且四个维度各有至少 2 个正向并严格多于负向。`;
  return {
    required,
    distinctFirstContactParticipants: distinct,
    verified,
    dimensions,
    observations,
    summary
  };
}

export function computeCapacityForecast(input: CapacityInput): CapacityForecast {
  const blockers: string[] = [];
  if (input.mode === "formula") {
    const accepted = input.acceptedUnits.filter((unit) => unit.passed && unit.hours > 0);
    if (input.remainingUnits < 3) {
      blockers.push("单位成本公式只适用于至少 3 个复杂度相近的剩余单位；否则改用三档区间。");
    }
    if (!accepted.length) {
      blockers.push("至少需要 1 个已进入游戏并通过验收的实际产出工时，不能用预估工时伪装已验证成本。");
    }
    if (input.bufferPercent < 20) blockers.push("缓冲不得低于 20%。");
    if (blockers.length) {
      return {
        valid: false,
        blockers,
        totalHours: null,
        unitCostHours: accepted.length
          ? accepted.reduce((sum, unit) => sum + unit.hours, 0) / accepted.length
          : null,
        overCapacity: false,
        summary: blockers.join(" ")
      };
    }
    const unitCost = accepted.reduce((sum, unit) => sum + unit.hours, 0) / accepted.length;
    const base = input.remainingUnits * unitCost + input.integrationHours;
    const total = base * (1 + input.bufferPercent / 100);
    const overCapacity = total > input.availableHours;
    return {
      valid: true,
      blockers: [],
      totalHours: total,
      unitCostHours: unitCost,
      overCapacity,
      summary: `${input.remainingUnits} × ${unitCost.toFixed(2)}h（已验收单位均值）+ ${input.integrationHours}h 集成，加 ${input.bufferPercent}% 缓冲 = ${total.toFixed(1)}h；可用 ${input.availableHours}h。${overCapacity ? "正常预测已超产能，先砍范围。" : "在可用产能内。"}`
    };
  }
  const estimates = [input.optimisticHours, input.normalHours, input.pessimisticHours];
  if (estimates.some((value) => value === null || value <= 0)) {
    blockers.push("三档估算必须同时填写乐观、正常、悲观工时。");
  } else if (input.optimisticHours! > input.normalHours! || input.normalHours! > input.pessimisticHours!) {
    blockers.push("三档估算必须满足乐观 ≤ 正常 ≤ 悲观。");
  }
  if (blockers.length) {
    return {
      valid: false,
      blockers,
      totalHours: input.normalHours,
      unitCostHours: null,
      overCapacity: false,
      summary: blockers.join(" ")
    };
  }
  const overCapacity = input.normalHours! > input.availableHours;
  return {
    valid: true,
    blockers: [],
    totalHours: input.normalHours,
    unitCostHours: null,
    overCapacity,
    summary: `乐观 ${input.optimisticHours}h / 正常 ${input.normalHours}h / 悲观 ${input.pessimisticHours}h；可用 ${input.availableHours}h。${overCapacity ? "正常档已超期，先砍低价值内容。" : "正常档在可用产能内。"}`
  };
}

export class SliceService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService
  ) {}

  private row(projectId: string): SliceRow | undefined {
    return this.database.db
      .prepare("SELECT * FROM vertical_slices WHERE project_id = ?")
      .get(projectId) as SliceRow | undefined;
  }

  private mapRow(row: SliceRow): VerticalSlice {
    const contract = SliceContractSchema.parse(parseJson<unknown>(row.contract_json, {}));
    const qualityRaw = parseJson<Partial<SliceQuality> | null>(row.quality_json, null);
    const quality =
      qualityRaw &&
      typeof qualityRaw.artifactUri === "string" &&
      typeof qualityRaw.sha256 === "string"
        ? {
            artifactUri: qualityRaw.artifactUri,
            relativePath: String(qualityRaw.relativePath ?? ""),
            sha256: qualityRaw.sha256,
            registeredAt: String(qualityRaw.registeredAt ?? ""),
            approvedAt: qualityRaw.approvedAt ?? null,
            approvedBy: qualityRaw.approvedBy ?? null,
            note: String(qualityRaw.note ?? "")
          }
        : null;
    const capacityRaw = parseJson<unknown>(row.capacity_json, null);
    const capacityParsed = CapacityInputSchema.safeParse(capacityRaw);
    return {
      id: row.id,
      projectId: row.project_id,
      status: row.status,
      graphRevision: Number(row.graph_revision),
      contract,
      contractDigest: stableHash(contract),
      quality,
      capacityInput: capacityParsed.success ? capacityParsed.data : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      frozenAt: row.frozen_at ?? null,
      frozenEvidenceSeq: Number(row.frozen_evidence_seq ?? 0),
      approvedAt: row.approved_at,
      approvedBy: row.approved_by
    };
  }

  private get(projectId: string): VerticalSlice {
    const row = this.row(projectId);
    if (!row) throw new Error("尚未启动 G2 垂直切片。");
    return this.mapRow(row);
  }

  private hookObservations(sliceId: string): HookObservation[] {
    const rows = this.database.db
      .prepare("SELECT * FROM slice_hook_observations WHERE slice_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(sliceId) as HookRow[];
    return rows.map((row) => ({
      id: row.id,
      participant: row.participant,
      firstContact: Boolean(row.first_contact),
      understand: Boolean(row.understand),
      remembersMoment: Boolean(row.remembers_moment),
      wantsContinue: Boolean(row.wants_continue),
      canDescribe: Boolean(row.can_describe),
      quote: row.quote,
      createdAt: row.created_at
    }));
  }

  private technicalState(projectId: string, slice: VerticalSlice): {
    checks: SliceTechnicalCheck[];
    verified: boolean;
    missing: string[];
  } {
    const fresh = new Map(this.evidence.freshness(projectId).map((item) => [item.id, item.fresh]));
    const checks = this.evidence
      .list(projectId)
      .filter((item) => {
        if (item.kind !== "technical" || item.report.category !== "slice_technical") return false;
        return item.report.sliceId === slice.id && item.report.contractDigest === slice.contractDigest;
      })
      .map((item) => ({
        id: item.id,
        checkType: String(item.report.checkType ?? "unknown"),
        status: item.status,
        summary: String(item.report.summary ?? ""),
        fresh: fresh.get(item.id) ?? false,
        createdAt: item.createdAt
      }));
    const missing: string[] = [];
    for (const checkType of REQUIRED_TECHNICAL_CHECKS) {
      const latest = checks.find((item) => item.checkType === checkType);
      if (!latest || !latest.fresh || latest.status !== "passed") missing.push(checkType);
    }
    return { checks, verified: missing.length === 0, missing };
  }

  private sliceBehaviorAndEcho(projectId: string, slice: VerticalSlice): {
    behaviorVerified: boolean;
    behaviorSummary: string;
    echoVerified: boolean;
    echoSummary: string;
  } {
    const fresh = new Map(this.evidence.freshness(projectId).map((item) => [item.id, item.fresh]));
    const rows = this.database.db
      .prepare(
        `SELECT id, kind, status FROM evidence
         WHERE project_id = ? AND rowid > ? AND kind IN ('player_behavior','echo')
         ORDER BY rowid DESC`
      )
      .all(projectId, slice.frozenEvidenceSeq) as Array<{ id: string; kind: "player_behavior" | "echo"; status: string }>;
    const valid = rows.filter((row) => row.status === "passed" && fresh.get(row.id));
    const behaviorCount = valid.filter((row) => row.kind === "player_behavior").length;
    const echoCount = valid.filter((row) => row.kind === "echo").length;
    return {
      behaviorVerified: behaviorCount > 0,
      behaviorSummary:
        behaviorCount > 0
          ? `冻结切片后已有 ${behaviorCount} 条有效通过的真人行为证据。`
          : "G1 旧证据不能替代冻结切片的真人验收；还没有冻结后的有效通过 player_behavior 证据。",
      echoVerified: echoCount > 0,
      echoSummary:
        echoCount > 0
          ? `冻结切片后已有 ${echoCount} 条有效通过的回响证据。`
          : "还没有冻结后的有效通过 echo 证据。"
    };
  }

  private qualityStatus(slice: VerticalSlice): { approved: boolean; reason: string } {
    if (!slice.quality) return { approved: false, reason: "尚未登记来自真实切片的最终品质样例。" };
    if (!slice.quality.approvedAt) return { approved: false, reason: "最终品质样例已登记，但尚未由人接受。" };
    if (!existsSync(slice.quality.artifactUri)) {
      return { approved: false, reason: "最终品质样例文件已不存在，旧的人工确认失效。" };
    }
    try {
      if (hashFile(slice.quality.artifactUri) !== slice.quality.sha256) {
        return { approved: false, reason: "最终品质样例内容已变化，旧的人工确认失效，需要重新查看并确认。" };
      }
    } catch {
      return { approved: false, reason: "无法读取最终品质样例，旧的人工确认失效。" };
    }
    return { approved: true, reason: "最终品质样例摘要与人工确认一致。" };
  }

  gateContext(projectId: string): SliceGateContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) {
      return {
        tracked: false,
        started: false,
        contractFrozen: false,
        technicalVerified: false,
        technicalMissing: [],
        behaviorVerified: false,
        behaviorSummary: "",
        echoVerified: false,
        echoSummary: "",
        hookRequired: false,
        hookVerified: false,
        hookSummary: "",
        qualityApproved: false,
        qualityReason: "",
        capacityReady: false,
        capacityOver: false,
        capacityReason: ""
      };
    }
    const row = this.row(projectId);
    if (!row) {
      return {
        tracked: true,
        started: false,
        contractFrozen: false,
        technicalVerified: false,
        technicalMissing: [...REQUIRED_TECHNICAL_CHECKS],
        behaviorVerified: false,
        behaviorSummary: "",
        echoVerified: false,
        echoSummary: "",
        hookRequired: true,
        hookVerified: false,
        hookSummary: "",
        qualityApproved: false,
        qualityReason: "",
        capacityReady: false,
        capacityOver: false,
        capacityReason: ""
      };
    }
    const slice = this.mapRow(row);
    const tech = this.technicalState(projectId, slice);
    const behavior = this.sliceBehaviorAndEcho(projectId, slice);
    const hook = computeHook(this.hookObservations(slice.id), slice.contract.commercialOrPublic);
    const quality = this.qualityStatus(slice);
    const forecast = slice.capacityInput ? computeCapacityForecast(slice.capacityInput) : null;
    return {
      tracked: true,
      started: true,
      contractFrozen: slice.status !== "draft",
      technicalVerified: tech.verified,
      technicalMissing: tech.missing,
      behaviorVerified: behavior.behaviorVerified,
      behaviorSummary: behavior.behaviorSummary,
      echoVerified: behavior.echoVerified,
      echoSummary: behavior.echoSummary,
      hookRequired: slice.contract.commercialOrPublic,
      hookVerified: hook.verified,
      hookSummary: hook.summary,
      qualityApproved: quality.approved,
      qualityReason: quality.reason,
      capacityReady: Boolean(forecast?.valid),
      capacityOver: Boolean(forecast?.overCapacity),
      capacityReason: forecast?.summary ?? "尚未保存产能预测。"
    };
  }

  stateFor(projectId: string): SliceState {
    const row = this.row(projectId);
    const gates = this.evidence.gates(projectId);
    if (!row) {
      const hook = computeHook([], true);
      return {
        tracked: !this.graph.getProject(projectId).isSample,
        slice: null,
        g1Passed: gates.find((gate) => gate.gate === "G1")?.status === "passed",
        g2Status: gates.find((gate) => gate.gate === "G2")?.status ?? "blocked",
        technicalChecks: [],
        technicalVerified: false,
        technicalMissing: [...REQUIRED_TECHNICAL_CHECKS],
        behaviorVerified: false,
        behaviorSummary: "",
        echoVerified: false,
        echoSummary: "",
        hook,
        qualityApproved: false,
        qualityReason: "尚未登记最终品质样例。",
        capacity: null
      };
    }
    const slice = this.mapRow(row);
    const tech = this.technicalState(projectId, slice);
    const behavior = this.sliceBehaviorAndEcho(projectId, slice);
    const hook = computeHook(this.hookObservations(slice.id), slice.contract.commercialOrPublic);
    const quality = this.qualityStatus(slice);
    return {
      tracked: !this.graph.getProject(projectId).isSample,
      slice,
      g1Passed: gates.find((gate) => gate.gate === "G1")?.status === "passed",
      g2Status: gates.find((gate) => gate.gate === "G2")?.status ?? "blocked",
      technicalChecks: tech.checks,
      technicalVerified: tech.verified,
      technicalMissing: tech.missing,
      behaviorVerified: behavior.behaviorVerified,
      behaviorSummary: behavior.behaviorSummary,
      echoVerified: behavior.echoVerified,
      echoSummary: behavior.echoSummary,
      hook,
      qualityApproved: quality.approved,
      qualityReason: quality.reason,
      capacity: slice.capacityInput ? computeCapacityForecast(slice.capacityInput) : null
    };
  }

  startG2(projectId: string): SliceState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，请在用户项目中启动 G2。");
    if (project.stage === "G2" || project.stage === "G3") return this.stateFor(projectId);
    const g1 = this.evidence.gates(projectId).find((gate) => gate.gate === "G1");
    if (project.stage !== "G1" || g1?.status !== "passed") {
      const blockers = g1?.blockers.map((item) => item.title).join("、") || "项目尚未进入 G1";
      throw new Error(`G1 尚未通过，不能启动 G2：${blockers}。`);
    }
    const state = this.graph.getState(projectId);
    if (this.row(projectId)) {
      const timestamp = nowIso();
      this.database.db
        .prepare("UPDATE projects SET stage = 'G2', updated_at = ? WHERE id = ?")
        .run(timestamp, projectId);
      return this.stateFor(projectId);
    }
    const id = `slice_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    const contract = defaultSliceContract(state);
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO vertical_slices(
             id,project_id,status,graph_revision,contract_json,quality_json,capacity_json,created_at,updated_at
           ) VALUES (?,?,'draft',?,?,?,?,?,?)`
        )
        .run(id, projectId, state.project.revision, JSON.stringify(contract), "{}", "{}", timestamp, timestamp);
      this.database.db.prepare("UPDATE projects SET stage = 'G2', updated_at = ? WHERE id = ?").run(timestamp, projectId);
      this.graph.appendAudit(projectId, state.project.revision, "Director AI", "slice.start_g2", id, contract, timestamp);
    });
    return this.stateFor(projectId);
  }

  updateContract(projectId: string, input: unknown): SliceState {
    const slice = this.get(projectId);
    if (slice.status !== "draft") throw new Error("切片合同已冻结；修改合同会使已有证据与批准失效，当前首版不允许原地改冻结合同。");
    const contract = SliceContractSchema.parse(input);
    const state = this.graph.getState(projectId);
    const validIds = new Set(state.nodes.filter((node) => node.status === "active").map((node) => node.id));
    if (contract.subjectIds.some((id) => !validIds.has(id))) throw new Error("切片合同引用了不存在的有效意图节点。");
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE vertical_slices SET contract_json = ?, graph_revision = ?, updated_at = ? WHERE project_id = ?")
        .run(JSON.stringify(contract), state.project.revision, timestamp, projectId);
      this.graph.appendAudit(projectId, state.project.revision, "Director AI", "slice.update_contract", slice.id, contract, timestamp);
    });
    return this.stateFor(projectId);
  }

  freezeContract(projectId: string): SliceState {
    const slice = this.get(projectId);
    if (slice.status !== "draft") return this.stateFor(projectId);
    if (slice.contract.loopExposure < 2 && !slice.contract.singleRoundReason.trim()) {
      throw new Error("G2 默认至少覆盖两轮核心循环；只做单轮必须写明为什么一次成型即可承担核心风险。");
    }
    if (!slice.contract.qualityDescription.trim()) throw new Error("冻结前必须写明最终品质样例要验证什么。");
    const state = this.graph.getState(projectId);
    const timestamp = nowIso();
    const cutoff = this.database.db
      .prepare("SELECT COALESCE(MAX(rowid), 0) AS seq FROM evidence WHERE project_id = ?")
      .get(projectId) as { seq: number };
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `UPDATE vertical_slices
           SET status = 'frozen', graph_revision = ?, frozen_at = ?, frozen_evidence_seq = ?, updated_at = ?
           WHERE project_id = ?`
        )
        .run(state.project.revision, timestamp, Number(cutoff.seq), timestamp, projectId);
      this.graph.appendAudit(
        projectId,
        state.project.revision,
        "Director AI",
        "slice.freeze_contract",
        slice.id,
        { contractDigest: slice.contractDigest },
        timestamp
      );
    });
    return this.stateFor(projectId);
  }

  recordTechnicalCheck(
    projectId: string,
    input: { checkType: "platform_input" | "performance" | "save_state"; status: "passed" | "failed"; summary: string; metrics?: Record<string, unknown> }
  ): SliceState {
    const slice = this.get(projectId);
    if (slice.status === "draft") throw new Error("先冻结切片合同，再记录技术检查。");
    const summary = input.summary.trim();
    if (!summary) throw new Error("技术检查必须写明可核对的观察结果。");
    const state = this.graph.getState(projectId);
    const dependencyIds = state.edges
      .filter((edge) => slice.contract.subjectIds.includes(edge.from) || slice.contract.subjectIds.includes(edge.to))
      .map((edge) => (slice.contract.subjectIds.includes(edge.from) ? edge.to : edge.from));
    const evidenceId = `ev:slice:${slice.id}:${input.checkType}:${randomUUID().slice(0, 8)}`;
    const timestamp = nowIso();
    this.evidence.attach(projectId, {
      id: evidenceId,
      graphRevision: state.project.revision,
      kind: "technical",
      status: input.status,
      subjectIds: slice.contract.subjectIds,
      dependencyIds: [...new Set(dependencyIds)],
      environmentDigest: stableHash({
        sliceId: slice.id,
        contractDigest: slice.contractDigest,
        targetPlatform: slice.contract.targetPlatform,
        targetResolution: slice.contract.targetResolution,
        targetFps: slice.contract.targetFps
      }),
      artifactUri: `foundry://slices/${slice.id}/technical/${input.checkType}.json`,
      artifactSha256: stableHash({ input, sliceId: slice.id, contractDigest: slice.contractDigest }),
      report: {
        category: "slice_technical",
        sliceId: slice.id,
        contractDigest: slice.contractDigest,
        checkType: input.checkType,
        summary,
        metrics: input.metrics ?? {},
        target: {
          platform: slice.contract.targetPlatform,
          input: slice.contract.targetInput,
          resolution: slice.contract.targetResolution,
          fps: slice.contract.targetFps
        }
      }
    });
    this.database.db.prepare("UPDATE vertical_slices SET updated_at = ? WHERE project_id = ?").run(timestamp, projectId);
    this.graph.appendAudit(
      projectId,
      state.project.revision,
      "Verifier AI",
      "slice.technical_check",
      evidenceId,
      { checkType: input.checkType, status: input.status, summary },
      timestamp
    );
    return this.stateFor(projectId);
  }

  recordHookObservation(
    projectId: string,
    input: {
      participant: string;
      firstContact: boolean;
      understand: boolean;
      remembersMoment: boolean;
      wantsContinue: boolean;
      canDescribe: boolean;
      quote?: string;
    }
  ): SliceState {
    const slice = this.get(projectId);
    if (slice.status === "draft") throw new Error("先冻结切片合同，再记录展示钩子观察。");
    if (!input.participant.trim()) throw new Error("参与者标识不能为空。");
    const id = `hook_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO slice_hook_observations(
           id,slice_id,participant,first_contact,understand,remembers_moment,wants_continue,can_describe,quote,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        slice.id,
        input.participant.trim(),
        input.firstContact ? 1 : 0,
        input.understand ? 1 : 0,
        input.remembersMoment ? 1 : 0,
        input.wantsContinue ? 1 : 0,
        input.canDescribe ? 1 : 0,
        input.quote?.trim() ?? "",
        timestamp
      );
    this.database.db.prepare("UPDATE vertical_slices SET updated_at = ? WHERE project_id = ?").run(timestamp, projectId);
    this.graph.appendAudit(
      projectId,
      this.graph.getProject(projectId).revision,
      "Director AI",
      "slice.hook_observation",
      id,
      { participant: input.participant.trim(), firstContact: input.firstContact },
      timestamp
    );
    return this.stateFor(projectId);
  }

  saveCapacity(projectId: string, input: unknown): SliceState {
    const slice = this.get(projectId);
    if (slice.status === "draft") throw new Error("先冻结切片合同，再保存产能预测。");
    const parsed = CapacityInputSchema.parse(input);
    const forecast = computeCapacityForecast(parsed);
    if (!forecast.valid) throw new Error(`产能预测无效：${forecast.blockers.join(" ")}`);
    const timestamp = nowIso();
    this.database.db
      .prepare("UPDATE vertical_slices SET capacity_json = ?, updated_at = ? WHERE project_id = ?")
      .run(JSON.stringify(parsed), timestamp, projectId);
    this.graph.appendAudit(
      projectId,
      this.graph.getProject(projectId).revision,
      "Director AI",
      "slice.capacity",
      slice.id,
      { input: parsed, forecast },
      timestamp
    );
    return this.stateFor(projectId);
  }

  registerQualitySample(projectId: string, relativePath: string): SliceState {
    const slice = this.get(projectId);
    if (slice.status === "draft") throw new Error("先冻结切片合同，再登记最终品质样例。");
    const project = this.graph.getProject(projectId);
    if (!project.workspacePath) throw new Error("项目尚未配置工作目录。");
    const root = path.resolve(project.workspacePath);
    const resolved = path.resolve(root, relativePath.trim());
    const relative = path.relative(root, resolved);
    if (!relativePath.trim() || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("最终品质样例必须是当前项目工作目录内的文件。");
    }
    if (!existsSync(resolved) || !statSync(resolved).isFile()) throw new Error(`品质样例文件不存在：${resolved}`);
    const quality: SliceQuality = {
      artifactUri: resolved,
      relativePath: relative.replaceAll("\\", "/"),
      sha256: hashFile(resolved),
      registeredAt: nowIso(),
      approvedAt: null,
      approvedBy: null,
      note: ""
    };
    this.database.db
      .prepare("UPDATE vertical_slices SET quality_json = ?, updated_at = ? WHERE project_id = ?")
      .run(JSON.stringify(quality), quality.registeredAt, projectId);
    this.graph.appendAudit(
      projectId,
      project.revision,
      "Worker AI via Slice Room",
      "slice.quality.register",
      quality.relativePath,
      { sha256: quality.sha256 },
      quality.registeredAt
    );
    return this.stateFor(projectId);
  }

  approveQuality(projectId: string, approved: boolean, note = ""): SliceState {
    const slice = this.get(projectId);
    if (slice.status === "draft") throw new Error("先冻结切片合同。");
    if (!slice.quality) throw new Error("先登记最终品质样例，再做人工作出接受或退回。");
    const quality = this.qualityStatus(slice);
    if (approved && (!existsSync(slice.quality.artifactUri) || hashFile(slice.quality.artifactUri) !== slice.quality.sha256)) {
      throw new Error(quality.reason || "品质样例摘要不一致。");
    }
    const now = nowIso();
    const next: SliceQuality = {
      ...slice.quality,
      approvedAt: approved ? now : null,
      approvedBy: approved ? "User" : null,
      note: note.trim()
    };
    this.database.db
      .prepare("UPDATE vertical_slices SET quality_json = ?, updated_at = ? WHERE project_id = ?")
      .run(JSON.stringify(next), now, projectId);
    this.graph.appendAudit(
      projectId,
      this.graph.getProject(projectId).revision,
      "User via Slice Room",
      approved ? "slice.quality.approve" : "slice.quality.reject",
      slice.id,
      { note: note.trim(), sha256: slice.quality.sha256 },
      now
    );
    return this.stateFor(projectId);
  }

  advanceToG3(projectId: string): SliceState {
    const slice = this.get(projectId);
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    if (project.stage !== "G2") throw new Error("只有处于 G2 的项目可以放行到 G3。");
    const g2 = this.evidence.gates(projectId).find((gate) => gate.gate === "G2");
    if (g2?.status !== "passed") {
      throw new Error(`G2 尚未通过：${g2?.blockers.map((item) => item.title).join("、") || "未知阻塞"}。`);
    }
    const now = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE vertical_slices SET status = 'approved', approved_at = ?, approved_by = 'User', updated_at = ? WHERE project_id = ?")
        .run(now, now, projectId);
      this.database.db.prepare("UPDATE projects SET stage = 'G3', updated_at = ? WHERE id = ?").run(now, projectId);
      this.graph.appendAudit(
        projectId,
        project.revision,
        "User via Slice Room",
        "gate.g2.advance",
        slice.id,
        { contractDigest: slice.contractDigest, qualitySha256: slice.quality?.sha256 ?? null },
        now
      );
    });
    return this.stateFor(projectId);
  }
}
