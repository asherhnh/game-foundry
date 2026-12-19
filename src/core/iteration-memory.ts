import { DirectorMemory } from "../agent/director.js";
import { FoundryDatabase, parseJson } from "./database.js";
import { dependencyDigestForState, EvidenceService } from "./evidence.js";
import { ExperimentService } from "./experiment.js";
import { GraphState } from "./graph.js";
import { MechanismSearchService } from "./mechanism-search.js";
import { ResearchService } from "./research.js";
import { evaluateGates } from "./rules.js";

type RollbackRow = {
  revision: number;
  state_json: string;
  source_id: string;
  created_at: string;
};

export class IterationMemoryService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly evidence: EvidenceService,
    private readonly experiments: ExperimentService,
    private readonly search: MechanismSearchService,
    private readonly research?: ResearchService
  ) {}

  snapshot(projectId: string, state: GraphState): DirectorMemory {
    const records = this.evidence.list(projectId);
    const freshnessList = records.map((item) => ({
      id: item.id,
      kind: item.kind,
      status: item.status,
      subjectIds: item.subjectIds,
      fresh:
        item.dependencyDigest ===
        dependencyDigestForState(state, item.subjectIds, item.dependencyIds)
    }));
    const freshness = new Map(
      freshnessList.map((item) => [item.id, item.fresh])
    );
    const freshEvidence = records
      .filter((item) => item.scenarioId === null && freshness.get(item.id) === true)
      .slice(0, 6)
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        status: item.status,
        summary: String(item.report.summary ?? item.artifactUri)
      }));

    const experiments = this.experiments
      .list(projectId)
      .slice(0, 6)
      .map((experiment) => ({
        name: experiment.name,
        status: experiment.status,
        outcome: experiment.outcome,
        positive: experiment.summary.positive,
        negative: experiment.summary.negative,
        ambiguous: experiment.summary.ambiguous,
        keyBehaviors: experiment.summary.keyBehaviors.slice(0, 3)
      }));

    const seenCandidates = new Set<string>();
    const rejectedCandidates = this.search
      .run(state)
      .labs.flatMap((lab) => lab.previousTests)
      .filter((note) => !note.contextChanged && note.status === "rejected")
      .filter((note) => {
        if (seenCandidates.has(note.sourceId)) return false;
        seenCandidates.add(note.sourceId);
        return true;
      })
      .slice(0, 6)
      .map((note) => ({
        label: note.label,
        status: note.status,
        signature: note.signature,
        summary: note.summary
      }));

    const rollbackRows = this.database.db
      .prepare(
        `SELECT revision, state_json, source_id, created_at
         FROM graph_revisions
         WHERE project_id = ? AND cause = 'rollback'
         ORDER BY revision DESC
         LIMIT 3`
      )
      .all(projectId) as RollbackRow[];
    const rollbacks = rollbackRows.map((row) => {
      const snapshot = parseJson<GraphState | null>(row.state_json, null);
      const restoredRevision = Number(row.source_id);
      const superseded = snapshot
        ? `回退后主线为 r${Number(row.revision)}；历史实验与证据保留但按恢复状态重新判定。`
        : `回退后主线为 r${Number(row.revision)}。`;
      return {
        revision: Number(row.revision),
        restoredRevision,
        summary: superseded
      };
    });
    const gateBlockers = evaluateGates(
      state.nodes,
      state.edges,
      freshnessList,
      state.project.revision,
      this.evidence.evaluationContext(projectId)
    )
      .filter((gate) => gate.status !== "passed")
      .flatMap((gate) =>
        [...gate.blockers, ...gate.warnings].map((item) => ({
          gate: gate.gate,
          status: gate.status,
          code: item.code,
          title: item.title,
          fix: item.fix ?? ""
        }))
      )
      .slice(0, 8);

    return {
      asOfRevision: state.project.revision,
      freshEvidence,
      experiments,
      rejectedCandidates,
      rollbacks,
      gateBlockers,
      research: this.research?.directorContext(projectId) ?? null
    };
  }
}
