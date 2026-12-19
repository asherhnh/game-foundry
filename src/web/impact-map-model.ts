export type ImpactProjection = "experience" | "systems" | "production" | "evidence";
export type ImpactScope = "local" | "all";

export type ImpactPatch = {
  id: string;
  baseRevision: number;
  title: string;
  rationale: string;
  confidence: number;
  assumptions: string[];
  operations: Array<Record<string, unknown>>;
};

export type ImpactNode = {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  status: string;
  data: Record<string, unknown>;
};

export type ImpactEdge = { id: string; from: string; to: string; type: string };
export type ImpactGate = {
  gate: string;
  status: string;
  blockers: Array<{ code: string; nodeIds: string[] }>;
  warnings?: Array<{ code: string; nodeIds: string[] }>;
  evidenceIds?: string[];
};
export type ImpactEvidence = {
  id: string;
  scenarioId?: string | null;
  graphRevision?: number;
  kind: string;
  status: string;
  fresh: boolean;
  subjectIds?: string[];
  dependencyIds?: string[];
  artifactUri?: string;
  report?: Record<string, unknown>;
};
export type ImpactReport = {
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

export type ImpactMapState = {
  project: { name: string; stage: string; revision: number };
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  gates: ImpactGate[];
  evidence: ImpactEvidence[];
  slice?: {
    tracked: boolean;
    g1Passed: boolean;
    g2Status: string;
    slice?: { status?: string } | null;
    technicalVerified: boolean;
    technicalMissing: string[];
    behaviorVerified: boolean;
    echoVerified: boolean;
    hook?: { required: boolean; verified: boolean };
    qualityApproved: boolean;
    capacity?: { valid: boolean; overCapacity: boolean; summary: string } | null;
  };
  production?: {
    tracked: boolean;
    alpha?: { status: string; currentBuildId: string | null } | null;
    workOrders: Array<{ status: string }>;
    builds: Array<{ status: string; sequence?: number }>;
    readyToFreeze: boolean;
    freezeBlockers: string[];
  };
  beta?: {
    tracked: boolean;
    beta?: {
      status: string;
      materials?: { updatedAt?: string | null };
      welfare?: Array<{ status: string }>;
    } | null;
    tests: Array<{ status: string; applicability?: string }>;
    defects: Array<{ severity: string; status: string }>;
    rights: Array<{ accepted: boolean }>;
    media?: unknown | null;
    readyToFreeze: boolean;
    freezeBlockers: string[];
  };
  release?: {
    tracked: boolean;
    rcReady: boolean;
    rcBlockers: string[];
    releases: Array<{ status: string; version: string }>;
    activeRelease?: { status: string; version: string; externalVersion?: string | null } | null;
    blockers: string[];
  };
  online?: {
    tracked: boolean;
    currentRelease?: { version: string } | null;
    published: boolean;
    feedback: Array<{ status: string }>;
    incidents: Array<{ status: string; severity?: string }>;
    observations: Array<{ status: string }>;
    observationVerified: boolean;
    blockers: string[];
  };
};

export type ImpactChange = "added" | "updated" | "removed" | "none";
export type ImpactTone = "normal" | "hot" | "impact" | "risk" | "valid" | "muted" | "warning";
export type ImpactRole = "direct" | "downstream" | "revalidate" | "dependency" | "none";

export type MapNodeView = {
  id: string;
  source: "design" | "evidence" | "gate" | "stage" | "anchor";
  type: string;
  title: string;
  subtitle: string;
  status: string;
  data: Record<string, unknown>;
  change: ImpactChange;
  direct: boolean;
  impacted: boolean;
  distance: number | null;
  role: ImpactRole;
  tone: ImpactTone;
  checks?: Array<{ label: string; done: boolean }>;
  metrics?: string[];
  fresh?: boolean;
  actionView?: string;
  stage?: string;
};

export type MapEdgeView = {
  id: string;
  from: string;
  to: string;
  type: string;
  tone: ImpactTone;
};

export type ImpactStage = {
  id: string;
  order: number;
  gate: string;
  title: string;
  subtitle: string;
  status: string;
  before?: string;
  after?: string;
  affected: boolean;
  downstreamRisk: boolean;
  checks: Array<{ label: string; done: boolean }>;
  metrics: string[];
  actionView: string;
};

export type ImpactModel = {
  proposal: ImpactPatch | null;
  stale: boolean;
  designNodes: MapNodeView[];
  designEdges: MapEdgeView[];
  evidence: ImpactEvidence[];
  invalidatedEvidenceIds: Set<string>;
  affectedGateIds: Set<string>;
  changedEdgeIds: Set<string>;
  closureIds: Set<string>;
  directIds: Set<string>;
  stages: ImpactStage[];
  gateEvidenceIds: Record<string, string[]>;
  counts: {
    directNodeChanges: number;
    directEdgeChanges: number;
    cascadedNodes: number;
    invalidatedEvidence: number;
    changedGates: number;
    affectedGates: number;
    downstreamStages: number;
  };
};

export type PositionedNode = MapNodeView & {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ProjectionLane = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tone?: "neutral" | "warm" | "cool" | "risk" | "valid";
};

export type ProjectionGraph = {
  projection: ImpactProjection;
  nodes: PositionedNode[];
  edges: MapEdgeView[];
  lanes: ProjectionLane[];
  width: number;
  height: number;
  hiddenCount: number;
};

const TYPE_LABELS: Record<string, string> = {
  charter: "项目宪章",
  promise: "玩家承诺",
  pillar: "设计支柱",
  loop: "核心循环",
  mechanic: "核心机制",
  system: "游戏系统",
  constraint: "硬约束",
  assumption: "待证假设",
  experiment: "验证实验",
  evidence: "证据节点",
  decision: "设计决策",
  artifact: "制作产物",
  evidence_record: "验证证据",
  gate: "阶段门禁",
  stage: "制作阶段",
  impact_anchor: "影响路径"
};

const EXPERIENCE_TYPES = new Set(["promise", "pillar", "constraint", "loop", "mechanic", "system", "assumption", "experiment"]);

const SYSTEM_LANES: Array<{ id: string; label: string; types: string[]; tone: ProjectionLane["tone"] }> = [
  { id: "direction", label: "方向 · 承诺 · 约束", types: ["charter", "promise", "pillar", "constraint"], tone: "warm" },
  { id: "experience", label: "体验循环 · 关键假设", types: ["loop", "assumption"], tone: "neutral" },
  { id: "construction", label: "机制 · 系统", types: ["mechanic", "system"], tone: "cool" },
  { id: "validation", label: "验证 · 决策 · 产物", types: ["experiment", "evidence", "decision", "artifact"], tone: "valid" }
];

const EXPERIENCE_LANES: Array<{ id: string; label: string; types: string[]; tone: ProjectionLane["tone"] }> = [
  { id: "promise", label: "玩家承诺与体验边界", types: ["promise", "pillar", "constraint"], tone: "warm" },
  { id: "loop", label: "可感知的核心循环", types: ["loop"], tone: "neutral" },
  { id: "verb", label: "玩家动作与系统反馈", types: ["mechanic", "system"], tone: "cool" },
  { id: "proof", label: "待证体验与实验", types: ["assumption", "experiment"], tone: "valid" }
];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function edgeFingerprint(edge: ImpactEdge): string {
  return `${edge.from}>${edge.to}:${edge.type}`;
}

function gateLabel(gate: string): string {
  const labels: Record<string, string> = {
    R0: "品类与机会",
    G0: "方向确认",
    G1: "可玩原型",
    G2: "垂直切片",
    G3: "正式生产",
    G4: "Beta 与 RC",
    G5: "发布",
    G6: "线上迭代"
  };
  return labels[gate] ?? gate;
}

export function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type.toUpperCase();
}

export function evidenceKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    technical: "技术",
    player_behavior: "玩家行为",
    echo: "回响",
    rights: "授权",
    verifier: "独立验证"
  };
  return labels[kind] ?? kind;
}

export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    passed: "已通过",
    blocked: "阻塞",
    needs_decision: "待决定",
    failed: "失败",
    not_run: "未运行",
    fresh: "有效",
    stale: "已过期",
    active: "进行中",
    frozen: "已冻结",
    rc_frozen: "RC 已冻结",
    published: "已发布",
    approved: "已批准",
    exported: "已导出",
    preparing: "待导出",
    watching: "观察中",
    open: "未关闭"
  };
  return labels[status] ?? status;
}

function buildStages(
  state: ImpactMapState,
  gateBefore: Record<string, string>,
  gateAfter: Record<string, string>,
  affectedGateIds: Set<string>
): ImpactStage[] {
  const gates = ["G1", "G2", "G3", "G4", "G5", "G6"];
  const currentGateStatus = (gate: string) => gateAfter[gate] ?? gateBefore[gate] ?? state.gates.find((item) => item.gate === gate)?.status ?? "blocked";
  const currentGateMeta = (gate: string) => state.gates.find((item) => item.gate === gate);
  const stages: ImpactStage[] = [];

  for (const [index, gate] of gates.entries()) {
    const status = currentGateStatus(gate);
    const blockers = currentGateMeta(gate)?.blockers.length ?? 0;
    let subtitle = blockers ? `${blockers} 项阻塞` : status === "passed" ? "门禁通过" : "等待上游证据";
    let checks: Array<{ label: string; done: boolean }> = [{ label: "门禁通过", done: status === "passed" }];
    let metrics = [status === "passed" ? "通过" : statusLabel(status)];
    let actionView = "evidence";

    if (gate === "G1") {
      const technical = state.evidence.some((item) => item.kind === "technical" && item.status === "passed" && item.fresh && !item.scenarioId);
      const player = state.evidence.some((item) => item.kind === "player_behavior" && item.status === "passed" && item.fresh && !item.scenarioId);
      checks = [
        { label: "技术证据", done: technical },
        { label: "玩家行为", done: player },
        { label: "原型门禁", done: Boolean(state.slice?.g1Passed) }
      ];
      metrics = [`${[technical, player, state.slice?.g1Passed].filter(Boolean).length}/3 证据面闭合`, blockers ? `${blockers} 个门禁缺口` : "原型可复验"];
      actionView = "evidence";
    } else if (gate === "G2") {
      const slice = state.slice;
      checks = [
        { label: "合同冻结", done: Boolean(slice?.slice && slice.slice.status !== "draft") },
        { label: "技术检查", done: Boolean(slice?.technicalVerified) },
        { label: "行为回响", done: Boolean(slice?.behaviorVerified && slice?.echoVerified && (slice?.hook?.verified || !slice?.hook?.required)) },
        { label: "品质确认", done: Boolean(slice?.qualityApproved) },
        { label: "产能预测", done: Boolean(slice?.capacity?.valid && !slice.capacity.overCapacity) }
      ];
      subtitle = slice?.slice ? `切片合同 · ${statusLabel(slice.slice.status ?? "")}` : "尚未建立垂直切片";
      metrics = [`${checks.filter((item) => item.done).length}/5 验收面闭合`, slice?.technicalMissing?.length ? `技术仍缺 ${slice.technicalMissing.length}` : "技术检查已记录"];
      actionView = "slice";
    } else if (gate === "G3") {
      const production = state.production;
      const orders = production?.workOrders ?? [];
      const integrated = orders.filter((item) => item.status === "integrated").length;
      const builds = production?.builds.length ?? 0;
      checks = [
        { label: "Alpha 启动", done: Boolean(production?.alpha) },
        { label: "工作单合入", done: integrated > 0 },
        { label: "不可变构建", done: builds > 0 },
        { label: "Alpha 冻结", done: production?.alpha?.status === "frozen" }
      ];
      subtitle = production?.alpha ? `Alpha · ${statusLabel(production.alpha.status)}` : "Alpha 尚未启动";
      metrics = [`${integrated}/${orders.length} 工作单合入`, `${builds} 个不可变构建`];
      actionView = "production";
    } else if (gate === "G4") {
      const beta = state.beta;
      const tests = beta?.tests ?? [];
      const resolved = tests.filter((item) => item.status === "passed" || item.status === "not_applicable").length;
      const openCritical = (beta?.defects ?? []).filter((item) => item.status === "open" && (item.severity === "S1" || item.severity === "S2")).length;
      const acceptedRights = (beta?.rights ?? []).filter((item) => item.accepted).length;
      const welfare = beta?.beta?.welfare ?? [];
      const welfarePassed = welfare.filter((item) => item.status === "passed").length;
      checks = [
        { label: "测试矩阵", done: tests.length > 0 && resolved === tests.length },
        { label: "S1/S2 清零", done: openCritical === 0 },
        { label: "授权台账", done: (beta?.rights.length ?? 0) > 0 && acceptedRights === beta?.rights.length },
        { label: "发布材料", done: Boolean(beta?.beta?.materials?.updatedAt) },
        { label: "玩家福祉", done: welfare.length > 0 && welfarePassed === welfare.length },
        { label: "RC 冻结", done: beta?.beta?.status === "rc_frozen" }
      ];
      subtitle = beta?.beta ? `Beta · ${statusLabel(beta.beta.status)}` : "Beta 尚未启动";
      metrics = [`测试 ${resolved}/${tests.length}`, `S1/S2 未关 ${openCritical}`, `授权 ${acceptedRights}/${beta?.rights.length ?? 0}`];
      actionView = "beta";
    } else if (gate === "G5") {
      const release = state.release;
      const active = release?.activeRelease;
      checks = [
        { label: "RC 就绪", done: Boolean(release?.rcReady) },
        { label: "候选创建", done: Boolean(active) },
        { label: "导出验证", done: Boolean(active && ["exported", "approved", "published"].includes(active.status)) },
        { label: "频道发布", done: active?.status === "published" }
      ];
      subtitle = active ? `${active.version} · ${statusLabel(active.status)}` : release?.rcReady ? "RC 已就绪 · 待创建候选" : "RC 尚未冻结";
      metrics = [`${release?.releases.length ?? 0} 个发布候选`, active?.externalVersion ? `频道 ${active.externalVersion}` : "等待频道回读"];
      actionView = "release";
    } else {
      const online = state.online;
      const watching = online?.observations?.some((item) => item.status === "watching");
      const openIncidents = (online?.incidents ?? []).filter((item) => ["open", "needs_user"].includes(item.status)).length;
      checks = [
        { label: "已核对发布", done: Boolean(online?.published) },
        { label: "观察窗口", done: Boolean(online?.observationVerified || watching) },
        { label: "观察通过", done: Boolean(online?.observationVerified) },
        { label: "事件清零", done: openIncidents === 0 }
      ];
      subtitle = online?.currentRelease ? `线上版本 ${online.currentRelease.version}` : "尚无已核对发布";
      metrics = [`反馈 ${online?.feedback.length ?? 0}`, `未关事件 ${openIncidents}`, online?.observationVerified ? "观察窗口通过" : "等待观察证据"];
      actionView = "online";
    }

    stages.push({
      id: `stage:${gate}`,
      order: index,
      gate,
      title: gate,
      subtitle,
      status,
      before: gateBefore[gate],
      after: gateAfter[gate],
      affected: affectedGateIds.has(gate),
      downstreamRisk: false,
      checks,
      metrics,
      actionView
    });
  }

  const firstAffected = stages.find((stage) => stage.affected);
  if (firstAffected) {
    for (const stage of stages) {
      if (stage.order > firstAffected.order) stage.downstreamRisk = true;
    }
  }
  return stages;
}

export function buildImpactModel(
  state: ImpactMapState,
  proposal: ImpactPatch | null,
  report: ImpactReport | null
): ImpactModel {
  const staleProposal = Boolean(proposal && proposal.baseRevision !== state.project.revision);
  const activeProposal = staleProposal ? null : proposal;
  const activeReport = staleProposal ? null : report;
  const beforeNodes = new Map(state.nodes.map((node) => [node.id, structuredClone(node)]));
  const beforeEdges = new Map(state.edges.map((edge) => [edge.id, { ...edge }]));
  const nodes = state.nodes.map((node) => structuredClone(node));
  const edges = state.edges.map((edge) => ({ ...edge }));

  if (activeProposal) {
    for (const operation of activeProposal.operations) {
      const kind = asString(operation.kind);
      if (kind === "add_node") {
        const raw = asRecord(operation.node);
        const id = asString(raw.id);
        if (!id) continue;
        nodes.push({
          id,
          type: asString(raw.type) ?? "mechanic",
          title: asString(raw.title) ?? id,
          subtitle: asString(raw.subtitle) ?? "",
          status: "active",
          data: asRecord(raw.data)
        });
      } else if (kind === "update_node") {
        const id = asString(operation.id);
        const node = nodes.find((item) => item.id === id);
        if (!node) continue;
        if (typeof operation.title === "string") node.title = operation.title;
        if (typeof operation.subtitle === "string") node.subtitle = operation.subtitle;
        if (operation.data && typeof operation.data === "object") {
          node.data = { ...node.data, ...asRecord(operation.data) };
        }
      } else if (kind === "remove_node") {
        const id = asString(operation.id);
        const index = nodes.findIndex((item) => item.id === id);
        if (index >= 0) nodes.splice(index, 1);
        for (let edgeIndex = edges.length - 1; edgeIndex >= 0; edgeIndex -= 1) {
          if (edges[edgeIndex].from === id || edges[edgeIndex].to === id) edges.splice(edgeIndex, 1);
        }
      } else if (kind === "add_edge") {
        const raw = asRecord(operation.edge);
        const id = asString(raw.id);
        const from = asString(raw.from);
        const to = asString(raw.to);
        if (id && from && to) edges.push({ id, from, to, type: asString(raw.type) ?? "depends_on" });
      } else if (kind === "remove_edge") {
        const id = asString(operation.id);
        const index = edges.findIndex((item) => item.id === id);
        if (index >= 0) edges.splice(index, 1);
      }
    }
  }

  const afterNodes = new Map(nodes.map((node) => [node.id, node]));
  const afterEdges = new Map(edges.map((edge) => [edge.id, edge]));
  const computedAddedNodes = [...afterNodes.keys()].filter((id) => !beforeNodes.has(id));
  const computedRemovedNodes = [...beforeNodes.keys()].filter((id) => !afterNodes.has(id));
  const computedUpdatedNodes = [...afterNodes.keys()].filter((id) => {
    const before = beforeNodes.get(id);
    const after = afterNodes.get(id);
    if (!before || !after) return false;
    return JSON.stringify(before) !== JSON.stringify(after);
  });
  const computedAddedEdges = [...afterEdges.keys()].filter((id) => !beforeEdges.has(id));
  const computedRemovedEdges = [...beforeEdges.keys()].filter((id) => !afterEdges.has(id));
  const updatedEdges = [...afterEdges.keys()].filter((id) => {
    const before = beforeEdges.get(id);
    const after = afterEdges.get(id);
    return Boolean(before && after && edgeFingerprint(before) !== edgeFingerprint(after));
  });

  const addedNodes = new Set(activeReport?.addedNodes ?? computedAddedNodes);
  const removedNodes = new Set(activeReport?.removedNodes ?? computedRemovedNodes);
  const updatedNodes = new Set(activeReport?.updatedNodes ?? computedUpdatedNodes);
  const addedEdges = new Set(activeReport?.addedEdges ?? computedAddedEdges);
  const removedEdges = new Set(activeReport?.removedEdges ?? computedRemovedEdges);
  const changedEdgeIds = new Set([...addedEdges, ...removedEdges, ...updatedEdges]);
  const directIds = new Set([...addedNodes, ...updatedNodes, ...removedNodes]);

  if (!directIds.size && activeProposal) {
    for (const operation of activeProposal.operations) {
      if (operation.kind === "add_edge" || operation.kind === "remove_edge") {
        const rawEdge = asRecord(operation.edge);
        const from = asString(rawEdge.from);
        const to = asString(rawEdge.to);
        if (from) directIds.add(from);
        if (to) directIds.add(to);
      }
    }
  }

  const causalEdges = [...state.edges, ...edges];
  const propagate = (directedEdges: Array<[string, string]>): Map<string, number> => {
    const adjacency = new Map<string, Set<string>>();
    for (const [from, to] of directedEdges) {
      if (!adjacency.has(from)) adjacency.set(from, new Set());
      adjacency.get(from)!.add(to);
    }
    const reached = new Map<string, number>();
    const queue: string[] = [];
    for (const id of directIds) {
      reached.set(id, 0);
      queue.push(id);
    }
    while (queue.length) {
      const id = queue.shift()!;
      const nextDistance = (reached.get(id) ?? 0) + 1;
      for (const neighbour of adjacency.get(id) ?? []) {
        if (!reached.has(neighbour)) {
          reached.set(neighbour, nextDistance);
          queue.push(neighbour);
        }
      }
    }
    return reached;
  };
  const downstreamDistance = propagate(
    causalEdges
      .filter((edge) => ["produces", "supports", "blocks", "replaces"].includes(edge.type))
      .map((edge) => [edge.from, edge.to])
  );
  const revalidateDistance = propagate(
    causalEdges.filter((edge) => edge.type === "validates").map((edge) => [edge.to, edge.from])
  );
  const dependencyDistance = propagate(
    causalEdges
      .filter((edge) => ["depends_on", "consumes", "derived_from"].includes(edge.type))
      .map((edge) => [edge.to, edge.from])
  );
  const roleByNode = new Map<string, { role: ImpactRole; distance: number }>();
  const allReachedIds = new Set([
    ...directIds,
    ...downstreamDistance.keys(),
    ...revalidateDistance.keys(),
    ...dependencyDistance.keys()
  ]);
  for (const id of allReachedIds) {
    if (directIds.has(id)) {
      roleByNode.set(id, { role: "direct", distance: 0 });
    } else if (downstreamDistance.has(id)) {
      roleByNode.set(id, { role: "downstream", distance: downstreamDistance.get(id)! });
    } else if (revalidateDistance.has(id)) {
      roleByNode.set(id, { role: "revalidate", distance: revalidateDistance.get(id)! });
    } else if (dependencyDistance.has(id)) {
      roleByNode.set(id, { role: "dependency", distance: dependencyDistance.get(id)! });
    }
  }
  const closureIds = new Set(roleByNode.keys());

  const changedEdgeEndpointIds = new Set<string>();
  for (const id of [...addedEdges, ...removedEdges, ...updatedEdges]) {
    const edge = afterEdges.get(id) ?? beforeEdges.get(id);
    if (edge) {
      changedEdgeEndpointIds.add(edge.from);
      changedEdgeEndpointIds.add(edge.to);
    }
  }
  const dependencyTouches = new Set([...directIds, ...changedEdgeEndpointIds]);
  const predictedInvalidated = state.evidence
    .filter((item) => {
      if (item.scenarioId) return false;
      const dependencies = [...(item.subjectIds ?? []), ...(item.dependencyIds ?? [])];
      return dependencies.some((id) => dependencyTouches.has(id));
    })
    .map((item) => item.id);
  const invalidatedEvidenceIds = new Set(activeReport?.invalidatedEvidence ?? predictedInvalidated);

  const affectedGateIds = new Set<string>(activeReport?.changedGates ?? []);
  for (const gate of state.gates) {
    if ((gate.evidenceIds ?? []).some((id) => invalidatedEvidenceIds.has(id))) affectedGateIds.add(gate.gate);
    const blockerNodes = [
      ...gate.blockers.flatMap((item) => item.nodeIds),
      ...(gate.warnings ?? []).flatMap((item) => item.nodeIds)
    ];
    if (blockerNodes.some((id) => closureIds.has(id))) affectedGateIds.add(gate.gate);
  }

  const changeOf = (id: string): ImpactChange =>
    addedNodes.has(id) ? "added" : updatedNodes.has(id) ? "updated" : removedNodes.has(id) ? "removed" : "none";

  const displayNodeIds = new Set([...afterNodes.keys(), ...removedNodes]);
  const designNodes: MapNodeView[] = [];
  for (const id of displayNodeIds) {
    const node = afterNodes.get(id) ?? beforeNodes.get(id);
    if (!node) continue;
    const change = changeOf(id);
    const roleEntry = roleByNode.get(id);
    const nodeDistance = roleEntry?.distance ?? null;
    const role: ImpactRole = roleEntry?.role ?? "none";
    const direct = directIds.has(id) || change !== "none";
    const impacted = closureIds.has(id) || change !== "none";
    const tone: ImpactTone = change === "removed"
      ? "risk"
      : change !== "none" || role === "direct"
        ? "hot"
        : role === "downstream"
          ? "impact"
          : role === "revalidate"
            ? "warning"
            : role === "dependency"
              ? "impact"
              : "normal";
    designNodes.push({
      id,
      source: "design",
      type: node.type,
      title: node.title,
      subtitle: node.subtitle,
      status: node.status,
      data: node.data,
      change,
      direct,
      impacted,
      distance: nodeDistance,
      role,
      tone
    });
  }

  const designEdges: MapEdgeView[] = [];
  const displayEdges = new Map<string, ImpactEdge>();
  for (const edge of edges) displayEdges.set(edge.id, edge);
  for (const id of removedEdges) {
    const edge = beforeEdges.get(id);
    if (edge) displayEdges.set(id, edge);
  }
  for (const edge of displayEdges.values()) {
    if (!displayNodeIds.has(edge.from) || !displayNodeIds.has(edge.to)) continue;
    const removed = removedEdges.has(edge.id) || removedNodes.has(edge.from) || removedNodes.has(edge.to);
    const directEdge = changedEdgeIds.has(edge.id) || directIds.has(edge.from) || directIds.has(edge.to);
    const cascadeEdge = closureIds.has(edge.from) && closureIds.has(edge.to);
    const tone: ImpactTone = removed ? "risk" : directEdge ? "hot" : cascadeEdge ? "impact" : "normal";
    designEdges.push({ id: edge.id, from: edge.from, to: edge.to, type: edge.type, tone });
  }

  const gateBefore = activeReport?.gateBefore ?? Object.fromEntries(state.gates.map((gate) => [gate.gate, gate.status]));
  const gateAfter = activeReport?.gateAfter ?? gateBefore;
  const stages = buildStages(state, gateBefore, gateAfter, affectedGateIds);

  return {
    proposal: activeProposal,
    stale: staleProposal,
    designNodes,
    designEdges,
    evidence: state.evidence,
    invalidatedEvidenceIds,
    affectedGateIds,
    changedEdgeIds,
    closureIds,
    directIds,
    stages,
    gateEvidenceIds: Object.fromEntries(state.gates.map((gate) => [gate.gate, gate.evidenceIds ?? []])),
    counts: {
      directNodeChanges: addedNodes.size + updatedNodes.size + removedNodes.size,
      directEdgeChanges: addedEdges.size + removedEdges.size,
      cascadedNodes: Math.max(0, closureIds.size - directIds.size),
      invalidatedEvidence: invalidatedEvidenceIds.size,
      changedGates: new Set(activeReport?.changedGates ?? []).size,
      affectedGates: affectedGateIds.size,
      downstreamStages: stages.filter((stage) => stage.downstreamRisk).length
    }
  };
}

function visibleDesignNodes(model: ImpactModel, scope: ImpactScope, allowedTypes: Set<string>): MapNodeView[] {
  const hasLocalCluster = model.closureIds.size > 1 || model.directIds.size > 1;
  const local = scope === "local" && Boolean(model.proposal) && hasLocalCluster;
  return model.designNodes.filter((node) => {
    if (local && !(node.direct || (node.distance !== null && node.distance <= 2))) return false;
    return allowedTypes.has(node.type) || (local && node.direct);
  });
}

function layoutLanes(
  projection: "experience" | "systems",
  laneDefinitions: Array<{ id: string; label: string; types: string[]; tone: ProjectionLane["tone"] }>,
  nodes: MapNodeView[],
  edges: MapEdgeView[]
): ProjectionGraph {
  const nodeWidth = 144;
  const nodeHeight = 68;
  const columnGap = 14;
  const rowGap = 10;
  const maxColumns = 4;
  const laneX = 8;
  const laneWidth = 646;
  const contentWidth = 662;
  const positioned: PositionedNode[] = [];
  const lanes: ProjectionLane[] = [];
  let y = 12;

  for (const definition of laneDefinitions) {
    const laneNodes = nodes.filter((node) => definition.types.includes(node.type));
    if (!laneNodes.length) continue;
    const rows = Math.ceil(laneNodes.length / maxColumns);
    const laneHeight = 30 + rows * nodeHeight + Math.max(0, rows - 1) * rowGap + 10;
    lanes.push({ id: definition.id, label: definition.label, x: laneX, y, width: laneWidth, height: laneHeight, tone: definition.tone });
    laneNodes.forEach((node, index) => {
      const column = index % maxColumns;
      const row = Math.floor(index / maxColumns);
      positioned.push({
        ...node,
        x: laneX + 14 + column * (nodeWidth + columnGap),
        y: y + 28 + row * (nodeHeight + rowGap),
        width: nodeWidth,
        height: nodeHeight
      });
    });
    y += laneHeight + 8;
  }

  const positionedIds = new Set(positioned.map((node) => node.id));
  return {
    projection,
    nodes: positioned,
    edges: edges.filter((edge) => positionedIds.has(edge.from) && positionedIds.has(edge.to)),
    lanes,
    width: contentWidth,
    height: Math.max(220, y + 4),
    hiddenCount: Math.max(0, nodes.length - positioned.length)
  };
}

function buildEvidenceProjection(model: ImpactModel, scope: ImpactScope): ProjectionGraph {
  const local = scope === "local" && Boolean(model.proposal);
  const mainEvidence = model.evidence.filter((item) => !item.scenarioId);
  const relevantEvidence = mainEvidence.filter((item) => {
    if (model.invalidatedEvidenceIds.has(item.id)) return true;
    const ids = [...(item.subjectIds ?? []), ...(item.dependencyIds ?? [])];
    return ids.some((id) => model.closureIds.has(id));
  });
  const evidenceScore = (item: ImpactEvidence, index: number) => {
    let score = Math.max(0, 100 - index);
    if (model.invalidatedEvidenceIds.has(item.id)) score += 1000;
    if (relevantEvidence.some((entry) => entry.id === item.id)) score += 300;
    if (item.fresh && item.status === "passed") score += 50;
    return score;
  };
  const rankedEvidence = mainEvidence
    .map((item, index) => ({ item, score: evidenceScore(item, index) }))
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
  const evidencePool = local && relevantEvidence.length ? relevantEvidence : rankedEvidence;
  const visibleEvidence = evidencePool.slice(0, 8);

  const subjectIds = new Set<string>();
  for (const node of model.designNodes) {
    if (node.direct || (node.distance !== null && node.distance <= 2)) subjectIds.add(node.id);
  }
  for (const evidence of visibleEvidence) {
    for (const id of [...(evidence.subjectIds ?? []), ...(evidence.dependencyIds ?? [])]) {
      if (model.designNodes.some((node) => node.id === id)) subjectIds.add(id);
    }
  }
  const designVisible = model.designNodes
    .filter((node) => subjectIds.has(node.id) && (!local || node.direct || (node.distance !== null && node.distance <= 2) || visibleEvidence.some((evidence) => [...(evidence.subjectIds ?? []), ...(evidence.dependencyIds ?? [])].includes(node.id))))
    .slice(0, local ? 6 : 8);

  const nodeWidth = 160;
  const evidenceWidth = 172;
  const gateWidth = 132;
  const designHeight = 68;
  const recordHeight = 64;
  const rowStep = 72;
  const top = 52;
  const designX = 20;
  const evidenceX = 216;
  const gateX = 424;
  const width = 576;
  const maxRows = Math.max(designVisible.length, visibleEvidence.length, model.stages.length, 1);
  const height = Math.max(360, top + maxRows * rowStep + 18);
  const positioned: PositionedNode[] = [];

  designVisible.forEach((node, index) => {
    positioned.push({ ...node, x: designX, y: top + index * rowStep, width: nodeWidth, height: designHeight });
  });
  visibleEvidence.forEach((evidence, index) => {
    const invalidated = model.invalidatedEvidenceIds.has(evidence.id);
    const passed = evidence.status === "passed" && evidence.fresh;
    positioned.push({
      id: evidence.id,
      source: "evidence",
      type: "evidence_record",
      title: `${evidenceKindLabel(evidence.kind)}证据`,
      subtitle: evidence.id,
      status: invalidated ? "stale" : evidence.status,
      data: { evidenceId: evidence.id, kind: evidence.kind, fresh: evidence.fresh, report: evidence.report ?? {} },
      change: "none",
      direct: false,
      impacted: invalidated,
      distance: invalidated ? 1 : null,
      role: invalidated ? "revalidate" : "none",
      tone: invalidated ? "risk" : passed ? "valid" : "normal",
      fresh: evidence.fresh,
      metrics: invalidated ? ["提交后失效"] : [evidence.fresh ? "依赖有效" : "原本已过期"]
    });
    const item = positioned[positioned.length - 1];
    item.x = evidenceX;
    item.y = top + index * rowStep;
    item.width = evidenceWidth;
    item.height = recordHeight;
  });
  model.stages.forEach((stage, index) => {
    positioned.push({
      id: `gate:${stage.gate}`,
      source: "gate",
      type: "gate",
      title: stage.gate,
      subtitle: stage.affected ? "受本次变更影响" : statusLabel(stage.status),
      status: stage.status,
      data: { stage },
      change: "none",
      direct: false,
      impacted: stage.affected,
      distance: stage.affected ? 2 : null,
      role: stage.affected ? "downstream" : "none",
      tone: stage.affected ? "risk" : stage.status === "passed" ? "valid" : stage.status === "blocked" ? "warning" : "normal",
      actionView: stage.actionView,
      stage: stage.gate
    });
    const item = positioned[positioned.length - 1];
    item.x = gateX;
    item.y = top + index * rowStep;
    item.width = gateWidth;
    item.height = recordHeight;
  });

  const edges: MapEdgeView[] = [];
  const edgeIds = new Set<string>();
  const pushEdge = (id: string, from: string, to: string, type: string, tone: ImpactTone) => {
    if (edgeIds.has(id)) return;
    edgeIds.add(id);
    edges.push({ id, from, to, type, tone });
  };
  for (const evidence of visibleEvidence) {
    const evidenceTone: ImpactTone = model.invalidatedEvidenceIds.has(evidence.id) ? "risk" : evidence.fresh && evidence.status === "passed" ? "valid" : "normal";
    for (const subject of evidence.subjectIds ?? []) {
      if (positioned.some((node) => node.id === subject)) {
        pushEdge(`ev-sub:${evidence.id}:${subject}`, evidence.id, subject, "validates", evidenceTone);
      }
    }
    for (const dependency of evidence.dependencyIds ?? []) {
      if (positioned.some((node) => node.id === dependency)) {
        pushEdge(`ev-dep:${evidence.id}:${dependency}`, evidence.id, dependency, "depends_on", evidenceTone);
      }
    }
  }
  for (const gate of model.stages) {
    const gateId = `gate:${gate.gate}`;
    for (const evidenceId of model.gateEvidenceIds[gate.gate] ?? []) {
      if (visibleEvidence.some((item) => item.id === evidenceId)) {
        pushEdge(`gate-ev:${gate.gate}:${evidenceId}`, evidenceId, gateId, "supports", gate.affected ? "hot" : "normal");
      }
    }
  }

  return {
    projection: "evidence",
    nodes: positioned,
    edges,
    lanes: [
      { id: "subjects", label: `设计主体 ${designVisible.length}`, x: 8, y: 10, width: 184, height: height - 20, tone: "warm" },
      { id: "evidence", label: `证据 ${visibleEvidence.length}/${mainEvidence.length}`, x: 204, y: 10, width: 196, height: height - 20, tone: "neutral" },
      { id: "gates", label: "阶段门禁", x: 412, y: 10, width: 156, height: height - 20, tone: "cool" }
    ],
    width,
    height,
    hiddenCount: Math.max(0, mainEvidence.length - visibleEvidence.length)
  };
}

function buildProductionProjection(model: ImpactModel): ProjectionGraph {
  const stageWidth = 184;
  const stageHeight = 118;
  const gapX = 20;
  const gapY = 34;
  const startX = 24;
  const hasAnchors = Boolean(model.proposal);
  const startY = hasAnchors ? 128 : 58;
  const nodes: PositionedNode[] = [];

  if (hasAnchors) {
    const directCount = model.counts.directNodeChanges + model.counts.directEdgeChanges;
    const anchors: PositionedNode[] = [
      {
        id: "anchor:change",
        source: "anchor",
        type: "impact_anchor",
        title: "本次设计变更",
        subtitle: `${directCount} 处直接改动`,
        status: "active",
        data: { anchor: "change" },
        change: "none",
        direct: true,
        impacted: true,
        distance: 0,
        role: "direct",
        tone: "hot",
        metrics: [`${model.counts.directNodeChanges} 节点`, `${model.counts.cascadedNodes} 连锁`],
        x: 24,
        y: 26,
        width: 184,
        height: 64
      },
      {
        id: "anchor:evidence",
        source: "anchor",
        type: "impact_anchor",
        title: "待复验证据",
        subtitle: model.counts.invalidatedEvidence ? `${model.counts.invalidatedEvidence} 条将失效` : "暂无证据失效",
        status: model.counts.invalidatedEvidence ? "blocked" : "not_run",
        data: { anchor: "evidence" },
        change: "none",
        direct: false,
        impacted: model.counts.invalidatedEvidence > 0,
        distance: model.counts.invalidatedEvidence ? 1 : null,
        role: model.counts.invalidatedEvidence ? "revalidate" : "none",
        tone: model.counts.invalidatedEvidence ? "risk" : "muted",
        metrics: [model.counts.invalidatedEvidence ? "提交后摘要失效" : "依赖摘要保持有效"],
        actionView: "evidence",
        x: 230,
        y: 26,
        width: 184,
        height: 64
      },
      {
        id: "anchor:gates",
        source: "anchor",
        type: "impact_anchor",
        title: "受影响门禁",
        subtitle: model.counts.affectedGates ? `${model.counts.affectedGates} 个阶段承压` : "暂无阶段变化",
        status: model.counts.affectedGates ? "blocked" : "not_run",
        data: { anchor: "gates" },
        change: "none",
        direct: false,
        impacted: model.counts.affectedGates > 0,
        distance: model.counts.affectedGates ? 2 : null,
        role: model.counts.affectedGates ? "downstream" : "none",
        tone: model.counts.affectedGates ? "warning" : "muted",
        metrics: [model.counts.downstreamStages ? `${model.counts.downstreamStages} 个下游阶段` : "仅直接影响门禁"],
        actionView: "production",
        x: 436,
        y: 26,
        width: 184,
        height: 64
      }
    ];
    nodes.push(...anchors);
  }

  model.stages.forEach((stage) => {
    const column = stage.order < 3 ? stage.order : 5 - stage.order;
    const row = Math.floor(stage.order / 3);
    nodes.push({
      id: stage.id,
      source: "stage",
      type: "stage",
      title: `${stage.gate} · ${gateLabel(stage.gate)}`,
      subtitle: stage.subtitle,
      status: stage.status,
      data: { stage },
      change: "none",
      direct: false,
      impacted: stage.affected,
      distance: stage.affected ? 0 : stage.downstreamRisk ? 2 : null,
      role: stage.affected ? "downstream" : stage.downstreamRisk ? "downstream" : "none",
      tone: stage.affected ? "risk" : stage.downstreamRisk ? "warning" : stage.status === "passed" ? "valid" : "normal",
      checks: stage.checks,
      metrics: stage.metrics,
      actionView: stage.actionView,
      stage: stage.gate,
      x: startX + column * (stageWidth + gapX),
      y: startY + row * (stageHeight + gapY),
      width: stageWidth,
      height: stageHeight
    });
  });

  const edges: MapEdgeView[] = [];
  if (hasAnchors) {
    if (model.counts.invalidatedEvidence > 0) {
      edges.push({ id: "anchor:change-evidence", from: "anchor:change", to: "anchor:evidence", type: "validates", tone: "risk" });
    }
    if (model.counts.affectedGates > 0) {
      if (model.counts.invalidatedEvidence > 0) {
        edges.push({ id: "anchor:evidence-gates", from: "anchor:evidence", to: "anchor:gates", type: "blocks", tone: "warning" });
      } else {
        edges.push({ id: "anchor:change-gates", from: "anchor:change", to: "anchor:gates", type: "blocks", tone: "warning" });
      }
      for (const stage of model.stages.filter((item) => item.affected)) {
        edges.push({ id: `anchor:gate-${stage.gate}`, from: "anchor:gates", to: stage.id, type: "blocks", tone: "risk" });
      }
    }
  }
  for (let index = 0; index < model.stages.length - 1; index += 1) {
    const from = model.stages[index];
    const to = model.stages[index + 1];
    edges.push({
      id: `stage-edge:${from.gate}:${to.gate}`,
      from: from.id,
      to: to.id,
      type: "produces",
      tone: to.affected ? "risk" : to.downstreamRisk ? "warning" : from.status === "passed" ? "valid" : "normal"
    });
  }
  const width = 664;
  const height = hasAnchors ? 494 : 430;
  return {
    projection: "production",
    nodes,
    edges,
    lanes: [{ id: "pipeline", label: "从原型承诺到线上证据 · 制作进度影响", x: 8, y: 10, width: 648, height: height - 20, tone: "neutral" }],
    width,
    height,
    hiddenCount: 0
  };
}

export function buildProjectionGraph(model: ImpactModel, projection: ImpactProjection, scope: ImpactScope): ProjectionGraph {
  if (projection === "production") return buildProductionProjection(model);
  if (projection === "evidence") return buildEvidenceProjection(model, scope);
  if (projection === "experience") {
    const nodes = visibleDesignNodes(model, scope, EXPERIENCE_TYPES);
    const ids = new Set(nodes.map((node) => node.id));
    const edges = model.designEdges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    return layoutLanes("experience", EXPERIENCE_LANES, nodes, edges);
  }
  const allowed = new Set(model.designNodes.map((node) => node.type));
  const nodes = visibleDesignNodes(model, scope, allowed);
  const ids = new Set(nodes.map((node) => node.id));
  return layoutLanes(
    "systems",
    SYSTEM_LANES,
    nodes,
    model.designEdges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  );
}

export function findRelationLabels(model: ImpactModel, nodeId: string): string[] {
  const titles = new Map(model.designNodes.map((node) => [node.id, node.title]));
  const relationLabels: Record<string, string> = {
    supports: "支撑",
    depends_on: "依赖",
    produces: "产出",
    consumes: "消耗",
    validates: "验证",
    blocks: "阻塞",
    replaces: "替代",
    derived_from: "派生"
  };
  return model.designEdges
    .filter((edge) => edge.from === nodeId || edge.to === nodeId)
    .slice(0, 4)
    .map((edge) => {
      const relation = relationLabels[edge.type] ?? edge.type;
      const other = edge.from === nodeId ? edge.to : edge.from;
      const otherTitle = titles.get(other) ?? other;
      return edge.from === nodeId ? `${relation} → ${otherTitle}` : `${otherTitle} ${relation} → 本节点`;
    });
}

