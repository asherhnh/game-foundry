import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { stableHash } from "./evidence.js";
import { applyOperations, GraphState } from "./graph.js";
import { DesignPatchSchema } from "./schema.js";
import {
  MechanismCandidate,
  MechanismEvaluationFlag,
  MechanismRegistry,
  validateMechanismProposal
} from "../agent/mechanism-adapters.js";

export type SearchSurvivor = {
  id: string;
  label: string;
  summary: string;
  score: number;
  metrics: Array<{ label: string; value: string }>;
  flags: MechanismEvaluationFlag[];
  proposal: ReturnType<MechanismRegistry["active"]>[number]["adapter"]["propose"] extends (...args: any[]) => infer R
    ? NonNullable<R>
    : never;
};

export type SearchElimination = {
  id: string;
  label: string;
  summary: string;
  reasons: MechanismEvaluationFlag[];
};

export type SearchMemoryStatus = "in_flight" | "promoted" | "rejected";

export type SearchHistoryNote = {
  candidateId: string;
  label: string;
  sourceKind: "tournament" | "scenario";
  sourceId: string;
  tournamentId: string | null;
  scenarioId: string | null;
  status: SearchMemoryStatus;
  baseRevision: number;
  promotedRevision: number | null;
  contextChanged: boolean;
  signature: string;
  summary: string;
};

export type LabSearchReport = {
  kind: string;
  label: string;
  totalCandidates: number;
  duplicateCount: number;
  historySuppressed: number;
  eliminated: SearchElimination[];
  survivors: SearchSurvivor[];
  previousTests: SearchHistoryNote[];
  note: string;
};

export type MechanismSearchReport = {
  projectId: string;
  revision: number;
  generatedAt: string;
  labs: LabSearchReport[];
  note: string;
};

type HistoryRow = {
  tournament_id: string;
  mechanism_kind: string;
  base_revision: number;
  decision_status: string;
  promoted_revision: number | null;
  candidate_id: string;
  label: string;
  simulation_json: string;
  proposal_json: string;
  scenario_status: string;
  baseline_json: string;
};

type ScenarioHistoryRow = {
  id: string;
  name: string;
  base_revision: number;
  baseline_json: string;
  patches_json: string;
  scenario_status: string;
};

function candidateSignature(variant: string, simulation: unknown): string {
  return stableHash({ variant, simulation });
}

function contextFingerprint(state: Pick<GraphState, "nodes" | "edges">, mechanismKind: string): string {
  return stableHash({
    nodes: state.nodes
      .map((node) => {
        const simulation =
          node.type === "mechanic" && typeof node.data.simulation === "object" && node.data.simulation !== null
            ? (node.data.simulation as { kind?: unknown })
            : null;
        return simulation?.kind === mechanismKind
          ? { id: node.id, type: node.type, status: node.status }
          : {
              id: node.id,
              type: node.type,
              title: node.title,
              subtitle: node.subtitle,
              status: node.status,
              data: node.data
            };
      })
      .sort((left, right) => left.id.localeCompare(right.id)),
    edges: state.edges
      .map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, type: edge.type }))
      .sort((left, right) => left.id.localeCompare(right.id))
  });
}

export class MechanismSearchService {
  constructor(
    private readonly mechanisms: MechanismRegistry,
    private readonly database: FoundryDatabase
  ) {}

  run(
    state: GraphState,
    options: { includeSettled?: boolean } = {}
  ): MechanismSearchReport {
    const labs: LabSearchReport[] = [];
    const historyRows = this.database.db
      .prepare(
        `SELECT
           t.id AS tournament_id, t.mechanism_kind, t.base_revision,
           t.decision_status, t.promoted_revision,
           e.candidate_id, e.label, e.simulation_json, e.proposal_json,
           s.status AS scenario_status, s.baseline_json
         FROM mechanism_tournaments t
         JOIN tournament_entrants e ON e.tournament_id = t.id
         JOIN scenarios s ON s.id = e.scenario_id
         WHERE t.project_id = ?
         ORDER BY t.created_at DESC, e.created_at DESC`
      )
      .all(state.project.id) as HistoryRow[];
    const scenarioHistoryRows = this.database.db
      .prepare(
        `SELECT s.id, s.name, s.base_revision, s.baseline_json, s.patches_json, s.status AS scenario_status
         FROM scenarios s
         WHERE s.project_id = ?
           AND NOT EXISTS (SELECT 1 FROM tournament_entrants e WHERE e.scenario_id = s.id)
         ORDER BY s.created_at DESC`
      )
      .all(state.project.id) as ScenarioHistoryRow[];
    const stateContexts = new Map<string, string>();
    for (const { adapter, mechanic } of this.mechanisms.active(state)) {
      if (!adapter.search) continue;
      const candidates = adapter.search.enumerate(mechanic);
      const eliminated: SearchElimination[] = [];
      const survivors: SearchSurvivor[] = [];
      const previousTests: SearchHistoryNote[] = [];
      const seenSignatures = new Map<string, string>();
      const historyBySignature = new Map<string, SearchHistoryNote[]>();
      let duplicateCount = 0;
      let historySuppressed = 0;
      const currentContext =
        stateContexts.get(adapter.kind) ??
        contextFingerprint(state, adapter.kind);
      stateContexts.set(adapter.kind, currentContext);
      for (const row of historyRows) {
        if (row.mechanism_kind !== adapter.kind) continue;
        const baseline = parseJson<GraphState | null>(row.baseline_json, null);
        if (!baseline?.nodes || !baseline.edges) continue;
        const proposal = parseJson<{
          patch?: { operations?: Array<{ kind?: string; data?: { variant?: string } }> };
        }>(row.proposal_json, {});
        const update = proposal.patch?.operations?.find((operation) => operation.kind === "update_node");
        const simulation = parseJson<Record<string, unknown>>(row.simulation_json, {});
        const variant = String(update?.data?.variant ?? "");
        if (!variant || !Object.keys(simulation).length) continue;
        let validatedSimulation: unknown;
        try {
          validatedSimulation = this.mechanisms.validate(adapter.kind, simulation);
        } catch {
          continue;
        }
        const status: SearchMemoryStatus =
          row.scenario_status === "committed"
            ? "promoted"
            : row.scenario_status === "open"
              ? "in_flight"
              : "rejected";
        const signature = candidateSignature(variant, validatedSimulation);
        const note: SearchHistoryNote = {
          candidateId: row.candidate_id,
          label: row.label,
          sourceKind: "tournament",
          sourceId: row.tournament_id,
          tournamentId: row.tournament_id,
          scenarioId: null,
          status,
          baseRevision: Number(row.base_revision),
          promotedRevision: row.promoted_revision === null ? null : Number(row.promoted_revision),
          contextChanged: contextFingerprint(baseline, adapter.kind) !== currentContext,
          signature,
          summary: ""
        };
        note.summary =
          status === "in_flight"
            ? `已在锦标赛 ${row.tournament_id} 中验证，尚在等待或试玩；不重复开启同一组。`
            : status === "promoted"
              ? `曾在 rev ${note.promotedRevision ?? note.baseRevision + 1} 被提升；同一上下文不重复旧胜者。`
              : row.decision_status === "discarded"
                ? `已在锦标赛 ${row.tournament_id} 被人工全部放弃；同一上下文不重复提交。`
                : row.scenario_status === "rolled_back"
                  ? `曾在锦标赛 ${row.tournament_id} 被提升，随后已回退；同一上下文不自动重新推荐。`
                  : `已在锦标赛 ${row.tournament_id} 被人工否决；同一上下文不重复提交。`;
        const notes = historyBySignature.get(signature) ?? [];
        notes.push(note);
        historyBySignature.set(signature, notes);
      }
      for (const row of scenarioHistoryRows) {
        const baseline = parseJson<GraphState | null>(row.baseline_json, null);
        if (!baseline?.nodes || !baseline.edges) continue;
        const rawPatches = parseJson<unknown[]>(row.patches_json, []);
        let before: GraphState = structuredClone(baseline);
        for (const [layerIndex, rawPatch] of rawPatches.entries()) {
          const patch = DesignPatchSchema.parse(rawPatch);
          for (const operation of patch.operations) {
            if (operation.kind !== "update_node") continue;
            const simulation = operation.data?.simulation;
            if (typeof simulation !== "object" || simulation === null) continue;
            let validatedSimulation: unknown;
            try {
              validatedSimulation = this.mechanisms.validate(adapter.kind, simulation);
            } catch {
              continue;
            }
            if (
              typeof validatedSimulation !== "object" ||
              validatedSimulation === null ||
              (validatedSimulation as { kind?: unknown }).kind !== adapter.kind
            ) {
              continue;
            }
            const variant = String(operation.data?.variant ?? "");
            if (!variant) continue;
            const status: SearchMemoryStatus =
              row.scenario_status === "committed"
                ? "promoted"
                : row.scenario_status === "open"
                  ? "in_flight"
                  : "rejected";
            const sourceId = `scenario:${row.id}:layer:${layerIndex + 1}`;
            const signature = candidateSignature(variant, validatedSimulation);
            const note: SearchHistoryNote = {
              candidateId: sourceId,
              label: patch.title || row.name,
              sourceKind: "scenario",
              sourceId,
              tournamentId: null,
              scenarioId: row.id,
              status,
              baseRevision: before.project.revision,
              promotedRevision: null,
              contextChanged: contextFingerprint(before, adapter.kind) !== currentContext,
              signature,
              summary:
                status === "in_flight"
                  ? `已在独立推演 ${row.id} 中等待验证；同一上下文不重复送进 Iteration Lab。`
                  : status === "promoted"
                    ? `曾在独立推演 ${row.id} 被提升；同一上下文不重复旧胜者。`
                    : row.scenario_status === "rolled_back"
                      ? `曾在独立推演 ${row.id} 被提升，随后已回退；同一上下文不自动重新推荐。`
                      : `已在独立推演 ${row.id} 被放弃；同一上下文不重复提交。`
            };
            const notes = historyBySignature.get(signature) ?? [];
            notes.push(note);
            historyBySignature.set(signature, notes);
          }
          const next = applyOperations(before.nodes, before.edges, patch);
          before = {
            project: { ...before.project, revision: before.project.revision + 1 },
            nodes: next.nodes,
            edges: next.edges
          };
        }
      }
      const currentSimulation = this.mechanisms.validate(adapter.kind, mechanic.data.simulation);
      const currentVariant = String(mechanic.data.variant ?? "");
      for (const rawCandidate of candidates) {
        const validated = this.mechanisms.validate(adapter.kind, rawCandidate.simulation);
        const candidate: MechanismCandidate = { ...rawCandidate, simulation: validated };
        if (
          stableHash({ variant: currentVariant, simulation: currentSimulation }) ===
          stableHash({ variant: candidate.variant, simulation: candidate.simulation })
        ) {
          eliminated.push({
            id: candidate.id,
            label: candidate.label,
            summary: candidate.summary,
            reasons: [
              {
                code: "GF-SEARCH-ALREADY-ACTIVE",
                severity: "advisory",
                title: "与当前主线机制完全相同",
                message: "该候选已经是当前激活参数，不需要创建重复推演。"
              }
            ]
          });
          continue;
        }
        const evaluation = adapter.search.evaluate(mechanic, candidate);
        if (evaluation.eliminatedBy.length) {
          eliminated.push({
            id: candidate.id,
            label: candidate.label,
            summary: candidate.summary,
            reasons: evaluation.eliminatedBy
          });
          continue;
        }
        const first = seenSignatures.get(evaluation.signature);
        if (first) {
          duplicateCount += 1;
          eliminated.push({
            id: candidate.id,
            label: candidate.label,
            summary: candidate.summary,
            reasons: [
              {
                code: "GF-SEARCH-DUPLICATE-OUTCOME",
                severity: "warning",
                title: "与已有候选产生相同策略结果",
                message: `与 ${first} 的策略签名相同，只保留一个进入后续实验。`
              }
            ]
          });
          continue;
        }
        seenSignatures.set(evaluation.signature, candidate.id);
        const signature = candidateSignature(candidate.variant, candidate.simulation);
        const history = historyBySignature.get(signature) ?? [];
        previousTests.push(...history);
        const blockingHistory = history.find((note) => !note.contextChanged);
        if (blockingHistory && !options.includeSettled) {
          const reason: MechanismEvaluationFlag =
            blockingHistory.status === "in_flight"
              ? {
                  code: "GF-SEARCH-IN_FLIGHT",
                  severity: "warning",
                  title: "已在另一条试验中验证",
                  message: blockingHistory.summary
                }
              : blockingHistory.status === "promoted"
                ? {
                    code: "GF-SEARCH-PRIOR-WINNER",
                    severity: "advisory",
                    title: "此前已作为胜者验证",
                    message: blockingHistory.summary
                  }
                : {
                    code: "GF-SEARCH-PRIOR-REJECTION",
                    severity: "advisory",
                    title: "此前已被人否决",
                    message: blockingHistory.summary
                  };
          historySuppressed += 1;
          eliminated.push({
            id: candidate.id,
            label: candidate.label,
            summary: candidate.summary,
            reasons: [reason]
          });
          continue;
        }
        const proposal = adapter.search.propose({ state, mechanic, message: candidate.label }, candidate);
        validateMechanismProposal(this.mechanisms, mechanic, proposal);
        const historyFlags: MechanismEvaluationFlag[] = [];
        if (history.some((note) => note.contextChanged)) {
          historyFlags.push({
            code: "GF-SEARCH-HISTORY-CONTEXT-CHANGED",
            severity: "advisory",
            title: "周边设计已变，旧试验不直接沿用",
            message: "此前试过相同机制参数，但机制以外的设计上下文已变化，因此允许重新验证。"
          });
        }
        if (options.includeSettled && blockingHistory) {
          historyFlags.push({
            code: "GF-SEARCH-HISTORY-RETEST",
            severity: "advisory",
            title: "你正在明确复测已有候选",
            message: blockingHistory.summary
          });
        }
        survivors.push({
          id: candidate.id,
          label: candidate.label,
          summary: candidate.summary,
          score: Number(evaluation.score.toFixed(2)),
          metrics: evaluation.metrics,
          flags: [...evaluation.flags, ...historyFlags],
          proposal
        });
      }
      survivors.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      labs.push({
        kind: adapter.kind,
        label: adapter.label,
        totalCandidates: candidates.length,
        duplicateCount,
        historySuppressed,
        eliminated,
        survivors,
        previousTests,
        note: "搜索会同时核对确定性退化、当前主线与历史试验；默认不重复已在同一上下文验证或否决的候选。幸存者仍需真实 Godot 窗口与人的信号判断。"
      });
    }
    return {
      projectId: state.project.id,
      revision: state.project.revision,
      generatedAt: nowIso(),
      labs,
      note: "自动搜索不修改主线、不生成证据、不替代审美判断。"
    };
  }
}
