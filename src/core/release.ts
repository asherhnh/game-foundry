import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter, GodotDoctor } from "../adapters/godot.js";
import { ItchAdapter, ItchDoctor, normalizeItchTarget } from "../adapters/itch.js";
import { CommandBroker } from "../security/broker.js";
import { BetaService } from "./beta.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { EvidenceService, stableHash } from "./evidence.js";
import { GraphService } from "./graph.js";
import { ProductionService } from "./production.js";
import type { ReleaseGateContext } from "./rules.js";

export type ReleaseApproval = {
  decision: "go";
  approvedBy: "User" | "Director AI";
  approvalEvidence?: string;
  approvedAt: string;
  note: string;
  artifactSha256: string;
  rcManifestSha256: string;
  scope: {
    channel: "windows";
    visibility: "unlisted";
    maxPublishes: number;
    rollbackAllowed: boolean;
    hotfixAllowlist: string[];
  };
};

export type ReleaseStatus =
  | "preparing"
  | "exported"
  | "approved"
  | "no_go"
  | "published"
  | "failed"
  | "unknown_outcome"
  | "rolled_back"
  | "archived";

export type ReleaseRecord = {
  id: string;
  projectId: string;
  version: string;
  buildId: string;
  rcVersion: string;
  rcManifestSha256: string;
  status: ReleaseStatus;
  packageDir: string;
  packageSha256: string | null;
  archivePath: string | null;
  archiveSha256: string | null;
  channel: "windows";
  visibility: "unlisted";
  approval: ReleaseApproval | null;
  publishedAt: string | null;
  externalVersion: string | null;
  rollbackReleaseId: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type ReleaseState = {
  tracked: boolean;
  rcReady: boolean;
  rcBlockers: string[];
  tools: { godot: GodotDoctor | Record<string, unknown>; itch: ItchDoctor | Record<string, unknown> };
  releases: ReleaseRecord[];
  activeRelease: ReleaseRecord | null;
  canPublishVerified: boolean;
  blockers: string[];
};

export type ExportPackageResult = {
  ok: boolean;
  packageDir?: string;
  archivePath?: string | null;
  archiveSha256?: string | null;
  error?: string;
  stdout?: string;
  stderr?: string;
};

export type VerifyPackageResult = { ok: boolean; error?: string; stdout?: string; stderr?: string };
export type PublishResult = {
  ok: boolean;
  outcome?: "confirmed_not_applied" | "unknown";
  error?: string;
  externalVersion?: string;
  stdout?: string;
  stderr?: string;
};
export type ChannelStatusResult = {
  exists: boolean;
  version: string | null;
  artifactSha256?: string | null;
  error?: string;
};

export interface ReleaseToolkit {
  doctor(): { godot: GodotDoctor; itch: ItchDoctor };
  exportWindows(input: {
    workspaceRoot: string;
    releaseId: string;
    version: string;
    projectName: string;
    sourceGameDir: string;
    outputRoot: string;
  }): Promise<ExportPackageResult>;
  verifyPackage(input: { workspaceRoot: string; packageDir: string }): Promise<VerifyPackageResult>;
  publish(input: {
    workspaceRoot: string;
    releaseId: string;
    version: string;
    packageDir: string;
  }): Promise<PublishResult>;
  channelStatus(input: { workspaceRoot: string; version?: string }): Promise<ChannelStatusResult>;
  rollback(input: {
    workspaceRoot: string;
    targetReleaseId: string;
    version: string;
    packageDir: string;
  }): Promise<PublishResult>;
}

type ReleaseRow = {
  id: string;
  project_id: string;
  version: string;
  build_id: string | null;
  status: ReleaseStatus;
  artifact_sha256: string | null;
  approval_json: string;
  package_dir: string;
  package_sha256: string | null;
  archive_path: string | null;
  archive_sha256: string | null;
  channel: "windows";
  visibility: "unlisted";
  published_at: string | null;
  external_version: string | null;
  rollback_release_id: string | null;
  notes: string;
  rc_manifest_sha256: string | null;
  created_at: string;
  updated_at: string | null;
};

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function listPackageFiles(root: string, current = root): Array<{ relative: string; absolute: string }> {
  if (!existsSync(root)) return [];
  const result: Array<{ relative: string; absolute: string }> = [];
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) result.push(...listPackageFiles(root, absolute));
    else if (entry.isFile()) result.push({ relative: path.relative(root, absolute).replaceAll("\\", "/"), absolute });
  }
  return result;
}

function packageDigest(packageDir: string): string {
  const files = listPackageFiles(packageDir)
    .sort((a, b) => a.relative.localeCompare(b.relative))
    .map((file) => ({ path: file.relative, sha256: sha256File(file.absolute), bytes: statSync(file.absolute).size }));
  return stableHash(files);
}

function mapRelease(row: ReleaseRow): ReleaseRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    version: row.version,
    buildId: row.build_id ?? "",
    rcVersion: "rc-1",
    rcManifestSha256: row.rc_manifest_sha256 ?? "",
    status: row.status,
    packageDir: row.package_dir ?? "",
    packageSha256: row.package_sha256 ?? row.artifact_sha256,
    archivePath: row.archive_path,
    archiveSha256: row.archive_sha256,
    channel: "windows",
    visibility: "unlisted",
    approval: parseJson<ReleaseApproval | null>(row.approval_json, null),
    publishedAt: row.published_at,
    externalVersion: row.external_version,
    rollbackReleaseId: row.rollback_release_id,
    notes: row.notes ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at
  };
}

export class LocalReleaseToolkit implements ReleaseToolkit {
  constructor(
    private readonly godot: GodotAdapter,
    private readonly itch: ItchAdapter
  ) {}

  doctor(): { godot: GodotDoctor; itch: ItchDoctor } {
    return { godot: this.godot.doctor(), itch: this.itch.doctor() };
  }

  async exportWindows(input: {
    workspaceRoot: string;
    releaseId: string;
    version: string;
    projectName: string;
    sourceGameDir: string;
    outputRoot: string;
  }): Promise<ExportPackageResult> {
    const godot = this.godot.doctor();
    if (!godot.available || !godot.path || !godot.matchesPin) {
      return { ok: false, error: godot.detail };
    }
    if (!godot.exportTemplatesPresent) {
      return { ok: false, error: `${godot.detail} 导出未开始，未产生发布包。` };
    }
    const staging = path.join(input.outputRoot, "export-source");
    const packageDir = path.join(input.outputRoot, "package");
    rmSync(staging, { recursive: true, force: true });
    rmSync(packageDir, { recursive: true, force: true });
    mkdirSync(input.outputRoot, { recursive: true });
    cpSync(input.sourceGameDir, staging, {
      recursive: true,
      filter: (source) => !['.godot', '.git'].includes(path.basename(source))
    });
    const presetPath = path.join(staging, "export_presets.cfg");
    if (!existsSync(presetPath)) {
      writeFileSync(
        presetPath,
`[preset.0]\n\nname="Windows Desktop"\nplatform="Windows Desktop"\nrunnable=true\nexport_filter="all_resources"\ninclude_filter=""\nexclude_filter="addons/gdUnit4/*,tests/*,reports/*"\nexport_path=""\n\n[preset.0.options]\n\nbinary_format/embed_pck=true\nbinary_format/architecture="x86_64"\ntexture_format/s3tc_bptc=true\ntexture_format/etc2_astc=false\n`,
        "utf8"
      );
    }
    mkdirSync(packageDir, { recursive: true });
    const safeName = input.projectName.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "Game";
    const exePath = path.join(packageDir, `${safeName}.exe`);
    const broker = new CommandBroker(input.workspaceRoot);
    let exportStdout = "";
    let exportStderr = "";
    try {
      const run = await broker.run({
        command: godot.path,
        args: ["--headless", "--path", staging, "--export-release", "Windows Desktop", exePath],
        cwd: input.outputRoot,
        allowedCommands: [godot.path],
        envAllowlist: ["PATH", "PATHEXT", "SystemRoot", "WINDIR", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP"],
        timeoutMs: 120_000,
        maxOutputBytes: 1_000_000
      });
      exportStdout = run.stdout;
      exportStderr = run.stderr;
      if (run.timedOut || run.exitCode !== 0 || !existsSync(exePath)) {
        return { ok: false, error: `Godot Windows 导出失败（exit ${run.exitCode}）。`, stdout: run.stdout, stderr: run.stderr };
      }
    } catch (error) {
      return { ok: false, error: `Godot Windows 导出无法运行：${error instanceof Error ? error.message : String(error)}` };
    }
    const archivePath = path.join(input.outputRoot, `${safeName}-${input.version}-windows.zip`);
    try {
      const archive = await broker.run({
        command: "tar.exe",
        args: ["-a", "-c", "-f", archivePath, "-C", packageDir, "."],
        cwd: input.outputRoot,
        allowedCommands: ["tar.exe"],
        timeoutMs: 60_000
      });
      if (archive.exitCode !== 0 || !existsSync(archivePath)) {
        return { ok: false, error: "发布目录已导出，但 ZIP 归档失败。", stdout: archive.stdout, stderr: archive.stderr };
      }
      return {
        ok: true,
        packageDir,
        archivePath,
        archiveSha256: sha256File(archivePath),
        stdout: exportStdout,
        stderr: exportStderr
      };
    } catch (error) {
      return { ok: false, error: `发布包归档失败：${error instanceof Error ? error.message : String(error)}` };
    }
  }

  async verifyPackage(input: { workspaceRoot: string; packageDir: string }): Promise<VerifyPackageResult> {
    const executables = listPackageFiles(input.packageDir).filter((file) => file.relative.toLowerCase().endsWith(".exe"));
    const executable = executables[0]?.absolute;
    if (!executable) return { ok: false, error: "导出目录没有 Windows EXE。" };
    const broker = new CommandBroker(input.workspaceRoot);
    try {
      const run = await broker.run({
        command: executable,
        args: ["--headless", "--quit-after", "3"],
        cwd: input.packageDir,
        allowedCommands: [executable],
        envAllowlist: ["PATH", "PATHEXT", "SystemRoot", "WINDIR", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP"],
        timeoutMs: 30_000,
        maxOutputBytes: 500_000
      });
      if (run.timedOut || run.exitCode !== 0) {
        return { ok: false, error: `干净目录启动验证失败（exit ${run.exitCode}）。`, stdout: run.stdout, stderr: run.stderr };
      }
      if (/SCRIPT ERROR|Parse Error|Failed to load script/i.test(`${run.stdout}\n${run.stderr}`)) {
        return { ok: false, error: "导出构建报告脚本错误。", stdout: run.stdout, stderr: run.stderr };
      }
      return { ok: true, stdout: run.stdout, stderr: run.stderr };
    } catch (error) {
      return { ok: false, error: `导出构建无法启动：${error instanceof Error ? error.message : String(error)}` };
    }
  }

  private target(): string {
    const root = process.env.FOUNDRY_ITCH_TARGET;
    if (!root) throw new Error("未配置 FOUNDRY_ITCH_TARGET。");
    return normalizeItchTarget(root);
  }

  async publish(input: { workspaceRoot: string; releaseId: string; version: string; packageDir: string }): Promise<PublishResult> {
    const doctor = this.itch.doctor();
    if (!doctor.available || !doctor.path || !doctor.credentialsPresent || !doctor.pagePrepared) {
      return { ok: false, outcome: "confirmed_not_applied", error: doctor.detail };
    }
    const broker = new CommandBroker(input.workspaceRoot);
    try {
      const run = await broker.run({
        command: doctor.path,
        args: [
          ...(process.env.FOUNDRY_BUTLER_IDENTITY ? ["--identity", process.env.FOUNDRY_BUTLER_IDENTITY] : []),
          "push",
          input.packageDir,
          this.target(),
          "--userversion",
          input.version
        ],
        cwd: input.workspaceRoot,
        allowedCommands: [doctor.path],
        envAllowlist: ["PATH", "PATHEXT", "SystemRoot", "WINDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA"],
        env: process.env.BUTLER_API_KEY ? { BUTLER_API_KEY: process.env.BUTLER_API_KEY } : {},
        timeoutMs: 10 * 60_000,
        maxOutputBytes: 1_000_000
      });
      if (run.timedOut) return { ok: false, outcome: "unknown", error: "Butler 上传超时；结果未知，必须只读核对频道后才可决定。" };
      if (run.exitCode !== 0) return { ok: false, outcome: "confirmed_not_applied", error: `Butler 失败（exit ${run.exitCode}）。`, stdout: run.stdout, stderr: run.stderr };
      return { ok: true, externalVersion: input.version, stdout: run.stdout, stderr: run.stderr };
    } catch (error) {
      return { ok: false, outcome: "unknown", error: `Butler 调用结果未知：${error instanceof Error ? error.message : String(error)}` };
    }
  }

  async channelStatus(input: { workspaceRoot: string; version?: string }): Promise<ChannelStatusResult> {
    const doctor = this.itch.doctor();
    if (!doctor.available || !doctor.path || !doctor.pagePrepared) {
      return { exists: false, version: null, error: doctor.detail };
    }
    const broker = new CommandBroker(input.workspaceRoot);
    try {
      const run = await broker.run({
        command: doctor.path,
        args: [
          ...(process.env.FOUNDRY_BUTLER_IDENTITY ? ["--identity", process.env.FOUNDRY_BUTLER_IDENTITY] : []),
          "status",
          this.target()
        ],
        cwd: input.workspaceRoot,
        allowedCommands: [doctor.path],
        envAllowlist: ["PATH", "PATHEXT", "SystemRoot", "WINDIR", "USERPROFILE", "APPDATA", "LOCALAPPDATA"],
        env: process.env.BUTLER_API_KEY ? { BUTLER_API_KEY: process.env.BUTLER_API_KEY } : {},
        timeoutMs: 60_000
      });
      if (run.exitCode !== 0) return { exists: false, version: null, error: `Butler 状态查询失败（exit ${run.exitCode}）。` };
      const output = `${run.stdout}\n${run.stderr}`;
      const versionMatch = /(?:version|build)[^\w.-]*([A-Za-z0-9][A-Za-z0-9._-]*)/i.exec(output);
      const version = versionMatch?.[1] ?? input.version ?? null;
      return { exists: Boolean(version), version, artifactSha256: null };
    } catch (error) {
      return { exists: false, version: null, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async rollback(input: { workspaceRoot: string; targetReleaseId: string; version: string; packageDir: string }): Promise<PublishResult> {
    return this.publish({
      workspaceRoot: input.workspaceRoot,
      releaseId: input.targetReleaseId,
      version: input.version,
      packageDir: input.packageDir
    });
  }
}

export class ReleaseService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly evidence: EvidenceService,
    private readonly production: ProductionService,
    private readonly beta: BetaService,
    private readonly toolkit: ReleaseToolkit
  ) {}

  private rows(projectId: string): ReleaseRow[] {
    return this.database.db
      .prepare("SELECT * FROM releases WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(projectId) as ReleaseRow[];
  }

  private row(releaseId: string): ReleaseRow | undefined {
    return this.database.db.prepare("SELECT * FROM releases WHERE id = ?").get(releaseId) as ReleaseRow | undefined;
  }

  private releases(projectId: string): ReleaseRecord[] {
    return this.rows(projectId).map(mapRelease);
  }

  private rcStatus(projectId: string): { ready: boolean; blockers: string[]; sha256: string | null } {
    const beta = this.beta.stateFor(projectId).beta;
    if (!beta || beta.status !== "rc_frozen" || !beta.manifest) {
      return { ready: false, blockers: ["尚未冻结唯一 RC。"], sha256: null };
    }
    const blockers: string[] = [];
    if (!existsSync(beta.manifest.path)) blockers.push("RC_MANIFEST.json 不存在。");
    else {
      try {
        const disk = JSON.parse(readFileSync(beta.manifest.path, "utf8")) as { snapshot?: unknown; sha256?: string };
        const digest = stableHash(disk.snapshot ?? {});
        if (digest !== beta.manifest.sha256 || disk.sha256 !== beta.manifest.sha256) blockers.push("RC 清单内容与冻结 SHA-256 不一致。");
      } catch {
        blockers.push("RC 清单无法解析。");
      }
    }
    return { ready: blockers.length === 0, blockers, sha256: beta.manifest.sha256 };
  }

  stateFor(projectId: string): ReleaseState {
    const tracked = !this.graph.getProject(projectId).isSample;
    const rc = this.rcStatus(projectId);
    const releases = this.releases(projectId);
    const latest = releases[0] ?? null;
    const active =
      latest && ["published", "rolled_back", "archived"].includes(latest.status)
        ? releases.find((release) => release.status === "published") ?? latest
        : latest;
    const blockers = [...rc.blockers];
    if (rc.ready && !active) blockers.push("尚未创建发布候选。");
    if (active && active.status !== "published") {
      blockers.push(
        active.notes ||
          (active.status === "preparing"
            ? "发布候选尚未导出 Windows 包。"
            : active.status === "exported"
              ? "发布包已验证，等待人工 GO/NO-GO。"
              : active.status === "approved"
                ? "人工 GO 已签署，等待经 Broker 发布与频道核对。"
                : `发布状态为 ${active.status}。`)
      );
    }
    return {
      tracked,
      rcReady: rc.ready,
      rcBlockers: rc.blockers,
      tools: this.toolkit.doctor(),
      releases,
      activeRelease: active,
      canPublishVerified: Boolean(rc.ready && active?.status === "published" && active.externalVersion === active.version),
      blockers
    };
  }

  gateContext(projectId: string): ReleaseGateContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) return { tracked: false, rcReady: false, publishedVerified: false, releaseId: null, blockers: [] };
    const state = this.stateFor(projectId);
    return {
      tracked: true,
      rcReady: state.rcReady,
      publishedVerified: state.canPublishVerified,
      releaseId: state.activeRelease?.id ?? null,
      blockers: state.blockers
    };
  }

  startRelease(projectId: string, versionInput: string): ReleaseState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const rc = this.rcStatus(projectId);
    if (!rc.ready) throw new Error(`RC 未就绪：${rc.blockers.join(" ")}`);
    if (!["G4", "G5", "G6"].includes(project.stage)) throw new Error("只有 RC 冻结后的 G4/G5/G6 项目可以创建发布候选。");
    const version = versionInput.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(version)) throw new Error("版本号只能使用字母、数字、点、下划线和短横线。");
    const existing = this.releases(projectId);
    if (existing.some((release) => release.version === version)) throw new Error(`版本 ${version} 已存在，不能覆盖历史发布记录。`);
    const latest = existing[0];
    if (
      latest &&
      !["failed", "no_go", "rolled_back", "archived"].includes(latest.status) &&
      !(latest.status === "published" && project.stage === "G6")
    ) {
      throw new Error(`已有活动发布候选 ${latest.version}（${latest.status}），先完成或明确 NO-GO。`);
    }
    const alpha = this.production.stateFor(projectId).alpha;
    if (!alpha?.currentBuildId) throw new Error("缺少已冻结 Alpha 主构建。");
    const id = `release_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO releases(
             id,project_id,version,build_id,status,artifact_sha256,approval_json,package_dir,package_sha256,
             archive_path,archive_sha256,channel,visibility,published_at,external_version,rollback_release_id,notes,
             rc_manifest_sha256,created_at,updated_at
           ) VALUES (?,?,?,?, 'preparing', NULL, 'null', '', NULL, NULL, NULL, 'windows', 'unlisted', NULL, NULL, NULL, '', ?, ?, ?)`
        )
        .run(id, projectId, version, alpha.currentBuildId, rc.sha256, now, now);
      this.database.db.prepare("UPDATE projects SET stage = 'G5', updated_at = ? WHERE id = ?").run(now, projectId);
      this.graph.appendAudit(projectId, project.revision, "Director AI", "release.prepare", id, { version, rcManifestSha256: rc.sha256 }, now);
    });
    return this.stateFor(projectId);
  }

  async exportCandidate(projectId: string, releaseId: string): Promise<ReleaseState> {
    const project = this.graph.getProject(projectId);
    const row = this.row(releaseId);
    if (!row || row.project_id !== projectId) throw new Error("未知发布候选。");
    if (!["preparing", "failed"].includes(row.status)) throw new Error(`当前状态 ${row.status} 不能重新导出。`);
    const rc = this.rcStatus(projectId);
    if (!rc.ready) throw new Error(`RC 已失效：${rc.blockers.join(" ")}`);
    const alpha = this.production.stateFor(projectId).alpha;
    const build = this.production.builds(projectId).find((item) => item.id === alpha?.currentBuildId);
    if (!build || !existsSync(path.join(build.directory, "game"))) throw new Error("Alpha 当前构建缺少 game/ 目录。");
    const outputRoot = path.join(project.workspacePath!, "releases", releaseId);
    const now = nowIso();
    const exported = await this.toolkit.exportWindows({
      workspaceRoot: project.workspacePath!,
      releaseId,
      version: row.version,
      projectName: project.name,
      sourceGameDir: path.join(build.directory, "game"),
      outputRoot
    });
    if (!exported.ok || !exported.packageDir) {
      const error = exported.error ?? "Windows 导出失败。";
      this.database.db.prepare("UPDATE releases SET status = 'failed', notes = ?, updated_at = ? WHERE id = ?").run(error, now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "Verifier AI", "release.export.blocked", releaseId, { error }, now);
      return this.stateFor(projectId);
    }
    const verified = await this.toolkit.verifyPackage({ workspaceRoot: project.workspacePath!, packageDir: exported.packageDir });
    if (!verified.ok) {
      const error = verified.error ?? "导出包干净目录验证失败。";
      this.database.db.prepare("UPDATE releases SET status = 'failed', package_dir = ?, notes = ?, updated_at = ? WHERE id = ?").run(exported.packageDir, error, now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "Verifier AI", "release.verify.failed", releaseId, { error }, now);
      return this.stateFor(projectId);
    }
    const digest = packageDigest(exported.packageDir);
    this.database.db
      .prepare(
        `UPDATE releases SET status = 'exported', package_dir = ?, package_sha256 = ?, artifact_sha256 = ?,
           archive_path = ?, archive_sha256 = ?, notes = '', updated_at = ? WHERE id = ?`
      )
      .run(exported.packageDir, digest, digest, exported.archivePath ?? null, exported.archiveSha256 ?? null, now, releaseId);
    this.graph.appendAudit(
      projectId,
      project.revision,
      "Integrator AI",
      "release.export.verified",
      releaseId,
      { packageSha256: digest, archiveSha256: exported.archiveSha256 ?? null, rcManifestSha256: rc.sha256 },
      now
    );
    return this.stateFor(projectId);
  }

  decideGo(
    projectId: string,
    releaseId: string,
    decision: "go" | "no_go",
    note = "",
    options?: { actor?: "User" | "Director AI"; approvalEvidence?: string }
  ): ReleaseState {
    const project = this.graph.getProject(projectId);
    const row = this.row(releaseId);
    if (!row || row.project_id !== projectId) throw new Error("未知发布候选。");
    if (row.status !== "exported") throw new Error("只有通过干净目录验证的导出包可以提交 GO/NO-GO。");
    const rc = this.rcStatus(projectId);
    if (!rc.ready) throw new Error(`RC 已失效：${rc.blockers.join(" ")}`);
    if (!row.package_dir || !existsSync(row.package_dir)) throw new Error("发布包目录不存在。");
    const digest = packageDigest(row.package_dir);
    if (digest !== row.package_sha256) throw new Error("发布包内容与验证摘要不一致，不能签署 GO。");
    const now = nowIso();
    if (decision === "no_go") {
      this.database.db.prepare("UPDATE releases SET status = 'no_go', notes = ?, updated_at = ? WHERE id = ?").run(note.trim() || "人工 NO-GO", now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "User via Release Room", "release.decision.no_go", releaseId, { note: note.trim() }, now);
      return this.stateFor(projectId);
    }
    const approval: ReleaseApproval = {
      decision: "go",
      approvedBy: options?.actor ?? "User",
      approvalEvidence: options?.approvalEvidence,
      approvedAt: now,
      note: note.trim(),
      artifactSha256: digest,
      rcManifestSha256: rc.sha256!,
      scope: {
        channel: "windows",
        visibility: "unlisted",
        maxPublishes: 1,
        rollbackAllowed: true,
        hotfixAllowlist: ["阻断启动/崩溃修复", "数据损坏修复", "已批准功能恢复到有效行为"]
      }
    };
    this.database.db
      .prepare("UPDATE releases SET status = 'approved', approval_json = ?, notes = '', updated_at = ? WHERE id = ?")
      .run(JSON.stringify(approval), now, releaseId);
    this.graph.appendAudit(
      projectId,
      project.revision,
      options?.actor === "Director AI" ? "Director AI via G6 hotfix policy" : "User via Release Room",
      "release.decision.go",
      releaseId,
      approval,
      now
    );
    return this.stateFor(projectId);
  }

  async publish(projectId: string, releaseId: string): Promise<ReleaseState> {
    const project = this.graph.getProject(projectId);
    const row = this.row(releaseId);
    if (!row || row.project_id !== projectId) throw new Error("未知发布候选。");
    if (row.status !== "approved" || !row.approval_json) throw new Error("发布必须绑定已由人签署的 GO。");
    const approval = parseJson<ReleaseApproval | null>(row.approval_json, null);
    if (!approval || approval.decision !== "go") throw new Error("GO 授权无效。");
    const rc = this.rcStatus(projectId);
    if (!rc.ready || approval.rcManifestSha256 !== rc.sha256) throw new Error("RC 清单已变化，旧 GO 失效。");
    if (!row.package_dir || !existsSync(row.package_dir) || packageDigest(row.package_dir) !== approval.artifactSha256) {
      throw new Error("发布包已变化或缺失，旧 GO 失效。");
    }
    const now = nowIso();
    const published = await this.toolkit.publish({
      workspaceRoot: project.workspacePath!,
      releaseId,
      version: row.version,
      packageDir: row.package_dir
    });
    if (!published.ok) {
      const status = published.outcome === "unknown" ? "unknown_outcome" : "failed";
      this.database.db.prepare("UPDATE releases SET status = ?, notes = ?, updated_at = ? WHERE id = ?").run(status, published.error ?? "发布失败", now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "Release Broker", "release.publish.failed", releaseId, { status, error: published.error }, now);
      return this.stateFor(projectId);
    }
    const channel = await this.toolkit.channelStatus({ workspaceRoot: project.workspacePath!, version: row.version });
    const verified =
      channel.exists &&
      channel.version === row.version &&
      (!channel.artifactSha256 || channel.artifactSha256 === approval.artifactSha256);
    if (!verified) {
      const error = channel.error ?? `频道版本核对失败：期望 ${row.version}，实际 ${channel.version ?? "未知"}。`;
      this.database.db.prepare("UPDATE releases SET status = 'unknown_outcome', notes = ?, updated_at = ? WHERE id = ?").run(error, now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "Release Broker", "release.channel.unverified", releaseId, { expected: row.version, actual: channel.version, error }, now);
      return this.stateFor(projectId);
    }
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE releases SET status = 'archived', updated_at = ? WHERE project_id = ? AND status = 'published' AND id != ?")
        .run(now, projectId, releaseId);
      this.database.db
        .prepare("UPDATE releases SET status = 'published', published_at = ?, external_version = ?, notes = '', updated_at = ? WHERE id = ?")
        .run(now, channel.version, now, releaseId);
      this.database.db.prepare("UPDATE projects SET stage = 'G6', updated_at = ? WHERE id = ?").run(now, projectId);
      this.graph.appendAudit(
        projectId,
        project.revision,
        "Release Broker",
        "release.publish.verified",
        releaseId,
        { version: row.version, packageSha256: approval.artifactSha256, channel: "windows", visibility: "unlisted", externalVersion: channel.version },
        now
      );
    });
    const activeIds = new Set(this.graph.getNodes(projectId).filter((node) => node.status === "active").map((node) => node.id));
    const subject = activeIds.has("mechanic:beta") ? "mechanic:beta" : this.graph.getNodes(projectId).find((node) => node.status === "active")?.id;
    if (subject) {
      this.evidence.attach(projectId, {
        id: `ev:release:${releaseId}:published`,
        graphRevision: this.graph.getProject(projectId).revision,
        kind: "technical",
        status: "passed",
        subjectIds: [subject],
        dependencyIds: [],
        environmentDigest: stableHash({ channel: "windows", visibility: "unlisted", version: row.version, externalVersion: channel.version }),
        artifactUri: row.package_dir,
        artifactSha256: approval.artifactSha256,
        report: {
          summary: `${row.version} 已发布到 unlisted itch.io windows 并完成频道版本核对。`,
          releaseId,
          version: row.version,
          externalVersion: channel.version,
          packageSha256: approval.artifactSha256,
          approval
        }
      });
    }
    return this.stateFor(projectId);
  }

  async rollback(projectId: string, releaseId: string): Promise<ReleaseState> {
    const project = this.graph.getProject(projectId);
    const current = this.releases(projectId).find((release) => release.id === releaseId);
    if (!current || current.status !== "published") throw new Error("只有当前已发布版本可以回退。");
    if (!current.approval?.scope.rollbackAllowed) throw new Error("当前 GO 未授权回退。");
    const previous = this.releases(projectId).find((release) => release.status === "archived" && release.packageDir && existsSync(release.packageDir));
    if (!previous) throw new Error("没有可回退的上一已发布版本。");
    const result = await this.toolkit.rollback({
      workspaceRoot: project.workspacePath!,
      targetReleaseId: previous.id,
      version: previous.version,
      packageDir: previous.packageDir
    });
    if (!result.ok) {
      const now = nowIso();
      this.database.db.prepare("UPDATE releases SET notes = ?, updated_at = ? WHERE id = ?").run(result.error ?? "回退失败", now, releaseId);
      this.graph.appendAudit(projectId, project.revision, "Release Broker", "release.rollback.failed", releaseId, { error: result.error }, now);
      return this.stateFor(projectId);
    }
    const channel = await this.toolkit.channelStatus({ workspaceRoot: project.workspacePath!, version: previous.version });
    if (!channel.exists || channel.version !== previous.version) {
      const now = nowIso();
      this.database.db.prepare("UPDATE releases SET status = 'unknown_outcome', notes = ?, updated_at = ? WHERE id = ?").run("回退后频道版本未确认。", now, releaseId);
      return this.stateFor(projectId);
    }
    const now = nowIso();
    this.database.transaction(() => {
      this.database.db.prepare("UPDATE releases SET status = 'rolled_back', rollback_release_id = ?, notes = ?, updated_at = ? WHERE id = ?").run(previous.id, `自动回退到 ${previous.version}`, now, releaseId);
      this.database.db.prepare("UPDATE releases SET status = 'published', published_at = ?, external_version = ?, updated_at = ? WHERE id = ?").run(now, previous.version, now, previous.id);
      this.graph.appendAudit(projectId, project.revision, "Release Broker", "release.rollback.verified", releaseId, { from: current.version, to: previous.version }, now);
    });
    return this.stateFor(projectId);
  }
}
