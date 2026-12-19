import { randomUUID } from "node:crypto";
import path from "node:path";
import { DirectorProposal } from "../agent/director.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { dependencyDigestForState, EvidenceService, stableHash } from "./evidence.js";
import { applyOperations, GraphService, GraphState, RevisionConflictError, validateSystemModels } from "./graph.js";
import { evaluateGates, validateGraph } from "./rules.js";
import { DesignPatch, DesignPatchSchema, GateEvaluation } from "./schema.js";
import { analyzeSimulation, SimulationReport } from "./simulation.js";

type SketchRow = {
  id: string;
  project_id: string;
  prompt: string;
  proposal_json: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type ScenarioRow = {
  id: string;
  project_id: string;
  name: string;
  base_revision: number;
  baseline_json: string;
  patches_json: string;
  status: string;
  promoted_revision: number | null;
  rolled_back_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SketchRecord = {
  id: string;
  projectId: string;
  prompt: string;
  proposal: DirectorProposal;
  status: "open" | "used" | "abandoned";
  createdAt: string;
  updatedAt: string;
};

export type IterationImpact = {
  addedNodes: string[];
  removedNodes: string[];
  updatedNodes: string[];
  addedEdges: string[];
  removedEdges: string[];
  invalidatedEvidence: string[];
  gateBefore: Record<string, string>;
  gateAfter: Record<string, string>;
  changedGates: string[];
};

export type ScenarioPreview = {
  id: string;
  projectId: string;
  name: string;
  baseRevision: number;
  previewRevision: number;
  layerCount: number;
  status: "open" | "committed" | "abandoned" | "rolled_back";
  promotedRevision: number | null;
  rolledBackAt: string | null;
  patches: DirectorProposal["patch"][];
  state: GraphState;
  findings: ReturnType<typeof validateGraph>;
  gates: GateEvaluation[];
  simulation: SimulationReport | null;
  impact: IterationImpact;
  createdAt: string;
  updatedAt: string;
};

function mapSketch(row: SketchRow): SketchRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    prompt: row.prompt,
    proposal: parseJson(row.proposal_json, {} as DirectorProposal),
    status: row.status as SketchRecord["status"],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function nodeFingerprint(node: GraphState["nodes"][number]): string {
  return stableHash({ type: node.type, title: node.title, subtitle: node.subtitle, status: node.status, data: node.data });
}

function semanticStateFingerprint(state: Pick<GraphState, "nodes" | "edges">): string {
  return stableHash({
    nodes: [...state.nodes]
      .map((node) => ({
        id: node.id,
        type: node.type,
        title: node.title,
        subtitle: node.subtitle,
        status: node.status,
        data: node.data
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...state.edges]
      .map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, type: edge.type }))
      .sort((a, b) => a.id.localeCompare(b.id))
  });
}

function assertMeaningfulLayer(state: GraphState, patch: DesignPatch, label: string): void {
  const next = applyOperations(state.nodes, state.edges, patch);
  const before = semanticStateFingerprint(state);
  const after = semanticStateFingerprint({ nodes: next.nodes, edges: next.edges });
  if (before === after) {
    throw new Error(`${label}没有改变节点、关系或机制参数，不能作为新的迭代层。`);
  }
}

function diffState(before: GraphState, after: GraphState): Pick<IterationImpact, "addedNodes" | "removedNodes" | "updatedNodes" | "addedEdges" | "removedEdges"> {
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, stableHash({ from: edge.from, to: edge.to, type: edge.type })]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, stableHash({ from: edge.from, to: edge.to, type: edge.type })]));
  return {
    addedNodes: [...afterNodes.keys()].filter((id) => !beforeNodes.has(id)),
    removedNodes: [...beforeNodes.keys()].filter((id) => !afterNodes.has(id)),
    updatedNodes: [...afterNodes.keys()].filter((id) => beforeNodes.has(id) && nodeFingerprint(beforeNodes.get(id)!) !== nodeFingerprint(afterNodes.get(id)!)),
    addedEdges: [...afterEdges.keys()].filter((id) => !beforeEdges.has(id)),
    removedEdges: [...beforeEdges.keys()].filter((id) => !afterEdges.has(id))
  };
}

export class IterationService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService
  ) {}

  workspaceFor(projectId: string): string {
    return (
      this.graph.getProject(projectId).workspacePath ??
      path.join(process.cwd(), ".foundry", "fallback-workspaces", projectId)
    );
  }

  saveSketch(projectId: string, prompt: string, proposal: DirectorProposal): SketchRecord {
    const id = `sketch_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    const parsed = DesignPatchSchema.parse(proposal.patch);
    const normalized = { ...proposal, patch: parsed };
    this.database.db
      .prepare(
        `INSERT INTO sketches(id,project_id,prompt,proposal_json,status,created_at,updated_at)
         VALUES (?,?,?,?, 'open', ?, ?)`
      )
      .run(id, projectId, prompt, JSON.stringify(normalized), timestamp, timestamp);
    return this.getSketch(id);
  }

  getSketch(id: string): SketchRecord {
    const row = this.database.db.prepare("SELECT * FROM sketches WHERE id = ?").get(id) as SketchRow | undefined;
    if (!row) throw new Error(`Unknown sketch: ${id}`);
    return mapSketch(row);
  }

  listSketches(projectId: string): SketchRecord[] {
    const rows = this.database.db.prepare("SELECT * FROM sketches WHERE project_id = ? ORDER BY created_at DESC").all(projectId) as SketchRow[];
    return rows.map(mapSketch);
  }

  createScenario(input: { projectId: string; name: string; proposal: DirectorProposal; sketchId?: string }): ScenarioPreview {
    const state = this.graph.getState(input.projectId);
    const patch = DesignPatchSchema.parse(input.proposal.patch);
    if (patch.baseRevision !== state.project.revision) {
      throw new RevisionConflictError(patch.baseRevision, state.project.revision);
    }
    assertMeaningfulLayer(state, patch, "场景补丁");
    const id = `scenario_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO scenarios(id,project_id,name,base_revision,baseline_json,patches_json,status,created_at,updated_at)
           VALUES (?,?,?,?,?,?, 'open', ?, ?)`
        )
        .run(id, input.projectId, input.name, state.project.revision, JSON.stringify(state), JSON.stringify([patch]), timestamp, timestamp);
      if (input.sketchId) {
        this.database.db.prepare("UPDATE sketches SET status = 'used', updated_at = ? WHERE id = ?").run(timestamp, input.sketchId);
      }
      this.graph.appendAudit(input.projectId, state.project.revision, "Director AI", "scenario.create", id, { name: input.name, patchId: patch.id }, timestamp);
    });
    return this.getScenario(id);
  }

  createScenarioFromSketch(projectId: string, sketchId: string, name?: string): ScenarioPreview {
    const sketch = this.getSketch(sketchId);
    if (sketch.projectId !== projectId) throw new Error("Sketch belongs to another project.");
    return this.createScenario({ projectId, name: name ?? sketch.proposal.patch.title, proposal: sketch.proposal, sketchId });
  }

  addLayer(scenarioId: string, proposal: DirectorProposal): ScenarioPreview {
    const preview = this.getScenario(scenarioId);
    if (preview.status !== "open") throw new Error("Only open scenarios accept new layers.");
    const patch = DesignPatchSchema.parse(proposal.patch);
    if (patch.baseRevision !== preview.previewRevision) {
      throw new RevisionConflictError(patch.baseRevision, preview.previewRevision);
    }
    assertMeaningfulLayer(preview.state, patch, "新补丁层");
    const patches = [...preview.patches, patch];
    return this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE scenarios SET patches_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(patches), nowIso(), scenarioId);
      this.graph.appendAudit(preview.projectId, preview.baseRevision, "Director AI", "scenario.layer", scenarioId, { patchId: patch.id });
      return this.getScenario(scenarioId);
    });
  }

  promote(scenarioId: string): { state: GraphState; gates: GateEvaluation[] } {
    return this.database.transaction(() => this.promoteInTransaction(scenarioId));
  }

  private promoteInTransaction(scenarioId: string): { state: GraphState; gates: GateEvaluation[] } {
    const scenario = this.getScenario(scenarioId);
    if (scenario.status !== "open") throw new Error("Scenario is not open.");
    const project = this.graph.getProject(scenario.projectId);
    if (project.revision !== scenario.baseRevision) {
      throw new RevisionConflictError(scenario.baseRevision, project.revision);
    }
    const first = scenario.patches[0];
    const combined = DesignPatchSchema.parse({
      id: `promote_${scenario.id}`,
      baseRevision: project.revision,
      title: scenario.name,
      rationale: scenario.patches.map((patch) => patch.rationale).join(" / "),
      confidence: Math.min(...scenario.patches.map((patch) => patch.confidence)),
      assumptions: [...new Set(scenario.patches.flatMap((patch) => patch.assumptions))],
      operations: scenario.patches.flatMap((patch) => patch.operations)
    });
    const state = this.graph.applyPatch(scenario.projectId, { ...combined, title: first.title || scenario.name }, "User via Iteration Lab");
    this.evidence.promoteScenarioEvidence(
      scenario.id,
      scenario.projectId,
      state.project.revision,
      scenario.previewRevision
    );
    const timestamp = nowIso();
    this.database.db
      .prepare(
        "UPDATE scenarios SET status = 'committed', promoted_revision = ?, rolled_back_at = NULL, updated_at = ? WHERE id = ?"
      )
      .run(state.project.revision, timestamp, scenarioId);
    this.database.db
      .prepare(
        "UPDATE experiments SET status = 'abandoned', updated_at = ? WHERE scenario_id = ? AND status IN ('planned', 'running')"
      )
      .run(timestamp, scenarioId);
    return { state, gates: this.evidence.gates(scenario.projectId) };
  }

  rollbackLast(projectId: string, expectedRevision: number): {
    state: GraphState;
    gates: GateEvaluation[];
    rolledBackFrom: number;
    restoredRevision: number;
  } {
    const target = this.graph.rollbackTarget(projectId);
    if (!target) throw new Error("No earlier revision snapshot is available to roll back to.");
    const state = this.graph.rollbackLast(projectId, expectedRevision);
    return {
      state,
      gates: this.evidence.gates(projectId),
      rolledBackFrom: target.currentRevision,
      restoredRevision: target.targetRevision
    };
  }

  abandon(scenarioId: string): ScenarioPreview {
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE scenarios SET status = 'abandoned', updated_at = ? WHERE id = ?")
        .run(timestamp, scenarioId);
      this.database.db
        .prepare(
          "UPDATE experiments SET status = 'abandoned', updated_at = ? WHERE scenario_id = ? AND status IN ('planned', 'running')"
        )
        .run(timestamp, scenarioId);
    });
    return this.getScenario(scenarioId);
  }

  getScenario(id: string): ScenarioPreview {
    const row = this.database.db.prepare("SELECT * FROM scenarios WHERE id = ?").get(id) as ScenarioRow | undefined;
    if (!row) throw new Error(`Unknown scenario: ${id}`);
    const baseline = parseJson<GraphState>(row.baseline_json, this.graph.getState(row.project_id));
    const rawPatches = parseJson<unknown[]>(row.patches_json, []);
    const patches = rawPatches.map((patch) => DesignPatchSchema.parse(patch));
    let state = structuredClone(baseline);
    for (const patch of patches) {
      const next = applyOperations(state.nodes, state.edges, patch);
      state = {
        project: { ...state.project, revision: state.project.revision + 1 },
        nodes: next.nodes,
        edges: next.edges
      };
    }
    const previewRevision = baseline.project.revision + patches.length;
    const evidenceRecords = this.evidence.list(row.project_id);
    const freshness = evidenceRecords.map((item) => ({
      id: item.id,
      kind: item.kind,
      status: item.status,
      fresh:
        item.dependencyDigest === dependencyDigestForState(state, item.subjectIds, item.dependencyIds),
      subjectIds: item.subjectIds
    }));
    const findings = [...validateGraph(state.nodes, state.edges, freshness), ...validateSystemModels(state.nodes)];
    const gates = evaluateGates(state.nodes, state.edges, freshness, previewRevision);
    const mainState = this.graph.getState(row.project_id);
    const gateBefore = Object.fromEntries(this.evidence.gates(row.project_id).map((gate) => [gate.gate, gate.status]));
    const gateAfter = Object.fromEntries(gates.map((gate) => [gate.gate, gate.status]));
    const diff = diffState(baseline, state);
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      baseRevision: Number(row.base_revision),
      previewRevision,
      layerCount: patches.length,
      status: row.status as ScenarioPreview["status"],
      promotedRevision: row.promoted_revision === null ? null : Number(row.promoted_revision),
      rolledBackAt: row.rolled_back_at,
      patches,
      state,
      findings,
      gates,
      simulation: analyzeSimulation(state),
      impact: {
        ...diff,
        invalidatedEvidence: freshness.filter((item) => !item.fresh).map((item) => item.id),
        gateBefore,
        gateAfter,
        changedGates: Object.keys(gateAfter).filter((gate) => gateBefore[gate] !== gateAfter[gate])
      },
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  previewPatchImpact(
    projectId: string,
    rawPatch: unknown
  ): {
    patch: DesignPatch;
    state: GraphState;
    findings: ReturnType<typeof validateGraph>;
    gates: GateEvaluation[];
    impact: IterationImpact;
  } {
    const baseline = this.graph.getState(projectId);
    const patch = DesignPatchSchema.parse(rawPatch);
    if (patch.baseRevision !== baseline.project.revision) {
      throw new RevisionConflictError(patch.baseRevision, baseline.project.revision);
    }
    const next = applyOperations(baseline.nodes, baseline.edges, patch);
    const state: GraphState = {
      project: { ...baseline.project, revision: baseline.project.revision + 1 },
      nodes: next.nodes,
      edges: next.edges
    };
    // Main-line previews only consider evidence bound to main. Scenario evidence is
    // evaluated inside its own preview and must never leak into a dry-run of main.
    const evidenceRecords = this.evidence.list(projectId).filter((item) => !item.scenarioId);
    const freshness = evidenceRecords.map((item) => ({
      id: item.id,
      kind: item.kind,
      status: item.status,
      fresh: item.dependencyDigest === dependencyDigestForState(state, item.subjectIds, item.dependencyIds),
      subjectIds: item.subjectIds
    }));
    const findings = [...validateGraph(state.nodes, state.edges, freshness), ...validateSystemModels(state.nodes)];
    const gates = evaluateGates(
      state.nodes,
      state.edges,
      freshness,
      state.project.revision,
      this.evidence.evaluationContext(projectId)
    );
    const gateBefore = Object.fromEntries(this.evidence.gates(projectId).map((gate) => [gate.gate, gate.status]));
    const gateAfter = Object.fromEntries(gates.map((gate) => [gate.gate, gate.status]));
    const diff = diffState(baseline, state);
    return {
      patch,
      state,
      findings,
      gates,
      impact: {
        ...diff,
        invalidatedEvidence: freshness.filter((item) => !item.fresh).map((item) => item.id),
        gateBefore,
        gateAfter,
        changedGates: Object.keys(gateAfter).filter((gate) => gateBefore[gate] !== gateAfter[gate])
      }
    };
  }

  listScenarios(projectId: string): ScenarioPreview[] {
    const rows = this.database.db.prepare("SELECT id FROM scenarios WHERE project_id = ? ORDER BY created_at DESC").all(projectId) as Array<{ id: string }>;
    return rows.map((row) => this.getScenario(row.id));
  }
}
