import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import {
  DesignPatch,
  DesignPatchSchema,
  GraphEdge,
  GraphNode,
  Project,
  RuleFinding
} from "./schema.js";
import { validateGraph } from "./rules.js";
import { validateSystemModel } from "./system-model.js";

type NodeRow = {
  project_id: string;
  id: string;
  type: GraphNode["type"];
  title: string;
  subtitle: string;
  status: GraphNode["status"];
  data_json: string;
  created_at: string;
  updated_at: string;
};

type EdgeRow = {
  project_id: string;
  id: string;
  from_id: string;
  to_id: string;
  type: GraphEdge["type"];
  created_at: string;
};

type ProjectRow = {
  id: string;
  name: string;
  description: string;
  is_sample: number;
  archived_at: string | null;
  workspace_path: string | null;
  stage: string;
  revision: number;
  created_at: string;
  updated_at: string;
};

type RevisionRow = {
  project_id: string;
  revision: number;
  state_json: string;
  cause: string;
  source_id: string;
  actor: string;
  created_at: string;
};

export type GraphState = {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type GraphRevisionCause = "project.create" | "patch" | "rollback" | "backfill";

export type GraphRevision = {
  revision: number;
  cause: GraphRevisionCause;
  sourceId: string;
  actor: string;
  createdAt: string;
  current: boolean;
};

export class RevisionConflictError extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number
  ) {
    super(`Patch is based on revision ${expected}, but project is at revision ${actual}.`);
    this.name = "RevisionConflictError";
  }
}

export class GraphValidationError extends Error {
  constructor(readonly findings: RuleFinding[]) {
    super(`Patch introduces ${findings.length} hard rule violation(s).`);
    this.name = "GraphValidationError";
  }
}

function mapNode(row: NodeRow): GraphNode {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    subtitle: row.subtitle,
    status: row.status,
    data: parseJson(row.data_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapEdge(row: EdgeRow): GraphEdge {
  return {
    id: row.id,
    from: row.from_id,
    to: row.to_id,
    type: row.type,
    createdAt: row.created_at
  };
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    isSample: Boolean(row.is_sample),
    archivedAt: row.archived_at ?? null,
    workspacePath: row.workspace_path ?? null,
    stage: row.stage,
    revision: Number(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function findingKey(finding: RuleFinding): string {
  return `${finding.code}:${[...finding.nodeIds].sort().join(",")}`;
}

export function validateSystemModels(nodes: GraphNode[]): RuleFinding[] {
  const findings: RuleFinding[] = [];
  for (const node of nodes) {
    if (node.data.systemModel === undefined) continue;
    try {
      for (const diagnostic of validateSystemModel(node.data.systemModel as never)) {
        if (diagnostic.severity !== "hard") continue;
        findings.push({
          code: diagnostic.code,
          severity: "hard",
          title: diagnostic.title,
          message: diagnostic.message,
          nodeIds: [node.id],
          fix: "打开 Systems & Numbers Studio，修复数据定义、公式引用或流图结构后再提交修订。"
        });
      }
    } catch (error) {
      findings.push({
        code: "SYS-SCHEMA",
        severity: "hard",
        title: "系统数值模型结构无效",
        message: error instanceof Error ? error.message : String(error),
        nodeIds: [node.id],
        fix: "在 Systems & Numbers Studio 重新保存合法的系统模型。"
      });
    }
  }
  return findings;
}

export class GraphService {
  private readonly appRoot?: string;

  constructor(private readonly database: FoundryDatabase, appRoot?: string) {
    this.appRoot =
      appRoot ??
      (database.filePath !== ":memory:" ? path.dirname(path.dirname(database.filePath)) : undefined);
    this.markBuiltInSamples();
    this.backfillWorkspaces();
    for (const project of this.listProjects()) {
      const existing = this.database.db
        .prepare("SELECT 1 FROM graph_revisions WHERE project_id = ? AND revision = ?")
        .get(project.id, project.revision);
      if (!existing) {
        this.writeRevisionSnapshot(this.getState(project.id), "backfill", "", "System");
      }
    }
  }

  createProject(
    name: string,
    id = `project_${randomUUID().slice(0, 8)}`,
    options: { description?: string; isSample?: boolean; workspacePath?: string } = {}
  ): Project {
    const normalizedName = name.trim();
    if (!normalizedName) throw new Error("Project name is required.");
    const workspacePath = this.resolveWorkspacePath(
      id,
      options.isSample === true,
      options.workspacePath
    );
    const timestamp = nowIso();
    const initialStage = options.isSample === true ? "G0" : "R0";
    const project: Project = {
      id,
      name: normalizedName,
      description: options.description?.trim() ?? "",
      isSample: options.isSample === true,
      archivedAt: null,
      workspacePath,
      stage: initialStage,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO projects(id, name, description, is_sample, archived_at, workspace_path, stage, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, 1, ?, ?)`
        )
        .run(id, normalizedName, project.description, project.isSample ? 1 : 0, workspacePath, initialStage, timestamp, timestamp);
      this.writeRevisionSnapshot({ project, nodes: [], edges: [] }, "project.create", id, "System", timestamp);
    });
    return project;
  }

  getProject(projectId: string): Project {
    const row = this.database.db
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(projectId) as ProjectRow | undefined;
    if (!row) throw new Error(`Unknown project: ${projectId}`);
    return mapProject(row);
  }

  listProjects(includeArchived = true): Project[] {
    const rows = this.database.db
      .prepare(
        includeArchived
          ? "SELECT * FROM projects ORDER BY updated_at DESC"
          : "SELECT * FROM projects WHERE archived_at IS NULL ORDER BY updated_at DESC"
      )
      .all() as ProjectRow[];
    return rows.map(mapProject);
  }

  private markBuiltInSamples(): void {
    const samples = [
      ["demo_ember", "示例模板：余烬热量、停手、释放与破绽窗口的资源管理微实验。"],
      ["holdout_lantern_jug", "示例模板：双壶量水的规划谜题与 BFS 最短路径验证。"],
      ["demo_pulse", "示例模板：单键节拍时机、移动目标与命中窗口实验。"]
    ] as const;
    const update = this.database.db.prepare(
      "UPDATE projects SET is_sample = 1, description = ? WHERE id = ?"
    );
    for (const [id, description] of samples) update.run(description, id);
  }

  private defaultWorkspacePath(projectId: string, isSample: boolean): string | null {
    if (!this.appRoot) return null;
    return isSample
      ? path.join(this.appRoot, ".foundry", "sample-workspaces", projectId)
      : path.join(this.appRoot, "workspaces", projectId);
  }

  private normalizeWorkspacePath(projectId: string, rawPath: string): string {
    const trimmed = rawPath.trim();
    if (!trimmed) throw new Error("项目目录不能为空。");
    if (!path.isAbsolute(trimmed)) throw new Error("项目目录必须使用绝对路径。");
    const normalized = path.resolve(trimmed);
    const root = normalized === path.parse(normalized).root;
    if (root) throw new Error("不能把磁盘根目录直接作为项目目录。");
    try {
      const stats = statSync(normalized);
      if (!stats.isDirectory()) throw new Error("项目目录路径指向了文件。");
    } catch (error) {
      if (error instanceof Error && error.message.includes("指向了文件")) throw error;
    }
    mkdirSync(normalized, { recursive: true });
    const duplicate = this.database.db
      .prepare(
        `SELECT id, name FROM projects
         WHERE lower(workspace_path) = lower(?) AND id != ? AND is_sample = 0 LIMIT 1`
      )
      .get(normalized, projectId) as { id: string; name: string } | undefined;
    if (duplicate) throw new Error(`该目录已被项目「${duplicate.name}」使用。`);
    return normalized;
  }

  private resolveWorkspacePath(projectId: string, isSample: boolean, requested?: string): string | null {
    if (isSample) {
      const samplePath = this.defaultWorkspacePath(projectId, true);
      if (samplePath) mkdirSync(samplePath, { recursive: true });
      return samplePath;
    }
    if (requested?.trim()) return this.normalizeWorkspacePath(projectId, requested);
    const defaultPath = this.defaultWorkspacePath(projectId, false);
    if (defaultPath) mkdirSync(defaultPath, { recursive: true });
    return defaultPath;
  }

  private backfillWorkspaces(): void {
    const rows = this.database.db
      .prepare("SELECT id, is_sample, workspace_path FROM projects WHERE workspace_path IS NULL OR workspace_path = ''")
      .all() as Array<{ id: string; is_sample: number; workspace_path: string | null }>;
    const update = this.database.db.prepare("UPDATE projects SET workspace_path = ? WHERE id = ?");
    for (const row of rows) {
      const workspace = this.defaultWorkspacePath(row.id, Boolean(row.is_sample));
      if (!workspace) continue;
      mkdirSync(workspace, { recursive: true });
      update.run(workspace, row.id);
    }
  }

  updateProjectWorkspace(projectId: string, rawPath: string): Project {
    const current = this.getProject(projectId);
    if (current.isSample) throw new Error("示例项目使用内部模板目录，不可修改。");
    const workspacePath = this.normalizeWorkspacePath(projectId, rawPath);
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE projects SET workspace_path = ?, updated_at = ? WHERE id = ?")
        .run(workspacePath, timestamp, projectId);
      this.appendAudit(
        projectId,
        current.revision,
        "User via Project Center",
        "project.workspace",
        projectId,
        { from: current.workspacePath, to: workspacePath },
        timestamp
      );
    });
    return this.getProject(projectId);
  }

  private normalizeProjectName(projectId: string | null, rawName: string): string {
    const name = rawName.trim();
    if (!name) throw new Error("项目名称不能为空。");
    if (name.length > 80) throw new Error("项目名称不能超过 80 个字符。");
    const duplicate = this.database.db
      .prepare(
        `SELECT id FROM projects
         WHERE lower(name) = lower(?) AND (? IS NULL OR id != ?) LIMIT 1`
      )
      .get(name, projectId, projectId) as { id: string } | undefined;
    if (duplicate) throw new Error(`已存在同名项目：${name}`);
    return name;
  }

  getActiveProjectId(): string | null {
    const row = this.database.db
      .prepare("SELECT value FROM meta WHERE key = 'active_project_id'")
      .get() as { value: string } | undefined;
    if (!row?.value) return null;
    const project = this.database.db
      .prepare("SELECT archived_at FROM projects WHERE id = ?")
      .get(row.value) as { archived_at: string | null } | undefined;
    if (!project || project.archived_at) {
      this.database.db.prepare("DELETE FROM meta WHERE key = 'active_project_id'").run();
      return null;
    }
    return row.value;
  }

  setActiveProjectId(projectId: string): Project {
    const project = this.getProject(projectId);
    if (project.archivedAt) throw new Error("归档项目不能设为当前项目，请先恢复。");
    this.database.db
      .prepare(
        `INSERT INTO meta(key, value) VALUES ('active_project_id', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(projectId);
    return project;
  }

  renameProject(projectId: string, rawName: string): Project {
    return this.updateProjectMeta(projectId, { name: rawName });
  }

  updateProjectMeta(projectId: string, input: { name?: string; description?: string }): Project {
    const current = this.getProject(projectId);
    if (current.isSample) throw new Error("示例项目不可修改；请以它为模板新建项目。");
    if (typeof input.name !== "string" && typeof input.description !== "string") {
      throw new Error("没有需要更新的项目信息。");
    }
    const name = typeof input.name === "string" ? this.normalizeProjectName(projectId, input.name) : current.name;
    let description = current.description;
    if (typeof input.description === "string") {
      description = input.description.trim();
      if (description.length > 400) throw new Error("项目说明不能超过 400 个字符。");
    }
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?")
        .run(name, description, timestamp, projectId);
      this.appendAudit(
        projectId,
        current.revision,
        "User via Project Center",
        name === current.name ? "project.update" : "project.rename",
        projectId,
        { name: { from: current.name, to: name }, descriptionChanged: description !== current.description },
        timestamp
      );
    });
    return this.getProject(projectId);
  }

  archiveProject(projectId: string): Project {
    const current = this.getProject(projectId);
    if (current.isSample) throw new Error("示例项目不可归档。");
    if (current.archivedAt) return current;
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ?")
        .run(timestamp, timestamp, projectId);
      if (this.getActiveProjectId() === projectId) {
        this.database.db.prepare("DELETE FROM meta WHERE key = 'active_project_id'").run();
      }
      this.appendAudit(projectId, current.revision, "User via Project Center", "project.archive", projectId, {}, timestamp);
    });
    return this.getProject(projectId);
  }

  restoreProject(projectId: string): Project {
    const current = this.getProject(projectId);
    if (!current.archivedAt) return current;
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE projects SET archived_at = NULL, updated_at = ? WHERE id = ?")
        .run(timestamp, projectId);
      this.appendAudit(projectId, current.revision, "User via Project Center", "project.restore", projectId, {}, timestamp);
    });
    return this.getProject(projectId);
  }

  deleteProject(projectId: string, confirmation: string): void {
    const current = this.getProject(projectId);
    if (current.isSample) throw new Error("示例项目不可永久删除。");
    if (!current.archivedAt) throw new Error("项目必须先归档，才能永久删除。");
    if (confirmation !== current.name) throw new Error("确认名称与项目名不一致，未删除。");
    this.database.transaction(() => {
      this.database.db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
      if (this.getActiveProjectId() === projectId) {
        this.database.db.prepare("DELETE FROM meta WHERE key = 'active_project_id'").run();
      }
    });
  }

  cloneProject(templateId: string, rawName: string, description = "", workspacePath?: string): Project {
    const source = this.getState(templateId);
    const name = this.normalizeProjectName(null, rawName);
    return this.database.transaction(() => {
      const project = this.createProject(name, `project_${randomUUID().slice(0, 8)}`, {
        description: description.trim() || `基于「${source.project.name}」模板创建`,
        isSample: false,
        workspacePath
      });
      if (!source.nodes.length) return project;
      this.applyPatch(
        project.id,
        {
          id: `patch_template_${randomUUID().slice(0, 8)}`,
          baseRevision: 1,
          title: `从「${source.project.name}」模板建立项目`,
          rationale: "只复制意图图与关系，不复制示例的实验、证据、场景或运行记录。",
          confidence: 0.8,
          assumptions: [],
          operations: [
            ...source.nodes.map((node) => ({
              kind: "add_node" as const,
              node: {
                id: node.id,
                type: node.type,
                title: node.title,
                subtitle: node.subtitle,
                data: structuredClone(node.data)
              }
            })),
            ...source.edges.map((edge) => ({
              kind: "add_edge" as const,
              edge: { id: edge.id, from: edge.from, to: edge.to, type: edge.type }
            })),
            ...(source.nodes.some((node) => node.type === "charter")
              ? [
                  {
                    kind: "update_node" as const,
                    id: source.nodes.find((node) => node.type === "charter")!.id,
                    title: name
                  }
                ]
              : [])
          ]
        },
        "User via Project Center"
      );
      return this.getProject(project.id);
    });
  }

  getNodes(projectId: string): GraphNode[] {
    const rows = this.database.db
      .prepare("SELECT * FROM graph_nodes WHERE project_id = ? ORDER BY created_at, id")
      .all(projectId) as NodeRow[];
    return rows.map(mapNode);
  }

  getEdges(projectId: string): GraphEdge[] {
    const rows = this.database.db
      .prepare("SELECT * FROM graph_edges WHERE project_id = ? ORDER BY created_at, id")
      .all(projectId) as EdgeRow[];
    return rows.map(mapEdge);
  }

  getState(projectId: string): GraphState {
    return { project: this.getProject(projectId), nodes: this.getNodes(projectId), edges: this.getEdges(projectId) };
  }

  previewPatch(projectId: string, rawPatch: unknown): { patch: DesignPatch; state: GraphState; findings: RuleFinding[] } {
    const state = this.getState(projectId);
    const patch = DesignPatchSchema.parse(rawPatch);
    if (patch.baseRevision !== state.project.revision) {
      throw new RevisionConflictError(patch.baseRevision, state.project.revision);
    }
    const next = applyOperations(state.nodes, state.edges, patch);
    const findings = [...validateGraph(next.nodes, next.edges), ...validateSystemModels(next.nodes)];
    return {
      patch,
      state: { project: { ...state.project, revision: state.project.revision + 1 }, ...next },
      findings
    };
  }

  applyPatch(projectId: string, rawPatch: unknown, actor = "Director AI"): GraphState {
    const before = this.getState(projectId);
    const patch = DesignPatchSchema.parse(rawPatch);
    if (patch.baseRevision !== before.project.revision) {
      throw new RevisionConflictError(patch.baseRevision, before.project.revision);
    }
    const beforeHard = new Set(
      [...validateGraph(before.nodes, before.edges), ...validateSystemModels(before.nodes)]
        .filter((f) => f.severity === "hard")
        .map(findingKey)
    );
    const next = applyOperations(before.nodes, before.edges, patch);
    const newHard = [...validateGraph(next.nodes, next.edges), ...validateSystemModels(next.nodes)]
      .filter((finding) => finding.severity === "hard" && !beforeHard.has(findingKey(finding)));
    if (newHard.length) throw new GraphValidationError(newHard);

    return this.database.transaction(() => {
      const current = this.getProject(projectId);
      if (current.revision !== patch.baseRevision) {
        throw new RevisionConflictError(patch.baseRevision, current.revision);
      }
      const timestamp = nowIso();
      for (const operation of patch.operations) {
        if (operation.kind === "add_node") {
          this.database.db
            .prepare(
              `INSERT INTO graph_nodes(project_id,id,type,title,subtitle,status,data_json,created_at,updated_at)
               VALUES (?,?,?,?,?, 'active', ?,?,?)`
            )
            .run(
              projectId,
              operation.node.id,
              operation.node.type,
              operation.node.title,
              operation.node.subtitle,
              JSON.stringify(operation.node.data),
              timestamp,
              timestamp
            );
        } else if (operation.kind === "update_node") {
          const existing = this.database.db
            .prepare("SELECT * FROM graph_nodes WHERE project_id = ? AND id = ?")
            .get(projectId, operation.id) as NodeRow | undefined;
          if (!existing) throw new Error(`Unknown node: ${operation.id}`);
          const mergedData =
            operation.data === undefined ? parseJson(existing.data_json, {}) : { ...parseJson(existing.data_json, {}), ...operation.data };
          this.database.db
            .prepare(
              `UPDATE graph_nodes SET title = ?, subtitle = ?, data_json = ?, updated_at = ?
               WHERE project_id = ? AND id = ?`
            )
            .run(
              operation.title ?? existing.title,
              operation.subtitle ?? existing.subtitle,
              JSON.stringify(mergedData),
              timestamp,
              projectId,
              operation.id
            );
        } else if (operation.kind === "remove_node") {
          this.database.db
            .prepare("DELETE FROM graph_edges WHERE project_id = ? AND (from_id = ? OR to_id = ?)")
            .run(projectId, operation.id, operation.id);
          this.database.db
            .prepare("DELETE FROM graph_nodes WHERE project_id = ? AND id = ?")
            .run(projectId, operation.id);
        } else if (operation.kind === "add_edge") {
          this.database.db
            .prepare(
              `INSERT INTO graph_edges(project_id,id,from_id,to_id,type,created_at)
               VALUES (?,?,?,?,?,?)`
            )
            .run(projectId, operation.edge.id, operation.edge.from, operation.edge.to, operation.edge.type, timestamp);
        } else {
          this.database.db
            .prepare("DELETE FROM graph_edges WHERE project_id = ? AND id = ?")
            .run(projectId, operation.id);
        }
      }
      const nextRevision = current.revision + 1;
      this.database.db
        .prepare("UPDATE projects SET revision = ?, updated_at = ? WHERE id = ?")
        .run(nextRevision, timestamp, projectId);
      this.appendAudit(projectId, nextRevision, actor, "graph.apply_patch", patch.id, patch, timestamp);
      const state = this.getState(projectId);
      this.writeRevisionSnapshot(state, "patch", patch.id, actor, timestamp);
      return state;
    });
  }

  listRevisions(projectId: string, limit = 20): GraphRevision[] {
    const current = this.getProject(projectId).revision;
    const rows = this.database.db
      .prepare("SELECT * FROM graph_revisions WHERE project_id = ? ORDER BY revision DESC LIMIT ?")
      .all(projectId, limit) as RevisionRow[];
    return rows.map((row) => ({
      revision: Number(row.revision),
      cause: row.cause as GraphRevisionCause,
      sourceId: row.source_id,
      actor: row.actor,
      createdAt: row.created_at,
      current: Number(row.revision) === current
    }));
  }

  rollbackTarget(projectId: string): { currentRevision: number; targetRevision: number } | null {
    const current = this.getProject(projectId).revision;
    const row = this.database.db
      .prepare("SELECT * FROM graph_revisions WHERE project_id = ? AND revision = ?")
      .get(projectId, current) as RevisionRow | undefined;
    if (!row) return null;
    const targetRevision =
      row.cause === "rollback" ? Number(row.source_id) - 1 : current - 1;
    if (targetRevision < 2) return null;
    const target = this.database.db
      .prepare("SELECT 1 FROM graph_revisions WHERE project_id = ? AND revision = ?")
      .get(projectId, targetRevision);
    return target ? { currentRevision: current, targetRevision } : null;
  }

  rollbackLast(projectId: string, expectedRevision: number, actor = "User via Iteration Lab"): GraphState {
    const target = this.rollbackTarget(projectId);
    if (!target) throw new Error("No earlier revision snapshot is available to roll back to.");
    return this.restoreRevision(projectId, target.targetRevision, expectedRevision, actor);
  }

  restoreRevision(
    projectId: string,
    targetRevision: number,
    expectedRevision: number,
    actor = "User via Iteration Lab",
    reason = "撤销最近的主线改动"
  ): GraphState {
    if (!Number.isInteger(targetRevision) || targetRevision < 1) {
      throw new Error("Rollback target revision must be a positive integer.");
    }
    const current = this.getProject(projectId);
    if (current.revision !== expectedRevision) {
      throw new RevisionConflictError(expectedRevision, current.revision);
    }
    if (targetRevision >= current.revision) {
      throw new Error("Rollback target must be an earlier revision.");
    }
    const row = this.database.db
      .prepare("SELECT * FROM graph_revisions WHERE project_id = ? AND revision = ?")
      .get(projectId, targetRevision) as RevisionRow | undefined;
    if (!row) throw new Error(`Revision snapshot r${targetRevision} is not available.`);
    const snapshot = parseJson<GraphState | null>(row.state_json, null);
    if (!snapshot?.nodes || !snapshot.edges) {
      throw new Error(`Revision snapshot r${targetRevision} is invalid.`);
    }
    return this.database.transaction(() => {
      const timestamp = nowIso();
      this.database.db.prepare("DELETE FROM graph_edges WHERE project_id = ?").run(projectId);
      this.database.db.prepare("DELETE FROM graph_nodes WHERE project_id = ?").run(projectId);
      for (const node of snapshot.nodes) {
        this.database.db
          .prepare(
            `INSERT INTO graph_nodes(project_id,id,type,title,subtitle,status,data_json,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?)`
          )
          .run(
            projectId,
            node.id,
            node.type,
            node.title,
            node.subtitle,
            node.status,
            JSON.stringify(node.data),
            node.createdAt,
            node.updatedAt
          );
      }
      for (const edge of snapshot.edges) {
        this.database.db
          .prepare(
            `INSERT INTO graph_edges(project_id,id,from_id,to_id,type,created_at)
             VALUES (?,?,?,?,?,?)`
          )
          .run(projectId, edge.id, edge.from, edge.to, edge.type, edge.createdAt);
      }
      const nextRevision = current.revision + 1;
      this.database.db
        .prepare("UPDATE projects SET revision = ?, updated_at = ? WHERE id = ?")
        .run(nextRevision, timestamp, projectId);
      this.database.db
        .prepare(
          `UPDATE scenarios
           SET status = 'rolled_back', rolled_back_at = ?, updated_at = ?
           WHERE project_id = ? AND status = 'committed'
             AND promoted_revision IS NOT NULL AND promoted_revision > ? AND promoted_revision <= ?`
        )
        .run(timestamp, timestamp, projectId, targetRevision, current.revision);
      this.database.db
        .prepare(
          `UPDATE experiments
           SET status = 'abandoned', updated_at = ?
           WHERE project_id = ? AND status IN ('planned', 'running')
             AND scenario_id IN (
               SELECT id FROM scenarios
               WHERE project_id = ? AND status = 'rolled_back' AND rolled_back_at = ?
             )`
        )
        .run(timestamp, projectId, projectId, timestamp);
      this.database.db
        .prepare(
          `UPDATE mechanism_tournaments
           SET promotion_status = 'rolled_back', rolled_back_at = ?, updated_at = ?
           WHERE project_id = ? AND promotion_status = 'promoted'
             AND promoted_revision IS NOT NULL AND promoted_revision > ? AND promoted_revision <= ?`
        )
        .run(timestamp, timestamp, projectId, targetRevision, current.revision);
      const state = this.getState(projectId);
      this.writeRevisionSnapshot(state, "rollback", String(targetRevision), actor, timestamp);
      this.appendAudit(
        projectId,
        nextRevision,
        actor,
        "graph.rollback",
        `r${targetRevision}`,
        { targetRevision, supersededRevision: current.revision, reason },
        timestamp
      );
      return state;
    });
  }

  private writeRevisionSnapshot(
    state: GraphState,
    cause: GraphRevisionCause,
    sourceId: string,
    actor: string,
    createdAt = nowIso()
  ): void {
    this.database.db
      .prepare(
        `INSERT OR IGNORE INTO graph_revisions(project_id,revision,state_json,cause,source_id,actor,created_at)
         VALUES (?,?,?,?,?,?,?)`
      )
      .run(state.project.id, state.project.revision, JSON.stringify(state), cause, sourceId, actor, createdAt);
  }

  appendAudit(
    projectId: string,
    revision: number,
    actor: string,
    command: string,
    target: string,
    payload: unknown,
    createdAt = nowIso()
  ): void {
    const previous = this.database.db
      .prepare("SELECT entry_hash FROM audit_log ORDER BY seq DESC LIMIT 1")
      .get() as { entry_hash: string } | undefined;
    const prevHash = previous?.entry_hash ?? "GENESIS";
    const payloadJson = JSON.stringify(payload);
    const entryHash = createHash("sha256")
      .update(JSON.stringify({ projectId, revision, actor, command, target, payloadJson, prevHash, createdAt }))
      .digest("hex");
    this.database.db
      .prepare(
        `INSERT INTO audit_log(project_id,revision,actor,command,target,payload_json,prev_hash,entry_hash,created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .run(projectId, revision, actor, command, target, payloadJson, prevHash, entryHash, createdAt);
  }

  getAudit(projectId: string, limit = 100): Array<Record<string, unknown>> {
    return this.database.db
      .prepare("SELECT * FROM audit_log WHERE project_id = ? ORDER BY seq DESC LIMIT ?")
      .all(projectId, limit) as Array<Record<string, unknown>>;
  }
}

function upsertNode(nodes: GraphNode[], node: GraphNode): void {
  const index = nodes.findIndex((item) => item.id === node.id);
  if (index >= 0) nodes[index] = node;
  else nodes.push(node);
}

export function applyOperations(nodesIn: GraphNode[], edgesIn: GraphEdge[], patch: DesignPatch): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes = structuredClone(nodesIn);
  const edges = structuredClone(edgesIn);
  const timestamp = patch.id;
  for (const operation of patch.operations) {
    if (operation.kind === "add_node") {
      if (nodes.some((node) => node.id === operation.node.id)) {
        throw new Error(`Node already exists: ${operation.node.id}`);
      }
      upsertNode(nodes, {
        ...operation.node,
        status: "active",
        createdAt: timestamp,
        updatedAt: timestamp
      });
    } else if (operation.kind === "update_node") {
      const existing = nodes.find((node) => node.id === operation.id);
      if (!existing) throw new Error(`Unknown node: ${operation.id}`);
      upsertNode(nodes, {
        ...existing,
        title: operation.title ?? existing.title,
        subtitle: operation.subtitle ?? existing.subtitle,
        data: operation.data ? { ...existing.data, ...operation.data } : existing.data,
        updatedAt: timestamp
      });
    } else if (operation.kind === "remove_node") {
      const index = nodes.findIndex((node) => node.id === operation.id);
      if (index >= 0) nodes.splice(index, 1);
      for (let i = edges.length - 1; i >= 0; i -= 1) {
        if (edges[i].from === operation.id || edges[i].to === operation.id) edges.splice(i, 1);
      }
    } else if (operation.kind === "add_edge") {
      if (edges.some((edge) => edge.id === operation.edge.id)) {
        throw new Error(`Edge already exists: ${operation.edge.id}`);
      }
      edges.push({ ...operation.edge, createdAt: timestamp });
    } else {
      const index = edges.findIndex((edge) => edge.id === operation.id);
      if (index >= 0) edges.splice(index, 1);
    }
  }
  return { nodes, edges };
}
