import { randomUUID } from "node:crypto";
import { MechanismRegistry } from "../agent/mechanism-adapters.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { dependencyDigestForState, EvidenceService, stableHash } from "./evidence.js";
import { ExperimentService } from "./experiment.js";
import { GraphService, RevisionConflictError } from "./graph.js";
import { IterationService } from "./iteration.js";
import { LabRegistry, LabSessionView } from "./lab-registry.js";
import type { LabScreenshots } from "./lab-kernel.js";
import { MechanismSearchService, SearchSurvivor } from "./mechanism-search.js";
import type { DirectorProposal } from "../agent/director.js";

type TournamentRow = {
  id: string;
  project_id: string;
  mechanism_kind: string;
  base_revision: number;
  required_samples: number;
  max_samples: number;
  order_seed: number;
  practice_required: number;
  reorder_count: number;
  selected_entrant_id: string | null;
  decision_status: string;
  promotion_status: string;
  promoted_revision: number | null;
  promoted_at: string | null;
  rolled_back_at: string | null;
  comparison_status: string;
  compared_at: string | null;
  created_at: string;
  updated_at: string;
};

type EntrantRow = {
  id: string;
  tournament_id: string;
  candidate_id: string;
  label: string;
  summary: string;
  simulation_json: string;
  scenario_id: string;
  experiment_id: string;
  proposal_json: string;
  blind_code: string;
  created_at: string;
};

type DecisionCardRow = {
  id: string;
  project_id: string;
  tournament_id: string | null;
  gate: string;
  question: string;
  recommendation: string;
  confidence: number;
  strongest_counterargument: string;
  stronger_alternative: string | null;
  evidence_ids_json: string;
  worst_case: string;
  reversible: number;
  options_json: string;
  status: string;
  response: string | null;
  created_at: string;
  answered_at: string | null;
};

type TrialRow = {
  id: string;
  tournament_id: string;
  entrant_id: string;
  round_index: number;
  order_index: number;
  session_id: string | null;
  launched_at: string | null;
  is_practice: number;
  fatigue: string | null;
  familiarity: string | null;
  created_at: string;
};

export type TournamentObservedSession = {
  sessionId: string;
  participant: string;
  participantIndex: number;
  roundIndex: number;
  orderIndex: number;
  elapsedSeconds: number | null;
  fatigue: "fresh" | "neutral" | "fatigued" | null;
  familiarity: "new" | "familiar" | "fluent" | null;
  screenshots: LabScreenshots;
  traceSha256: string | null;
  engineVersion: string;
  signal: "positive" | "negative" | "ambiguous";
  signature: string;
  summaryCards: Array<{ label: string; value: string }>;
  timeline: string[];
  observationId: string;
};

export type TournamentEntrant = {
  id: string;
  candidateId: string;
  label: string;
  summary: string;
  simulation: Record<string, unknown>;
  scenarioId: string;
  experimentId: string;
  proposal: DirectorProposal;
  blindCode: string;
  observed: TournamentObservedSession[];
  createdAt: string;
};

export type TournamentDecisionCard = {
  id: string;
  tournamentId: string | null;
  question: string;
  recommendation: string;
  confidence: number;
  strongestCounterargument: string;
  evidenceIds: string[];
  worstCase: string;
  reversible: boolean;
  options: Array<{ id: string; label: string; tradeoff: string }>;
  status: "open" | "answered";
  response: string | null;
  createdAt: string;
  answeredAt: string | null;
};

export type TournamentTrial = {
  id: string;
  entrantId: string;
  roundIndex: number;
  orderIndex: number;
  participant: string;
  sessionId: string | null;
  launchedAt: string | null;
  status: "locked" | "ready" | "in_progress" | "completed";
  traceCaptured: boolean;
  isPractice: boolean;
  fatigue: "fresh" | "neutral" | "fatigued" | null;
  familiarity: "new" | "familiar" | "fluent" | null;
  createdAt: string;
};

export type TournamentOrderEffect = {
  status: "insufficient" | "no_detected_effect" | "mixed" | "suspected_late_advantage";
  summary: string;
  byEntrant: Array<{
    entrantId: string;
    earlyOrder: number;
    laterOrder: number;
    earlySignalScore: number;
    laterSignalScore: number;
    earlyElapsedSeconds: number | null;
    laterElapsedSeconds: number | null;
    earlyFatigue: "fresh" | "neutral" | "fatigued" | null;
    laterFatigue: "fresh" | "neutral" | "fatigued" | null;
    earlyFamiliarity: "new" | "familiar" | "fluent" | null;
    laterFamiliarity: "new" | "familiar" | "fluent" | null;
    improvedWhenLate: boolean | null;
  }>;
};

export type TournamentRecord = {
  id: string;
  projectId: string;
  mechanismKind: string;
  baseRevision: number;
  requiredSamples: number;
  maxSamples: number;
  orderSeed: number;
  practiceRequired: boolean;
  reorderCount: number;
  selectedEntrantId: string | null;
  decisionStatus: "pending" | "selected" | "discarded";
  promotionStatus: "not_promoted" | "promoted" | "rolled_back";
  promotedRevision: number | null;
  promotedAt: string | null;
  rolledBackAt: string | null;
  comparisonStatus:
    | "not_compared"
    | "needs_more_traces"
    | "sampling_transient"
    | "converged"
    | "divergent"
    | "unstable_no_decision"
    | "order_effect_suspected";
  comparedAt: string | null;
  entrants: TournamentEntrant[];
  trials: TournamentTrial[];
  orderEffect: TournamentOrderEffect;
  decisionCards: TournamentDecisionCard[];
  createdAt: string;
  updatedAt: string;
};

export type PlayerTrialView =
  | { done: true }
  | {
      done: false;
      trialId: string;
      blindCode: string;
      stage: "practice" | "experiment";
      participant: string;
      orderIndex: number;
      status: "ready" | "in_progress";
    };

type TournamentCreateInput = {
  projectId: string;
  mechanismKind?: string | null;
  maxSurvivors?: number;
  requiredSamples?: number;
  maxSamples?: number;
  orderSeed?: number;
  practiceRequired?: boolean;
  includeSettled?: boolean;
};

function signalScore(signal: TournamentObservedSession["signal"]): number {
  return signal === "positive" ? 2 : signal === "ambiguous" ? 1 : 0;
}

function balancedOrder(entrantCount: number, roundIndex: number, seed: number): number[] {
  const offset = ((seed % entrantCount) + entrantCount) % entrantCount;
  const shift = (roundIndex + offset) % entrantCount;
  if (entrantCount === 2) return shift === 0 ? [0, 1] : [1, 0];
  return Array.from({ length: entrantCount }, (_, index) => (index + shift) % entrantCount);
}

export class TournamentService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly iterations: IterationService,
    private readonly experiments: ExperimentService,
    private readonly evidence: EvidenceService,
    private readonly labs: LabRegistry,
    private readonly mechanisms: MechanismRegistry,
    private readonly search: MechanismSearchService
  ) {}

  private tournamentRow(id: string): TournamentRow {
    const row = this.database.db
      .prepare("SELECT * FROM mechanism_tournaments WHERE id = ?")
      .get(id) as TournamentRow | undefined;
    if (!row) throw new Error(`Unknown tournament: ${id}`);
    return row;
  }

  private entrantRows(tournamentId: string): EntrantRow[] {
    return this.database.db
      .prepare("SELECT * FROM tournament_entrants WHERE tournament_id = ? ORDER BY created_at, rowid")
      .all(tournamentId) as EntrantRow[];
  }

  private cardRows(tournamentId: string): DecisionCardRow[] {
    return this.database.db
      .prepare("SELECT * FROM decision_cards WHERE tournament_id = ? ORDER BY created_at")
      .all(tournamentId) as DecisionCardRow[];
  }

  private trialRows(tournamentId: string): TrialRow[] {
    return this.database.db
      .prepare(
        "SELECT * FROM tournament_trials WHERE tournament_id = ? ORDER BY round_index, order_index"
      )
      .all(tournamentId) as TrialRow[];
  }

  private observedFor(
    entrant: EntrantRow,
    views: LabSessionView[],
    mechanismKind: string,
    maxSamples: number,
    trialBySession: Map<string, TrialRow> | null = null
  ): TournamentObservedSession[] {
    const experiment = this.experiments.get(entrant.experiment_id);
    const observed = views
      .filter((view) => {
        const session = view.session;
        return (
          view.labId === mechanismKind &&
          session.experimentId === entrant.experiment_id &&
          session.status === "captured" &&
          session.driverMode === "human" &&
          Boolean(session.observationId) &&
          (!trialBySession || trialBySession.has(String(session.id)))
        );
      })
      .flatMap((view) => {
        const observation = experiment.observations.find(
          (item) => item.sourceSessionId === view.session.id
        );
        if (!observation) return [];
        const match = /^P(\d+)$/i.exec(observation.participant);
        const trial = trialBySession?.get(String(view.session.id));
        const elapsedCard = view.summaryCards.find((card) => card.label === "用时")?.value ?? "";
        const elapsedMatch = /(\d+(?:\.\d+)?)s/.exec(elapsedCard);
        const elapsedSeconds = elapsedMatch ? Number(elapsedMatch[1]) : null;
        const stableCards = view.summaryCards.filter((card) => card.label !== "用时");
        const timeline = view.timeline.map((item) => item.label);
        return [
          {
            sessionId: view.session.id as string,
            participant: observation.participant,
            participantIndex: match ? Number(match[1]) : 999,
            roundIndex: trial ? Number(trial.round_index) : Math.max(0, (match ? Number(match[1]) : 1) - 1),
            orderIndex: trial ? Number(trial.order_index) : 0,
            elapsedSeconds,
            fatigue: (trial?.fatigue as TournamentObservedSession["fatigue"]) ?? null,
            familiarity: (trial?.familiarity as TournamentObservedSession["familiarity"]) ?? null,
            screenshots: view.session.screenshots ?? { start: null, result: null },
            traceSha256: view.session.traceSha256 ?? null,
            engineVersion: String(view.session.engineVersion ?? "unknown"),
            signal: observation.signal,
            signature: `${timeline.join(">")}::${stableCards.map((card) => `${card.label}=${card.value}`).join("|")}`,
            summaryCards: view.summaryCards,
            timeline,
            observationId: observation.id
          }
        ];
      });
    return observed
      .sort(
        (a, b) =>
          a.participantIndex - b.participantIndex ||
          String(a.sessionId).localeCompare(String(b.sessionId))
      )
      .slice(0, maxSamples);
  }

  private orderEffect(entrants: TournamentEntrant[], commonSamples: number): TournamentOrderEffect {
    const byEntrant: TournamentOrderEffect["byEntrant"] = [];
    for (const entrant of entrants) {
      const samples = entrant.observed.slice(0, commonSamples);
      if (samples.length < 2) continue;
      const early = [...samples].sort((a, b) => a.orderIndex - b.orderIndex)[0];
      const later = [...samples].sort((a, b) => b.orderIndex - a.orderIndex)[0];
      if (early.orderIndex === later.orderIndex) continue;
      const earlyScore = signalScore(early.signal);
      const laterScore = signalScore(later.signal);
      let improved: boolean | null = null;
      if (laterScore > earlyScore) improved = true;
      else if (laterScore < earlyScore) improved = false;
      else if (early.elapsedSeconds !== null && later.elapsedSeconds !== null) {
        if (later.elapsedSeconds <= early.elapsedSeconds * 0.8) improved = true;
        else if (later.elapsedSeconds >= early.elapsedSeconds * 1.25) improved = false;
      }
      byEntrant.push({
        entrantId: entrant.id,
        earlyOrder: early.orderIndex,
        laterOrder: later.orderIndex,
        earlySignalScore: earlyScore,
        laterSignalScore: laterScore,
        earlyElapsedSeconds: early.elapsedSeconds,
        laterElapsedSeconds: later.elapsedSeconds,
        earlyFatigue: early.fatigue,
        laterFatigue: later.fatigue,
        earlyFamiliarity: early.familiarity,
        laterFamiliarity: later.familiarity,
        improvedWhenLate: improved
      });
    }
    const improved = byEntrant.filter((item) => item.improvedWhenLate === true).length;
    const regressed = byEntrant.filter((item) => item.improvedWhenLate === false).length;
    let status: TournamentOrderEffect["status"] = "no_detected_effect";
    let summary = "未发现后玩位置在所有候选上都稳定占优。";
    if (byEntrant.length < 2) {
      status = "insufficient";
      summary = "每个候选至少需要在两个不同顺序位置各有一条轨迹，才能估计顺序效应。";
    } else if (improved >= 2 && regressed === 0) {
      status = "suspected_late_advantage";
      const fatiguedLate = byEntrant.filter((item) => item.laterFatigue === "fatigued").length;
      const fluentLate = byEntrant.filter((item) => item.laterFamiliarity === "fluent").length;
      summary = `${improved} 个候选都在后玩位置表现更好或更快，疑似熟练度／顺序效应，而非机制差异。${fluentLate ? ` 后玩位置有 ${fluentLate} 个候选报告“熟练”。` : ""}${fatiguedLate ? ` 后玩位置有 ${fatiguedLate} 个候选报告“疲劳”。` : ""}`;
    } else if (improved > 0 && regressed > 0) {
      status = "mixed";
      summary = "不同候选对先后顺序的反应方向不一致，存在顺序噪声，暂不能归因为机制胜负。";
    }
    return { status, summary, byEntrant };
  }

  private mapCard(row: DecisionCardRow): TournamentDecisionCard {
    return {
      id: row.id,
      tournamentId: row.tournament_id,
      question: row.question,
      recommendation: row.recommendation,
      confidence: Number(row.confidence),
      strongestCounterargument: row.strongest_counterargument,
      evidenceIds: parseJson<string[]>(row.evidence_ids_json, []),
      worstCase: row.worst_case,
      reversible: Boolean(row.reversible),
      options: parseJson(row.options_json, []),
      status: row.status as TournamentDecisionCard["status"],
      response: row.response,
      createdAt: row.created_at,
      answeredAt: row.answered_at
    };
  }

  get(id: string): TournamentRecord {
    const row = this.tournamentRow(id);
    const views = this.labs.listSessions(row.project_id);
    const entrantRows = this.entrantRows(id);
    const trialRows = this.trialRows(id);
    const entrants = entrantRows.map((entrant) => {
      return {
        id: entrant.id,
        candidateId: entrant.candidate_id,
        label: entrant.label,
        summary: entrant.summary,
        simulation: parseJson(entrant.simulation_json, {}),
        scenarioId: entrant.scenario_id,
        experimentId: entrant.experiment_id,
        proposal: parseJson(entrant.proposal_json, {} as DirectorProposal),
        blindCode: entrant.blind_code || `候选 ${String.fromCharCode(65 + entrantRows.indexOf(entrant))}`,
        observed: this.observedFor(
          entrant,
          views,
          row.mechanism_kind,
          Number(row.max_samples),
          trialRows.length === 0
            ? null
            : new Map(
                trialRows
                  .filter((trial) => trial.entrant_id === entrant.id && trial.session_id && !trial.is_practice)
                  .map((trial) => [String(trial.session_id), trial])
              )
        ),
        createdAt: entrant.created_at
      };
    });
    const viewById = new Map(views.map((view) => [String(view.session.id), view]));
    let previousCompleted = true;
    const trials: TournamentTrial[] = trialRows.map((trial) => {
      const view = trial.session_id ? viewById.get(trial.session_id) : undefined;
      const session = view?.session;
      const completed = Boolean(
        session &&
          session.status === "captured" &&
          session.driverMode === "human" &&
          session.observationId
      );
      let status: TournamentTrial["status"];
      if (completed) status = "completed";
      else if (trial.session_id && session?.status !== "rejected") status = "in_progress";
      else if (previousCompleted) status = "ready";
      else status = "locked";
      previousCompleted = previousCompleted && completed;
      return {
        id: trial.id,
        entrantId: trial.entrant_id,
        roundIndex: Number(trial.round_index),
        orderIndex: Number(trial.order_index),
        participant: trial.is_practice ? "Practice" : `P${Number(trial.round_index) + 1}`,
        sessionId: trial.session_id,
        launchedAt: trial.launched_at,
        status,
        traceCaptured: Boolean(session && session.status === "captured" && session.driverMode === "human"),
        isPractice: Boolean(trial.is_practice),
        fatigue: (trial.fatigue as TournamentTrial["fatigue"]) ?? null,
        familiarity: (trial.familiarity as TournamentTrial["familiarity"]) ?? null,
        createdAt: trial.created_at
      };
    });
    return {
      id: row.id,
      projectId: row.project_id,
      mechanismKind: row.mechanism_kind,
      baseRevision: Number(row.base_revision),
      requiredSamples: Number(row.required_samples),
      maxSamples: Number(row.max_samples),
      orderSeed: Number(row.order_seed),
      practiceRequired: Boolean(row.practice_required),
      reorderCount: Number(row.reorder_count),
      selectedEntrantId: row.selected_entrant_id,
      decisionStatus: row.decision_status as TournamentRecord["decisionStatus"],
      promotionStatus: row.promotion_status as TournamentRecord["promotionStatus"],
      promotedRevision: row.promoted_revision === null ? null : Number(row.promoted_revision),
      promotedAt: row.promoted_at,
          rolledBackAt: row.rolled_back_at,
      comparisonStatus: row.comparison_status as TournamentRecord["comparisonStatus"],
      comparedAt: row.compared_at,
      entrants,
      trials,
      orderEffect: this.orderEffect(
        entrants,
        Math.min(Number(row.max_samples), ...entrants.map((entrant) => entrant.observed.length))
      ),
      decisionCards: this.cardRows(id).map((card) => this.mapCard(card)),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  list(projectId: string): TournamentRecord[] {
    const rows = this.database.db
      .prepare("SELECT id FROM mechanism_tournaments WHERE project_id = ? ORDER BY created_at DESC")
      .all(projectId) as Array<{ id: string }>;
    return rows.map((row) => this.get(row.id));
  }

  playerNext(projectId: string): PlayerTrialView {
    for (const tournament of this.list(projectId)) {
      const trial =
        tournament.trials.find((item) => item.status === "in_progress") ??
        tournament.trials.find((item) => item.status === "ready");
      if (!trial) continue;
      const entrant = tournament.entrants.find((item) => item.id === trial.entrantId);
      return {
        done: false,
        trialId: trial.id,
        blindCode: trial.isPractice ? "Practice" : entrant?.blindCode ?? "候选 ?",
        stage: trial.isPractice ? "practice" : "experiment",
        participant: trial.participant,
        orderIndex: trial.orderIndex,
        status: trial.status as "ready" | "in_progress"
      };
    }
    return { done: true };
  }

  playerLaunch(trialId: string, projectId: string): {
    launched: true;
    trial: Extract<PlayerTrialView, { done: false }>;
  } {
    const trialRow = this.database.db
      .prepare("SELECT * FROM tournament_trials WHERE id = ?")
      .get(trialId) as TrialRow | undefined;
    if (!trialRow) throw new Error("Unknown player trial.");
    const tournament = this.get(trialRow.tournament_id);
    if (tournament.projectId !== projectId) throw new Error("Trial does not belong to this player project.");
    const trial = tournament.trials.find((item) => item.id === trialId);
    if (!trial || trial.status !== "ready") throw new Error("This player trial is not ready.");
    this.launchTrial(trialId);
    const next = this.playerNext(projectId);
    if (next.done) throw new Error("Player trial did not remain addressable after launch.");
    return { launched: true, trial: next };
  }

  create(input: TournamentCreateInput): TournamentRecord {
    return this.database.transaction(() => this.createInTransaction(input));
  }

  private createInTransaction(input: TournamentCreateInput): TournamentRecord {
    const state = this.graph.getState(input.projectId);
    const report = this.search.run(state, { includeSettled: input.includeSettled === true });
    const reportLab =
      report.labs.find((lab) => lab.kind === input.mechanismKind) ??
      report.labs.find((lab) => lab.survivors.length >= 2);
    if (!reportLab) throw new Error("No active mechanism has at least two search survivors for a tournament.");
    const limit = Math.max(2, Math.min(3, Math.round(input.maxSurvivors ?? 3)));
    const survivors = reportLab.survivors.slice(0, limit);
    if (survivors.length < 2) throw new Error("A tournament requires at least two survivors.");
    const active = this.mechanisms
      .active(state)
      .find((item) => item.adapter.kind === reportLab.kind);
    if (!active?.adapter.search) throw new Error("Mechanism plugin has no tournament brief.");
    const brief = active.adapter.search.brief;
    const requiredSamples = Math.max(2, Math.min(3, Math.round(input.requiredSamples ?? 2)));
    const maxSamples = Math.max(requiredSamples, Math.min(3, Math.round(input.maxSamples ?? 3)));
    const orderSeed =
      input.orderSeed ?? Number.parseInt(randomUUID().replace(/-/g, "").slice(0, 8), 16);
    const practiceRequired = input.practiceRequired ?? true;
    const tournamentId = `tournament_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO mechanism_tournaments(
           id,project_id,mechanism_kind,base_revision,required_samples,max_samples,order_seed,practice_required,
           reorder_count,comparison_status,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,0,'not_compared',?,?)`
      )
      .run(
        tournamentId,
        input.projectId,
        reportLab.kind,
        state.project.revision,
        requiredSamples,
        maxSamples,
        orderSeed,
        practiceRequired ? 1 : 0,
        timestamp,
        timestamp
      );
    const entrantIds: string[] = [];
    for (const survivor of survivors) {
      const scenario = this.iterations.createScenario({
        projectId: input.projectId,
        name: survivor.label,
        proposal: survivor.proposal
      });
      const experiment = this.experiments.create({
        projectId: input.projectId,
        scenarioId: scenario.id,
        name: `锦标赛 · ${survivor.label}`,
        hypothesis: brief.hypothesis,
        targetPlayers: brief.targetPlayers,
        positiveSignal: brief.positiveSignal,
        negativeSignal: brief.negativeSignal,
        ambiguousSignal: brief.ambiguousSignal,
        requiredParticipants: requiredSamples
      });
      const update = survivor.proposal.patch.operations.find((operation) => operation.kind === "update_node");
      const simulation =
        update && update.kind === "update_node"
          ? (update.data?.simulation as Record<string, unknown> | undefined) ?? {}
          : {};
      const entrantId = `entrant_${randomUUID().slice(0, 10)}`;
      entrantIds.push(entrantId);
      this.database.db
        .prepare(
          `INSERT INTO tournament_entrants(
             id,tournament_id,candidate_id,label,summary,simulation_json,scenario_id,experiment_id,proposal_json,blind_code,created_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          entrantId,
          tournamentId,
          survivor.id,
          survivor.label,
          survivor.summary,
          JSON.stringify(simulation),
          scenario.id,
          experiment.id,
          JSON.stringify(survivor.proposal),
          `候选 ${String.fromCharCode(65 + entrantIds.length - 1)}`,
          nowIso()
        );
    }
    if (practiceRequired) {
      const practiceEntrantIndex = balancedOrder(entrantIds.length, 0, orderSeed)[0];
      this.database.db
        .prepare(
          `INSERT INTO tournament_trials(
             id,tournament_id,entrant_id,round_index,order_index,is_practice,created_at
           ) VALUES (?,?,?,?,?,1,?)`
        )
        .run(
          `trial_${randomUUID().slice(0, 10)}`,
          tournamentId,
          entrantIds[practiceEntrantIndex],
          -1,
          0,
          nowIso()
        );
    }
    for (let round = 0; round < maxSamples; round += 1) {
      const order = balancedOrder(entrantIds.length, round, orderSeed);
      order.forEach((entrantIndex, orderIndex) => {
        this.database.db
          .prepare(
            `INSERT INTO tournament_trials(
               id,tournament_id,entrant_id,round_index,order_index,created_at
             ) VALUES (?,?,?,?,?,?)`
          )
          .run(
            `trial_${randomUUID().slice(0, 10)}`,
            tournamentId,
            entrantIds[entrantIndex],
            round,
            orderIndex,
            nowIso()
          );
      });
    }
    return this.get(tournamentId);
  }

  private reorderRemainingTrials(tournamentId: string, fromRound: number): void {
    const rows = this.trialRows(tournamentId).filter(
      (trial) => !trial.is_practice && Number(trial.round_index) >= fromRound
    );
    const rounds = [...new Set(rows.map((trial) => Number(trial.round_index)))];
    if (!rounds.length || rows.some((trial) => trial.session_id)) return;
    let changed = false;
    this.database.transaction(() => {
      for (const round of rounds) {
        const plan = rows
          .filter((trial) => Number(trial.round_index) === round)
          .sort((a, b) => Number(a.order_index) - Number(b.order_index));
        const reversed = [...plan].reverse();
        for (const trial of reversed) {
          this.database.db
            .prepare("UPDATE tournament_trials SET order_index = ? WHERE id = ?")
            .run(1000 + Number(trial.order_index), trial.id);
        }
        reversed.forEach((trial, orderIndex) => {
          if (Number(trial.order_index) !== orderIndex) changed = true;
          this.database.db
            .prepare("UPDATE tournament_trials SET order_index = ? WHERE id = ?")
            .run(orderIndex, trial.id);
        });
      }
      if (changed) {
        this.database.db
          .prepare(
            "UPDATE mechanism_tournaments SET reorder_count = reorder_count + 1, updated_at = ? WHERE id = ?"
          )
          .run(nowIso(), tournamentId);
      }
    });
  }

  evaluate(tournamentId: string): TournamentRecord {
    const current = this.get(tournamentId);
    if (current.decisionCards.length > 0) return current;
    const timestamp = nowIso();
    const updateStatus = (status: TournamentRecord["comparisonStatus"]) => {
      this.database.db
        .prepare("UPDATE mechanism_tournaments SET comparison_status = ?, compared_at = ?, updated_at = ? WHERE id = ?")
        .run(status, timestamp, timestamp, tournamentId);
    };
    const entrants = current.entrants;
    const allReady = entrants.every((entrant) => entrant.observed.length >= current.requiredSamples);
    if (!allReady) {
      const firstTrial = entrants.filter((entrant) => entrant.observed.length > 0);
      let status: TournamentRecord["comparisonStatus"] = "needs_more_traces";
      if (firstTrial.length >= 2) {
        const firstSignatures = new Set(
          firstTrial.map((entrant) => `${entrant.observed[0].signature}::${entrant.observed[0].signal}`)
        );
        if (firstSignatures.size > 1) status = "sampling_transient";
      }
      updateStatus(status);
      return this.get(tournamentId);
    }
    const commonSamples = Math.min(
      current.maxSamples,
      ...entrants.map((entrant) => entrant.observed.length)
    );
    const trials = Array.from({ length: commonSamples }, (_, index) => {
      const samples = entrants.map((entrant) => ({ entrant, observed: entrant.observed[index] }));
      const signatures = new Set(
        samples.map((sample) => `${sample.observed.signature}::${sample.observed.signal}`)
      );
      const scores = samples
        .map((sample) => ({ id: sample.entrant.id, score: signalScore(sample.observed.signal) }))
        .sort((left, right) => right.score - left.score);
      const topScore = scores[0].score;
      const secondScore = scores[1]?.score ?? topScore;
      const winners = scores.filter((item) => item.score === topScore);
      return {
        divergent: signatures.size > 1,
        clearWinner: winners.length === 1 && topScore > secondScore ? winners[0].id : null,
        margin: topScore - secondScore
      };
    });
    const allSame = trials.every((trial) => !trial.divergent);
    if (allSame) {
      updateStatus("converged");
      return this.get(tournamentId);
    }
    if (current.orderEffect.status === "suspected_late_advantage") {
      this.reorderRemainingTrials(tournamentId, commonSamples);
      updateStatus("order_effect_suspected");
      return this.get(tournamentId);
    }
    const stableWinner = trials.every((trial) => trial.divergent && trial.clearWinner)
      ? trials[0].clearWinner
      : null;
    const stable = Boolean(
      stableWinner && trials.every((trial) => trial.clearWinner === stableWinner)
    );
    if (!stable) {
      updateStatus(commonSamples < current.maxSamples ? "sampling_transient" : "unstable_no_decision");
      return this.get(tournamentId);
    }
    const winner = entrants.find((entrant) => entrant.id === stableWinner)!;
    const minMargin = Math.min(...trials.map((trial) => trial.margin));
    const confidence = Number(
      Math.min(0.82, 0.55 + Math.max(0, minMargin) * 0.08 + 0.04).toFixed(2)
    );
    const describeEntrant = (entrant: TournamentEntrant) =>
      entrant.observed
        .slice(0, commonSamples)
        .map(
          (observed) =>
            `${observed.participant}: ${observed.signal} · ${observed.summaryCards
              .filter((card) => card.label !== "用时")
              .slice(0, 4)
              .map((card) => `${card.label} ${card.value}`)
              .join(" / ")}`
        )
        .join(" | ");
    const options = [
      ...entrants.map((entrant) => ({
        id: entrant.id,
        label: `保留「${entrant.label}」`,
        tradeoff: describeEntrant(entrant)
      })),
      { id: "none", label: "都不保留", tradeoff: "继续搜索或重做更干净的配对实验" }
    ];
    const allSessionIds = new Set(
      entrants.flatMap((entrant) => entrant.observed.map((observed) => observed.sessionId))
    );
    const formalEvidenceIds = this.evidence
      .list(current.projectId)
      .filter((item) => {
        const sourceSessions = Array.isArray(item.report.sourceSessionIds)
          ? (item.report.sourceSessionIds as string[])
          : [];
        return (
          entrants.some((entrant) => item.scenarioId === entrant.scenarioId) ||
          sourceSessions.some((sessionId) => allSessionIds.has(sessionId))
        );
      })
      .map((item) => item.id);
    const evidenceIds = [
      ...formalEvidenceIds,
      ...entrants.flatMap((entrant) =>
        entrant.observed.slice(0, commonSamples).map((observed) => `session:${observed.sessionId}`)
      )
    ];
    const cardId = `card_tournament_${randomUUID().slice(0, 10)}`;
    this.database.db
      .prepare(
        `INSERT INTO decision_cards(
           id,project_id,gate,question,recommendation,confidence,strongest_counterargument,stronger_alternative,
           evidence_ids_json,worst_case,reversible,options_json,status,response,tournament_id,created_at,answered_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'open', NULL, ?, ?, NULL)`
      )
      .run(
        cardId,
        current.projectId,
        "G1",
        `「${entrants.map((item) => item.label).join("」与「")}」在 ${commonSamples} 轮配对试玩中重复出现同方向分歧，保留哪个机制进入下一轮？`,
        `优先保留「${winner.label}」：${commonSamples} 轮配对里的轨迹信号评分都更高。`,
        confidence,
        `已完成 ${commonSamples} 名玩家的计划配对，但样本仍小且没有盲法；${current.orderEffect.status === "mixed" ? "不同候选对先后顺序的反应方向不一致。" : "计划已平衡先后位置，未发现所有候选都在后玩时改善。"}动作差异还可能受偶然失误影响。`,
        "继续增加配对玩家，或先保留两者并只针对重复出现的分歧下注。",
        JSON.stringify(evidenceIds),
        "把稳定出现的小样本差异误当成大样本产品结论，过早淘汰另一个候选。",
        1,
        JSON.stringify(options),
        tournamentId,
        timestamp
      );
    updateStatus("divergent");
    return this.get(tournamentId);
  }

  launchTrial(trialId: string): {
    tournament: TournamentRecord;
    trial: TournamentTrial;
    launched: any;
  } {
    const row = this.database.db
      .prepare("SELECT * FROM tournament_trials WHERE id = ?")
      .get(trialId) as TrialRow | undefined;
    if (!row) throw new Error(`Unknown tournament trial: ${trialId}`);
    const tournament = this.get(row.tournament_id);
    const trial = tournament.trials.find((item) => item.id === trialId);
    if (!trial) throw new Error(`Tournament trial disappeared: ${trialId}`);
    if (trial.status === "locked") throw new Error("This trial is locked until the previous ordered trial is completed.");
    if (trial.status !== "ready") throw new Error(`Trial is ${trial.status} and cannot be launched again.`);
    const entrant = tournament.entrants.find((item) => item.id === trial.entrantId);
    if (!entrant) throw new Error("Tournament entrant is missing.");
    const runtime = this.labs.get(tournament.mechanismKind);
    const launched = runtime.launchWindow(entrant.scenarioId, entrant.experimentId);
    const timestamp = nowIso();
    this.database.db
      .prepare(
        "UPDATE tournament_trials SET session_id = ?, launched_at = ? WHERE id = ?"
      )
      .run(launched.sessionId ?? launched.session?.id ?? null, timestamp, trialId);
    this.database.db
      .prepare("UPDATE mechanism_tournaments SET updated_at = ? WHERE id = ?")
      .run(timestamp, tournament.id);
    const updated = this.get(tournament.id);
    return {
      tournament: updated,
      trial: updated.trials.find((item) => item.id === trialId)!,
      launched
    };
  }

  setTrialContext(
    trialId: string,
    input: {
      fatigue?: "fresh" | "neutral" | "fatigued" | null;
      familiarity?: "new" | "familiar" | "fluent" | null;
    }
  ): { tournament: TournamentRecord; trial: TournamentTrial } {
    const row = this.database.db
      .prepare("SELECT * FROM tournament_trials WHERE id = ?")
      .get(trialId) as TrialRow | undefined;
    if (!row) throw new Error(`Unknown tournament trial: ${trialId}`);
    if (input.fatigue !== undefined && input.fatigue !== null && !["fresh", "neutral", "fatigued"].includes(input.fatigue)) {
      throw new Error("Invalid fatigue context.");
    }
    if (
      input.familiarity !== undefined &&
      input.familiarity !== null &&
      !["new", "familiar", "fluent"].includes(input.familiarity)
    ) {
      throw new Error("Invalid familiarity context.");
    }
    this.database.db
      .prepare(
        "UPDATE tournament_trials SET fatigue = COALESCE(?, fatigue), familiarity = COALESCE(?, familiarity) WHERE id = ?"
      )
      .run(input.fatigue ?? null, input.familiarity ?? null, trialId);
    const tournament = this.get(row.tournament_id);
    return { tournament, trial: tournament.trials.find((item) => item.id === trialId)! };
  }

  respond(cardId: string, optionId: string): TournamentDecisionCard {
    const row = this.database.db
      .prepare("SELECT * FROM decision_cards WHERE id = ? AND tournament_id IS NOT NULL")
      .get(cardId) as DecisionCardRow | undefined;
    if (!row) throw new Error(`Unknown tournament decision card: ${cardId}`);
    if (row.status !== "open") throw new Error("Decision card is already answered.");
    const options = parseJson<Array<{ id: string }>>(row.options_json, []);
    if (!options.some((option) => option.id === optionId)) throw new Error("Unknown decision option.");
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE decision_cards SET status = 'answered', response = ?, answered_at = ? WHERE id = ?")
        .run(optionId, timestamp, cardId);
      if (!row.tournament_id) return;
      const entrants = this.entrantRows(row.tournament_id);
      const selectedEntrantId = optionId === "none" ? null : optionId;
      if (selectedEntrantId) {
        const selected = entrants.find((entrant) => entrant.id === selectedEntrantId);
        if (!selected) throw new Error("Selected tournament entrant does not exist.");
        const scenarioStatus = this.database.db
          .prepare("SELECT status FROM scenarios WHERE id = ?")
          .get(selected.scenario_id) as { status: string } | undefined;
        const experimentStatus = this.database.db
          .prepare("SELECT status FROM experiments WHERE id = ?")
          .get(selected.experiment_id) as { status: string } | undefined;
        if (scenarioStatus?.status !== "open" || experimentStatus?.status === "abandoned") {
          throw new Error("Selected tournament entrant is no longer active.");
        }
      }
      for (const entrant of entrants) {
        if (entrant.id === selectedEntrantId) continue;
        this.database.db
          .prepare("UPDATE scenarios SET status = 'abandoned', updated_at = ? WHERE id = ? AND status = 'open'")
          .run(timestamp, entrant.scenario_id);
        this.database.db
          .prepare("UPDATE experiments SET status = 'abandoned', updated_at = ? WHERE id = ? AND status != 'abandoned'")
          .run(timestamp, entrant.experiment_id);
      }
      this.database.db
        .prepare(
          "UPDATE mechanism_tournaments SET selected_entrant_id = ?, decision_status = ?, updated_at = ? WHERE id = ?"
        )
        .run(selectedEntrantId, selectedEntrantId ? "selected" : "discarded", timestamp, row.tournament_id);
    });
    const updated = this.database.db.prepare("SELECT * FROM decision_cards WHERE id = ?").get(cardId) as DecisionCardRow;
    return this.mapCard(updated);
  }

  promoteWinner(tournamentId: string): {
    tournament: TournamentRecord;
    state: ReturnType<GraphService["getState"]>;
    gates: ReturnType<EvidenceService["gates"]>;
    promoted: boolean;
    playerOutcome: "passed" | "inconclusive" | null;
  } {
    return this.database.transaction(() => this.promoteWinnerInTransaction(tournamentId));
  }

  private promoteWinnerInTransaction(tournamentId: string): {
    tournament: TournamentRecord;
    state: ReturnType<GraphService["getState"]>;
    gates: ReturnType<EvidenceService["gates"]>;
    promoted: boolean;
    playerOutcome: "passed" | "inconclusive" | null;
  } {
    const tournament = this.get(tournamentId);
    if (tournament.promotionStatus === "promoted") {
      const selected = tournament.entrants.find((item) => item.id === tournament.selectedEntrantId);
      const previousOutcome = selected ? this.experiments.get(selected.experimentId).outcome : null;
      return {
        tournament,
        state: this.graph.getState(tournament.projectId),
        gates: this.evidence.gates(tournament.projectId),
        promoted: false,
        playerOutcome: previousOutcome === "passed" || previousOutcome === "inconclusive" ? previousOutcome : null
      };
    }
    if (tournament.promotionStatus === "rolled_back") {
      throw new Error("This promoted winner was rolled back; create a new experiment before promoting it again.");
    }
    if (tournament.decisionStatus !== "selected" || !tournament.selectedEntrantId) {
      throw new Error("Only a selected tournament winner can be promoted to main.");
    }
    const entrant = tournament.entrants.find((item) => item.id === tournament.selectedEntrantId);
    if (!entrant) throw new Error("Selected tournament winner is missing.");
    const currentScenario = this.iterations.getScenario(entrant.scenarioId);
    let state: ReturnType<GraphService["getState"]>;
    let gates: ReturnType<EvidenceService["gates"]>;
    let playerOutcome: "passed" | "inconclusive" | null = null;
    if (currentScenario.status === "committed") {
      state = this.graph.getState(tournament.projectId);
      gates = this.evidence.gates(tournament.projectId);
      const previousOutcome = this.experiments.get(entrant.experimentId).outcome;
      playerOutcome =
        previousOutcome === "passed" || previousOutcome === "inconclusive" ? previousOutcome : null;
    } else {
      const project = this.graph.getProject(tournament.projectId);
      if (project.revision !== currentScenario.baseRevision) {
        throw new RevisionConflictError(currentScenario.baseRevision, project.revision);
      }
      if (entrant.observed.length === 0 || entrant.observed.some((observed) => !observed.traceSha256)) {
        throw new Error("Winner has no complete hash-bound human trial traces.");
      }
      const experiment = this.experiments.get(entrant.experimentId);
      if (experiment.status === "abandoned") throw new Error("Winner experiment was abandoned.");
      if (
        experiment.status === "completed" &&
        experiment.outcome !== "passed" &&
        experiment.outcome !== "inconclusive"
      ) {
        throw new Error("Winner experiment outcome is failed; it cannot be promoted as validated behavior.");
      }
      const stateAtWinner = currentScenario.state;
      const dependencyIds = experiment.dependencyIds.length
        ? experiment.dependencyIds
        : stateAtWinner.edges
            .filter(
              (edge) =>
                experiment.subjectIds.includes(edge.from) || experiment.subjectIds.includes(edge.to)
            )
            .map((edge) =>
              experiment.subjectIds.includes(edge.from) ? edge.to : edge.from
            );
      const technicalEvidenceId = `ev:tournament:${tournament.id}:technical`;
      if (!this.evidence.list(tournament.projectId).some((item) => item.id === technicalEvidenceId)) {
        const trials = entrant.observed.map((observed) => ({
          sessionId: observed.sessionId,
          participant: observed.participant,
          signal: observed.signal,
          traceSha256: observed.traceSha256,
          engineVersion: observed.engineVersion,
          screenshots: observed.screenshots
        }));
        this.evidence.attach(tournament.projectId, {
          id: technicalEvidenceId,
          scenarioId: entrant.scenarioId,
          graphRevision: currentScenario.previewRevision,
          kind: "technical",
          status: "passed",
          subjectIds: experiment.subjectIds,
          dependencyIds,
          dependencyDigestOverride: dependencyDigestForState(
            stateAtWinner,
            experiment.subjectIds,
            dependencyIds
          ),
          environmentDigest: stableHash({
            labKind: tournament.mechanismKind,
            engines: [...new Set(entrant.observed.map((observed) => observed.engineVersion))],
            orderSeed: tournament.orderSeed,
            trialCount: entrant.observed.length
          }),
          artifactUri: `foundry://tournaments/${tournament.id}/technical.json`,
          artifactSha256: stableHash({ trials }),
          report: {
            summary: `人类配对锦标赛真实窗口技术证据：${entrant.observed.length} 个绑定 trial，轨迹与截图摘要完整。`,
            tournamentId: tournament.id,
            entrantId: entrant.id,
            sessionIds: entrant.observed.map((observed) => observed.sessionId),
            trials,
            limitations: [
              "只证明真实 Godot 窗口完成了计划 trial 并产出可校验轨迹与截图，不证明完整游戏质量。",
              "视觉指标仅描述画面事实，不代表审美或可读性结论。"
            ]
          }
        });
      }
      if (experiment.status === "running") {
        playerOutcome = experiment.passGate.canPass ? "passed" : "inconclusive";
        this.experiments.decideOutcome(experiment.id, playerOutcome);
      } else if (experiment.status === "completed" && experiment.outcome === "passed") {
        playerOutcome = "passed";
      } else if (experiment.status === "completed" && experiment.outcome === "inconclusive") {
        playerOutcome = "inconclusive";
      }
      const promoted = this.iterations.promote(entrant.scenarioId);
      state = promoted.state;
      gates = promoted.gates;
    }
    const timestamp = nowIso();
    this.database.db
      .prepare(
        "UPDATE mechanism_tournaments SET promotion_status = 'promoted', promoted_revision = ?, promoted_at = ?, updated_at = ? WHERE id = ?"
      )
      .run(state.project.revision, timestamp, timestamp, tournament.id);
    return {
      tournament: this.get(tournament.id),
      state,
      gates,
      promoted: true,
      playerOutcome
    };
  }
}
