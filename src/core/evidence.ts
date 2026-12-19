import { createHash, randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { GraphService, GraphState } from "./graph.js";
import { EvidenceFreshness, evaluateGates, GateEvaluationContext } from "./rules.js";
import {
  EvidenceKind,
  EvidenceReport,
  EvidenceReportSchema,
  GateEvaluation
} from "./schema.js";

type EvidenceRow = {
  project_id: string;
  id: string;
  scenario_id: string | null;
  graph_revision: number;
  kind: EvidenceKind;
  status: EvidenceReport["status"];
  subject_ids_json: string;
  dependency_ids_json: string;
  dependency_digest: string;
  environment_digest: string;
  artifact_uri: string;
  artifact_sha256: string;
  report_json: string;
  created_at: string;
};

export function stableHash(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export function dependencyDigestForState(
  state: GraphState,
  subjectIds: string[],
  dependencyIds: string[] = []
): string {
  const ids = new Set([...subjectIds, ...dependencyIds]);
  const nodes = state.nodes.filter((node) => ids.has(node.id)).map((node) => {
    const systemModel = node.data.systemModel;
    if (!systemModel || typeof systemModel !== "object") return node;
    const semanticModel = structuredClone(systemModel as {
      flow?: { nodes?: Array<Record<string, unknown>> };
      analysis?: unknown;
    });
    for (const modelNode of semanticModel.flow?.nodes ?? []) {
      delete modelNode.x;
      delete modelNode.y;
      delete modelNode.color;
    }
    delete semanticModel.analysis;
    return {
      ...node,
      data: {
        ...node.data,
        systemModel: semanticModel
      }
    };
  });
  const edges = state.edges.filter((edge) => ids.has(edge.from) || ids.has(edge.to));
  return stableHash({ nodes, edges });
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(",")}}`;
}

function mapEvidence(row: EvidenceRow): EvidenceReport {
  return {
    id: row.id,
    scenarioId: row.scenario_id,
    graphRevision: Number(row.graph_revision),
    kind: row.kind,
    status: row.status,
    subjectIds: parseJson(row.subject_ids_json, []),
    dependencyIds: parseJson(row.dependency_ids_json, []),
    dependencyDigest: row.dependency_digest,
    environmentDigest: row.environment_digest,
    artifactUri: row.artifact_uri,
    artifactSha256: row.artifact_sha256,
    report: parseJson(row.report_json, {}),
    createdAt: row.created_at
  };
}

export class EvidenceService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly gateContext?: (projectId: string) => GateEvaluationContext
  ) {}

  dependencyDigest(projectId: string, subjectIds: string[], dependencyIds: string[] = []): string {
    return dependencyDigestForState(this.graph.getState(projectId), subjectIds, dependencyIds);
  }

  attach(projectId: string, input: Omit<EvidenceReport, "id" | "dependencyDigest" | "createdAt"> & { id?: string; dependencyDigestOverride?: string }): EvidenceReport {
    const id = input.id ?? `ev_${randomUUID().slice(0, 10)}`;
    const createdAt = nowIso();
    const report = EvidenceReportSchema.parse({
      ...input,
      id,
      createdAt
    });
    const dependencyDigest =
      input.dependencyDigestOverride ?? this.dependencyDigest(projectId, report.subjectIds, report.dependencyIds);
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO evidence(
             project_id,id,scenario_id,graph_revision,kind,status,subject_ids_json,dependency_ids_json,dependency_digest,
             environment_digest,artifact_uri,artifact_sha256,report_json,created_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          projectId,
          report.id,
          report.scenarioId ?? null,
          report.graphRevision ?? 0,
          report.kind,
          report.status,
          JSON.stringify(report.subjectIds),
          JSON.stringify(report.dependencyIds),
          dependencyDigest,
          report.environmentDigest,
          report.artifactUri,
          report.artifactSha256,
          JSON.stringify(report.report),
          createdAt
        );
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Verifier AI", "evidence.attach", report.id, report, createdAt);
    });
    return { ...report, dependencyDigest };
  }

  list(projectId: string): EvidenceReport[] {
    const rows = this.database.db
      .prepare("SELECT * FROM evidence WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(projectId) as EvidenceRow[];
    return rows.map(mapEvidence);
  }

  freshness(projectId: string): EvidenceFreshness[] {
    return this.list(projectId).filter((item) => !item.scenarioId).map((item) => ({
      id: item.id,
      kind: item.kind,
      status: item.status,
      fresh:
        item.dependencyDigest === this.dependencyDigest(projectId, item.subjectIds, item.dependencyIds),
      subjectIds: item.subjectIds
    }));
  }

  evaluationContext(projectId: string): GateEvaluationContext | undefined {
    return this.gateContext?.(projectId);
  }

  promoteScenarioEvidence(
    scenarioId: string,
    projectId: string,
    promotedRevision: number,
    acceptedScenarioRevision = promotedRevision
  ): string[] {
    const state = this.graph.getState(projectId);
    const rows = this.database.db
      .prepare("SELECT * FROM evidence WHERE project_id = ? AND scenario_id = ?")
      .all(projectId, scenarioId) as EvidenceRow[];
    const promoted: string[] = [];
    this.database.transaction(() => {
      for (const row of rows) {
        if (Number(row.graph_revision) !== acceptedScenarioRevision) continue;
        const item = mapEvidence(row);
        const digest = dependencyDigestForState(state, item.subjectIds, item.dependencyIds);
        this.database.db
          .prepare(
            "UPDATE evidence SET scenario_id = NULL, graph_revision = ?, dependency_digest = ? WHERE project_id = ? AND id = ?"
          )
          .run(promotedRevision, digest, projectId, item.id);
        promoted.push(item.id);
      }
    });
    return promoted;
  }

  gates(projectId: string): GateEvaluation[] {
    const state = this.graph.getState(projectId);
    return evaluateGates(
      state.nodes,
      state.edges,
      this.freshness(projectId),
      state.project.revision,
      this.gateContext?.(projectId)
    );
  }

  markStaleAudit(projectId: string): void {
    const stale = this.freshness(projectId).filter((item) => !item.fresh);
    if (stale.length) {
      this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Rules Engine", "evidence.stale", "multiple", stale);
    }
  }
}
