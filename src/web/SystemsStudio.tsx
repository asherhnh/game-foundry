import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  Activity,
  ArrowRight,
  ArrowRightLeft,
  BarChart3,
  Calculator,
  Check,
  CircleAlert,
  Clock3,
  Database,
  FlaskConical,
  GripVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sigma,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  X,
  Zap
} from "lucide-react";
import {
  SYSTEM_MODEL_VERSION,
  SystemFlowEdgeSchema,
  SystemFlowNodeSchema,
  SystemModelSchema,
  createBlankSystemModel,
  createHeatLoopSystemModel,
  analyzeSystemRelationship,
  runSystemSimulation,
  runSystemSensitivity,
  systemMetricValue,
  systemMetricSeries,
  systemModelFingerprint,
  validateSystemModel,
  type SystemDiagnostic,
  type SystemFlowEdge,
  type SystemFlowNode,
  type SystemModel,
  type SystemSimulationReport,
  type SystemTickSnapshot
} from "../core/system-model";
import { compileSystemModel } from "../core/system-compiler";

type GraphNodeLike = {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  data: Record<string, unknown>;
};
type EvidenceLike = {
  id: string;
  kind: string;
  status: string;
  fresh: boolean;
  report: Record<string, unknown>;
};
type Props = {
  projectId: string;
  projectName: string;
  revision: number;
  nodes: GraphNodeLike[];
  evidence: EvidenceLike[];
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  refresh: (projectId?: string | null) => Promise<void>;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
};

type NodeKind = SystemFlowNode["kind"];
type InspectorTab = "model" | "node" | "parameters" | "definitions";
type AnalysisTab = "trend" | "relationship" | "sensitivity" | "diagnostics";
type ViewTransform = { x: number; y: number; k: number };
type SystemCandidate = { nodeId: string; node: GraphNodeLike; model: SystemModel };

const NODE_META: Record<NodeKind, { label: string; icon: typeof Zap; tone: string }> = {
  source: { label: "来源", icon: Zap, tone: "orange" },
  pool: { label: "资源池", icon: Database, tone: "yellow" },
  converter: { label: "转换器", icon: RefreshCw, tone: "cyan" },
  gate: { label: "门", icon: ShieldCheck, tone: "blue" },
  register: { label: "寄存器", icon: Sigma, tone: "violet" },
  delay: { label: "延迟", icon: Clock3, tone: "slate" },
  drain: { label: "消耗", icon: Trash2, tone: "red" },
  sink: { label: "终局统计", icon: Target, tone: "green" }
};

const SERIES_COLORS = ["#ff8950", "#69c6e8", "#8fd7a1", "#e6c56f", "#c49be8", "#ef7972"];

function candidateModels(nodes: GraphNodeLike[]): SystemCandidate[] {
  return nodes.flatMap((node) => {
    if (!node.data.systemModel) return [];
    try {
      return [{ nodeId: node.id, node, model: structuredClone(node.data.systemModel as SystemModel) }];
    } catch {
      return [];
    }
  });
}

function safeSimulation(model: SystemModel): SystemSimulationReport {
  try {
    return runSystemSimulation(model);
  } catch (error) {
    return {
      modelVersion: SYSTEM_MODEL_VERSION,
      modelFingerprint: "invalid",
      label: model.name || "未命名系统",
      requestedTicks: model.simulation?.ticks ?? 0,
      completedTicks: 0,
      diagnostics: [
        {
          code: "SYS-SCHEMA",
          severity: "hard",
          title: "模型结构尚未通过校验",
          message: error instanceof Error ? error.message : String(error)
        }
      ],
      history: [],
      final: { registers: {}, pools: {}, sinks: {}, drains: {}, sources: {} },
      note: "修正模型结构后才能运行模拟。"
    };
  }
}

function safeFingerprint(model: SystemModel): string {
  try {
    return systemModelFingerprint(model);
  } catch {
    return "invalid";
  }
}

function cloneModel(model: SystemModel): SystemModel {
  return structuredClone(model);
}

function nextIdentifier(prefix: string, existing: Set<string>): string {
  let index = 1;
  while (existing.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function formatValue(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value - Math.round(value)) < 1e-6) return value.toFixed(0);
  return value.toFixed(2).replace(/\.?0+$/, "");
}

function snapshotValue(snapshot: SystemTickSnapshot | undefined, node: SystemFlowNode): number {
  if (!snapshot) return node.kind === "pool" || node.kind === "register" ? node.initial : 0;
  if (node.kind === "register") return snapshot.registers[node.id] ?? 0;
  if (node.kind === "pool") return snapshot.pools[node.id] ?? 0;
  if (node.kind === "sink") return snapshot.sinks[node.id] ?? 0;
  if (node.kind === "drain") return snapshot.drains[node.id] ?? 0;
  return snapshot.outputs[node.id] ?? 0;
}

function edgePath(from: SystemFlowNode, to: SystemFlowNode): string {
  const ax = from.x + 82;
  const ay = from.y + 43;
  const bx = to.x + 82;
  const by = to.y + 43;
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return `M ${ax} ${ay} C ${ax + dx * 0.46} ${ay}, ${bx - dx * 0.46} ${by}, ${bx} ${by}`;
  }
  return `M ${ax} ${ay} C ${ax} ${ay + dy * 0.46}, ${bx} ${by - dy * 0.46}, ${bx} ${by}`;
}

function analysisMetricOptions(model: SystemModel): Array<{ id: string; label: string }> {
  return [
    ...model.flow.nodes.map((node) => ({ id: node.id, label: `${NODE_META[node.kind].label} · ${node.label}` })),
    ...model.analysis.dimensions.map((dimension) => ({ id: `dimension:${dimension.id}`, label: `派生维度 · ${dimension.label}` }))
  ];
}

function defaultSensitivityMetric(model: SystemModel): string {
  const preferred =
    model.flow.nodes.find((node) => node.kind === "sink") ??
    model.flow.nodes.find((node) => node.kind === "register") ??
    model.flow.nodes.find((node) => node.kind === "pool") ??
    model.flow.nodes[0];
  return preferred?.id ?? (model.analysis.dimensions[0] ? `dimension:${model.analysis.dimensions[0].id}` : "");
}

function defaultRelationAxes(model: SystemModel): { x: string; y: string } {
  const x =
    model.flow.nodes.find((node) => node.kind === "register")?.id ??
    model.flow.nodes.find((node) => node.kind === "pool")?.id ??
    model.flow.nodes.find((node) => node.kind === "source")?.id ??
    model.flow.nodes[0]?.id ??
    "";
  const y =
    model.flow.nodes.find((node) => node.kind === "sink")?.id ??
    model.flow.nodes.find((node) => node.kind === "register")?.id ??
    model.flow.nodes[1]?.id ??
    x;
  return { x, y };
}

function TrendChart({
  report,
  seriesIds,
  playhead
}: {
  report: SystemSimulationReport;
  seriesIds: string[];
  playhead: number | null;
}) {
  const width = 760;
  const height = 150;
  const padding = { left: 42, right: 14, top: 12, bottom: 24 };
  const history = report.history;
  const values = seriesIds.flatMap((id) => systemMetricSeries(report, id));
  const maxValue = Math.max(1, ...values);
  const minValue = Math.min(0, ...values);
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const xFor = (index: number) => padding.left + (history.length <= 1 ? 0 : (index / (history.length - 1)) * plotWidth);
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / Math.max(1e-9, maxValue - minValue)) * plotHeight;
  const currentIndex = playhead ?? history.length - 1;

  return (
    <svg className="system-trend-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="数值随回合变化趋势">
      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
        const y = padding.top + plotHeight * ratio;
        return <line key={ratio} x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="system-chart-grid" />;
      })}
      {seriesIds.map((id, seriesIndex) => {
        const points = systemMetricSeries(report, id)
          .map((value, index) => `${xFor(index)},${yFor(value)}`)
          .join(" ");
        return <polyline key={id} points={points} fill="none" stroke={SERIES_COLORS[seriesIndex % SERIES_COLORS.length]} strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round" />;
      })}
      {currentIndex >= 0 && currentIndex < history.length && (
        <line x1={xFor(currentIndex)} x2={xFor(currentIndex)} y1={padding.top} y2={height - padding.bottom} className="system-chart-playhead" />
      )}
      <text x={padding.left - 8} y={padding.top + 4} textAnchor="end" className="system-chart-label">{formatValue(maxValue)}</text>
      <text x={padding.left - 8} y={height - padding.bottom} textAnchor="end" className="system-chart-label">{formatValue(minValue)}</text>
      <text x={padding.left} y={height - 6} className="system-chart-label">T1</text>
      <text x={width - padding.right} y={height - 6} textAnchor="end" className="system-chart-label">T{Math.max(1, history.length)}</text>
    </svg>
  );
}

export function SystemsStudio({
  projectId,
  projectName,
  revision,
  nodes,
  evidence,
  api,
  refresh,
  setBusy,
  setError
}: Props) {
  const candidates = useMemo(() => candidateModels(nodes), [nodes]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [draft, setDraft] = useState<SystemModel | null>(null);
  const [baseRevision, setBaseRevision] = useState(revision);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("node");
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>("trend");
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [nodeIdDraft, setNodeIdDraft] = useState("");
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [speedMs, setSpeedMs] = useState(280);
  const [chartSeries, setChartSeries] = useState<string[]>([]);
  const [sensitivityParam, setSensitivityParam] = useState<string>("");
  const [sensitivityMetric, setSensitivityMetric] = useState<string>("");
  const [relationX, setRelationX] = useState<string>("");
  const [relationY, setRelationY] = useState<string>("");
  const [relationLag, setRelationLag] = useState(0);
  const [dimensionLabel, setDimensionLabel] = useState("");
  const [dimensionExpression, setDimensionExpression] = useState("");
  const [dimensionUnit, setDimensionUnit] = useState("");
  const [compiledFileIndex, setCompiledFileIndex] = useState(0);
  const [view, setView] = useState<ViewTransform>({ x: 22, y: 18, k: 0.92 });
  const [panning, setPanning] = useState(false);
  const graphRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const dragNodeRef = useRef<{ id: string; pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const loadedKeyRef = useRef("");

  const selectedCandidate = candidates.find((item) => item.nodeId === selectedNodeId) ?? null;
  const persistedFingerprint = selectedCandidate ? safeFingerprint(selectedCandidate.model) : null;
  const draftFingerprint = draft ? safeFingerprint(draft) : null;
  const persistedSignature = selectedCandidate ? JSON.stringify(selectedCandidate.model) : null;
  const draftSignature = draft ? JSON.stringify(draft) : null;
  const dirty = Boolean(draft && (creatingNew || draftSignature !== persistedSignature));
  const report = useMemo(() => (draft ? safeSimulation(draft) : null), [draft]);
  const diagnostics = useMemo<SystemDiagnostic[]>(() => (draft ? report?.diagnostics ?? [] : []), [draft, report]);
  const hardErrors = diagnostics.filter((item) => item.severity === "hard");

  useEffect(() => {
    if (!draft && !selectedNodeId && !creatingNew && candidates.length) {
      setSelectedNodeId(candidates[0].nodeId);
    }
  }, [candidates, creatingNew, draft, selectedNodeId]);

  useEffect(() => {
    if (!selectedNodeId || creatingNew) return;
    const candidate = candidates.find((item) => item.nodeId === selectedNodeId);
    if (!candidate) return;
    const key = `${projectId}:${selectedNodeId}:${revision}`;
    if (loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    setDraft(cloneModel(candidate.model));
    setBaseRevision(revision);
    setSelectedNode(candidate.model.flow.nodes[0]?.id ?? null);
    setSelectedEdge(null);
    setChartSeries(
      candidate.model.flow.nodes
        .filter((node) => node.kind === "register" || node.kind === "pool" || node.kind === "sink")
        .slice(0, 3)
        .map((node) => node.id)
    );
    setSensitivityParam(candidate.model.parameters[0]?.id ?? "");
    setSensitivityMetric(defaultSensitivityMetric(candidate.model));
    const firstView = candidate.model.analysis.views[0];
    const defaults = defaultRelationAxes(candidate.model);
    setRelationX(firstView?.x ?? defaults.x);
    setRelationY(firstView?.y ?? defaults.y);
    setRelationLag(firstView?.lag ?? 0);
    setInspectorTab("node");
  }, [candidates, creatingNew, projectId, revision, selectedNodeId]);

  useEffect(() => {
    setPlaying(false);
    setPlayhead(null);
  }, [draftFingerprint]);

  useEffect(() => {
    setMessage(null);
  }, [projectId]);

  useEffect(() => {
    setNodeIdDraft(selectedNode ?? "");
  }, [selectedNode]);

  useEffect(() => {
    if (!draft || !graphRef.current) return;
    const frame = window.requestAnimationFrame(() => fitGraph());
    const observer = new ResizeObserver(() => fitGraph());
    observer.observe(graphRef.current);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [Boolean(draft), creatingNew, projectId, revision, selectedNodeId]);

  useEffect(() => {
    if (!playing || !report || !report.history.length) return;
    const timer = window.setInterval(() => {
      setPlayhead((current) => {
        const next = (current ?? -1) + 1;
        if (next >= report.history.length - 1) {
          window.clearInterval(timer);
          setPlaying(false);
          return report.history.length - 1;
        }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [playing, report, speedMs]);

  const snapshot =
    report && report.history.length
      ? report.history[Math.max(0, Math.min(report.history.length - 1, playhead ?? report.history.length - 1))]
      : undefined;
  const activeNode = draft?.flow.nodes.find((node) => node.id === selectedNode) ?? null;
  const activeEdge = draft?.flow.edges.find((edge) => edge.id === selectedEdge) ?? null;
  const latestSystemEvidence = selectedNodeId
    ? evidence.find(
        (item) =>
          item.kind === "technical" &&
          item.fresh &&
          item.status === "passed" &&
          String(item.report.systemNodeId ?? "") === selectedNodeId
      ) ??
      evidence.find(
        (item) =>
          item.kind === "technical" &&
          item.fresh &&
          item.status === "passed" &&
          item.id.includes("systems")
      )
    : null;

  const sensitivity = useMemo(() => {
    if (!draft || !sensitivityParam || !draft.parameters.some((item) => item.id === sensitivityParam)) return [];
    try {
      return runSystemSensitivity(draft, sensitivityParam, 7, sensitivityMetric || defaultSensitivityMetric(draft));
    } catch {
      return [];
    }
  }, [draft, sensitivityParam, sensitivityMetric]);

  const metricOptions = useMemo(() => (draft ? analysisMetricOptions(draft) : []), [draft]);
  const relationship = useMemo(() => {
    if (!report || !relationX || !relationY) return null;
    return analyzeSystemRelationship(report, relationX, relationY, relationLag);
  }, [report, relationX, relationY, relationLag]);
  const compiledContract = useMemo(() => {
    if (!draft || hardErrors.length) return null;
    try {
      return compileSystemModel(draft);
    } catch {
      return null;
    }
  }, [draft, hardErrors.length]);

  const seriesOptions = metricOptions;

  function mutateDraft(mutator: (model: SystemModel) => void) {
    setDraft((current) => {
      if (!current) return current;
      const next = cloneModel(current);
      mutator(next);
      return next;
    });
    setMessage(null);
  }

  function loadCandidate(nodeId: string) {
    setCreatingNew(false);
    setSelectedNodeId(nodeId);
    loadedKeyRef.current = "";
    setMessage(null);
  }

  function startNew(template: "blank" | "heat") {
    setCreatingNew(true);
    setSelectedNodeId(null);
    const model = template === "heat" ? createHeatLoopSystemModel() : createBlankSystemModel(`${projectName} · 新数值系统`);
    setDraft(model);
    setBaseRevision(revision);
    setSelectedNode(model.flow.nodes[0]?.id ?? null);
    setSelectedEdge(null);
    setChartSeries(
      model.flow.nodes
        .filter((node) => node.kind === "register" || node.kind === "sink" || node.kind === "pool")
        .slice(0, 3)
        .map((node) => node.id)
    );
    setSensitivityParam(model.parameters[0]?.id ?? "");
    setSensitivityMetric(defaultSensitivityMetric(model));
    const defaults = defaultRelationAxes(model);
    setRelationX(defaults.x);
    setRelationY(defaults.y);
    setRelationLag(0);
    setInspectorTab("node");
    setMessage(null);
  }

  function addFlowNode(kind: NodeKind) {
    if (!draft) return;
    const existing = new Set(draft.flow.nodes.map((node) => node.id));
    const id = nextIdentifier(`${kind}_`, existing);
    const count = draft.flow.nodes.length;
    const node = SystemFlowNodeSchema.parse({
      id,
      kind,
      label: `${NODE_META[kind].label} ${count + 1}`,
      description: "",
      resource: "resource",
      value: kind === "source" ? 1 : 1,
      formula: kind === "source" ? "inputRate" : kind === "register" ? "t * 0" : undefined,
      initial: 0,
      capacity: kind === "pool" ? 100 : undefined,
      emitFormula: kind === "pool" ? "balance" : undefined,
      condition: kind === "gate" ? "input > 0" : undefined,
      inputResource: kind === "converter" ? "resource" : undefined,
      outputResource: kind === "converter" ? "output" : undefined,
      ratio: 1,
      delayTicks: 1,
      unit: "单位",
      x: 50 + (count % 4) * 188,
      y: 80 + Math.floor(count / 4) * 132
    });
    mutateDraft((model) => {
      model.flow.nodes.push(node);
    });
    setSelectedNode(id);
    setSelectedEdge(null);
    setInspectorTab("node");
  }

  function connectNodes(from: string, to: string) {
    if (!draft || from === to) return;
    if (draft.flow.edges.some((edge) => edge.from === from && edge.to === to)) {
      setMessage("这两个节点之间已经有同方向连线。");
      setConnectFrom(null);
      return;
    }
    const existing = new Set(draft.flow.edges.map((edge) => edge.id));
    const id = nextIdentifier("edge_", existing);
    const edge = SystemFlowEdgeSchema.parse({
      id,
      from,
      to,
      weight: 1,
      gain: 1,
      label: ""
    });
    mutateDraft((model) => {
      model.flow.edges.push(edge);
    });
    setSelectedEdge(id);
    setSelectedNode(null);
    setConnectFrom(null);
    setInspectorTab("node");
  }

  function handleNodeActivate(nodeId: string) {
    if (connectFrom) {
      connectNodes(connectFrom, nodeId);
      return;
    }
    setSelectedNode(nodeId);
    setSelectedEdge(null);
    setInspectorTab("node");
  }

  function deleteSelectedNode() {
    if (!activeNode) return;
    mutateDraft((model) => {
      model.flow.nodes = model.flow.nodes.filter((node) => node.id !== activeNode.id);
      model.flow.edges = model.flow.edges.filter((edge) => edge.from !== activeNode.id && edge.to !== activeNode.id);
    });
    setSelectedNode(null);
  }

  function deleteSelectedEdge() {
    if (!activeEdge) return;
    mutateDraft((model) => {
      model.flow.edges = model.flow.edges.filter((edge) => edge.id !== activeEdge.id);
    });
    setSelectedEdge(null);
  }

  function replaceIdentifier(expression: string | undefined, oldId: string, newId: string): string | undefined {
    if (!expression) return expression;
    const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return expression.replace(new RegExp(`\\b${escaped}\\b`, "g"), newId);
  }

  function renameSelectedNode() {
    if (!draft || !activeNode) return;
    const nextId = nodeIdDraft.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nextId)) {
      setError("节点 ID 只能使用字母、数字、下划线，且不能以数字开头。");
      return;
    }
    if (nextId === activeNode.id) return;
    if (draft.flow.nodes.some((node) => node.id === nextId)) {
      setError(`节点 ID“${nextId}”已经存在。`);
      return;
    }
    const oldId = activeNode.id;
    mutateDraft((model) => {
      for (const node of model.flow.nodes) {
        node.formula = replaceIdentifier(node.formula, oldId, nextId);
        node.capacityFormula = replaceIdentifier(node.capacityFormula, oldId, nextId);
        node.emitFormula = replaceIdentifier(node.emitFormula, oldId, nextId);
        node.condition = replaceIdentifier(node.condition, oldId, nextId);
        node.ratioFormula = replaceIdentifier(node.ratioFormula, oldId, nextId);
      }
      for (const edge of model.flow.edges) {
        if (edge.from === oldId) edge.from = nextId;
        if (edge.to === oldId) edge.to = nextId;
        edge.formula = replaceIdentifier(edge.formula, oldId, nextId);
      }
      for (const attribute of model.definitions.attributes) {
        attribute.formula = replaceIdentifier(attribute.formula, oldId, nextId);
      }
      for (const dimension of model.analysis.dimensions) {
        dimension.expression = replaceIdentifier(dimension.expression, oldId, nextId) ?? dimension.expression;
      }
      for (const view of model.analysis.views) {
        if (view.x === oldId) view.x = nextId;
        if (view.y === oldId) view.y = nextId;
      }
      const node = model.flow.nodes.find((item) => item.id === oldId);
      if (node) node.id = nextId;
    });
    setSelectedNode(nextId);
    setChartSeries((current) => current.map((item) => (item === oldId ? nextId : item)));
    if (relationX === oldId) setRelationX(nextId);
    if (relationY === oldId) setRelationY(nextId);
    if (sensitivityMetric === oldId) setSensitivityMetric(nextId);
  }

  function removeAttribute(id: string) {
    mutateDraft((model) => {
      model.definitions.attributes = model.definitions.attributes.filter((item) => item.id !== id);
      for (const systemClass of model.definitions.classes) {
        systemClass.fields = systemClass.fields.filter((field) => field.attributeId !== id);
      }
      for (const parameter of model.parameters) {
        if (parameter.attributeId === id) parameter.attributeId = undefined;
      }
    });
  }

  function removeEnum(id: string) {
    mutateDraft((model) => {
      model.definitions.enums = model.definitions.enums.filter((item) => item.id !== id);
      for (const attribute of model.definitions.attributes) {
        if (attribute.enumId === id) {
          attribute.enumId = undefined;
          if (attribute.kind === "enum") attribute.defaultValue = "";
        }
      }
      for (const systemClass of model.definitions.classes) {
        for (const field of systemClass.fields) {
          const attribute = model.definitions.attributes.find((item) => item.id === field.attributeId);
          if (attribute?.kind === "enum" && !attribute.enumId && typeof field.value === "string") field.value = undefined;
        }
      }
    });
  }

  function removeClass(id: string) {
    mutateDraft((model) => {
      model.definitions.classes = model.definitions.classes.filter((item) => item.id !== id);
    });
  }

  function updateAnalysisDimension(id: string, patch: Partial<SystemModel["analysis"]["dimensions"][number]>) {
    mutateDraft((model) => {
      const dimension = model.analysis.dimensions.find((item) => item.id === id);
      if (dimension) Object.assign(dimension, patch);
    });
  }

  function removeAnalysisView(id: string) {
    mutateDraft((model) => {
      model.analysis.views = model.analysis.views.filter((item) => item.id !== id);
    });
  }

  function updateAnalysisView(id: string, patch: Partial<SystemModel["analysis"]["views"][number]>) {
    mutateDraft((model) => {
      const view = model.analysis.views.find((item) => item.id === id);
      if (view) Object.assign(view, patch);
    });
  }

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".system-node, .system-palette, .system-graph-controls, .system-edge-hit")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y
    };
    setPanning(true);
  }

  function handleCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      setView((current) => ({
        ...current,
        x: pan.originX + event.clientX - pan.startX,
        y: pan.originY + event.clientY - pan.startY
      }));
      return;
    }
    const drag = dragNodeRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const dx = (event.clientX - drag.startX) / view.k;
      const dy = (event.clientY - drag.startY) / view.k;
      mutateDraft((model) => {
        const node = model.flow.nodes.find((item) => item.id === drag.id);
        if (node) {
          node.x = Math.max(0, Math.round(drag.originX + dx));
          node.y = Math.max(0, Math.round(drag.originY + dy));
        }
      });
    }
  }

  function handleCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (panRef.current?.pointerId === event.pointerId) panRef.current = null;
    if (dragNodeRef.current?.pointerId === event.pointerId) dragNodeRef.current = null;
    setPanning(false);
  }

  function beginNodeDrag(event: ReactPointerEvent<HTMLDivElement>, node: SystemFlowNode) {
    if (connectFrom) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragNodeRef.current = {
      id: node.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: node.x,
      originY: node.y
    };
  }

  function fitGraph() {
    if (!graphRef.current || !draft) return;
    const rect = graphRef.current.getBoundingClientRect();
    const maxX = Math.max(600, ...draft.flow.nodes.map((node) => node.x + 170)) + 20;
    const maxY = Math.max(390, ...draft.flow.nodes.map((node) => node.y + 98)) + 20;
    const k = Math.max(0.76, Math.min(1.1, Math.min((rect.width - 28) / maxX, (rect.height - 28) / maxY)));
    setView({ k, x: Math.round((rect.width - maxX * k) / 2), y: Math.round((rect.height - maxY * k) / 2) });
  }

  function runProjection() {
    if (!report?.history.length) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (playhead === null || playhead >= report.history.length - 1) setPlayhead(0);
    setPlaying(true);
    setAnalysisTab("trend");
  }

  function stepProjection() {
    if (!report?.history.length) return;
    setPlaying(false);
    setPlayhead((current) => {
      const base = current === null ? report.history.length - 1 : current;
      return Math.min(report.history.length - 1, base + 1);
    });
    setAnalysisTab("trend");
  }

  async function saveModel() {
    if (!draft || !dirty || working) return;
    setWorking(true);
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const parsed = SystemModelSchema.parse(draft);
      const validation = validateSystemModel(parsed);
      const hard = validation.filter((item) => item.severity === "hard");
      if (hard.length) throw new Error(hard.map((item) => item.message).join("；"));
      let nodeId = selectedNodeId;
      let operations: Array<Record<string, unknown>>;
      if (creatingNew || !nodeId) {
        const existing = new Set(nodes.map((node) => node.id));
        nodeId = nextIdentifier("system_numbers_", existing);
        operations = [
          {
            kind: "add_node",
            node: {
              id: nodeId,
              type: "system",
              title: parsed.name,
              subtitle: parsed.description || "可视化数值系统模型",
              data: { systemModel: parsed }
            }
          }
        ];
      } else {
        operations = [
          {
            kind: "update_node",
            id: nodeId,
            title: parsed.name,
            subtitle: parsed.description || "可视化数值系统模型",
            data: { systemModel: parsed }
          }
        ];
      }
      await api("/api/design/commit", {
        method: "POST",
        body: JSON.stringify({
          projectId,
          patch: {
            id: `patch_system_model_${Date.now()}`,
            baseRevision,
            title: `${creatingNew ? "建立" : "更新"}数值系统：${parsed.name}`,
            rationale: "系统定义、公式、流图和调参参数进入同一修订；旧模拟证据将按依赖摘要重新判定。",
            confidence: 1,
            assumptions: [],
            operations
          }
        })
      });
      loadedKeyRef.current = "";
      setCreatingNew(false);
      setSelectedNodeId(nodeId);
      setBaseRevision(baseRevision + 1);
      await refresh(projectId);
      setMessage(`已写入修订 r${baseRevision + 1}。数值定义与流图现在共享同一权威版本。`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setWorking(false);
      setBusy(false);
    }
  }

  async function recordSimulationEvidence() {
    if (!selectedNodeId || !report || dirty || working) return;
    setWorking(true);
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await api<{ evidence: EvidenceLike; report: SystemSimulationReport; reused: boolean }>("/api/systems/evidence", {
        method: "POST",
        body: JSON.stringify({ projectId, nodeId: selectedNodeId })
      });
      await refresh(projectId);
      setMessage(
        response.reused
          ? `当前模型已有有效技术证据 ${response.evidence.id}，无需重复记录。`
          : `已记录模拟技术证据 ${response.evidence.id}；它不能替代 Godot 实机与玩家证据。`
      );
    } catch (evidenceError) {
      setError(evidenceError instanceof Error ? evidenceError.message : String(evidenceError));
    } finally {
      setWorking(false);
      setBusy(false);
    }
  }

  function addParameter() {
    if (!draft) return;
    const existing = new Set(draft.parameters.map((item) => item.id));
    const id = nextIdentifier("parameter_", existing);
    mutateDraft((model) => {
      model.parameters.push({
        id,
        label: `新参数 ${model.parameters.length + 1}`,
        value: 1,
        min: 0,
        max: 10,
        step: 1,
        unit: "",
        description: ""
      });
    });
  }

  function updateParameter(id: string, patch: Partial<SystemModel["parameters"][number]>) {
    mutateDraft((model) => {
      const parameter = model.parameters.find((item) => item.id === id);
      if (parameter) Object.assign(parameter, patch);
    });
  }

  function removeParameter(id: string) {
    mutateDraft((model) => {
      model.parameters = model.parameters.filter((item) => item.id !== id);
    });
    if (sensitivityParam === id) setSensitivityParam("");
  }

  function addAnalysisDimension() {
    if (!draft || !dimensionExpression.trim()) return;
    const existing = new Set(draft.analysis.dimensions.map((item) => item.id));
    const id = nextIdentifier("dimension_", existing);
    const label = dimensionLabel.trim() || `自定义维度 ${draft.analysis.dimensions.length + 1}`;
    mutateDraft((model) => {
      model.analysis.dimensions.push({
        id,
        label,
        expression: dimensionExpression.trim(),
        unit: dimensionUnit.trim(),
        description: "由用户在关系分析中创建，随每次仿真重算。",
        color: SERIES_COLORS[model.analysis.dimensions.length % SERIES_COLORS.length]
      });
    });
    const reference = `dimension:${id}`;
    setChartSeries((current) => [...new Set([...current, reference])].slice(-5));
    setRelationY(reference);
    setDimensionLabel("");
    setDimensionExpression("");
    setDimensionUnit("");
  }

  function removeAnalysisDimension(id: string) {
    mutateDraft((model) => {
      model.analysis.dimensions = model.analysis.dimensions.filter((item) => item.id !== id);
      model.analysis.views = model.analysis.views.filter(
        (view) => view.x !== `dimension:${id}` && view.y !== `dimension:${id}`
      );
    });
    const reference = `dimension:${id}`;
    setChartSeries((current) => current.filter((item) => item !== reference));
    if (relationX === reference) setRelationX(defaultRelationAxes(draft).x);
    if (relationY === reference) setRelationY(defaultRelationAxes(draft).y);
    if (sensitivityMetric === reference) setSensitivityMetric(defaultSensitivityMetric(draft));
  }

  function saveRelationshipView() {
    if (!draft || !relationX || !relationY) return;
    const existing = new Set(draft.analysis.views.map((item) => item.id));
    const id = nextIdentifier("view_", existing);
    const xLabel = analysisMetricOptions(draft).find((item) => item.id === relationX)?.label ?? relationX;
    const yLabel = analysisMetricOptions(draft).find((item) => item.id === relationY)?.label ?? relationY;
    mutateDraft((model) => {
      model.analysis.views.push({
        id,
        label: `${xLabel} → ${yLabel}${relationLag ? `（滞后 ${relationLag} 回合）` : ""}`,
        x: relationX,
        y: relationY,
        lag: relationLag,
        note: "用户保存的可复用变量关系视图。"
      });
    });
  }

  function applyAnalysisView(view: SystemModel["analysis"]["views"][number]) {
    setRelationX(view.x);
    setRelationY(view.y);
    setRelationLag(view.lag);
    setAnalysisTab("relationship");
  }

  function addAttribute() {
    if (!draft) return;
    const existing = new Set(draft.definitions.attributes.map((item) => item.id));
    const id = nextIdentifier("attribute_", existing);
    mutateDraft((model) => {
      model.definitions.attributes.push({
        id,
        label: `新属性 ${model.definitions.attributes.length + 1}`,
        kind: "number",
        unit: "",
        defaultValue: 0,
        min: 0,
        max: 100,
        step: 1,
        description: ""
      });
    });
  }

  function addClass() {
    if (!draft) return;
    const existing = new Set(draft.definitions.classes.map((item) => item.id));
    const id = nextIdentifier("Class_", existing);
    mutateDraft((model) => {
      model.definitions.classes.push({ id, label: `新类 ${model.definitions.classes.length + 1}`, description: "", fields: [] });
    });
  }

  function addEnum() {
    if (!draft) return;
    const existing = new Set(draft.definitions.enums.map((item) => item.id));
    const id = nextIdentifier("enum_", existing);
    mutateDraft((model) => {
      model.definitions.enums.push({ id, label: `新枚举 ${model.definitions.enums.length + 1}`, values: [{ id: "value_1", label: "选项 1" }] });
    });
  }

  if (!draft) {
    return (
      <div className="wide-view systems-view room-workbench">
        <section className="panel systems-shell room-shell">
          <header className="systems-header">
            <div className="systems-title-block">
              <span className="systems-title-icon"><Calculator size={20} /></span>
              <div><small>SYSTEMS &amp; NUMBERS STUDIO</small><h2>把系统定义、数据结构、公式、流图和调参放在同一份模型里</h2></div>
            </div>
          </header>
          <div className="systems-empty">
            <div>
              <Sparkles size={22} />
              <h3>还没有可视化数值系统</h3>
              <p>先用一个真实模板看懂“类/属性/公式/资源流/调参/模拟证据”如何连成一体，或从空白结构开始。</p>
              <div>
                <button className="systems-primary" onClick={() => startNew("heat")}><FlaskConical size={15} />载入余烬热量模板</button>
                <button className="systems-secondary" onClick={() => startNew("blank")}><Plus size={15} />创建空白数值系统</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="wide-view systems-view room-workbench">
      <section className="panel systems-shell room-shell">
        <header className="systems-header">
          <div className="systems-title-block">
            <span className="systems-title-icon"><Calculator size={20} /></span>
            <div>
              <small>SYSTEMS &amp; NUMBERS STUDIO · r{revision}</small>
              <div className="systems-title-row">
                <select
                  aria-label="选择数值系统"
                  value={selectedNodeId ?? ""}
                  onChange={(event) => {
                    if (event.target.value === "__new_heat") startNew("heat");
                    else if (event.target.value === "__new_blank") startNew("blank");
                    else if (event.target.value) loadCandidate(event.target.value);
                  }}
                >
                  {creatingNew && <option value="">新建：{draft.name}</option>}
                  {candidates.map((item) => <option key={item.nodeId} value={item.nodeId}>{item.model.name}</option>)}
                  <option value="__new_heat">＋ 从热量模板新建</option>
                  <option value="__new_blank">＋ 创建空白系统</option>
                </select>
                <span className={`systems-dirty-badge ${dirty ? "dirty" : "saved"}`}>
                  {dirty ? "草稿未保存" : `已保存 · ${draftFingerprint}`}
                </span>
                {latestSystemEvidence && <span className="systems-evidence-badge"><ShieldCheck size={13} />模拟证据有效</span>}
              </div>
            </div>
          </div>
          <div className="systems-head-actions">
            <button className="systems-secondary" disabled={!dirty || working} onClick={() => void saveModel()}>
              <Save size={15} />{working ? "保存中…" : `保存到修订 r${baseRevision + 1}`}
            </button>
            <button className="systems-secondary" disabled={dirty || working || !selectedNodeId} onClick={() => void recordSimulationEvidence()}>
              <ShieldCheck size={15} />记录模拟证据
            </button>
          </div>
        </header>

        {message && <div className="systems-message"><Check size={15} /><span>{message}</span><button onClick={() => setMessage(null)} aria-label="关闭消息"><X size={14} /></button></div>}
        {hardErrors.length > 0 && (
          <div className="systems-hard-banner"><CircleAlert size={15} /><span>{hardErrors.length} 个硬错误阻止保存或证据记录：{hardErrors[0].message}</span></div>
        )}

        <div className="systems-body">
          <main className="systems-workspace">
            <div className="systems-runtime-bar">
              <div className="systems-run-controls">
                <button className="systems-run-button" onClick={runProjection} disabled={!report?.history.length}>
                  {playing ? <Pause size={16} /> : <Play size={16} />}{playing ? "暂停" : "运行"}
                </button>
                <button onClick={stepProjection} disabled={!report?.history.length} aria-label="单步执行"><SkipForward size={15} /></button>
                <button onClick={() => { setPlaying(false); setPlayhead(null); }} aria-label="回到最终状态"><RotateCcw size={15} /></button>
                <select aria-label="播放速度" value={speedMs} onChange={(event) => setSpeedMs(Number(event.target.value))}>
                  <option value={520}>慢速</option>
                  <option value={280}>标准</option>
                  <option value={120}>快速</option>
                </select>
              </div>
              <div className="systems-timeline">
                <span>T{snapshot?.tick ?? 0}</span>
                <input
                  aria-label="模拟回合"
                  type="range"
                  min={0}
                  max={Math.max(0, (report?.history.length ?? 1) - 1)}
                  value={Math.max(0, playhead ?? ((report?.history.length ?? 1) - 1))}
                  onChange={(event) => {
                    setPlaying(false);
                    setPlayhead(Number(event.target.value));
                  }}
                />
                <span>/ {report?.requestedTicks ?? 0} 回合</span>
              </div>
              <div className="systems-run-summary">
                <span><i className={hardErrors.length ? "bad" : "good"} />{hardErrors.length ? `${hardErrors.length} 个硬错误` : "模型可模拟"}</span>
                <span>{report?.diagnostics.length ?? 0} 条诊断</span>
              </div>
            </div>

            <div
              ref={graphRef}
              className={`systems-graph ${panning ? "panning" : ""}`}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
            >
              <div className="system-palette" aria-label="添加数值节点">
                {(Object.keys(NODE_META) as NodeKind[]).map((kind) => {
                  const meta = NODE_META[kind];
                  const Icon = meta.icon;
                  return <button key={kind} type="button" className={`tone-${meta.tone}`} onClick={() => addFlowNode(kind)}><Icon size={13} />{meta.label}</button>;
                })}
              </div>
              <div className="system-graph-controls">
                <button type="button" className={connectFrom ? "active" : ""} onClick={() => setConnectFrom((current) => (current ? null : selectedNode ?? draft.flow.nodes[0]?.id ?? null))}>
                  <ArrowRightLeft size={14} />{connectFrom ? "取消连线" : "连线"}
                </button>
                <button type="button" aria-label="缩小" onClick={() => setView((current) => ({ ...current, k: Math.max(0.5, current.k * 0.86) }))}>−</button>
                <span>{Math.round(view.k * 100)}%</span>
                <button type="button" aria-label="放大" onClick={() => setView((current) => ({ ...current, k: Math.min(1.7, current.k * 1.16) }))}>＋</button>
                <button type="button" onClick={fitGraph}>适应</button>
              </div>
              {connectFrom && (
                <div className="system-connect-hint">
                  <ArrowRightLeft size={14} />
                  从「{draft.flow.nodes.find((node) => node.id === connectFrom)?.label ?? connectFrom}」出发，点击目标节点完成连线
                  <button onClick={() => setConnectFrom(null)}>取消</button>
                </div>
              )}
              <div
                className="system-graph-stage"
                style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
              >
                <svg className="system-edge-layer" width="1000" height="620" viewBox="0 0 1000 620" aria-hidden="true">
                  <defs>
                    <marker id="system-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#748579" />
                    </marker>
                    <marker id="system-arrow-selected" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#ff8950" />
                    </marker>
                  </defs>
                  {draft.flow.edges.map((edge) => {
                    const from = draft.flow.nodes.find((node) => node.id === edge.from);
                    const to = draft.flow.nodes.find((node) => node.id === edge.to);
                    if (!from || !to) return null;
                    const d = edgePath(from, to);
                    const selected = selectedEdge === edge.id;
                    const midX = (from.x + to.x) / 2 + 82;
                    const midY = (from.y + to.y) / 2 + 43;
                    return (
                      <g key={edge.id}>
                        <path d={d} className={`system-edge ${selected ? "selected" : ""}`} markerEnd={`url(#${selected ? "system-arrow-selected" : "system-arrow"})`} />
                        <path
                          d={d}
                          className="system-edge-hit"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedEdge(edge.id);
                            setSelectedNode(null);
                            setInspectorTab("node");
                          }}
                        />
                        {edge.label && <text x={midX} y={midY - 6} textAnchor="middle" className={`system-edge-label ${selected ? "selected" : ""}`}>{edge.label}</text>}
                      </g>
                    );
                  })}
                </svg>
                {draft.flow.nodes.map((node) => {
                  const meta = NODE_META[node.kind];
                  const Icon = meta.icon;
                  const nodeDiagnostics = diagnostics.filter((item) => item.nodeId === node.id);
                  const selected = selectedNode === node.id;
                  return (
                    <div
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      className={`system-node tone-${meta.tone} ${selected ? "selected" : ""} ${connectFrom ? "connectable" : ""} ${connectFrom === node.id ? "connect-source" : ""}`}
                      style={{ left: node.x, top: node.y, width: 164, height: 86 }}
                      onPointerDown={(event) => beginNodeDrag(event, node)}
                      onClick={() => handleNodeActivate(node.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          handleNodeActivate(node.id);
                        }
                      }}
                    >
                      <span className="system-node-head">
                        <span><Icon size={13} />{meta.label}</span>
                        <GripVertical size={13} />
                      </span>
                      <strong>{node.label}</strong>
                      <span className="system-node-foot">
                        <small>{node.resource}</small>
                        <b>{formatValue(snapshotValue(snapshot, node))} <i>{node.unit}</i></b>
                      </span>
                      {nodeDiagnostics.length > 0 && <em className={nodeDiagnostics.some((item) => item.severity === "hard") ? "hard" : "warning"}>{nodeDiagnostics.length}</em>}
                    </div>
                  );
                })}
              </div>
              <div className="system-graph-legend">
                <span><i className="source" />来源</span><span><i className="pool" />池</span><span><i className="converter" />转换</span><span><i className="gate" />门</span><span><i className="sink" />统计</span>
              </div>
            </div>

            <section className="systems-analysis">
              <div className="systems-analysis-tabs" role="tablist" aria-label="数值分析">
                <button role="tab" aria-selected={analysisTab === "trend"} className={analysisTab === "trend" ? "active" : ""} onClick={() => setAnalysisTab("trend")}><TrendingUp size={14} />运行趋势</button>
                <button role="tab" aria-selected={analysisTab === "relationship"} className={analysisTab === "relationship" ? "active" : ""} onClick={() => setAnalysisTab("relationship")}><Activity size={14} />变量关系</button>
                <button role="tab" aria-selected={analysisTab === "sensitivity"} className={analysisTab === "sensitivity" ? "active" : ""} onClick={() => setAnalysisTab("sensitivity")}><BarChart3 size={14} />参数敏感性</button>
                <button role="tab" aria-selected={analysisTab === "diagnostics"} className={analysisTab === "diagnostics" ? "active" : ""} onClick={() => setAnalysisTab("diagnostics")}><CircleAlert size={14} />诊断 {diagnostics.length ? `· ${diagnostics.length}` : ""}</button>
                <div className="systems-kpis">
                  {draft.flow.nodes.filter((node) => node.kind === "sink" || node.kind === "register").slice(0, 3).map((node) => (
                    <span key={node.id}><small>{node.label}</small><b>{formatValue(snapshotValue(snapshot, node))}</b></span>
                  ))}
                </div>
              </div>
              {analysisTab === "trend" && (
                <div className="systems-analysis-panel">
                  <div className="system-series-picker">
                    {seriesOptions.map((option) => {
                      const index = chartSeries.indexOf(option.id);
                      return (
                        <button
                          key={option.id}
                          type="button"
                          className={index >= 0 ? "active" : ""}
                          onClick={() => setChartSeries((current) => (current.includes(option.id) ? current.filter((id) => id !== option.id) : [...current, option.id].slice(-5)))}
                        >
                          <i style={{ background: index >= 0 ? SERIES_COLORS[index % SERIES_COLORS.length] : "#4c584f" }} />{option.label}
                        </button>
                      );
                    })}
                  </div>
                  {report && report.history.length ? <TrendChart report={report} seriesIds={chartSeries} playhead={playhead} /> : <div className="systems-analysis-empty">修正模型后显示趋势。</div>}
                </div>
              )}
              {analysisTab === "relationship" && (
                <div className="systems-analysis-panel systems-relationship-panel">
                  <div className="system-relation-controls">
                    <label>X 变量
                      <select aria-label="关系分析 X 变量" value={relationX} onChange={(event) => setRelationX(event.target.value)}>
                        {metricOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </label>
                    <span>→</span>
                    <label>Y 变量
                      <select aria-label="关系分析 Y 变量" value={relationY} onChange={(event) => setRelationY(event.target.value)}>
                        {metricOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </label>
                    <label>滞后
                      <input aria-label="关系分析滞后" type="number" min={0} max={24} value={relationLag} onChange={(event) => setRelationLag(Math.max(0, Math.min(24, Number(event.target.value))))} />
                    </label>
                    <button onClick={saveRelationshipView}><Save size={13} />保存视图</button>
                  </div>
                  <div className="system-relation-body">
                    {relationship && relationship.points.length >= 2 ? (
                      <svg viewBox="0 0 420 126" role="img" aria-label="X 与 Y 变量关系散点图">
                        {(() => {
                          const points = relationship.points;
                          const minX = Math.min(...points.map((point) => point.x));
                          const maxX = Math.max(...points.map((point) => point.x));
                          const minY = Math.min(...points.map((point) => point.y));
                          const maxY = Math.max(...points.map((point) => point.y));
                          const px = (value: number) => 28 + ((value - minX) / Math.max(1e-9, maxX - minX)) * 360;
                          const py = (value: number) => 108 - ((value - minY) / Math.max(1e-9, maxY - minY)) * 88;
                          const regression =
                            relationship.slope !== null && relationship.intercept !== null
                              ? { x1: px(minX), y1: py(relationship.intercept + relationship.slope * minX), x2: px(maxX), y2: py(relationship.intercept + relationship.slope * maxX) }
                              : null;
                          return (
                            <>
                              <line x1="28" y1="108" x2="388" y2="108" className="system-chart-grid" />
                              <line x1="28" y1="20" x2="28" y2="108" className="system-chart-grid" />
                              {regression && <line x1={regression.x1} y1={regression.y1} x2={regression.x2} y2={regression.y2} className="system-regression-line" />}
                              {points.map((point) => <circle key={point.tick} cx={px(point.x)} cy={py(point.y)} r="3.3" className="system-scatter-point"><title>T{point.tick}: X={formatValue(point.x)}, Y={formatValue(point.y)}</title></circle>)}
                              <text x="28" y="122" className="system-chart-label">{formatValue(minX)}</text>
                              <text x="388" y="122" textAnchor="end" className="system-chart-label">{formatValue(maxX)}</text>
                              <text x="22" y="24" textAnchor="end" className="system-chart-label">{formatValue(maxY)}</text>
                              <text x="22" y="108" textAnchor="end" className="system-chart-label">{formatValue(minY)}</text>
                            </>
                          );
                        })()}
                      </svg>
                    ) : <div className="systems-analysis-empty">至少需要两个回合数据点。</div>}
                    <div className="system-relation-stats">
                      <span><small>Pearson r</small><b>{relationship?.pearson === null || relationship?.pearson === undefined ? "—" : relationship.pearson.toFixed(3)}</b></span>
                      <span><small>R²</small><b>{relationship?.rSquared === null || relationship?.rSquared === undefined ? "—" : relationship.rSquared.toFixed(3)}</b></span>
                      <span><small>斜率</small><b>{relationship?.slope === null || relationship?.slope === undefined ? "—" : relationship.slope.toFixed(3)}</b></span>
                      <span><small>样本</small><b>{relationship?.points.length ?? 0}</b></span>
                      <p>{relationship?.note ?? "选择两个变量后分析关系。"}</p>
                    </div>
                  </div>
                  <div className="system-saved-views">
                    <small>保存的视图</small>
                    {draft.analysis.views.length ? draft.analysis.views.map((view) => (
                      <div key={view.id} className="system-saved-view-card">
                        <button type="button" className="system-view-apply" onClick={() => applyAnalysisView(view)} title={view.note || view.label}>{view.label}</button>
                        <details className="system-view-edit">
                          <summary aria-label={`编辑保存视图 ${view.label}`}>编辑</summary>
                          <div className="system-view-fields">
                            <label>名称<input aria-label={`保存视图名称 ${view.id}`} value={view.label} onChange={(event) => updateAnalysisView(view.id, { label: event.target.value })} /></label>
                            <label>滞后<input aria-label={`保存视图滞后 ${view.id}`} type="number" min={0} max={24} value={view.lag} onChange={(event) => updateAnalysisView(view.id, { lag: Math.max(0, Math.min(24, Math.round(Number(event.target.value) || 0))) })} /></label>
                            <label>备注<input aria-label={`保存视图备注 ${view.id}`} value={view.note} onChange={(event) => updateAnalysisView(view.id, { note: event.target.value })} /></label>
                          </div>
                        </details>
                        <button type="button" className="system-view-delete" aria-label={`删除视图 ${view.id}`} onClick={() => removeAnalysisView(view.id)}><X size={12} /></button>
                      </div>
                    )) : <span>还没有保存的关系视图</span>}
                  </div>
                  <details className="system-dimension-builder">
                    <summary><Plus size={13} />自定义分析维度 · {draft.analysis.dimensions.length}</summary>
                    <div className="system-dimension-list">
                      {draft.analysis.dimensions.map((dimension) => (
                        <article key={dimension.id} className="system-dimension-card">
                          <div className="system-dimension-head">
                            <b>{dimension.label || dimension.id}</b>
                            <code>{dimension.id}</code>
                            <button type="button" onClick={() => removeAnalysisDimension(dimension.id)} aria-label={`删除分析维度 ${dimension.label}`}><X size={12} /></button>
                          </div>
                          <div className="system-dimension-edit">
                            <label>名称<input aria-label={`分析维度名称 ${dimension.id}`} value={dimension.label} onChange={(event) => updateAnalysisDimension(dimension.id, { label: event.target.value })} /></label>
                            <label>单位<input aria-label={`分析维度单位 ${dimension.id}`} value={dimension.unit} onChange={(event) => updateAnalysisDimension(dimension.id, { unit: event.target.value })} /></label>
                            <label className="system-dimension-expression">公式<input aria-label={`分析维度公式 ${dimension.id}`} value={dimension.expression} onChange={(event) => updateAnalysisDimension(dimension.id, { expression: event.target.value })} /></label>
                            <label className="system-dimension-note">说明<input aria-label={`分析维度说明 ${dimension.id}`} value={dimension.description} onChange={(event) => updateAnalysisDimension(dimension.id, { description: event.target.value })} /></label>
                          </div>
                        </article>
                      ))}
                    </div>
                    <div className="system-dimension-form">
                      <input aria-label="新分析维度名称" value={dimensionLabel} onChange={(event) => setDimensionLabel(event.target.value)} placeholder="维度名称，例如 单回合爆发收益" />
                      <input aria-label="新分析维度单位" value={dimensionUnit} onChange={(event) => setDimensionUnit(event.target.value)} placeholder="单位" />
                      <input aria-label="新分析维度公式" value={dimensionExpression} onChange={(event) => setDimensionExpression(event.target.value)} placeholder="公式，例如 sink_burst / max(1, source_heat)" />
                      <button disabled={!dimensionExpression.trim()} onClick={addAnalysisDimension}><Plus size={13} />添加派生维度</button>
                    </div>
                    <p>可引用：{metricOptions.slice(0, 8).map((item) => item.id.replace("dimension:", "")).join("、")}… 和参数/属性；自动随每次模拟重算。</p>
                  </details>
                </div>
              )}
              {analysisTab === "sensitivity" && (
                <div className="systems-analysis-panel">
                  <div className="system-sensitivity-head">
                    <label>扫描参数
                      <select value={sensitivityParam} onChange={(event) => setSensitivityParam(event.target.value)}>
                        {draft.parameters.map((parameter) => <option key={parameter.id} value={parameter.id}>{parameter.label}</option>)}
                      </select>
                    </label>
                    <label>指标
                      <select aria-label="敏感性指标" value={sensitivityMetric} onChange={(event) => setSensitivityMetric(event.target.value)}>
                        {metricOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                      </select>
                    </label>
                  </div>
                  {sensitivity.length ? (
                    <div className="system-sensitivity-grid">
                      <svg viewBox="0 0 420 132" role="img" aria-label="参数敏感性曲线">
                        {(() => {
                          const max = Math.max(1, ...sensitivity.map((item) => item.metricValue));
                          const min = Math.min(0, ...sensitivity.map((item) => item.metricValue));
                          const points = sensitivity.map((item, index) => {
                            const x = 18 + (index / Math.max(1, sensitivity.length - 1)) * 384;
                            const y = 112 - ((item.metricValue - min) / Math.max(1e-9, max - min)) * 90;
                            return `${x},${y}`;
                          }).join(" ");
                          return <><line x1="18" x2="402" y1="112" y2="112" className="system-chart-grid" /><polyline points={points} fill="none" stroke="#69c6e8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></>;
                        })()}
                      </svg>
                      <div className="system-sensitivity-table">
                        {sensitivity.map((point) => <span key={point.parameterValue}><small>{point.parameterValue}</small><b>{formatValue(point.metricValue)}</b></span>)}
                      </div>
                    </div>
                  ) : <div className="systems-analysis-empty">选择可运行参数后显示敏感性。</div>}
                </div>
              )}
              {analysisTab === "diagnostics" && (
                <div className="systems-analysis-panel systems-diagnostics">
                  {diagnostics.length ? diagnostics.map((item) => (
                    <article key={`${item.code}-${item.nodeId ?? "model"}`} className={item.severity}>
                      <span>{item.severity}</span>
                      <div><strong>{item.title}</strong><p>{item.message}</p></div>
                    </article>
                  )) : <div className="systems-analysis-empty"><Check size={15} />没有发现结构、引用或数值退化问题。</div>}
                </div>
              )}
            </section>
          </main>

          <aside className="systems-inspector">
            <div className="systems-inspector-tabs" role="tablist" aria-label="系统模型属性">
              <button role="tab" aria-selected={inspectorTab === "model"} className={inspectorTab === "model" ? "active" : ""} onClick={() => setInspectorTab("model")}><Calculator size={14} />模型</button>
              <button role="tab" aria-selected={inspectorTab === "node"} className={inspectorTab === "node" ? "active" : ""} onClick={() => setInspectorTab("node")}><SlidersHorizontal size={14} />节点</button>
              <button role="tab" aria-selected={inspectorTab === "parameters"} className={inspectorTab === "parameters" ? "active" : ""} onClick={() => setInspectorTab("parameters")}><SlidersHorizontal size={14} />调参</button>
              <button role="tab" aria-selected={inspectorTab === "definitions"} className={inspectorTab === "definitions" ? "active" : ""} onClick={() => setInspectorTab("definitions")}><Database size={14} />定义</button>
            </div>

            {inspectorTab === "model" && (
              <div className="systems-inspector-body">
                <div className="systems-inspector-heading"><small>MODEL SETTINGS</small><strong>{draft.name}</strong><code>{draft.engineVersion}</code></div>
                <label>模型名称<input value={draft.name} onChange={(event) => mutateDraft((model) => { model.name = event.target.value; })} /></label>
                <label>说明<textarea rows={3} value={draft.description} onChange={(event) => mutateDraft((model) => { model.description = event.target.value; })} /></label>
                <div className="systems-field-grid">
                  <label>模拟总回合<input type="number" min={1} max={2000} value={draft.simulation.ticks} onChange={(event) => mutateDraft((model) => { model.simulation.ticks = Math.max(1, Math.min(2000, Number(event.target.value))); })} /></label>
                  <label>随机种子<input type="number" value={draft.simulation.seed} onChange={(event) => mutateDraft((model) => { model.simulation.seed = Math.round(Number(event.target.value)); })} /></label>
                </div>
                <label>模拟备注<textarea rows={3} value={draft.simulation.note} onChange={(event) => mutateDraft((model) => { model.simulation.note = event.target.value; })} /></label>
                <div className="systems-readonly-facts">
                  <span><b>Schema</b>{draft.schemaVersion}</span>
                  <span><b>Engine</b>{draft.engineVersion}</span>
                  <span><b>语义摘要</b>{draftFingerprint}</span>
                </div>
                <p className="systems-model-help">模型定义、公式、参数和流图共用一个 Schema。保存时会作为一次普通 DesignPatch 进入主线；布局和分析视图不会改变运行时语义摘要。</p>
              </div>
            )}

            {inspectorTab === "node" && (
              <div className="systems-inspector-body">
                {activeEdge ? (
                  <>
                    <div className="systems-inspector-heading"><small>FLOW EDGE</small><strong>{draft.flow.nodes.find((node) => node.id === activeEdge.from)?.label} → {draft.flow.nodes.find((node) => node.id === activeEdge.to)?.label}</strong></div>
                    <label>连线标签<input value={activeEdge.label} onChange={(event) => mutateDraft((model) => { const edge = model.flow.edges.find((item) => item.id === activeEdge.id); if (edge) edge.label = event.target.value; })} /></label>
                    <div className="systems-field-grid">
                      <label>权重<input type="number" min={0} step={0.1} value={activeEdge.weight} onChange={(event) => mutateDraft((model) => { const edge = model.flow.edges.find((item) => item.id === activeEdge.id); if (edge) edge.weight = Number(event.target.value); })} /></label>
                      <label>增益<input type="number" min={0} step={0.1} value={activeEdge.gain} onChange={(event) => mutateDraft((model) => { const edge = model.flow.edges.find((item) => item.id === activeEdge.id); if (edge) edge.gain = Number(event.target.value); })} /></label>
                    </div>
                    <label>动态倍率公式<input value={activeEdge.formula ?? ""} placeholder="留空则使用固定增益" onChange={(event) => mutateDraft((model) => { const edge = model.flow.edges.find((item) => item.id === activeEdge.id); if (edge) edge.formula = event.target.value || undefined; })} /></label>
                    <button className="systems-danger-button" onClick={deleteSelectedEdge}><Trash2 size={14} />删除连线</button>
                  </>
                ) : activeNode ? (
                  <>
                    <div className="systems-inspector-heading"><small>{NODE_META[activeNode.kind].label.toUpperCase()}</small><strong>{activeNode.label}</strong><code>{activeNode.id}</code></div>
                    <div className="systems-id-editor">
                      <label>节点 ID（可改名并自动迁移引用）<input value={nodeIdDraft} onChange={(event) => setNodeIdDraft(event.target.value)} /></label>
                      <button disabled={nodeIdDraft.trim() === activeNode.id} onClick={renameSelectedNode}>应用</button>
                    </div>
                    <label>名称<input value={activeNode.label} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.label = event.target.value; })} /></label>
                    <div className="systems-field-grid">
                      <label>节点类型<select value={activeNode.kind} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.kind = event.target.value as NodeKind; })}>{(Object.keys(NODE_META) as NodeKind[]).map((kind) => <option key={kind} value={kind}>{NODE_META[kind].label}</option>)}</select></label>
                      <label>资源/维度<input value={activeNode.resource} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.resource = event.target.value; })} /></label>
                    </div>
                    <label>说明<textarea rows={2} value={activeNode.description} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.description = event.target.value; })} /></label>
                    {(activeNode.kind === "source" || activeNode.kind === "register" || activeNode.kind === "converter") && (
                      <label>核心公式<input value={activeNode.formula ?? ""} placeholder={activeNode.kind === "source" ? "例如 inputRate" : "例如 (sink_base + sink_burst) / t"} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.formula = event.target.value || undefined; })} /></label>
                    )}
                    {activeNode.kind === "pool" && (
                      <>
                        <label>释放公式（留空则只存储）<textarea rows={2} value={activeNode.emitFormula ?? ""} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.emitFormula = event.target.value || undefined; })} /></label>
                        <div className="systems-field-grid">
                          <label>初始值<input type="number" value={activeNode.initial} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.initial = Number(event.target.value); })} /></label>
                          <label>容量公式<input value={activeNode.capacityFormula ?? ""} placeholder="留空用固定容量" onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.capacityFormula = event.target.value || undefined; })} /></label>
                        </div>
                        {!activeNode.capacityFormula && <label>固定容量<input type="number" min={0} value={activeNode.capacity ?? 100} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.capacity = Number(event.target.value); })} /></label>}
                      </>
                    )}
                    {activeNode.kind === "gate" && <label>通过条件<input value={activeNode.condition ?? ""} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.condition = event.target.value || undefined; })} /></label>}
                    {activeNode.kind === "converter" && (
                      <>
                        <div className="systems-field-grid">
                          <label>输入资源<input value={activeNode.inputResource ?? ""} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.inputResource = event.target.value || undefined; })} /></label>
                          <label>输出资源<input value={activeNode.outputResource ?? ""} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.outputResource = event.target.value || undefined; })} /></label>
                        </div>
                        <div className="systems-field-grid">
                          <label>固定比率<input type="number" step={0.05} value={activeNode.ratio} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.ratio = Number(event.target.value); })} /></label>
                          <label>比率公式<input value={activeNode.ratioFormula ?? ""} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.ratioFormula = event.target.value || undefined; })} /></label>
                        </div>
                      </>
                    )}
                    {activeNode.kind === "delay" && <label>延迟回合<input type="number" min={0} max={100} value={activeNode.delayTicks} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.delayTicks = Number(event.target.value); })} /></label>}
                    <div className="systems-field-grid">
                      <label>默认值<input type="number" step={0.1} value={activeNode.value} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.value = Number(event.target.value); })} /></label>
                      <label>单位<input value={activeNode.unit} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.unit = event.target.value; })} /></label>
                    </div>
                    <label>节点颜色<input type="color" value={activeNode.color ?? "#68756b"} onChange={(event) => mutateDraft((model) => { const node = model.flow.nodes.find((item) => item.id === activeNode.id); if (node) node.color = event.target.value; })} /></label>
                    <button className="systems-danger-button" onClick={deleteSelectedNode}><Trash2 size={14} />删除节点</button>
                  </>
                ) : (
                  <div className="systems-inspector-empty"><GripVertical size={17} /><strong>选择一个节点或连线</strong><p>拖动节点布局；点击“连线”后再点两个节点即可建立有向流。</p></div>
                )}
              </div>
            )}

            {inspectorTab === "parameters" && (
              <div className="systems-inspector-body">
                <div className="systems-inspector-heading"><small>TUNING PARAMETERS</small><strong>调参只改数值，不改结构</strong><button onClick={addParameter}><Plus size={13} />新增</button></div>
                {draft.parameters.map((parameter) => (
                  <article className="systems-parameter-card" key={parameter.id}>
                    <div><strong>{parameter.label}</strong><code>{parameter.id}</code><button onClick={() => removeParameter(parameter.id)} aria-label={`删除参数 ${parameter.label}`}><X size={13} /></button></div>
                    <div className="systems-field-grid">
                      <label>显示名<input value={parameter.label} onChange={(event) => updateParameter(parameter.id, { label: event.target.value })} /></label>
                      <label>单位<input value={parameter.unit} onChange={(event) => updateParameter(parameter.id, { unit: event.target.value })} /></label>
                    </div>
                    <label>数值
                      <input
                        type="number"
                        min={parameter.min}
                        max={parameter.max}
                        step={parameter.step}
                        value={parameter.value}
                        onChange={(event) => updateParameter(parameter.id, { value: Math.max(parameter.min, Math.min(parameter.max, Number(event.target.value))) })}
                      />
                      <span>{parameter.unit}</span>
                    </label>
                    <input
                      aria-label={`${parameter.label}滑块`}
                      type="range"
                      min={parameter.min}
                      max={parameter.max}
                      step={parameter.step}
                      value={parameter.value}
                      onChange={(event) => updateParameter(parameter.id, { value: Number(event.target.value) })}
                    />
                    <div className="systems-range-fields">
                      <label>最小<input type="number" value={parameter.min} onChange={(event) => updateParameter(parameter.id, { min: Number(event.target.value) })} /></label>
                      <label>最大<input type="number" value={parameter.max} onChange={(event) => updateParameter(parameter.id, { max: Number(event.target.value) })} /></label>
                      <label>步进<input type="number" min={0.01} value={parameter.step} onChange={(event) => updateParameter(parameter.id, { step: Math.max(0.01, Number(event.target.value)) })} /></label>
                    </div>
                    <label>绑定属性
                      <select value={parameter.attributeId ?? ""} onChange={(event) => updateParameter(parameter.id, { attributeId: event.target.value || undefined })}>
                        <option value="">不绑定</option>
                        {draft.definitions.attributes.map((attribute) => <option key={attribute.id} value={attribute.id}>{attribute.label}</option>)}
                      </select>
                    </label>
                    <label>说明<input value={parameter.description} onChange={(event) => updateParameter(parameter.id, { description: event.target.value })} placeholder="这个参数影响什么决策或体验" /></label>
                  </article>
                ))}
              </div>
            )}

            {inspectorTab === "definitions" && (
              <div className="systems-inspector-body">
                <div className="systems-inspector-heading"><small>DATA DEFINITIONS</small><strong>类、属性与枚举</strong></div>
                <section className="systems-definition-section">
                  <header><strong>属性</strong><button onClick={addAttribute}><Plus size={13} />新增</button></header>
                  {draft.definitions.attributes.map((attribute) => (
                    <details key={attribute.id} className="systems-definition-item">
                      <summary><span><b>{attribute.label}</b><small>{attribute.id} · {attribute.kind}</small></span><em>{String(attribute.defaultValue ?? "—")}</em></summary>
                      <div>
                        <div className="systems-id-row"><code>{attribute.id}</code><button type="button" className="systems-mini-danger" onClick={() => removeAttribute(attribute.id)}>删除属性</button></div>
                        <label>显示名<input value={attribute.label} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.label = event.target.value; })} /></label>
                        <div className="systems-field-grid">
                          <label>类型<select value={attribute.kind} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.kind = event.target.value as typeof attribute.kind; })}>{["number", "integer", "boolean", "enum", "formula"].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
                          <label>单位<input value={attribute.unit} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.unit = event.target.value; })} /></label>
                        </div>
                        {attribute.kind === "number" || attribute.kind === "integer" ? (
                          <div className="systems-range-fields four">
                            <label>默认<input type="number" value={Number(attribute.defaultValue ?? 0)} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.defaultValue = Number(event.target.value); })} /></label>
                            <label>最小<input type="number" value={attribute.min ?? 0} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.min = Number(event.target.value); })} /></label>
                            <label>最大<input type="number" value={attribute.max ?? 100} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.max = Number(event.target.value); })} /></label>
                            <label>步进<input type="number" min={0.001} value={attribute.step ?? 1} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.step = Math.max(0.001, Number(event.target.value)); })} /></label>
                          </div>
                        ) : attribute.kind === "boolean" ? (
                          <label className="systems-inline-check"><input type="checkbox" checked={Boolean(attribute.defaultValue)} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.defaultValue = event.target.checked; })} />默认开启</label>
                        ) : attribute.kind === "enum" ? (
                          <div className="systems-field-grid">
                            <label>枚举类型<select value={attribute.enumId ?? ""} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.enumId = event.target.value || undefined; })}><option value="">未绑定</option>{draft.definitions.enums.map((enumItem) => <option key={enumItem.id} value={enumItem.id}>{enumItem.label}</option>)}</select></label>
                            <label>默认项<select value={String(attribute.defaultValue ?? "")} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.defaultValue = event.target.value; })}><option value="">无</option>{draft.definitions.enums.find((enumItem) => enumItem.id === attribute.enumId)?.values.map((value) => <option key={value.id} value={value.id}>{value.label}</option>)}</select></label>
                          </div>
                        ) : attribute.kind === "formula" ? (
                          <label>派生公式<input value={attribute.formula ?? ""} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.formula = event.target.value || undefined; })} /></label>
                        ) : null}
                        <label>说明<input value={attribute.description} onChange={(event) => mutateDraft((model) => { const item = model.definitions.attributes.find((entry) => entry.id === attribute.id); if (item) item.description = event.target.value; })} /></label>
                      </div>
                    </details>
                  ))}
                </section>
                <section className="systems-definition-section">
                  <header><strong>类</strong><button onClick={addClass}><Plus size={13} />新增</button></header>
                  {draft.definitions.classes.map((systemClass) => (
                    <article key={systemClass.id} className="systems-class-card">
                      <div><strong>{systemClass.label}</strong><code>{systemClass.id}</code><button type="button" className="systems-mini-danger" onClick={() => removeClass(systemClass.id)}>删除类</button></div>
                      <label>类名<input value={systemClass.label} onChange={(event) => mutateDraft((model) => { const item = model.definitions.classes.find((entry) => entry.id === systemClass.id); if (item) item.label = event.target.value; })} /></label>
                      <label>说明<input value={systemClass.description} onChange={(event) => mutateDraft((model) => { const item = model.definitions.classes.find((entry) => entry.id === systemClass.id); if (item) item.description = event.target.value; })} /></label>
                      <div className="systems-class-fields">
                        {systemClass.fields.map((field) => {
                          const attribute = draft.definitions.attributes.find((item) => item.id === field.attributeId);
                          const updateField = (value: unknown) =>
                            mutateDraft((model) => {
                              const item = model.definitions.classes.find((entry) => entry.id === systemClass.id);
                              const target = item?.fields.find((entry) => entry.attributeId === field.attributeId);
                              if (target) target.value = value as string | number | boolean;
                            });
                          return (
                            <span key={field.attributeId}>
                              <b>{attribute?.label ?? field.attributeId}</b>
                              {attribute?.kind === "boolean" ? (
                                <input type="checkbox" checked={Boolean(field.value ?? attribute.defaultValue)} onChange={(event) => updateField(event.target.checked)} />
                              ) : attribute?.kind === "enum" ? (
                                <select value={String(field.value ?? attribute.defaultValue ?? "")} onChange={(event) => updateField(event.target.value)}>
                                  {draft.definitions.enums.find((enumItem) => enumItem.id === attribute.enumId)?.values.map((value) => <option key={value.id} value={value.id}>{value.label}</option>)}
                                </select>
                              ) : (
                                <input
                                  type={attribute && ["number", "integer"].includes(attribute.kind) ? "number" : "text"}
                                  value={String(field.value ?? attribute?.defaultValue ?? "")}
                                  onChange={(event) => updateField(attribute && ["number", "integer"].includes(attribute.kind) ? Number(event.target.value) : event.target.value)}
                                />
                              )}
                              <button aria-label={`移除字段 ${attribute?.label ?? field.attributeId}`} onClick={() => mutateDraft((model) => { const item = model.definitions.classes.find((entry) => entry.id === systemClass.id); if (item) item.fields = item.fields.filter((entry) => entry.attributeId !== field.attributeId); })}><X size={12} /></button>
                            </span>
                          );
                        })}
                      </div>
                      <select
                        value=""
                        onChange={(event) => {
                          const attributeId = event.target.value;
                          if (!attributeId) return;
                          mutateDraft((model) => {
                            const item = model.definitions.classes.find((entry) => entry.id === systemClass.id);
                            if (item && !item.fields.some((field) => field.attributeId === attributeId)) item.fields.push({ attributeId });
                          });
                        }}
                      >
                        <option value="">＋ 添加字段</option>
                        {draft.definitions.attributes.filter((item) => !systemClass.fields.some((field) => field.attributeId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </article>
                  ))}
                </section>
                <section className="systems-definition-section">
                  <header><strong>枚举</strong><button onClick={addEnum}><Plus size={13} />新增</button></header>
                  {draft.definitions.enums.map((enumItem) => (
                    <article key={enumItem.id} className="systems-enum-card">
                      <div><strong>{enumItem.label}</strong><code>{enumItem.id}</code><button type="button" className="systems-mini-danger" onClick={() => removeEnum(enumItem.id)}>删除枚举</button></div>
                      <label>枚举名<input value={enumItem.label} onChange={(event) => mutateDraft((model) => { const item = model.definitions.enums.find((entry) => entry.id === enumItem.id); if (item) item.label = event.target.value; })} /></label>
                      <div className="systems-enum-values">
                        {enumItem.values.map((value) => (
                          <span key={value.id}>
                            <input value={value.label} onChange={(event) => mutateDraft((model) => { const item = model.definitions.enums.find((entry) => entry.id === enumItem.id)?.values.find((entry) => entry.id === value.id); if (item) item.label = event.target.value; })} />
                            <small>{value.id}</small>
                            <button aria-label={`删除枚举项 ${value.label}`} disabled={enumItem.values.length <= 1} onClick={() => mutateDraft((model) => { const item = model.definitions.enums.find((entry) => entry.id === enumItem.id); if (item) item.values = item.values.filter((entry) => entry.id !== value.id); })}><X size={12} /></button>
                          </span>
                        ))}
                        <button type="button" className="systems-add-inline" onClick={() => mutateDraft((model) => { const item = model.definitions.enums.find((entry) => entry.id === enumItem.id); if (!item) return; const ids = new Set(item.values.map((value) => value.id)); const id = nextIdentifier("value_", ids); item.values.push({ id, label: `选项 ${item.values.length + 1}` }); })}><Plus size={12} />新增枚举项</button>
                      </div>
                    </article>
                  ))}
                </section>
                <section className="systems-definition-section systems-compile-contract">
                  <header><strong>Godot 运行时契约</strong><code>{compiledContract?.modelFingerprint ?? "等待模型有效"}</code></header>
                  {compiledContract ? (
                    <>
                      <ul>{compiledContract.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                      <div className="systems-compiled-files">
                        {compiledContract.files.map((file, index) => (
                          <button key={file.path} className={compiledFileIndex === index ? "active" : ""} onClick={() => setCompiledFileIndex(index)}>{file.language === "json" ? "model_manifest.json" : "runtime_contract.gd"}</button>
                        ))}
                      </div>
                      <code className="systems-compiled-path">{compiledContract.files[compiledFileIndex]?.path}</code>
                      <pre>{compiledContract.files[compiledFileIndex]?.content}</pre>
                    </>
                  ) : <p>修复硬错误后会生成参数边界、数据结构与运行时清单。</p>}
                </section>
              </div>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}
