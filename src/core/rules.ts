import {
  GateEvaluation,
  GateId,
  GraphEdge,
  GraphNode,
  RULE_PACK_VERSION,
  RuleFinding
} from "./schema.js";

export type EvidenceFreshness = {
  id: string;
  kind: string;
  status: string;
  fresh: boolean;
  subjectIds: string[];
};

export type GateEvaluationContext = {
  tracked: boolean;
  researchStatus?: "missing" | "ready" | "approved" | "insufficient" | "stopped" | "stale";
  researchApproved?: boolean;
  g0ApprovalFresh?: boolean;
  researchBriefId?: string | null;
  slice?: SliceGateContext;
  production?: ProductionGateContext;
  beta?: BetaGateContext;
  release?: ReleaseGateContext;
  online?: OnlineGateContext;
};

export type SliceGateContext = {
  tracked: boolean;
  started: boolean;
  contractFrozen: boolean;
  technicalVerified: boolean;
  technicalMissing: string[];
  behaviorVerified: boolean;
  behaviorSummary: string;
  echoVerified: boolean;
  echoSummary: string;
  hookRequired: boolean;
  hookVerified: boolean;
  hookSummary: string;
  qualityApproved: boolean;
  qualityReason: string;
  capacityReady: boolean;
  capacityOver: boolean;
  capacityReason: string;
};

export type ProductionGateContext = {
  tracked: boolean;
  started: boolean;
  buildCount: number;
  openWorkOrders: number;
  alphaFrozen: boolean;
  betaRiskTests: number;
  freezeBlockers: string[];
};

export type BetaGateContext = {
  tracked: boolean;
  started: boolean;
  rcFrozen: boolean;
  blockers: string[];
};

export type ReleaseGateContext = {
  tracked: boolean;
  rcReady: boolean;
  publishedVerified: boolean;
  releaseId: string | null;
  blockers: string[];
};

export type OnlineGateContext = {
  tracked: boolean;
  published: boolean;
  observationVerified: boolean;
  blockers: string[];
};

function finding(
  code: string,
  severity: RuleFinding["severity"],
  title: string,
  message: string,
  nodeIds: string[],
  fix?: string
): RuleFinding {
  return { code, severity, title, message, nodeIds, fix };
}

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function hasSignalList(value: unknown): boolean {
  return Array.isArray(value) && value.some((item) => hasText(item));
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function evidenceSupportsPillar(
  pillarId: string,
  evidence: EvidenceFreshness[],
  edges: GraphEdge[]
): boolean {
  const subjects = [...new Set(evidence.flatMap((item) => item.subjectIds))];
  for (const subject of subjects) {
    const queue = [subject];
    const visited = new Set<string>();
    while (queue.length) {
      const current = queue.shift()!;
      if (current === pillarId) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const edge of edges) {
        if (
          edge.from === current &&
          (edge.type === "produces" || edge.type === "supports") &&
          !visited.has(edge.to)
        ) {
          queue.push(edge.to);
        }
      }
    }
  }
  return false;
}

function findDependencyCycles(nodes: GraphNode[], edges: GraphEdge[]): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.type !== "depends_on" && edge.type !== "derived_from") continue;
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 0) {
        visit(next);
      } else if (s === 1) {
        const start = stack.indexOf(next);
        cycles.push([...stack.slice(start), next]);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const node of nodes) {
    if ((state.get(node.id) ?? 0) === 0) visit(node.id);
  }
  return cycles;
}

export function validateGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  evidence: EvidenceFreshness[] = []
): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const nodeIds = new Set(nodes.map((node) => node.id));

  for (const edge of edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      findings.push(
        finding(
          "GF-HARD-001",
          "hard",
          "关系指向不存在的节点",
          `${edge.id} 指向缺失节点。`,
          [edge.from, edge.to],
          "删除悬空关系或恢复目标节点。"
        )
      );
    }
  }

  for (const cycle of findDependencyCycles(nodes, edges)) {
    findings.push(
      finding(
        "GF-HARD-002",
        "hard",
        "存在循环依赖",
        `依赖闭环：${cycle.join(" → ")}`,
        cycle,
        "断开一条非必要依赖，或将共享部分抽成独立节点。"
      )
    );
  }

  for (const pillar of nodes.filter((node) => node.type === "pillar" && node.status === "active")) {
    const supported = edges.some((edge) => edge.to === pillar.id && edge.type === "supports");
    if (!supported) {
      findings.push(
        finding(
          "GF-WARN-101",
          "warning",
          "支柱没有可见支撑",
          `“${pillar.title}”还没有承诺、循环或机制支撑。`,
          [pillar.id],
          "添加 supports 关系，或删除该支柱。"
        )
      );
    }
  }

  for (const assumption of nodes.filter((node) => node.type === "assumption" && node.status === "active")) {
    const tested = edges.some(
      (edge) =>
        edge.to === assumption.id &&
        edge.type === "derived_from" &&
        nodes.some((node) => node.id === edge.from && node.type === "experiment")
    );
    if (!tested) {
      findings.push(
        finding(
          "GF-WARN-102",
          "warning",
          "关键假设没有实验",
          `“${assumption.title}”尚未转成可验证实验。`,
          [assumption.id],
          "创建一个实验，并以 derived_from 连接到该假设。"
        )
      );
    }
  }

  for (const mechanic of nodes.filter((node) => node.type === "mechanic" && node.status === "active")) {
    const attached = edges.some(
      (edge) =>
        edge.from === mechanic.id &&
        edge.type === "produces" &&
        nodes.some((node) => node.id === edge.to && node.type === "loop")
    );
    if (!attached) {
      findings.push(
        finding(
          "GF-ADV-201",
          "advisory",
          "机制尚未连到核心循环",
          `“${mechanic.title}”还没有说明它改变哪个玩家循环。`,
          [mechanic.id],
          "说明它产生的玩家行为，或标记为候选草案。"
        )
      );
    }
    if (!hasText(mechanic.data.playerVerb)) {
      findings.push(
        finding(
          "GF-WARN-202",
          "warning",
          "机制缺少玩家动词",
          `“${mechanic.title}”没有写清玩家具体做什么。`,
          [mechanic.id],
          "补充 playerVerb，例如“继续攻击还是主动停手”。"
        )
      );
    }
    if (!hasText(mechanic.data.tension)) {
      findings.push(
        finding(
          "GF-WARN-203",
          "warning",
          "机制缺少取舍或压力",
          `“${mechanic.title}”没有说明玩家在什么之间权衡。`,
          [mechanic.id],
          "补充 tension，写清时间、风险、资源或机会成本。"
        )
      );
    }
    if (!hasText(mechanic.data.feedback)) {
      findings.push(
        finding(
          "GF-WARN-204",
          "warning",
          "机制缺少可观察反馈",
          `“${mechanic.title}”没有写明玩家如何看见、听见或感知结果。`,
          [mechanic.id],
          "补充 feedback，使用游戏内预警、动画、音效、震动或状态变化。"
        )
      );
    }
  }

  const activeMechanics = nodes.filter((node) => node.type === "mechanic" && node.status === "active");
  if (activeMechanics.length > 7) {
    findings.push(
      finding(
        "GF-WARN-205",
        "warning",
        "核心机制数量过载",
        `当前有 ${activeMechanics.length} 个 active 机制，玩家需要同时理解的选择过多。`,
        activeMechanics.map((node) => node.id),
        "将非核心机制降为 draft，或合并成一个更清晰的决策。"
      )
    );
  }

  for (const pillar of nodes.filter((node) => node.type === "pillar" && node.status === "active")) {
    if (!hasText(pillar.data.observableSignal)) {
      findings.push(
        finding(
          "GF-WARN-206",
          "warning",
          "支柱缺少可观察信号",
          `“${pillar.title}”还只是一个形容词，没有说明玩家会做出什么行为。`,
          [pillar.id],
          "补充 observableSignal，例如“玩家在危险阈值前主动停手并愿意重试”。"
        )
      );
    }
  }

  for (const experiment of nodes.filter((node) => node.type === "experiment" && node.status === "active")) {
    if (!hasSignalList(experiment.data.signals)) {
      findings.push(
        finding(
          "GF-WARN-207",
          "warning",
          "实验没有预先写下信号",
          `“${experiment.title}”没有通过、失败或模糊行为，观察后容易事后解释。`,
          [experiment.id],
          "补充 signals 数组，并在试玩前锁定。"
        )
      );
    }
  }

  const scopeNodes = nodes.filter((node) => node.type === "constraint" && node.status === "active");
  const demandEnemies = nodes
    .filter((node) => node.type === "system" && node.status === "active")
    .reduce((sum, node) => sum + (numeric(node.data.enemies) ?? numeric(node.data.types) ?? 0), 0);
  const demandBosses = nodes
    .filter((node) => node.type === "system" && node.status === "active")
    .reduce((sum, node) => sum + (numeric(node.data.bosses) ?? 0), 0);
  const maxEnemies = Math.max(0, ...scopeNodes.map((node) => numeric(node.data.maxEnemies) ?? 0));
  const maxBosses = Math.max(0, ...scopeNodes.map((node) => numeric(node.data.maxBosses) ?? 0));
  if (maxEnemies > 0 && demandEnemies > maxEnemies) {
    findings.push(
      finding(
        "GF-HARD-401",
        "hard",
        "敌人类型超出范围上限",
        `系统需求 ${demandEnemies} 类敌人，约束上限为 ${maxEnemies}。`,
        scopeNodes.map((node) => node.id),
        "减少敌人类型、复用变体，或明确修改范围上限。"
      )
    );
  }
  if (maxBosses > 0 && demandBosses > maxBosses) {
    findings.push(
      finding(
        "GF-HARD-402",
        "hard",
        "Boss 数量超出范围上限",
        `系统需求 ${demandBosses} 个 Boss，约束上限为 ${maxBosses}。`,
        scopeNodes.map((node) => node.id),
        "减少 Boss 数量或明确修改范围上限。"
      )
    );
  }

  return findings;
}

export type DesignHealthStatus = "covered" | "thin" | "missing";

export type DesignHealthDimension = {
  id: string;
  label: string;
  question: string;
  status: DesignHealthStatus;
  covered: number;
  total: number;
  gaps: string[];
  fix: string;
};

function coverageStatus(covered: number, total: number): DesignHealthStatus {
  if (total === 0 || covered === 0) return "missing";
  return covered === total ? "covered" : "thin";
}

export function analyzeDesign(
  nodes: GraphNode[],
  edges: GraphEdge[],
  evidence: EvidenceFreshness[]
): { dimensions: DesignHealthDimension[]; contentBudget: { enemyTypes: number; enemyCap: number; bosses: number; bossCap: number } } {
  const mechanics = nodes.filter((node) => node.type === "mechanic" && node.status === "active");
  const pillars = nodes.filter((node) => node.type === "pillar" && node.status === "active");
  const experiments = nodes.filter((node) => node.type === "experiment" && node.status === "active");
  const loops = nodes.filter((node) => node.type === "loop" && node.status === "active");
  const constraints = nodes.filter((node) => node.type === "constraint" && node.status === "active");
  const systems = nodes.filter((node) => node.type === "system" && node.status === "active");
  const validPassed = evidence.filter((item) => item.fresh && item.status === "passed");
  const isExperimentCovered = (node: GraphNode): boolean =>
    validPassed.some((item) => {
      if (item.subjectIds.includes(node.id)) return true;
      return edges.some(
        (edge) =>
          edge.type === "validates" &&
          ((edge.from === node.id && item.subjectIds.includes(edge.to)) ||
            (edge.to === node.id && item.subjectIds.includes(edge.from)))
      );
    });
  const validPassedPlayer = validPassed.filter((item) => item.kind === "player_behavior");
  const enemyTypes = systems.reduce((sum, node) => sum + (numeric(node.data.enemies) ?? numeric(node.data.types) ?? 0), 0);
  const enemyCap = Math.max(0, ...constraints.map((node) => numeric(node.data.maxEnemies) ?? 0));
  const bosses = systems.reduce((sum, node) => sum + (numeric(node.data.bosses) ?? 0), 0);
  const bossCap = Math.max(0, ...constraints.map((node) => numeric(node.data.maxBosses) ?? 0));
  const hasNumericConstraint = constraints.some((node) => Object.values(node.data).some((value) => numeric(value) !== null));
  const scopeWithinBudget = hasNumericConstraint && !(enemyCap > 0 && enemyTypes > enemyCap) && !(bossCap > 0 && bosses > bossCap);
  const dimensions: DesignHealthDimension[] = [
    {
      id: "player_verb",
      label: "玩家动词",
      question: "玩家具体在反复做什么？",
      covered: mechanics.filter((node) => hasText(node.data.playerVerb)).length,
      total: mechanics.length,
      gaps: mechanics.filter((node) => !hasText(node.data.playerVerb)).map((node) => node.title),
      fix: "为机制补上 playerVerb。"
    },
    {
      id: "decision_tension",
      label: "取舍与压力",
      question: "玩家在什么之间权衡，为什么不能无脑选择？",
      covered: mechanics.filter((node) => hasText(node.data.tension)).length,
      total: mechanics.length,
      gaps: mechanics.filter((node) => !hasText(node.data.tension)).map((node) => node.title),
      fix: "为机制补上 tension，写清风险、时间或资源代价。"
    },
    {
      id: "feedback_readability",
      label: "反馈可读性",
      question: "玩家如何看见、听见或感觉到结果？",
      covered: mechanics.filter((node) => hasText(node.data.feedback)).length,
      total: mechanics.length,
      gaps: mechanics.filter((node) => !hasText(node.data.feedback)).map((node) => node.title),
      fix: "为机制补上 feedback，使用游戏内预警、动画、音效或状态变化。"
    },
    {
      id: "pillar_observable",
      label: "支柱可观察",
      question: "体验目标对应什么玩家行为？",
      covered: pillars.filter((node) => hasText(node.data.observableSignal)).length,
      total: pillars.length,
      gaps: pillars.filter((node) => !hasText(node.data.observableSignal)).map((node) => node.title),
      fix: "把抽象形容词改写成可观察行为。"
    },
    {
      id: "pacing_variation",
      label: "节奏变化",
      question: "体验如何从压迫、释放、变化或累计中形成节奏？",
      covered: loops.filter((node) => hasText(node.data.pacingPattern)).length,
      total: loops.length,
      gaps: loops.filter((node) => !hasText(node.data.pacingPattern)).map((node) => node.title),
      fix: "为核心循环补上 pacingPattern。"
    },
    {
      id: "experiment_signals",
      label: "实验信号",
      question: "试玩前是否锁定了通过、失败和模糊行为？",
      covered: experiments.filter((node) => hasSignalList(node.data.signals)).length,
      total: experiments.length,
      gaps: experiments.filter((node) => !hasSignalList(node.data.signals)).map((node) => node.title),
      fix: "在观察前写下行为信号。"
    },
    {
      id: "scope_budget",
      label: "内容成本",
      question: "系统和内容需求是否仍受范围上限约束？",
      covered: scopeWithinBudget ? 1 : 0,
      total: constraints.length ? 1 : 0,
      gaps: constraints.length
        ? scopeWithinBudget
          ? []
          : [`敌人 ${enemyTypes}/${enemyCap}，Boss ${bosses}/${bossCap}；存在超预算或缺少可比较上限`]
        : ["缺少带数字上限的 constraint"],
      fix: "建立敌人、关卡、文本或时长等硬上限，并把需求压回上限内。"
    },
    {
      id: "evidence_coverage",
      label: "证据覆盖",
      question: "哪些实验已经产生绑定当前修订的有效证据？",
      covered: experiments.filter(isExperimentCovered).length,
      total: experiments.length,
      gaps: experiments.filter((node) => !isExperimentCovered(node)).map((node) => node.title),
      fix: "运行对应实验并把有效证据绑定到当前修订。"
    },
    {
      id: "pillar_evidence",
      label: "支柱证据链",
      question: "玩家证据是否沿产出与支持关系支撑每个体验支柱？",
      covered: pillars.filter((pillar) => evidenceSupportsPillar(pillar.id, validPassedPlayer, edges)).length,
      total: pillars.length,
      gaps: pillars
        .filter((pillar) => !evidenceSupportsPillar(pillar.id, validPassedPlayer, edges))
        .map((pillar) => pillar.title),
      fix: "为未覆盖支柱建立玩家实验，或修正机制 produces／循环 supports／承诺 supports 的关系链。"
    }
  ].map((item) => ({ ...item, status: coverageStatus(item.covered, item.total) }));
  const contentBudget = {
    enemyTypes,
    enemyCap,
    bosses,
    bossCap
  };
  return { dimensions, contentBudget };
}

function validEvidence(evidence: EvidenceFreshness[], kinds: string[]): EvidenceFreshness[] {
  return evidence.filter(
    (item) => item.fresh && item.status === "passed" && kinds.includes(item.kind)
  );
}

export function evaluateGates(
  nodes: GraphNode[],
  edges: GraphEdge[],
  evidence: EvidenceFreshness[],
  revision: number,
  gateContext?: GateEvaluationContext
): GateEvaluation[] {
  const findings = validateGraph(nodes, edges, evidence);
  const hard = findings.filter((item) => item.severity === "hard");
  const warnings = findings.filter((item) => item.severity === "warning");
  const advisory = findings.filter((item) => item.severity === "advisory");
  const gates: GateId[] = ["G0", "G1", "G2", "G3", "G4", "G5", "G6"];
  return gates.map((gate) => {
    const blockers: RuleFinding[] = [];
    const evidenceIds: string[] = [];
    if (gate === "G0") {
      const required: Array<[string, string]> = [
        ["charter", "项目宪章"],
        ["promise", "玩家承诺"],
        ["pillar", "体验支柱"],
        ["loop", "核心循环"]
      ];
      for (const [type, label] of required) {
        if (!nodes.some((node) => node.type === type && node.status === "active")) {
          blockers.push(
            finding(
              `GF-G0-${type.toUpperCase()}`,
              "hard",
              `缺少${label}`,
              `G0 需要至少一个有效${label}。`,
              [],
              `让 Director 创建${label}节点。`
            )
          );
        }
      }
      if (gateContext?.tracked) {
        if (!gateContext.researchApproved) {
          const status = gateContext.researchStatus ?? "missing";
          const detail: Record<string, [string, string]> = {
            missing: [
              "尚未完成 R0 行业与品类调研",
              "先运行 AI 品类调研，生成带来源快照的比较样本，并由人决定推进、缩范围或停止。"
            ],
            ready: [
              "R0 调研快照尚未由人决策",
              "查看推荐、最强反证与来源快照后，在 Research Room 明确选择推进、缩范围或停止。"
            ],
            insufficient: [
              "R0 调研证据不足",
              "当前有效比较样本少于 3 个；更换品类检索词或补充可信来源后重跑，不能用空结果立项。"
            ],
            stopped: [
              "R0 决策为停止",
              "该方向已停止；只有重新调研并做出新的推进决策后才可进入 G0。"
            ],
            stale: [
              "R0 调研快照已过期",
              "外部商店快照超过有效期；重新抓取并确认，不让旧市场信息放行新立项。"
            ]
          };
          const [title, message] = detail[status] ?? detail.missing;
          blockers.push(
            finding("GF-G0-RESEARCH", "hard", title, message, [], "进入 Research Room 完成或更新 R0 调研。")
          );
        } else if (!gateContext.g0ApprovalFresh) {
          blockers.push(
            finding(
              "GF-G0-CONFIRM",
              "hard",
              "G0 宪章尚未由人确认",
              "调研通过不等于立项通过；人必须确认当前宪章、承诺、支柱与核心循环这一组立项依据。",
              [],
              "核对 G0 草案后在 Research Room 点击确认立项；宪章内容改变后需要重新确认。"
            )
          );
        }
      }
      const allBlockers = [...blockers, ...hard.filter((item) => item.code === "GF-HARD-002")];
      return {
        gate,
        status: allBlockers.length ? "blocked" : "passed",
        blockers: allBlockers,
        warnings,
        evidenceIds,
        revision,
        rulePackVersion: RULE_PACK_VERSION,
        reason: allBlockers.length
          ? blockers.some((item) => item.code === "GF-G0-RESEARCH" || item.code === "GF-G0-CONFIRM")
            ? "R0 调研或 G0 人工确认尚未完成。"
            : "项目底线尚未成型。"
          : "R0 调研、人工确认及项目宪章、承诺、支柱和核心循环齐全。"
      };
    }

    const requiredKinds =
      gate === "G1"
        ? ["technical", "player_behavior"]
        : gate === "G2"
          ? ["technical", "player_behavior", "echo"]
          : gate === "G4"
            ? ["technical", "verifier", "rights"]
            : gate === "G5"
              ? ["technical", "verifier", "rights"]
              : ["technical"];
    const valid = validEvidence(evidence, requiredKinds);
    evidenceIds.push(...valid.map((item) => item.id));
    for (const kind of requiredKinds) {
      if (!valid.some((item) => item.kind === kind)) {
        blockers.push(
          finding(
            `GF-${gate}-EVIDENCE-${kind.toUpperCase()}`,
            "hard",
            `缺少有效 ${kind} 证据`,
            `${gate} 需要绑定当前修订和环境的 ${kind} 证据。`,
            [],
            "运行相应实验或验证，并把证据绑定到当前对象与依赖。"
          )
        );
      }
    }
    if (gate === "G2" && gateContext?.slice?.tracked) {
      const slice = gateContext.slice;
      if (!slice.started) {
        blockers.push(
          finding(
            "GF-G2-SLICE",
            "hard",
            "尚未启动 G2 垂直切片",
            "G1 通过后需要在 Slice Room 冻结一个代表性垂直切片合同，不能直接沿用可丢弃原型。",
            [],
            "先通过 G1，再进入 Slice Room 启动并冻结切片合同。"
          )
        );
      } else if (!slice.contractFrozen) {
        blockers.push(
          finding(
            "GF-G2-CONTRACT",
            "hard",
            "垂直切片合同尚未冻结",
            "代表内容族、循环暴露、目标平台与输入、最终品质和排除项冻结后才能进入 G2 验收。",
            [],
            "在 Slice Room 核对 AI 草案并点击“冻结切片合同”。"
          )
        );
      }
      if (slice.started && !slice.technicalVerified) {
        blockers.push(
          finding(
            "GF-G2-PLATFORM",
            "hard",
            "目标平台与性能检查未通过",
            `当前缺少有效的切片技术检查：${slice.technicalMissing.join("、") || "平台输入或性能"}。`,
            [],
            "对冻结切片重新运行目标输入、分辨率与性能检查并记录真实结果。"
          )
        );
      }
      if (slice.started && !slice.behaviorVerified) {
        blockers.push(
          finding(
            "GF-G2-BEHAVIOR",
            "hard",
            "当前垂直切片没有新的真人行为证据",
            slice.behaviorSummary || "G1 旧证据不能替代冻结切片的真人验收；需要至少 2 名不同参与者并满足正向行为多数。",
            [],
            "在 Experiment Lab 为冻结后的当前切片建立新的 player_behavior 实验并完成真人观察。"
          )
        );
      }
      if (slice.started && !slice.echoVerified) {
        blockers.push(
          finding(
            "GF-G2-ECHO",
            "hard",
            "当前垂直切片没有新的回响证据",
            slice.echoSummary || "需要冻结后的玩家能具体说出记住的瞬间、如何向朋友描述或主动追问／展示。",
            [],
            "为当前切片建立 echo 实验并完成真人回响观察。"
          )
        );
      }
      if (slice.started && slice.hookRequired && !slice.hookVerified) {
        blockers.push(
          finding(
            "GF-G2-HOOK",
            "hard",
            "真实切片展示钩子尚未通过",
            slice.hookSummary || "商业或公开传播项目需要首次接触目标玩家对真实切片的复述、记忆、继续意愿与转述验证。",
            [],
            "用真实可玩切片而非概念图完成至少 3 名首次接触目标玩家验证。"
          )
        );
      }
      if (slice.started && !slice.qualityApproved) {
        blockers.push(
          finding(
            "GF-G2-QUALITY",
            "hard",
            "最终品质样例未获人工确认",
            slice.qualityReason || "最终品质校准必须由人完成；技术运行和 AI 评分不能代替审美与价值判断。",
            [],
            "登记来自真实切片的最终品质样例并由人确认接受、退回或缩范围。"
          )
        );
      }
      if (slice.started && (!slice.capacityReady || slice.capacityOver)) {
        blockers.push(
          finding(
            "GF-G2-CAPACITY",
            "hard",
            slice.capacityOver ? "完整版本预测超出可用产能" : "缺少可信的产能预测",
            slice.capacityReason || "产能必须来自已验收产出的实际单位成本或三档区间；超产能时先砍范围。",
            [],
            "填写实际验收单位成本或乐观／正常／悲观三档估算；正常档超期时减少剩余单位后重算。"
          )
        );
      }
    }
    if (gate === "G3" && gateContext?.production?.tracked) {
      const production = gateContext.production;
      if (!production.started) {
        blockers.push(
          finding(
            "GF-G3-ALPHA-START",
            "hard",
            "尚未启动 G3 Alpha 生产",
            "G2 通过进入 G3 后，需要建立 Alpha 周期、Beta 风险测试与首个整合构建。",
            [],
            "在 Production Room 点击启动 Alpha 生产。"
          )
        );
      } else {
        if (production.buildCount < 1) {
          blockers.push(
            finding(
              "GF-G3-BUILD",
              "hard",
              "没有通过独立验证并合入的构建",
              "Worker 草稿、未验证候选或失败产物都不算正式生产构建。",
              [],
              "完成一个 WorkOrder：隔离 Worker → Integrator 合入 → 独立 Verifier 通过。"
            )
          );
        }
        if (production.openWorkOrders > 0) {
          blockers.push(
            finding(
              "GF-G3-OPEN-WORK",
              "hard",
              "仍有未完成工作单",
              `当前还有 ${production.openWorkOrders} 个 queued／running 工作单；Alpha 冻结前必须收敛。`,
              [],
              "完成或显式取消／拒绝未完成工作单。"
            )
          );
        }
        if (production.betaRiskTests < 1) {
          blockers.push(
            finding(
              "GF-G3-BETA-RISKS",
              "hard",
              "尚未建立 Beta 风险测试清单",
              "Alpha 冻结前必须列出进入 Beta 后要验证的主要风险。",
              [],
              "在 Production Room 初始化或更新 Beta 风险测试。"
            )
          );
        }
        if (!production.alphaFrozen) {
          blockers.push(
            finding(
              "GF-G3-FREEZE",
              "hard",
              "Alpha 尚未冻结",
              production.freezeBlockers.join(" ") || "当前构建链尚未满足 Alpha 冻结条件。",
              [],
              "处理冻结阻塞后在 Production Room 点击“冻结 Alpha 并进入 G4”。"
            )
          );
        }
      }
    }
    if (gate === "G4" && gateContext?.beta?.tracked) {
      const beta = gateContext.beta;
      if (!beta.started) {
        blockers.push(
          finding(
            "GF-G4-BETA-START",
            "hard",
            "尚未启动 G4 Beta 与 RC 验收",
            "Alpha 冻结进入 G4 后，需要建立适用性测试矩阵、缺陷、授权、发布材料与玩家福祉检查。",
            [],
            "在 Beta & RC Room 启动 Beta 验收。"
          )
        );
      } else if (!beta.rcFrozen) {
        blockers.push(
          finding(
            "GF-G4-RC",
            "hard",
            "唯一 RC 尚未冻结",
            beta.blockers.join(" ") || "G4 验收项尚未全部通过。",
            [],
            "处理所有 RC 阻塞后冻结候选；冻结前不得发布。"
          )
        );
      }
    }
    if (gate === "G5" && gateContext?.release?.tracked) {
      const release = gateContext.release;
      if (!release.rcReady) {
        blockers.push(
          finding(
            "GF-G5-RC",
            "hard",
            "缺少已冻结的唯一 RC",
            "G5 只能发布通过 G4 并冻结清单的候选，不能用未冻结工作目录或口头版本发布。",
            [],
            "先完成 G4 Beta & RC 冻结。"
          )
        );
      } else if (!release.publishedVerified) {
        blockers.push(
          finding(
            "GF-G5-PUBLISH",
            "hard",
            "发布尚未完成或频道版本未核对",
            release.blockers.join(" ") || "需要人工作出 GO，并在发布后回读频道版本与包哈希。",
            [],
            "在 Release Room 准备发布包、取得人工 GO、执行发布并确认频道状态。"
          )
        );
      }
    }
    if (gate === "G6" && gateContext?.online?.tracked) {
      const online = gateContext.online;
      if (!online.published) {
        blockers.push(
          finding(
            "GF-G6-PUBLISHED",
            "hard",
            "尚无可核对的已发布版本",
            "线上迭代只能从通过 G5 并完成频道版本核对的真实发布开始。",
            [],
            "先完成 G5 发布与频道回读。"
          )
        );
      } else if (!online.observationVerified) {
        blockers.push(
          finding(
            "GF-G6-OBSERVATION",
            "hard",
            "线上观察窗口尚未完成",
            online.blockers.join(" ") || "当前已发布版本需要完成观察窗口并给出通过、回退或后续修复决定。",
            [],
            "在 Online Room 启动并关闭当前版本的观察窗口。"
          )
        );
      }
      if (online.blockers.some((item) => item.startsWith("未处置"))) {
        blockers.push(
          finding("GF-G6-INCIDENTS", "hard", "仍有关键线上事件未止损", online.blockers.join(" "), [], "执行自动回退或窄热修并核对频道。")
        );
      }
    }
    if (gate === "G1") {
      const activeExperiments = nodes.filter(
        (node) => node.type === "experiment" && node.status === "active"
      );
      const passedPlayerEvidence = valid.filter((item) => item.kind === "player_behavior");
      const coveredExperiment = activeExperiments.some((node) =>
        passedPlayerEvidence.some((item) => {
          if (item.subjectIds.includes(node.id)) return true;
          return edges.some(
            (edge) =>
              edge.type === "validates" &&
              ((edge.from === node.id && item.subjectIds.includes(edge.to)) ||
                (edge.to === node.id && item.subjectIds.includes(edge.from)))
          );
        })
      );
      if (activeExperiments.length > 0 && !coveredExperiment) {
        blockers.push(
          finding(
            "GF-G1-EXPERIMENT-COVERAGE",
            "hard",
            "有效玩家证据没有覆盖任何设计实验",
            "当前通过的玩家证据只覆盖了其它对象，不能说明意图图中的实验假设已被验证。",
            activeExperiments.map((node) => node.id),
            "运行实验图中至少一个与玩家证据主体相连的实验，或在图中修正验证关系。"
          )
        );
      }
      const activePillars = nodes.filter(
        (node) => node.type === "pillar" && node.status === "active"
      );
      const uncoveredPillars = activePillars.filter(
        (pillar) => !evidenceSupportsPillar(pillar.id, passedPlayerEvidence, edges)
      );
      if (uncoveredPillars.length > 0) {
        blockers.push(
          finding(
            "GF-G1-PILLAR-COVERAGE",
            "hard",
            "玩家证据尚未支撑全部体验支柱",
            `以下支柱没有沿 produces／supports 链连接到当前有效的通过玩家证据：${uncoveredPillars
              .map((node) => node.title)
              .join("、")}。`,
            uncoveredPillars.map((node) => node.id),
            "为未覆盖支柱建立玩家实验，或修正机制→循环→承诺→支柱的关系链。"
          )
        );
      }
    }
    blockers.push(...hard.filter((item) => item.code === "GF-HARD-002"));
    const status = blockers.length ? "blocked" : warnings.length ? "needs_decision" : "passed";
    return {
      gate,
      status,
      blockers,
      warnings,
      evidenceIds,
      revision,
      rulePackVersion: RULE_PACK_VERSION,
      reason: blockers.length
        ? "当前修订缺少必须的证据或存在硬冲突。"
        : warnings.length
          ? "技术证据齐全，但仍有需要判断的警告。"
          : "当前规则包未发现阻塞项。"
    };
  });
}

export function actionableFindings(findings: RuleFinding[]): RuleFinding[] {
  return findings.filter((item) => item.severity !== "advisory");
}
