import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Boxes,
  CircleAlert,
  Crosshair,
  FileCheck2,
  FlaskConical,
  GitBranch,
  Layers3,
  Maximize2,
  Minimize2,
  Network,
  PanelRightOpen,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import {
  buildImpactModel,
  buildProjectionGraph,
  evidenceKindLabel,
  findRelationLabels,
  statusLabel,
  typeLabel,
  type ImpactMapState,
  type ImpactPatch,
  type ImpactProjection,
  type ImpactReport,
  type ImpactScope,
  type MapNodeView,
  type PositionedNode,
  type ProjectionGraph
} from "./impact-map-model";

type Props = {
  state: ImpactMapState;
  proposal: ImpactPatch | null;
  report: ImpactReport | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  onOpenInspector: () => void;
  onOpenView: (view: "evidence" | "slice" | "production" | "beta" | "release" | "online") => void;
};

type ViewTransform = { x: number; y: number; k: number };

const PROJECTION_META: Array<{
  id: ImpactProjection;
  label: string;
  code: string;
  icon: typeof Sparkles;
}> = [
  { id: "experience", label: "玩家体验", code: "EXPERIENCE", icon: Sparkles },
  { id: "systems", label: "系统关系", code: "SYSTEMS", icon: Network },
  { id: "production", label: "制作进度", code: "PRODUCTION", icon: Activity },
  { id: "evidence", label: "证据门禁", code: "EVIDENCE", icon: FileCheck2 }
];

const ACTION_LABELS: Record<string, string> = {
  evidence: "打开证据与门禁",
  slice: "打开 Slice Room",
  production: "打开 Production Room",
  beta: "打开 Beta & RC",
  release: "打开 Release Room",
  online: "打开 Online Room"
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function nodeIcon(node: Pick<MapNodeView, "source" | "type">): typeof Sparkles {
  if (node.source === "anchor") return Sparkles;
  if (node.source === "stage") return Activity;
  if (node.source === "gate") return ShieldCheck;
  if (node.source === "evidence") return FileCheck2;
  const icons: Record<string, typeof Sparkles> = {
    charter: BookOpen,
    promise: Sparkles,
    pillar: Layers3,
    loop: RotateCcw,
    mechanic: Crosshair,
    system: Network,
    constraint: ShieldCheck,
    assumption: CircleAlert,
    experiment: FlaskConical,
    evidence: FileCheck2,
    decision: GitBranch,
    artifact: Boxes
  };
  return icons[node.type] ?? Boxes;
}

function edgePath(from: PositionedNode, to: PositionedNode): string {
  const ax = from.x + from.width / 2;
  const ay = from.y + from.height / 2;
  const bx = to.x + to.width / 2;
  const by = to.y + to.height / 2;
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return `M ${ax} ${ay} C ${ax + dx * 0.46} ${ay}, ${bx - dx * 0.46} ${by}, ${bx} ${by}`;
  }
  return `M ${ax} ${ay} C ${ax} ${ay + dy * 0.46}, ${bx} ${by - dy * 0.46}, ${bx} ${by}`;
}

function changeLabel(node: MapNodeView): string | null {
  if (node.change === "added") return "新增";
  if (node.change === "updated") return "修改";
  if (node.change === "removed") return "移除";
  if (node.source === "evidence" && node.status === "stale") return "提交后失效";
  if (node.source === "stage" && node.impacted) return "受影响";
  if (node.source === "stage" && node.tone === "warning") return "下游承压";
  if (node.direct) return "直接";
  if (node.role === "downstream") return node.distance && node.distance > 1 ? `下游 ${node.distance}` : "下游";
  if (node.role === "revalidate") return "需复验";
  if (node.role === "dependency") return "上游依赖";
  return null;
}

function projectionBadge(
  projection: ImpactProjection,
  model: ReturnType<typeof buildImpactModel>,
  graph: ProjectionGraph
): string {
  if (projection === "production") {
    return model.counts.affectedGates ? `${model.counts.affectedGates} 阶段` : "阶段";
  }
  if (projection === "evidence") {
    return model.counts.invalidatedEvidence ? `${model.counts.invalidatedEvidence} 失效` : `${graph.nodes.filter((node) => node.source === "evidence").length}`;
  }
  return model.proposal ? `${model.counts.directNodeChanges + model.counts.cascadedNodes}` : `${graph.nodes.length}`;
}

function nodeNarrative(model: ReturnType<typeof buildImpactModel>, node: PositionedNode | null, proposal: ImpactPatch | null): string {
  if (!node) return "选择一个节点查看它为何被波及、会影响哪些证据与制作阶段。";
  if (node.source === "anchor") {
    return node.type === "impact_anchor" ? `${node.title}：${node.subtitle}。这是把设计补丁、失效证据与制作门禁串起来的真实影响链。` : node.subtitle;
  }
  if (node.source === "stage") {
    const stage = model.stages.find((item) => item.id === node.id);
    return stage
      ? `${stage.title} · ${stage.subtitle}。${stage.affected ? "本次变更会影响该阶段门禁。" : stage.downstreamRisk ? "上游变化会让该阶段重新承压。" : "当前未被本次变更直接波及。"}`
      : node.subtitle;
  }
  if (node.source === "evidence") {
    return node.status === "stale"
      ? "该证据绑定了本次会变化的节点或关系；补丁提交后摘要将不再匹配，门禁不会继续把它当作有效证据。"
      : `${evidenceKindLabel(node.type)}证据 · ${node.fresh ? "依赖摘要当前有效" : "当前已过期"}。`;
  }
  if (node.source === "gate") {
    return `${node.title} · ${statusLabel(node.status)}。${node.impacted ? "该门禁引用了受影响的证据或节点。" : "当前门禁关系保持稳定。"}`;
  }
  if (node.direct) {
    const operation = proposal?.operations.find((item) => {
      const rawNode = item.node && typeof item.node === "object" ? (item.node as Record<string, unknown>) : null;
      return item.id === node.id || rawNode?.id === node.id;
    });
    const reason = typeof operation?.reason === "string" ? operation.reason : null;
    return reason || proposal?.rationale || node.subtitle || "该节点会被当前补丁直接修改。";
  }
  if (node.distance !== null) {
    if (node.role === "revalidate") return "该对象依赖本次变化的设计语义；提交后需要重新实验、复验或补齐证据，旧结果不能继续作为有效依据。";
    if (node.role === "dependency") return "它是本次变化的上游依赖；需要确认约束仍成立，避免下游修正悄悄偏离项目宪章或系统前提。";
    return `它位于本次变化的下游结果链上（${node.distance} 跳），承诺、循环或系统体验会随改动一起变化，需要检查一致性。`;
  }
  return node.subtitle || `${typeLabel(node.type)}节点。`;
}

export function LocalImpactMap({
  state,
  proposal,
  report,
  selectedId,
  onSelect,
  expanded,
  onToggleExpanded,
  onOpenInspector,
  onOpenView
}: Props) {
  const stale = Boolean(proposal && proposal.baseRevision !== state.project.revision);
  const activeProposal = stale ? null : proposal;
  const model = useMemo(
    () => buildImpactModel(state, proposal, report),
    [state, proposal, report]
  );
  const [projection, setProjection] = useState<ImpactProjection>("systems");
  const [scope, setScope] = useState<ImpactScope>(proposal ? "local" : "all");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [view, setView] = useState<ViewTransform>({ x: 32, y: 24, k: 1 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [panning, setPanning] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);
  const fitKeyRef = useRef("");

  const graphs = useMemo(
    () => ({
      experience: buildProjectionGraph(model, "experience", scope),
      systems: buildProjectionGraph(model, "systems", scope),
      production: buildProjectionGraph(model, "production", scope),
      evidence: buildProjectionGraph(model, "evidence", scope)
    }),
    [model, scope]
  );
  const graph = graphs[projection];

  useEffect(() => {
    if (proposal) setScope("local");
    setProjection("systems");
    setFocusId(null);
    if (proposal) {
      const primary = model.designNodes.find((node) => node.direct) ?? model.designNodes.find((node) => node.impacted);
      if (primary) onSelect(primary.id);
    }
  }, [proposal?.id, proposal?.baseRevision]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setViewport({ width: Math.round(rect.width), height: Math.round(rect.height) });
    });
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, []);

  function fitGraph(): ViewTransform | null {
    if (!viewport.width || !viewport.height) return null;
    const padding = expanded ? 46 : 18;
    const minimumScale = expanded ? 0.76 : 0.9;
    const maximumScale = expanded ? 1.24 : 1.12;
    const k = clamp(Math.min((viewport.width - padding * 2) / graph.width, (viewport.height - padding * 2) / graph.height), minimumScale, maximumScale);
    return {
      k,
      x: Math.round((viewport.width - graph.width * k) / 2),
      y: Math.round((viewport.height - graph.height * k) / 2)
    };
  }

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;
    const key = `${projection}:${scope}:${graph.width}x${graph.height}:${viewport.width}x${viewport.height}:${expanded ? "full" : "docked"}`;
    if (fitKeyRef.current === key) return;
    const next = fitGraph();
    if (next) {
      fitKeyRef.current = key;
      setView(next);
    }
  }, [projection, scope, graph.width, graph.height, viewport.width, viewport.height, expanded]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0012);
      const minimumScale = expanded ? 0.76 : 0.9;
      setView((current) => {
        const nextK = clamp(current.k * factor, minimumScale, 2.2);
        const ratio = nextK / current.k;
        return {
          k: nextK,
          x: pointerX - (pointerX - current.x) * ratio,
          y: pointerY - (pointerY - current.y) * ratio
        };
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onToggleExpanded();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, onToggleExpanded]);

  function zoomAroundCenter(factor: number) {
    const minimumScale = expanded ? 0.76 : 0.9;
    setView((current) => {
      const nextK = clamp(current.k * factor, minimumScale, 2.2);
      const centerX = viewport.width / 2;
      const centerY = viewport.height / 2;
      const ratio = nextK / current.k;
      return {
        k: nextK,
        x: centerX - (centerX - current.x) * ratio,
        y: centerY - (centerY - current.y) * ratio
      };
    });
  }

  function resetZoom() {
    setView({
      k: 1,
      x: Math.round((viewport.width - graph.width) / 2),
      y: Math.round((viewport.height - graph.height) / 2)
    });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, .impact-view-controls")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
      moved: false
    };
    setPanning(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    setView((current) => ({ ...current, x: drag.originX + dx, y: drag.originY + dy }));
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) onSelect(null);
    dragRef.current = null;
    setPanning(false);
  }

  const focusNeighbours = useMemo(() => {
    if (!focusId) return null;
    const ids = new Set<string>([focusId]);
    for (const edge of graph.edges) {
      if (edge.from === focusId) ids.add(edge.to);
      if (edge.to === focusId) ids.add(edge.from);
    }
    return ids;
  }, [focusId, graph.edges]);

  const hoverNeighbours = useMemo(() => {
    if (!hoveredNodeId) return null;
    const ids = new Set<string>([hoveredNodeId]);
    for (const edge of graph.edges) {
      if (edge.from === hoveredNodeId) ids.add(edge.to);
      if (edge.to === hoveredNodeId) ids.add(edge.from);
    }
    return ids;
  }, [hoveredNodeId, graph.edges]);

  const selectedNode = graph.nodes.find((node) => node.id === selectedId) ?? null;

  function toggleFocus(id: string) {
    setFocusId((current) => (current === id ? null : id));
  }

  function selectProjection(next: ImpactProjection) {
    setProjection(next);
    setFocusId(null);
    if (!graphs[next].nodes.some((node) => node.id === selectedId)) {
      const preferred = graphs[next].nodes.find((node) => node.direct || node.impacted) ?? null;
      onSelect(preferred?.id ?? null);
    }
  }

  function selectScope(next: ImpactScope) {
    setScope(next);
    setFocusId(null);
    if (!graphs[projection].nodes.some((node) => node.id === selectedId)) onSelect(null);
  }

  function handleViewportKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const panStep = event.shiftKey ? 64 : 32;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setView((current) => ({ ...current, x: current.x + panStep }));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setView((current) => ({ ...current, x: current.x - panStep }));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setView((current) => ({ ...current, y: current.y + panStep }));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setView((current) => ({ ...current, y: current.y - panStep }));
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomAroundCenter(1.18);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomAroundCenter(0.84);
    } else if (event.key === "0") {
      event.preventDefault();
      const next = fitGraph();
      if (next) setView(next);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (focusId) setFocusId(null);
      else if (expanded) onToggleExpanded();
      else onSelect(null);
    }
  }

  const selectedRelations = selectedNode?.source === "design" ? findRelationLabels(model, selectedNode.id) : [];
  const selectedEvidence = selectedNode
    ? model.evidence.filter((item) => {
        if (selectedNode.source === "evidence") return item.id === selectedNode.id;
        const ids = [...(item.subjectIds ?? []), ...(item.dependencyIds ?? [])];
        return model.invalidatedEvidenceIds.has(item.id) && (selectedNode.source === "design" ? ids.includes(selectedNode.id) || model.closureIds.has(selectedNode.id) : false);
      })
    : [];
  const selectedView = selectedNode?.actionView;
  const baselineHealthyEvidence = state.evidence.filter((item) => item.fresh && item.status === "passed").length;
  const summaryItems = model.proposal
    ? [
        { label: "节点改动", value: String(model.counts.directNodeChanges), tone: "hot", projection: "systems" as ImpactProjection },
        { label: "连锁波及", value: String(model.counts.cascadedNodes), tone: "cool", projection: "systems" as ImpactProjection },
        { label: "证据失效", value: String(model.counts.invalidatedEvidence), tone: "risk", projection: "evidence" as ImpactProjection },
        { label: "门禁受影响", value: String(model.counts.affectedGates), tone: "warning", projection: "production" as ImpactProjection }
      ]
    : [
        { label: "意图节点", value: String(model.designNodes.length), tone: "hot", projection: "systems" as ImpactProjection },
        { label: "关系边", value: String(model.designEdges.length), tone: "cool", projection: "systems" as ImpactProjection },
        { label: "有效证据", value: String(baselineHealthyEvidence), tone: "valid", projection: "evidence" as ImpactProjection },
        { label: "当前阶段", value: state.project.stage, tone: "warning", projection: "production" as ImpactProjection }
      ];

  return (
    <section className={`canvas-panel panel impact-map-panel ${expanded ? "expanded" : ""}`}>
      <header className="impact-map-head">
        <div className="impact-map-title">
          <span className="impact-map-mark"><Boxes size={17} /></span>
          <div>
            <small>LOCAL IMPACT MAP · LIVE GRAPH</small>
            <strong>设计变更 → 证据失效 → 制作进度</strong>
          </div>
        </div>
        <div className="impact-map-head-actions">
          {expanded && <span className="impact-expanded-hint">ESC 退出</span>}
          <span className={`impact-live-badge ${stale ? "stale" : model.proposal ? "proposal" : "live"}`}>
            <i />
            {stale
              ? `提案已过期 · r${proposal?.baseRevision} → 当前 r${state.project.revision}`
              : model.proposal
                ? `PATCH PREVIEW · r${model.proposal.baseRevision} → r${model.proposal.baseRevision + 1}`
                : `LIVE · r${state.project.revision}`}
          </span>
          <button type="button" className="impact-icon-button" onClick={onToggleExpanded} aria-label={expanded ? "收起影响图" : "展开影响图"}>
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span>{expanded ? "收起" : "展开"}</span>
          </button>
          <button type="button" className="studio-inspector-toggle" aria-label="打开验收与方案面板" onClick={onOpenInspector}>
            <PanelRightOpen size={15} />方案 / 门禁
          </button>
        </div>
      </header>

      <div className="impact-summary-strip" aria-label="本次影响摘要">
        {summaryItems.map((item) => (
          <button
            type="button"
            key={item.label}
            className={`impact-summary-chip tone-${item.tone} ${projection === item.projection ? "active" : ""}`}
            data-zero={item.value === "0" ? "true" : "false"}
            onClick={() => selectProjection(item.projection)}
          >
            <span>{item.label}</span>
            <strong>{item.value}</strong>
          </button>
        ))}
      </div>

      <div className="impact-projection-tabs" role="tablist" aria-label="影响图投影">
        {PROJECTION_META.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              role="tab"
              aria-selected={projection === item.id}
              aria-label={`${item.label}投影：${projectionBadge(item.id, model, graphs[item.id])}`}
              title={`${item.label} · ${item.code}`}
              className={projection === item.id ? "active" : ""}
              onClick={() => selectProjection(item.id)}
            >
              <Icon size={14} />
              <span>{item.label}</span>
              <em>{projectionBadge(item.id, model, graphs[item.id])}</em>
            </button>
          );
        })}
      </div>

      <div className="impact-map-toolbar">
        <div className="impact-scope-switch" role="group" aria-label="图谱范围">
          <button type="button" className={scope === "local" ? "active" : ""} disabled={!model.proposal} onClick={() => selectScope("local")}>
            本次影响
          </button>
          <button type="button" className={scope === "all" ? "active" : ""} onClick={() => selectScope("all")}>
            全图
          </button>
        </div>
        {focusId && (
          <button type="button" className="impact-focus-pill" onClick={() => setFocusId(null)}>
            <Crosshair size={13} />仅看关联 · 清除
          </button>
        )}
        <span className="impact-toolbar-hint">拖拽平移 · 滚轮缩放 · 点击节点查看影响</span>
        <div className="impact-view-controls" role="group" aria-label="图谱缩放">
          <button type="button" aria-label="缩小影响图" onClick={() => zoomAroundCenter(0.84)}><ZoomOut size={14} /></button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" aria-label="放大影响图" onClick={() => zoomAroundCenter(1.18)}><ZoomIn size={14} /></button>
          <button type="button" aria-label="适应画布" onClick={() => {
            const next = fitGraph();
            if (next) setView(next);
          }}><Maximize2 size={13} /></button>
          <button type="button" className="impact-one-to-one" aria-label="恢复百分百缩放" onClick={resetZoom}>1:1</button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`impact-viewport ${panning ? "panning" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleViewportKeyDown}
        tabIndex={0}
        aria-label={`${PROJECTION_META.find((item) => item.id === projection)?.label}影响图`}
      >
        {stale && (
          <div className="impact-stale-banner" role="alert">
            <CircleAlert size={15} />
            <span>提案基于修订 r{proposal?.baseRevision}，主线已经到 r{state.project.revision}。旧影响与提交按钮已冻结，请让 Director 基于最新状态重新生成。</span>
          </div>
        )}
        <div
          className="impact-stage"
          style={{
            width: graph.width,
            height: graph.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`
          }}
        >
          {graph.lanes.map((lane) => (
            <div
              key={lane.id}
              className={`impact-lane tone-${lane.tone ?? "neutral"}`}
              style={{ left: lane.x, top: lane.y, width: lane.width, height: lane.height }}
            >
              <span>{lane.label}</span>
            </div>
          ))}
          <svg className="impact-edge-layer" width={graph.width} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} aria-hidden="true">
            <defs>
              {(["normal", "hot", "impact", "risk", "valid", "warning", "muted"] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`impact-arrow-${tone}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" className={`impact-arrow tone-${tone}`} />
                </marker>
              ))}
            </defs>
            {graph.edges.map((edge) => {
              const from = graph.nodes.find((node) => node.id === edge.from);
              const to = graph.nodes.find((node) => node.id === edge.to);
              if (!from || !to) return null;
              const focusDimmed = focusNeighbours && !(focusNeighbours.has(edge.from) && focusNeighbours.has(edge.to));
              const hoverDimmed = hoverNeighbours && !(hoverNeighbours.has(edge.from) && hoverNeighbours.has(edge.to));
              const hoverConnected = hoverNeighbours && hoverNeighbours.has(edge.from) && hoverNeighbours.has(edge.to);
              return (
                <path
                  key={edge.id}
                  d={edgePath(from, to)}
                  className={`impact-edge tone-${edge.tone} type-${edge.type} ${focusDimmed || hoverDimmed ? "dimmed" : ""} ${hoverConnected ? "hover-connected" : ""}`}
                  markerEnd={`url(#impact-arrow-${edge.tone})`}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            const Icon = nodeIcon(node);
            const selected = selectedNode?.id === node.id;
            const dimmed = focusNeighbours && !focusNeighbours.has(node.id);
            const hoverNeighbour = hoverNeighbours?.has(node.id) && hoveredNodeId !== node.id;
            const badge = changeLabel(node);
            const isStage = node.source === "stage";
            return (
              <button
                type="button"
                key={node.id}
                className={[
                  "impact-node",
                  `source-${node.source}`,
                  `type-${node.type}`,
                  `tone-${node.tone}`,
                  node.change !== "none" ? `change-${node.change}` : "",
                  node.impacted ? "impacted" : "",
                  selected ? "selected" : "",
                  hoverNeighbour ? "neighbour" : "",
                  dimmed ? "dimmed" : ""
                ].filter(Boolean).join(" ")}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(node.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onSelect(node.id);
                  toggleFocus(node.id);
                }}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId((current) => (current === node.id ? null : current))}
                onFocus={() => setHoveredNodeId(node.id)}
                onBlur={() => setHoveredNodeId((current) => (current === node.id ? null : current))}
                aria-label={`${node.title}，${typeLabel(node.type)}${badge ? `，${badge}` : ""}`}
                title={`${node.title}\n${node.subtitle}`}
              >
                <span className="impact-node-topline">
                  <span className="impact-node-kind"><Icon size={12} />{typeLabel(node.type)}</span>
                  {badge && <em>{badge}</em>}
                </span>
                <strong>{node.title}</strong>
                <small>{node.subtitle}</small>
                {isStage && (
                  <span className="impact-node-progress">
                    <span className="impact-check-strip">
                      {(node.checks ?? []).map((check) => (
                        <i key={check.label} className={check.done ? "done" : "pending"} title={`${check.label}：${check.done ? "已闭合" : "未闭合"}`} />
                      ))}
                    </span>
                    <span className="impact-node-metrics">{node.metrics?.slice(0, 2).map((metric) => <b key={metric}>{metric}</b>)}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="impact-viewport-watermark">
          <span>{PROJECTION_META.find((item) => item.id === projection)?.code}</span>
          <small>{graph.nodes.length} 个对象 · {graph.edges.length} 条关系</small>
        </div>
        <div className="impact-legend">
          <span><i className="legend-swatch hot" />直接改动</span>
          <span><i className="legend-swatch impact" />下游结果</span>
          <span><i className="legend-swatch warning" />需复验</span>
          <span><i className="legend-swatch risk" />失效 / 阻塞</span>
          <span><i className="legend-swatch valid" />有效证据</span>
          <span><i className="legend-line-swatch" />因果 / 依赖</span>
        </div>
      </div>

      <div className={`impact-selection-bar ${selectedNode ? "has-selection" : ""}`} aria-live="polite">
        {selectedNode ? (
          <>
            <div className="impact-selection-copy">
              <div className="impact-selection-eyebrow">
                <span>{selectedNode.source === "design" ? typeLabel(selectedNode.type) : selectedNode.source.toUpperCase()}</span>
                <em className={`tone-${selectedNode.tone}`}>{changeLabel(selectedNode) ?? statusLabel(selectedNode.status)}</em>
              </div>
              <strong>{selectedNode.title}</strong>
              <p>{nodeNarrative(model, selectedNode, activeProposal)}</p>
            </div>
            <div className="impact-selection-signals">
              {selectedRelations.slice(0, 3).map((relation) => <span key={relation}>{relation}</span>)}
              {selectedEvidence.length > 0 && <span className={selectedEvidence.some((item) => model.invalidatedEvidenceIds.has(item.id)) ? "risk" : "valid"}>{selectedEvidence.length} 条证据关联</span>}
              {selectedNode.source === "design" && model.affectedGateIds.size > 0 && <span className="warning">{model.affectedGateIds.size} 个门禁受影响</span>}
              {selectedNode.source === "stage" && !selectedNode.impacted && <span className="valid">当前无直接冲击</span>}
            </div>
            <div className="impact-selection-actions">
              {selectedNode.source === "design" && selectedNode.impacted && (
                <button type="button" className={focusId === selectedNode.id ? "active" : ""} onClick={() => toggleFocus(selectedNode.id)}>
                  <Crosshair size={13} />{focusId === selectedNode.id ? "取消聚焦" : "聚焦路径"}
                </button>
              )}
              {selectedNode.source === "design" && (
                <button type="button" onClick={() => onOpenView("evidence")}>查看证据与门禁</button>
              )}
              {(selectedView || selectedNode.source !== "design") && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => onOpenView((selectedView ?? (selectedNode.source === "gate" || selectedNode.source === "evidence" ? "evidence" : "production")) as "evidence" | "slice" | "production" | "beta" | "release" | "online")}
                >
                  {ACTION_LABELS[selectedView ?? (selectedNode.source === "gate" || selectedNode.source === "evidence" ? "evidence" : "production")]}
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="impact-selection-empty">
            <Crosshair size={15} />
            <span>点击节点查看：为什么变化、会影响什么、下一步该验证或打开哪个房间。</span>
          </div>
        )}
      </div>
    </section>
  );
}

