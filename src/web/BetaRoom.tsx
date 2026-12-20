import { useEffect, useState } from "react";
import {
  Accessibility,
  Activity,
  ArrowRight,
  Check,
  CircleAlert,
  ClipboardCheck,
  FileCheck2,
  PackageCheck,
  ShieldCheck,
  Sparkles,
  X
} from "lucide-react";
import { StoreMediaPreview } from "./StoreMediaPreview";
import { AssetIntakePanel, type AssetCandidate, type AssetProviderDoctor } from "./AssetIntakePanel";
import { RoomTabs, type RoomTabItem } from "./RoomTabs";

export type BetaTest = {
  id: string;
  category: string;
  title: string;
  applicability: "required" | "conditional";
  status: "not_run" | "passed" | "failed" | "not_applicable";
  note: string;
  buildId: string | null;
};
export type BetaDefect = {
  id: string;
  severity: "S1" | "S2" | "S3" | "S4";
  status: "open" | "verified" | "deferred" | "accepted";
  summary: string;
  details: string;
  dispositionNote: string;
  regressionBuildId: string | null;
};
export type AssetRight = {
  id: string;
  assetType: string;
  assetName: string;
  source: string;
  license: string;
  proofUri: string;
  aiGenerated: boolean;
  accepted: boolean;
  restriction: string;
};
export type WelfareCheck = {
  category: string;
  label: string;
  status: "pending" | "passed" | "blocked";
  note: string;
};
export type BetaState = {
  tracked: boolean;
  beta: {
    id: string;
    status: "active" | "rc_frozen";
    version: string;
    materials: {
      storeName: string;
      pitch: string;
      description: string;
      price: string;
      privacyNotice: string;
      supportPath: string;
      hotfixPlan: string;
      rollbackPlan: string;
      evidenceArtifacts: string[];
    };
    welfare: WelfareCheck[];
    manifest: { sha256: string; path: string; frozenAt: string } | null;
    frozenAt: string | null;
  } | null;
  tests: BetaTest[];
  defects: BetaDefect[];
  rights: AssetRight[];
  media: {
    buildId: string;
    buildSha256: string;
    capturedAt: string;
    screenshot: { path: string; sha256: string; bytes: number; width: number; height: number; framesCaptured: number };
    video: { path: string; sha256: string; bytes: number; frames: number; fps: number; durationSeconds: number };
    manifestSha256: string;
    humanReview: "pending";
  } | null;
  readyToFreeze: boolean;
  freezeBlockers: string[];
};

type Gate = { gate: string; status: string; blockers: Array<{ code: string; title: string; message: string; fix?: string }> };
type Props = {
  projectId: string;
  projectStage: string;
  isSample: boolean;
  beta: BetaState;
  assets: AssetCandidate[];
  assetProvider: AssetProviderDoctor;
  currentBuildId: string | null;
  gates: Gate[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  goTo: (view: "production") => void;
};

type RightDraft = { source: string; license: string; proofUri: string; aiGenerated: boolean; accepted: boolean };
type BetaTab = "tests" | "defects" | "materials" | "rights" | "assets" | "welfare" | "gate";

function recommendedBetaTab(beta: BetaState): BetaTab {
  if (!beta.beta) return "tests";
  if (beta.defects.some((defect) => defect.status === "open" && (defect.severity === "S1" || defect.severity === "S2"))) return "defects";
  if (beta.tests.some((test) => test.status !== "passed" && test.status !== "not_applicable")) return "tests";
  if (!beta.beta?.materials.updatedAt || !beta.media) return "materials";
  if (beta.rights.some((right) => !right.accepted)) return "rights";
  if (beta.beta.welfare.some((item) => item.status !== "passed")) return "welfare";
  return "gate";
}

function testCategoryLabel(category: string): string {
  if (category === "project_specific") return "项目专项";
  if (category === "beta_risk") return "Beta 风险";
  return category;
}

export function BetaRoom({
  projectId,
  projectStage,
  isSample,
  beta,
  assets,
  assetProvider,
  currentBuildId,
  gates,
  api,
  refresh,
  setBusy,
  setError,
  goTo
}: Props) {
  const cycle = beta.beta;
  const frozen = cycle?.status === "rc_frozen";
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [testNotes, setTestNotes] = useState<Record<string, string>>({});
  const [customTestTitle, setCustomTestTitle] = useState("");
  const [customTestApplicability, setCustomTestApplicability] = useState<"required" | "conditional">("required");
  const [defectSummary, setDefectSummary] = useState("");
  const [defectSeverity, setDefectSeverity] = useState<BetaDefect["severity"]>("S3");
  const [defectDetails, setDefectDetails] = useState("");
  const [defectNotes, setDefectNotes] = useState<Record<string, string>>({});
  const [rightDrafts, setRightDrafts] = useState<Record<string, RightDraft>>({});
  const [welfareNotes, setWelfareNotes] = useState<Record<string, string>>({});
  const [price, setPrice] = useState("$9.99");
  const [supportPath, setSupportPath] = useState("https://example.test/support");
  const [activeTab, setActiveTab] = useState<BetaTab>(() => recommendedBetaTab(beta));

  useEffect(() => {
    setRightDrafts(
      Object.fromEntries(
        beta.rights.map((right) => [
          right.id,
          {
            source: right.source,
            license: right.license,
            proofUri: right.proofUri,
            aiGenerated: right.aiGenerated,
            accepted: right.accepted
          }
        ])
      )
    );
    setWelfareNotes(Object.fromEntries(beta.beta?.welfare.map((item) => [item.category, item.note]) ?? []));
  }, [beta.rights, beta.beta?.welfare]);
  useEffect(() => {
    if (frozen) setActiveTab("gate");
  }, [frozen]);

  const g4 = gates.find((gate) => gate.gate === "G4");
  const passedTests = beta.tests.filter((test) => test.status === "passed").length;
  const testsResolved = beta.tests.length > 0 && beta.tests.every((test) => test.status === "passed" || test.status === "not_applicable");
  const openDefects = beta.defects.filter((defect) => defect.status === "open");
  const openCriticalDefects = openDefects.filter((defect) => defect.severity === "S1" || defect.severity === "S2").length;
  const acceptedRights = beta.rights.filter((right) => right.accepted).length;
  const pendingAssets = assets.filter((asset) => asset.status === "pending_human").length;
  const passedWelfare = cycle?.welfare.filter((item) => item.status === "passed").length ?? 0;
  const extraGateBlockers = g4?.blockers.filter((item) => item.code !== "GF-G4-RC") ?? [];
  const tabs: RoomTabItem<BetaTab>[] = [
    {
      id: "tests",
      label: "测试矩阵",
      status: testsResolved ? "已闭合" : `${passedTests}/${beta.tests.length}`,
      tone: testsResolved ? "done" : "attention"
    },
    {
      id: "defects",
      label: "缺陷",
      status: openCriticalDefects ? `${openCriticalDefects} 严重` : openDefects.length ? `${openDefects.length} 未关` : "已清",
      tone: openCriticalDefects ? "blocked" : openDefects.length ? "attention" : "done"
    },
    {
      id: "materials",
      label: "材料与媒体",
      status: cycle?.materials.updatedAt ? (beta.media ? "已就绪" : "待采集") : "待生成",
      tone: cycle?.materials.updatedAt && beta.media ? "done" : "attention"
    },
    {
      id: "rights",
      label: "授权台账",
      status: `${acceptedRights}/${beta.rights.length}`,
      tone: beta.rights.length > 0 && acceptedRights === beta.rights.length ? "done" : "blocked"
    },
    {
      id: "assets",
      label: "AI 素材",
      status: pendingAssets ? `${pendingAssets} 待判` : `${assets.length}`,
      tone: pendingAssets ? "attention" : assets.length ? "done" : "neutral"
    },
    {
      id: "welfare",
      label: "玩家福祉",
      status: `${passedWelfare}/${cycle?.welfare.length ?? 0}`,
      tone: cycle && cycle.welfare.length > 0 && passedWelfare === cycle.welfare.length ? "done" : "attention"
    },
    {
      id: "gate",
      label: "G4 验收",
      status: frozen ? "已冻结" : beta.readyToFreeze ? "可冻结" : `${beta.freezeBlockers.length} 阻塞`,
      tone: frozen || beta.readyToFreeze ? "done" : "blocked"
    }
  ];
  const gateTitle = frozen ? "唯一 RC 已冻结" : beta.readyToFreeze ? "RC 可以冻结" : "RC 冻结前仍有阻塞";
  const gateSummary = frozen
    ? `RC ${cycle?.version ?? "—"} 已绑定不可变清单；任何改动都必须生成新候选。`
    : beta.freezeBlockers.length
      ? `${beta.freezeBlockers.length} 项阻塞 · ${beta.freezeBlockers[0]}`
      : "测试、缺陷、授权、发布材料和玩家福祉全部闭合，可以冻结唯一 RC。";

  async function act(path: string, init: RequestInit, success: string) {
    setBusy(true);
    setWorking(true);
    setError(null);
    setMessage(null);
    try {
      await api(path, init);
      await refresh(projectId);
      setMessage(success);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : String(actionError));
    } finally {
      setWorking(false);
      setBusy(false);
    }
  }

  async function startBeta() {
    await act("/api/beta/start", { method: "POST", body: JSON.stringify({ projectId }) }, "G4 测试矩阵、缺陷、授权台账、发布材料与玩家福祉清单已建立。");
  }

  async function setTestStatus(test: BetaTest, status: BetaTest["status"]) {
    await act(
      "/api/beta/tests/result",
      { method: "POST", body: JSON.stringify({ projectId, testId: test.id, status, note: testNotes[test.id] ?? test.note }) },
      `测试“${test.title}”结果已记录。`
    );
  }

  async function addCustomTest() {
    const title = customTestTitle.trim();
    if (!title) return;
    await act(
      "/api/beta/tests/custom",
      { method: "POST", body: JSON.stringify({ projectId, title, applicability: customTestApplicability }) },
      `项目专项测试“${title}”已加入矩阵并纳入 G4 门禁。`
    );
    setCustomTestTitle("");
  }

  async function removeCustomTest(test: BetaTest) {
    await act(
      "/api/beta/tests/custom/remove",
      { method: "POST", body: JSON.stringify({ projectId, testId: test.id }) },
      `项目专项测试“${test.title}”已移除。`
    );
  }

  async function addDefect() {
    if (!defectSummary.trim()) return;
    await act(
      "/api/beta/defects",
      { method: "POST", body: JSON.stringify({ projectId, summary: defectSummary, severity: defectSeverity, details: defectDetails }) },
      "缺陷已登记。"
    );
    setDefectSummary("");
    setDefectDetails("");
  }

  async function disposition(defect: BetaDefect, status: "verified" | "deferred" | "accepted") {
    await act(
      "/api/beta/defects/disposition",
      { method: "POST", body: JSON.stringify({ projectId, defectId: defect.id, status, note: defectNotes[defect.id] ?? "", regressionBuildId: status === "verified" ? currentBuildId : undefined }) },
      `缺陷已标记为 ${status}。`
    );
  }

  async function saveRight(right: AssetRight) {
    const draft = rightDrafts[right.id];
    await act(
      "/api/beta/rights",
      { method: "POST", body: JSON.stringify({ projectId, rightId: right.id, ...draft, restriction: right.restriction }) },
      `授权台账“${right.assetName}”已保存。`
    );
  }

  async function prepareMaterials() {
    await act("/api/beta/materials/prepare", { method: "POST", body: JSON.stringify({ projectId, price, supportPath }) }, "候选发布材料已根据真实构建与切片证据生成。");
  }

  async function captureStoreMedia() {
    await act(
      "/api/beta/media/capture",
      { method: "POST", body: JSON.stringify({ projectId }) },
      "已从当前 Alpha 构建录得真实截图与视频候选；画面是否适合商店仍由你审阅。"
    );
  }

  async function scanAssets() {
    await act("/api/assets/scan", { method: "POST", body: JSON.stringify({ projectId }) }, "素材收件箱已扫描：技术校验与清理结果已更新。");
  }

  async function decideAsset(
    candidateId: string,
    decision:
      | { decision: "accept"; role: string; source: string; license: string; aiGenerated: boolean }
      | { decision: "reject"; reason: string }
  ) {
    await act(
      "/api/assets/decide",
      { method: "POST", body: JSON.stringify({ projectId, candidateId, ...decision }) },
      decision.decision === "accept" ? "候选已接受并登记用途、来源、授权与 AI 标记。" : "候选已拒绝并保留理由。"
    );
  }

  async function generateAssets(input: { prompt: string; kind: "image" | "audio"; count: number }) {
    await act(
      "/api/assets/generate",
      { method: "POST", body: JSON.stringify({ projectId, ...input }) },
      "Provider 已返回候选并送入技术筛选；仍需逐项人工验收与授权登记。"
    );
  }

  async function setWelfare(category: string, status: "passed" | "blocked") {
    await act(
      "/api/beta/welfare",
      { method: "POST", body: JSON.stringify({ projectId, category, status, note: welfareNotes[category] ?? "" }) },
      `玩家福祉检查“${category}”已记录。`
    );
  }

  async function freezeRC() {
    await act("/api/beta/freeze-rc", { method: "POST", body: JSON.stringify({ projectId, note: "G4 测试、缺陷、授权、材料与玩家福祉全部闭合" }) }, "唯一 RC 已冻结并绑定不可变清单。");
  }

  return (
    <div className="wide-view beta-view room-workbench">
      <section className="panel beta-shell room-shell">
        <div className="beta-head">
          <div>
            <small>G4 · BETA &amp; RELEASE CANDIDATE</small>
            <h2>Beta &amp; RC Room</h2>
            <p>把测试、缺陷、授权、发布材料与玩家福祉收敛到唯一、不可覆盖的 RC 清单；当前阻塞和冻结动作始终固定在底部。</p>
          </div>
          <span className={`beta-status ${frozen ? "frozen" : cycle ? "active" : "blocked"}`}>{frozen ? "唯一 RC 已冻结" : cycle ? "Beta 验收中" : projectStage === "G4" ? "等待启动 Beta" : "G4 尚未就绪"}</span>
        </div>
        {isSample && <div className="beta-note"><CircleAlert size={16} />示例项目只读；用户项目必须先冻结 Alpha。</div>}
        {message && <div className="beta-message"><Check size={15} />{message}</div>}

        {!cycle && (
          <div className="room-scroll room-scroll-solo">
            {!isSample && (
              <div className="beta-start-card">
                <ClipboardCheck size={28} />
                <div><h3>{projectStage === "G4" ? "启动 Beta 与 RC 验收" : "先完成 G3 Alpha 冻结"}</h3><p>{projectStage === "G4" ? "平台将建立 5 项必做测试、6 项条件适用测试、Alpha 风险项、S1–S4 缺陷流程、7 类授权台账、发布材料与 6 类玩家福祉检查。" : "只有 Alpha 已冻结并进入 G4 后才能建立 RC。"}</p></div>
                {projectStage === "G4" ? <button className="beta-primary" onClick={() => void startBeta()}><ClipboardCheck size={15} />启动 Beta &amp; RC 验收</button> : <button className="beta-secondary" onClick={() => goTo("production")}><ArrowRight size={14} />打开 Production Room</button>}
              </div>
            )}
          </div>
        )}

        {cycle && (
          <>
            <div className="beta-anchor"><ShieldCheck size={17} /><div><small>RC BUILD ANCHOR</small><strong>{currentBuildId ?? "缺失"}</strong></div>{cycle.manifest && <code>RC SHA-256 {cycle.manifest.sha256}</code>}</div>
            <RoomTabs label="Beta 与 RC 工作区" tabs={tabs} active={activeTab} onChange={setActiveTab} />
            <div className="room-scroll" role="tabpanel">

            {activeTab === "tests" && <section className="beta-section room-first">
              <div className="beta-section-title"><div><FileCheck2 size={18} /><strong>01 · 适用性测试矩阵</strong><small>{beta.tests.filter((test) => test.status === "passed").length}/{beta.tests.length} 通过</small></div></div>
              {!frozen && (
                <div className="beta-custom-test-form">
                  <input aria-label="项目专项测试名称" maxLength={120} value={customTestTitle} onChange={(event) => setCustomTestTitle(event.target.value)} placeholder="当前项目特有的风险，例如：手柄热插拔后输入不丢失" />
                  <select aria-label="项目专项测试适用性" value={customTestApplicability} onChange={(event) => setCustomTestApplicability(event.target.value as "required" | "conditional")}>
                    <option value="required">必做</option>
                    <option value="conditional">条件适用</option>
                  </select>
                  <button disabled={working || !customTestTitle.trim()} onClick={() => void addCustomTest()}>添加项目专项测试</button>
                  <small>自定义测试与平台矩阵使用同一门禁：必做项必须通过；条件项可通过、失败或写明依据后标不适用。</small>
                </div>
              )}
              <div className="beta-test-list">
                {beta.tests.map((test) => (
                  <article key={test.id} className={`status-${test.status}`}>
                    <div><span>{test.applicability === "required" ? "必做" : "条件适用"}</span><strong>{test.title}</strong><small>{testCategoryLabel(test.category)}</small></div>
                    <input aria-label={`${test.title} 证据或依据`} disabled={frozen} value={testNotes[test.id] ?? test.note} onChange={(event) => setTestNotes({ ...testNotes, [test.id]: event.target.value })} placeholder={test.applicability === "conditional" ? "不适用时必须写依据；通过时写证据" : "写构建、环境与真实结果"} />
                    <div className="beta-test-actions">
                      {!frozen && test.category === "project_specific" && <button className="beta-test-remove" disabled={working} onClick={() => void removeCustomTest(test)} aria-label={`移除项目专项测试 ${test.title}`}>移除</button>}
                      <button disabled={frozen || working} onClick={() => void setTestStatus(test, "passed")}>通过</button>
                      <button disabled={frozen || working} onClick={() => void setTestStatus(test, "failed")}>失败</button>
                      {test.applicability === "conditional" && <button disabled={frozen || working} onClick={() => void setTestStatus(test, "not_applicable")}>不适用</button>}
                    </div>
                  </article>
                ))}
              </div>
            </section>}

            {activeTab === "defects" && (
              <section className="beta-section room-first">
                <div className="beta-section-title"><div><Activity size={18} /><strong>02 · 缺陷 S1–S4</strong><small>{beta.defects.length} 个</small></div></div>
                {!frozen && <div className="beta-defect-form"><input aria-label="缺陷摘要" value={defectSummary} onChange={(event) => setDefectSummary(event.target.value)} placeholder="一句问题摘要" /><select aria-label="缺陷等级" value={defectSeverity} onChange={(event) => setDefectSeverity(event.target.value as BetaDefect["severity"])}><option>S1</option><option>S2</option><option>S3</option><option>S4</option></select><input aria-label="缺陷详情" value={defectDetails} onChange={(event) => setDefectDetails(event.target.value)} placeholder="复现环境与细节（可选）" /><button disabled={working || !defectSummary.trim()} onClick={() => void addDefect()}>登记缺陷</button></div>}
                <div className="beta-defect-list">
                  {beta.defects.length ? beta.defects.map((defect) => (
                    <article key={defect.id}><div><b className={`sev-${defect.severity}`}>{defect.severity}</b><strong>{defect.summary}</strong><span>{defect.status}</span></div><p>{defect.details || defect.dispositionNote || "尚未处置"}</p>{defect.status === "open" && !frozen && <div className="beta-defect-resolve"><input aria-label="缺陷处置说明" value={defectNotes[defect.id] ?? ""} onChange={(event) => setDefectNotes({ ...defectNotes, [defect.id]: event.target.value })} placeholder="修复与回归证据，或延期／接受理由" /><button disabled={working} onClick={() => void disposition(defect, "verified")}>回归验证关闭</button>{(defect.severity === "S3" || defect.severity === "S4") && <><button disabled={working || !(defectNotes[defect.id] ?? "").trim()} onClick={() => void disposition(defect, "deferred")}>延期</button><button disabled={working || !(defectNotes[defect.id] ?? "").trim()} onClick={() => void disposition(defect, "accepted")}>接受</button></>}</div>}</article>
                  )) : <p className="beta-empty">没有登记缺陷。S1/S2 必须修复并在真实回归构建验证关闭。</p>}
                </div>
              </section>
            )}

            {activeTab === "materials" && (
              <section className="beta-section room-first">
                <div className="beta-section-title"><div><Sparkles size={18} /><strong>03 · 发布材料</strong><small>{cycle.materials.updatedAt ? "AI 候选已生成" : "尚未准备"}</small></div></div>
                <div className="beta-material-form"><input aria-label="候选价格" disabled={frozen} value={price} onChange={(event) => setPrice(event.target.value)} placeholder="例如 $9.99 / 免费" /><input aria-label="支持入口" disabled={frozen} value={supportPath} onChange={(event) => setSupportPath(event.target.value)} placeholder="玩家支持 URL 或联系路径" /><button disabled={frozen || working || !price.trim() || !supportPath.trim()} onClick={() => void prepareMaterials()}><Sparkles size={14} />让 AI 生成候选材料</button><button disabled={frozen || working} onClick={() => void captureStoreMedia()}><Activity size={14} />{beta.media ? "重新采集真实截图/视频" : "采集真实截图/视频"}</button></div>
                {beta.media && <div className="beta-store-media"><StoreMediaPreview key={`${beta.media.manifestSha256}-screenshot`} projectId={projectId} kind="screenshot" label={`${beta.media.screenshot.width}×${beta.media.screenshot.height}`} /><div><strong>真实视频候选 · {beta.media.video.frames} 帧 / {beta.media.video.durationSeconds}s</strong><small>截图 SHA-256 {beta.media.screenshot.sha256}</small><small>视频 SHA-256 {beta.media.video.sha256}</small><StoreMediaPreview key={`${beta.media.manifestSha256}-video`} projectId={projectId} kind="video" label={`${beta.media.video.durationSeconds}s`} /><small>状态：仅技术采集通过，审美与是否放入商店仍待你决定。</small></div></div>}
                {cycle.materials.updatedAt ? <div className="beta-material-preview"><strong>{cycle.materials.storeName} · {cycle.materials.price}</strong><p>{cycle.materials.pitch}</p><small>隐私：{cycle.materials.privacyNotice}</small><small>热修：{cycle.materials.hotfixPlan}</small><small>回滚：{cycle.materials.rollbackPlan}</small><div>{cycle.materials.evidenceArtifacts.map((item) => <code key={item}>{item}</code>)}</div></div> : <p className="beta-empty">材料将引用真实构建 MANIFEST 与 G2 品质样例，不使用概念图或假实机。</p>}
              </section>
            )}

            {activeTab === "rights" && <section className="beta-section room-first">
              <div className="beta-section-title"><div><PackageCheck size={18} /><strong>04 · 资产、字体、第三方与 AI 来源授权台账</strong><small>{beta.rights.filter((right) => right.accepted).length}/{beta.rights.length} 已接受</small></div></div>
              <div className="beta-rights-list">
                {beta.rights.map((right) => {
                  const draft = rightDrafts[right.id] ?? { source: right.source, license: right.license, proofUri: right.proofUri, aiGenerated: right.aiGenerated, accepted: right.accepted };
                  return (
                    <article key={right.id}>
                      <div><strong>{right.assetName}</strong><small>{right.assetType}</small></div>
                      <input aria-label={`${right.assetName} 来源`} disabled={frozen} value={draft.source} onChange={(event) => setRightDrafts({ ...rightDrafts, [right.id]: { ...draft, source: event.target.value } })} placeholder="来源 / 作者" />
                      <input aria-label={`${right.assetName} 授权`} disabled={frozen} value={draft.license} onChange={(event) => setRightDrafts({ ...rightDrafts, [right.id]: { ...draft, license: event.target.value } })} placeholder="许可证 / 授权" />
                      <input aria-label={`${right.assetName} 证据`} disabled={frozen} value={draft.proofUri} onChange={(event) => setRightDrafts({ ...rightDrafts, [right.id]: { ...draft, proofUri: event.target.value } })} placeholder="证据文件 / URL" />
                      <label><input type="checkbox" disabled={frozen} checked={draft.aiGenerated} onChange={(event) => setRightDrafts({ ...rightDrafts, [right.id]: { ...draft, aiGenerated: event.target.checked } })} />AI</label>
                      <label><input type="checkbox" disabled={frozen} checked={draft.accepted} onChange={(event) => setRightDrafts({ ...rightDrafts, [right.id]: { ...draft, accepted: event.target.checked } })} />接受</label>
                      <button disabled={frozen || working} onClick={() => void saveRight(right)}>保存</button>
                    </article>
                  );
                })}
              </div>
            </section>}

            {activeTab === "assets" && <AssetIntakePanel projectId={projectId} assets={assets} provider={assetProvider} working={working} onScan={() => void scanAssets()} onGenerate={(input) => void generateAssets(input)} onDecide={(candidateId, decision) => void decideAsset(candidateId, decision)} />}

            {activeTab === "welfare" && <section className="beta-section room-first">
              <div className="beta-section-title"><div><Accessibility size={18} /><strong>06 · 玩家福祉与价值红线</strong><small>{cycle.welfare.filter((item) => item.status === "passed").length}/{cycle.welfare.length} 通过</small></div></div>
              <div className="beta-welfare-list">
                {cycle.welfare.map((item) => (
                  <article key={item.category}><div><strong>{item.label}</strong><span>{item.status}</span></div><input aria-label={`${item.label} 检查记录`} disabled={frozen} value={welfareNotes[item.category] ?? item.note} onChange={(event) => setWelfareNotes({ ...welfareNotes, [item.category]: event.target.value })} placeholder="写当前构建的具体事实；通过也必须留记录" /><div><button className="ok" disabled={frozen || working} onClick={() => void setWelfare(item.category, "passed")}>确认通过</button><button className="bad" disabled={frozen || working} onClick={() => void setWelfare(item.category, "blocked")}>阻断</button></div></article>
                ))}
              </div>
            </section>}

            {activeTab === "gate" && (
              <section className="beta-gate-card room-gate-panel room-first">
                <div><small>G4 GATE</small><h3>{gateTitle}</h3>{frozen ? <p>RC {cycle.version} 已绑定清单 SHA-256 {cycle.manifest?.sha256}；任何改动必须生成新候选，不能原地覆盖。</p> : beta.freezeBlockers.length ? <ul>{beta.freezeBlockers.map((item) => <li key={item}><CircleAlert size={14} />{item}</li>)}</ul> : <p>测试矩阵、缺陷、授权、发布材料和玩家福祉全部闭合，可以冻结唯一 RC。</p>}{!frozen && extraGateBlockers.length > 0 && <p className="beta-extra">{extraGateBlockers.map((item) => item.title).join("；")}</p>}</div>
              </section>
            )}
            </div>
            <div className="room-command-dock">
              <div className="room-dock-copy">
                <small>G4 GATE</small>
                <strong>{gateTitle}</strong>
                <span>{gateSummary}</span>
              </div>
              <div className="room-dock-actions">
                <button type="button" className="room-dock-link" onClick={() => setActiveTab("gate")}>查看阻塞与验收条件</button>
                <button className="beta-primary" disabled={working || frozen || !beta.readyToFreeze} onClick={() => void freezeRC()}><ShieldCheck size={15} />{frozen ? "RC 已冻结" : "冻结唯一 RC"}</button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
