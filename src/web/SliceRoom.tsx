import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  CircleAlert,
  FileCheck2,
  FlaskConical,
  Layers3,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TestTube2,
  X
} from "lucide-react";
import { RoomTabs, type RoomTabItem } from "./RoomTabs";

export type SliceContract = {
  name: string;
  representativeContentFamily: string;
  scenarioId: string | null;
  subjectIds: string[];
  loopExposure: number;
  singleRoundReason: string;
  targetPlatform: string;
  targetInput: string;
  targetResolution: string;
  targetFps: number;
  qualityDescription: string;
  exclusions: string[];
  commercialOrPublic: boolean;
};
export type SliceQuality = {
  artifactUri: string;
  relativePath: string;
  sha256: string;
  registeredAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  note: string;
};
export type CapacityInput = {
  mode: "formula" | "three_point";
  acceptedUnits: Array<{ label: string; hours: number; passed: boolean }>;
  remainingUnits: number;
  integrationHours: number;
  bufferPercent: number;
  optimisticHours: number | null;
  normalHours: number | null;
  pessimisticHours: number | null;
  availableHours: number;
  cutPlan: string;
};
export type CapacityForecast = {
  valid: boolean;
  blockers: string[];
  totalHours: number | null;
  unitCostHours: number | null;
  overCapacity: boolean;
  summary: string;
};
export type VerticalSlice = {
  id: string;
  projectId: string;
  status: "draft" | "frozen" | "approved";
  graphRevision: number;
  contract: SliceContract;
  contractDigest: string;
  quality: SliceQuality | null;
  capacityInput: CapacityInput | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
};
export type SliceState = {
  tracked: boolean;
  slice: VerticalSlice | null;
  g1Passed: boolean;
  g2Status: string;
  technicalChecks: Array<{
    id: string;
    checkType: string;
    status: "passed" | "failed" | "blocked" | "not_run";
    summary: string;
    fresh: boolean;
    createdAt: string;
  }>;
  technicalVerified: boolean;
  technicalMissing: string[];
  behaviorVerified: boolean;
  behaviorSummary: string;
  echoVerified: boolean;
  echoSummary: string;
  hook: {
    required: boolean;
    distinctFirstContactParticipants: number;
    verified: boolean;
    dimensions: Record<"understand" | "remembersMoment" | "wantsContinue" | "canDescribe", { positive: number; negative: number }>;
    observations: Array<{
      id: string;
      participant: string;
      firstContact: boolean;
      understand: boolean;
      remembersMoment: boolean;
      wantsContinue: boolean;
      canDescribe: boolean;
      quote: string;
      createdAt: string;
    }>;
    summary: string;
  };
  qualityApproved: boolean;
  qualityReason: string;
  capacity: CapacityForecast | null;
};

type Gate = {
  gate: string;
  status: string;
  blockers: Array<{ code: string; title: string; message: string; fix?: string }>;
};

type Props = {
  projectId: string;
  projectStage: string;
  isSample: boolean;
  slice: SliceState;
  gates: Gate[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  goTo: (view: "studio" | "experiments") => void;
};

const emptyContract: SliceContract = {
  name: "",
  representativeContentFamily: "",
  scenarioId: null,
  subjectIds: [],
  loopExposure: 2,
  singleRoundReason: "",
  targetPlatform: "Windows 10/11",
  targetInput: "Keyboard",
  targetResolution: "1280×720",
  targetFps: 60,
  qualityDescription: "",
  exclusions: [],
  commercialOrPublic: true
};

type SliceTab = "contract" | "evidence" | "quality" | "capacity" | "gate";

function numberOrNull(value: string): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function SliceRoom({
  projectId,
  projectStage,
  isSample,
  slice,
  gates,
  api,
  refresh,
  setBusy,
  setError,
  goTo
}: Props) {
  const current = slice.slice;
  const [contract, setContract] = useState<SliceContract>(current?.contract ?? emptyContract);
  const [exclusionsText, setExclusionsText] = useState((current?.contract.exclusions ?? []).join("\n"));
  const [message, setMessage] = useState<string | null>(null);
  const [checkType, setCheckType] = useState<"platform_input" | "performance" | "save_state">("platform_input");
  const [checkStatus, setCheckStatus] = useState<"passed" | "failed">("passed");
  const [checkSummary, setCheckSummary] = useState("");
  const [qualityPath, setQualityPath] = useState("labs/vertical-slice/final-quality.png");
  const [qualityNote, setQualityNote] = useState("");
  const [hookParticipant, setHookParticipant] = useState("H1");
  const [hookQuote, setHookQuote] = useState("");
  const [hookFlags, setHookFlags] = useState({
    firstContact: true,
    understand: true,
    remembersMoment: true,
    wantsContinue: true,
    canDescribe: true
  });
  const [capacity, setCapacity] = useState({
    mode: "formula" as "formula" | "three_point",
    acceptedLabel: "已验收单位",
    acceptedHours: "8",
    remainingUnits: "5",
    integrationHours: "6",
    bufferPercent: "25",
    optimisticHours: "20",
    normalHours: "35",
    pessimisticHours: "55",
    availableHours: "80",
    cutPlan: ""
  });

  useEffect(() => {
    if (!current) return;
    setContract(current.contract);
    setExclusionsText(current.contract.exclusions.join("\n"));
    if (current.capacityInput) {
      const first = current.capacityInput.acceptedUnits[0];
      setCapacity({
        mode: current.capacityInput.mode,
        acceptedLabel: first?.label ?? "已验收单位",
        acceptedHours: String(first?.hours ?? 8),
        remainingUnits: String(current.capacityInput.remainingUnits),
        integrationHours: String(current.capacityInput.integrationHours),
        bufferPercent: String(current.capacityInput.bufferPercent),
        optimisticHours: String(current.capacityInput.optimisticHours ?? 20),
        normalHours: String(current.capacityInput.normalHours ?? 35),
        pessimisticHours: String(current.capacityInput.pessimisticHours ?? 55),
        availableHours: String(current.capacityInput.availableHours),
        cutPlan: current.capacityInput.cutPlan
      });
    }
  }, [current?.id, current?.updatedAt, current?.capacityInput]);

  const g1 = gates.find((gate) => gate.gate === "G1");
  const g2 = gates.find((gate) => gate.gate === "G2");
  const contractLocked = Boolean(current && current.status !== "draft");
  const finalized = current?.status === "approved";
  const evidenceReady = slice.technicalVerified && slice.behaviorVerified && slice.echoVerified && (slice.hook.verified || !slice.hook.required);
  const capacityReady = Boolean(slice.capacity?.valid && !slice.capacity.overCapacity);
  const recommendedTab: SliceTab = !current || current.status === "draft"
    ? "contract"
    : !evidenceReady
      ? "evidence"
      : !slice.qualityApproved
        ? "quality"
        : !capacityReady
          ? "capacity"
          : "gate";
  const [activeTab, setActiveTab] = useState<SliceTab>(recommendedTab);

  const tabs: RoomTabItem<SliceTab>[] = [
    { id: "contract", label: "切片合同", status: current?.status === "draft" ? "草案" : "已冻结", tone: current?.status === "draft" ? "attention" : "done" },
    { id: "evidence", label: "技术与玩家证据", status: evidenceReady ? "已闭合" : "待验证", tone: evidenceReady ? "done" : "blocked" },
    { id: "quality", label: "最终品质样例", status: slice.qualityApproved ? "已接受" : "待人判", tone: slice.qualityApproved ? "done" : "attention" },
    { id: "capacity", label: "产能与可砍顺序", status: capacityReady ? "可承受" : slice.capacity?.valid ? "超产能" : "待计算", tone: capacityReady ? "done" : "blocked" },
    { id: "gate", label: "G2 验收", status: g2?.status === "passed" ? "可放行" : `${g2?.blockers.length ?? 0} 阻塞`, tone: g2?.status === "passed" ? "done" : "blocked" }
  ];

  async function act(path: string, init: RequestInit, success: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api(path, init);
      await refresh(projectId);
      setMessage(success);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : String(actionError));
    } finally {
      setBusy(false);
    }
  }

  async function startG2() {
    await act(`/api/slices/start`, { method: "POST", body: JSON.stringify({ projectId }) }, "G2 垂直切片已启动，AI 草案已生成。核对后冻结合同。");
  }

  async function saveContract() {
    await act(
      `/api/slices/contract`,
      {
        method: "PUT",
        body: JSON.stringify({
          projectId,
          contract: {
            ...contract,
            loopExposure: Math.max(1, Number(contract.loopExposure) || 1),
            targetFps: Math.max(15, Number(contract.targetFps) || 60),
            exclusions: exclusionsText.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
          }
        })
      },
      "切片合同草案已保存。"
    );
  }

  async function freezeContract() {
    await act(`/api/slices/freeze`, { method: "POST", body: JSON.stringify({ projectId }) }, "切片合同已冻结；现在可以记录真实检查、回响、品质样例与产能。");
  }

  async function recordCheck() {
    await act(
      `/api/slices/technical`,
      { method: "POST", body: JSON.stringify({ projectId, checkType, status: checkStatus, summary: checkSummary }) },
      "技术检查已写入 Evidence。"
    );
    setCheckSummary("");
  }

  async function recordHook() {
    await act(
      `/api/slices/hook`,
      {
        method: "POST",
        body: JSON.stringify({ projectId, participant: hookParticipant, quote: hookQuote, ...hookFlags })
      },
      "首次接触玩家观察已记录。"
    );
    setHookQuote("");
  }

  async function saveCapacity() {
    const payload = {
      mode: capacity.mode,
      acceptedUnits:
        capacity.mode === "formula"
          ? [{ label: capacity.acceptedLabel, hours: Number(capacity.acceptedHours), passed: true }]
          : [],
      remainingUnits: Number(capacity.remainingUnits),
      integrationHours: Number(capacity.integrationHours),
      bufferPercent: Number(capacity.bufferPercent),
      optimisticHours: numberOrNull(capacity.optimisticHours),
      normalHours: numberOrNull(capacity.normalHours),
      pessimisticHours: numberOrNull(capacity.pessimisticHours),
      availableHours: Number(capacity.availableHours),
      cutPlan: capacity.cutPlan
    };
    await act(`/api/slices/capacity`, { method: "POST", body: JSON.stringify({ projectId, capacity: payload }) }, "产能预测已重算。");
  }

  async function registerQuality() {
    await act(
      `/api/slices/quality/register`,
      { method: "POST", body: JSON.stringify({ projectId, relativePath: qualityPath }) },
      "最终品质样例已登记并计算 SHA-256。"
    );
  }

  async function approveQuality(approved: boolean) {
    await act(
      `/api/slices/quality/approve`,
      { method: "POST", body: JSON.stringify({ projectId, approved, note: qualityNote }) },
      approved ? "人已接受最终品质样例；若文件摘要变化，此确认会自动失效。" : "最终品质样例已退回。"
    );
  }

  async function advanceG3() {
    await act(`/api/slices/advance`, { method: "POST", body: JSON.stringify({ projectId }) }, "G2 已通过，项目进入 G3 正式生产阶段。");
  }

  return (
    <div className="wide-view slice-view room-workbench">
      <section className="panel slice-panel room-shell">
        <div className="slice-head">
          <div>
            <small>G2 · VERTICAL SLICE</small>
            <h2>Slice Room</h2>
            <p>垂直切片不是更精致的 G1。它冻结一个代表性内容族，用最终品质样例、两轮循环暴露、回响、真实展示钩子和产能预测决定是否进入正式生产。</p>
          </div>
          <span className={`slice-status status-${g2?.status ?? "blocked"}`}>{projectStage === "G3" ? "G2 已通过 · 已进入 G3" : g2?.status === "passed" ? "G2 可放行" : current?.status === "draft" ? "合同草案" : current ? "G2 验收中" : "尚未启动"}</span>
        </div>

        {isSample && <div className="slice-note"><CircleAlert size={16} />示例项目只读；以它新建用户项目并完成 R0、G0、G1 后可启动 G2。</div>}
        {message && <div className="slice-message"><Check size={15} />{message}</div>}

        {!isSample && !current && (
          <div className="room-scroll room-scroll-solo">
            <div className="slice-start-card">
              <Layers3 size={28} />
              <div>
                <h3>先让 G1 无硬阻塞，再冻结一个真正的垂直切片</h3>
                <p>{slice.g1Passed ? "G1 已完成。AI 将根据当前意图图生成 G2 合同草案，你只需要核对并冻结。" : "当前 G1 门尚未通过。先完成真实技术证据、玩家行为证据与支柱覆盖。"}</p>
                {!slice.g1Passed && g1 && g1.blockers.length > 0 && (
                  <ul>{g1.blockers.slice(0, 4).map((item) => <li key={item.code}>{item.title}</li>)}</ul>
                )}
              </div>
              {slice.g1Passed && projectStage === "G1" ? (
                <button className="slice-primary" onClick={() => void startG2()}><Play size={15} />启动 G2 垂直切片</button>
              ) : (
                <button className="slice-secondary" onClick={() => goTo("studio")}><ArrowRight size={14} />回到 Director Studio</button>
              )}
            </div>
          </div>
        )}

        {current && (
          <>
            <RoomTabs label="Slice Room 工作区" tabs={tabs} active={activeTab} onChange={setActiveTab} />
            <div className="room-scroll" role="tabpanel">
            {activeTab === "contract" && (
            <section className="slice-section">
              <div className="slice-section-title">
                <div><Layers3 size={18} /><strong>01 · 切片合同</strong><small>{current.status === "draft" ? "AI 草案可核对修改，冻结后锁定" : `已冻结 · ${current.contractDigest.slice(0, 12)}`}</small></div>
                {current.status === "draft" && <span className="slice-badge draft">DRAFT</span>}
              </div>
              <div className="slice-form-grid">
                <label><span>切片名称</span><input disabled={contractLocked} value={contract.name} onChange={(event) => setContract({ ...contract, name: event.target.value })} /></label>
                <label><span>代表内容族</span><input disabled={contractLocked} value={contract.representativeContentFamily} onChange={(event) => setContract({ ...contract, representativeContentFamily: event.target.value })} /></label>
                <label><span>目标平台</span><input disabled={contractLocked} value={contract.targetPlatform} onChange={(event) => setContract({ ...contract, targetPlatform: event.target.value })} /></label>
                <label><span>目标输入</span><input disabled={contractLocked} value={contract.targetInput} onChange={(event) => setContract({ ...contract, targetInput: event.target.value })} /></label>
                <label><span>分辨率</span><input disabled={contractLocked} value={contract.targetResolution} onChange={(event) => setContract({ ...contract, targetResolution: event.target.value })} /></label>
                <label><span>目标 FPS</span><input disabled={contractLocked} type="number" min={15} max={240} value={contract.targetFps} onChange={(event) => setContract({ ...contract, targetFps: Number(event.target.value) })} /></label>
                <label><span>循环暴露轮次（至少 2）</span><input disabled={contractLocked} type="number" min={1} max={20} value={contract.loopExposure} onChange={(event) => setContract({ ...contract, loopExposure: Number(event.target.value) })} /></label>
                <label className="slice-wide"><span>只做单轮的理由（轮次为 1 时必填）</span><input disabled={contractLocked} value={contract.singleRoundReason} onChange={(event) => setContract({ ...contract, singleRoundReason: event.target.value })} placeholder="只有明确的一次成型体验才填写" /></label>
                <label className="slice-wide"><span>最终品质样例要验证什么</span><textarea disabled={contractLocked} rows={3} value={contract.qualityDescription} onChange={(event) => setContract({ ...contract, qualityDescription: event.target.value })} /></label>
                <label className="slice-wide"><span>排除项（每行一个；不承担核心风险的外围内容）</span><textarea disabled={contractLocked} rows={3} value={exclusionsText} onChange={(event) => setExclusionsText(event.target.value)} /></label>
                <label className="slice-checkbox"><input disabled={contractLocked} type="checkbox" checked={contract.commercialOrPublic} onChange={(event) => setContract({ ...contract, commercialOrPublic: event.target.checked })} />商业或公开传播项目，需要真切片展示钩子验证</label>
              </div>
              {current.status === "draft" && (
                <div className="slice-actions">
                  <button className="slice-secondary" onClick={() => void saveContract()}><Check size={14} />保存草案</button>
                  <button className="slice-primary" onClick={() => void freezeContract()}><ShieldCheck size={14} />冻结切片合同</button>
                </div>
              )}
            </section>
            )}

            {activeTab === "evidence" && (
            <div className="slice-two-columns">
              <section className="slice-section">
                <div className="slice-section-title"><div><Activity size={18} /><strong>02 · 平台、输入与性能</strong><small>{slice.technicalVerified ? "必需检查已通过" : `仍缺：${slice.technicalMissing.join("、") || "检查"}`}</small></div><span className={`slice-badge ${slice.technicalVerified ? "pass" : "block"}`}>{slice.technicalVerified ? "VERIFIED" : "BLOCKED"}</span></div>
                <div className="slice-inline-form">
                  <select aria-label="技术检查类型" disabled={current.status === "draft"} value={checkType} onChange={(event) => setCheckType(event.target.value as typeof checkType)}><option value="platform_input">平台与输入</option><option value="performance">性能</option><option value="save_state">存档与状态</option></select>
                  <select aria-label="技术检查结果" disabled={current.status === "draft"} value={checkStatus} onChange={(event) => setCheckStatus(event.target.value as typeof checkStatus)}><option value="passed">通过</option><option value="failed">失败</option></select>
                  <input aria-label="技术检查摘要" disabled={current.status === "draft"} value={checkSummary} onChange={(event) => setCheckSummary(event.target.value)} placeholder="写可核对的结果，例如 1280×720 平均 60 FPS、输入无丢失" />
                  <button disabled={current.status === "draft" || !checkSummary.trim()} onClick={() => void recordCheck()}><FileCheck2 size={14} />记录检查</button>
                </div>
                <div className="slice-mini-list">
                  {slice.technicalChecks.length ? slice.technicalChecks.slice(0, 6).map((check) => (
                    <div key={check.id}><span className={`check-dot ${check.fresh && check.status === "passed" ? "ok" : "bad"}`} /><strong>{check.checkType === "platform_input" ? "平台与输入" : check.checkType === "performance" ? "性能" : "存档与状态"}</strong><p>{check.summary}</p><small>{check.fresh ? check.status : "已过期"}</small></div>
                  )) : <p className="slice-empty">尚无切片技术检查。</p>}
                </div>
              </section>

              <section className="slice-section">
                <div className="slice-section-title"><div><Sparkles size={18} /><strong>03 · 行为、回响与真实展示钩子</strong><small>{slice.hook.required ? `${slice.hook.distinctFirstContactParticipants} 名首次接触参与者` : "非公开项目不强制"}</small></div><span className={`slice-badge ${slice.behaviorVerified && slice.echoVerified && (slice.hook.verified || !slice.hook.required) ? "pass" : "block"}`}>{slice.behaviorVerified && slice.echoVerified && (slice.hook.verified || !slice.hook.required) ? "VERIFIED" : "WAITING"}</span></div>
                <div className="slice-evidence-badges"><span className={slice.behaviorVerified ? "ok" : ""}>切片真人行为：{slice.behaviorVerified ? "已验证" : "缺失"}</span><span className={slice.echoVerified ? "ok" : ""}>切片回响：{slice.echoVerified ? "已验证" : "缺失"}</span></div>
                <p className="slice-explainer">{slice.behaviorSummary}</p>
                <p className="slice-explainer">{slice.echoSummary}</p>
                <p className="slice-explainer">{slice.hook.summary}</p>
                {slice.hook.required && (
                  <div className="slice-hook-form">
                    <input aria-label="钩子参与者" disabled={current.status === "draft"} value={hookParticipant} onChange={(event) => setHookParticipant(event.target.value)} placeholder="参与者标识" />
                    <input aria-label="钩子原话" disabled={current.status === "draft"} value={hookQuote} onChange={(event) => setHookQuote(event.target.value)} placeholder="玩家如何向朋友描述这个真实切片" />
                    <div className="slice-hook-flags">
                      {([
                        ["firstContact", "首次接触"],
                        ["understand", "能复述玩法"],
                        ["remembersMoment", "记得具体瞬间"],
                        ["wantsContinue", "主动想继续"],
                        ["canDescribe", "能向朋友描述"]
                      ] as const).map(([key, label]) => (
                        <label key={key}><input type="checkbox" disabled={current.status === "draft"} checked={hookFlags[key]} onChange={(event) => setHookFlags({ ...hookFlags, [key]: event.target.checked })} />{label}</label>
                      ))}
                    </div>
                    <button disabled={current.status === "draft" || !hookParticipant.trim()} onClick={() => void recordHook()}><TestTube2 size={14} />记录玩家观察</button>
                  </div>
                )}
                <div className="slice-hook-counts">
                  {Object.entries(slice.hook.dimensions).map(([key, value]) => (
                    <span key={key}><b>{key === "understand" ? "理解" : key === "remembersMoment" ? "记忆" : key === "wantsContinue" ? "继续" : "转述"}</b>{value.positive} 正 / {value.negative} 负</span>
                  ))}
                </div>
                <p className="slice-explainer">回响证据来自 Experiment Lab 中 `echo` 实验；需至少 1 条当前有效通过回响，并保留至少 2 名玩家行为通过证据。</p>
              </section>
            </div>
            )}

            {activeTab === "quality" && (
              <section className="slice-section">
                <div className="slice-section-title"><div><FileCheck2 size={18} /><strong>04 · 最终品质样例</strong><small>人只判断审美、价值和是否接受</small></div><span className={`slice-badge ${slice.qualityApproved ? "pass" : "block"}`}>{slice.qualityApproved ? "APPROVED" : "NOT APPROVED"}</span></div>
                <p className="slice-explainer">{slice.qualityReason}</p>
                {current.quality && <div className="slice-quality-meta"><code>{current.quality.relativePath}</code><small>SHA-256 {current.quality.sha256.slice(0, 16)}…</small></div>}
                <div className="slice-inline-form quality">
                  <input aria-label="品质样例相对路径" disabled={current.status === "draft"} value={qualityPath} onChange={(event) => setQualityPath(event.target.value)} placeholder="项目目录内相对路径，例如 labs/vertical-slice/final-quality.png" />
                  <button disabled={current.status === "draft" || !qualityPath.trim()} onClick={() => void registerQuality()}><RefreshCw size={14} />登记摘要</button>
                </div>
                <div className="slice-inline-form quality">
                  <input aria-label="品质确认备注" disabled={current.status === "draft" || !current.quality} value={qualityNote} onChange={(event) => setQualityNote(event.target.value)} placeholder="接受或退回理由（可选）" />
                  <button className="slice-approve" disabled={current.status === "draft" || !current.quality} onClick={() => void approveQuality(true)}><Check size={14} />接受品质样例</button>
                  <button className="slice-reject" disabled={current.status === "draft" || !current.quality} onClick={() => void approveQuality(false)}><X size={14} />退回</button>
                </div>
              </section>
            )}

            {activeTab === "capacity" && (
              <section className="slice-section">
                <div className="slice-section-title"><div><FlaskConical size={18} /><strong>05 · 产能与可砍顺序</strong><small>只用已验收实际产出或三档区间</small></div><span className={`slice-badge ${slice.capacity?.valid && !slice.capacity.overCapacity ? "pass" : "block"}`}>{slice.capacity?.valid ? slice.capacity.overCapacity ? "OVER CAPACITY" : "WITHIN CAPACITY" : "NOT READY"}</span></div>
                <div className="slice-capacity-mode">
                  <label><input type="radio" disabled={finalized} checked={capacity.mode === "formula"} onChange={() => setCapacity({ ...capacity, mode: "formula" })} />单位成本公式（剩余 ≥3）</label>
                  <label><input type="radio" disabled={finalized} checked={capacity.mode === "three_point"} onChange={() => setCapacity({ ...capacity, mode: "three_point" })} />三档区间</label>
                </div>
                {capacity.mode === "formula" ? (
                  <div className="slice-capacity-grid">
                    <label><span>已验收单位名</span><input disabled={finalized} value={capacity.acceptedLabel} onChange={(event) => setCapacity({ ...capacity, acceptedLabel: event.target.value })} /></label>
                    <label><span>实际工时</span><input disabled={finalized} type="number" min={1} value={capacity.acceptedHours} onChange={(event) => setCapacity({ ...capacity, acceptedHours: event.target.value })} /></label>
                    <label><span>剩余单位</span><input disabled={finalized} type="number" min={0} value={capacity.remainingUnits} onChange={(event) => setCapacity({ ...capacity, remainingUnits: event.target.value })} /></label>
                    <label><span>收尾集成工时</span><input disabled={finalized} type="number" min={0} value={capacity.integrationHours} onChange={(event) => setCapacity({ ...capacity, integrationHours: event.target.value })} /></label>
                    <label><span>缓冲 %（≥20）</span><input disabled={finalized} type="number" min={20} value={capacity.bufferPercent} onChange={(event) => setCapacity({ ...capacity, bufferPercent: event.target.value })} /></label>
                    <label><span>可用工时</span><input disabled={finalized} type="number" min={1} value={capacity.availableHours} onChange={(event) => setCapacity({ ...capacity, availableHours: event.target.value })} /></label>
                  </div>
                ) : (
                  <div className="slice-capacity-grid four">
                    <label><span>乐观</span><input disabled={finalized} type="number" value={capacity.optimisticHours} onChange={(event) => setCapacity({ ...capacity, optimisticHours: event.target.value })} /></label>
                    <label><span>正常</span><input disabled={finalized} type="number" value={capacity.normalHours} onChange={(event) => setCapacity({ ...capacity, normalHours: event.target.value })} /></label>
                    <label><span>悲观</span><input disabled={finalized} type="number" value={capacity.pessimisticHours} onChange={(event) => setCapacity({ ...capacity, pessimisticHours: event.target.value })} /></label>
                    <label><span>可用工时</span><input disabled={finalized} type="number" value={capacity.availableHours} onChange={(event) => setCapacity({ ...capacity, availableHours: event.target.value })} /></label>
                  </div>
                )}
                <label className="slice-wide"><span>可砍顺序与范围调整</span><input disabled={finalized} value={capacity.cutPlan} onChange={(event) => setCapacity({ ...capacity, cutPlan: event.target.value })} placeholder="例如：先砍变体，再降低内容族数量" /></label>
                {!finalized && <button className="slice-secondary" onClick={() => void saveCapacity()}><RefreshCw size={14} />保存并重算产能</button>}
                {slice.capacity && <div className={`slice-forecast ${slice.capacity.overCapacity ? "over" : "ok"}`}>{slice.capacity.summary}{slice.capacity.cutPlan ? ` 可砍：${slice.capacity.cutPlan}` : ""}</div>}
              </section>
            )}

            {activeTab === "gate" && (
            <section className="slice-gate-card room-gate-panel">
              <div>
                <small>G2 GATE</small>
                <h3>{g2?.status === "passed" ? "所有 G2 验收条件已成立" : "G2 仍被以下条件阻塞"}</h3>
                {g2?.blockers.length ? <ul>{g2.blockers.map((item) => <li key={item.code}><CircleAlert size={14} /><span><b>{item.title}</b>{item.fix}</span></li>)}</ul> : <p>切片合同、技术、玩家行为、回响、展示钩子、人工品质确认与产能预测已同时通过。</p>}
              </div>
            </section>
            )}
            </div>

            <div className="room-command-dock">
              <div className="room-dock-copy">
                <small>G2 GATE</small>
                <strong>{g2?.status === "passed" ? (projectStage === "G3" ? "G2 已通过并进入 G3" : "所有 G2 验收条件已成立") : "G2 仍被阻塞"}</strong>
                <span>{g2?.status === "passed" ? "切片合同、证据、品质、产能均已闭合。" : `${g2?.blockers.length ?? 0} 项阻塞 · ${g2?.blockers[0]?.title ?? "请查看验收条件"}`}</span>
              </div>
              <div className="room-dock-actions">
                <button type="button" className="room-dock-link" onClick={() => setActiveTab("gate")}>查看验收条件</button>
                <button className="slice-primary" disabled={g2?.status !== "passed" || projectStage !== "G2"} onClick={() => void advanceG3()}><ArrowRight size={15} />{projectStage === "G3" ? "已进入 G3" : "放行 G2 并进入 G3"}</button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
