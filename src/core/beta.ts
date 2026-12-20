import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../adapters/godot.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService } from "./graph.js";
import { ProductionService } from "./production.js";
import { captureStoreMedia, readStoreMediaCandidate, StoreMediaCandidate } from "./store-media.js";
import type { BetaGateContext } from "./rules.js";

export type BetaTestStatus = "not_run" | "passed" | "failed" | "not_applicable";
export type BetaTest = {
  id: string;
  projectId: string;
  category: string;
  title: string;
  applicability: "required" | "conditional";
  status: BetaTestStatus;
  note: string;
  buildId: string | null;
  updatedAt: string;
};

export type BetaDefect = {
  id: string;
  projectId: string;
  severity: "S1" | "S2" | "S3" | "S4";
  status: "open" | "verified" | "deferred" | "accepted";
  summary: string;
  details: string;
  dispositionNote: string;
  regressionBuildId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AssetRight = {
  id: string;
  projectId: string;
  assetType: string;
  assetName: string;
  source: string;
  license: string;
  proofUri: string;
  aiGenerated: boolean;
  accepted: boolean;
  restriction: string;
  updatedAt: string;
};

export type WelfareCategory =
  | "manipulative_monetization"
  | "addiction"
  | "privacy_consent"
  | "fairness_culture"
  | "accessibility"
  | "dark_patterns";
export type WelfareCheck = {
  category: WelfareCategory;
  label: string;
  status: "pending" | "passed" | "blocked";
  note: string;
  updatedAt: string | null;
};

export type ReleaseMaterials = {
  storeName: string;
  pitch: string;
  description: string;
  price: string;
  privacyNotice: string;
  supportPath: string;
  hotfixPlan: string;
  rollbackPlan: string;
  evidenceArtifacts: string[];
  updatedAt: string | null;
};

export type BetaCycle = {
  id: string;
  projectId: string;
  status: "active" | "rc_frozen";
  version: string;
  materials: ReleaseMaterials;
  welfare: WelfareCheck[];
  manifest: {
    sha256: string;
    path: string;
    snapshot: Record<string, unknown>;
    frozenAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  frozenAt: string | null;
};

export type BetaState = {
  tracked: boolean;
  beta: BetaCycle | null;
  tests: BetaTest[];
  defects: BetaDefect[];
  rights: AssetRight[];
  media: StoreMediaCandidate | null;
  readyToFreeze: boolean;
  freezeBlockers: string[];
};

type BetaRow = {
  id: string;
  project_id: string;
  status: "active" | "rc_frozen";
  version: string;
  materials_json: string;
  welfare_json: string;
  rc_manifest_json: string;
  created_at: string;
  updated_at: string;
  frozen_at: string | null;
};

type TestRow = {
  id: string;
  project_id: string;
  category: string;
  title: string;
  applicability: "required" | "conditional";
  status: BetaTestStatus;
  note: string;
  build_id: string | null;
  updated_at: string;
};

type DefectRow = {
  id: string;
  project_id: string;
  severity: "S1" | "S2" | "S3" | "S4";
  status: BetaDefect["status"];
  summary: string;
  details: string;
  disposition_note: string;
  regression_build_id: string | null;
  created_at: string;
  updated_at: string;
};

type RightRow = {
  id: string;
  project_id: string;
  asset_type: string;
  asset_name: string;
  source: string;
  license: string;
  proof_uri: string;
  ai_generated: number;
  accepted: number;
  restriction: string;
  updated_at: string;
};

const WELFARE_CATALOG: Array<[WelfareCategory, string]> = [
  ["manipulative_monetization", "操纵性付费"],
  ["addiction", "成瘾与过度使用"],
  ["privacy_consent", "隐私与同意"],
  ["fairness_culture", "公平、歧视与文化伤害"],
  ["accessibility", "重大可访问性"],
  ["dark_patterns", "暗黑模式与真实表达"]
];

const REQUIRED_TESTS: Array<[string, string]> = [
  ["build_smoke", "构建冒烟"],
  ["core_path", "核心路径"],
  ["regression", "完整回归"],
  ["install_launch", "安装／启动与退出"],
  ["rights_audit", "权利与授权核对"]
];
const CONDITIONAL_TESTS: Array<[string, string]> = [
  ["save_recovery", "存档、恢复与损坏处理"],
  ["multi_platform_input", "多平台与输入设备"],
  ["localization", "本地化与文本溢出"],
  ["network_account", "联网、账号与服务"],
  ["payments", "付费、退款与恢复购买"],
  ["telemetry", "遥测、分析收集"]
];
const RIGHTS_CATALOG: Array<[string, string]> = [
  ["code", "核心代码"],
  ["visual", "视觉与动画资产"],
  ["audio", "音乐与音效"],
  ["fonts", "字体"],
  ["third_party", "第三方库与工具"],
  ["ai", "AI 生成内容来源"],
  ["store", "商店素材与商标"]
];

function emptyMaterials(projectName: string): ReleaseMaterials {
  return {
    storeName: projectName,
    pitch: "",
    description: "",
    price: "",
    privacyNotice: "",
    supportPath: "",
    hotfixPlan: "",
    rollbackPlan: "",
    evidenceArtifacts: [],
    updatedAt: null
  };
}

function pendingWelfare(): WelfareCheck[] {
  return WELFARE_CATALOG.map(([category, label]) => ({ category, label, status: "pending", note: "", updatedAt: null }));
}

function mapTest(row: TestRow): BetaTest {
  return {
    id: row.id,
    projectId: row.project_id,
    category: row.category,
    title: row.title,
    applicability: row.applicability,
    status: row.status,
    note: row.note,
    buildId: row.build_id,
    updatedAt: row.updated_at
  };
}

function mapDefect(row: DefectRow): BetaDefect {
  return {
    id: row.id,
    projectId: row.project_id,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    details: row.details ?? "",
    dispositionNote: row.disposition_note ?? "",
    regressionBuildId: row.regression_build_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapRight(row: RightRow): AssetRight {
  return {
    id: row.id,
    projectId: row.project_id,
    assetType: row.asset_type,
    assetName: row.asset_name,
    source: row.source,
    license: row.license,
    proofUri: row.proof_uri,
    aiGenerated: Boolean(row.ai_generated),
    accepted: Boolean(row.accepted),
    restriction: row.restriction,
    updatedAt: row.updated_at
  };
}

function mapBeta(row: BetaRow): BetaCycle {
  const materials = { ...emptyMaterials(""), ...parseJson<Partial<ReleaseMaterials>>(row.materials_json, {}) } as ReleaseMaterials;
  const welfareRaw = parseJson<WelfareCheck[]>(row.welfare_json, []);
  const manifestRaw = parseJson<BetaCycle["manifest"] | null>(row.rc_manifest_json, null);
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    version: row.version,
    materials,
    welfare: welfareRaw.length ? welfareRaw : pendingWelfare(),
    manifest: manifestRaw && manifestRaw.sha256 ? manifestRaw : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    frozenAt: row.frozen_at
  };
}

export class BetaService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly production: ProductionService,
    private readonly godot: GodotAdapter
  ) {}

  private betaRow(projectId: string): BetaRow | undefined {
    return this.database.db.prepare("SELECT * FROM beta_cycles WHERE project_id = ?").get(projectId) as BetaRow | undefined;
  }

  private getBeta(projectId: string): BetaCycle | null {
    const row = this.betaRow(projectId);
    return row ? mapBeta(row) : null;
  }

  private tests(projectId: string): BetaTest[] {
    const rows = this.database.db
      .prepare("SELECT * FROM g4_test_matrix WHERE project_id = ? ORDER BY applicability DESC, category, title")
      .all(projectId) as TestRow[];
    return rows.map(mapTest);
  }

  private defects(projectId: string): BetaDefect[] {
    const rows = this.database.db
      .prepare("SELECT * FROM defects WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(projectId) as DefectRow[];
    return rows.map(mapDefect);
  }

  private rights(projectId: string): AssetRight[] {
    const rows = this.database.db
      .prepare("SELECT * FROM asset_rights WHERE project_id = ? ORDER BY asset_type, asset_name")
      .all(projectId) as RightRow[];
    return rows.map(mapRight);
  }

  private mediaCandidate(projectId: string): StoreMediaCandidate | null {
    const project = this.graph.getProject(projectId);
    const buildId = this.production.stateFor(projectId).alpha?.currentBuildId;
    if (!project.workspacePath || !buildId) return null;
    return readStoreMediaCandidate(project.workspacePath, buildId);
  }

  private freezeBlockers(projectId: string): string[] {
    const beta = this.getBeta(projectId);
    if (!beta) return ["尚未启动 Beta 与 RC 验收。"];
    if (beta.status === "rc_frozen") return [];
    const blockers: string[] = [];
    const alphaBuild = this.production.stateFor(projectId).alpha?.currentBuildId;
    if (!alphaBuild) blockers.push("缺少已冻结 Alpha 的当前主构建。");
    const tests = this.tests(projectId);
    const missingTests = tests.filter((test) => {
      if (test.applicability === "required") return test.status !== "passed";
      return !(test.status === "passed" || (test.status === "not_applicable" && test.note.trim()));
    });
    if (missingTests.length) blockers.push(`测试矩阵未闭合：${missingTests.map((test) => test.title).join("、")}。`);
    const defects = this.defects(projectId);
    const severe = defects.filter((defect) => ["S1", "S2"].includes(defect.severity) && defect.status !== "verified");
    if (severe.length) blockers.push(`仍有 ${severe.length} 个未验证关闭的 S1/S2 缺陷。`);
    const minor = defects.filter(
      (defect) =>
        ["S3", "S4"].includes(defect.severity) &&
        !["verified", "deferred", "accepted"].includes(defect.status)
    );
    if (minor.length) blockers.push(`仍有 ${minor.length} 个 S3/S4 缺陷没有修复、延期或接受决定。`);
    const rights = this.rights(projectId);
    const missingRights = rights.filter((right) => !right.accepted || !right.source.trim() || !right.license.trim() || !right.proofUri.trim());
    if (missingRights.length) blockers.push(`资产授权台账未闭合：${missingRights.map((right) => right.assetName).join("、")}。`);
    const m = beta.materials;
    if (
      !m.storeName.trim() ||
      !m.pitch.trim() ||
      !m.description.trim() ||
      !m.price.trim() ||
      !m.privacyNotice.trim() ||
      !m.supportPath.trim() ||
      !m.hotfixPlan.trim() ||
      !m.rollbackPlan.trim() ||
      !m.evidenceArtifacts.length
    ) {
      blockers.push("发布材料不完整：名称、pitch、描述、价格、隐私、支持、热修、回滚方案与真实证据产物必须齐全。");
    } else {
      const workspace = this.graph.getProject(projectId).workspacePath;
      const missingArtifacts = workspace
        ? m.evidenceArtifacts.filter((item) => !existsSync(path.resolve(workspace, item)))
        : m.evidenceArtifacts;
      if (missingArtifacts.length) blockers.push(`发布材料引用了不存在的真实产物：${missingArtifacts.join("、")}。`);
    }
    const pendingWelfareItems = beta.welfare.filter((item) => item.status !== "passed" || !item.note.trim());
    if (pendingWelfareItems.length) blockers.push(`玩家福祉检查未全部通过：${pendingWelfareItems.map((item) => item.label).join("、")}。`);
    return blockers;
  }

  stateFor(projectId: string): BetaState {
    const beta = this.getBeta(projectId);
    const blockers = this.freezeBlockers(projectId);
    return {
      tracked: !this.graph.getProject(projectId).isSample,
      beta,
      tests: this.tests(projectId),
      defects: this.defects(projectId),
      rights: this.rights(projectId),
      media: this.mediaCandidate(projectId),
      readyToFreeze: Boolean(beta?.status === "active" && blockers.length === 0),
      freezeBlockers: blockers
    };
  }

  gateContext(projectId: string): BetaGateContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) return { tracked: false, started: false, rcFrozen: false, blockers: [] };
    const beta = this.getBeta(projectId);
    return {
      tracked: true,
      started: Boolean(beta),
      rcFrozen: beta?.status === "rc_frozen",
      blockers: this.freezeBlockers(projectId)
    };
  }

  startBeta(projectId: string): BetaState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    if (project.stage !== "G4") throw new Error("只有 G4 阶段可以启动 Beta 与 RC 验收。");
    const alpha = this.production.stateFor(projectId).alpha;
    if (!alpha || alpha.status !== "frozen" || !alpha.currentBuildId) throw new Error("先冻结 Alpha 并取得当前主构建。");
    if (this.getBeta(projectId)) return this.stateFor(projectId);
    const id = `beta_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO beta_cycles(id,project_id,status,version,materials_json,welfare_json,rc_manifest_json,created_at,updated_at)
           VALUES (?,?,'active','rc-1',?,?,'{}',?,?)`
        )
        .run(id, projectId, JSON.stringify(emptyMaterials(project.name)), JSON.stringify(pendingWelfare()), now, now);
      const insertTest = this.database.db.prepare(
        `INSERT INTO g4_test_matrix(id,project_id,category,title,applicability,status,note,build_id,updated_at)
         VALUES (?,?,?,?,?, 'not_run', '', ?, ?)`
      );
      for (const [category, title] of REQUIRED_TESTS) {
        insertTest.run(`test_${randomUUID().slice(0, 10)}`, projectId, category, title, "required", alpha.currentBuildId, now);
      }
      for (const [category, title] of CONDITIONAL_TESTS) {
        insertTest.run(`test_${randomUUID().slice(0, 10)}`, projectId, category, title, "conditional", alpha.currentBuildId, now);
      }
      for (const risk of alpha.betaRiskTests) {
        insertTest.run(`test_${randomUUID().slice(0, 10)}`, projectId, "beta_risk", risk, "required", alpha.currentBuildId, now);
      }
      const insertRight = this.database.db.prepare(
        `INSERT INTO asset_rights(id,project_id,asset_type,asset_name,created_at,updated_at)
         VALUES (?,?,?,?,?,?)`
      );
      for (const [assetType, assetName] of RIGHTS_CATALOG) {
        insertRight.run(`right_${randomUUID().slice(0, 10)}`, projectId, assetType, assetName, now, now);
      }
      this.graph.appendAudit(projectId, project.revision, "Director AI", "beta.start", id, { alphaBuild: alpha.currentBuildId }, now);
    });
    return this.stateFor(projectId);
  }

  updateTest(projectId: string, testId: string, input: { status: BetaTestStatus; note?: string }): BetaState {
    const test = this.tests(projectId).find((item) => item.id === testId);
    if (!test) throw new Error("未知测试矩阵项。");
    if (this.getBeta(projectId)?.status === "rc_frozen") throw new Error("RC 已冻结，不再修改测试矩阵。");
    const note = input.note?.trim() ?? "";
    if (test.applicability === "required" && input.status === "not_applicable") throw new Error("必做测试不能标记为不适用。");
    if (input.status === "not_applicable" && !note) throw new Error("条件项标为不适用时必须写明依据。");
    const now = nowIso();
    this.database.db
      .prepare("UPDATE g4_test_matrix SET status = ?, note = ?, updated_at = ? WHERE project_id = ? AND id = ?")
      .run(input.status, note, now, projectId, testId);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Verifier AI", "beta.test.result", testId, { status: input.status, note }, now);
    return this.stateFor(projectId);
  }

  addTest(projectId: string, input: { title: string; applicability: "required" | "conditional" }): BetaState {
    const beta = this.getBeta(projectId);
    if (!beta) throw new Error("先启动 Beta 与 RC 验收，再添加项目专项测试。");
    if (beta.status === "rc_frozen") throw new Error("RC 已冻结，不再新增测试矩阵项。");
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，不能添加项目专项测试。");
    if (input.applicability !== "required" && input.applicability !== "conditional") {
      throw new Error("测试适用性必须是必做或条件适用。");
    }
    const title = input.title.trim();
    if (!title) throw new Error("项目专项测试名称不能为空。");
    if (title.length > 120) throw new Error("项目专项测试名称不能超过 120 个字符。");
    const existing = this.tests(projectId);
    if (existing.some((test) => test.title.trim().toLocaleLowerCase() === title.toLocaleLowerCase())) {
      throw new Error(`测试矩阵已存在同名项：${title}`);
    }
    const alpha = this.production.stateFor(projectId).alpha;
    const id = `test_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO g4_test_matrix(id,project_id,category,title,applicability,status,note,build_id,updated_at)
         VALUES (?,?,?,?,?, 'not_run', '', ?, ?)`
      )
      .run(id, projectId, "project_specific", title, input.applicability, alpha?.currentBuildId ?? null, now);
    this.graph.appendAudit(
      projectId,
      project.revision,
      "User via Beta Room",
      "beta.test.add",
      id,
      { title, applicability: input.applicability },
      now
    );
    return this.stateFor(projectId);
  }

  removeTest(projectId: string, testId: string): BetaState {
    const beta = this.getBeta(projectId);
    if (!beta) throw new Error("尚未启动 Beta 与 RC 验收。");
    if (beta.status === "rc_frozen") throw new Error("RC 已冻结，不再移除测试矩阵项。");
    const test = this.tests(projectId).find((item) => item.id === testId);
    if (!test) throw new Error("未知测试矩阵项。");
    if (test.category !== "project_specific") {
      throw new Error("只能移除项目自定义测试；平台必做项、条件项和 Alpha 风险项不可删除。");
    }
    const now = nowIso();
    this.database.db.prepare("DELETE FROM g4_test_matrix WHERE project_id = ? AND id = ?").run(projectId, testId);
    this.graph.appendAudit(
      projectId,
      this.graph.getProject(projectId).revision,
      "User via Beta Room",
      "beta.test.remove",
      testId,
      { title: test.title, applicability: test.applicability },
      now
    );
    return this.stateFor(projectId);
  }

  addDefect(projectId: string, input: { summary: string; severity: "S1" | "S2" | "S3" | "S4"; details?: string }): BetaState {
    if (this.getBeta(projectId)?.status === "rc_frozen") throw new Error("RC 已冻结，不再登记新缺陷。");
    const summary = input.summary.trim();
    if (!summary) throw new Error("缺陷摘要不能为空。");
    const id = `defect_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO defects(id,project_id,severity,status,summary,details,disposition_note,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .run(id, projectId, input.severity, "open", summary, input.details?.trim() ?? "", "", now, now);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Verifier AI", "beta.defect.add", id, { severity: input.severity, summary }, now);
    return this.stateFor(projectId);
  }

  dispositionDefect(
    projectId: string,
    defectId: string,
    input: { status: "verified" | "deferred" | "accepted"; note?: string; regressionBuildId?: string }
  ): BetaState {
    if (this.getBeta(projectId)?.status === "rc_frozen") throw new Error("RC 已冻结，不再修改缺陷。");
    const defect = this.defects(projectId).find((item) => item.id === defectId);
    if (!defect) throw new Error("未知缺陷。");
    const note = input.note?.trim() ?? "";
    if (["S1", "S2"].includes(defect.severity) && input.status !== "verified") {
      throw new Error("S1/S2 不能延期或接受，只能修复后回归验证关闭。");
    }
    if (["deferred", "accepted"].includes(input.status) && !note) throw new Error("延期或接受必须写明理由。");
    let regressionBuildId: string | null = input.regressionBuildId?.trim() || null;
    if (input.status === "verified") {
      const buildId = regressionBuildId ?? this.production.stateFor(projectId).alpha?.currentBuildId ?? null;
      const build = buildId ? this.production.builds(projectId).find((item) => item.id === buildId && item.status === "integrated") : null;
      if (!build) throw new Error("关闭缺陷必须绑定一个真实整合构建作为回归构建。");
      regressionBuildId = build.id;
    }
    const now = nowIso();
    this.database.db
      .prepare(
        "UPDATE defects SET status = ?, disposition_note = ?, regression_build_id = ?, updated_at = ? WHERE project_id = ? AND id = ?"
      )
      .run(input.status, note, regressionBuildId, now, projectId, defectId);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Verifier AI", "beta.defect.disposition", defectId, { status: input.status, note, regressionBuildId }, now);
    return this.stateFor(projectId);
  }

  updateAssetRight(
    projectId: string,
    rightId: string,
    input: { source: string; license: string; proofUri: string; aiGenerated?: boolean; accepted?: boolean; restriction?: string }
  ): BetaState {
    if (this.getBeta(projectId)?.status === "rc_frozen") throw new Error("RC 已冻结，不再修改授权台账。");
    const existing = this.rights(projectId).find((item) => item.id === rightId);
    if (!existing) throw new Error("未知资产台账项。");
    const source = input.source.trim();
    const license = input.license.trim();
    const proofUri = input.proofUri.trim();
    if (input.accepted && (!source || !license || !proofUri)) throw new Error("接受资产前必须填写来源、授权与证据位置。");
    const now = nowIso();
    this.database.db
      .prepare(
        `UPDATE asset_rights SET source = ?, license = ?, proof_uri = ?, ai_generated = ?, accepted = ?, restriction = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`
      )
      .run(source, license, proofUri, input.aiGenerated ? 1 : 0, input.accepted ? 1 : 0, input.restriction?.trim() ?? "", now, projectId, rightId);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "beta.rights.update", rightId, { source, license, proofUri, accepted: Boolean(input.accepted) }, now);
    return this.stateFor(projectId);
  }

  prepareMaterials(projectId: string, input: { price: string; supportPath: string }): BetaState {
    const project = this.graph.getProject(projectId);
    const beta = this.getBeta(projectId);
    if (!beta || beta.status === "rc_frozen") throw new Error("Beta 未启动或 RC 已冻结。");
    const price = input.price.trim();
    const supportPath = input.supportPath.trim();
    if (!price || !supportPath) throw new Error("价格与支持入口必须由人确认。");
    const alphaBuild = this.production.builds(projectId).find((build) => build.id === this.production.stateFor(projectId).alpha?.currentBuildId);
    if (!alphaBuild) throw new Error("缺少 Alpha 当前构建。");
    const slice = this.database.db.prepare("SELECT contract_json FROM vertical_slices WHERE project_id = ?").get(projectId) as
      | { contract_json: string }
      | undefined;
    const contract = slice ? parseJson<{ qualityDescription?: string; representativeContentFamily?: string }>(slice.contract_json, {}) : {};
    const artifacts: string[] = [];
    const manifestRelative = `production/builds/${alphaBuild.id}/MANIFEST.json`;
    if (!existsSync(path.join(project.workspacePath!, manifestRelative))) {
      // Production builds live at their immutable directory; use workspace-relative path only when it resolves inside workspace.
      const relative = path.relative(project.workspacePath!, path.join(alphaBuild.directory, "MANIFEST.json")).replaceAll("\\", "/");
      if (!relative.startsWith("..")) artifacts.push(relative);
    } else artifacts.push(manifestRelative);
    const qualityRow = this.database.db.prepare("SELECT quality_json FROM vertical_slices WHERE project_id = ?").get(projectId) as
      | { quality_json: string }
      | undefined;
    const quality = parseJson<{ relativePath?: string }>(qualityRow?.quality_json, {});
    if (quality.relativePath && existsSync(path.resolve(project.workspacePath!, quality.relativePath))) artifacts.push(quality.relativePath);
    const media = this.mediaCandidate(projectId);
    if (media) {
      const mediaRoot = path.join(project.workspacePath!, "production", "media", alphaBuild.id);
      artifacts.push(
        path.relative(project.workspacePath!, path.join(mediaRoot, "STORE_MEDIA_MANIFEST.json")).replaceAll("\\", "/"),
        path.relative(project.workspacePath!, path.join(mediaRoot, media.screenshot.path)).replaceAll("\\", "/"),
        path.relative(project.workspacePath!, path.join(mediaRoot, media.video.path)).replaceAll("\\", "/")
      );
    }
    const materials: ReleaseMaterials = {
      storeName: project.name,
      pitch: contract.qualityDescription || `${project.name}：${project.description || "可玩的独立游戏体验"}`,
      description: `${project.name} 是一款${contract.representativeContentFamily || project.description || "独立游戏"}。${contract.qualityDescription || ""}`,
      price,
      privacyNotice: "当前候选为本地离线 Windows 构建；不包含账号、联网遥测或付费收集。最终发布前必须按实际构建再次核对。",
      supportPath,
      hotfixPlan: "仅修复发布阻断与回归缺陷；任何改动重跑受影响测试并生成新候选，不原地覆盖 RC。",
      rollbackPlan: `回滚到 ${alphaBuild.id}；若新包异常，重新发布上一签署构建并核对 SHA-256。`,
      evidenceArtifacts: [...new Set(artifacts)],
      updatedAt: nowIso()
    };
    this.database.db
      .prepare("UPDATE beta_cycles SET materials_json = ?, updated_at = ? WHERE project_id = ?")
      .run(JSON.stringify(materials), materials.updatedAt, projectId);
    this.graph.appendAudit(projectId, project.revision, "Director AI", "beta.materials.prepare", beta.id, materials, materials.updatedAt!);
    return this.stateFor(projectId);
  }

  async captureStoreMedia(projectId: string): Promise<BetaState> {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const beta = this.getBeta(projectId);
    if (!beta || beta.status === "rc_frozen") throw new Error("Beta 未启动或 RC 已冻结，不能重新采集商店画面。");
    const alpha = this.production.stateFor(projectId).alpha;
    const build = this.production.builds(projectId).find((item) => item.id === alpha?.currentBuildId && item.status === "integrated");
    if (!build) throw new Error("缺少 Alpha 当前整合构建，不能采集商店画面。");
    const candidate = await captureStoreMedia({
      workspaceRoot: project.workspacePath!,
      projectId,
      build,
      godot: this.godot
    });
    const mediaRoot = path.join(project.workspacePath!, "production", "media", build.id);
    const artifacts = [
      path.relative(project.workspacePath!, path.join(mediaRoot, "STORE_MEDIA_MANIFEST.json")).replaceAll("\\", "/"),
      path.relative(project.workspacePath!, path.join(mediaRoot, candidate.screenshot.path)).replaceAll("\\", "/"),
      path.relative(project.workspacePath!, path.join(mediaRoot, candidate.video.path)).replaceAll("\\", "/")
    ];
    const fresh = this.getBeta(projectId);
    if (fresh?.materials.updatedAt) {
      const materials = { ...fresh.materials, evidenceArtifacts: [...new Set([...fresh.materials.evidenceArtifacts, ...artifacts])], updatedAt: nowIso() };
      this.database.db
        .prepare("UPDATE beta_cycles SET materials_json = ?, updated_at = ? WHERE project_id = ?")
        .run(JSON.stringify(materials), materials.updatedAt, projectId);
    }
    const now = nowIso();
    this.graph.appendAudit(
      projectId,
      project.revision,
      "Verifier AI",
      "beta.store_media.capture",
      build.id,
      {
        manifestSha256: candidate.manifestSha256,
        screenshotSha256: candidate.screenshot.sha256,
        videoSha256: candidate.video.sha256,
        frames: candidate.video.frames,
        humanReview: candidate.humanReview
      },
      now
    );
    const subject = this.graph.getNodes(projectId).find((node) => node.status === "active")?.id;
    if (subject) {
      this.evidence.attach(projectId, {
        id: `ev:store-media:${build.id}:${candidate.manifestSha256.slice(0, 12)}`,
        graphRevision: project.revision,
        kind: "technical",
        status: "passed",
        subjectIds: [subject],
        dependencyIds: [],
        environmentDigest: stableHash({ buildId: build.id, buildSha256: build.artifactSha256, engine: candidate.engineSha256 }),
        artifactUri: path.join(mediaRoot, "STORE_MEDIA_MANIFEST.json"),
        artifactSha256: candidate.manifestSha256,
        report: {
          summary: `从 Alpha 当前构建真实采集商店截图与 ${candidate.video.durationSeconds} 秒视频；画面质量仍待人工审阅。`,
          buildId: build.id,
          screenshot: candidate.screenshot,
          video: candidate.video,
          humanReview: "pending"
        }
      });
    }
    return this.stateFor(projectId);
  }

  storeMediaFile(projectId: string, kind: "screenshot" | "video"): string | null {
    const project = this.graph.getProject(projectId);
    const media = this.mediaCandidate(projectId);
    if (!project.workspacePath || !media) return null;
    const relative = kind === "screenshot" ? media.screenshot.path : media.video.path;
    return path.join(project.workspacePath, "production", "media", media.buildId, relative);
  }

  updateWelfare(projectId: string, category: WelfareCategory, status: "passed" | "blocked" | "pending", note = ""): BetaState {
    const beta = this.getBeta(projectId);
    if (!beta || beta.status === "rc_frozen") throw new Error("Beta 未启动或 RC 已冻结。");
    const welfare = beta.welfare.map((item) =>
      item.category === category ? { ...item, status, note: note.trim(), updatedAt: nowIso() } : item
    );
    if (!welfare.some((item) => item.category === category)) throw new Error("未知玩家福祉类别。");
    const now = nowIso();
    this.database.db.prepare("UPDATE beta_cycles SET welfare_json = ?, updated_at = ? WHERE project_id = ?").run(JSON.stringify(welfare), now, projectId);
    this.graph.appendAudit(projectId, this.graph.getProject(projectId).revision, "Director AI", "beta.welfare.update", category, { status, note }, now);
    return this.stateFor(projectId);
  }

  freezeRC(projectId: string, note = ""): BetaState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const beta = this.getBeta(projectId);
    if (!beta) throw new Error("先启动 Beta 与 RC 验收。");
    if (beta.status === "rc_frozen") return this.stateFor(projectId);
    if (project.stage !== "G4") throw new Error("只有 G4 阶段可以冻结 RC。");
    const blockers = this.freezeBlockers(projectId);
    if (blockers.length) throw new Error(`RC 尚不能冻结：${blockers.join(" ")}`);
    const alpha = this.production.stateFor(projectId).alpha;
    const build = this.production.builds(projectId).find((item) => item.id === alpha?.currentBuildId);
    if (!build) throw new Error("Alpha 当前构建缺失。");
    const frozenAt = nowIso();
    const tests = this.tests(projectId);
    const defects = this.defects(projectId);
    const rights = this.rights(projectId);
    const storeMedia = this.mediaCandidate(projectId);
    const snapshot = {
      version: beta.version,
      projectId,
      buildId: build.id,
      buildSha256: build.artifactSha256,
      tests: tests.map((item) => ({ category: item.category, title: item.title, applicability: item.applicability, status: item.status, note: item.note })),
      defects: defects.map((item) => ({ id: item.id, severity: item.severity, status: item.status, summary: item.summary, dispositionNote: item.dispositionNote, regressionBuildId: item.regressionBuildId })),
      rights: rights.map((item) => ({ assetType: item.assetType, assetName: item.assetName, source: item.source, license: item.license, proofUri: item.proofUri, aiGenerated: item.aiGenerated, restriction: item.restriction })),
      materials: beta.materials,
      storeMedia: storeMedia
        ? {
            buildId: build.id,
            manifestSha256: storeMedia.manifestSha256,
            screenshotSha256: storeMedia.screenshot.sha256,
            videoSha256: storeMedia.video.sha256,
            humanReview: storeMedia.humanReview
          }
        : null,
      welfare: beta.welfare,
      note: note.trim(),
      frozenAt
    };
    const sha256 = stableHash(snapshot);
    const rcDir = path.join(project.workspacePath!, "production", "rc", beta.version);
    mkdirSync(rcDir, { recursive: true });
    const manifestPath = path.join(rcDir, "RC_MANIFEST.json");
    writeFileSync(manifestPath, JSON.stringify({ sha256, snapshot }, null, 2), "utf8");
    const manifest = { sha256, path: manifestPath, snapshot, frozenAt };
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE beta_cycles SET status = 'rc_frozen', rc_manifest_json = ?, frozen_at = ?, updated_at = ? WHERE project_id = ?")
        .run(JSON.stringify(manifest), frozenAt, frozenAt, projectId);
      this.graph.appendAudit(projectId, project.revision, "Verifier AI", "beta.rc.freeze", beta.version, manifest, frozenAt);
    });
    const sliceRow = this.database.db.prepare("SELECT contract_json FROM vertical_slices WHERE project_id = ?").get(projectId) as
      | { contract_json: string }
      | undefined;
    const contract = sliceRow ? parseJson<{ subjectIds?: string[] }>(sliceRow.contract_json, {}) : {};
    const activeIds = new Set(this.graph.getNodes(projectId).filter((node) => node.status === "active").map((node) => node.id));
    const subjectIds = contract.subjectIds?.filter((id) => activeIds.has(id));
    const fallback = this.graph.getNodes(projectId).find((node) => node.status === "active")?.id;
    const evidenceSubjects = subjectIds?.length ? subjectIds : fallback ? [fallback] : [];
    if (!evidenceSubjects.length) throw new Error("没有可用于绑定 RC 证据的有效意图节点。");
    this.evidence.attach(projectId, {
      id: `ev:rc:${beta.version}:verifier`,
      graphRevision: project.revision,
      kind: "verifier",
      status: "passed",
      subjectIds: evidenceSubjects,
      dependencyIds: [],
      environmentDigest: stableHash({ buildId: build.id, buildSha256: build.artifactSha256, version: beta.version }),
      artifactUri: manifestPath,
      artifactSha256: sha256,
      report: {
        summary: `候选 ${beta.version} 已冻结：测试矩阵、缺陷处置、发布材料与玩家福祉全部闭合。`,
        version: beta.version,
        buildId: build.id,
        tests: tests.length,
        defects: defects.length,
        manifestSha256: sha256
      }
    });
    this.evidence.attach(projectId, {
      id: `ev:rc:${beta.version}:rights`,
      graphRevision: project.revision,
      kind: "rights",
      status: "passed",
      subjectIds: evidenceSubjects,
      dependencyIds: [],
      environmentDigest: stableHash({ version: beta.version, rights: rights.length }),
      artifactUri: manifestPath,
      artifactSha256: sha256,
      report: {
        summary: `${rights.length} 类资产来源、授权、证据位置与 AI 来源已登记；发布材料引用真实构建和品质样例。`,
        assets: rights.map((item) => ({ type: item.assetType, name: item.assetName, license: item.license })),
        manifestSha256: sha256
      }
    });
    return this.stateFor(projectId);
  }
}
