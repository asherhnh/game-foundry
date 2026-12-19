import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ConfigurableProductionWorkerGateway,
  AcceptedWorkerAsset,
  ProductionWorkerGateway,
  ProductionWorkerOutput
} from "../agent/production-worker.js";
import { GodotAdapter } from "../adapters/godot.js";
import { JobQueue } from "../jobs/queue.js";
import { CommandBroker, assertInside } from "../security/broker.js";
import { GrantService } from "../security/grants.js";
import { materializeWorkerBundleInSandbox, WorkerMaterialization } from "../security/worker-materializer.js";
import { AISettingsService } from "../agent/ai-settings.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService } from "./graph.js";
import type { ProductionGateContext } from "./rules.js";
import { AssetIntakeService } from "./asset-intake.js";

export type ProductionPlaceholder = {
  id: string;
  item: string;
  replacementPlan: string;
  dueAt: string;
  status: "open" | "resolved";
  workOrderId: string;
};

export type AlphaCycle = {
  id: string;
  projectId: string;
  status: "active" | "frozen";
  currentBuildId: string | null;
  betaRiskTests: string[];
  placeholders: ProductionPlaceholder[];
  createdAt: string;
  updatedAt: string;
  frozenAt: string | null;
  note: string;
};

export type ProductionWorkOrder = {
  id: string;
  projectId: string;
  title: string;
  kind: string;
  objective: string;
  status: "queued" | "running" | "integrated" | "rejected" | "failed";
  scope: string[];
  acceptance: string[];
  autonomy: string;
  workerSummary: string;
  filePaths: string[];
  artifactSha256: string | null;
  verifierReport: Record<string, unknown>;
  buildId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProductionBuild = {
  id: string;
  projectId: string;
  sequence: number;
  status: string;
  directory: string;
  artifactSha256: string;
  manifest: Record<string, unknown>;
  workOrderId: string | null;
  createdAt: string;
};

export type ProductionState = {
  tracked: boolean;
  alpha: AlphaCycle | null;
  workOrders: ProductionWorkOrder[];
  builds: ProductionBuild[];
  readyToFreeze: boolean;
  freezeBlockers: string[];
};

type AlphaRow = {
  id: string;
  project_id: string;
  status: "active" | "frozen";
  current_build_id: string | null;
  beta_risk_tests_json: string;
  placeholders_json: string;
  created_at: string;
  updated_at: string;
  frozen_at: string | null;
  note: string;
};

type WorkOrderRow = {
  id: string;
  project_id: string;
  title: string;
  kind: string;
  objective: string;
  scope_json: string;
  acceptance_json: string;
  status: ProductionWorkOrder["status"];
  autonomy: string;
  worker_summary: string;
  files_json: string;
  artifact_sha256: string | null;
  verifier_report_json: string;
  build_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

type BuildRow = {
  id: string;
  project_id: string;
  sequence: number;
  commit_hash: string;
  artifact_sha256: string;
  status: string;
  directory: string;
  manifest_json: string;
  work_order_id: string | null;
  created_at: string;
};

type StoredWorkerFile = { path: string; sha256: string; bytes: number };

function sha256Text(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function normalizeWorkOrderPath(rawPath: string, allowedPaths: string[]): string {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`工作单文件必须使用相对路径：${rawPath}`);
  }
  const posix = path.posix.normalize(normalized);
  if (posix.startsWith("../") || posix === ".." || posix.includes("/../")) {
    throw new Error(`工作单文件越出允许目录：${rawPath}`);
  }
  const allowed = allowedPaths.some((scope) => posix === scope.replace(/\/$/, "") || posix.startsWith(scope.replace(/\/?$/, "/")));
  if (!allowed) throw new Error(`工作单文件不在允许写入范围：${posix}`);
  if (/(^|\/)(\.env|id_rsa|credentials?|secrets?)(\.|$)/i.test(posix) || posix.includes(".foundry/")) {
    throw new Error(`工作单文件触碰禁止范围：${posix}`);
  }
  return posix;
}

function listFiles(root: string, current = root): Array<{ relative: string; absolute: string }> {
  if (!existsSync(root)) return [];
  const result: Array<{ relative: string; absolute: string }> = [];
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(root, absolute));
    else if (entry.isFile()) result.push({ relative: path.relative(root, absolute).replaceAll("\\", "/"), absolute });
  }
  return result;
}

function buildManifest(directory: string): { files: Array<{ path: string; sha256: string; bytes: number }>; treeSha256: string } {
  const files = listFiles(directory)
    .filter((entry) => entry.relative !== "MANIFEST.json")
    .sort((a, b) => a.relative.localeCompare(b.relative))
    .map((entry) => ({
      path: entry.relative,
      sha256: sha256File(entry.absolute),
      bytes: statSync(entry.absolute).size
    }));
  return { files, treeSha256: stableHash(files) };
}

function mapAlpha(row: AlphaRow): AlphaCycle {
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    currentBuildId: row.current_build_id,
    betaRiskTests: parseJson<string[]>(row.beta_risk_tests_json, []),
    placeholders: parseJson<ProductionPlaceholder[]>(row.placeholders_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    frozenAt: row.frozen_at,
    note: row.note
  };
}

function mapWorkOrder(row: WorkOrderRow): ProductionWorkOrder {
  const stored = parseJson<StoredWorkerFile[]>(row.files_json, []);
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    kind: row.kind ?? "godot_feature",
    objective: row.objective ?? "",
    status: row.status,
    scope: parseJson<string[]>(row.scope_json, []),
    acceptance: parseJson<string[]>(row.acceptance_json, []),
    autonomy: row.autonomy ?? "A2",
    workerSummary: row.worker_summary ?? "",
    filePaths: stored.map((file) => file.path),
    artifactSha256: row.artifact_sha256,
    verifierReport: parseJson<Record<string, unknown>>(row.verifier_report_json, {}),
    buildId: row.build_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapBuild(row: BuildRow): ProductionBuild {
  return {
    id: row.id,
    projectId: row.project_id,
    sequence: Number(row.sequence),
    status: row.status,
    directory: row.directory,
    artifactSha256: row.artifact_sha256,
    manifest: parseJson<Record<string, unknown>>(row.manifest_json, {}),
    workOrderId: row.work_order_id,
    createdAt: row.created_at
  };
}

export class ProductionService {
  private readonly integrationLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly jobs: JobQueue,
    private readonly grants: GrantService,
    private readonly godot: GodotAdapter,
    private readonly aiSettings: AISettingsService,
    private readonly workerGateway: ProductionWorkerGateway = new ConfigurableProductionWorkerGateway(aiSettings),
    private readonly assets?: AssetIntakeService
  ) {}

  private alphaRow(projectId: string): AlphaRow | undefined {
    return this.database.db.prepare("SELECT * FROM alpha_cycles WHERE project_id = ?").get(projectId) as AlphaRow | undefined;
  }

  private getAlpha(projectId: string): AlphaCycle | null {
    const row = this.alphaRow(projectId);
    return row ? mapAlpha(row) : null;
  }

  private workOrderRow(id: string): WorkOrderRow | undefined {
    return this.database.db.prepare("SELECT * FROM work_orders WHERE id = ?").get(id) as WorkOrderRow | undefined;
  }

  workOrders(projectId: string): ProductionWorkOrder[] {
    const rows = this.database.db
      .prepare("SELECT * FROM work_orders WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(projectId) as WorkOrderRow[];
    return rows.map(mapWorkOrder);
  }

  builds(projectId: string): ProductionBuild[] {
    const rows = this.database.db
      .prepare("SELECT * FROM builds WHERE project_id = ? ORDER BY sequence DESC, created_at DESC")
      .all(projectId) as BuildRow[];
    return rows.map(mapBuild);
  }

  private freezeBlockers(projectId: string): string[] {
    const alpha = this.getAlpha(projectId);
    if (!alpha) return ["尚未启动 Alpha 生产。"];
    const builds = this.builds(projectId).filter((build) => build.status === "integrated");
    const openOrders = this.workOrders(projectId).filter((order) => ["queued", "running"].includes(order.status));
    const blockers: string[] = [];
    if (!builds.length) blockers.push("还没有通过 Verifier 并合入的构建。");
    if (openOrders.length) blockers.push(`还有 ${openOrders.length} 个未完成工作单。`);
    if (!alpha.betaRiskTests.length) blockers.push("尚未建立 Beta 风险测试清单。");
    if (!builds.some((build) => build.id === alpha.currentBuildId)) blockers.push("Alpha 当前主构建缺失。");
    if (alpha.placeholders.some((placeholder) => placeholder.status === "open" && (!placeholder.replacementPlan.trim() || !placeholder.dueAt.trim()))) {
      blockers.push("占位内容缺少替换方案或完成日期。");
    }
    return blockers;
  }

  stateFor(projectId: string): ProductionState {
    const tracked = !this.graph.getProject(projectId).isSample;
    const blockers = this.freezeBlockers(projectId);
    return {
      tracked,
      alpha: this.getAlpha(projectId),
      workOrders: this.workOrders(projectId),
      builds: this.builds(projectId),
      readyToFreeze: Boolean(this.getAlpha(projectId)?.status === "active" && blockers.length === 0),
      freezeBlockers: blockers
    };
  }

  gateContext(projectId: string): ProductionGateContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) {
      return { tracked: false, started: false, buildCount: 0, openWorkOrders: 0, alphaFrozen: false, betaRiskTests: 0, freezeBlockers: [] };
    }
    const alpha = this.getAlpha(projectId);
    const builds = this.builds(projectId).filter((build) => build.status === "integrated");
    const open = this.workOrders(projectId).filter((order) => ["queued", "running"].includes(order.status)).length;
    return {
      tracked: true,
      started: Boolean(alpha),
      buildCount: builds.length,
      openWorkOrders: open,
      alphaFrozen: alpha?.status === "frozen",
      betaRiskTests: alpha?.betaRiskTests.length ?? 0,
      freezeBlockers: this.freezeBlockers(projectId)
    };
  }

  startAlpha(projectId: string): ProductionState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，请在用户项目中启动 G3。");
    if (project.stage !== "G3") throw new Error("只有 G3 正式生产阶段可以启动 Alpha。");
    if (this.getAlpha(projectId)) return this.stateFor(projectId);
    const id = `alpha_${randomUUID().slice(0, 10)}`;
    const timestamp = nowIso();
    const betaRiskTests = ["核心路径与重试回归", "Windows 目标输入与退出", "性能与稳定性", "存档或状态恢复（适用时）"];
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO alpha_cycles(id,project_id,status,current_build_id,beta_risk_tests_json,placeholders_json,created_at,updated_at)
           VALUES (?,?,'active',NULL,?,?,?,?)`
        )
        .run(id, projectId, JSON.stringify(betaRiskTests), "[]", timestamp, timestamp);
      this.graph.appendAudit(projectId, project.revision, "Director AI", "production.alpha.start", id, { betaRiskTests }, timestamp);
    });
    return this.stateFor(projectId);
  }

  private recordAgentRun(input: {
    id: string;
    projectId: string;
    role: string;
    provider: string;
    model: string;
    status: string;
    contextHash: string;
    toolsPolicy: Record<string, unknown>;
    inputRevision: number;
    outputDigest: string | null;
  }): void {
    this.database.db
      .prepare(
        `INSERT OR REPLACE INTO agent_runs(
           id,project_id,role,provider,model,status,context_hash,tools_policy_json,input_revision,output_digest,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        input.id,
        input.projectId,
        input.role,
        input.provider,
        input.model,
        input.status,
        input.contextHash,
        JSON.stringify(input.toolsPolicy),
        input.inputRevision,
        input.outputDigest,
        nowIso()
      );
  }

  async runWorkOrder(projectId: string, input: { goal: string; title?: string }): Promise<ProductionState> {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    if (project.stage !== "G3") throw new Error("只有 G3 正式生产阶段可以创建工作单。");
    const alpha = this.getAlpha(projectId);
    if (!alpha) throw new Error("先启动 Alpha 生产。");
    if (alpha.status !== "active") throw new Error("Alpha 已冻结，不再接收新工作单。");
    const goal = input.goal.trim();
    if (!goal) throw new Error("工作单目标不能为空。");
    const projectWorkspace = project.workspacePath;
    if (!projectWorkspace) throw new Error("项目尚未配置工作目录。");
    const productionRoot = path.join(projectWorkspace, "production");
    mkdirSync(productionRoot, { recursive: true });
    const id = `wo_${randomUUID().slice(0, 10)}`;
    const title = input.title?.trim() || `生产工作单：${goal.slice(0, 40)}`;
    const allowedPaths = ["game/"];
    const acceptance = ["产出写入 game/ 允许范围", "Godot 4 无头启动并干净退出", "由独立 Verifier 在合入后复验"];
    const createdAt = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO work_orders(
           id,project_id,title,kind,objective,scope_json,acceptance_json,status,autonomy,worker_summary,
           files_json,verifier_report_json,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?, 'queued', 'A2', '', '[]', '{}', ?, ?)`
      )
      .run(id, projectId, title, "godot_feature", goal, JSON.stringify(allowedPaths), JSON.stringify(acceptance), createdAt, createdAt);
    const job = this.jobs.enqueue({
      projectId,
      type: "production.work_order",
      payload: { workOrderId: id },
      idempotencyKey: `production:${id}`,
      maxAttempts: 1
    });
    const owner = `worker:${id}`;
    const claimed = this.jobs.claim(owner, 5 * 60_000, new Date(), job.id);
    if (!claimed) throw new Error("生产工作单 Job 无法取得租约。");
    this.jobs.start(job.id, owner);
    this.database.db.prepare("UPDATE work_orders SET status = 'running', updated_at = ? WHERE id = ?").run(nowIso(), id);
    const config = this.aiSettings.get();
    const state = this.graph.getState(projectId);
    const slice = this.database.db.prepare("SELECT contract_json FROM vertical_slices WHERE project_id = ?").get(projectId) as
      | { contract_json: string }
      | undefined;
    const workerRunId = `run_worker_${randomUUID().slice(0, 8)}`;
    const baseToolsPolicy = {
      mode: "structured_file_bundle",
      allowedPaths,
      externalNetwork: false,
      osSandbox: "windows-appcontainer",
      capabilities: "none"
    };
    this.recordAgentRun({
      id: workerRunId,
      projectId,
      role: "WORKER",
      provider: config.provider,
      model: config.provider === "openai" ? config.openai.model : config.provider === "codex" ? config.codex.model || "default" : "deterministic",
      status: "running",
      contextHash: stableHash({ goal, id }),
      toolsPolicy: baseToolsPolicy,
      inputRevision: state.project.revision,
      outputDigest: null
    });
    try {
      const acceptedAssets: AcceptedWorkerAsset[] = (this.assets?.list(projectId) ?? [])
        .filter((asset) => asset.status === "accepted" && asset.cleanedPath && (asset.kind === "image" || asset.kind === "audio"))
        .map((asset) => ({
          id: asset.id,
          role: asset.role,
          kind: asset.kind as "image" | "audio",
          resourcePath: `res://assets/${asset.id}.${asset.kind === "image" ? "png" : "wav"}`
        }));
      const acceptedById = new Map(acceptedAssets.map((asset) => [asset.id, asset]));
      const output = await this.workerGateway.generate({
        projectName: project.name,
        goal,
        allowedPaths,
        acceptance,
        sliceContext: slice?.contract_json ?? "{}",
        acceptedAssets
      });
      const requestedAssetIds = [...new Set(output.assetIds ?? [])];
      const selectedAssets = requestedAssetIds.map((assetId) => {
        const asset = acceptedById.get(assetId);
        if (!asset) throw new Error(`Worker 引用了未接受或不存在的素材：${assetId}`);
        return asset;
      });
      const paths = output.files.map((file) => normalizeWorkOrderPath(file.path, allowedPaths));
      if (new Set(paths).size !== paths.length) throw new Error("Worker 返回了重复文件路径。");
      const sandboxDir = path.join(productionRoot, "work-orders", id, "sandbox");
      const materialized: WorkerMaterialization = await materializeWorkerBundleInSandbox({
        workspaceRoot: projectWorkspace,
        cwd: sandboxDir,
        files: output.files.map((file, index) => ({ path: paths[index], content: file.content }))
      });
      this.graph.appendAudit(
        projectId,
        state.project.revision,
        "Worker Sandbox",
        "production.worker.materialized",
        id,
        {
          executionId: materialized.executionId,
          durationMs: materialized.durationMs,
          receiptSha256: materialized.receiptSha256,
          attestation: materialized.attestation
        },
        nowIso()
      );
      const workerDir = path.join(productionRoot, "work-orders", id, "worker");
      if (existsSync(workerDir)) rmSync(workerDir, { recursive: true, force: true });
      mkdirSync(workerDir, { recursive: true });
      const workerNamespace = `${path.resolve(workerDir)}${path.sep}`;
      const writeGrant = this.grants.mint({
        projectId,
        action: "fs.write",
        agentRunId: workerRunId,
        workOrderId: id,
        resourceNamespace: workerNamespace,
        target: `${workerNamespace}*`,
        ttlMs: 5 * 60_000,
        maxUses: output.files.length,
        stateRevision: state.project.revision,
        approvedBy: "Director AI",
        approvalEvidence: `work-order:${id}`
      });
      const storedFiles: StoredWorkerFile[] = [];
      for (let index = 0; index < output.files.length; index += 1) {
        const file = output.files[index];
        const relative = paths[index];
        const target = assertInside(workerDir, path.join(workerDir, ...relative.split("/")));
        const digest = sha256Text(file.content);
        this.grants.authorize({
          grantId: writeGrant.id,
          action: "fs.write",
          agentRunId: workerRunId,
          workOrderId: id,
          target,
          stateRevision: state.project.revision,
          artifactDigest: digest
        });
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, file.content, "utf8");
        storedFiles.push({ path: relative, sha256: digest, bytes: Buffer.byteLength(file.content) });
      }
      this.recordAgentRun({
        id: workerRunId,
        projectId,
        role: "WORKER",
        provider: config.provider,
        model: config.provider === "openai" ? config.openai.model : config.provider === "codex" ? config.codex.model || "default" : "deterministic",
        status: "succeeded",
        contextHash: stableHash({ goal, id }),
        toolsPolicy: {
          ...baseToolsPolicy,
          sandboxAttestation: {
            executionId: materialized.executionId,
            appContainerSid: materialized.attestation.appContainerSid,
            capabilityCount: 0,
            networkCapabilities: "none",
            jobObjectKillOnClose: true,
            receiptSha256: materialized.receiptSha256,
            durationMs: materialized.durationMs
          }
        },
        inputRevision: state.project.revision,
        outputDigest: stableHash(storedFiles)
      });
      this.jobs.checkpoint(job.id, owner, { stage: "worker_staged", files: storedFiles });
      const integration = await this.withIntegrationLock(projectId, () =>
        this.integrateAndVerify({
          project,
          productionRoot,
          workOrderId: id,
          owner,
          jobId: job.id,
          workerSummary: output.summary,
          placeholders: output.placeholders,
          storedFiles,
          acceptedAssets: selectedAssets,
          workerDir,
          stateRevision: state.project.revision
        })
      );
      return this.stateFor(projectId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const timestamp = nowIso();
      const current = this.workOrderRow(id);
      if (current?.status === "running") {
        this.database.db.prepare("UPDATE work_orders SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(message, timestamp, id);
      }
      this.recordAgentRun({
        id: workerRunId,
        projectId,
        role: "WORKER",
        provider: config.provider,
        model: config.provider === "openai" ? config.openai.model : config.provider === "codex" ? config.codex.model || "default" : "deterministic",
        status: "failed",
        contextHash: stableHash({ goal, id }),
        toolsPolicy: baseToolsPolicy,
        inputRevision: state.project.revision,
        outputDigest: null
      });
      try {
        this.jobs.fail(job.id, owner, message);
      } catch {
        // The job may already be terminal when a post-integration audit hook fails.
      }
      this.graph.appendAudit(projectId, state.project.revision, "Worker AI", "production.work_order.failed", id, { error: message }, timestamp);
      return this.stateFor(projectId);
    }
  }

  async runWorkOrderBatch(
    projectId: string,
    inputs: Array<{ goal: string; title?: string }>,
    options: { maxParallel?: number } = {}
  ): Promise<ProductionState> {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 8) {
      throw new Error("并行生产批次必须包含 1–8 个工作单。");
    }
    const maxParallel = options.maxParallel ?? 2;
    if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 4) {
      throw new Error("并行 Worker 上限必须是 1–4 的整数。");
    }
    const project = this.graph.getProject(projectId);
    if (project.stage !== "G3") throw new Error("只有 G3 正式生产阶段可以创建并行工作单。");
    const alpha = this.getAlpha(projectId);
    if (!alpha || alpha.status !== "active") throw new Error("Alpha 未启动或已冻结，不能创建并行工作单。");
    if (inputs.some((input) => !input.goal?.trim())) throw new Error("并行工作单目标不能为空。");
    const concurrency = Math.min(maxParallel, inputs.length);
    let next = 0;
    const lane = async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= inputs.length) return;
        await this.runWorkOrder(projectId, inputs[index]);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => lane()));
    return this.stateFor(projectId);
  }

  private async withIntegrationLock<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.integrationLocks.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.integrationLocks.set(projectId, tail);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.integrationLocks.get(projectId) === tail) this.integrationLocks.delete(projectId);
    }
  }

  private async integrateAndVerify(input: {
    project: ReturnType<GraphService["getProject"]>;
    productionRoot: string;
    workOrderId: string;
    owner: string;
    jobId: string;
    workerSummary: string;
    placeholders: ProductionWorkerOutput["placeholders"];
    storedFiles: StoredWorkerFile[];
    acceptedAssets: AcceptedWorkerAsset[];
    workerDir: string;
    stateRevision: number;
  }): Promise<void> {
    const { project, productionRoot, workOrderId, owner, jobId, storedFiles, acceptedAssets, workerDir } = input;
    const projectId = project.id;
    const alpha = this.getAlpha(projectId);
    if (!alpha) throw new Error("Alpha cycle is missing.");
    const previousBuild = alpha.currentBuildId ? this.builds(projectId).find((build) => build.id === alpha.currentBuildId) : null;
    const buildId = `build_${String(this.builds(projectId).length + 1).padStart(4, "0")}_${randomUUID().slice(0, 6)}`;
    const candidateDir = path.join(productionRoot, "candidates", buildId);
    const buildsRoot = path.join(productionRoot, "builds");
    const rejectedRoot = path.join(productionRoot, "rejected");
    mkdirSync(candidateDir, { recursive: true });
    mkdirSync(buildsRoot, { recursive: true });
    mkdirSync(rejectedRoot, { recursive: true });
    if (previousBuild && existsSync(previousBuild.directory)) {
      cpSync(previousBuild.directory, candidateDir, { recursive: true });
      const oldManifest = path.join(candidateDir, "MANIFEST.json");
      if (existsSync(oldManifest)) rmSync(oldManifest, { force: true });
    }
    const integratorRunId = `run_integrator_${randomUUID().slice(0, 8)}`;
    this.recordAgentRun({
      id: integratorRunId,
      projectId,
      role: "INTEGRATOR",
      provider: "local-policy",
      model: "atomic-overlay",
      status: "running",
      contextHash: stableHash({ workOrderId, previousBuild: previousBuild?.id ?? null }),
      toolsPolicy: { action: "git.write", mainBuilds: "single_writer" },
      inputRevision: input.stateRevision,
      outputDigest: null
    });
    const integrationNamespace = `${path.resolve(productionRoot)}${path.sep}`;
    const integrateGrant = this.grants.mint({
      projectId,
      action: "git.write",
      agentRunId: integratorRunId,
      workOrderId,
      resourceNamespace: integrationNamespace,
      target: `${integrationNamespace}*`,
      ttlMs: 5 * 60_000,
      maxUses: storedFiles.length + acceptedAssets.length,
      stateRevision: input.stateRevision,
      approvedBy: "Director AI",
      approvalEvidence: `integrate-work-order:${workOrderId}`
    });
    for (const file of storedFiles) {
      const source = assertInside(workerDir, path.join(workerDir, ...file.path.split("/")));
      const target = assertInside(candidateDir, path.join(candidateDir, ...file.path.split("/")));
      this.grants.authorize({
        grantId: integrateGrant.id,
        action: "git.write",
        agentRunId: integratorRunId,
        workOrderId,
        target,
        stateRevision: input.stateRevision,
        artifactDigest: file.sha256
      });
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(source, target);
    }
    for (const asset of acceptedAssets) {
      const source = this.assets?.cleanedFile(projectId, asset.id);
      if (!source || !existsSync(source)) throw new Error(`已接受素材文件缺失：${asset.id}`);
      const extension = asset.kind === "image" ? "png" : "wav";
      const target = assertInside(candidateDir, path.join(candidateDir, "game", "assets", `${asset.id}.${extension}`));
      this.grants.authorize({
        grantId: integrateGrant.id,
        action: "git.write",
        agentRunId: integratorRunId,
        workOrderId,
        target,
        stateRevision: input.stateRevision,
        artifactDigest: sha256File(source)
      });
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(source, target);
    }
    this.jobs.checkpoint(jobId, owner, { stage: "integrator_candidate", candidateDir, files: storedFiles, acceptedAssets });
    const candidateManifest = buildManifest(candidateDir);
    const verifierRunId = `run_verifier_${randomUUID().slice(0, 8)}`;
    this.recordAgentRun({
      id: verifierRunId,
      projectId,
      role: "VERIFIER",
      provider: "local-independent",
      model: "godot-headless+manifest",
      status: "running",
      contextHash: stableHash(candidateManifest),
      toolsPolicy: { independentOfWorker: true, allowedCommands: ["godot"], network: false },
      inputRevision: input.stateRevision,
      outputDigest: null
    });
    const godot = this.godot.doctor();
    const verifierErrors: string[] = [];
    let godotResult: Record<string, unknown> = { skipped: true };
    const expectedFiles = [
      ...storedFiles.map((file) => file.path),
      ...acceptedAssets.map((asset) => `game/assets/${asset.id}.${asset.kind === "image" ? "png" : "wav"}`)
    ];
    for (const expected of expectedFiles) {
      if (!candidateManifest.files.some((file) => file.path === expected)) verifierErrors.push(`候选构建缺少交付文件：${expected}`);
    }
    if (!candidateManifest.files.some((file) => file.path === "game/project.godot")) verifierErrors.push("缺少 game/project.godot，无法作为 Godot 构建验证。");
    if (!godot.available || !godot.path) {
      verifierErrors.push("Godot 4 不可用，独立 Verifier 不能放行生产构建。");
    } else if (verifierErrors.length === 0) {
      const candidateGameDir = path.join(candidateDir, "game");
      const verificationRoot = path.join(productionRoot, "verification", buildId);
      const gameDir = path.join(verificationRoot, "game");
      rmSync(verificationRoot, { recursive: true, force: true });
      mkdirSync(verificationRoot, { recursive: true });
      cpSync(candidateGameDir, gameDir, { recursive: true });
      const broker = new CommandBroker(productionRoot);
      const verifierGrant = this.grants.mint({
        projectId,
        action: "tests.run",
        agentRunId: verifierRunId,
        workOrderId,
        resourceNamespace: integrationNamespace,
        target: `${integrationNamespace}*`,
        ttlMs: 5 * 60_000,
        maxUses: 1,
        stateRevision: input.stateRevision,
        approvedBy: "Director AI",
        approvalEvidence: `verify-build:${buildId}`
      });
      this.grants.authorize({
        grantId: verifierGrant.id,
        action: "tests.run",
        agentRunId: verifierRunId,
        workOrderId,
        target: candidateGameDir,
        stateRevision: input.stateRevision,
        artifactDigest: candidateManifest.treeSha256
      });
      try {
        let importRun: Awaited<ReturnType<CommandBroker["run"]>> | null = null;
        if (acceptedAssets.length > 0) {
          importRun = await broker.run({
            command: godot.path,
            args: ["--headless", "--path", gameDir, "--editor", "--quit"],
            cwd: verificationRoot,
            allowedCommands: [godot.path],
            envAllowlist: ["PATH", "SystemRoot", "WINDIR", "PATHEXT", "APPDATA", "LOCALAPPDATA"],
            timeoutMs: 60_000,
            maxOutputBytes: 500_000
          });
        }
        const run = await broker.run({
          command: godot.path,
          args: ["--headless", "--path", gameDir, "--quit-after", "3"],
          cwd: verificationRoot,
          allowedCommands: [godot.path],
          envAllowlist: ["PATH", "SystemRoot", "WINDIR", "PATHEXT", "APPDATA", "LOCALAPPDATA"],
          timeoutMs: 30_000,
          maxOutputBytes: 500_000
        });
        const combined = `${importRun?.stdout ?? ""}\n${importRun?.stderr ?? ""}\n${run.stdout}\n${run.stderr}`;
        godotResult = {
          skipped: false,
          exitCode: run.exitCode,
          timedOut: run.timedOut,
          durationMs: run.durationMs,
          stdout: run.stdout.slice(-4000),
          stderr: run.stderr.slice(-4000),
          command: [godot.path, "--headless", "--path", gameDir, "--quit-after", "3"],
          assetImport: importRun
            ? { exitCode: importRun.exitCode, timedOut: importRun.timedOut, durationMs: importRun.durationMs, stdout: importRun.stdout.slice(-2000), stderr: importRun.stderr.slice(-2000) }
            : { skipped: true, reason: "No accepted binary assets selected." }
        };
        if (importRun?.timedOut) verifierErrors.push("Godot 素材导入超时。");
        if (importRun && importRun.exitCode !== 0) verifierErrors.push(`Godot 素材导入退出码 ${importRun.exitCode}。`);
        if (run.timedOut) verifierErrors.push("Godot 无头验证超时。");
        if (run.exitCode !== 0) verifierErrors.push(`Godot 无头验证退出码 ${run.exitCode}。`);
        if (/SCRIPT ERROR|Parse Error|Failed to load script/i.test(combined)) verifierErrors.push("Godot 报告脚本解析或运行错误。");
      } catch (error) {
        verifierErrors.push(`Godot 无头验证无法运行：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        rmSync(verificationRoot, { recursive: true, force: true });
      }
    }
    const verified = verifierErrors.length === 0;
    const verifierReport = {
      verified,
      errors: verifierErrors,
      treeSha256: candidateManifest.treeSha256,
      files: candidateManifest.files,
      godot: godotResult,
      verifiedAt: nowIso(),
      verifierRunId
    };
    this.recordAgentRun({
      id: verifierRunId,
      projectId,
      role: "VERIFIER",
      provider: "local-independent",
      model: "godot-headless+manifest",
      status: verified ? "passed" : "failed",
      contextHash: stableHash(candidateManifest),
      toolsPolicy: { independentOfWorker: true, allowedCommands: ["godot"], network: false },
      inputRevision: input.stateRevision,
      outputDigest: stableHash(verifierReport)
    });
    this.database.db
      .prepare("INSERT INTO test_runs(id,project_id,build_id,kind,status,report_json,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(`test_${randomUUID().slice(0, 10)}`, projectId, buildId, "production_verify", verified ? "passed" : "failed", JSON.stringify(verifierReport), nowIso());
    const timestamp = nowIso();
    let finalDir = path.join(buildsRoot, buildId);
    if (!verified) {
      const rejectedDir = path.join(rejectedRoot, buildId);
      if (existsSync(rejectedDir)) rmSync(rejectedDir, { recursive: true, force: true });
      renameSync(candidateDir, rejectedDir);
      this.recordAgentRun({
        id: integratorRunId,
        projectId,
        role: "INTEGRATOR",
        provider: "local-policy",
        model: "atomic-overlay",
        status: "rejected",
        contextHash: stableHash({ workOrderId, previousBuild: previousBuild?.id ?? null }),
        toolsPolicy: { action: "git.write", mainBuilds: "single_writer" },
        inputRevision: input.stateRevision,
        outputDigest: null
      });
      this.database.db
        .prepare(
          `UPDATE work_orders SET status = 'rejected', worker_summary = ?, files_json = ?, artifact_sha256 = ?,
             verifier_report_json = ?, error = ?, updated_at = ? WHERE id = ?`
        )
        .run(
          input.workerSummary,
          JSON.stringify(storedFiles),
          candidateManifest.treeSha256,
          JSON.stringify(verifierReport),
          verifierErrors.join(" "),
          timestamp,
          workOrderId
        );
      this.jobs.fail(jobId, owner, `Verifier rejected build: ${verifierErrors.join(" ")}`);
      this.graph.appendAudit(projectId, input.stateRevision, "Verifier AI", "production.work_order.rejected", workOrderId, verifierReport, timestamp);
      return;
    }
    const manifest = {
      buildId,
      workOrderId,
      projectId,
      createdBy: "Game Foundry Integrator",
      createdAt: timestamp,
      treeSha256: candidateManifest.treeSha256,
      files: candidateManifest.files,
      workerSummary: input.workerSummary,
      verifier: verifierReport
    };
    writeFileSync(path.join(candidateDir, "MANIFEST.json"), JSON.stringify(manifest, null, 2), "utf8");
    renameSync(candidateDir, finalDir);
    const sequence = this.builds(projectId).length + 1;
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO builds(id,project_id,sequence,commit_hash,artifact_sha256,status,directory,manifest_json,work_order_id,created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`
        )
        .run(buildId, projectId, sequence, `sha256:${candidateManifest.treeSha256}`, candidateManifest.treeSha256, "integrated", finalDir, JSON.stringify(manifest), workOrderId, timestamp);
      const placeholders = input.placeholders.map((placeholder) => ({
        id: `ph_${randomUUID().slice(0, 8)}`,
        item: placeholder.item,
        replacementPlan: placeholder.replacementPlan,
        dueAt: placeholder.dueAt,
        status: "open" as const,
        workOrderId
      }));
      const existingPlaceholders = alpha.placeholders;
      this.database.db
        .prepare("UPDATE alpha_cycles SET current_build_id = ?, placeholders_json = ?, updated_at = ? WHERE project_id = ?")
        .run(buildId, JSON.stringify([...existingPlaceholders, ...placeholders]), timestamp, projectId);
      this.database.db
        .prepare(
          `UPDATE work_orders SET status = 'integrated', worker_summary = ?, files_json = ?, artifact_sha256 = ?,
             verifier_report_json = ?, build_id = ?, error = NULL, updated_at = ? WHERE id = ?`
        )
        .run(
          input.workerSummary,
          JSON.stringify(storedFiles),
          candidateManifest.treeSha256,
          JSON.stringify(verifierReport),
          buildId,
          timestamp,
          workOrderId
        );
      this.recordAgentRun({
        id: integratorRunId,
        projectId,
        role: "INTEGRATOR",
        provider: "local-policy",
        model: "atomic-overlay",
        status: "succeeded",
        contextHash: stableHash({ workOrderId, previousBuild: previousBuild?.id ?? null }),
        toolsPolicy: { action: "git.write", mainBuilds: "single_writer" },
        inputRevision: input.stateRevision,
        outputDigest: candidateManifest.treeSha256
      });
      this.jobs.succeed(jobId, owner, { workOrderId, buildId, artifactSha256: candidateManifest.treeSha256 });
      this.graph.appendAudit(projectId, input.stateRevision, "Integrator AI", "production.build.integrated", buildId, manifest, timestamp);
    });
    const sliceRow = this.database.db.prepare("SELECT id, contract_json FROM vertical_slices WHERE project_id = ?").get(projectId) as
      | { id: string; contract_json: string }
      | undefined;
    const slideContract = sliceRow ? parseJson<{ subjectIds?: string[] }>(sliceRow.contract_json, {}) : {};
    const subjectIds = slideContract.subjectIds?.filter((id) => this.graph.getNodes(projectId).some((node) => node.id === id && node.status === "active"));
    const fallbackSubject = this.graph.getNodes(projectId).find((node) => node.status === "active")?.id;
    const evidenceSubjects = subjectIds?.length ? subjectIds : fallbackSubject ? [fallbackSubject] : [];
    if (evidenceSubjects.length) {
      this.evidence.attach(projectId, {
        id: `ev:production:${buildId}`,
        graphRevision: input.stateRevision,
        kind: "technical",
        status: "passed",
        subjectIds: evidenceSubjects,
        dependencyIds: [],
        environmentDigest: stableHash({ godot: godotResult, platform: "windows", engine: "godot-4.7.2" }),
        artifactUri: path.join(finalDir, "MANIFEST.json"),
        artifactSha256: candidateManifest.treeSha256,
        report: {
          category: "production_build",
          summary: `Build ${buildId} 通过 Worker 隔离产出、Integrator 原子合入与独立 Verifier Godot 无头验证。`,
          buildId,
          workOrderId,
          sequence,
          treeSha256: candidateManifest.treeSha256,
          verifier: verifierReport
        }
      });
    }
  }

  freezeAlpha(projectId: string, note = ""): ProductionState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const alpha = this.getAlpha(projectId);
    if (!alpha) throw new Error("先启动 Alpha 生产。");
    if (alpha.status === "frozen") return this.stateFor(projectId);
    if (project.stage !== "G3") throw new Error("只有 G3 阶段可以冻结 Alpha。");
    const blockers = this.freezeBlockers(projectId);
    if (blockers.length) throw new Error(`Alpha 尚不能冻结：${blockers.join(" ")}`);
    const timestamp = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE alpha_cycles SET status = 'frozen', frozen_at = ?, note = ?, updated_at = ? WHERE project_id = ?")
        .run(timestamp, note.trim(), timestamp, projectId);
      this.database.db.prepare("UPDATE projects SET stage = 'G4', updated_at = ? WHERE id = ?").run(timestamp, projectId);
      this.graph.appendAudit(projectId, project.revision, "Director AI", "production.alpha.freeze", alpha.id, { buildId: alpha.currentBuildId, note: note.trim() }, timestamp);
    });
    return this.stateFor(projectId);
  }
}
