import { BalanceLabService } from "./balance-lab-service.js";
import { GodotAdapter } from "../adapters/godot.js";
import { FoundryDatabase } from "./database.js";
import { EvidenceService } from "./evidence.js";
import { ExperimentService } from "./experiment.js";
import { GraphState } from "./graph.js";
import { IterationService } from "./iteration.js";
import { LabSessionRecord, LabSignal } from "./lab-kernel.js";
import { MicroLabService } from "./micro-lab-service.js";
import { MicroLabRunResult } from "./microlab.js";
import { analyzeSimulation } from "./simulation.js";
import { solveJugPuzzle } from "./balance-lab.js";
import type { LabPlugin } from "./mechanism-plugin.js";

export type LabCapabilities = {
  autoRun: boolean;
  strategySandbox: boolean;
  windowCapture: boolean;
  scriptedCapture: boolean;
  reviewAndDecide: boolean;
};

export type LabDescriptor = {
  id: string;
  label: string;
  shortLabel: string;
  mechanismKind: string;
  description: string;
  controls: string;
  capabilities: LabCapabilities;
  active: boolean;
};

export type LabSummaryCard = { label: string; value: string };
export type LabTimelineItem = { label: string; detail: string; tone: "neutral" | "good" | "bad" };

export type LabSessionView = {
  labId: string;
  labLabel: string;
  driverLabel: string;
  scriptBoundary: string;
  controls: string;
  session: any;
  summaryCards: LabSummaryCard[];
  timeline: LabTimelineItem[];
};

export type LabStrategyRow = {
  id: string;
  label: string;
  description: string;
  cells: Record<string, string>;
  highlight: "best" | "safest" | null;
};

export type LabStrategyView = {
  labId: string;
  modelVersion: string;
  label: string;
  subtitle: string;
  columns: Array<{ key: string; label: string }>;
  rows: LabStrategyRow[];
  flags: Array<{ code: string; severity: "hard" | "warning" | "advisory"; title: string; message: string; fix: string }>;
  note: string;
  defaultPolicy: string | null;
};

export type LabRuntime = {
  getSession(id: string): any;
  screenshotPath(id: string, kind: "start" | "result"): string | null;
  listSessions(projectId: string, experimentId?: string): any[];
  runAuto?: (scenarioId: string, policy?: string) => MicroLabRunResult;
  runScriptedTrace(experimentId: string, policy?: string): any;
  launchWindow(scenarioId: string, experimentId: string): any;
  reviewSession(sessionId: string): Promise<any>;
  decideSession(
    sessionId: string,
    input: { decision: "confirm" | "override"; signal?: LabSignal }
  ): Promise<any>;
  promoteSession(sessionId: string, input: { signal: LabSignal; quote?: string }): any;
};

export type LabRuntimeDeps = {
  database: FoundryDatabase;
  iterations: IterationService;
  evidence: EvidenceService;
  godot: GodotAdapter;
  rootDir: string;
  experiments: ExperimentService;
};

export type LabContribution = {
  descriptor: Omit<LabDescriptor, "active">;
  createRuntime(deps: LabRuntimeDeps): LabRuntime;
  strategy?: (state: GraphState) => Omit<LabStrategyView, "labId"> | null;
  present(session: LabSessionRecord): Omit<LabSessionView, "labId" | "labLabel" | "controls">;
};

export type LabRegistration = {
  descriptor: Omit<LabDescriptor, "active">;
  runtime: LabRuntime;
  strategy?: (state: GraphState) => Omit<LabStrategyView, "labId"> | null;
  present(session: LabSessionRecord): Omit<LabSessionView, "labId" | "labLabel" | "controls">;
};

const heatActionLabels: Record<string, string> = {
  attack: "攻击",
  wait: "停手",
  release: "释放",
  restart: "重开"
};

const jugActionLabels: Record<string, string> = {
  fill_a: "填满大壶",
  empty_a: "倒空大壶",
  pour_a_b: "大→小",
  fill_b: "填满小壶",
  empty_b: "倒空小壶",
  pour_b_a: "小→大",
  restart: "重开"
};

const pulseActionLabels: Record<string, string> = {
  strike: "敲击",
  restart: "重开"
};

export class LabRegistry {
  private readonly registrations: LabRegistration[];

  constructor(registrations: LabRegistration[]) {
    this.registrations = registrations;
  }

  static presentHeat(session: LabSessionRecord): Omit<LabSessionView, "labId" | "labLabel" | "controls"> {
    const summary = session.summary ?? {};
    const actions = (session.trace?.actions ?? []) as Array<Record<string, any>>;
    return {
      driverLabel: session.driverMode === "human" ? "真实窗口输入" : "脚本自检",
      scriptBoundary: "脚本自检只证明采集、校验与绑定链路真实运行；脚本回放不能转成真人行为证据。",
      session,
      summaryCards: [
        { label: "用时", value: `${summary.elapsedSeconds ?? 0}s` },
        { label: "动作", value: String(summary.actionCount ?? 0) },
        { label: "攻击", value: String(summary.attacks ?? 0) },
        { label: "停手", value: String(summary.waits ?? 0) },
        { label: "破绽释放", value: String(summary.openingReleases ?? 0) },
        { label: "无效释放", value: String(summary.rejectedReleases ?? 0) },
        { label: "过热", value: String(summary.overheats ?? 0) },
        { label: "伤害", value: String(summary.finalDamage ?? 0) }
      ],
      timeline: actions.slice(0, 48).map((action) => {
        let label = heatActionLabels[String(action.action)] ?? String(action.action);
        let tone: LabTimelineItem["tone"] = "neutral";
        if (action.action === "attack" && action.overheated) {
          label = "过热中断";
          tone = "bad";
        } else if (action.action === "release" && !action.accepted) {
          label = "无效释放";
          tone = "bad";
        } else if (action.action === "release" && action.opening) {
          label = "破绽释放";
          tone = "good";
        }
        return {
          label,
          detail: `热${Math.round(Number(action.heatAfter ?? 0))} · ${(Number(action.elapsedMs ?? 0) / 1000).toFixed(1)}s`,
          tone
        };
      })
    };
  }

  static presentJug(session: LabSessionRecord): Omit<LabSessionView, "labId" | "labLabel" | "controls"> {
    const summary = session.summary ?? {};
    const actions = (session.trace?.actions ?? []) as Array<Record<string, any>>;
    return {
      driverLabel: session.driverMode === "human" ? "真实窗口输入 · 双壶量水" : "脚本自检 · 双壶量水",
      scriptBoundary: "脚本自检只证明双壶规则、Godot 适配器和轨迹链可运行；不能转成真人行为证据。",
      session,
      summaryCards: [
        { label: "用时", value: `${summary.elapsedSeconds ?? 0}s` },
        { label: "动作", value: String(summary.actionCount ?? 0) },
        { label: "有效", value: String(summary.acceptedActions ?? 0) },
        { label: "无效", value: String(summary.invalidActions ?? 0) },
        { label: "重开", value: String(summary.restarts ?? 0) },
        { label: "实际回合", value: String(summary.finalTurns ?? 0) },
        { label: "最优回合", value: String(summary.optimalTurns ?? 0) },
        { label: "结果", value: summary.solved ? "解出" : "未解" }
      ],
      timeline: actions.slice(0, 48).map((action) => ({
        label: jugActionLabels[String(action.action)] ?? String(action.action),
        detail: `${action.stateAfter?.a ?? "?"}/${action.stateAfter?.b ?? "?"} · ${(Number(action.elapsedMs ?? 0) / 1000).toFixed(1)}s`,
        tone: action.solved ? "good" : action.accepted === false ? "bad" : "neutral"
      }))
    };
  }

  static presentPulse(session: LabSessionRecord): Omit<LabSessionView, "labId" | "labLabel" | "controls"> {
    const summary = session.summary ?? {};
    const actions = (session.trace?.actions ?? []) as Array<Record<string, any>>;
    return {
      driverLabel: session.driverMode === "human" ? "真实窗口输入 · 节拍时机" : "脚本自检 · 节拍时机",
      scriptBoundary: "脚本自检只证明节拍规则、Godot 适配器和轨迹链可运行；不能转成真人行为证据。",
      session,
      summaryCards: [
        { label: "用时", value: `${summary.elapsedSeconds ?? 0}s` },
        { label: "动作", value: String(summary.actionCount ?? 0) },
        { label: "敲击", value: String(summary.strikes ?? 0) },
        { label: "命中", value: String(summary.hits ?? 0) },
        { label: "失误", value: String(summary.misses ?? 0) },
        { label: "命中率", value: `${Math.round(Number(summary.hitRate ?? 0) * 100)}%` },
        { label: "目标", value: String(summary.requiredHits ?? 0) },
        { label: "结果", value: summary.completed ? "完成" : "未完成" }
      ],
      timeline: actions.slice(0, 48).map((action) => ({
        label: action.action === "strike" ? (action.hit ? "命中时机" : "时机失误") : pulseActionLabels[String(action.action)] ?? String(action.action),
        detail: action.phase !== undefined ? `相位 ${Number(action.phase).toFixed(2)} · ${(Number(action.elapsedMs ?? 0) / 1000).toFixed(1)}s` : `${(Number(action.elapsedMs ?? 0) / 1000).toFixed(1)}s`,
        tone: action.action === "strike" ? (action.hit ? "good" : "bad") : "neutral"
      }))
    };
  }

  static heatStrategy(state: GraphState): Omit<LabStrategyView, "labId"> | null {
    const report = analyzeSimulation(state);
    if (!report) return null;
    return {
      modelVersion: report.modelVersion,
      label: report.label,
      subtitle: `${report.horizon} 回合确定性策略预演。只检查规则与数值退化，不冒充真人体验。`,
      columns: [
        { key: "damage", label: "伤害" },
        { key: "damagePerTurn", label: "每回合" },
        { key: "releases", label: "释放" },
        { key: "waits", label: "停手" },
        { key: "overheats", label: "过热" }
      ],
      rows: report.strategies.map((strategy) => ({
        id: strategy.id,
        label: strategy.label,
        description:
          strategy.id === report.bestDamageStrategyId
            ? "最高伤害"
            : strategy.id === report.safestStrategyId
              ? "最安全"
              : strategy.description,
        cells: {
          damage: String(strategy.damage),
          damagePerTurn: String(strategy.damagePerTurn),
          releases: String(strategy.releases),
          waits: String(strategy.waits),
          overheats: String(strategy.overheats)
        },
        highlight:
          strategy.id === report.bestDamageStrategyId
            ? "best"
            : strategy.id === report.safestStrategyId
              ? "safest"
              : null
      })),
      flags: report.flags,
      note: report.note,
      defaultPolicy: report.parameters.openingEvery > 0 ? "opening_safe" : "threshold_85"
    };
  }

  static jugStrategy(state: GraphState): Omit<LabStrategyView, "labId"> | null {
    const mechanic = state.nodes.find(
      (node) =>
        node.type === "mechanic" &&
        (node.data.simulation as Record<string, unknown> | undefined)?.kind === "jug_puzzle"
    );
    if (!mechanic) return null;
    const raw = mechanic.data.simulation as Record<string, unknown>;
    const parameters = {
      kind: "jug_puzzle" as const,
      capacityA: Number(raw.capacityA ?? 5),
      capacityB: Number(raw.capacityB ?? 3),
      target: Number(raw.target ?? 4),
      maxTurns: Number(raw.maxTurns ?? 8)
    };
    const solution = solveJugPuzzle(parameters);
    return {
      modelVersion: "jug-bfs-v1",
      label: `${parameters.capacityA}/${parameters.capacityB} 双壶量水 · 最短路径`,
      subtitle: "BFS 只给出规则空间中的最短解，不证明玩家能理解步骤或感到有趣。",
      columns: [
        { key: "turns", label: "最少回合" },
        { key: "limit", label: "回合上限" },
        { key: "path", label: "一条最短动作序列" }
      ],
      rows: [
        {
          id: "bfs_optimal",
          label: "BFS 最短解",
          description: solution ? "可解" : "当前参数在上限内无解",
          cells: {
            turns: solution ? String(solution.length) : "—",
            limit: String(parameters.maxTurns),
            path: solution ? solution.join(" → ") : "无"
          },
          highlight: solution ? "best" : null
        }
      ],
      flags: solution
        ? [
            {
              code: "GF-JUG-SOLVABLE",
              severity: "advisory",
              title: "谜题在上限内可解",
              message: `最短解为 ${solution.length} 回合，上限为 ${parameters.maxTurns}。`,
              fix: "仍需真人轨迹验证可读性、规划行为和是否只是碰巧解出。"
            }
          ]
        : [
            {
              code: "GF-JUG-UNSOLVABLE",
              severity: "hard",
              title: "当前参数在上限内无解",
              message: "BFS 遍历完合法状态空间仍未达到目标水量。",
              fix: "提高回合上限、调整容量或目标水量，再用 Godot 运行。"
            }
          ],
      note: "确定性 BFS 只排序合法动作空间，不代表玩家体验或最终难度。",
      defaultPolicy: solution ? "optimal" : null
    };
  }

  static fromPlugins(plugins: LabPlugin[], deps: LabRuntimeDeps): LabRegistry {
    return new LabRegistry(
      plugins.map((plugin) => ({
        descriptor: plugin.lab.descriptor,
        runtime: plugin.lab.createRuntime(deps),
        strategy: plugin.lab.strategy,
        present: plugin.lab.present
      }))
    );
  }

  private supportsState(kind: string, state: GraphState): boolean {
    return state.nodes.some(
      (node) =>
        node.type === "mechanic" &&
        node.status === "active" &&
        (node.data.simulation as Record<string, unknown> | undefined)?.kind === kind
    );
  }

  descriptors(state?: GraphState): LabDescriptor[] {
    return this.registrations.map((registration) => ({
      ...registration.descriptor,
      active: state ? this.supportsState(registration.descriptor.mechanismKind, state) : false
    }));
  }

  get(id: string): LabRuntime {
    const registration = this.registrations.find((item) => item.descriptor.id === id);
    if (!registration) throw new Error(`Unknown lab adapter: ${id}`);
    return registration.runtime;
  }

  screenshot(id: string, kind: "start" | "result"): string | null {
    for (const registration of this.registrations) {
      try {
        return registration.runtime.screenshotPath(id, kind);
      } catch {
        // Session belongs to another lab registration; continue lookup.
      }
    }
    return null;
  }

  extend(registration: LabRegistration): LabRegistry {
    if (this.registrations.some((item) => item.descriptor.id === registration.descriptor.id)) {
      throw new Error(`Lab adapter already registered: ${registration.descriptor.id}`);
    }
    return new LabRegistry([...this.registrations, registration]);
  }

  private registration(id: string): LabRegistration {
    const registration = this.registrations.find((item) => item.descriptor.id === id);
    if (!registration) throw new Error(`Unknown lab adapter: ${id}`);
    return registration;
  }

  listSessions(projectId: string, experimentId?: string): LabSessionView[] {
    return this.registrations.flatMap((registration) => {
      const sessions = registration.runtime.listSessions(projectId, experimentId) as LabSessionRecord[];
      return sessions.map((session) => ({
        labId: registration.descriptor.id,
        labLabel: registration.descriptor.label,
        controls: registration.descriptor.controls,
        ...registration.present(session)
      }));
    });
  }

  strategyForState(state: GraphState): LabStrategyView | null {
    const registration = this.registrations.find(
      (item) => this.supportsState(item.descriptor.mechanismKind, state) && item.strategy
    );
    if (!registration?.strategy) return null;
    const strategy = registration.strategy(state);
    return strategy ? { labId: registration.descriptor.id, ...strategy } : null;
  }

  runAuto(id: string, scenarioId: string, policy?: string): MicroLabRunResult {
    const runtime = this.get(id);
    if (!runtime.runAuto) throw new Error(`Lab ${id} does not support standalone policy runs.`);
    return runtime.runAuto(scenarioId, policy);
  }
}
