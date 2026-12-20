import { randomUUID } from "node:crypto";
import type { DirectorGateway, DirectorMemory, DirectorProposal } from "../agent/director.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { dependencyDigestForState, EvidenceService, stableHash } from "./evidence.js";
import { GraphService, GraphState } from "./graph.js";
import { IterationService, ScenarioPreview } from "./iteration.js";
import { EvidenceKind } from "./schema.js";

type ExperimentRow = {
  id: string;
  project_id: string;
  scenario_id: string | null;
  name: string;
  hypothesis: string;
  target_players: string;
  positive_signal: string;
  negative_signal: string;
  ambiguous_signal: string;
  evidence_kind: EvidenceKind;
  required_participants: number;
  subject_ids_json: string;
  dependency_ids_json: string;
  status: string;
  outcome: string | null;
  scenario_revision: number | null;
  scenario_context_json: string | null;
  created_at: string;
  updated_at: string;
};

type ObservationRow = {
  id: string;
  experiment_id: string;
  participant: string;
  phase: string;
  elapsed_seconds: number | null;
  behavior: string;
  quote: string;
  signal: "positive" | "negative" | "ambiguous";
  source_kind: "manual" | "godot_window_trace";
  source_session_id: string | null;
  created_at: string;
};

export type Observation = {
  id: string;
  experimentId: string;
  participant: string;
  phase: string;
  elapsedSeconds: number | null;
  behavior: string;
  quote: string;
  signal: "positive" | "negative" | "ambiguous";
  sourceKind: "manual" | "godot_window_trace";
  sourceSessionId: string | null;
  createdAt: string;
};

export type ExperimentSummary = {
  participantCount: number;
  observationCount: number;
  positive: number;
  negative: number;
  ambiguous: number;
  keyBehaviors: string[];
  quotes: string[];
};

export type ExperimentSampleFloor = {
  requiredParticipants: number;
  distinctParticipants: number;
  met: boolean;
  remaining: number;
};

export type ExperimentPassGate = {
  canPass: boolean;
  blockers: Array<{
    code: "SAMPLE_FLOOR" | "NO_POSITIVE_SIGNAL" | "POSITIVE_NOT_DOMINANT";
    message: string;
  }>;
};

export type ExperimentRecord = {
  id: string;
  projectId: string;
  scenarioId: string | null;
  name: string;
  hypothesis: string;
  targetPlayers: string;
  positiveSignal: string;
  negativeSignal: string;
  ambiguousSignal: string;
  evidenceKind: EvidenceKind;
  requiredParticipants: number;
  scenarioRevision: number | null;
  latestScenarioRevision: number | null;
  bindingStale: boolean;
  subjectIds: string[];
  dependencyIds: string[];
  status: "planned" | "running" | "completed" | "abandoned";
  outcome: "passed" | "failed" | "inconclusive" | null;
  observations: Observation[];
  summary: ExperimentSummary;
  sampleFloor: ExperimentSampleFloor;
  passGate: ExperimentPassGate;
  createdAt: string;
  updatedAt: string;
};

function mapObservation(row: ObservationRow): Observation {
  return {
    id: row.id,
    experimentId: row.experiment_id,
    participant: row.participant,
    phase: row.phase,
    elapsedSeconds: row.elapsed_seconds === null ? null : Number(row.elapsed_seconds),
    behavior: row.behavior,
    quote: row.quote,
    signal: row.signal,
    sourceKind: row.source_kind === "godot_window_trace" ? "godot_window_trace" : "manual",
    sourceSessionId: row.source_session_id ?? null,
    createdAt: row.created_at
  };
}

function summarize(observations: Observation[]): ExperimentSummary {
  const positive = observations.filter((item) => item.signal === "positive");
  const negative = observations.filter((item) => item.signal === "negative");
  const ambiguous = observations.filter((item) => item.signal === "ambiguous");
  return {
    participantCount: new Set(observations.map((item) => item.participant.trim().toLocaleLowerCase())).size,
    observationCount: observations.length,
    positive: positive.length,
    negative: negative.length,
    ambiguous: ambiguous.length,
    keyBehaviors: [...new Set([...positive, ...negative, ...ambiguous].map((item) => item.behavior))].slice(0, 8),
    quotes: [...new Set(observations.map((item) => item.quote.trim()).filter(Boolean))].slice(0, 8)
  };
}

export class ExperimentService {
  private memoryProvider?: (projectId: string, state: GraphState) => DirectorMemory;
  private outcomeListener?: (projectId: string, experiment: ExperimentRecord) => void;

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly iterations: IterationService,
    private readonly director: DirectorGateway
  ) {}

  setMemoryProvider(provider: (projectId: string, state: GraphState) => DirectorMemory): void {
    this.memoryProvider = provider;
  }

  setOutcomeListener(listener: (projectId: string, experiment: ExperimentRecord) => void): void {
    this.outcomeListener = listener;
  }

  create(input: {
    projectId: string;
    scenarioId?: string | null;
    name: string;
    hypothesis: string;
    targetPlayers: string;
    positiveSignal: string;
    negativeSignal: string;
    ambiguousSignal: string;
    evidenceKind?: EvidenceKind;
    requiredParticipants?: number;
    subjectIds?: string[];
    dependencyIds?: string[];
  }): ExperimentRecord {
    const scenario = input.scenarioId ? this.iterations.getScenario(input.scenarioId) : null;
    const state = scenario?.state ?? this.graph.getState(input.projectId);
    const scenarioRevision = scenario?.previewRevision ?? state.project.revision;
    const scenarioContext = JSON.stringify({ revision: scenarioRevision, state });
    const defaultSubject =
      scenario?.impact.updatedNodes[0] ??
      scenario?.impact.addedNodes[0] ??
      state.nodes.find((node) => node.id === "mechanic:overheat")?.id ??
      state.nodes.find((node) => node.type === "mechanic")?.id ??
      state.nodes[0]?.id;
    if (!defaultSubject) throw new Error("Experiment requires a graph node.");
    const id = `exp_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    const evidenceKind = input.evidenceKind ?? "player_behavior";
    const minimumParticipants = evidenceKind === "player_behavior" ? 2 : 1;
    const requestedParticipants = Math.trunc(Number(input.requiredParticipants ?? minimumParticipants));
    if (!Number.isFinite(requestedParticipants) || requestedParticipants < 1) {
      throw new Error("requiredParticipants must be a positive integer.");
    }
    const requiredParticipants = Math.max(minimumParticipants, requestedParticipants);
    this.database.db
      .prepare(
        `INSERT INTO experiments(
           id,project_id,scenario_id,name,hypothesis,target_players,positive_signal,negative_signal,
           ambiguous_signal,evidence_kind,required_participants,subject_ids_json,dependency_ids_json,status,outcome,
           scenario_revision,scenario_context_json,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'running', NULL, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.projectId,
        input.scenarioId ?? null,
        input.name,
        input.hypothesis,
        input.targetPlayers,
        input.positiveSignal,
        input.negativeSignal,
        input.ambiguousSignal,
        evidenceKind,
        requiredParticipants,
        JSON.stringify(input.subjectIds?.length ? input.subjectIds : [defaultSubject]),
        JSON.stringify(input.dependencyIds ?? []),
        scenarioRevision,
        scenarioContext,
        timestamp,
        timestamp
      );
    return this.get(id);
  }

  updateDesign(
    experimentId: string,
    input: {
      name?: string;
      hypothesis?: string;
      targetPlayers?: string;
      positiveSignal?: string;
      negativeSignal?: string;
      ambiguousSignal?: string;
      evidenceKind?: EvidenceKind;
      requiredParticipants?: number;
    }
  ): ExperimentRecord {
    const experiment = this.get(experimentId);
    if (experiment.status === "completed" || experiment.status === "abandoned") {
      throw new Error("已完成或已放弃的实验不能再修改设计；请新建实验。");
    }
    if (experiment.bindingStale) {
      throw new Error("实验绑定的是旧推演修订；请为当前推演新建实验。");
    }
    if (experiment.observations.length > 0) {
      throw new Error("已经记录了观察，实验设计已锁定，防止事后修改判定标准；如需调整请新建实验。");
    }
    const allowedEvidenceKinds: EvidenceKind[] = ["player_behavior", "echo", "technical", "rights", "verifier"];
    if (input.evidenceKind !== undefined && !allowedEvidenceKinds.includes(input.evidenceKind)) {
      throw new Error(`不支持的证据类型：${String(input.evidenceKind)}`);
    }
    const text = (label: string, value: string | undefined, fallback: string, maxLength: number): string => {
      if (value === undefined) return fallback;
      if (typeof value !== "string") throw new Error(`${label}必须是文本。`);
      const trimmed = value.trim();
      if (!trimmed) throw new Error(`${label}不能为空。`);
      if (trimmed.length > maxLength) throw new Error(`${label}不能超过 ${maxLength} 个字符。`);
      return trimmed;
    };
    const name = text("实验名称", input.name, experiment.name, 120);
    const hypothesis = text("假设", input.hypothesis, experiment.hypothesis, 600);
    const targetPlayers = text("目标玩家", input.targetPlayers, experiment.targetPlayers, 300);
    const positiveSignal = text("预期行为信号", input.positiveSignal, experiment.positiveSignal, 300);
    const negativeSignal = text("负面信号", input.negativeSignal, experiment.negativeSignal, 300);
    const ambiguousSignal = text("模糊信号", input.ambiguousSignal, experiment.ambiguousSignal, 300);
    const evidenceKind = input.evidenceKind ?? experiment.evidenceKind;
    const minimumParticipants = evidenceKind === "player_behavior" ? 2 : 1;
    let requiredParticipants = experiment.requiredParticipants;
    if (input.requiredParticipants !== undefined) {
      const requested = Math.trunc(Number(input.requiredParticipants));
      if (!Number.isFinite(requested) || requested < 1) throw new Error("样本下限必须是正整数。");
      if (requested > 100) throw new Error("样本下限不能超过 100 人。");
      requiredParticipants = requested;
    }
    requiredParticipants = Math.max(minimumParticipants, requiredParticipants);
    this.database.db
      .prepare(
        `UPDATE experiments SET
           name = ?, hypothesis = ?, target_players = ?, positive_signal = ?, negative_signal = ?,
           ambiguous_signal = ?, evidence_kind = ?, required_participants = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        name,
        hypothesis,
        targetPlayers,
        positiveSignal,
        negativeSignal,
        ambiguousSignal,
        evidenceKind,
        requiredParticipants,
        nowIso(),
        experimentId
      );
    return this.get(experimentId);
  }

  get(id: string): ExperimentRecord {
    const row = this.database.db.prepare("SELECT * FROM experiments WHERE id = ?").get(id) as ExperimentRow | undefined;
    if (!row) throw new Error(`Unknown experiment: ${id}`);
    const observations = (this.database.db.prepare("SELECT * FROM observations WHERE experiment_id = ? ORDER BY created_at, rowid").all(id) as ObservationRow[]).map(mapObservation);
    const summary = summarize(observations);
    const requiredParticipants = Number(row.required_participants);
    const latestScenario = row.scenario_id ? this.iterations.getScenario(row.scenario_id) : null;
    const scenarioRevision =
      row.scenario_revision === null ? latestScenario?.previewRevision ?? null : Number(row.scenario_revision);
    const latestScenarioRevision = latestScenario?.previewRevision ?? null;
    const bindingStale =
      scenarioRevision !== null &&
      latestScenarioRevision !== null &&
      scenarioRevision !== latestScenarioRevision;
    const sampleFloor: ExperimentSampleFloor = {
      requiredParticipants,
      distinctParticipants: summary.participantCount,
      met: summary.participantCount >= requiredParticipants,
      remaining: Math.max(0, requiredParticipants - summary.participantCount)
    };
    const passBlockers: ExperimentPassGate["blockers"] = [];
    if (!sampleFloor.met) {
      passBlockers.push({
        code: "SAMPLE_FLOOR",
        message: `还差 ${sampleFloor.remaining} 名不同参与者才能通过。`
      });
    }
    if (row.evidence_kind === "player_behavior" && summary.positive === 0) {
      passBlockers.push({
        code: "NO_POSITIVE_SIGNAL",
        message: "尚未观察到预设的预期行为信号，不能把结果记为通过。"
      });
    } else if (
      row.evidence_kind === "player_behavior" &&
      summary.negative > 0 &&
      summary.positive <= summary.negative
    ) {
      passBlockers.push({
        code: "POSITIVE_NOT_DOMINANT",
        message: `预期行为 ${summary.positive} 条未多于负面信号 ${summary.negative} 条，冲突结果不能记为通过。`
      });
    }
    return {
      id: row.id,
      projectId: row.project_id,
      scenarioId: row.scenario_id,
      name: row.name,
      hypothesis: row.hypothesis,
      targetPlayers: row.target_players,
      positiveSignal: row.positive_signal,
      negativeSignal: row.negative_signal,
      ambiguousSignal: row.ambiguous_signal,
      evidenceKind: row.evidence_kind,
      requiredParticipants,
      scenarioRevision,
      latestScenarioRevision,
      bindingStale,
      subjectIds: parseJson(row.subject_ids_json, []),
      dependencyIds: parseJson(row.dependency_ids_json, []),
      status: row.status as ExperimentRecord["status"],
      outcome: row.outcome as ExperimentRecord["outcome"],
      observations,
      summary,
      sampleFloor,
      passGate: { canPass: passBlockers.length === 0, blockers: passBlockers },
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  list(projectId: string): ExperimentRecord[] {
    const rows = this.database.db.prepare("SELECT id FROM experiments WHERE project_id = ? ORDER BY created_at DESC").all(projectId) as Array<{ id: string }>;
    return rows.map((row) => this.get(row.id));
  }

  assertCapturable(experimentId: string, scenarioId: string): ExperimentRecord {
    const experiment = this.get(experimentId);
    if (experiment.scenarioId !== scenarioId) {
      throw new Error("Experiment is bound to another scenario.");
    }
    if (experiment.status === "completed" || experiment.status === "abandoned") {
      throw new Error("Completed or abandoned experiments cannot launch new capture sessions.");
    }
    if (experiment.bindingStale) {
      throw new Error(
        `Experiment is bound to scenario revision r${experiment.scenarioRevision}, but the scenario is now r${experiment.latestScenarioRevision}. Create a new experiment for the current revision.`
      );
    }
    return experiment;
  }

  addObservation(input: {
    experimentId: string;
    participant: string;
    phase: string;
    elapsedSeconds?: number | null;
    behavior: string;
    quote?: string;
    signal: "positive" | "negative" | "ambiguous";
    sourceKind?: "manual" | "godot_window_trace";
    sourceSessionId?: string | null;
  }): ExperimentRecord {
    const experiment = this.get(input.experimentId);
    if (experiment.status === "completed" || experiment.status === "abandoned") {
      throw new Error("Completed or abandoned experiments cannot accept observations.");
    }
    if (experiment.bindingStale) {
      throw new Error(
        `Experiment is bound to scenario revision r${experiment.scenarioRevision}, but the scenario is now r${experiment.latestScenarioRevision}; only historical conclusions remain. Create a new experiment for the current revision.`
      );
    }
    if (!input.participant.trim() || !input.behavior.trim()) throw new Error("Participant and behavior are required.");
    const id = `obs_${randomUUID().slice(0, 10)}`;
    this.database.db
      .prepare(
        `INSERT INTO observations(
           id,experiment_id,participant,phase,elapsed_seconds,behavior,quote,signal,source_kind,source_session_id,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        input.experimentId,
        input.participant.trim(),
        input.phase,
        input.elapsedSeconds ?? null,
        input.behavior.trim(),
        input.quote?.trim() ?? "",
        input.signal,
        input.sourceKind ?? "manual",
        input.sourceSessionId ?? null,
        nowIso()
      );
    this.database.db.prepare("UPDATE experiments SET updated_at = ? WHERE id = ?").run(nowIso(), input.experimentId);
    return this.get(input.experimentId);
  }

  decideOutcome(experimentId: string, outcome: "passed" | "failed" | "inconclusive"): ExperimentRecord {
    const result = this.database.transaction(() => this.decideOutcomeInTransaction(experimentId, outcome));
    try {
      this.outcomeListener?.(result.projectId, result);
    } catch {
      // Board triggers must never break experiment completion.
    }
    return result;
  }

  private decideOutcomeInTransaction(
    experimentId: string,
    outcome: "passed" | "failed" | "inconclusive"
  ): ExperimentRecord {
    const experiment = this.get(experimentId);
    if (experiment.status === "completed") throw new Error("Experiment already completed.");
    if (!experiment.observations.length) throw new Error("Record observations before deciding an outcome.");
    if (outcome === "passed" && !experiment.passGate.canPass) {
      throw new Error(
        `Cannot pass: ${experiment.passGate.blockers.map((blocker) => blocker.message).join(" ")} ` +
          `Record more observations or choose failed/inconclusive.`
      );
    }
    const timestamp = nowIso();
    this.database.db
      .prepare("UPDATE experiments SET status = 'completed', outcome = ?, updated_at = ? WHERE id = ?")
      .run(outcome, timestamp, experimentId);
    if (outcome !== "inconclusive") {
      const row = this.database.db.prepare("SELECT * FROM experiments WHERE id = ?").get(experimentId) as ExperimentRow;
      const context = parseJson<{ revision: number; state: GraphState } | null>(row.scenario_context_json, null);
      const state: GraphState = context?.state ?? this.graph.getState(experiment.projectId);
      const boundRevision = context?.revision ?? Number(row.scenario_revision ?? state.project.revision);
      const dependencyIds = experiment.dependencyIds.length
        ? experiment.dependencyIds
        : state.edges
            .filter((edge) => experiment.subjectIds.includes(edge.from) || experiment.subjectIds.includes(edge.to))
            .map((edge) => (experiment.subjectIds.includes(edge.from) ? edge.to : edge.from));
      const dependencyDigestOverride = dependencyDigestForState(state, experiment.subjectIds, dependencyIds);
      const evidenceId = `ev:${experiment.id}:${outcome}`;
      const sourceSessionIds = [
        ...new Set(
          experiment.observations
            .map((observation) => observation.sourceSessionId)
            .filter((value): value is string => Boolean(value))
        )
      ];
      this.evidence.attach(experiment.projectId, {
        id: evidenceId,
        scenarioId: experiment.scenarioId,
        graphRevision: boundRevision,
        kind: experiment.evidenceKind,
        status: outcome === "passed" ? "passed" : "failed",
        subjectIds: experiment.subjectIds,
        dependencyIds,
        dependencyDigestOverride,
        environmentDigest: stableHash({
          experimentId,
          scenarioId: experiment.scenarioId,
          revision: boundRevision,
          participants: experiment.summary.participantCount
        }),
        artifactUri: `foundry://experiments/${experiment.id}/${boundRevision}.json`,
        artifactSha256: stableHash({ experiment, observations: experiment.observations }),
        report: {
          summary:
            `真人观察 ${experiment.summary.observationCount} 条，来自 ${experiment.summary.participantCount} 名不同参与者；` +
            `样本门槛 ${experiment.requiredParticipants} 名（${experiment.sampleFloor.met ? "已满足" : `未满足，还差 ${experiment.sampleFloor.remaining} 名`}），` +
            `正 ${experiment.summary.positive} / 负 ${experiment.summary.negative} / 模糊 ${experiment.summary.ambiguous}。结论：${outcome}。`,
          outcome,
          summaryCounts: experiment.summary,
          sampleFloor: experiment.sampleFloor,
          observations: experiment.observations,
          sourceSessionIds,
          note: "真人行为摘要只能来自人工观察或已校验的真实窗口输入轨迹；AI 模拟或脚本回放不得冒充玩家证据。"
        }
      });
    }
    return this.get(experimentId);
  }

  private renderFeedbackPrompt(
    experiment: ExperimentRecord,
    observations: Array<Pick<Observation, "signal" | "behavior" | "quote">>
  ): string {
    const scenario = experiment.scenarioId ? this.iterations.getScenario(experiment.scenarioId) : null;
    const state = scenario?.state ?? this.graph.getState(experiment.projectId);
    const subjectTitles = experiment.subjectIds
      .map((id) => state.nodes.find((node) => node.id === id)?.title)
      .filter(Boolean)
      .join("、");
    const negatives = observations.filter((item) => item.signal === "negative");
    const ambiguous = observations.filter((item) => item.signal === "ambiguous");
    const positives = observations.filter((item) => item.signal === "positive");
    const issueText = [...negatives, ...ambiguous]
      .map((item) => `${item.behavior}${item.quote ? `；玩家说“${item.quote}”` : ""}`)
      .join("。");
    let direction = "请保留有效部分，只改最影响玩家行为的一个问题。";
    if (/没懂|看不懂|不清楚|太隐蔽|不知道/.test(issueText)) {
      direction = "反馈指出玩家看不懂或看不清。请改成更明显的危险预警和停手降温，不增加新按钮。";
    } else if (/固定最优|无脑|总是|只会|每次都|满了就|没什么好想|固定循环|太稳定|太像按钮/.test(issueText)) {
      direction = "反馈指出当前策略太像固定最优解。请改成需要积攒的爆发窗口，让玩家等待更值得冒险的一刻。";
    } else if (/太慢|拖|等太久/.test(issueText)) {
      direction = "反馈指出节奏太慢。请缩短停手降温窗口，同时保留清晰预警。";
    }
    const positivesText = positives.map((item) => item.behavior).join("、");
    return `机制“${subjectTitles || "当前机制"}”的真人试玩反馈：${issueText || "没有明确负面行为，但仍有模糊观察"}。${positivesText ? `已经出现正反馈：${positivesText}。` : ""}${direction}`;
  }

  feedbackPrompt(experimentId: string): string {
    const experiment = this.get(experimentId);
    return this.renderFeedbackPrompt(experiment, experiment.observations);
  }

  async proposeNextLayerFromTrace(
    experimentId: string,
    traceObservation: { signal: Observation["signal"]; behavior: string; quote?: string }
  ): Promise<{ prompt: string; proposal: DirectorProposal; scenario: ScenarioPreview }> {
    const experiment = this.get(experimentId);
    if (!experiment.scenarioId) throw new Error("Trace feedback requires an experiment bound to a scenario.");
    if (experiment.bindingStale) {
      throw new Error("This experiment belongs to an older scenario revision; create a new experiment before generating another layer.");
    }
    const scenario = this.iterations.getScenario(experiment.scenarioId);
    if (scenario.status !== "open") throw new Error("Scenario is not open.");
    const prompt = this.renderFeedbackPrompt(experiment, [
      { signal: traceObservation.signal, behavior: traceObservation.behavior, quote: traceObservation.quote ?? "" }
    ]);
    const proposal = await this.director.propose(
      prompt,
      scenario.state,
      this.memoryProvider?.(scenario.projectId, scenario.state)
    );
    return { prompt, proposal, scenario };
  }

  async generateNextLayer(experimentId: string): Promise<{
    experiment: ExperimentRecord;
    prompt: string;
    proposal: DirectorProposal;
    scenario: ScenarioPreview;
  }> {
    const experiment = this.get(experimentId);
    if (!experiment.scenarioId) throw new Error("Feedback-to-layer requires an experiment bound to a scenario.");
    if (experiment.bindingStale) {
      throw new Error("This experiment belongs to an older scenario revision; create a new experiment before generating another layer.");
    }
    const scenario = this.iterations.getScenario(experiment.scenarioId);
    if (scenario.status !== "open") throw new Error("Scenario is not open.");
    const prompt = this.feedbackPrompt(experimentId);
    const proposal = await this.director.propose(
      prompt,
      scenario.state,
      this.memoryProvider?.(scenario.projectId, scenario.state)
    );
    const layered = this.iterations.addLayer(scenario.id, proposal);
    return { experiment: this.get(experimentId), prompt, proposal, scenario: layered };
  }
}
