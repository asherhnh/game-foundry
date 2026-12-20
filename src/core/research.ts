import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { GraphService } from "./graph.js";
import type { GateEvaluationContext } from "./rules.js";

const RESEARCH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_COMPARABLES = 3;

export const ResearchFindingSchema = z.object({
  id: z.string(),
  category: z.enum(["market_pattern", "opportunity", "risk", "positioning", "scope"]),
  statement: z.string(),
  basis: z.enum(["fact", "inference"]),
  confidence: z.number().min(0).max(1),
  sourceIds: z.array(z.string()).default([])
});
export type ResearchFinding = z.infer<typeof ResearchFindingSchema>;

export const ResearchSourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().url(),
  publisher: z.string(),
  sourceType: z.literal("steam_store"),
  fetchedAt: z.string(),
  contentSha256: z.string(),
  excerpt: z.string(),
  snapshot: z.record(z.unknown())
});
export type ResearchSource = z.infer<typeof ResearchSourceSchema>;

export const ResearchComparableSchema = z.object({
  appId: z.string(),
  title: z.string(),
  url: z.string().url(),
  sourceId: z.string(),
  developers: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  releaseDate: z.string().nullable().default(null),
  comingSoon: z.boolean().default(false),
  isFree: z.boolean().default(false),
  priceUsd: z.number().nonnegative().nullable().default(null),
  discountPercent: z.number().int().min(0).max(100).default(0),
  genres: z.array(z.string()).default([]),
  categories: z.array(z.string()).default([]),
  recommendationsTotal: z.number().int().nonnegative().nullable().default(null),
  shortDescription: z.string().default("")
});
export type ResearchComparable = z.infer<typeof ResearchComparableSchema>;

export type ResearchRecommendation = "proceed" | "narrow" | "insufficient";
export type ResearchDecision = "proceed" | "narrow" | "stop";
export type ResearchStatus = "ready" | "insufficient" | "approved" | "narrowed" | "stopped" | "superseded";

export type ResearchBrief = {
  id: string;
  projectId: string;
  idea: string;
  query: string;
  inputDigest: string;
  status: ResearchStatus;
  recommendation: ResearchRecommendation;
  recommendationLabel: string;
  recommendationReason: string;
  strongestCounterargument: string;
  nextValidation: string;
  sources: ResearchSource[];
  comparables: ResearchComparable[];
  findings: ResearchFinding[];
  decision: ResearchDecision | null;
  decisionNote: string;
  decidedAt: string | null;
  createdAt: string;
  validUntil: string;
  stale: boolean;
};

export type ResearchState = {
  tracked: boolean;
  brief: ResearchBrief | null;
  historyCount: number;
  researchApproved: boolean;
  g0ApprovalFresh: boolean;
  requiredNodeTypes: string[];
  missingNodeTypes: string[];
  canConfirmG0: boolean;
};

export type ResearchDirectorContext = {
  briefId: string;
  idea: string;
  query: string;
  status: ResearchStatus;
  decision: ResearchDecision | null;
  decisionNote: string;
  stale: boolean;
  recommendation: ResearchRecommendation;
  strongestCounterargument: string;
  comparables: Array<{
    title: string;
    priceUsd: number | null;
    releaseDate: string | null;
    genres: string[];
    recommendationsTotal: number | null;
  }>;
  findings: Array<{
    category: string;
    statement: string;
    basis: "fact" | "inference";
    confidence: number;
    sourceIds: string[];
  }>;
};

export type ResearchConnector = {
  searchComparables(query: string, limit: number): Promise<{
    sources: ResearchSource[];
    comparables: ResearchComparable[];
    warnings: string[];
  }>;
};

type ResearchBriefRow = {
  id: string;
  project_id: string;
  idea: string;
  query: string;
  input_digest: string;
  status: ResearchStatus;
  recommendation: ResearchRecommendation;
  recommendation_label: string;
  recommendation_reason: string;
  strongest_counterargument: string;
  next_validation: string;
  sources_json: string;
  comparables_json: string;
  findings_json: string;
  decision: ResearchDecision | null;
  decision_note: string;
  decided_at: string | null;
  created_at: string;
  valid_until: string;
};

const G0_REQUIRED_TYPES = ["charter", "promise", "pillar", "loop"];
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "game",
  "games",
  "indie",
  "play",
  "about",
  "一个",
  "玩家",
  "游戏",
  "独立",
  "体验"
]);

function hashJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function plainText(value: unknown): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function formatUsd(value: number): string {
  return `$${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2)}`;
}

function parseReleaseTime(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

export function planSteamQueries(
  input: { idea?: string; query?: string },
  state: ReturnType<GraphService["getState"]>
): { idea: string; queries: string[] } {
  const graphText = [
    state.project.name,
    state.project.description,
    ...state.nodes.flatMap((node) => [node.title, node.subtitle, JSON.stringify(node.data)])
  ].join(" ");
  const idea = input.idea?.trim() || state.project.description.trim() || state.project.name;
  const explicit = input.query?.trim();
  if (explicit) return { idea, queries: [explicit] };
  const combined = `${idea} ${graphText}`.toLowerCase();
  const genreRules: Array<[RegExp, string]> = [
    [/roguelike|roguelite|肉鸽|幸存者/, "roguelike"],
    [/deckbuilder|deck.?build|卡牌构筑|牌组/, "deckbuilder"],
    [/metroidvania|银河城/, "metroidvania"],
    [/rhythm|timing|节拍|节奏|音游/, "rhythm"],
    [/puzzle|解谜|谜题|量水/, "puzzle"],
    [/farming|农场|种田/, "farming sim"],
    [/management|经营|模拟经营/, "management"],
    [/horror|恐怖/, "horror"],
    [/platformer|platform|平台跳跃|跳跃/, "platformer"],
    [/visual novel|视觉小说|文字冒险/, "visual novel"],
    [/strategy|战棋|策略/, "strategy"],
    [/action|战斗|攻击|动作|heat|过熱|过热/, "action roguelike"]
  ];
  const queries: string[] = [];
  for (const [pattern, query] of genreRules) {
    if (pattern.test(combined)) queries.push(query);
  }
  const latin = combined
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
  if (latin.length) queries.push(latin.slice(0, 3).join(" "));
  queries.push(state.project.name);
  return { idea, queries: [...new Set(queries.filter(Boolean))].slice(0, 2) };
}

export class SteamResearchConnector implements ResearchConnector {
  constructor(
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    private readonly clock: () => Date = () => new Date()
  ) {}

  private async fetchJson(url: string): Promise<unknown> {
    const response = await this.fetchImpl(url, {
      headers: {
        accept: "application/json",
        "user-agent": "GameFoundry/0.1 local research connector"
      },
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) throw new Error(`Steam 公共接口返回 ${response.status}。`);
    return response.json();
  }

  async searchComparables(query: string, limit: number): Promise<{
    sources: ResearchSource[];
    comparables: ResearchComparable[];
    warnings: string[];
  }> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) throw new Error("调研检索词不能为空。");
    const search = (await this.fetchJson(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(normalizedQuery)}&cc=US&l=en`
    )) as { items?: Array<{ id?: number; name?: string }> };
    const candidates = uniqueBy(
      (search.items ?? [])
        .filter((item) => Number.isInteger(item.id) && Boolean(item.name))
        .map((item) => ({ id: String(item.id), name: String(item.name) })),
      (item) => item.id
    ).slice(0, Math.max(limit + 2, 6));
    const fetchedAt = this.clock().toISOString();
    const warnings: string[] = [];
    const settled = await Promise.all(
      candidates.map(async (candidate) => {
        try {
          const payload = (await this.fetchJson(
            `https://store.steampowered.com/api/appdetails?appids=${candidate.id}&cc=US&l=en`
          )) as Record<
            string,
            {
              success?: boolean;
              data?: {
                name?: string;
                type?: string;
                short_description?: string;
                developers?: string[];
                publishers?: string[];
                genres?: Array<{ description?: string }>;
                categories?: Array<{ description?: string }>;
                release_date?: { date?: string; coming_soon?: boolean };
                is_free?: boolean;
                price_overview?: {
                  initial?: number;
                  final?: number;
                  discount_percent?: number;
                };
                recommendations?: { total?: number };
                platforms?: { windows?: boolean; mac?: boolean; linux?: boolean };
              };
            }
          >;
          const detail = payload[candidate.id];
          if (!detail?.success || !detail.data || detail.data.type !== "game") {
            warnings.push(`Steam app ${candidate.id} 未返回可比较的游戏条目。`);
            return null;
          }
          const data = detail.data;
          const title = plainText(data.name || candidate.name);
          const shortDescription = plainText(data.short_description);
          const developers = (data.developers ?? []).map(plainText).filter(Boolean);
          const publishers = (data.publishers ?? []).map(plainText).filter(Boolean);
          const genres = (data.genres ?? []).map((item) => plainText(item.description)).filter(Boolean);
          const categories = (data.categories ?? [])
            .map((item) => plainText(item.description))
            .filter(Boolean)
            .slice(0, 12);
          const price = data.price_overview;
          const snapshot = {
            appId: candidate.id,
            name: title,
            type: data.type,
            shortDescription,
            developers,
            publishers,
            genres,
            categories,
            releaseDate: data.release_date?.date ?? null,
            comingSoon: Boolean(data.release_date?.coming_soon),
            isFree: Boolean(data.is_free),
            priceUsd: price?.initial === undefined ? null : price.initial / 100,
            finalUsd: price?.final === undefined ? null : price.final / 100,
            discountPercent: price?.discount_percent ?? 0,
            recommendationsTotal: data.recommendations?.total ?? null,
            platforms: data.platforms ?? null
          };
          const contentSha256 = hashJson(snapshot);
          const sourceId = `rs_${contentSha256.slice(0, 12)}`;
          const url = `https://store.steampowered.com/app/${candidate.id}/`;
          const source: ResearchSource = {
            id: sourceId,
            title: `${title} — Steam 商店`,
            url,
            publisher: publishers[0] ?? developers[0] ?? "Steam",
            sourceType: "steam_store",
            fetchedAt,
            contentSha256,
            excerpt: shortDescription.slice(0, 320),
            snapshot
          };
          const comparable: ResearchComparable = {
            appId: candidate.id,
            title,
            url,
            sourceId,
            developers,
            publishers,
            releaseDate: data.release_date?.date ?? null,
            comingSoon: Boolean(data.release_date?.coming_soon),
            isFree: Boolean(data.is_free),
            priceUsd: price?.initial === undefined ? null : price.initial / 100,
            discountPercent: price?.discount_percent ?? 0,
            genres,
            categories,
            recommendationsTotal: data.recommendations?.total ?? null,
            shortDescription
          };
          return { source, comparable };
        } catch (error) {
          warnings.push(`Steam app ${candidate.id} 抓取失败：${error instanceof Error ? error.message : String(error)}`);
          return null;
        }
      })
    );
    const rows = settled.filter((item): item is { source: ResearchSource; comparable: ResearchComparable } => Boolean(item));
    return {
      sources: uniqueBy(rows.map((item) => item.source), (item) => item.id),
      comparables: uniqueBy(rows.map((item) => item.comparable), (item) => item.appId).slice(0, limit),
      warnings
    };
  }
}

function analyzeComparables(
  comparables: ResearchComparable[],
  fetchedAt: string
): {
  findings: ResearchFinding[];
  recommendation: ResearchRecommendation;
  recommendationLabel: string;
  recommendationReason: string;
  strongestCounterargument: string;
  nextValidation: string;
} {
  const allSourceIds = comparables.map((item) => item.sourceId);
  const priced = comparables.filter((item) => !item.isFree && item.priceUsd !== null);
  const free = comparables.filter((item) => item.isFree);
  const prices = priced.map((item) => item.priceUsd!).sort((a, b) => a - b);
  const priceMedian = median(prices);
  const released = comparables
    .map((item) => ({ item, time: parseReleaseTime(item.releaseDate) }))
    .filter((entry): entry is { item: ResearchComparable; time: number } => entry.time !== null && !entry.item.comingSoon);
  const snapshotTime = Date.parse(fetchedAt);
  const recentCutoff = Number.isFinite(snapshotTime) ? snapshotTime - 24 * 30 * 24 * 60 * 60 * 1000 : null;
  const recentCount = recentCutoff ? released.filter((entry) => entry.time >= recentCutoff).length : 0;
  const recommendationValues = comparables
    .map((item) => item.recommendationsTotal)
    .filter((value): value is number => value !== null);
  const recommendationMedian = median(recommendationValues);
  const singlePlayer = comparables.filter((item) =>
    item.categories.some((category) => /single-player/i.test(category))
  );
  const multiplayer = comparables.filter((item) =>
    item.categories.some((category) => /multi-player|co-op|online co-op/i.test(category))
  );
  const findings: ResearchFinding[] = [
    ResearchFindingSchema.parse({
      id: "finding:sample",
      category: "market_pattern",
      statement: `本次快照于 ${fetchedAt} 抓取 ${comparables.length} 个 Steam 美国区商店游戏条目；它是搜索词下的顶部样本，不是全市场规模。`,
      basis: "fact",
      confidence: 1,
      sourceIds: allSourceIds
    })
  ];
  if (prices.length) {
    findings.push(
      ResearchFindingSchema.parse({
        id: "finding:price",
        category: "positioning",
        statement: `${priced.length} 款付费样本的原价中位数为 ${formatUsd(priceMedian!)}，区间 ${formatUsd(prices[0])}–${formatUsd(prices.at(-1)!)}；另有 ${free.length} 款免费样本。`,
        basis: "fact",
        confidence: 1,
        sourceIds: priced.map((item) => item.sourceId)
      })
    );
  }
  if (released.length) {
    findings.push(
      ResearchFindingSchema.parse({
        id: "finding:recency",
        category: "market_pattern",
        statement: `有明确上线日期的 ${released.length} 款样本中，${recentCount} 款位于最近 24 个月；其余是更早持续获得曝光的作品。`,
        basis: "fact",
        confidence: 1,
        sourceIds: released.map((entry) => entry.item.sourceId)
      })
    );
  }
  if (recommendationValues.length) {
    findings.push(
      ResearchFindingSchema.parse({
        id: "finding:attention",
        category: "market_pattern",
        statement: `${recommendationValues.length} 款样本公开显示 Steam 用户推荐总数，中位数为 ${Math.round(recommendationMedian!)}；推荐数不是销量或利润。`,
        basis: "fact",
        confidence: 1,
        sourceIds: comparables
          .filter((item) => item.recommendationsTotal !== null)
          .map((item) => item.sourceId)
      })
    );
  }
  findings.push(
    ResearchFindingSchema.parse({
      id: "finding:scope",
      category: "scope",
      statement: `${singlePlayer.length}/${comparables.length} 款样本标注单人模式，${multiplayer.length}/${comparables.length} 款标注多人或合作；商店标签只能提示常见交付形状，不能代替实际试玩。`,
      basis: "fact",
      confidence: 1,
      sourceIds: allSourceIds
    })
  );
  const multiplayerShare = comparables.length ? multiplayer.length / comparables.length : 0;
  const attentionHeavy = (recommendationMedian ?? 0) >= 5000;
  if (comparables.length >= MIN_COMPARABLES) {
    findings.push(
      ResearchFindingSchema.parse({
        id: "finding:opportunity",
        category: "opportunity",
        statement:
          "检索词下存在一组已上架的同类产品，说明玩家已能理解这种交付形状；但这只证明“不是空白”，没有证明你的具体钩子会被选择。",
        basis: "inference",
        confidence: 0.62,
        sourceIds: allSourceIds
      })
    );
    if (attentionHeavy) {
      findings.push(
        ResearchFindingSchema.parse({
          id: "finding:crowding",
          category: "risk",
          statement:
            "头部样本已有较高用户推荐积累，说明品类注意力向成熟作品集中；新作必须用一句话说清与这些样本不同的玩家决策或体验瞬间。",
          basis: "inference",
          confidence: 0.7,
          sourceIds: comparables
            .filter((item) => (item.recommendationsTotal ?? 0) >= 5000)
            .map((item) => item.sourceId)
        })
      );
    }
    if (multiplayerShare >= 0.4) {
      findings.push(
        ResearchFindingSchema.parse({
          id: "finding:multiplayer",
          category: "risk",
          statement:
            "样本中多人或合作标签占比较高；单人项目应明确回避多人内容预期，或把单机完整体验作为定位边界。",
          basis: "inference",
          confidence: 0.66,
          sourceIds: multiplayer.map((item) => item.sourceId)
        })
      );
    }
  }
  if (comparables.length < MIN_COMPARABLES) {
    return {
      findings,
      recommendation: "insufficient",
      recommendationLabel: "证据不足，先补检索词或来源",
      recommendationReason: `当前只抓到 ${comparables.length} 个有效游戏条目，少于最低 ${MIN_COMPARABLES} 个；不能用空结果或泛化印象代替品类样本。`,
      strongestCounterargument: "检索不到足够样本，既可能是细分开创，也可能只是关键词错误；现在无法区分二者。",
      nextValidation: "换用玩家会实际搜索的品类词、近义词或英文品类名重新运行；仍不足时再人工补充可信来源。"
    };
  }
  const shouldNarrow = multiplayerShare >= 0.5;
  return {
    findings,
    recommendation: shouldNarrow ? "narrow" : "proceed",
    recommendationLabel: shouldNarrow ? "先缩范围，再带条件进入 G0" : "带反证进入 G0",
    recommendationReason: shouldNarrow
      ? "商店样本提示了多人预期或免费价格锚点，先写成范围约束比直接扩做更稳。"
      : "已形成可比较的价格、上线时间和用户注意力基线；下一步不是继续写市场报告，而是把差异点写成可被原型否定的假设。",
    strongestCounterargument:
      "Steam 商店搜索只反映特定地区、语言和搜索词下的顶部曝光，不含销量、愿望单、留存、成本或利润；它不能证明这个方向会赚钱。",
    nextValidation:
      "在 G0 把最强反证写成一条可证伪的玩家承诺，并在 G1 用可玩原型观察目标玩家是否出现预设行为；调研结论不能代替真实试玩。"
  };
}

export class ResearchService {
  private briefReadyListener?: (projectId: string, briefId: string) => void;

  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService,
    private readonly connector: ResearchConnector = new SteamResearchConnector(),
    private readonly clock: () => Date = () => new Date(),
    private readonly ttlMs: number = RESEARCH_TTL_MS
  ) {}

  private rowToBrief(row: ResearchBriefRow): ResearchBrief {
    const now = this.clock().getTime();
    const stale = now > Date.parse(row.valid_until);
    return {
      id: row.id,
      projectId: row.project_id,
      idea: row.idea,
      query: row.query,
      inputDigest: row.input_digest,
      status: row.status,
      recommendation: row.recommendation,
      recommendationLabel: row.recommendation_label,
      recommendationReason: row.recommendation_reason,
      strongestCounterargument: row.strongest_counterargument,
      nextValidation: row.next_validation,
      sources: parseJson<ResearchSource[]>(row.sources_json, []),
      comparables: parseJson<ResearchComparable[]>(row.comparables_json, []),
      findings: parseJson<ResearchFinding[]>(row.findings_json, []),
      decision: row.decision,
      decisionNote: row.decision_note,
      decidedAt: row.decided_at,
      createdAt: row.created_at,
      validUntil: row.valid_until,
      stale
    };
  }

  private latestRow(projectId: string): ResearchBriefRow | undefined {
    return this.database.db
      .prepare("SELECT * FROM research_briefs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(projectId) as ResearchBriefRow | undefined;
  }

  latest(projectId: string): ResearchBrief | null {
    const row = this.latestRow(projectId);
    return row ? this.rowToBrief(row) : null;
  }

  private g0SubjectDigest(projectId: string): string {
    const state = this.graph.getState(projectId);
    const subjects = state.nodes.filter(
      (node) => node.status === "active" && G0_REQUIRED_TYPES.includes(node.type)
    );
    return hashJson({
      nodes: subjects.map((node) => ({
        id: node.id,
        type: node.type,
        title: node.title,
        subtitle: node.subtitle,
        data: node.data
      })),
      edges: state.edges.filter(
        (edge) =>
          subjects.some((node) => node.id === edge.from) &&
          subjects.some((node) => node.id === edge.to)
      )
    });
  }

  private approvalFresh(projectId: string, briefId: string): boolean {
    const approval = this.database.db
      .prepare(
        `SELECT subject_digest FROM gate_approvals
         WHERE project_id = ? AND gate = 'G0' AND research_brief_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(projectId, briefId) as { subject_digest: string } | undefined;
    return Boolean(approval && approval.subject_digest === this.g0SubjectDigest(projectId));
  }

  gateContext(projectId: string): GateEvaluationContext {
    const project = this.graph.getProject(projectId);
    if (project.isSample) return { tracked: false };
    const row = this.latestRow(projectId);
    if (!row) {
      return {
        tracked: true,
        researchStatus: "missing",
        researchApproved: false,
        g0ApprovalFresh: false,
        researchBriefId: null
      };
    }
    const stale = this.clock().getTime() > Date.parse(row.valid_until);
    const researchApproved =
      !stale && (row.status === "approved" || row.status === "narrowed") && Boolean(row.decision);
    const state =
      stale && researchApproved
        ? "stale"
        : row.status === "insufficient"
          ? "insufficient"
          : row.status === "approved" || row.status === "narrowed"
            ? researchApproved
              ? "approved"
              : "stale"
            : row.status === "stopped"
              ? "stopped"
              : "ready";
    return {
      tracked: true,
      researchStatus: state,
      researchApproved,
      g0ApprovalFresh: researchApproved && this.approvalFresh(projectId, row.id),
      researchBriefId: row.id
    };
  }

  stateFor(projectId: string): ResearchState {
    const latest = this.latest(projectId);
    const context = this.gateContext(projectId);
    const state = this.graph.getState(projectId);
    const missingNodeTypes = G0_REQUIRED_TYPES.filter(
      (type) => !state.nodes.some((node) => node.type === type && node.status === "active")
    );
    const count = this.database.db
      .prepare("SELECT COUNT(*) AS count FROM research_briefs WHERE project_id = ?")
      .get(projectId) as { count: number };
    return {
      tracked: context.tracked,
      brief: latest,
      historyCount: Number(count.count),
      researchApproved: Boolean(context.researchApproved),
      g0ApprovalFresh: Boolean(context.g0ApprovalFresh),
      requiredNodeTypes: G0_REQUIRED_TYPES,
      missingNodeTypes,
      canConfirmG0:
        context.tracked &&
        Boolean(context.researchApproved) &&
        missingNodeTypes.length === 0 &&
        !context.g0ApprovalFresh
    };
  }

  async run(projectId: string, input: { idea?: string; query?: string } = {}): Promise<ResearchState> {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读，请以它为模板新建项目后再做调研。");
    const state = this.graph.getState(projectId);
    const plan = planSteamQueries(input, state);
    const query = plan.queries[0];
    if (!query) throw new Error("无法生成 Steam 检索词，请填写品类词后重试。");
    const collected = await this.connector.searchComparables(query, 6);
    const comparables = uniqueBy(collected.comparables, (item) => item.appId).slice(0, 6);
    const sourceIds = new Set(comparables.map((item) => item.sourceId));
    const sources = uniqueBy(
      collected.sources.filter((source) => sourceIds.has(source.id)),
      (source) => source.id
    );
    const fetchedAt = sources[0]?.fetchedAt ?? this.clock().toISOString();
    const analysis = analyzeComparables(comparables, fetchedAt);
    const now = this.clock();
    const createdAt = now.toISOString();
    const validUntil = new Date(now.getTime() + this.ttlMs).toISOString();
    const id = `research_${randomUUID().slice(0, 10)}`;
    const inputDigest = hashJson({ idea: plan.idea, query });
    const status: ResearchStatus = comparables.length >= MIN_COMPARABLES ? "ready" : "insufficient";
    this.database.transaction(() => {
      this.database.db
        .prepare("UPDATE research_briefs SET status = 'superseded' WHERE project_id = ? AND status != 'superseded'")
        .run(projectId);
      this.database.db
        .prepare(
          `INSERT INTO research_briefs(
             id,project_id,idea,query,input_digest,status,recommendation,recommendation_label,recommendation_reason,
             strongest_counterargument,next_validation,sources_json,comparables_json,findings_json,decision,decision_note,
             decided_at,created_at,valid_until
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          id,
          projectId,
          plan.idea,
          query,
          inputDigest,
          status,
          analysis.recommendation,
          analysis.recommendationLabel,
          analysis.recommendationReason,
          analysis.strongestCounterargument,
          analysis.nextValidation,
          JSON.stringify(sources),
          JSON.stringify(comparables),
          JSON.stringify(analysis.findings),
          null,
          "",
          null,
          createdAt,
          validUntil
        );
      this.database.db
        .prepare("UPDATE projects SET stage = 'R0', updated_at = ? WHERE id = ?")
        .run(createdAt, projectId);
      this.graph.appendAudit(
        projectId,
        state.project.revision,
        "Research AI",
        "research.run",
        id,
        { query, comparables: comparables.length, sources: sources.length, recommendation: analysis.recommendation },
        createdAt
      );
    });
    const result = this.stateFor(projectId);
    try {
      this.briefReadyListener?.(projectId, id);
    } catch {
      // Board triggers are best-effort and must never break research completion.
    }
    return result;
  }

  setBriefReadyListener(listener: (projectId: string, briefId: string) => void): void {
    this.briefReadyListener = listener;
  }

  decide(projectId: string, briefId: string, decision: ResearchDecision, note = ""): ResearchState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const row = this.latestRow(projectId);
    if (!row || row.id !== briefId) throw new Error("调研结论已过期，请刷新后基于最新快照决定。");
    const brief = this.rowToBrief(row);
    if (row.status !== "ready") throw new Error("只有证据充分的当前调研快照可以决策。");
    if (brief.stale) throw new Error("调研快照已过期，请重新抓取后再决定。");
    if (decision === "narrow" && !note.trim()) throw new Error("缩范围立项必须写明一条范围限制。");
    const now = this.clock().toISOString();
    const status: ResearchStatus = decision === "proceed" ? "approved" : decision === "narrow" ? "narrowed" : "stopped";
    this.database.transaction(() => {
      this.database.db
        .prepare(
          "UPDATE research_briefs SET status = ?, decision = ?, decision_note = ?, decided_at = ? WHERE project_id = ? AND id = ?"
        )
        .run(status, decision, note.trim(), now, projectId, briefId);
      this.database.db
        .prepare("UPDATE projects SET stage = ?, updated_at = ? WHERE id = ?")
        .run(decision === "stop" ? "STOPPED" : "G0", now, projectId);
      this.graph.appendAudit(
        projectId,
        project.revision,
        "User via Research Room",
        "research.decide",
        briefId,
        { decision, note: note.trim() },
        now
      );
    });
    return this.stateFor(projectId);
  }

  confirmG0(projectId: string, briefId: string, note = ""): ResearchState {
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    const row = this.latestRow(projectId);
    if (!row || row.id !== briefId) throw new Error("当前立项依据已变化，请刷新。");
    const brief = this.rowToBrief(row);
    if (!["proceed", "narrow"].includes(brief.decision ?? "") || !["approved", "narrowed"].includes(row.status)) {
      throw new Error("先完成调研决策，再确认 G0 宪章。");
    }
    if (brief.stale) throw new Error("调研快照已过期，请重新抓取后再确认 G0。");
    const graphState = this.graph.getState(projectId);
    const missing = G0_REQUIRED_TYPES.filter(
      (type) => !graphState.nodes.some((node) => node.type === type && node.status === "active")
    );
    if (missing.length) {
      throw new Error(`G0 还不能确认：缺少 ${missing.join("、")}。请先让 Director 补全项目宪章结构。`);
    }
    const now = this.clock().toISOString();
    const digest = this.g0SubjectDigest(projectId);
    const approvalId = `approval_${randomUUID().slice(0, 10)}`;
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO gate_approvals(id,project_id,gate,subject_digest,research_brief_id,approved_by,note,created_at)
           VALUES (?,?,?,?,?,?,?,?)`
        )
        .run(approvalId, projectId, "G0", digest, briefId, "User", note.trim(), now);
      this.database.db
        .prepare("UPDATE projects SET stage = 'G1', updated_at = ? WHERE id = ?")
        .run(now, projectId);
      this.graph.appendAudit(
        projectId,
        graphState.project.revision,
        "User via Research Room",
        "gate.g0.confirm",
        approvalId,
        { researchBriefId: briefId, note: note.trim(), subjectDigest: digest },
        now
      );
    });
    return this.stateFor(projectId);
  }

  directorContext(projectId: string): ResearchDirectorContext | null {
    const brief = this.latest(projectId);
    if (!brief) return null;
    return {
      briefId: brief.id,
      idea: brief.idea,
      query: brief.query,
      status: brief.status,
      decision: brief.decision,
      decisionNote: brief.decisionNote,
      stale: brief.stale,
      recommendation: brief.recommendation,
      strongestCounterargument: brief.strongestCounterargument,
      comparables: brief.comparables.map((item) => ({
        title: item.title,
        priceUsd: item.priceUsd,
        releaseDate: item.releaseDate,
        genres: item.genres.slice(0, 5),
        recommendationsTotal: item.recommendationsTotal
      })),
      findings: brief.findings.map((finding) => ({
        category: finding.category,
        statement: finding.statement,
        basis: finding.basis,
        confidence: finding.confidence,
        sourceIds: finding.sourceIds
      }))
    };
  }
}
