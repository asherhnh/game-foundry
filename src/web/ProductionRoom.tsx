import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Boxes,
  Check,
  CircleAlert,
  GitBranch,
  Hammer,
  Layers3,
  Play,
  ShieldCheck,
  Sparkles,
  TerminalSquare
} from "lucide-react";
import { AssetIntakePanel, type AssetCandidate, type AssetProviderDoctor } from "./AssetIntakePanel";
import { RoomTabs, type RoomTabItem } from "./RoomTabs";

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

type Gate = {
  gate: string;
  status: string;
  blockers: Array<{ code: string; title: string; message: string; fix?: string }>;
};

type Props = {
  projectId: string;
  projectStage: string;
  isSample: boolean;
  production: ProductionState;
  assets: AssetCandidate[];
  assetProvider: AssetProviderDoctor;
  gates: Gate[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  goTo: (view: "slice") => void;
};

type ProductionTab = "execute" | "deliveries" | "assets" | "risks" | "gate";

function statusLabel(status: ProductionWorkOrder["status"]): string {
  if (status === "integrated") return "已合入";
  if (status === "rejected") return "Verifier 拒绝";
  if (status === "failed") return "失败";
  if (status === "running") return "Worker 生产中";
  return "排队";
}

export function ProductionRoom({
  projectId,
  projectStage,
  isSample,
  production,
  assets,
  assetProvider,
  gates,
  api,
  refresh,
  setBusy,
  setError,
  goTo
}: Props) {
  const [goal, setGoal] = useState("完成垂直切片的可玩 Alpha 主链，包含正常入口、核心输入、失败或重试、保存必要状态与退出。");
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [activeTab, setActiveTab] = useState<ProductionTab>("execute");
  const alpha = production.alpha;
  const g3 = gates.find((gate) => gate.gate === "G3");
  const frozen = alpha?.status === "frozen";
  const goalCount = goal.split(/\r?\n/).filter((line) => line.trim()).length;
  const pendingAssets = assets.filter((asset) => asset.status === "pending_human").length;
  const integratedOrders = production.workOrders.filter((order) => order.status === "integrated").length;
  const extraGateBlockers = g3?.blockers.filter((item) => item.code !== "GF-G3-FREEZE") ?? [];

  useEffect(() => {
    if (frozen && (activeTab === "execute" || activeTab === "assets")) setActiveTab("deliveries");
  }, [activeTab, frozen]);

  const tabs: RoomTabItem<ProductionTab>[] = frozen
    ? [
        { id: "deliveries", label: "工作单与构建", status: `${production.builds.length}`, tone: "done" },
        { id: "risks", label: "占位与风险", status: `${alpha?.placeholders.length ?? 0}`, tone: "neutral" },
        { id: "gate", label: "G3 验收", status: "已冻结", tone: "done" }
      ]
    : [
        {
          id: "execute",
          label: "执行",
          status: working ? "运行中" : integratedOrders ? "进行中" : "待执行",
          tone: working ? "attention" : integratedOrders ? "done" : "neutral"
        },
        { id: "deliveries", label: "工作单与构建", status: `${production.builds.length}`, tone: production.builds.length ? "done" : "neutral" },
        { id: "assets", label: "素材收件", status: pendingAssets ? `${pendingAssets} 待判` : `${assets.length}`, tone: pendingAssets ? "attention" : assets.length ? "done" : "neutral" },
        { id: "risks", label: "占位与风险", status: `${alpha?.placeholders.length ?? 0}`, tone: "neutral" },
        {
          id: "gate",
          label: "G3 验收",
          status: production.readyToFreeze ? "可冻结" : `${production.freezeBlockers.length} 阻塞`,
          tone: production.readyToFreeze ? "done" : "blocked"
        }
      ];
  const gateTitle = frozen ? "Alpha 已冻结，G3 正式生产完成" : production.readyToFreeze ? "Alpha 可以冻结" : "Alpha 冻结前仍有阻塞";
  const gateSummary = frozen
    ? `当前主构建 ${alpha?.currentBuildId ?? "—"} 已冻结；Alpha 阶段不再接收新工作单。`
    : production.freezeBlockers.length
      ? `${production.freezeBlockers.length} 项阻塞 · ${production.freezeBlockers[0]}`
      : "已有独立 Verifier 构建、Beta 风险测试和占位替换计划，可以冻结 Alpha。";

  async function run(path: string, init: RequestInit, success: string) {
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

  async function startAlpha() {
    await run(
      "/api/production/start-alpha",
      { method: "POST", body: JSON.stringify({ projectId }) },
      "Alpha 生产周期已启动，Beta 风险测试清单已建立。"
    );
  }

  async function runWorkOrder() {
    const goals = goal
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!goals.length) {
      setError("工作目标不能为空。");
      return;
    }
    if (goals.length > 1) {
      if (goals.length > 8) {
        setError("一个批次最多 8 个工作单，请合并低价值目标。");
        return;
      }
      await run(
        "/api/production/work-orders/batch",
        {
          method: "POST",
          body: JSON.stringify({ projectId, goals, maxParallel: Math.min(3, goals.length) })
        },
        `并行批次已执行：${goals.length} 个 Worker 隔离产出，Integrator/Verifier 串行合入与复验。`
      );
      return;
    }
    await run(
      "/api/production/work-orders",
      { method: "POST", body: JSON.stringify({ projectId, goal: goal.trim() }) },
      "工作单已执行：Worker 隔离产出 → Integrator 合入候选 → Verifier 独立复验。"
    );
  }

  async function freezeAlpha() {
    await run(
      "/api/production/freeze-alpha",
      { method: "POST", body: JSON.stringify({ projectId, note: "Alpha 构建、占位计划与 Beta 风险测试已建立" }) },
      "Alpha 已冻结，项目进入 G4 Beta 与发布候选阶段。"
    );
  }

  async function scanAssets() {
    await run("/api/assets/scan", { method: "POST", body: JSON.stringify({ projectId }) }, "素材收件箱已扫描：技术校验与清理结果已更新。");
  }

  async function generateAssets(input: { prompt: string; kind: "image" | "audio"; count: number }) {
    await run("/api/assets/generate", { method: "POST", body: JSON.stringify({ projectId, ...input }) }, "Provider 已返回候选并送入技术筛选；接受后可在后续 WorkOrder 引用。");
  }

  async function decideAsset(
    candidateId: string,
    decision:
      | { decision: "accept"; role: string; source: string; license: string; aiGenerated: boolean }
      | { decision: "reject"; reason: string }
  ) {
    await run("/api/assets/decide", { method: "POST", body: JSON.stringify({ projectId, candidateId, ...decision }) }, decision.decision === "accept" ? "候选已接受；后续 Worker 可通过清单引用它。" : "候选已拒绝并保留理由。");
  }

  return (
    <div className="wide-view production-view room-workbench">
      <section className="panel production-shell room-shell">
        <div className="production-head">
          <div>
            <small>G3 · FORMAL PRODUCTION</small>
            <h2>Production Room</h2>
            <p>每张工作单只交付一段可验收结果：隔离生产、唯一候选构建、独立 Verifier 复验后，才进入不可变构建。</p>
          </div>
          <span className={`production-status ${frozen ? "frozen" : alpha ? "active" : "blocked"}`}>
            {frozen ? "Alpha 已冻结 · G4" : alpha ? "Alpha 生产中" : projectStage === "G3" ? "等待启动 Alpha" : "G3 尚未就绪"}
          </span>
        </div>

        {isSample && <div className="production-note"><CircleAlert size={16} />示例项目只读；用户项目需要先完成 R0、G0、G1、G2。</div>}
        {message && <div className="production-message"><Check size={15} />{message}</div>}

        {!alpha && (
          <div className="room-scroll room-scroll-solo">
            {!isSample && (
              <div className="production-start-card">
                <Hammer size={28} />
                <div>
                  <h3>{projectStage === "G3" ? "建立 Alpha 生产周期" : "先通过 G2 垂直切片"}</h3>
                  <p>{projectStage === "G3" ? "启动后建立 Beta 风险测试、占位清单和第一个生产工作单。" : "Production Room 只在 G2 全部验收通过并进入 G3 后开放。"}</p>
                </div>
                {projectStage === "G3" ? (
                  <button className="production-primary" onClick={() => void startAlpha()}><Play size={15} />启动 Alpha 生产</button>
                ) : (
                  <button className="production-secondary" onClick={() => goTo("slice")}><ArrowRight size={14} />打开 Slice Room</button>
                )}
              </div>
            )}
          </div>
        )}

        {alpha && (
          <>
            <RoomTabs label="Production Room 工作区" tabs={tabs} active={activeTab} onChange={setActiveTab} />
            <div className="room-scroll" role="tabpanel">
              {activeTab === "execute" && !frozen && (
                <div className="room-tab-page">
                  <div className="production-pipeline">
                    <div><Sparkles size={17} /><small>01 · WORKER</small><strong>隔离目录</strong><span>只写本工作单 staging，经 Capability Grant 逐文件授权</span></div>
                    <ArrowRight size={16} />
                    <div><GitBranch size={17} /><small>02 · INTEGRATOR</small><strong>候选构建</strong><span>在上一构建副本上原子叠加，不直接改主构建</span></div>
                    <ArrowRight size={16} />
                    <div><ShieldCheck size={17} /><small>03 · VERIFIER</small><strong>独立复验</strong><span>重算 manifest 摘要，并用 Godot 无头启动候选构建</span></div>
                    <ArrowRight size={16} />
                    <div><Boxes size={17} /><small>04 · BUILD</small><strong>不可变构建</strong><span>通过后才写入 builds 并成为 Alpha 当前主构建</span></div>
                  </div>

                  <section className="production-composer">
                    <div><TerminalSquare size={18} /><strong>让 AI 执行一个生产工作单</strong><small>当前模型入口：{working ? "运行中…" : "环境设置中的已配置 Worker"}</small></div>
                    <textarea aria-label="生产工作目标" rows={3} value={goal} onChange={(event) => setGoal(event.target.value)} />
                    <div><small>写入范围固定为 game/；每行一个目标最多启动 3 路并行 Worker，Integrator / Verifier 仍串行。失败、越界或 Godot 脚本错误不会进入主构建。</small><button className="production-primary" disabled={working || !goal.trim()} onClick={() => void runWorkOrder()}><Play size={15} />{working ? "Worker → Integrator → Verifier 运行中…" : goalCount > 1 ? `并发生成 ${goalCount} 个 WorkOrders 并串行合入` : "生成并执行 WorkOrder"}</button></div>
                  </section>
                </div>
              )}

              {activeTab === "deliveries" && (
                <div className="production-two-columns room-pair">
                  <section className="production-section">
                    <div className="production-section-title"><div><TerminalSquare size={18} /><strong>生产工作单</strong><small>{production.workOrders.length} 个</small></div><span className="production-count">{integratedOrders} 已合入</span></div>
                    <div className="production-order-list">
                      {production.workOrders.length ? production.workOrders.map((order) => (
                        <article key={order.id} className={`production-order status-${order.status}`}>
                          <div><strong>{order.title}</strong><span>{statusLabel(order.status)}</span></div>
                          <p>{order.workerSummary || order.objective}</p>
                          {order.error && <small className="production-error">{order.error}</small>}
                          <div className="production-order-meta"><code>{order.id}</code><span>{order.autonomy}</span><span>{order.filePaths.length} 文件</span>{order.buildId && <code>{order.buildId}</code>}</div>
                        </article>
                      )) : <p className="production-empty">还没有工作单。AI Worker 的首个交付会在这里显示状态、验证结果和构建链接。</p>}
                    </div>
                  </section>

                  <section className="production-section">
                    <div className="production-section-title"><div><Boxes size={18} /><strong>不可变构建</strong><small>{production.builds.length} 个</small></div><span className="production-count">{alpha.currentBuildId ? `当前 ${alpha.currentBuildId.slice(0, 16)}…` : "无主构建"}</span></div>
                    <div className="production-build-list">
                      {production.builds.length ? production.builds.map((build) => (
                        <article key={build.id} className={build.id === alpha.currentBuildId ? "current" : ""}>
                          <div><span>#{build.sequence}</span><strong>{build.id}</strong>{build.id === alpha.currentBuildId && <em>CURRENT</em>}</div>
                          <code>{build.artifactSha256}</code>
                          <p>{build.directory}</p>
                          <small>{new Date(build.createdAt).toLocaleString("zh-CN")}</small>
                        </article>
                      )) : <p className="production-empty">还没有通过 Verifier 的正式构建。</p>}
                    </div>
                  </section>
                </div>
              )}

              {activeTab === "assets" && !frozen && (
                <AssetIntakePanel projectId={projectId} assets={assets} provider={assetProvider} working={working} onScan={() => void scanAssets()} onGenerate={(input) => void generateAssets(input)} onDecide={(candidateId, decision) => void decideAsset(candidateId, decision)} />
              )}

              {activeTab === "risks" && (
                <div className="production-two-columns room-pair">
                  <section className="production-section">
                    <div className="production-section-title"><div><Activity size={18} /><strong>Alpha 占位与替换计划</strong><small>{alpha.placeholders.length} 项</small></div></div>
                    {alpha.placeholders.length ? alpha.placeholders.map((placeholder) => (
                      <div className="production-placeholder" key={placeholder.id}><span>{placeholder.status === "open" ? "占位" : "已替换"}</span><div><strong>{placeholder.item}</strong><p>{placeholder.replacementPlan} · 截止 {placeholder.dueAt}</p></div></div>
                    )) : <p className="production-empty">当前构建没有登记占位内容。模型若交付占位，会连同替换方式和日期进入这里。</p>}
                  </section>

                  <section className="production-section">
                    <div className="production-section-title"><div><ShieldCheck size={18} /><strong>Beta 风险测试</strong><small>{alpha.betaRiskTests.length} 项</small></div></div>
                    <div className="production-risks">{alpha.betaRiskTests.map((risk) => <span key={risk}><Check size={13} />{risk}</span>)}</div>
                    <div className="production-note small">这些是进入 G4 Beta 后必须给出真实结果的风险；当前勾选只表示已纳入计划，不代表已通过。</div>
                  </section>
                </div>
              )}

              {activeTab === "gate" && (
                <section className="production-gate-card room-gate-panel">
                  <div>
                    <small>G3 GATE</small>
                    <h3>{gateTitle}</h3>
                    {!frozen && production.freezeBlockers.length > 0 && <ul>{production.freezeBlockers.map((blocker) => <li key={blocker}><CircleAlert size={14} />{blocker}</li>)}</ul>}
                    {!frozen && production.freezeBlockers.length === 0 && <p>已有通过独立 Verifier 的不可变构建、Beta 风险测试和占位替换计划；可以冻结 Alpha 并进入 G4。</p>}
                    {frozen && <p>当前主构建 {alpha.currentBuildId} 已冻结；Alpha 阶段不再接收新工作单。Beta／RC、发布与线上运营在后续阶段继续执行。</p>}
                    {g3?.status !== "passed" && !frozen && extraGateBlockers.length > 0 && <p className="production-extra-blocker">{extraGateBlockers.map((item) => item.title).join("；")}</p>}
                  </div>
                </section>
              )}
            </div>

            <div className="room-command-dock">
              <div className="room-dock-copy">
                <small>G3 GATE</small>
                <strong>{gateTitle}</strong>
                <span>{gateSummary}</span>
              </div>
              <div className="room-dock-actions">
                <button type="button" className="room-dock-link" onClick={() => setActiveTab("gate")}>查看验收条件</button>
                <button className="production-primary" disabled={working || frozen || !production.readyToFreeze} onClick={() => void freezeAlpha()}><ShieldCheck size={15} />{frozen ? "Alpha 已冻结" : "冻结 Alpha 并进入 G4"}</button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
