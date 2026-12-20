import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { LabScreenshot } from "./LabScreenshot";
import { CandidateVisualDelta } from "./CandidateVisualDelta";
import { SliceRoom, type SliceState } from "./SliceRoom";
import { ProductionRoom, type ProductionState } from "./ProductionRoom";
import { BetaRoom, type BetaState } from "./BetaRoom";
import type { AssetCandidate, AssetProviderDoctor } from "./AssetIntakePanel";
import { ReleaseRoom, type ReleaseState } from "./ReleaseRoom";
import { OnlineRoom, type OnlineState } from "./OnlineRoom";
import { LocalImpactMap } from "./LocalImpactMap";
import type { ImpactReport } from "./impact-map-model";
import { ExperimentDesignEditor, type ExperimentDesignInput } from "./ExperimentDesignEditor";
import { DirectoryPickerDialog } from "./DirectoryPickerDialog";
import {
  Activity,
  Archive,
  ArrowRight,
  BookOpen,
  Bot,
  Boxes,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDot,
  ClipboardCheck,
  Code2,
  Compass,
  FileCheck2,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  ExternalLink,
  GitBranch,
  Hammer,
  Lock,
  MessageSquareText,
  PackageCheck,
  Pencil,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Layers3,
  TerminalSquare,
  TestTube2,
  X
} from "lucide-react";

const SystemsStudio = lazy(() => import("./SystemsStudio").then((module) => ({ default: module.SystemsStudio })));

type View = "research" | "studio" | "iterations" | "experiments" | "systems" | "slice" | "production" | "beta" | "evidence" | "release" | "online" | "settings";
type Finding = {
  code: string;
  severity: "hard" | "warning" | "advisory";
  title: string;
  message: string;
  nodeIds: string[];
  fix?: string;
};
type Node = {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  status: string;
  data: Record<string, unknown>;
};
type Edge = { id: string; from: string; to: string; type: string };
type Gate = {
  gate: string;
  status: "passed" | "blocked" | "needs_decision";
  blockers: Finding[];
  warnings: Finding[];
  evidenceIds: string[];
  reason: string;
  revision: number;
  rulePackVersion: string;
};
type Evidence = {
  id: string;
  scenarioId?: string | null;
  graphRevision?: number;
  kind: string;
  status: string;
  fresh: boolean;
  subjectIds?: string[];
  dependencyIds?: string[];
  dependencyDigest?: string;
  artifactUri: string;
  artifactSha256?: string;
  report: Record<string, unknown>;
};
type Observation = {
  id: string;
  participant: string;
  phase: string;
  elapsedSeconds: number | null;
  behavior: string;
  quote: string;
  signal: "positive" | "negative" | "ambiguous";
  sourceKind: "manual" | "godot_window_trace";
  sourceSessionId: string | null;
  createdAt: string;
};
type ExperimentRecord = {
  id: string;
  projectId: string;
  scenarioId: string | null;
  name: string;
  hypothesis: string;
  targetPlayers: string;
  positiveSignal: string;
  negativeSignal: string;
  ambiguousSignal: string;
  evidenceKind: string;
  requiredParticipants: number;
  scenarioRevision: number | null;
  latestScenarioRevision: number | null;
  bindingStale: boolean;
  status: string;
  outcome: string | null;
  observations: Observation[];
  summary: {
    participantCount: number;
    observationCount: number;
    positive: number;
    negative: number;
    ambiguous: number;
    keyBehaviors: string[];
    quotes: string[];
  };
  sampleFloor: {
    requiredParticipants: number;
    distinctParticipants: number;
    met: boolean;
    remaining: number;
  };
  passGate: {
    canPass: boolean;
    blockers: Array<{ code: string; message: string }>;
  };
  createdAt: string;
  updatedAt: string;
};
type DesignHealthDimension = {
  id: string;
  label: string;
  question: string;
  status: "covered" | "thin" | "missing";
  covered: number;
  total: number;
  gaps: string[];
  fix: string;
};
type MicroLabRun = {
  scenarioId: string;
  revision: number;
  prototypeDir: string;
  engineVersion: string;
  policy: string;
  status: "passed" | "failed";
  result: Record<string, unknown> | null;
  evidenceId: string | null;
  limitations: string[];
};
type TraceSignal = "positive" | "negative" | "ambiguous";
type LabDescriptor = {
  id: string;
  label: string;
  shortLabel: string;
  mechanismKind: string;
  description: string;
  controls: string;
  capabilities: {
    autoRun: boolean;
    strategySandbox: boolean;
    windowCapture: boolean;
    scriptedCapture: boolean;
    reviewAndDecide: boolean;
  };
  active: boolean;
};
type LabSessionView = {
  labId: string;
  labLabel: string;
  driverLabel: string;
  scriptBoundary: string;
  controls: string;
  session: any;
  summaryCards: Array<{ label: string; value: string }>;
  timeline: Array<{ label: string; detail: string; tone: "neutral" | "good" | "bad" }>;
};
type Doctor = {
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  detail: string;
};
type Job = {
  id: string;
  type: string;
  state: string;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
};
type Sketch = {
  id: string;
  prompt: string;
  proposal: Proposal;
  status: string;
  createdAt: string;
};
type Patch = {
  id: string;
  baseRevision: number;
  title: string;
  rationale: string;
  confidence: number;
  assumptions: string[];
  operations: Array<Record<string, unknown>>;
};
type SimulationStrategy = {
  id: string;
  label: string;
  description: string;
  threshold: number;
  damage: number;
  attacks: number;
  releases: number;
  waits: number;
  overheats: number;
  openingReleases: number;
  damagePerTurn: number;
  maxHeat: number;
};
type SimulationReport = {
  kind: string;
  label: string;
  modelVersion: string;
  horizon: number;
  parameters: {
    openingFirst: number;
    openingEvery: number;
    openingBonusMultiplier: number;
    [key: string]: unknown;
  };
  strategies: SimulationStrategy[];
  flags: Finding[];
  bestDamageStrategyId: string | null;
  safestStrategyId: string | null;
  note: string;
};
type LabStrategyView = {
  labId: string;
  modelVersion: string;
  label: string;
  subtitle: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<{
    id: string;
    label: string;
    description: string;
    cells: Record<string, string>;
    highlight: "best" | "safest" | null;
  }>;
  flags: Finding[];
  note: string;
  defaultPolicy: string | null;
};
type SearchReason = { code: string; severity: string; title: string; message: string };
type SearchSurvivor = {
  id: string;
  label: string;
  summary: string;
  score: number;
  metrics: Array<{ label: string; value: string }>;
  flags: SearchReason[];
  proposal: Proposal;
};
type SearchElimination = { id: string; label: string; summary: string; reasons: SearchReason[] };
type MechanismSearchReport = {
  projectId: string;
  revision: number;
  labs: Array<{
    kind: string;
    label: string;
    totalCandidates: number;
    duplicateCount: number;
    historySuppressed: number;
    eliminated: SearchElimination[];
    survivors: SearchSurvivor[];
    note: string;
  }>;
  note: string;
};
type TournamentObserved = {
  sessionId: string;
  participant: string;
  participantIndex: number;
  roundIndex: number;
  orderIndex: number;
  elapsedSeconds: number | null;
  fatigue: "fresh" | "neutral" | "fatigued" | null;
  familiarity: "new" | "familiar" | "fluent" | null;
  screenshots: {
    start: { sha256: string; size: number } | null;
    result: { sha256: string; size: number } | null;
  };
  signal: "positive" | "negative" | "ambiguous";
  signature: string;
  summaryCards: Array<{ label: string; value: string }>;
  timeline: string[];
  observationId: string;
};
type TournamentEntrant = {
  id: string;
  candidateId: string;
  label: string;
  summary: string;
  scenarioId: string;
  experimentId: string;
  blindCode: string;
  observed: TournamentObserved[];
};
type TournamentCard = {
  id: string;
  tournamentId: string | null;
  question: string;
  recommendation: string;
  confidence: number;
  strongestCounterargument: string;
  evidenceIds: string[];
  worstCase: string;
  reversible: boolean;
  options: Array<{ id: string; label: string; tradeoff: string }>;
  status: "open" | "answered";
  response: string | null;
};
type TournamentTrial = {
  id: string;
  entrantId: string;
  roundIndex: number;
  orderIndex: number;
  participant: string;
  sessionId: string | null;
  launchedAt: string | null;
  status: "locked" | "ready" | "in_progress" | "completed";
  traceCaptured: boolean;
  isPractice: boolean;
  fatigue: "fresh" | "neutral" | "fatigued" | null;
  familiarity: "new" | "familiar" | "fluent" | null;
};
type TournamentOrderEffect = {
  status: "insufficient" | "no_detected_effect" | "mixed" | "suspected_late_advantage";
  summary: string;
  byEntrant: Array<{
    entrantId: string;
    earlyOrder: number;
    laterOrder: number;
    earlySignalScore: number;
    laterSignalScore: number;
    earlyElapsedSeconds: number | null;
    laterElapsedSeconds: number | null;
    earlyFatigue: "fresh" | "neutral" | "fatigued" | null;
    laterFatigue: "fresh" | "neutral" | "fatigued" | null;
    earlyFamiliarity: "new" | "familiar" | "fluent" | null;
    laterFamiliarity: "new" | "familiar" | "fluent" | null;
    improvedWhenLate: boolean | null;
  }>;
};
type TournamentRecord = {
  id: string;
  projectId: string;
  mechanismKind: string;
  baseRevision: number;
  requiredSamples: number;
  maxSamples: number;
  orderSeed: number;
  practiceRequired: boolean;
  reorderCount: number;
  selectedEntrantId: string | null;
  decisionStatus: "pending" | "selected" | "discarded";
  promotionStatus: "not_promoted" | "promoted" | "rolled_back";
  promotedRevision: number | null;
  promotedAt: string | null;
  rolledBackAt: string | null;
  comparisonStatus:
    | "not_compared"
    | "needs_more_traces"
    | "sampling_transient"
    | "converged"
    | "divergent"
    | "unstable_no_decision"
    | "order_effect_suspected";
  comparedAt: string | null;
  entrants: TournamentEntrant[];
  trials: TournamentTrial[];
  orderEffect: TournamentOrderEffect;
  decisionCards: TournamentCard[];
  createdAt: string;
};
type Scenario = {
  id: string;
  projectId: string;
  name: string;
  baseRevision: number;
  previewRevision: number;
  layerCount: number;
  status: string;
  patches: Patch[];
  findings: Finding[];
  gates: Gate[];
  simulation: SimulationReport | null;
  labStrategy: LabStrategyView | null;
  impact: {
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
  createdAt: string;
  updatedAt: string;
};
type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  isSample: boolean;
  archivedAt: string | null;
  workspacePath: string | null;
  stage: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
type AISettingsPublic = {
  provider: "demo" | "openai" | "deepseek" | "codex" | "claude_code";
  openai: { baseUrl: string; model: string; hasApiKey: boolean; apiKeyHint: string };
  deepseek: { baseUrl: string; model: string; hasApiKey: boolean; apiKeyHint: string };
  codex: {
    command: string;
    model: string;
    available: boolean;
    authenticated: boolean | null;
    detectedPath: string | null;
    version: string | null;
    configPath: string | null;
    reusedUserConfig: boolean;
    effectiveModel: string | null;
    effectiveProvider: string | null;
    authSource: "provider-env" | "auth-json" | "none" | "cli" | "unknown";
  };
  claudeCode: {
    command: string;
    model: string;
    available: boolean;
    authenticated: boolean | null;
    detectedPath: string | null;
    version: string | null;
    configPath: string | null;
    globalConfigPath: string | null;
    reusedUserConfig: boolean;
    effectiveModel: string | null;
    effectiveProvider: string;
    baseUrl: string | null;
    effort: string;
    authSource: "api-key-env" | "auth-token-env" | "api-key-helper" | "local-cli" | "none";
  };
};
type ResearchFinding = {
  id: string;
  category: "market_pattern" | "opportunity" | "risk" | "positioning" | "scope";
  statement: string;
  basis: "fact" | "inference";
  confidence: number;
  sourceIds: string[];
};
type ResearchSource = {
  id: string;
  title: string;
  url: string;
  publisher: string;
  sourceType: string;
  fetchedAt: string;
  contentSha256: string;
  excerpt: string;
};
type ResearchComparable = {
  appId: string;
  title: string;
  url: string;
  sourceId: string;
  developers: string[];
  publishers: string[];
  releaseDate: string | null;
  comingSoon: boolean;
  isFree: boolean;
  priceUsd: number | null;
  discountPercent: number;
  genres: string[];
  categories: string[];
  recommendationsTotal: number | null;
  shortDescription: string;
};
type ResearchBrief = {
  id: string;
  projectId: string;
  idea: string;
  query: string;
  status: "ready" | "insufficient" | "approved" | "narrowed" | "stopped" | "superseded";
  recommendation: "proceed" | "narrow" | "insufficient";
  recommendationLabel: string;
  recommendationReason: string;
  strongestCounterargument: string;
  nextValidation: string;
  sources: ResearchSource[];
  comparables: ResearchComparable[];
  findings: ResearchFinding[];
  decision: "proceed" | "narrow" | "stop" | null;
  decisionNote: string;
  decidedAt: string | null;
  createdAt: string;
  validUntil: string;
  stale: boolean;
};
type ResearchState = {
  tracked: boolean;
  brief: ResearchBrief | null;
  historyCount: number;
  researchApproved: boolean;
  g0ApprovalFresh: boolean;
  requiredNodeTypes: string[];
  missingNodeTypes: string[];
  canConfirmG0: boolean;
};
type StatePayload = {
  project: ProjectSummary;
  projects: ProjectSummary[];
  nodes: Node[];
  edges: Edge[];
  gates: Gate[];
  evidence: Evidence[];
  jobs: Job[];
  audit: Array<Record<string, unknown>>;
  revisions: Array<{
    revision: number;
    cause: "project.create" | "patch" | "rollback" | "backfill";
    sourceId: string;
    actor: string;
    createdAt: string;
    current: boolean;
  }>;
  rollback: { currentRevision: number; targetRevision: number } | null;
  sketches: Sketch[];
  scenarios: Scenario[];
  experiments: ExperimentRecord[];
  labs: LabDescriptor[];
  labSessions: LabSessionView[];
  tournaments: TournamentRecord[];
  designHealth: {
    dimensions: DesignHealthDimension[];
    contentBudget: { enemyTypes: number; enemyCap: number; bosses: number; bossCap: number };
  };
  simulation: SimulationReport | null;
  doctor: { godot: Doctor; itch: Doctor };
  aiSettings: AISettingsPublic;
  research: ResearchState;
  slice: SliceState;
  production: ProductionState;
  beta: BetaState;
  assets: AssetCandidate[];
  assetProvider: AssetProviderDoctor;
  release: ReleaseState;
  online: OnlineState;
};
type Proposal = {
  mode: string;
  reply: string;
  strongestCounterargument: string;
  strongerAlternative: string | null;
  memoryUsed?: {
    asOfRevision: number;
    freshEvidence: number;
    experimentsReviewed: number;
    rejectedCandidates: number;
    rollbacks: number;
    gateBlockers: number;
    researchSources?: number;
    researchBriefId?: string | null;
    latestLesson: string | null;
  };
  memoryConflict?: {
    label: string;
    summary: string;
  };
  alternatives?: Array<{
    id: string;
    label: string;
    summary: string;
    patch: Patch;
    strongestCounterargument: string;
    strongerAlternative: string;
  }>;
  patch: Patch;
};
type ChatMessage = { id: string; role: "user" | "assistant" | "system"; text: string };
type ConversationMessage = {
  id: string;
  seq: number;
  conversationId: string;
  projectId: string;
  role: "user" | "assistant" | "system";
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};
type ConversationSummary = {
  id: string;
  projectId: string;
  workspacePath: string;
  title: string;
  status: "active" | "archived";
  summary: string;
  provider: string;
  messageCount: number;
  lastMessage: string;
  createdAt: string;
  updatedAt: string;
};
type ConversationRecord = ConversationSummary & { messages: ConversationMessage[] };

const nav: Array<{ id: View; label: string; note: string; icon: typeof Compass }> = [
  { id: "research", label: "Research Room", note: "行业与品类调研", icon: Search },
  { id: "studio", label: "Director Studio", note: "共创与校验", icon: Compass },
  { id: "iterations", label: "Iteration Lab", note: "推演与回退", icon: FlaskConical },
  { id: "experiments", label: "Experiment Lab", note: "试玩与反馈", icon: TestTube2 },
  { id: "systems", label: "Systems & Numbers", note: "定义 · 流图 · 调参", icon: Calculator },
  { id: "slice", label: "Slice Room", note: "G2 垂直切片", icon: Layers3 },
  { id: "production", label: "Production Room", note: "G3 正式生产", icon: Hammer },
  { id: "beta", label: "Beta & RC", note: "G4 验收与候选", icon: ClipboardCheck },
  { id: "release", label: "Release Room", note: "G5 发布与回退", icon: PackageCheck },
  { id: "online", label: "Online Room", note: "G6 线上迭代", icon: Activity },
  { id: "evidence", label: "Evidence", note: "证据与门禁", icon: FileCheck2 },
  { id: "settings", label: "环境设置", note: "AI 与项目目录", icon: Settings2 }
];

function displayDate(value: unknown): string {
  if (typeof value !== "string") return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function traceSignalLabel(signal: TraceSignal): string {
  if (signal === "positive") return "预期信号";
  if (signal === "negative") return "问题信号";
  return "无法判断";
}

function evidenceKindLabel(kind: string): string {
  if (kind === "player_behavior") return "真人行为证据 · player_behavior";
  if (kind === "echo") return "回响证据 · echo";
  if (kind === "technical") return "技术证据 · technical";
  if (kind === "rights") return "授权证据 · rights";
  if (kind === "verifier") return "独立验证 · verifier";
  return kind;
}

function providerLabel(provider: AISettingsPublic["provider"]): string {
  if (provider === "openai") return "OpenAI 兼容 API";
  if (provider === "deepseek") return "DeepSeek 直连";
  if (provider === "codex") return "本地 Codex CLI";
  if (provider === "claude_code") return "本地 Claude Code";
  return "本地确定性 Director";
}

function defaultViewForProject(project: ProjectSummary): View {
  if (project.stage === "R0" || project.stage === "STOPPED") return "research";
  if (project.stage === "G2") return "slice";
  if (project.stage === "G3") return "production";
  if (project.stage === "G4") return "beta";
  if (project.stage === "G5") return "release";
  if (project.stage === "G6") return "online";
  return "studio";
}

function researchStatusText(research: ResearchState): string {
  if (!research.tracked) return "示例只读";
  if (!research.brief) return "R0 待调研";
  if (research.g0ApprovalFresh) return "G0 已确认";
  if (research.brief.stale && research.researchApproved) return "调研已过期";
  if (research.brief.status === "stopped") return "已停止";
  if (research.brief.status === "approved" || research.brief.status === "narrowed") return "调研已通过 · 待确认 G0";
  if (research.brief.status === "insufficient") return "证据不足";
  return "等待人的决定";
}

function findingCategoryLabel(category: ResearchFinding["category"]): string {
  if (category === "market_pattern") return "品类样本";
  if (category === "opportunity") return "机会";
  if (category === "risk") return "风险";
  if (category === "positioning") return "定位 / 价格";
  return "范围";
}

export function App() {
  const [view, setView] = useState<View>("studio");
  const [state, setState] = useState<StatePayload | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [booted, setBooted] = useState(false);
  const [projectCenterOpen, setProjectCenterOpen] = useState(false);
  const [projectPanel, setProjectPanel] = useState<"list" | "create" | "archived">("list");
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDescription, setNewProjectDescription] = useState("");
  const [newProjectTemplateId, setNewProjectTemplateId] = useState("blank");
  const [newProjectWorkspace, setNewProjectWorkspace] = useState("");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState("");
  const [editingProjectDescription, setEditingProjectDescription] = useState("");
  const [directoryPicker, setDirectoryPicker] = useState<{ initialPath: string } | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [projectActionMessage, setProjectActionMessage] = useState<string | null>(null);
  const [aiProvider, setAiProvider] = useState<AISettingsPublic["provider"]>("demo");
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState("https://api.openai.com/v1");
  const [openaiModel, setOpenaiModel] = useState("gpt-4.1-mini");
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [clearOpenaiKey, setClearOpenaiKey] = useState(false);
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState("https://api.deepseek.com");
  const [deepseekModel, setDeepseekModel] = useState("deepseek-flash");
  const [deepseekApiKey, setDeepseekApiKey] = useState("");
  const [clearDeepseekKey, setClearDeepseekKey] = useState(false);
  const [codexCommand, setCodexCommand] = useState("codex");
  const [codexModel, setCodexModel] = useState("");
  const [claudeCommand, setClaudeCommand] = useState("claude");
  const [claudeModel, setClaudeModel] = useState("");
  const [workspaceDraft, setWorkspaceDraft] = useState("");
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [researchIdea, setResearchIdea] = useState("");
  const [researchQuery, setResearchQuery] = useState("");
  const [researchNote, setResearchNote] = useState("");
  const [researchMessage, setResearchMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "我在看 Ember Ring 的当前修订。你可以直接说想改的体验；我会给出结构化补丁、反证和会失效的证据，而不是再写一份文档。"
    }
  ]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [renamingConversation, setRenamingConversation] = useState(false);
  const [conversationTitleDraft, setConversationTitleDraft] = useState("");
  const [deleteConversationId, setDeleteConversationId] = useState<string | null>(null);
  const [workspaceMemoryPath, setWorkspaceMemoryPath] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [proposalMessageId, setProposalMessageId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [impactReport, setImpactReport] = useState<ImpactReport | null>(null);
  const [impactExpanded, setImpactExpanded] = useState(false);
  const [proposalPrompt, setProposalPrompt] = useState("");
  const [layerPrompt, setLayerPrompt] = useState("");
  const [previewFindings, setPreviewFindings] = useState<Finding[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>("mechanic:overheat");
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(null);
  const [selectedExperimentId, setSelectedExperimentId] = useState<string | null>(null);
  const [experimentScenarioId, setExperimentScenarioId] = useState<string>("");
  const [experimentCreateKind, setExperimentCreateKind] = useState<"player_behavior" | "echo">("player_behavior");
  const [editingExperimentId, setEditingExperimentId] = useState<string | null>(null);
  const [observationParticipant, setObservationParticipant] = useState("P1");
  const [observationPhase, setObservationPhase] = useState("core_loop");
  const [observationElapsed, setObservationElapsed] = useState("45");
  const [observationBehavior, setObservationBehavior] = useState("");
  const [observationQuote, setObservationQuote] = useState("");
  const [observationSignal, setObservationSignal] = useState<Observation["signal"]>("negative");
  const [microLabRun, setMicroLabRun] = useState<MicroLabRun | null>(null);
  const [microLabMessage, setMicroLabMessage] = useState<string | null>(null);
  const [captureMessage, setCaptureMessage] = useState<string | null>(null);
  const [reviewingSessionId, setReviewingSessionId] = useState<string | null>(null);
  const [searchReport, setSearchReport] = useState<MechanismSearchReport | null>(null);
  const [tournamentMessage, setTournamentMessage] = useState<string | null>(null);
  const [rollbackMessage, setRollbackMessage] = useState<string | null>(null);
  const tokenRef = useRef<string>("");
  const directoryPickerResolveRef = useRef<((value: string | null) => void) | null>(null);
  const requestedReviewsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<HTMLDivElement>(null);
  const projectModalRef = useRef<HTMLElement>(null);
  const conversationLoadSeqRef = useRef(0);

  useEffect(() => {
    if (proposal) setInspectorOpen(true);
  }, [proposal]);
  useEffect(() => {
    if (view !== "studio") setImpactExpanded(false);
  }, [view]);
  useEffect(() => {
    if (!state?.project.id) return;
    resetConversationState();
    void loadConversationsForProject(state.project.id);
  }, [state?.project.id, state?.project.workspacePath]);

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-foundry-token": tokenRef.current,
        ...(init?.headers ?? {})
      }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? `Request failed: ${response.status}`);
    return payload as T;
  }

  async function refresh(projectIdOverride?: string | null): Promise<void> {
    const targetProjectId = projectIdOverride ?? activeProjectId ?? state?.project.id;
    const next = await api<StatePayload>(
      targetProjectId ? `/api/state?projectId=${encodeURIComponent(targetProjectId)}` : "/api/state"
    );
    setState(next);
    setActiveProjectId(next.project.id);
  }

  function resetConversationState() {
    conversationLoadSeqRef.current += 1;
    setConversations([]);
    setActiveConversationId(null);
    setMessages([]);
    setProposal(null);
    setProposalMessageId(null);
    setPreviewFindings([]);
    setImpactReport(null);
    setRenamingConversation(false);
    setDeleteConversationId(null);
    setWorkspaceMemoryPath(null);
    setConversationLoading(false);
  }

  function conversationSummary(record: ConversationRecord | ConversationSummary): ConversationSummary {
    const { messages: _messages, ...summary } = record as ConversationRecord;
    return summary;
  }

  function hydrateConversation(record: ConversationRecord) {
    let pendingProposal: ConversationMessage | null = null;
    for (const item of record.messages) {
      if (item.role === "assistant" && item.metadata.kind === "director_proposal") {
        pendingProposal = item;
      }
      const resolvedId = item.metadata.resolvedProposalMessageId;
      if (pendingProposal && resolvedId === pendingProposal.id) pendingProposal = null;
    }
    setMessages(
      record.messages.map((item) => ({
        id: item.id,
        role: item.role,
        text: item.content
      }))
    );
    setConversationTitleDraft(record.title);
    if (pendingProposal && pendingProposal.metadata.proposal) {
      const metadata = pendingProposal.metadata;
      setProposal(metadata.proposal as Proposal);
      setProposalMessageId(pendingProposal.id);
      setPreviewFindings(Array.isArray(metadata.previewFindings) ? (metadata.previewFindings as Finding[]) : []);
      setImpactReport((metadata.impact as ImpactReport | null) ?? null);
      const previousUser = [...record.messages]
        .reverse()
        .find((item) => item.seq < pendingProposal!.seq && item.role === "user");
      setProposalPrompt(previousUser?.content ?? "");
      setProposalMessageId(pendingProposal.id);
    } else {
      setProposal(null);
      setProposalMessageId(null);
      setPreviewFindings([]);
      setImpactReport(null);
    }
  }

  async function openConversation(conversationId: string, sequence?: number) {
    const projectId = state?.project.id;
    if (!projectId) return;
    const loadSequence = sequence ?? ++conversationLoadSeqRef.current;
    setConversationLoading(true);
    setError(null);
    try {
      const result = await api<{ conversation: ConversationRecord; workspaceMemory: Record<string, unknown> }>(
        `/api/conversations/${encodeURIComponent(conversationId)}?projectId=${encodeURIComponent(projectId)}`
      );
      if (loadSequence !== conversationLoadSeqRef.current) return;
      setActiveConversationId(conversationId);
      window.localStorage.setItem(`gameFoundry.activeConversation.${projectId}`, conversationId);
      setWorkspaceMemoryPath(
        typeof result.workspaceMemory.workspacePath === "string"
          ? result.workspaceMemory.workspacePath
          : result.conversation.workspacePath
      );
      hydrateConversation(result.conversation);
    } catch (conversationError) {
      if (loadSequence === conversationLoadSeqRef.current) {
        setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
      }
    } finally {
      if (loadSequence === conversationLoadSeqRef.current) setConversationLoading(false);
    }
  }

  async function loadConversationsForProject(projectId: string, preferredId?: string | null) {
    const loadSequence = ++conversationLoadSeqRef.current;
    setConversationLoading(true);
    setError(null);
    try {
      let listing = await api<{ projectId: string; workspacePath: string; conversations: ConversationSummary[] }>(
        `/api/conversations?projectId=${encodeURIComponent(projectId)}&includeArchived=1`
      );
      if (loadSequence !== conversationLoadSeqRef.current) return;
      let list = listing.conversations;
      let targetId =
        preferredId ||
        window.localStorage.getItem(`gameFoundry.activeConversation.${projectId}`) ||
        list.find((item) => item.status === "active")?.id ||
        list[0]?.id ||
        null;
      if (!targetId) {
        const created = await api<{ conversation: ConversationRecord }>("/api/conversations", {
          method: "POST",
          body: JSON.stringify({
            projectId,
            id: `conv_default_${projectId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 54)}`,
            title: "新会话"
          })
        });
        targetId = created.conversation.id;
        list = [conversationSummary(created.conversation)];
      }
      if (loadSequence !== conversationLoadSeqRef.current) return;
      setConversations(list);
      setWorkspaceMemoryPath(listing.workspacePath);
      await openConversation(targetId, loadSequence);
    } catch (conversationError) {
      if (loadSequence === conversationLoadSeqRef.current) {
        setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
        setConversationLoading(false);
      }
    }
  }

  async function createConversation() {
    const projectId = state?.project.id;
    if (!projectId || conversationLoading) return;
    setConversationLoading(true);
    try {
      const result = await api<{ conversation: ConversationRecord }>("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ projectId, title: "新会话" })
      });
      setConversations((current) => [conversationSummary(result.conversation), ...current]);
      setActiveConversationId(result.conversation.id);
      window.localStorage.setItem(`gameFoundry.activeConversation.${projectId}`, result.conversation.id);
      setMessages([]);
      setProposal(null);
      setProposalMessageId(null);
      setPreviewFindings([]);
      setImpactReport(null);
      setConversationTitleDraft(result.conversation.title);
      setRenamingConversation(true);
    } catch (conversationError) {
      setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
    } finally {
      setConversationLoading(false);
    }
  }

  async function renameActiveConversation() {
    const projectId = state?.project.id;
    const conversationId = activeConversationId;
    const title = conversationTitleDraft.trim();
    if (!projectId || !conversationId || !title) return;
    try {
      const result = await api<{ conversation: ConversationRecord }>(
        `/api/conversations/${encodeURIComponent(conversationId)}`,
        { method: "PATCH", body: JSON.stringify({ projectId, title }) }
      );
      const summary = conversationSummary(result.conversation);
      setConversations((current) =>
        current.map((item) => (item.id === conversationId ? summary : item))
      );
      setRenamingConversation(false);
    } catch (conversationError) {
      setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
    }
  }

  async function setConversationStatus(conversationId: string, status: "active" | "archived") {
    const projectId = state?.project.id;
    if (!projectId) return;
    try {
      const result = await api<{ conversation: ConversationRecord }>(
        `/api/conversations/${encodeURIComponent(conversationId)}`,
        { method: "PATCH", body: JSON.stringify({ projectId, status }) }
      );
      const summary = conversationSummary(result.conversation);
      setConversations((current) => {
        const next = current.map((item) => (item.id === conversationId ? summary : item));
        return next.sort((a, b) => {
          if (a.status !== b.status) return a.status === "active" ? -1 : 1;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      });
      if (status === "archived" && conversationId === activeConversationId) {
        const fallback = conversations.find((item) => item.id !== conversationId && item.status === "active");
        if (fallback) await openConversation(fallback.id);
        else await createConversation();
      } else if (status === "active" && conversationId === activeConversationId) {
        await openConversation(conversationId);
      }
    } catch (conversationError) {
      setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
    }
  }

  async function deleteConversation(conversationId: string) {
    const projectId = state?.project.id;
    if (!projectId) return;
    try {
      await api(`/api/conversations/${encodeURIComponent(conversationId)}?projectId=${encodeURIComponent(projectId)}`, {
        method: "DELETE"
      });
      const remaining = conversations.filter((item) => item.id !== conversationId);
      setConversations(remaining);
      setDeleteConversationId(null);
      if (conversationId === activeConversationId) {
        const fallback = remaining.find((item) => item.status === "active");
        if (fallback) await openConversation(fallback.id);
        else await createConversation();
      }
    } catch (conversationError) {
      setError(conversationError instanceof Error ? conversationError.message : String(conversationError));
    }
  }

  async function appendConversationMessage(
    role: "user" | "assistant" | "system",
    content: string,
    metadata: Record<string, unknown> = {},
    id?: string
  ): Promise<ConversationMessage | null> {
    const projectId = state?.project.id;
    const conversationId = activeConversationId;
    if (!projectId || !conversationId) return null;
    const result = await api<{
      conversation: ConversationRecord;
      message: ConversationMessage;
      reused: boolean;
    }>(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: "POST",
      body: JSON.stringify({
        projectId,
        id,
        role,
        content,
        metadata,
        provider: state.aiSettings.provider
      })
    });
    const summary = conversationSummary(result.conversation);
    setConversations((current) => {
      const exists = current.some((item) => item.id === summary.id);
      const next = exists
        ? current.map((item) => (item.id === summary.id ? summary : item))
        : [summary, ...current];
      return next.sort((a, b) => {
        if (a.status !== b.status) return a.status === "active" ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    });
    setMessages((current) =>
      current.some((item) => item.id === result.message.id)
        ? current
        : [...current, { id: result.message.id, role: result.message.role, text: result.message.content }]
    );
    return result.message;
  }

  async function persistConversationStatus(
    content: string,
    metadata: Record<string, unknown> = {}
  ) {
    try {
      await appendConversationMessage("assistant", content, metadata);
    } catch (conversationError) {
      setError(
        `主操作已完成，但会话记录写入失败：${
          conversationError instanceof Error ? conversationError.message : String(conversationError)
        }`
      );
    }
  }

  async function switchProject(projectId: string) {
    if (!projectId) return;
    if (projectId === state?.project.id) {
      setProjectCenterOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await api<StatePayload>(`/api/state?projectId=${encodeURIComponent(projectId)}`);
      const listing = await api<{ projects: ProjectSummary[]; activeProjectId: string | null }>(
        `/api/projects/${encodeURIComponent(projectId)}/active`,
        { method: "POST", body: "{}" }
      );
      setState(next);
      setActiveProjectId(next.project.id);
      setProjects(listing.projects);
      window.localStorage.setItem("gameFoundry.activeProjectId", next.project.id);
      setProposal(null);
      setProposalPrompt("");
      setLayerPrompt("");
      setPreviewFindings([]);
      setImpactReport(null);
      setSelectedScenarioId(null);
      setSelectedExperimentId(null);
      setExperimentScenarioId("");
      setSelectedNodeId(null);
      setSearchReport(null);
      setTournamentMessage(null);
      setRollbackMessage(null);
      setCaptureMessage(null);
      setMicroLabRun(null);
      setMicroLabMessage(null);
      setReviewingSessionId(null);
      setProjectActionMessage(null);
      setProjectCenterOpen(false);
      setProjectPanel("list");
      setEditingProjectId(null);
      setDeleteTargetId(null);
      setView(defaultViewForProject(next.project));
      setMessages([
        {
          id: `switch-${Date.now()}`,
          role: "assistant",
          text: `已打开「${next.project.name}」。这里只显示这个项目的节点、场景、实验、证据与门禁；需要切换时点顶部的项目按钮。`
        }
      ]);
    } catch (switchError) {
      setError(switchError instanceof Error ? switchError.message : String(switchError));
    } finally {
      setBusy(false);
    }
  }

  function resetWorkspaceForNewProject(project: ProjectSummary) {
    setProposal(null);
    setProposalPrompt("");
    setLayerPrompt("");
    setPreviewFindings([]);
    setImpactReport(null);
    setSelectedScenarioId(null);
    setSelectedExperimentId(null);
    setExperimentScenarioId("");
    setSelectedNodeId(null);
    setSearchReport(null);
    setTournamentMessage(null);
    setRollbackMessage(null);
    setCaptureMessage(null);
    setMicroLabRun(null);
    setMicroLabMessage(null);
    setReviewingSessionId(null);
    setProjectActionMessage(null);
    setProjectCenterOpen(false);
    setProjectPanel("list");
    setView(defaultViewForProject(project));
    setMessages([
      {
        id: `created-${Date.now()}`,
        role: "assistant",
        text: `「${project.name}」已创建并设为当前项目。你可以直接在 Director Studio 输入想验证的玩家体验或机制。`
      }
    ]);
  }

  async function createProject() {
    if (!newProjectName.trim() || busy) return;
    setBusy(true);
    setError(null);
    setProjectActionMessage(null);
    try {
      const created = await api<{
        project: ProjectSummary;
        projects: ProjectSummary[];
        activeProjectId: string;
      }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          name: newProjectName,
          description: newProjectDescription,
          templateId: newProjectTemplateId,
          workspacePath: newProjectWorkspace.trim() || undefined
        })
      });
      const next = await api<StatePayload>(`/api/state?projectId=${encodeURIComponent(created.project.id)}`);
      setProjects(created.projects);
      setActiveProjectId(created.project.id);
      setState(next);
      window.localStorage.setItem("gameFoundry.activeProjectId", created.project.id);
      setNewProjectName("");
      setNewProjectDescription("");
      setNewProjectTemplateId("blank");
      setNewProjectWorkspace("");
      resetWorkspaceForNewProject(created.project);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : String(createError));
    } finally {
      setBusy(false);
    }
  }

  async function renameProject(projectId: string) {
    if (!editingProjectName.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await api<{ project: ProjectSummary; projects: ProjectSummary[] }>(
        `/api/projects/${encodeURIComponent(projectId)}`,
        { method: "PATCH", body: JSON.stringify({ name: editingProjectName, description: editingProjectDescription }) }
      );
      setProjects(payload.projects);
      if (state?.project.id === projectId) {
        await refresh(projectId);
      }
      setEditingProjectId(null);
      setEditingProjectName("");
      setEditingProjectDescription("");
      setProjectActionMessage(`已更新项目信息：「${payload.project.name}」。`);
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : String(renameError));
    } finally {
      setBusy(false);
    }
  }

  async function archiveProject(projectId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const wasActive = state?.project.id === projectId;
      const payload = await api<{
        project: ProjectSummary;
        projects: ProjectSummary[];
        activeProjectId: string | null;
      }>(`/api/projects/${encodeURIComponent(projectId)}/archive`, { method: "POST", body: "{}" });
      const remaining = payload.projects.filter((project) => !project.isSample && !project.archivedAt);
      if (wasActive) {
        const nextProject =
          remaining.find((project) => project.id !== projectId) ??
          payload.projects.find((project) => !project.isSample && !project.archivedAt) ??
          null;
        if (nextProject) {
          const next = await api<StatePayload>(`/api/state?projectId=${encodeURIComponent(nextProject.id)}`);
          await api(`/api/projects/${encodeURIComponent(nextProject.id)}/active`, {
            method: "POST",
            body: "{}"
          });
          setState(next);
          setActiveProjectId(next.project.id);
          resetWorkspaceForNewProject(next.project);
          setMessages([
            {
              id: `archive-switch-${Date.now()}`,
              role: "assistant",
              text: `项目已归档；已切换到「${next.project.name}」。`
            }
          ]);
          window.localStorage.setItem("gameFoundry.activeProjectId", next.project.id);
        } else {
          setState(null);
          setActiveProjectId(null);
          window.localStorage.removeItem("gameFoundry.activeProjectId");
        }
      }
      setProjects(payload.projects);
      setProjectActionMessage(`已归档「${payload.project.name}」；数据完整保留，可在“已归档”恢复。`);
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : String(archiveError));
    } finally {
      setBusy(false);
    }
  }

  async function restoreProject(projectId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await api<{ project: ProjectSummary; projects: ProjectSummary[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/restore`,
        { method: "POST", body: "{}" }
      );
      setProjects(payload.projects);
      setProjectActionMessage(`已恢复「${payload.project.name}」，可重新打开。`);
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : String(restoreError));
    } finally {
      setBusy(false);
    }
  }

  async function deleteArchivedProject() {
    if (!deleteTargetId || !deleteConfirmName || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await api<{ projects: ProjectSummary[] }>(
        `/api/projects/${encodeURIComponent(deleteTargetId)}`,
        { method: "DELETE", body: JSON.stringify({ confirmName: deleteConfirmName }) }
      );
      setProjects(payload.projects);
      setDeleteTargetId(null);
      setDeleteConfirmName("");
      setProjectActionMessage("项目及其从属数据已永久删除。");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    } finally {
      setBusy(false);
    }
  }

  async function saveAISettings() {
    if (busy || savingSettings) return;
    setSavingSettings(true);
    setError(null);
    setSettingsMessage(null);
    try {
      const payload = await api<{ settings: AISettingsPublic }>("/api/settings/ai", {
        method: "PUT",
        body: JSON.stringify({
          provider: aiProvider,
          openai: {
            baseUrl: openaiBaseUrl,
            model: openaiModel,
            apiKey: openaiApiKey,
            clearApiKey: clearOpenaiKey
          },
          deepseek: {
            baseUrl: deepseekBaseUrl,
            model: deepseekModel,
            apiKey: deepseekApiKey,
            clearApiKey: clearDeepseekKey
          },
          codex: { command: codexCommand, model: codexModel },
          claudeCode: { command: claudeCommand, model: claudeModel }
        })
      });
      setState((current) => (current ? { ...current, aiSettings: payload.settings } : current));
      setOpenaiApiKey("");
      setClearOpenaiKey(false);
      setDeepseekApiKey("");
      setClearDeepseekKey(false);
      setSettingsMessage(`已保存 AI 配置：${providerLabel(payload.settings.provider)}。下一轮 Director 请求立即生效。`);
    } catch (settingsError) {
      setError(settingsError instanceof Error ? settingsError.message : String(settingsError));
    } finally {
      setSavingSettings(false);
    }
  }

  function pickDirectory(initialPath: string): Promise<string | null> {
    directoryPickerResolveRef.current?.(null);
    setDirectoryPicker({ initialPath });
    return new Promise((resolve) => {
      directoryPickerResolveRef.current = resolve;
    });
  }

  function closeDirectoryPicker(selected: string | null) {
    const resolve = directoryPickerResolveRef.current;
    directoryPickerResolveRef.current = null;
    setDirectoryPicker(null);
    resolve?.(selected);
  }

  async function chooseWorkspaceDirectory() {
    const selected = await pickDirectory(workspaceDraft);
    if (selected) setWorkspaceDraft(selected);
  }

  async function saveWorkspaceDirectory() {
    if (!state || busy || !workspaceDraft.trim()) return;
    setBusy(true);
    setError(null);
    setSettingsMessage(null);
    try {
      const payload = await api<{ project: ProjectSummary; projects: ProjectSummary[] }>(
        `/api/projects/${encodeURIComponent(state.project.id)}/workspace`,
        { method: "POST", body: JSON.stringify({ workspacePath: workspaceDraft }) }
      );
      await refresh(state.project.id);
      setProjects(payload.projects);
      setWorkspaceDraft(payload.project.workspacePath ?? "");
      setSettingsMessage(`项目工作目录已更新：${payload.project.workspacePath}`);
    } catch (workspaceError) {
      setError(workspaceError instanceof Error ? workspaceError.message : String(workspaceError));
    } finally {
      setBusy(false);
    }
  }

  async function openWorkspaceDirectory() {
    if (!state) return;
    try {
      await api(`/api/projects/${encodeURIComponent(state.project.id)}/open-folder`, {
        method: "POST",
        body: "{}"
      });
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : String(openError));
    }
  }

  async function runResearch() {
    if (!state || busy || state.project.isSample) return;
    const idea = researchIdea.trim() || state.project.description || state.project.name;
    setBusy(true);
    setError(null);
    setResearchMessage(null);
    try {
      await api("/api/research/run", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          idea,
          query: researchQuery.trim() || undefined
        })
      });
      await refresh(state.project.id);
      setResearchMessage("调研快照已生成：先看事实、推断和最强反证，再做一个立项决定。");
    } catch (researchError) {
      setError(researchError instanceof Error ? researchError.message : String(researchError));
    } finally {
      setBusy(false);
    }
  }

  async function decideResearch(decision: "proceed" | "narrow" | "stop") {
    const brief = state?.research.brief;
    if (!brief || busy) return;
    if (decision === "narrow" && !researchNote.trim()) {
      setError("选择“先缩范围”时，请写清一条范围限制。");
      return;
    }
    setBusy(true);
    setError(null);
    setResearchMessage(null);
    try {
      await api("/api/research/decision", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          briefId: brief.id,
          decision,
          note: researchNote.trim()
        })
      });
      await refresh(state.project.id);
      setResearchMessage(
        decision === "proceed"
          ? "R0 调研已通过，项目进入 G0。下一步让 Director 把差异点与反证写进宪章。"
          : decision === "narrow"
            ? "已记录缩范围决策，项目进入 G0；范围限制会进入 Director 记忆。"
            : "已记录停止决策。调研历史保留，但 R0 门保持阻塞。"
      );
      if (decision === "proceed" || decision === "narrow") setView("studio");
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : String(decisionError));
    } finally {
      setBusy(false);
    }
  }

  async function confirmG0Charter() {
    const brief = state?.research.brief;
    if (!brief || busy) return;
    setBusy(true);
    setError(null);
    setResearchMessage(null);
    try {
      await api("/api/research/confirm-g0", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          briefId: brief.id,
          note: researchNote.trim()
        })
      });
      await refresh(state.project.id);
      setResearchMessage("G0 已由人确认，项目进入 G1。宪章核心内容若再改变，需要重新确认。");
      setView("studio");
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : String(confirmError));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    let heartbeatTimer: number | null = null;
    let closeWorkbench: (() => void) | null = null;
    async function boot() {
      try {
        const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
        if (!adminToken) throw new Error("Admin bootstrap token is missing. Open the workbench through the local server.");
        tokenRef.current = adminToken;
        const clientId = crypto.randomUUID();
        const lifecycleHeaders = { "content-type": "application/json", "x-foundry-token": adminToken };
        const heartbeat = () => {
          void fetch("/api/workbench/heartbeat", {
            method: "POST",
            headers: lifecycleHeaders,
            body: JSON.stringify({ clientId }),
            keepalive: true
          }).catch(() => undefined);
        };
        heartbeat();
        heartbeatTimer = window.setInterval(heartbeat, 5000);
        closeWorkbench = () => {
          if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
          void fetch("/api/workbench/closed", {
            method: "POST",
            headers: lifecycleHeaders,
            body: JSON.stringify({ clientId }),
            keepalive: true
          }).catch(() => undefined);
        };
        window.addEventListener("pagehide", closeWorkbench);
        const listing = await fetch("/api/projects", { headers: { "x-foundry-token": adminToken } }).then((response) => {
          if (!response.ok) throw new Error("无法读取项目列表。");
          return response.json() as Promise<{ projects: ProjectSummary[]; activeProjectId: string | null }>;
        });
        const savedId = window.localStorage.getItem("gameFoundry.activeProjectId");
        const candidateIds = [listing.activeProjectId, savedId].filter(
          (value): value is string => Boolean(value)
        );
        let target = listing.projects.find(
          (project) => candidateIds.includes(project.id) && !project.archivedAt
        )?.id;
        if (!target) {
          target = listing.projects.find((project) => !project.isSample && !project.archivedAt)?.id;
        }
        if (active) {
          setProjects(listing.projects);
          setActiveProjectId(target ?? null);
        }
        if (target) {
          const next = await fetch(`/api/state?projectId=${encodeURIComponent(target)}`, {
            headers: { "x-foundry-token": adminToken }
          }).then((response) => {
            if (!response.ok) throw new Error("无法读取当前项目。");
            return response.json() as Promise<StatePayload>;
          });
          if (active) {
            setState(next);
            setView(defaultViewForProject(next.project));
            setMessages([
              {
                id: `boot-${Date.now()}`,
                role: "assistant",
                text: `已打开「${next.project.name}」。你可以直接说想验证的玩家体验或机制；这里只显示这个项目自己的数据。`
              }
            ]);
            window.localStorage.setItem("gameFoundry.activeProjectId", next.project.id);
          }
        } else if (active) {
          setState(null);
        }
      } catch (bootError) {
        if (active) setError(bootError instanceof Error ? bootError.message : String(bootError));
      } finally {
        if (active) setBooted(true);
      }
    }
    void boot();
    return () => {
      active = false;
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      if (closeWorkbench) window.removeEventListener("pagehide", closeWorkbench);
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    setResearchIdea(state.project.description ? `${state.project.name}：${state.project.description}` : state.project.name);
    setResearchQuery("");
    setResearchNote("");
    setResearchMessage(null);
  }, [state?.project.id]);

  useEffect(() => {
    const scroller = messagesRef.current;
    if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    const settings = state?.aiSettings;
    if (!settings) return;
    setAiProvider(settings.provider);
    setOpenaiBaseUrl(settings.openai.baseUrl);
    setOpenaiModel(settings.openai.model);
    setOpenaiApiKey("");
    setClearOpenaiKey(false);
    setDeepseekBaseUrl(settings.deepseek.baseUrl);
    setDeepseekModel(settings.deepseek.model);
    setDeepseekApiKey("");
    setClearDeepseekKey(false);
    setCodexCommand(settings.codex.command);
    setCodexModel(settings.codex.model);
    setClaudeCommand(settings.claudeCode.command);
    setClaudeModel(settings.claudeCode.model);
  }, [
    state?.aiSettings?.provider,
    state?.aiSettings?.openai.baseUrl,
    state?.aiSettings?.openai.model,
    state?.aiSettings?.openai.hasApiKey,
    state?.aiSettings?.deepseek.baseUrl,
    state?.aiSettings?.deepseek.model,
    state?.aiSettings?.deepseek.hasApiKey,
    state?.aiSettings?.codex.command,
    state?.aiSettings?.codex.model,
    state?.aiSettings?.claudeCode.command,
    state?.aiSettings?.claudeCode.model
  ]);

  useEffect(() => {
    setWorkspaceDraft(state?.project.workspacePath ?? "");
  }, [state?.project.id, state?.project.workspacePath]);

  useEffect(() => {
    setSettingsMessage(null);
  }, [state?.project.id]);

  useEffect(() => {
    if (!projectCenterOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    projectModalRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setProjectCenterOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [projectCenterOpen, busy]);

  const activeCaptureExperimentId = selectedExperimentId ?? state?.experiments[0]?.id ?? null;
  const pendingCapture =
    view === "experiments" &&
    Boolean(
      (state?.labSessions ?? []).some(
        ({ session }) => session.status === "launched" && session.experimentId === activeCaptureExperimentId
      )
    );
  useEffect(() => {
    if (!pendingCapture) return;
    const timer = window.setInterval(() => {
      void refresh();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [pendingCapture, view, selectedExperimentId]);

  const pendingLabReview = state?.labSessions.find(
    ({ session }) =>
      session.status === "captured" &&
      !session.stale &&
      !session.observationId &&
      !session.review &&
      session.experimentId === activeCaptureExperimentId
  );
  const pendingTraceReview =
    view === "experiments"
      ? pendingLabReview
        ? { id: pendingLabReview.session.id as string, labId: pendingLabReview.labId }
        : null
      : null;
  const pendingTraceReviewKey = pendingTraceReview ? `${pendingTraceReview.labId}:${pendingTraceReview.id}` : null;
  useEffect(() => {
    if (!pendingTraceReview || !pendingTraceReviewKey || requestedReviewsRef.current.has(pendingTraceReviewKey)) return;
    requestedReviewsRef.current.add(pendingTraceReviewKey);
    void reviewCapturedSession(pendingTraceReview.id, pendingTraceReview.labId);
  }, [pendingTraceReviewKey, view]);

  async function submitMessage() {
    const text = message.trim();
    if (!text || busy || conversationLoading) return;
    if (!activeConversationId) {
      setError("会话尚未加载完成，请稍后再发送。");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage("");
    const clientMessageId =
      typeof window.crypto.randomUUID === "function"
        ? `u-${window.crypto.randomUUID()}`
        : `u-${Date.now()}`;
    setMessages((current) => [...current, { id: clientMessageId, role: "user", text }]);
    try {
      const result = await api<{
        proposal: Proposal;
        previewFindings: Finding[];
        impact?: ImpactReport;
        conversation?: ConversationRecord;
        assistantMessageId?: string;
      }>("/api/design/propose", {
        method: "POST",
        body: JSON.stringify({
          projectId: state?.project.id,
          conversationId: activeConversationId,
          clientMessageId,
          message: text
        })
      });
      setProposal(result.proposal);
      setProposalMessageId(result.assistantMessageId ?? null);
      setProposalPrompt(text);
      setPreviewFindings(result.previewFindings);
      setImpactReport(result.impact ?? null);
      if (result.conversation) {
        const summary = conversationSummary(result.conversation);
        setConversations((current) =>
          current.map((item) => (item.id === summary.id ? summary : item))
        );
      }
      setMessages((current) => [
        ...current,
        {
          id: result.assistantMessageId ?? `a-${Date.now()}`,
          role: "assistant",
          text: result.proposal.reply
        }
      ]);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : String(submitError));
      try {
        await openConversation(activeConversationId);
      } catch {
        // The original error remains the actionable failure.
      }
    } finally {
      setBusy(false);
    }
  }

  async function applyProposal() {
    if (!proposal || busy) return;
    setBusy(true);
    try {
      await api("/api/design/commit", {
        method: "POST",
        body: JSON.stringify({ projectId: state?.project.id, patch: proposal.patch })
      });
      await refresh();
      await persistConversationStatus(
        `已提交到修订 ${proposal.patch.baseRevision + 1}。相关旧证据现在按依赖摘要重新判定；下一步应由真实 Godot 与玩家证据补上缺口。`,
        {
          kind: "proposal_resolved",
          action: "commit",
          resolvedProposalMessageId: proposalMessageId,
          revision: proposal.patch.baseRevision + 1
        }
      );
      setProposal(null);
      setProposalMessageId(null);
      setPreviewFindings([]);
      setImpactReport(null);
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : String(applyError));
    } finally {
      setBusy(false);
    }
  }

  async function abandonProposal() {
    if (!proposal) return;
    await persistConversationStatus(
      `已放弃候选「${proposal.patch.title}」。没有修改主线、场景或门禁。`,
      {
        kind: "proposal_resolved",
        action: "abandon",
        resolvedProposalMessageId: proposalMessageId
      }
    );
    setProposal(null);
    setProposalMessageId(null);
    setPreviewFindings([]);
    setImpactReport(null);
  }

  async function saveSketchOnly() {
    if (!proposal || !state) return;
    setBusy(true);
    try {
      await api("/api/sketches", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, prompt: proposalPrompt, proposal })
      });
      await refresh();
      await persistConversationStatus(
        "已放进草图区。草图不是承诺，不会进入主线修订，也不会触发门禁；等你决定什么时候把它变成推演。",
        {
          kind: "proposal_resolved",
          action: "sketch",
          resolvedProposalMessageId: proposalMessageId
        }
      );
      setProposal(null);
      setProposalMessageId(null);
      setPreviewFindings([]);
      setImpactReport(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setBusy(false);
    }
  }

  async function createScenarioFromProposal() {
    if (!proposal || !state) return;
    setBusy(true);
    try {
      const result = await api<{ scenario: Scenario }>("/api/scenarios", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, name: proposal.patch.title, proposal })
      });
      await refresh();
      await persistConversationStatus(
        `已把「${proposal.patch.title}」放入 Iteration Lab。主线和门禁保持不变，只有人提升场景后才会成为新修订。`,
        {
          kind: "proposal_resolved",
          action: "scenario",
          resolvedProposalMessageId: proposalMessageId,
          scenarioId: result.scenario.id
        }
      );
      setSelectedScenarioId(result.scenario.id);
      setProposal(null);
      setProposalMessageId(null);
      setPreviewFindings([]);
      setImpactReport(null);
      setView("iterations");
    } catch (scenarioError) {
      setError(scenarioError instanceof Error ? scenarioError.message : String(scenarioError));
    } finally {
      setBusy(false);
    }
  }

  async function runMechanismSearch(includeSettled = false) {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, includeSettled })
      });
      setSearchReport(response.report);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : String(searchError));
    } finally {
      setBusy(false);
    }
  }

  async function createScenarioFromSearchCandidate(candidate: SearchSurvivor) {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ scenario: Scenario }>("/api/scenarios", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          name: candidate.label,
          proposal: candidate.proposal
        })
      });
      await refresh();
      setSelectedScenarioId(result.scenario.id);
      const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id })
      });
      setSearchReport(refreshedSearch.report);
      setView("iterations");
    } catch (candidateError) {
      setError(candidateError instanceof Error ? candidateError.message : String(candidateError));
    } finally {
      setBusy(false);
    }
  }

  async function createTournament(mechanismKind: string) {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/tournaments", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, mechanismKind, maxSurvivors: 3 })
      });
      await refresh();
      const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id })
      });
      setSearchReport(refreshedSearch.report);
    } catch (tournamentError) {
      setError(tournamentError instanceof Error ? tournamentError.message : String(tournamentError));
    } finally {
      setBusy(false);
    }
  }

  async function evaluateTournament(tournamentId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/tournaments/evaluate", {
        method: "POST",
        body: JSON.stringify({ tournamentId })
      });
      await refresh();
    } catch (evaluateError) {
      setError(evaluateError instanceof Error ? evaluateError.message : String(evaluateError));
    } finally {
      setBusy(false);
    }
  }

  async function respondTournamentCard(cardId: string, optionId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/decision-cards/respond", {
        method: "POST",
        body: JSON.stringify({ cardId, optionId })
      });
      await refresh();
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: state?.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
    } catch (responseError) {
      setError(responseError instanceof Error ? responseError.message : String(responseError));
    } finally {
      setBusy(false);
    }
  }

  async function promoteTournamentWinner(tournamentId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api<{
        state: { project: { revision: number } };
        promoted: boolean;
        playerOutcome: "passed" | "inconclusive" | null;
      }>("/api/tournaments/promote-winner", {
        method: "POST",
        body: JSON.stringify({ tournamentId })
      });
      await refresh();
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: response.state.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
      setTournamentMessage(
        response.promoted
          ? response.playerOutcome === "inconclusive"
            ? `获胜方案已提升到主线 rev ${response.state.project.revision}；但观测信号未包含预期行为，实验记为 inconclusive，G1 仍缺玩家证据。`
            : `获胜方案已提升到主线 rev ${response.state.project.revision}${response.playerOutcome === "passed" ? "，玩家行为证据已生成。" : "。"}`
          : `获胜方案已经提升到主线 rev ${response.state.project.revision}，无需重复操作。`
      );
    } catch (promotionError) {
      setError(promotionError instanceof Error ? promotionError.message : String(promotionError));
    } finally {
      setBusy(false);
    }
  }

  async function openPlayerRunner(projectId: string) {
    const playerWindow = window.open("about:blank", "_blank");
    if (!playerWindow) {
      setError("浏览器阻止了纯玩家入口窗口，请允许本地站点打开新窗口后重试。");
      return;
    }
    try {
      const issued = await api<{ ticket: string }>("/api/player/tickets", {
        method: "POST",
        body: JSON.stringify({ projectId })
      });
      playerWindow.opener = null;
      playerWindow.location.href = `/?player=1&projectId=${encodeURIComponent(projectId)}#ticket=${encodeURIComponent(issued.ticket)}`;
    } catch (ticketError) {
      playerWindow.close();
      setError(ticketError instanceof Error ? ticketError.message : String(ticketError));
    }
  }

  async function updateTrialContext(
    trialId: string,
    patch: Partial<Pick<TournamentTrial, "fatigue" | "familiarity">>
  ) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/tournaments/trials/context", {
        method: "POST",
        body: JSON.stringify({ trialId, ...patch })
      });
      await refresh();
    } catch (contextError) {
      setError(contextError instanceof Error ? contextError.message : String(contextError));
    } finally {
      setBusy(false);
    }
  }

  async function selectAlternative(alternative: NonNullable<Proposal["alternatives"]>[number]) {
    if (!proposal || !state) return;
    setBusy(true);
    try {
      const preview = await api<{ findings: Finding[]; impact?: ImpactReport }>("/api/design/preview", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, patch: alternative.patch })
      });
      setPreviewFindings(preview.findings);
      setImpactReport(preview.impact ?? null);
      setProposal({
        ...proposal,
        patch: alternative.patch,
        reply: alternative.summary,
        strongestCounterargument: alternative.strongestCounterargument,
        strongerAlternative: alternative.strongerAlternative
      });
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : String(previewError));
    } finally {
      setBusy(false);
    }
  }

  async function promoteScenario(scenarioId: string) {
    setBusy(true);
    try {
      await api("/api/scenarios/promote", {
        method: "POST",
        body: JSON.stringify({ scenarioId })
      });
      await refresh();
      setSelectedScenarioId(scenarioId);
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: state?.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
    } catch (promoteError) {
      setError(promoteError instanceof Error ? promoteError.message : String(promoteError));
    } finally {
      setBusy(false);
    }
  }

  async function abandonScenario(scenarioId: string) {
    setBusy(true);
    try {
      await api("/api/scenarios/abandon", {
        method: "POST",
        body: JSON.stringify({ scenarioId })
      });
      await refresh();
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: state?.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
    } catch (abandonError) {
      setError(abandonError instanceof Error ? abandonError.message : String(abandonError));
    } finally {
      setBusy(false);
    }
  }

  async function rollbackLastRevision() {
    if (!state || busy || !state.rollback) return;
    setBusy(true);
    setError(null);
    try {
      const response = await api<{
        state: { project: { revision: number } };
        rolledBackFrom: number;
        restoredRevision: number;
      }>("/api/revisions/rollback", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          expectedRevision: state.project.revision
        })
      });
      await refresh();
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: state.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
      setRollbackMessage(
        `已生成主线 rev ${response.state.project.revision}：恢复 r${response.restoredRevision} 的内容；r${response.rolledBackFrom} 的证据按依赖重新判定。`
      );
    } catch (rollbackError) {
      setError(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
    } finally {
      setBusy(false);
    }
  }

  async function addScenarioLayer(scenarioId: string) {
    const text = layerPrompt.trim();
    if (!text || !state) return;
    setBusy(true);
    try {
      const result = await api<{ proposal: Proposal }>("/api/design/propose", {
        method: "POST",
        body: JSON.stringify({ projectId: state.project.id, scenarioId, message: text })
      });
      await api("/api/scenarios/layer", {
        method: "POST",
        body: JSON.stringify({ scenarioId, proposal: result.proposal })
      });
      await refresh();
      setSelectedScenarioId(scenarioId);
      setLayerPrompt("");
      if (searchReport) {
        const refreshedSearch = await api<{ report: MechanismSearchReport }>("/api/mechanisms/search", {
          method: "POST",
          body: JSON.stringify({ projectId: state.project.id })
        });
        setSearchReport(refreshedSearch.report);
      }
    } catch (layerError) {
      setError(layerError instanceof Error ? layerError.message : String(layerError));
    } finally {
      setBusy(false);
    }
  }

  async function createExperimentForScenario() {
    if (!state) return;
    const scenarioId = experimentScenarioId || selectedScenario?.id || state.scenarios.find((item) => item.status === "open")?.id;
    if (!scenarioId) return;
    const scenario = state.scenarios.find((item) => item.id === scenarioId);
    if (!scenario) return;
    const isEcho = experimentCreateKind === "echo";
    setBusy(true);
    try {
      const result = await api<{ experiment: ExperimentRecord }>("/api/experiments", {
        method: "POST",
        body: JSON.stringify({
          projectId: state.project.id,
          scenarioId,
          evidenceKind: experimentCreateKind,
          requiredParticipants: 2,
          name: isEcho ? `回响验证：${scenario.name}` : `试玩验证：${scenario.name}`,
          hypothesis: isEcho
            ? "玩过的人能用自己的话复述这套体验的一个具体瞬间或取舍，而不只是记得画面或按钮。"
            : "首次接触玩家会理解当前方案，并出现预期选择，而不是机械重复或放弃。",
          targetPlayers: isEcho
            ? "玩过当前方案的目标玩家；原样记录复述与联想，不替玩家总结"
            : "首次接触目标体验的玩家；熟人和开发者只作诊断",
          positiveSignal: isEcho
            ? "能主动说出一个具体规则、一次取舍或一个记得住的瞬间，并与真实玩法一致"
            : "无需帮助主动继续、重试，并能说出一次具体取舍",
          negativeSignal: isEcho
            ? "只能复述画面或按钮，记不起任何选择、规则或瞬间，或描述与真实玩法矛盾"
            : "停顿、误读、放弃，或只执行无意识的固定循环",
          ambiguousSignal: isEcho
            ? "只说“还行／不错”但说不出任何具体内容，需要主持人提示才能回忆"
            : "完成流程但说不出选择原因，或口头说好却立即停止"
        })
      });
      await refresh();
      setSelectedExperimentId(result.experiment.id);
      setEditingExperimentId(null);
    } catch (experimentError) {
      setError(experimentError instanceof Error ? experimentError.message : String(experimentError));
    } finally {
      setBusy(false);
    }
  }

  async function updateExperimentDesign(experimentId: string, design: ExperimentDesignInput): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await api<{ experiment: ExperimentRecord }>(`/api/experiments/${encodeURIComponent(experimentId)}`, {
        method: "PATCH",
        body: JSON.stringify(design)
      });
      await refresh();
      setEditingExperimentId(null);
      return true;
    } catch (designError) {
      setError(designError instanceof Error ? designError.message : String(designError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addObservationToExperiment(experimentId: string) {
    if (!observationBehavior.trim()) return;
    setBusy(true);
    try {
      await api("/api/observations", {
        method: "POST",
        body: JSON.stringify({
          experimentId,
          participant: observationParticipant.trim() || "P1",
          phase: observationPhase,
          elapsedSeconds: observationElapsed ? Number(observationElapsed) : null,
          behavior: observationBehavior,
          quote: observationQuote,
          signal: observationSignal
        })
      });
      await refresh();
      setObservationBehavior("");
      setObservationQuote("");
      const match = /^P(\d+)$/i.exec(observationParticipant.trim());
      if (match) setObservationParticipant(`P${Number(match[1]) + 1}`);
    } catch (observationError) {
      setError(observationError instanceof Error ? observationError.message : String(observationError));
    } finally {
      setBusy(false);
    }
  }

  async function decideExperimentOutcome(experimentId: string, outcome: "passed" | "failed" | "inconclusive") {
    setBusy(true);
    try {
      await api("/api/experiments/outcome", {
        method: "POST",
        body: JSON.stringify({ experimentId, outcome })
      });
      await refresh();
    } catch (outcomeError) {
      setError(outcomeError instanceof Error ? outcomeError.message : String(outcomeError));
    } finally {
      setBusy(false);
    }
  }

  async function generateLayerFromExperiment(experimentId: string) {
    setBusy(true);
    try {
      const result = await api<{ scenario: Scenario; proposal: Proposal }>("/api/experiments/next-layer", {
        method: "POST",
        body: JSON.stringify({ experimentId })
      });
      await refresh();
      setSelectedScenarioId(result.scenario.id);
      setView("iterations");
    } catch (layerError) {
      setError(layerError instanceof Error ? layerError.message : String(layerError));
    } finally {
      setBusy(false);
    }
  }

  async function launchCaptureWindow(experiment: ExperimentRecord) {
    if (!experiment.scenarioId || experiment.status === "completed" || experiment.status === "abandoned") return;
    if (!activeLab) {
      setError("当前项目没有已注册的可运行实验适配器。");
      return;
    }
    setBusy(true);
    setCaptureMessage(null);
    try {
      const endpoint = `/api/labs/${encodeURIComponent(activeLab.id)}/launch`;
      const response = await api<{ launched: { sessionId: string; prototypeDir: string; engineVersion: string } }>(
        endpoint,
        {
          method: "POST",
          body: JSON.stringify({ scenarioId: experiment.scenarioId, experimentId: experiment.id })
        }
      );
      setCaptureMessage(
        `Godot ${response.launched.engineVersion} 窗口已打开。完成或关闭窗口后，轨迹会自动校验并出现在下方；不要重复启动同一轮。`
      );
      await refresh();
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : String(captureError));
    } finally {
      setBusy(false);
    }
  }

  async function reviewCapturedSession(sessionId: string, labId: string) {
    setReviewingSessionId(sessionId);
    try {
      await api(`/api/labs/${encodeURIComponent(labId)}/sessions/review`, {
        method: "POST",
        body: JSON.stringify({ sessionId })
      });
      await refresh();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : String(reviewError));
    } finally {
      setReviewingSessionId(null);
    }
  }

  async function decideCapturedSession(
    sessionId: string,
    decision: "confirm" | "override",
    signal?: TraceSignal,
    labId?: string
  ) {
    const targetLabId = labId ?? activeLab?.id;
    if (!targetLabId) {
      setError("当前项目没有已注册的实验适配器。");
      return;
    }
    setBusy(true);
    setCaptureMessage(null);
    try {
      const result = await api<{ scenario: Scenario }>(`/api/labs/${encodeURIComponent(targetLabId)}/sessions/decide`, {
        method: "POST",
        body: JSON.stringify({ sessionId, decision, signal })
      });
      await refresh();
      setSelectedScenarioId(result.scenario.id);
      setView("iterations");
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : String(decisionError));
    } finally {
      setBusy(false);
    }
  }

  async function runMicroLab(scenarioId: string) {
    setBusy(true);
    setMicroLabMessage(null);
    try {
      const scenario = state?.scenarios.find((item) => item.id === scenarioId);
      const policy = scenario?.labStrategy?.defaultPolicy ?? undefined;
      if (!activeLab) throw new Error("当前项目没有支持独立策略运行的实验适配器。");
      const response = await api<{ run: MicroLabRun }>(`/api/labs/${encodeURIComponent(activeLab.id)}/run-auto`, {
        method: "POST",
        body: JSON.stringify({ scenarioId, policy })
      });
      setMicroLabRun(response.run);
      await refresh();
    } catch (microError) {
      setError(microError instanceof Error ? microError.message : String(microError));
    } finally {
      setBusy(false);
    }
  }

  async function launchMicroLab(scenarioId: string) {
    setMicroLabMessage(null);
    try {
      if (!activeLab) throw new Error("当前项目没有已注册的 Lab Adapter。");
      const experiment = state?.experiments.find((item) => item.scenarioId === scenarioId && item.status === "running");
      if (!experiment) throw new Error("先在 Experiment Lab 为这个推演建立试玩实验，再回来启动绑定采集。");
      const response = await api<{ launched: { prototypeDir: string; engineVersion: string } }>(`/api/labs/${encodeURIComponent(activeLab.id)}/launch`, {
        method: "POST",
        body: JSON.stringify({ scenarioId, experimentId: experiment.id })
      });
      setMicroLabMessage(`已打开 Godot ${response.launched.engineVersion} 窗口：${response.launched.prototypeDir}`);
    } catch (launchError) {
      setError(launchError instanceof Error ? launchError.message : String(launchError));
    }
  }

  const g1 = state?.gates.find((gate) => gate.gate === "G1");
  const activeGate = state?.gates.find((gate) => gate.gate === state.project.stage);
  const selectedScenario =
    state?.scenarios.find((scenario) => scenario.id === selectedScenarioId) ??
    state?.scenarios[0] ??
    null;
  const selectedExperiment =
    state?.experiments.find((experiment) => experiment.id === selectedExperimentId) ??
    state?.experiments[0] ??
    null;
  const selectedExperimentEditable = Boolean(
    selectedExperiment &&
    (selectedExperiment.status === "running" || selectedExperiment.status === "planned") &&
    !selectedExperiment.bindingStale &&
    selectedExperiment.observations.length === 0 &&
    ["player_behavior", "echo"].includes(selectedExperiment.evidenceKind)
  );
  const activeLab = state?.labs.find((lab) => lab.active) ?? null;
  const selectedLabSessions = (state?.labSessions ?? []).filter(
    (view) => view.session.experimentId === selectedExperiment?.id
  );
  const selectedMicroPolicy =
    selectedScenario?.labStrategy?.defaultPolicy ?? "default";
  const proposalStale = Boolean(proposal && state && proposal.patch.baseRevision !== state.project.revision);
  const activeConversationArchived =
    conversations.find((item) => item.id === activeConversationId)?.status === "archived";
  const validPlayerEvidenceCount =
    state?.evidence.filter(
      (item) => item.kind === "player_behavior" && item.status === "passed" && item.fresh
    ).length ?? 0;
  const nodeMap = useMemo(() => new Map((state?.nodes ?? []).map((node, index) => [node.id, { node, index }])), [state?.nodes]);

  const myProjects = projects.filter((project) => !project.isSample && !project.archivedAt);
  const archivedProjects = projects.filter((project) => !project.isSample && project.archivedAt);
  const sampleProjects = projects.filter((project) => project.isSample);
  const createTemplates: Array<{ id: string; name: string; description: string }> = [
    { id: "blank", name: "空白项目", description: "仅建立意图图，不预设 Godot 机制插件；适合先整理设计问题。" },
    ...sampleProjects.map((project) => ({
      id: project.id,
      name: project.name,
      description: project.description
    }))
  ];

  function renderProjectCenter() {
    if (!projectCenterOpen) return null;
    return (
      <div className="project-modal-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) setProjectCenterOpen(false);
      }}>
        <section ref={projectModalRef} tabIndex={-1} className="project-modal" role="dialog" aria-modal="true" aria-label="项目中心">
          <header className="project-modal-head">
            <div>
              <small>PROJECT CENTER</small>
              <h2>我的项目</h2>
              <p>示例模板只作为起点；你的项目数据、修订和证据完全隔离。</p>
            </div>
            <button className="modal-close" aria-label="关闭项目中心" disabled={busy} onClick={() => setProjectCenterOpen(false)}><X size={18} /></button>
          </header>
          <nav className="project-modal-tabs">
            <button className={projectPanel === "list" ? "active" : ""} onClick={() => setProjectPanel("list")}>项目列表 <span>{myProjects.length}</span></button>
            <button className={projectPanel === "create" ? "active" : ""} onClick={() => {
              setProjectPanel("create");
              setProjectActionMessage(null);
            }}><Plus size={13} />新建项目</button>
            <button className={projectPanel === "archived" ? "active" : ""} onClick={() => setProjectPanel("archived")}>已归档 <span>{archivedProjects.length}</span></button>
          </nav>
          {projectActionMessage && <div className="project-action-message"><Check size={14} />{projectActionMessage}</div>}
          {error && <div className="project-action-error"><CircleAlert size={14} /><span>{error}</span><button aria-label="关闭错误提示" onClick={() => setError(null)}><X size={14} /></button></div>}

          {projectPanel === "create" && (
            <div className="project-create-panel">
              <label className="project-field">
                <span>项目名称</span>
                <input autoFocus maxLength={80} value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} placeholder="例如：雾港快递" />
              </label>
              <label className="project-field">
                <span>一句说明（可选）</span>
                <textarea rows={2} value={newProjectDescription} onChange={(event) => setNewProjectDescription(event.target.value)} placeholder="只写这个项目最值得验证的体验，不需要商业计划书。" />
              </label>
              <label className="project-field">
                <span>项目工作目录（可选）</span>
                <div className="workspace-input-row">
                  <input value={newProjectWorkspace} onChange={(event) => setNewProjectWorkspace(event.target.value)} placeholder="留空自动创建到 workspaces/<项目ID>" />
                  <button type="button" onClick={() => void pickDirectory(newProjectWorkspace).then((selected) => { if (selected) setNewProjectWorkspace(selected); })}><FolderOpen size={13} />选择目录</button>
                </div>
                <small>后续 Godot 微原型、游戏代码和设计产物会写入该项目目录。</small>
              </label>
              <div className="project-template-label"><strong>起点模板</strong><small>从示例模板创建时只复制意图图与关系，不复制场景、实验、证据或运行数据。</small></div>
              <div className="project-template-grid">
                {createTemplates.map((template) => (
                  <button type="button" key={template.id} className={`project-template-option ${newProjectTemplateId === template.id ? "active" : ""}`} onClick={() => setNewProjectTemplateId(template.id)}>
                    <strong>{template.name}</strong>
                    <small>{template.description || "从空白意图图开始"}</small>
                  </button>
                ))}
              </div>
              <div className="project-create-actions">
                <button className="secondary-action" disabled={busy} onClick={() => setProjectPanel("list")}>取消</button>
                <button className="primary-action" disabled={busy || !newProjectName.trim()} onClick={() => void createProject()}><Plus size={14} />{busy ? "创建中…" : "创建并打开"}</button>
              </div>
            </div>
          )}

          {projectPanel === "archived" && (
            <div className="project-archived-panel">
              {archivedProjects.length === 0 ? (
                <div className="project-empty-state"><Archive size={24} /><strong>没有已归档项目</strong><p>归档只是移出默认列表，数据不会删除，可随时恢复。</p></div>
              ) : archivedProjects.map((project) => (
                <article className="project-archive-card" key={project.id}>
                  <div>
                    <strong>{project.name}</strong>
                    <p>{project.description || "没有项目说明"}</p>
                    <small>{project.stage} · rev {project.revision} · 归档于 {displayDate(project.archivedAt)}</small>
                  </div>
                  <div className="project-card-actions">
                    <button disabled={busy} onClick={() => void restoreProject(project.id)}><RotateCcw size={13} />恢复</button>
                    <button className="danger" disabled={busy} onClick={() => {
                      setDeleteTargetId(project.id);
                      setDeleteConfirmName("");
                    }}><Trash2 size={13} />永久删除</button>
                  </div>
                  {deleteTargetId === project.id && (
                    <div className="project-delete-confirm">
                      <p>永久删除会移除该项目及全部从属数据，无法恢复。请输入准确项目名确认：</p>
                      <input aria-label="确认项目名称" value={deleteConfirmName} onChange={(event) => setDeleteConfirmName(event.target.value)} placeholder={project.name} />
                      <div>
                        <button disabled={busy} onClick={() => { setDeleteTargetId(null); setDeleteConfirmName(""); }}>取消</button>
                        <button className="danger" disabled={busy || deleteConfirmName !== project.name} onClick={() => void deleteArchivedProject()}>确认永久删除</button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {projectPanel === "list" && (
            <div className="project-list-panel">
              <div className="project-section-head"><div><strong>我的项目</strong><small>只显示你创建的项目</small></div><button className="primary-compact" onClick={() => setProjectPanel("create")}><Plus size={13} />新建项目</button></div>
              {myProjects.length === 0 ? (
                <div className="project-empty-state">
                  <FolderKanban size={26} />
                  <strong>还没有自己的项目</strong>
                  <p>先创建一个项目。示例模板不会自动混入你的工作区。</p>
                  <button className="primary-action" onClick={() => setProjectPanel("create")}><Plus size={14} />创建我的第一个项目</button>
                </div>
              ) : (
                <div className="project-card-list">
                  {myProjects.map((project) => (
                    <article className={`project-card ${state?.project.id === project.id ? "active" : ""}`} key={project.id}>
                      <div className="project-card-main">
                        <div className="project-card-title"><strong>{project.name}</strong>{state?.project.id === project.id && <span>当前项目</span>}</div>
                        <p>{project.description || "没有项目说明"}</p>
                        <small>{project.stage} · rev {project.revision} · 更新于 {displayDate(project.updatedAt)}</small>
                        <code className="project-workspace-path">{project.workspacePath ?? "未配置工作目录"}</code>
                      </div>
                      {editingProjectId === project.id ? (
                        <div className="project-rename-form">
                          <label>项目名称<input autoFocus maxLength={80} value={editingProjectName} onChange={(event) => setEditingProjectName(event.target.value)} /></label>
                          <label>一句说明<textarea rows={2} maxLength={400} value={editingProjectDescription} onChange={(event) => setEditingProjectDescription(event.target.value)} placeholder="只写这个项目最值得验证的体验" /></label>
                          <div className="project-rename-actions">
                            <button disabled={busy || !editingProjectName.trim()} onClick={() => void renameProject(project.id)}>保存</button>
                            <button disabled={busy} onClick={() => { setEditingProjectId(null); setEditingProjectName(""); setEditingProjectDescription(""); }}>取消</button>
                          </div>
                        </div>
                      ) : (
                        <div className="project-card-actions">
                          <button className="open" disabled={busy || state?.project.id === project.id} onClick={() => void switchProject(project.id)}><FolderOpen size={13} />{state?.project.id === project.id ? "已打开" : "打开"}</button>
                          <button disabled={busy} onClick={() => { setEditingProjectId(project.id); setEditingProjectName(project.name); setEditingProjectDescription(project.description ?? ""); }}><Pencil size={13} />编辑信息</button>
                          <button disabled={busy} onClick={() => void archiveProject(project.id)}><Archive size={13} />归档</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
              <details className="sample-projects">
                <summary><span><strong>示例项目</strong><small>系统模板，不是你的开发项目</small></span><b>{sampleProjects.length}</b></summary>
                <div className="project-card-list">
                  {sampleProjects.map((project) => (
                    <article className={`project-card sample ${state?.project.id === project.id ? "active" : ""}`} key={project.id}>
                      <div className="project-card-main">
                        <div className="project-card-title"><strong>{project.name}</strong><span className="sample-badge">示例</span>{state?.project.id === project.id && <span>当前查看</span>}</div>
                        <p>{project.description}</p>
                        <small>{project.stage} · rev {project.revision} · 仅作演示与模板</small>
                        <code className="project-workspace-path">{project.workspacePath ?? "模板目录未配置"}</code>
                      </div>
                      <div className="project-card-actions">
                        <button className="open" disabled={busy} onClick={() => void switchProject(project.id)}><FolderOpen size={13} />打开示例</button>
                        <button disabled={busy} onClick={() => {
                          setNewProjectTemplateId(project.id);
                          setNewProjectName(`${project.name} · 我的项目`);
                          setNewProjectDescription("");
                          setProjectPanel("create");
                        }}><Plus size={13} />以它为模板新建</button>
                      </div>
                    </article>
                  ))}
                </div>
              </details>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (!booted) {
    return <div className="project-boot-screen"><div className="brand-mark"><Hammer size={22} /></div><strong>正在打开 Game Foundry…</strong></div>;
  }

  function renderDirectoryPicker() {
    if (!directoryPicker) return null;
    return (
      <DirectoryPickerDialog
        initialPath={directoryPicker.initialPath}
        api={api}
        onSelect={(selected) => closeDirectoryPicker(selected)}
        onCancel={() => closeDirectoryPicker(null)}
      />
    );
  }

  if (!state) {
    return (
      <div className="project-onboarding">
        <header className="onboarding-brand"><div className="brand-mark"><Hammer size={20} /></div><div><strong>Game Foundry</strong><small>AI-native game design foundry</small></div></header>
        <main className="onboarding-main">
          <div className="onboarding-eyebrow">你的本地游戏设计工作台</div>
          <h1>从你的项目开始。</h1>
          <p>这里不会默认打开示例或测试数据。先创建自己的项目，或者主动查看示例模板。</p>
          <div className="onboarding-actions">
            <button className="primary-action large" onClick={() => { setProjectPanel("create"); setProjectCenterOpen(true); }}><Plus size={18} />新建我的项目</button>
            <button className="secondary-action large" onClick={() => { setProjectPanel("list"); setProjectCenterOpen(true); }}><FolderKanban size={17} />浏览示例项目{archivedProjects.length > 0 ? ` · 已归档 ${archivedProjects.length}` : ""}</button>
          </div>
          <div className="onboarding-points">
            <div><span>01</span><strong>项目之间彻底隔离</strong><p>每个项目独立保存意图图、场景、实验、证据和门禁。</p></div>
            <div><span>02</span><strong>示例只是模板</strong><p>从示例新建时只复制意图图，不带走演示实验或证据。</p></div>
            <div><span>03</span><strong>随时回到上次项目</strong><p>刷新或重新打开后自动恢复当前项目。</p></div>
          </div>
        </main>
        {renderProjectCenter()}
        {renderDirectoryPicker()}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="rail">
        <div className="brand">
          <div className="brand-mark"><Hammer size={18} strokeWidth={2.4} /></div>
          <div><strong>Game Foundry</strong><span>local workbench</span></div>
        </div>
        <nav>
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={view === item.id ? "nav-item active" : "nav-item"} onClick={() => setView(item.id)}>
                <Icon size={18} />
                <span><strong>{item.label}</strong><small>{item.note}</small></span>
                {view === item.id && <ChevronRight size={16} />}
              </button>
            );
          })}
        </nav>
        <div className="rail-bottom">
          <div className="local-pill"><span className="live-dot" />127.0.0.1 · local only</div>
          <p>状态图管意图，SQLite 管事务，Git/CAS 管真实产物。</p>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <div className="project-line"><span>{state?.project.stage ?? "G0"}</span><span>rev {state?.project.revision ?? "—"}</span><span>rule pack 2026.12.19.1</span></div>
            <div className="project-title-row">
              <h1>{state?.project.name ?? "Loading project"}</h1>
              {state?.project.isSample && <span className="sample-badge">示例模板</span>}
              <button className="project-switcher" aria-label="打开项目中心" disabled={busy} onClick={() => {
                setProjectPanel("list");
                setProjectActionMessage(null);
                setProjectCenterOpen(true);
              }}><FolderKanban size={14} />切换项目<ChevronDown size={13} /></button>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="stage-status"><CircleDot size={14} /> {state?.project.stage === "STOPPED" ? "R0 stopped" : state?.project.stage === "R0" ? (state.research.researchApproved ? "R0 passed" : "R0 blocked") : state?.project.stage === "G6" ? (state.online.observationVerified ? "G6 passed" : "G6 active") : state?.project.stage === "G4" ? "G3 passed" : state?.project.stage === "G3" ? "G2 passed" : activeGate ? `${activeGate.gate} ${activeGate.status}` : g1 ? `G1 ${g1.status}` : "loading"}</div>
            <button className="icon-button" onClick={() => void refresh()} aria-label="刷新"><RotateCcw size={17} /></button>
          </div>
        </header>

        {error && <div className="error-banner"><CircleAlert size={16} /> {error}<button onClick={() => setError(null)}><X size={15} /></button></div>}

        {view === "research" && (
          <div className="wide-view research-view">
            <section className="panel research-panel">
              <div className="research-head">
                <div>
                  <small>R0 · INDUSTRY &amp; CATEGORY RESEARCH</small>
                  <h2>Research Room</h2>
                  <p>先抓取真实品类样本，再把机会、风险和最强反证变成一次立项决定。这里不为凑报告而写市场材料。</p>
                </div>
                <span className={`research-status ${state.research.g0ApprovalFresh ? "passed" : state.research.researchApproved ? "needs-decision" : "blocked"}`}>
                  {researchStatusText(state.research)}
                </span>
              </div>

              {!state.research.tracked ? (
                <div className="research-readonly">
                  <BookOpen size={22} />
                  <div><strong>示例项目只读</strong><p>以它新建自己的项目后，Research Room 才会抓取外部来源并保存调研快照。</p></div>
                </div>
              ) : (
                <>
                  <div className="research-launch-card">
                    <div className="research-launch-copy">
                      <small>AI RESEARCH CONNECTOR · STEAM US STOREFRONT</small>
                      <h3>先回答：这个品类现在是什么样子，值不值得为它立项？</h3>
                      <p>系统会抓取同检索词下的头部游戏，保存原始元数据与 SHA-256，再把可核对事实和 AI 推断分开。商店搜索不是市场规模，更不是销量预测。</p>
                    </div>
                    <div className="research-input-grid">
                      <label>
                        <span>一句话项目想法</span>
                        <textarea rows={2} value={researchIdea} onChange={(event) => setResearchIdea(event.target.value)} placeholder="例如：单人动作 roguelike，用短局验证风险判断" />
                      </label>
                      <label>
                        <span>Steam 品类检索词（可选）</span>
                        <input value={researchQuery} onChange={(event) => setResearchQuery(event.target.value)} placeholder="留空自动提取；也可填 roguelike / puzzle / farming sim" />
                      </label>
                    </div>
                    <div className="research-launch-actions">
                      <button className="research-run" disabled={busy || !researchIdea.trim()} onClick={() => void runResearch()}>
                        <Search size={15} />{busy ? "正在抓取并分析公开来源…" : state.research.brief ? "重新运行品类调研" : "运行 AI 品类调研"}
                      </button>
                      <small>最低门槛：至少 3 个有效比较样本；快照 30 天后自动过期。</small>
                    </div>
                  </div>

                  {researchMessage && <div className="research-message"><Check size={15} />{researchMessage}</div>}

                  {state.research.brief && (() => {
                    const brief = state.research.brief;
                    const facts = brief.findings.filter((finding) => finding.basis === "fact");
                    const inferences = brief.findings.filter((finding) => finding.basis === "inference");
                    return (
                      <div className="research-results">
                        {brief.stale && (
                          <div className="research-stale"><CircleAlert size={16} /><span>该快照已超过 30 天，旧市场信息不能继续放行 G0。请重新运行调研。</span></div>
                        )}

                        <article className={`research-decision-card recommendation-${brief.recommendation}`}>
                          <div className="research-decision-top">
                            <div>
                              <small>AI 推荐 · {brief.recommendationLabel}</small>
                              <h3>{brief.idea}</h3>
                              <p><b>检索词：</b>{brief.query} · <b>有效比较：</b>{brief.comparables.length} 款 · <b>来源快照：</b>{brief.sources.length} 份</p>
                            </div>
                            <span>{brief.decision === "proceed" ? "已决定推进" : brief.decision === "narrow" ? "已决定缩范围" : brief.decision === "stop" ? "已决定停止" : "等待你的决定"}</span>
                          </div>
                          <p className="research-reason">{brief.recommendationReason}</p>
                          <div className="research-counter-grid">
                            <div><small>最强反证</small><p>{brief.strongestCounterargument}</p></div>
                            <div><small>下一步最便宜的验证</small><p>{brief.nextValidation}</p></div>
                          </div>
                          {brief.status === "ready" && !brief.stale && (
                            <div className="research-decision-controls">
                              <label>
                                <span>决策备注 / 缩范围限制（选“先缩范围”时必填）</span>
                                <input value={researchNote} onChange={(event) => setResearchNote(event.target.value)} placeholder="例如：只做单机、单一核心机制、不做多人" />
                              </label>
                              <div>
                                <button className="research-proceed" disabled={busy} onClick={() => void decideResearch("proceed")}><Check size={14} />带反证推进到 G0</button>
                                <button className="research-narrow" disabled={busy} onClick={() => void decideResearch("narrow")}><ShieldCheck size={14} />先缩范围再立项</button>
                                <button className="research-stop" disabled={busy} onClick={() => void decideResearch("stop")}><X size={14} />停止这个方向</button>
                              </div>
                            </div>
                          )}
                          {brief.status === "insufficient" && (
                            <div className="research-insufficient-note">当前样本不足，不能由人强行放行。换一个更接近玩家搜索习惯的品类词后重新运行。</div>
                          )}
                          {state.research.researchApproved && !state.research.g0ApprovalFresh && (
                            <div className="research-g0-confirm">
                              {state.research.missingNodeTypes.length > 0 ? (
                                <>
                                  <div><small>R0 已通过 · G0 结构未齐</small><p>还缺：{state.research.missingNodeTypes.join("、")}。让 Director 把调研里的机会与反证写成项目宪章、玩家承诺、体验支柱和核心循环。</p></div>
                                  <button onClick={() => setView("studio")}>去 Director 补全 G0 <ArrowRight size={14} /></button>
                                </>
                              ) : (
                                <>
                                  <div><small>G0 人工确认</small><p>宪章结构已齐。确认即代表你接受当前意义、玩家承诺、体验支柱、核心循环，以及调研留下的最强反证。</p></div>
                                  <label><span>确认备注（可选）</span><input value={researchNote} onChange={(event) => setResearchNote(event.target.value)} placeholder="例如：接受单人范围与 30 天验证上限" /></label>
                                  <button className="research-proceed" disabled={busy} onClick={() => void confirmG0Charter()}><Check size={14} />确认当前宪章并放行 G0</button>
                                </>
                              )}
                            </div>
                          )}
                          {state.research.g0ApprovalFresh && (
                            <div className="research-approved"><Check size={16} /><span>G0 已由你确认。当前宪章的核心内容若被修改，旧确认会自动失效并退回待确认。</span></div>
                          )}
                          {brief.decision === "stop" && (
                            <div className="research-stopped"><CircleAlert size={16} /><span>你已停止这个方向。可以修改想法或检索词后重新调研，但平台不会沿用旧批准。</span></div>
                          )}
                        </article>

                        <div className="research-findings-grid">
                          <article className="research-finding-column facts">
                            <div><Code2 size={17} /><strong>外部事实</strong><small>来源可核对，不冒充判断</small></div>
                            {facts.map((finding) => (
                              <div className="research-finding" key={finding.id}>
                                <span>{findingCategoryLabel(finding.category)}</span>
                                <p>{finding.statement}</p>
                                <small>{finding.sourceIds.length} 个来源</small>
                              </div>
                            ))}
                          </article>
                          <article className="research-finding-column inferences">
                            <div><Sparkles size={17} /><strong>AI 推断与反证</strong><small>只是待验证假设</small></div>
                            {inferences.length ? inferences.map((finding) => (
                              <div className="research-finding" key={finding.id}>
                                <span>{findingCategoryLabel(finding.category)} · 置信度 {Math.round(finding.confidence * 100)}%</span>
                                <p>{finding.statement}</p>
                                <small>{finding.sourceIds.length} 个来源</small>
                              </div>
                            )) : <p className="research-no-inference">当前没有足够样本形成方向性推断。</p>}
                          </article>
                        </div>

                        <div className="research-comparables-head"><div><strong>比较样本</strong><small>商店元数据是发现入口，不是销量、利润或玩家体验证据</small></div><span>{brief.comparables.length} 款</span></div>
                        <div className="research-comparable-grid">
                          {brief.comparables.map((item) => (
                            <article className="research-comparable" key={item.appId}>
                              <div className="research-comparable-title">
                                <div><strong>{item.title}</strong><small>{item.developers.join(" / ") || "开发者未标注"}</small></div>
                                <a href={item.url} target="_blank" rel="noreferrer" aria-label={`打开 ${item.title} 的 Steam 页面`}><ExternalLink size={15} /></a>
                              </div>
                              <p>{item.shortDescription || "商店未提供简介。"}</p>
                              <div className="research-comparable-facts">
                                <span><b>价格</b>{item.isFree ? "免费" : item.priceUsd !== null ? `$${item.priceUsd.toFixed(2)}` : "未公开"}</span>
                                <span><b>上线</b>{item.comingSoon ? "即将推出" : item.releaseDate ?? "未标注"}</span>
                                <span><b>Steam 推荐</b>{item.recommendationsTotal !== null ? item.recommendationsTotal.toLocaleString("zh-CN") : "未公开"}</span>
                              </div>
                              <div className="research-tags">{item.genres.slice(0, 4).map((genre) => <span key={genre}>{genre}</span>)}</div>
                            </article>
                          ))}
                        </div>

                        <details className="research-source-ledger">
                          <summary><BookOpen size={15} /><strong>来源快照台账</strong><span>{brief.sources.length} 份 · 有效期至 {new Date(brief.validUntil).toLocaleDateString("zh-CN")}</span></summary>
                          <div>
                            {brief.sources.map((source) => (
                              <article key={source.id}>
                                <div><strong>{source.title}</strong><small>{source.publisher} · 抓取于 {new Date(source.fetchedAt).toLocaleString("zh-CN")}</small></div>
                                <p>{source.excerpt || "无摘要"}</p>
                                <code>{source.contentSha256}</code>
                                <a href={source.url} target="_blank" rel="noreferrer">原始来源 <ExternalLink size={12} /></a>
                              </article>
                            ))}
                          </div>
                        </details>
                      </div>
                    );
                  })()}
                </>
              )}
            </section>
          </div>
        )}

        {view === "studio" && (
          <div className={`studio-grid ${inspectorOpen ? "inspector-open" : ""} ${impactExpanded ? "impact-expanded" : ""}`}>
            <button type="button" className="studio-inspector-backdrop" aria-label="关闭验收与方案面板" onClick={() => setInspectorOpen(false)} />
            <section className="chat-panel panel">
              <div className="panel-heading"><div><MessageSquareText size={17} /><span>Director</span></div><small>evidence first</small></div>
              <div className="conversation-bar">
                <div className="conversation-select-row">
                  {renamingConversation ? (
                    <div className="conversation-rename">
                      <input
                        aria-label="会话标题"
                        autoFocus
                        maxLength={120}
                        value={conversationTitleDraft}
                        onChange={(event) => setConversationTitleDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void renameActiveConversation();
                          }
                          if (event.key === "Escape") setRenamingConversation(false);
                        }}
                      />
                      <button type="button" aria-label="保存会话标题" onClick={() => void renameActiveConversation()}><Check size={13} /></button>
                      <button type="button" aria-label="取消重命名" onClick={() => setRenamingConversation(false)}><X size={13} /></button>
                    </div>
                  ) : (
                    <select
                      aria-label="切换会话"
                      value={activeConversationId ?? ""}
                      disabled={conversationLoading || conversations.length === 0}
                      onChange={(event) => {
                        if (event.target.value) void openConversation(event.target.value);
                      }}
                    >
                      {!activeConversationId && <option value="">{conversationLoading ? "加载会话…" : "暂无会话"}</option>}
                      {conversations.map((conversation) => (
                        <option key={conversation.id} value={conversation.id}>
                          {conversation.status === "archived" ? "［已归档］ " : ""}{conversation.title} · {conversation.messageCount}
                        </option>
                      ))}
                    </select>
                  )}
                  <button type="button" className="conversation-icon-button" aria-label="新建会话" title="新建会话" disabled={conversationLoading || busy} onClick={() => void createConversation()}><Plus size={14} /></button>
                  {!renamingConversation && (
                    <button
                      type="button"
                      className="conversation-icon-button"
                      aria-label="重命名会话"
                      title="重命名会话"
                      disabled={!activeConversationId || conversationLoading}
                      onClick={() => {
                        const active = conversations.find((item) => item.id === activeConversationId);
                        setConversationTitleDraft(active?.title ?? "");
                        setRenamingConversation(true);
                      }}
                    ><Pencil size={13} /></button>
                  )}
                  <button
                    type="button"
                    className="conversation-icon-button"
                    aria-label={conversations.find((item) => item.id === activeConversationId)?.status === "archived" ? "恢复会话" : "归档会话"}
                    title={conversations.find((item) => item.id === activeConversationId)?.status === "archived" ? "恢复会话" : "归档会话"}
                    disabled={!activeConversationId || conversationLoading}
                    onClick={() => {
                      const active = conversations.find((item) => item.id === activeConversationId);
                      if (active && activeConversationId) {
                        void setConversationStatus(activeConversationId, active.status === "archived" ? "active" : "archived");
                      }
                    }}
                  >{conversations.find((item) => item.id === activeConversationId)?.status === "archived" ? <RotateCcw size={13} /> : <Archive size={13} />}</button>
                  {deleteConversationId === activeConversationId && activeConversationId ? (
                    <>
                      <button type="button" className="conversation-delete-confirm" aria-label="确认永久删除会话" onClick={() => void deleteConversation(activeConversationId)}>确认删除</button>
                      <button type="button" className="conversation-icon-button" aria-label="取消删除会话" onClick={() => setDeleteConversationId(null)}><X size={13} /></button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="conversation-icon-button danger"
                      aria-label="删除会话"
                      title="永久删除会话"
                      disabled={!activeConversationId || conversationLoading}
                      onClick={() => setDeleteConversationId(activeConversationId)}
                    ><Trash2 size={13} /></button>
                  )}
                </div>
                <div className="conversation-scope" title={workspaceMemoryPath ?? state?.project.workspacePath ?? ""}>
                  <FolderKanban size={12} />
                  <span>工作空间记忆隔离</span>
                  <code>{(workspaceMemoryPath ?? state?.project.workspacePath ?? "未配置").split(/[\\/]/).filter(Boolean).at(-1)}</code>
                </div>
              </div>
              <div className="messages" ref={messagesRef}>
                {!conversationLoading && messages.length === 0 && (
                  <div className="message assistant conversation-empty">
                    <span>D</span>
                    <p>当前会话只读取本项目工作空间的记忆。可以直接描述你想验证或修改的游戏体验。</p>
                  </div>
                )}
                {messages.map((item) => <div key={item.id} className={`message ${item.role}`}><span>{item.role === "assistant" ? "D" : item.role === "system" ? "SYS" : "YOU"}</span><p>{item.text}</p></div>)}
                {busy && <div className="thinking"><Sparkles size={15} /><span>Director is compiling a structured change…</span></div>}
              </div>
              <div className="prompt-box">
                <textarea
                  disabled={conversationLoading || activeConversationArchived}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void submitMessage();
                    }
                  }}
                  placeholder={activeConversationArchived ? "已归档会话只读；点击上方恢复后才能继续" : "例如：把过热做得更紧张，让玩家必须在贪刀和主动释放之间判断"}
                  rows={3}
                />
                <button onClick={() => void submitMessage()} disabled={busy || conversationLoading || activeConversationArchived || !activeConversationId || !message.trim()}><Send size={16} />发送</button>
              </div>
              <div className="prompt-examples">
                <button onClick={() => setMessage("把过热做得更紧张，让玩家在贪刀和主动释放之间判断")}>收紧过热决策</button>
                <button onClick={() => setMessage("冲刺时贴着敌人攻击帧闪开，获得短暂反击机会")}>改冲刺时机</button>
              </div>
            </section>

            {state ? (
              <LocalImpactMap
                state={state}
                proposal={proposal?.patch ?? null}
                report={impactReport}
                selectedId={selectedNodeId}
                onSelect={setSelectedNodeId}
                expanded={impactExpanded}
                onToggleExpanded={() => setImpactExpanded((current) => !current)}
                onOpenInspector={() => setInspectorOpen(true)}
                onOpenView={(nextView) => setView(nextView)}
              />
            ) : (
              <section className="canvas-panel panel impact-map-loading">
                <Boxes size={20} />
                <span>正在加载影响图…</span>
              </section>
            )}

            <aside className="inspector panel">
              <div className="panel-heading">
                <div><ShieldCheck size={17} /><span>{proposal ? "Director proposal" : "Gate & evidence"}</span></div>
                <div className="panel-heading-tools">
                  <small>{proposal ? `${Math.round(proposal.patch.confidence * 100)}% confidence` : `rev ${state?.project.revision ?? "—"}`}</small>
                  <button type="button" className="studio-inspector-close" aria-label="关闭验收与方案面板" onClick={() => setInspectorOpen(false)}><X size={16} /></button>
                </div>
              </div>
              {proposal ? (
                <div className="proposal">
                  <div className="proposal-title"><span>PROPOSED PATCH</span><h2>{proposal.patch.title}</h2><p>{proposal.patch.rationale}</p></div>
                  {(proposal.alternatives?.length ?? 0) > 1 && (
                    <div className="variant-picker">
                      <strong>可操作替代</strong>
                      <div>
                        {proposal.alternatives?.map((alternative) => (
                          <button
                            key={alternative.id}
                            className={proposal.patch.id === alternative.patch.id ? "active" : ""}
                            onClick={() => void selectAlternative(alternative)}
                            disabled={busy}
                            title={alternative.summary}
                          >
                            <span>{alternative.label}</span>
                            <small>{alternative.summary}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {proposal.memoryUsed && (
                    <div className="memory-used">
                      <strong>本轮已读取迭代记忆 · r{proposal.memoryUsed.asOfRevision}</strong>
                      <div>
                        <span>{proposal.memoryUsed.freshEvidence} 条有效证据</span>
                        <span>{proposal.memoryUsed.experimentsReviewed} 个实验</span>
                        <span>{proposal.memoryUsed.rejectedCandidates} 个已否决候选</span>
                        <span>{proposal.memoryUsed.rollbacks} 次回退</span>
                        <span>{proposal.memoryUsed.gateBlockers} 个门禁问题</span>
                        {Boolean(proposal.memoryUsed.researchSources) && <span>{proposal.memoryUsed.researchSources} 个调研样本</span>}
                      </div>
                      {proposal.memoryUsed.latestLesson && <p>最近教训：{proposal.memoryUsed.latestLesson}</p>}
                      {proposal.memoryConflict && (
                        <p className="memory-conflict">
                          历史冲突：本提案与已否决方案「{proposal.memoryConflict.label}」参数相同。{proposal.memoryConflict.summary} 如仍要复测，需先改变上下文并明确说明理由。
                        </p>
                      )}
                    </div>
                  )}
                  <div className="evidence-block counter"><strong>最强反证</strong><p>{proposal.strongestCounterargument}</p></div>
                  {proposal.strongerAlternative && <div className="evidence-block"><strong>更强替代</strong><p>{proposal.strongerAlternative}</p></div>}
                  <div className="checklist">
                    <strong>实时校验</strong>
                    {previewFindings.length === 0 ? <div className="check-row pass"><Check size={14} /> 未发现当前规则包阻塞项</div> : previewFindings.map((finding) => (
                      <div key={`${finding.code}-${finding.nodeIds.join(",")}`} className={`check-row ${finding.severity}`}>
                        {finding.severity === "hard" ? <X size={14} /> : <CircleAlert size={14} />}
                        <div><b>{finding.title}</b><span>{finding.fix}</span></div>
                      </div>
                    ))}
                  </div>
                  {proposalStale && (
                    <div className="proposal-stale-note">
                      <CircleAlert size={14} />
                      <span>提案基于 r{proposal.patch.baseRevision}，主线已到 r{state?.project.revision}。请重新生成，旧补丁不可提交。</span>
                    </div>
                  )}
                  <button className="primary-action" disabled={busy || proposalStale || previewFindings.some((finding) => finding.severity === "hard")} onClick={() => void applyProposal()}><GitBranch size={16} />直接提交主线修订 {proposal.patch.baseRevision + 1}<ArrowRight size={16} /></button>
                  <button className="scenario-action" disabled={busy || proposalStale} onClick={() => void createScenarioFromProposal()}><FlaskConical size={15} />放入 Iteration Lab 推演</button>
                  <button className="text-action" disabled={busy || proposalStale} onClick={() => void saveSketchOnly()}><Layers3 size={13} />仅保存为不承诺的草图</button>
                  <button className="text-action subtle" onClick={() => void abandonProposal()}>放弃这次候选</button>
                </div>
              ) : (
                <div className="gate-summary">
                  <div className={`gate-status ${g1?.status ?? "blocked"}`}><span><Activity size={17} /></span><div><small>CURRENT GATE</small><strong>G1 · Prototype</strong></div><b>{g1?.status ?? "loading"}</b></div>
                  <p>{g1?.reason}</p>
                  <div className="gate-list">
                    {g1?.blockers.slice(0, 4).map((blocker) => <div key={blocker.code} className="gate-line blocked"><CircleAlert size={14} /><span><b>{blocker.title}</b><small>{blocker.message}</small></span></div>)}
                    {g1?.warnings.slice(0, 2).map((warning) => <div key={warning.code} className="gate-line warning"><CircleDot size={14} /><span><b>{warning.title}</b><small>{warning.message}</small></span></div>)}
                  </div>
                  <div className="selected-node">
                    <small>SELECTED CONTEXT</small>
                    {(() => { const item = selectedNodeId ? nodeMap.get(selectedNodeId) : null; return item ? <><strong>{item.node.title}</strong><p>{item.node.subtitle}</p><code>{item.node.id}</code></> : <p>选择画布节点查看上下文。</p>; })()}
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}

        {view === "iterations" && (
          <div className="wide-view iterations-view">
            <section className="panel iterations-panel">
              <div className="section-title">
                <div>
                  <FlaskConical size={20} />
                  <span>
                    <h2>Iteration Lab</h2>
                    <p>推演不碰主线。每个场景是“不可变基线 + 有序补丁层”，可随时放弃；只有你决定提升时才进入主线修订。</p>
                  </span>
                </div>
                <div className="iteration-summary">
                  <small>LIVE REVISION</small>
                  <strong>{state?.project.revision ?? "—"}</strong>
                  <span>{state?.scenarios.filter((item) => item.status === "open").length ?? 0} open scenarios</span>
                </div>
              </div>
              {(state?.rollback || rollbackMessage) && (
                <div className="revision-rollback">
                  {state?.rollback && (
                    <button disabled={busy} onClick={() => void rollbackLastRevision()}>
                      <RotateCcw size={14} />
                      撤销最近一次主线改动：r{state.rollback.currentRevision} → 恢复 r{state.rollback.targetRevision} 内容（生成 r{state.rollback.currentRevision + 1}）
                    </button>
                  )}
                  {rollbackMessage && <span>{rollbackMessage}</span>}
                </div>
              )}
              <div className="mechanism-search-panel">
                <div className="search-head">
                  <div>
                    <small>AUTONOMOUS MECHANISM SEARCH · PLUGIN-BOUNDED</small>
                    <strong>先用插件的策略模拟／BFS 淘汰退化参数，再把幸存候选交给真人试玩</strong>
                    <p>搜索只读当前机制插件声明的有界候选空间，不修改主线、不生成证据，也不把模拟分数当乐趣结论。</p>
                  </div>
                  <button onClick={() => void runMechanismSearch()} disabled={busy}><Sparkles size={15} />运行机制搜索</button>
                </div>
                {searchReport && searchReport.labs.map((lab) => (
                  <div className="search-lab-report" key={lab.kind}>
                    <div className="search-report-head">
                      <div><small>{lab.kind}</small><strong>{lab.label}</strong></div>
                      <div className="search-report-actions">
                        <div className="search-report-counts">
                          <span><b>{lab.totalCandidates}</b>初始候选</span>
                          <span className="good"><b>{lab.survivors.length}</b>幸存</span>
                          <span className="bad"><b>{lab.eliminated.length}</b>淘汰</span>
                          {lab.duplicateCount > 0 && <span><b>{lab.duplicateCount}</b>同结果去重</span>}
                          {lab.historySuppressed > 0 && <span><b>{lab.historySuppressed}</b>历史已验</span>}
                        </div>
                        {lab.survivors.length < 2 && lab.historySuppressed > 0 && (
                          <button className="history-retest" disabled={busy} onClick={() => void runMechanismSearch(true)}>明确复测已有候选</button>
                        )}
                        {lab.survivors.length >= 2 && <button className="tournament-create" disabled={busy} onClick={() => void createTournament(lab.kind)}>创建前 {Math.min(3, lab.survivors.length)} 名幸存者锦标赛</button>}
                      </div>
                    </div>
                    <div className="search-survivors">
                      {lab.survivors.map((candidate) => (
                        <article className="search-survivor" key={candidate.id}>
                          <small>SURVIVOR · {candidate.id}</small>
                          <strong>{candidate.label}</strong>
                          <p>{candidate.summary}</p>
                          <div className="search-metrics">{candidate.metrics.map((metric) => <span key={metric.label}><small>{metric.label}</small><b>{metric.value}</b></span>)}</div>
                          {candidate.flags.length > 0 && <div className="search-flags">{candidate.flags.map((flag) => <span key={flag.code}>{flag.severity === "advisory" ? "核验" : "注意"} · {flag.title}</span>)}</div>}
                          <button disabled={busy} onClick={() => void createScenarioFromSearchCandidate(candidate)}>把幸存候选送进 Iteration Lab <ArrowRight size={14} /></button>
                        </article>
                      ))}
                    </div>
                    {lab.eliminated.length > 0 && (
                      <div className="search-eliminated">
                        <small>已淘汰，不进入 Godot 试验</small>
                        {lab.eliminated.map((item) => (
                          <div key={item.id}><strong>{item.label}</strong><span>{item.reasons.map((reason) => reason.title).join("；")}</span></div>
                        ))}
                      </div>
                    )}
                    <div className="search-note">{lab.note}</div>
                  </div>
                ))}
                {(state?.tournaments ?? []).length > 0 && (
                  <div className="tournament-list">
                    <div className="tournament-list-head"><small>SURVIVOR TOURNAMENT</small><span>每个候选至少 2 名玩家配对；只有重复稳定分歧才制造 DecisionCard。</span></div>
                    {tournamentMessage && <div className="tournament-global-message">{tournamentMessage}</div>}
                    {state?.tournaments.map((tournament) => {
                      const totalSamples = tournament.entrants.reduce((sum, entrant) => sum + entrant.observed.length, 0);
                      const readyCount = tournament.entrants.filter(
                        (entrant) => entrant.observed.length >= tournament.requiredSamples
                      ).length;
                      const allReady = readyCount === tournament.entrants.length;
                      return (
                        <article className="tournament-card" key={tournament.id}>
                          <div className="tournament-head">
                            <div>
                              <small>{tournament.mechanismKind} · base r{tournament.baseRevision}</small>
                              <strong>{tournament.entrants.length} 个候选 · {readyCount}/{tournament.entrants.length} 达到 {tournament.requiredSamples} 条 · 共 {totalSamples} 条真实轨迹</strong>
                            </div>
                            <div className="tournament-status">
                              <span className={`compare-status status-${tournament.comparisonStatus}`}>{tournament.comparisonStatus.replace("_", " ")}</span>
                              <button disabled={busy || !allReady} onClick={() => void evaluateTournament(tournament.id)}><Activity size={14} />比较配对试验</button>
                            </div>
                          </div>
                          <div className="tournament-entrants">
                            {tournament.entrants.map((entrant) => (
                              <div className={`tournament-entrant ${entrant.observed.length ? "observed" : ""}`} key={entrant.id}>
                                <small>{entrant.candidateId}</small>
                                <strong>{entrant.label}</strong>
                                <p>{entrant.summary}</p>
                                {entrant.observed.length > 0 ? (
                                  <div className="entrant-observation">
                                    <div className="entrant-sample-signals">{entrant.observed.map((sample) => <span key={sample.sessionId} className={`signal-${sample.signal}`}>{sample.participant} · {traceSignalLabel(sample.signal)}</span>)}</div>
                                    <div>{entrant.observed.at(-1)?.summaryCards.slice(0, 4).map((card) => <i key={card.label}>{card.label} {card.value}</i>)}</div>
                                  </div>
                                ) : (
                                  <div className="entrant-waiting">尚无已判定真实轨迹；脚本自检不算。</div>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="tournament-trial-plan">
                            <div className="trial-plan-head"><small>RANDOMIZED BLIND PAIR PLAN</small><span>种子 {tournament.orderSeed} · 平衡顺序 + 候选盲码；先完成固定练习局，再逐位解锁。{tournament.reorderCount > 0 ? ` 已因顺序效应重排剩余轮次 ${tournament.reorderCount} 次。` : ""}</span></div>
                            <div className="trial-plan-rounds">
                              {Array.from(new Set(tournament.trials.map((trial) => trial.roundIndex))).map((roundIndex) => (
                                <div className={`trial-round ${roundIndex < 0 ? "practice-round" : ""}`} key={roundIndex}>
                                  <small>{roundIndex < 0 ? "练习" : `P${roundIndex + 1}`}</small>
                                  {tournament.trials.filter((trial) => trial.roundIndex === roundIndex).map((trial) => {
                                    const entrant = tournament.entrants.find((item) => item.id === trial.entrantId);
                                    return (
                                      <div className={`trial-step status-${trial.status} ${trial.isPractice ? "practice" : ""}`} key={trial.id}>
                                        <span>{trial.isPractice ? "W" : trial.orderIndex + 1}</span>
                                        <strong>{trial.isPractice ? "固定练习 · 不计分" : trial.status === "completed" ? entrant?.label : entrant?.blindCode}</strong>
                                        {trial.status === "ready" ? (
                                          <button disabled={busy} onClick={() => openPlayerRunner(tournament.projectId)}><Play size={12} />{trial.isPractice ? "打开纯玩家入口·练习" : "打开纯玩家入口"}</button>
                                        ) : trial.status === "in_progress" && trial.traceCaptured ? (
                                          <button onClick={() => { if (entrant) setSelectedExperimentId(entrant.experimentId); setView("experiments"); }}><Activity size={12} />去判定并解锁下一位</button>
                                        ) : (
                                          <em>{trial.status === "completed" ? "已完成" : trial.status === "in_progress" ? "等待关闭窗口" : "等待前一位"}</em>
                                        )}
                                        {trial.status === "completed" && (
                                          <div className="trial-context">
                                            <select aria-label="疲劳状态" value={trial.fatigue ?? ""} disabled={busy} onChange={(event) => void updateTrialContext(trial.id, { fatigue: (event.target.value || null) as TournamentTrial["fatigue"] })}>
                                              <option value="">疲劳未记</option>
                                              <option value="fresh">清醒</option>
                                              <option value="neutral">一般</option>
                                              <option value="fatigued">疲劳</option>
                                            </select>
                                            <select aria-label="熟悉状态" value={trial.familiarity ?? ""} disabled={busy} onChange={(event) => void updateTrialContext(trial.id, { familiarity: (event.target.value || null) as TournamentTrial["familiarity"] })}>
                                              <option value="">熟悉未记</option>
                                              <option value="new">陌生</option>
                                              <option value="familiar">熟悉</option>
                                              <option value="fluent">熟练</option>
                                            </select>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className={`tournament-order-effect status-${tournament.orderEffect.status}`}>
                            <div>
                              <small>ORDER EFFECT CHECK</small>
                              <strong>{tournament.orderEffect.status === "suspected_late_advantage" ? "疑似后玩位置占优" : tournament.orderEffect.status === "mixed" ? "顺序反应混合" : tournament.orderEffect.status === "insufficient" ? "顺序样本不足" : "未发现持续后玩优势"}</strong>
                              <p>{tournament.orderEffect.summary}</p>
                            </div>
                            <div className="order-effect-rows">
                              {tournament.orderEffect.byEntrant.map((item) => {
                                const entrant = tournament.entrants.find((candidate) => candidate.id === item.entrantId);
                                return (
                                  <span key={item.entrantId} className={item.improvedWhenLate === true ? "improved" : item.improvedWhenLate === false ? "regressed" : "neutral"}>
                                    <b>{entrant?.candidateId ?? item.entrantId}</b>
                                    顺序 {item.earlyOrder + 1}→{item.laterOrder + 1}
                                    {item.earlyElapsedSeconds !== null && item.laterElapsedSeconds !== null ? ` · ${item.earlyElapsedSeconds}s→${item.laterElapsedSeconds}s` : ""}
                                    {item.laterFamiliarity ? ` · ${item.laterFamiliarity}` : ""}
                                    {item.laterFatigue ? ` / ${item.laterFatigue}` : ""}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                          {tournament.comparisonStatus === "needs_more_traces" && <div className="tournament-message">还需要让每个候选都达到 {tournament.requiredSamples} 条真人轨迹；当前 {readyCount}/{tournament.entrants.length} 个候选达标，不生成待办。</div>}
                          {tournament.comparisonStatus === "order_effect_suspected" && <div className="tournament-message order-warning">所有候选都在后玩位置更快或信号更高，疑似熟练度／顺序效应；不生成产品 DecisionCard。</div>}
                          {tournament.comparisonStatus === "sampling_transient" && <div className="tournament-message">已有样本出现差异，但尚未完成重复配对或方向不稳定；继续采样，不升级为产品决策。</div>}
                          {tournament.comparisonStatus === "unstable_no_decision" && <div className="tournament-message">达到最大样本后方向仍不稳定或没有一致赢家；不生成 DecisionCard，避免把偶然差异制度化。</div>}
                          {tournament.comparisonStatus === "converged" && <div className="tournament-message">重复配对中的行为签名与信号没有分歧；无需人工选择。</div>}
                          {tournament.decisionCards.map((card) => {
                            const answered = card.status === "answered";
                            const chosen = card.options.find((option) => option.id === card.response);
                            const decisionMedia = card.options
                              .filter((option) => option.id !== "none")
                              .flatMap((option) => {
                                const entrant = tournament.entrants.find((item) => item.id === option.id);
                                const latest = entrant?.observed.at(-1);
                                const kind = latest?.screenshots.result ? "result" : latest?.screenshots.start ? "start" : null;
                                if (!entrant || !latest || !kind) return [];
                                return [{ entrant, latest, kind }];
                              });
                            return (
                              <div className={`tournament-decision ${answered ? "answered" : ""}`} key={card.id}>
                                <small>ONE HUMAN DECISION{answered ? " · ANSWERED" : ""}</small>
                                <strong>{card.question}</strong>
                                <p><b>推荐</b> {card.recommendation} <i>{Math.round(card.confidence * 100)}%</i></p>
                                <p className="counter"><b>最强反证</b> {card.strongestCounterargument}</p>
                                {decisionMedia.length > 0 && (
                                  <div className="decision-media-grid">
                                    {decisionMedia.map(({ entrant, latest }) => (
                                      <CandidateVisualDelta
                                        key={entrant.id}
                                        sessionId={latest.sessionId}
                                        label={entrant.label}
                                        blindCode={entrant.blindCode}
                                        participant={latest.participant}
                                        hasStart={Boolean(latest.screenshots.start)}
                                        hasResult={Boolean(latest.screenshots.result)}
                                      />
                                    ))}
                                  </div>
                                )}
                                {!answered ? (
                                  <div className="tournament-options">
                                    {card.options.map((option) => <button key={option.id} disabled={busy} title={option.tradeoff} onClick={() => void respondTournamentCard(card.id, option.id)}>{option.label}</button>)}
                                  </div>
                                ) : (
                                  <div className="tournament-answer">
                                    <span>
                                      {tournament.decisionStatus === "discarded"
                                        ? "已选择都不保留：全部候选场景与实验已放弃。"
                                        : tournament.promotionStatus === "promoted"
                                          ? `获胜方案已提升到主线 rev ${tournament.promotedRevision}。`
                                          : tournament.promotionStatus === "rolled_back"
                                            ? `曾在 rev ${tournament.promotedRevision} 提升，随后已回退；相关证据已按新主线重新判定。`
                                          : `已选择：${chosen?.label ?? card.response}；其他候选场景与实验已放弃，主线尚未改变。`}
                                    </span>
                                    <div className="tournament-answer-actions">
                                      {tournament.selectedEntrantId && tournament.promotionStatus === "not_promoted" && (
                                        <button className="promote-winner" disabled={busy} onClick={() => void promoteTournamentWinner(tournament.id)}><GitBranch size={13} />提升获胜方案为主线</button>
                                      )}
                                      {tournament.selectedEntrantId && (
                                        <button onClick={() => { setSelectedScenarioId(tournament.entrants.find((entrant) => entrant.id === tournament.selectedEntrantId)?.scenarioId ?? null); setView("iterations"); }}>打开获胜推演 <ArrowRight size={13} /></button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="iteration-layout">
                <aside className="scenario-list">
                  <div className="scenario-list-head"><span>开放式推演</span><small>{state?.scenarios.length ?? 0}</small></div>
                  {(state?.scenarios ?? []).length === 0 ? (
                    <div className="scenario-empty-list">
                      <FlaskConical size={24} />
                      <strong>还没有推演场景</strong>
                      <p>回 Director Studio，把候选改动放进 Iteration Lab；它会保留原主线不变。</p>
                      <button onClick={() => setView("studio")}>回到 Director</button>
                    </div>
                  ) : state?.scenarios.map((scenario) => (
                    <button
                      key={scenario.id}
                      className={`scenario-list-item ${selectedScenario?.id === scenario.id ? "active" : ""}`}
                      onClick={() => setSelectedScenarioId(scenario.id)}
                    >
                      <span className={`scenario-state status-${scenario.status}`}>{scenario.status}</span>
                      <strong>{scenario.name}</strong>
                      <small>r{scenario.baseRevision} → r{scenario.previewRevision} · {scenario.layerCount} layer{scenario.layerCount === 1 ? "" : "s"}</small>
                      <div className="scenario-mini-impact">
                        <span>{scenario.impact.updatedNodes.length + scenario.impact.addedNodes.length} node changes</span>
                        <span>{scenario.impact.invalidatedEvidence.length} evidence at risk</span>
                      </div>
                    </button>
                  ))}
                  {(state?.sketches ?? []).length > 0 && (
                    <div className="sketch-stack">
                      <div className="scenario-list-head"><span>未承诺草图</span><small>{state?.sketches.length}</small></div>
                      {state?.sketches.map((sketch) => (
                        <button
                          key={sketch.id}
                          className="sketch-row"
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const result = await api<{ scenario: Scenario }>("/api/scenarios", {
                                method: "POST",
                                body: JSON.stringify({ projectId: state.project.id, sketchId: sketch.id, name: sketch.proposal.patch.title })
                              });
                              await refresh();
                              setSelectedScenarioId(result.scenario.id);
                            } finally {
                              setBusy(false);
                            }
                          }}
                          disabled={busy}
                        >
                          <Layers3 size={14} />
                          <span><strong>{sketch.proposal.patch.title}</strong><small>{sketch.status} · {sketch.prompt}</small></span>
                          <ChevronRight size={14} />
                        </button>
                      ))}
                    </div>
                  )}
                </aside>

                {selectedScenario ? (
                  <div className="scenario-detail">
                    <div className="scenario-detail-head">
                      <div>
                        <span className={`scenario-status-pill status-${selectedScenario.status}`}>{selectedScenario.status.toUpperCase()}</span>
                        <h3>{selectedScenario.name}</h3>
                        <p>基线修订 {selectedScenario.baseRevision} · 推演修订 {selectedScenario.previewRevision} · {selectedScenario.layerCount} 层补丁</p>
                      </div>
                      <div className="scenario-actions">
                        {selectedScenario.status === "open" && (
                          <>
                            <button
                              className="secondary-action danger-soft"
                              onClick={() => void abandonScenario(selectedScenario.id)}
                              disabled={busy}
                            >
                              <X size={15} />放弃推演
                            </button>
                            <button
                              className="primary-inline"
                              onClick={() => void promoteScenario(selectedScenario.id)}
                              disabled={busy || state?.project.revision !== selectedScenario.baseRevision}
                              title={state?.project.revision !== selectedScenario.baseRevision ? "主线已变化，此推演基线已过期" : "把完整推演提升为下一主线修订"}
                            >
                              <GitBranch size={15} />提升为主线 r{selectedScenario.baseRevision + 1}
                              <ArrowRight size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {state?.project.revision !== selectedScenario.baseRevision && selectedScenario.status === "open" && (
                      <div className="stale-scenario-banner"><CircleAlert size={15} />主线已推进到 r{state?.project.revision}；该推演基于旧基线，首版不允许跨基线自动合并，请基于当前主线重新提出。</div>
                    )}

                    <div className="impact-ledger">
                      <div className="impact-stat line-accent"><small>节点新增 / 修改 / 删除</small><strong>{selectedScenario.impact.addedNodes.length} / {selectedScenario.impact.updatedNodes.length} / {selectedScenario.impact.removedNodes.length}</strong></div>
                      <div className="impact-stat"><small>关系新增 / 删除</small><strong>{selectedScenario.impact.addedEdges.length} / {selectedScenario.impact.removedEdges.length}</strong></div>
                      <div className="impact-stat warning"><small>被影响证据</small><strong>{selectedScenario.impact.invalidatedEvidence.length}</strong></div>
                      <div className="impact-stat"><small>门禁状态变化</small><strong>{selectedScenario.impact.changedGates.length}</strong></div>
                    </div>

                    {selectedScenario.labStrategy && (
                      <div className="strategy-sandbox">
                        <div className="sandbox-head">
                          <div><small>STRATEGY SANDBOX · {selectedScenario.labStrategy.modelVersion}</small><strong>{selectedScenario.labStrategy.label}</strong></div>
                          <p>{selectedScenario.labStrategy.subtitle}</p>
                        </div>
                        <div className="strategy-table">
                          <div className="strategy-row header" style={{ gridTemplateColumns: `minmax(190px, 2fr) repeat(${selectedScenario.labStrategy.columns.length}, minmax(80px, 1fr))` }}>
                            <span>策略</span>
                            {selectedScenario.labStrategy.columns.map((column) => <span key={column.key}>{column.label}</span>)}
                          </div>
                          {selectedScenario.labStrategy.rows.map((strategy) => (
                            <div key={strategy.id} className={`strategy-row ${strategy.highlight ?? ""}`} style={{ gridTemplateColumns: `minmax(190px, 2fr) repeat(${selectedScenario.labStrategy?.columns.length ?? 0}, minmax(80px, 1fr))` }}>
                              <span><b>{strategy.label}</b><small>{strategy.description}</small></span>
                              {selectedScenario.labStrategy?.columns.map((column) => <span key={column.key}>{strategy.cells[column.key] ?? "—"}</span>)}
                            </div>
                          ))}
                        </div>
                        <div className="sandbox-flags">
                          {selectedScenario.labStrategy.flags.map((flag) => (
                            <div key={flag.code} className={`sandbox-flag ${flag.severity}`}>
                              {flag.severity === "advisory" ? <Check size={14} /> : <CircleAlert size={14} />}
                              <span><b>{flag.title}</b><small>{flag.message} {flag.fix ?? ""}</small></span>
                            </div>
                          ))}
                        </div>
                        <div className="sandbox-note">{selectedScenario.labStrategy.note}</div>
                      </div>
                    )}

                    {selectedScenario.status === "open" && activeLab?.capabilities.autoRun && selectedScenario.labStrategy && (
                      <div className="microlab-panel">
                        <div className="microlab-copy">
                          <small>GODOT MICRO LAB · LIVE ENGINE</small>
                          <strong>把当前推演修订 r{selectedScenario.previewRevision} 变成可玩微实验</strong>
                          <p>自动生成并运行 Godot 4.7.2 小场景。无头策略通过只生成真实技术证据；窗口试玩由你操作，不自动冒充玩家证据。</p>
                        </div>
                        <div className="microlab-actions">
                          <button className="microlab-run" onClick={() => void runMicroLab(selectedScenario.id)} disabled={busy}><TerminalSquare size={15} />无头运行 {selectedMicroPolicy}</button>
                          <button className="microlab-launch" onClick={() => void launchMicroLab(selectedScenario.id)}><Play size={15} />打开 Godot 窗口试玩</button>
                        </div>
                        {microLabMessage && <div className="microlab-message">{microLabMessage}</div>}
                        {microLabRun?.scenarioId === selectedScenario.id && (
                          <div className={`microlab-result ${microLabRun.status}`}>
                            <div className="microlab-result-head"><span>{microLabRun.status === "passed" ? <Check size={15} /> : <X size={15} />}</span><strong>{microLabRun.status === "passed" ? "真实 Godot 无头运行通过" : "Godot 运行失败"}</strong><small>r{microLabRun.revision} · {microLabRun.policy}</small></div>
                            {microLabRun.result && (
                              <div className="microlab-metrics">
                                <span><small>伤害</small><b>{String(microLabRun.result.damage)}</b></span>
                                <span><small>回合</small><b>{String(microLabRun.result.turns)}</b></span>
                                <span><small>释放</small><b>{String(microLabRun.result.releases)}</b></span>
                                <span><small>破绽释放</small><b>{String(microLabRun.result.openingReleases ?? 0)}</b></span>
                                <span><small>停手</small><b>{String(microLabRun.result.waits)}</b></span>
                                <span><small>过热</small><b>{String(microLabRun.result.overheats)}</b></span>
                              </div>
                            )}
                            <div className="microlab-evidence">{microLabRun.evidenceId ? <>已绑定技术证据 <code>{microLabRun.evidenceId}</code></> : "没有生成证据"}</div>
                            <p>{microLabRun.limitations.join(" ")}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {selectedScenario.status === "open" && activeLab && !activeLab.capabilities.autoRun && (
                      <div className="microlab-panel">
                        <div className="microlab-copy">
                          <small>LAB ADAPTER · {activeLab.mechanismKind} · LIVE ENGINE</small>
                          <strong>{activeLab.label} 推演 r{selectedScenario.previewRevision} 已接入同一套场景与证据链</strong>
                          <p>{activeLab.description} {activeLab.controls}。去 Experiment Lab 建立或选择绑定实验，再打开真实 Godot 窗口；轨迹会经过同一个 Lab Session Kernel。</p>
                        </div>
                        <div className="microlab-actions">
                          <button
                            className="microlab-launch"
                            onClick={() => {
                              const bound = state?.experiments.find((item) => item.scenarioId === selectedScenario.id && item.status === "running");
                              setExperimentScenarioId(selectedScenario.id);
                              if (bound) setSelectedExperimentId(bound.id);
                              setView("experiments");
                            }}
                          >
                            <Play size={15} />去 Experiment Lab 启动{activeLab.shortLabel}实验
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="scenario-columns">
                      <div className="layer-stack">
                        <div className="subhead"><span>补丁层</span><small>append-only · no scenario merge</small></div>
                        {selectedScenario.patches.map((patch, index) => (
                          <div className="layer-card" key={patch.id}>
                            <div className="layer-index">0{index + 1}</div>
                            <div className="layer-body">
                              <div className="layer-title"><strong>{patch.title}</strong><span>{Math.round(patch.confidence * 100)}% confidence</span></div>
                              <p>{patch.rationale}</p>
                              <div className="layer-ops">{patch.operations.map((operation, operationIndex) => <code key={operationIndex}>{String(operation.kind)}{typeof operation.id === "string" ? ` · ${operation.id}` : ""}</code>)}</div>
                              {patch.assumptions.length > 0 && <div className="layer-assumptions"><small>ASSUMPTIONS</small>{patch.assumptions.map((item) => <span key={item}>{item}</span>)}</div>}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="scenario-checks">
                        <div className="subhead"><span>实时影响</span><small>rule pack 2026.12.19.1</small></div>
                        <div className="impact-node-list">
                          {selectedScenario.impact.addedNodes.map((id) => <div key={id} className="impact-node added"><span>NEW</span><code>{id}</code></div>)}
                          {selectedScenario.impact.updatedNodes.map((id) => <div key={id} className="impact-node changed"><span>EDIT</span><code>{id}</code></div>)}
                          {selectedScenario.impact.removedNodes.map((id) => <div key={id} className="impact-node removed"><span>REMOVE</span><code>{id}</code></div>)}
                        </div>
                        <div className="scenario-gate-diff">
                          {selectedScenario.impact.changedGates.map((gate) => (
                            <div key={gate} className="gate-transition">
                              <strong>{gate}</strong>
                              <span className={`before status-${selectedScenario.impact.gateBefore[gate]}`}>{selectedScenario.impact.gateBefore[gate]}</span>
                              <ArrowRight size={13} />
                              <span className={`after status-${selectedScenario.impact.gateAfter[gate]}`}>{selectedScenario.impact.gateAfter[gate]}</span>
                            </div>
                          ))}
                        </div>
                        <div className="scenario-findings">
                          {selectedScenario.findings.length === 0 ? <div className="clean-result"><Check size={15} />当前规则包没有发现阻塞或警告</div> : selectedScenario.findings.map((item) => (
                            <div key={`${item.code}-${item.nodeIds.join(",")}`} className={`finding-row ${item.severity}`}>
                              <CircleAlert size={14} />
                              <span><b>{item.title}</b><small>{item.message}</small></span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                    {selectedScenario.status === "open" && (
                      <div className="next-layer-composer">
                        <div className="next-layer-copy">
                          <span>DIRECTOR · NEXT LAYER</span>
                          <strong>只在这个推演里继续改，不碰主线</strong>
                          <p>描述下一轮调整或一句“不对”的感受；Director 会在当前推演修订 r{selectedScenario.previewRevision} 上生成下一层补丁。</p>
                        </div>
                        <div className="next-layer-input">
                          <textarea
                            rows={2}
                            value={layerPrompt}
                            onChange={(event) => setLayerPrompt(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.shiftKey) {
                                event.preventDefault();
                                void addScenarioLayer(selectedScenario.id);
                              }
                            }}
                            placeholder="例如：主动释放太像固定最优解，让停手降温更自然，但保留一次冒险积攒的爆发"
                          />
                          <button onClick={() => void addScenarioLayer(selectedScenario.id)} disabled={busy || !layerPrompt.trim()}>
                            <Sparkles size={15} />生成下一层
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="scenario-detail-empty">
                    <div className="empty-orbit"><FlaskConical size={30} /></div>
                    <h3>先让候选离开主线</h3>
                    <p>在 Director Studio 提出一个机制改动，然后选择“放入 Iteration Lab 推演”。你会看到哪些节点、证据和门禁会受影响，而主线保持不动。</p>
                    <button onClick={() => setView("studio")}>打开 Director Studio <ArrowRight size={15} /></button>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {view === "experiments" && (
          <div className="wide-view experiments-view">
            <section className="panel experiments-panel">
              <div className="section-title">
                <div>
                  <TestTube2 size={20} />
                  <span>
                    <h2>Experiment Lab</h2>
                    <p>把“我觉得更好”换成玩家做了什么、说了什么。观察先原样记录，再决定通过、不通过或无法判断。</p>
                  </span>
                </div>
                <div className="experiment-create">
                  <select aria-label="实验绑定推演" value={experimentScenarioId || selectedScenario?.id || state?.scenarios.find((item) => item.status === "open")?.id || ""} onChange={(event) => setExperimentScenarioId(event.target.value)}>
                    <option value="">选择开放推演</option>
                    {state?.scenarios.filter((item) => item.status === "open").map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name} · r{scenario.previewRevision}</option>)}
                  </select>
                  <select aria-label="新实验证据类型" value={experimentCreateKind} onChange={(event) => setExperimentCreateKind(event.target.value as "player_behavior" | "echo")}>
                    <option value="player_behavior">玩家行为 · player_behavior</option>
                    <option value="echo">回响 · echo（G2 验收）</option>
                  </select>
                  <button onClick={() => void createExperimentForScenario()} disabled={busy || !state?.scenarios.some((item) => item.status === "open")}><Play size={14} />{experimentCreateKind === "echo" ? "建立回响实验" : "建立试玩实验"}</button>
                </div>
              </div>
              <div className="experiment-layout">
                <aside className="experiment-sidebar">
                  <div className="scenario-list-head"><span>实验记录</span><small>{state?.experiments.length ?? 0}</small></div>
                  {(state?.experiments ?? []).length === 0 ? (
                    <div className="experiment-sidebar-empty">
                      <TestTube2 size={24} />
                      <strong>还没有试玩实验</strong>
                      <p>先在 Iteration Lab 建立一个开放推演，再为它创建受控试玩。</p>
                      <button onClick={() => setView("iterations")}>打开 Iteration Lab</button>
                    </div>
                  ) : state?.experiments.map((experiment) => (
                    <button
                      key={experiment.id}
                      className={`experiment-list-item ${selectedExperiment?.id === experiment.id ? "active" : ""}`}
                      onClick={() => setSelectedExperimentId(experiment.id)}
                    >
                      <div className="experiment-list-top"><span className={`experiment-status status-${experiment.status}`}>{experiment.status}</span><small>{experiment.bindingStale ? `旧 r${experiment.scenarioRevision} · ` : ""}{experiment.summary.observationCount} obs</small></div>
                      <strong>{experiment.name}</strong>
                      <p>{experiment.hypothesis}</p>
                      <div className="experiment-counts"><span className="pos">+{experiment.summary.positive}</span><span className="neg">−{experiment.summary.negative}</span><span>?{experiment.summary.ambiguous}</span></div>
                    </button>
                  ))}
                </aside>
                {selectedExperiment ? (
                  <div className="experiment-detail">
                    <div className="experiment-detail-head">
                      <div>
                        <span className={`experiment-outcome outcome-${selectedExperiment.outcome ?? selectedExperiment.status}`}>{selectedExperiment.outcome?.toUpperCase() ?? selectedExperiment.status.toUpperCase()}</span>
                        <h3>{selectedExperiment.name}</h3>
                        <p>{selectedExperiment.targetPlayers} · {evidenceKindLabel(selectedExperiment.evidenceKind)} · 样本下限 {selectedExperiment.requiredParticipants} 名不同参与者</p>
                      </div>
                      <div className="experiment-head-actions">
                        {selectedExperimentEditable && editingExperimentId !== selectedExperiment.id && (
                          <button className="experiment-edit-button" disabled={busy} onClick={() => setEditingExperimentId(selectedExperiment.id)}>
                            <Pencil size={13} />编辑实验设计
                          </button>
                        )}
                        {selectedExperiment.scenarioId && (
                          <button className="scenario-link" onClick={() => { setSelectedScenarioId(selectedExperiment.scenarioId); setView("iterations"); }}>
                            <FlaskConical size={14} />查看绑定推演<ChevronRight size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedExperimentEditable && editingExperimentId === selectedExperiment.id ? (
                      <ExperimentDesignEditor
                        key={selectedExperiment.id}
                        experiment={selectedExperiment}
                        busy={busy}
                        onSave={(design) => updateExperimentDesign(selectedExperiment.id, design)}
                        onCancel={() => setEditingExperimentId(null)}
                      />
                    ) : (
                      <>
                        <div className="hypothesis-band">
                          <small>HYPOTHESIS</small>
                          <p>{selectedExperiment.hypothesis}</p>
                        </div>
                        {selectedExperimentEditable && (
                          <p className="experiment-design-editable-note"><Pencil size={12} />实验尚未记录观察，可点右上角“编辑实验设计”修改假设、信号、证据类型与样本下限。</p>
                        )}
                      </>
                    )}
                    {selectedExperiment.bindingStale && (
                      <div className="stale-scenario-banner experiment-stale-banner">
                        <CircleAlert size={15} />
                        实验绑定 r{selectedExperiment.scenarioRevision}，当前推演已到 r{selectedExperiment.latestScenarioRevision}。旧结果只保留为历史，不能再采集观察、运行 Godot 或生成下一层；请在上方为当前修订建立新实验。
                      </div>
                    )}

                    {!(selectedExperimentEditable && editingExperimentId === selectedExperiment.id) && (
                      <>
                        <div className="signal-grid">
                          <div className="signal-card positive"><small>{selectedExperiment.evidenceKind === "echo" ? "ECHO · POSITIVE" : "PASS SIGNAL"}</small><p>{selectedExperiment.positiveSignal}</p></div>
                          <div className="signal-card negative"><small>FAIL SIGNAL</small><p>{selectedExperiment.negativeSignal}</p></div>
                          <div className="signal-card ambiguous"><small>AMBIGUOUS</small><p>{selectedExperiment.ambiguousSignal}</p></div>
                        </div>
                        {!selectedExperimentEditable && selectedExperiment.observations.length > 0 && (selectedExperiment.status === "running" || selectedExperiment.status === "planned") && (
                          <p className="experiment-design-editable-note locked"><Lock size={12} />已有观察记录，实验设计已锁定；如需修改判定标准，请新建实验。</p>
                        )}
                      </>
                    )}

                    <div className="window-capture">
                      <div className="capture-head">
                        <div>
                          <small>REAL WINDOW CAPTURE · SCHEMA V1</small>
                          <strong>让 Godot 窗口里的真实操作自动进入实验</strong>
                          <p>只记录语义动作、相对时间、热量和结果；不记录按键外的个人数据。关闭窗口后自动校验 session、修订与构建摘要，再由你只判定一次信号。</p>
                        </div>
                        <button
                          className="capture-launch"
                          disabled={busy || !selectedExperiment.scenarioId || selectedExperiment.bindingStale || selectedExperiment.status === "completed" || selectedExperiment.status === "abandoned"}
                          onClick={() => void launchCaptureWindow(selectedExperiment)}
                        >
                          <Play size={15} />打开 Godot 并采集
                        </button>
                      </div>
                      {captureMessage && <div className="capture-message">{captureMessage}</div>}
                      {selectedLabSessions.length > 0 && (
                        <div className="capture-session-list">
                          {selectedLabSessions.map((view) => {
                            const session = view.session;
                            return (
                              <article key={`${view.labId}-${session.id}`} className={`capture-session status-${session.status} ${session.stale ? "stale" : ""}`}>
                                <div className="capture-session-head">
                                  <div>
                                    <span className={`capture-status status-${session.status}`}>
                                      {session.status === "launched" ? "等待窗口结束" : session.status === "captured" ? "轨迹已校验" : "轨迹被拒绝"}
                                    </span>
                                    <span className={`capture-driver driver-${session.driverMode}`}>{view.driverLabel}</span>
                                  </div>
                                  <code>{session.id} · r{session.previewRevision}</code>
                                </div>
                                {session.status === "launched" && (
                                  <p className="capture-state-copy">Godot 窗口仍在运行，或尚未写出轨迹。关闭后会自动校验；控制方式：{view.controls}</p>
                                )}
                                {session.status === "rejected" && <p className="capture-error">{session.error ?? "轨迹校验失败。"}</p>}
                                {session.status === "captured" && (
                                  <>
                                    <div className="capture-summary">
                                      {view.summaryCards.map((card) => <span key={card.label}><small>{card.label}</small><b>{card.value}</b></span>)}
                                    </div>
                                    <div className="capture-timeline" aria-label="操作时间线">
                                      {view.timeline.map((item, index) => <span key={`${session.id}-${index}`} className={`tone-${item.tone}`}><b>{item.label}</b><small>{item.detail}</small></span>)}
                                    </div>
                                    <div className="capture-provenance">SHA-256 {session.traceSha256?.slice(0, 12)}… · {session.variant} · Godot {session.engineVersion}</div>
                                    {(session.screenshots?.start || session.screenshots?.result) && (
                                      <div className="capture-screenshots">
                                        {session.screenshots?.start && <LabScreenshot sessionId={session.id} kind="start" label="开场画面" />}
                                        {session.screenshots?.result && <LabScreenshot sessionId={session.id} kind="result" label="结果画面" />}
                                      </div>
                                    )}
                                    {session.driverMode === "scripted" && <p className="capture-boundary">{view.scriptBoundary}</p>}
                                    {session.driverMode === "human" && session.stale && <p className="capture-error">推演已经推进到新修订；旧轨迹不能计入新机制，请在新修订上重新打开窗口。</p>}
                                    {session.driverMode === "human" && !session.stale && !session.observationId && selectedExperiment.status !== "completed" && selectedExperiment.status !== "abandoned" && !session.review && (
                                      <div className="trace-review-loading">
                                        <Sparkles size={15} />
                                        <span><b>Director 正在分析轨迹并生成下一层</b><small>{view.labLabel} · 只读取原始动作、实验预设信号与当前机制。</small></span>
                                        <button disabled={reviewingSessionId === session.id} onClick={() => void reviewCapturedSession(session.id, view.labId)}>{reviewingSessionId === session.id ? "分析中…" : "重新分析"}</button>
                                      </div>
                                    )}
                                    {session.review && (
                                      <div className={`trace-review review-${session.review.status}`}>
                                        <div className="trace-review-head">
                                          <div><small>DIRECTOR TRACE REVIEW · {session.review.recommendation.version}</small><strong>{session.driverMode === "human" ? "推荐" : "自检预览"}：{traceSignalLabel(session.review.recommendation.recommendedSignal)}</strong></div>
                                          <div className="review-confidence"><small>CONFIDENCE</small><b>{Math.round(session.review.recommendation.confidence * 100)}%</b></div>
                                        </div>
                                        <p className="trace-rationale">{session.review.recommendation.rationale}</p>
                                        <div className="trace-evidence-grid">
                                          <div><small>支持判断的轨迹事实</small>{session.review.recommendation.evidenceFor.map((item: string) => <span key={item}>+ {item}</span>)}</div>
                                          <div className="against"><small>最强反证与边界</small><span>− {session.review.recommendation.strongestCounterargument}</span>{session.review.recommendation.limitations.slice(0, 2).map((item: string) => <span key={item}>· {item}</span>)}</div>
                                        </div>
                                        {session.review.nextPatch && <div className="trace-next-patch"><div><small>下一步可玩补丁 · r{session.review.nextPatch.patch.baseRevision} → r{session.review.nextPatch.patch.baseRevision + 1}</small><strong>{session.review.nextPatch.patch.title}</strong></div><p>{session.review.nextPatch.patch.rationale}</p><span>{session.review.nextPatch.reply}</span>{session.review.nextPatch.memoryConflict && <p className="trace-memory-conflict">历史冲突：与已否决方案「{session.review.nextPatch.memoryConflict.label}」参数相同。{session.review.nextPatch.memoryConflict.summary}</p>}</div>}
                                        {session.review.status === "proposed" && session.driverMode === "human" && (
                                          <div className="trace-decision">
                                            <div><b>只做这一次决定</b><small>确认推荐，或改判为另外两种信号；决定后自动生成观察并把下一层加入当前推演。</small></div>
                                            <button className={`decision-primary signal-${session.review.recommendation.recommendedSignal}`} disabled={busy} onClick={() => void decideCapturedSession(session.id, "confirm", undefined, view.labId)}><Check size={14} />确认“{traceSignalLabel(session.review.recommendation.recommendedSignal)}”并生成下一层</button>
                                            {(["positive", "negative", "ambiguous"] as TraceSignal[]).filter((signal) => signal !== session.review?.recommendation.recommendedSignal).map((signal) => <button key={signal} className={`decision-override signal-${signal}`} disabled={busy} onClick={() => void decideCapturedSession(session.id, "override", signal, view.labId)}>改判为{traceSignalLabel(signal)}</button>)}
                                          </div>
                                        )}
                                        {session.review.status === "proposed" && session.driverMode === "scripted" && <div className="trace-self-test-note">脚本自检只用于校准 Director 的轨迹分析；不会写入玩家观察、通过门禁或生成推演层。</div>}
                                        {session.review.status === "generating" && <div className="trace-decision"><div><b>上一轮生成中断</b><small>观察已写入且不会重复；继续完成下一层补丁。</small></div><button className="decision-primary" disabled={busy} onClick={() => void decideCapturedSession(session.id, session.review?.finalSignal === session.review?.recommendation.recommendedSignal ? "confirm" : "override", session.review?.finalSignal ?? undefined, view.labId)}>继续生成下一层</button></div>}
                                        {(session.review.status === "confirmed" || session.review.status === "overridden") && <div className="trace-decided"><span><b>{session.review.status === "confirmed" ? "已确认 Director 判断" : "已由人改判"}</b><small>最终信号：{traceSignalLabel(session.review.finalSignal ?? "ambiguous")}；观察 {session.review.observationId} 已绑定轨迹。</small></span><button onClick={() => { setSelectedScenarioId(session.scenarioId); setView("iterations"); }}>查看已生成层<ArrowRight size={14} /></button></div>}
                                      </div>
                                    )}
                                    {session.observationId && !session.review && <div className="capture-bound">已转为观察 <code>{session.observationId}</code>；无需重复记录。</div>}
                                  </>
                                )}
                              </article>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="observation-workspace">
                      <div className="observation-feed">
                        <div className="subhead"><span>观察时间线</span><small>先事实 · 后解释 · {selectedExperiment.summary.participantCount}/{selectedExperiment.requiredParticipants} 名不同参与者</small></div>
                        {selectedExperiment.observations.length === 0 ? (
                          <div className="observation-empty"><TestTube2 size={20} /><p>还没有观察。先让目标玩家从真实入口试玩，只记录行为和原话。</p></div>
                        ) : (
                          <div className="observation-list">
                            {selectedExperiment.observations.map((observation) => (
                              <div className={`observation-row signal-${observation.signal}`} key={observation.id}>
                                <div className="observation-marker"><span>{observation.participant}</span><small>{observation.elapsedSeconds !== null ? `${observation.elapsedSeconds}s` : "—"}</small></div>
                                <div className="observation-content">
                                  <div><span>{observation.phase.replace("_", " ")} · {observation.sourceKind === "godot_window_trace" ? "GODOT TRACE" : "MANUAL"}</span><b>{observation.signal}</b></div>
                                  <p>{observation.behavior}</p>
                                  {observation.quote && <blockquote>“{observation.quote}”</blockquote>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="observation-entry">
                        <div className="subhead"><span>添加观察</span><small>behavior first</small></div>
                        <div className="observation-form-grid">
                          <label><span>参与者</span><input value={observationParticipant} onChange={(event) => setObservationParticipant(event.target.value)} /></label>
                          <label><span>阶段</span><select value={observationPhase} onChange={(event) => setObservationPhase(event.target.value)}><option value="entry">首次接触</option><option value="core_loop">核心循环</option><option value="failure">失败与重试</option><option value="exit">结束与回响</option></select></label>
                          <label><span>用时秒</span><input type="number" value={observationElapsed} onChange={(event) => setObservationElapsed(event.target.value)} /></label>
                          <label><span>信号</span><select value={observationSignal} onChange={(event) => setObservationSignal(event.target.value as Observation["signal"])}><option value="positive">Positive · 预期行为</option><option value="negative">Negative · 阻断/误读/放弃</option><option value="ambiguous">Ambiguous · 无法解释</option></select></label>
                        </div>
                        <label className="wide-field"><span>观察到的行为</span><textarea rows={2} value={observationBehavior} onChange={(event) => setObservationBehavior(event.target.value)} placeholder="例如：每次都等热量满后立刻释放，从不继续贪刀" /></label>
                        <label className="wide-field"><span>玩家原话（可选）</span><input value={observationQuote} onChange={(event) => setObservationQuote(event.target.value)} placeholder="原样记录，不替玩家总结" /></label>
                        <button
                          className="add-observation-button"
                          title={selectedExperiment.bindingStale ? "此实验属于旧修订，请为当前推演建立新实验" : undefined}
                          onClick={() => void addObservationToExperiment(selectedExperiment.id)}
                          disabled={busy || !observationBehavior.trim() || selectedExperiment.bindingStale}
                        ><Send size={14} />记录这次观察</button>
                      </div>
                    </div>

                    <div className="experiment-feedback">
                      <div className="feedback-summary">
                        <small>BEHAVIOR SUMMARY</small>
                        <div className="feedback-counts">
                          <span className="positive"><b>{selectedExperiment.summary.positive}</b>预期行为</span>
                          <span className="negative"><b>{selectedExperiment.summary.negative}</b>负面信号</span>
                          <span className="ambiguous"><b>{selectedExperiment.summary.ambiguous}</b>模糊</span>
                          <span className={selectedExperiment.sampleFloor.met ? "floor-met" : "floor-missing"}>
                            <b>{selectedExperiment.summary.participantCount}/{selectedExperiment.requiredParticipants}</b>
                            {selectedExperiment.sampleFloor.met ? "样本门槛已满足" : `还差 ${selectedExperiment.sampleFloor.remaining} 名才能通过`}
                          </span>
                        </div>
                        {!selectedExperiment.passGate.canPass && (
                          <p className="outcome-blocker">暂不能通过：{selectedExperiment.passGate.blockers.map((blocker) => blocker.message).join(" ")}</p>
                        )}
                        {selectedExperiment.summary.quotes.length > 0 && <p>玩家原话：{selectedExperiment.summary.quotes.slice(0, 2).join(" / ")}</p>}
                      </div>
                      <div className="feedback-actions">
                        {selectedExperiment.status !== "completed" ? (
                          <>
                            <button
                              className="outcome-pass"
                              disabled={busy || !selectedExperiment.observations.length || !selectedExperiment.passGate.canPass}
                              title={selectedExperiment.passGate.canPass ? "样本门槛与预期行为信号均已满足，可生成绑定此修订的玩家证据" : selectedExperiment.passGate.blockers.map((blocker) => blocker.message).join(" ")}
                              onClick={() => void decideExperimentOutcome(selectedExperiment.id, "passed")}
                            ><Check size={14} />判定通过并生成证据</button>
                            <button className="outcome-fail" disabled={busy || !selectedExperiment.observations.length} onClick={() => void decideExperimentOutcome(selectedExperiment.id, "failed")}><X size={14} />判定不通过</button>
                            <button className="outcome-unknown" disabled={busy || !selectedExperiment.observations.length} onClick={() => void decideExperimentOutcome(selectedExperiment.id, "inconclusive")}>无法判断</button>
                          </>
                        ) : (
                          <div className="decided-outcome"><small>OUTCOME RECORDED</small><strong>{selectedExperiment.outcome}</strong>{selectedExperiment.outcome !== "inconclusive" && <span>证据已绑定到此推演修订；提升后随场景进入主线。</span>}</div>
                        )}
                        {selectedExperiment.scenarioId && selectedExperiment.observations.length > 0 && (
                          <button className="feedback-to-director" disabled={busy || selectedExperiment.bindingStale} onClick={() => void generateLayerFromExperiment(selectedExperiment.id)}><Sparkles size={15} />把观察反馈交给 Director · 生成下一层<ArrowRight size={15} /></button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="scenario-detail-empty">
                    <div className="empty-orbit"><TestTube2 size={30} /></div>
                    <h3>让玩家行为推动下一层</h3>
                    <p>为当前推演建立实验，记录参与者做了什么、何时停顿以及原话。汇总后的负面或模糊信号会直接交给 Director 生成下一层补丁。</p>
                    <button onClick={() => setView("iterations")}>先查看 Iteration Lab <ArrowRight size={15} /></button>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {view === "systems" && state && (
          <Suspense fallback={<div className="wide-view systems-view"><div className="systems-loading"><Calculator size={18} />正在装载 Systems &amp; Numbers Studio…</div></div>}>
            <SystemsStudio
              projectId={state.project.id}
              projectName={state.project.name}
              revision={state.project.revision}
              nodes={state.nodes}
              evidence={state.evidence}
              api={api}
              refresh={refresh}
              setBusy={setBusy}
              setError={setError}
            />
          </Suspense>
        )}

        {view === "slice" && state && (
          <SliceRoom
            projectId={state.project.id}
            projectStage={state.project.stage}
            isSample={state.project.isSample}
            slice={state.slice}
            gates={state.gates}
            api={api}
            refresh={refresh}
            setBusy={setBusy}
            setError={setError}
            goTo={(target) => setView(target)}
          />
        )}

        {view === "production" && state && (
          <ProductionRoom
            projectId={state.project.id}
            projectStage={state.project.stage}
            isSample={state.project.isSample}
            production={state.production}
            assets={state.assets}
            assetProvider={state.assetProvider}
            gates={state.gates}
            api={api}
            refresh={refresh}
            setBusy={setBusy}
            setError={setError}
            goTo={(target) => setView(target)}
          />
        )}

        {view === "beta" && state && (
          <BetaRoom
            projectId={state.project.id}
            projectStage={state.project.stage}
            isSample={state.project.isSample}
            beta={state.beta}
            assets={state.assets}
            assetProvider={state.assetProvider}
            currentBuildId={state.production.alpha?.currentBuildId ?? null}
            gates={state.gates}
            api={api}
            refresh={refresh}
            setBusy={setBusy}
            setError={setError}
            goTo={(target) => setView(target)}
          />
        )}

        {view === "evidence" && (
          <div className="wide-view">
            <section className="panel evidence-panel">
              <div className="section-title"><div><FileCheck2 size={20} /><span><h2>Evidence Viewer</h2><p>技术、玩家行为、回响与未验证状态分开呈现；证据会随依赖修订自动过期。</p></span></div></div>
              <div className="design-health">
                <div className="design-health-head">
                  <div><small>DESIGN HEALTH</small><strong>设计覆盖与缺口</strong></div>
                  <p>不计算伪精确总分。每一项只说明是否写清、覆盖多少对象，以及还缺哪个节点。</p>
                </div>
                <div className="health-grid">
                  {state?.designHealth.dimensions.map((dimension) => (
                    <div key={dimension.id} className={`health-item status-${dimension.status}`}>
                      <div className="health-item-head">
                        <span className="health-status-dot" />
                        <strong>{dimension.label}</strong>
                        <small>{dimension.total ? `${dimension.covered}/${dimension.total}` : "—"}</small>
                      </div>
                      <p>{dimension.question}</p>
                      {dimension.gaps.length > 0 ? (
                        <div className="health-gap"><b>缺口</b><span>{dimension.gaps.slice(0, 2).join("、")}</span></div>
                      ) : (
                        <div className="health-gap covered"><b>已覆盖</b><span>{dimension.fix}</span></div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="budget-line">
                  <span><small>敌人类型需求 / 上限</small><strong>{state?.designHealth.contentBudget.enemyTypes ?? 0} / {state?.designHealth.contentBudget.enemyCap ?? 0}</strong></span>
                  <span><small>Boss 需求 / 上限</small><strong>{state?.designHealth.contentBudget.bosses ?? 0} / {state?.designHealth.contentBudget.bossCap ?? 0}</strong></span>
                </div>
              </div>
              <div className="evidence-columns">
                {[
                  ["技术已验证", "technical", Code2],
                  ["玩家行为已验证", "player_behavior", Activity],
                  ["回响已验证", "echo", Sparkles],
                  ["授权与独立验证", "rights", ShieldCheck]
                ].map(([label, kind, Icon]) => {
                  const items = (state?.evidence ?? []).filter((item) => item.kind === kind);
                  const Component = Icon as typeof Code2;
                  return <div className="evidence-column" key={String(kind)}><div className="column-head"><Component size={16} /><strong>{String(label)}</strong></div>{items.length ? items.map((item) => <div className={`evidence-card ${item.fresh ? "fresh" : "stale"}`} key={item.id}><span>{item.fresh ? (item.status === "passed" ? "VALID" : item.status.toUpperCase()) : "STALE"}</span><strong>{item.id}</strong><p>{String(item.report.summary ?? item.artifactUri)}</p></div>) : <div className="empty-card"><small>NO EVIDENCE</small><p>还没有达到该证据等级的真实结果。</p></div>}</div>;
                })}
              </div>
              <div className="unverified-band">
                <CircleAlert size={16} />
                <span>
                  <strong>{validPlayerEvidenceCount ? "证据边界：" : "尚未验证："}</strong>
                  {validPlayerEvidenceCount
                    ? `已有 ${validPlayerEvidenceCount} 条通过的玩家行为证据；仍需核验参与者是真实目标玩家、样本范围是否足够，以及结论是否只适用于绑定修订。`
                    : "还没有通过预设行为信号的玩家证据。Fixture、口头“好玩”和 AI 模拟玩家都不会显示为通过。"}
                  {" "}Godot 真实窗口、GdUnit4、Windows 导出与 itch 发布仍未由平台实际完成。
                </span>
              </div>
            </section>
          </div>
        )}

        {view === "release" && state && (
          <ReleaseRoom
            projectId={state.project.id}
            projectStage={state.project.stage}
            isSample={state.project.isSample}
            release={state.release}
            gates={state.gates}
            api={api}
            refresh={refresh}
            setBusy={setBusy}
            setError={setError}
            goTo={(target) => setView(target)}
          />
        )}

        {view === "online" && state && (
          <OnlineRoom
            projectId={state.project.id}
            isSample={state.project.isSample}
            online={state.online}
            gates={state.gates}
            api={api}
            refresh={refresh}
            setBusy={setBusy}
            setError={setError}
            sendToDirector={(prompt) => {
              setMessage(prompt);
              setView("studio");
            }}
          />
        )}

        {view === "settings" && state && (
          <div className="wide-view settings-view">
            <section className="settings-hero">
              <div>
                <small>LOCAL ENVIRONMENT</small>
                <h2>环境设置</h2>
                <p>配置 Director 的 AI 提供方，以及当前项目的工作空间目录。设置只保存在本机。</p>
              </div>
              <span className="settings-current-provider"><Bot size={15} />当前：{providerLabel(state.aiSettings.provider)}</span>
            </section>
            <div className="settings-grid">
              <section className="settings-card ai-settings-card">
                <div className="settings-card-head"><div><Bot size={18} /><strong>AI 提供方</strong></div><small>下一轮 Director 请求生效</small></div>
                <div className="ai-provider-grid">
                  {([
                    ["demo", "本地确定性", "无需网络或密钥；使用内置规则与模板"],
                    ["openai", "OpenAI 兼容 API", "配置 Base URL、模型与 API Key"],
                    ["deepseek", "DeepSeek 直连", "使用 DEEPSEEK_API_KEY 或保存本机密钥"],
                    ["codex", "本地 Codex CLI", "复用本机 Provider、模型、配置与认证"],
                    ["claude_code", "本地 Claude Code", "复用本机模型、Provider、设置与认证"]
                  ] as const).map(([id, label, detail]) => (
                    <button key={id} type="button" className={`ai-provider-option ${aiProvider === id ? "active" : ""}`} onClick={() => setAiProvider(id)}>
                      <strong>{label}</strong><small>{detail}</small>
                      {id === "codex" && <em className={state.aiSettings.codex.available && state.aiSettings.codex.authenticated !== false ? "available" : "missing"}>{state.aiSettings.codex.available ? (state.aiSettings.codex.authenticated === false ? "已安装 · 未配置认证" : `复用 · ${state.aiSettings.codex.effectiveProvider ?? "default"} / ${state.aiSettings.codex.effectiveModel ?? "默认模型"}`) : "未检测到 CLI"}</em>}
                      {id === "claude_code" && <em className={state.aiSettings.claudeCode.available && state.aiSettings.claudeCode.authenticated !== false ? "available" : "missing"}>{state.aiSettings.claudeCode.available ? (state.aiSettings.claudeCode.authenticated === false ? "已安装 · 未配置认证" : `复用 · ${state.aiSettings.claudeCode.effectiveProvider} / ${state.aiSettings.claudeCode.effectiveModel ?? "默认模型"}`) : "未检测到 CLI"}</em>}
                    </button>
                  ))}
                </div>

                {aiProvider === "openai" && (
                  <div className="settings-form-grid">
                    <label><span>API Base URL</span><input value={openaiBaseUrl} onChange={(event) => setOpenaiBaseUrl(event.target.value)} placeholder="https://api.openai.com/v1" /></label>
                    <label><span>模型</span><input value={openaiModel} onChange={(event) => setOpenaiModel(event.target.value)} placeholder="gpt-4.1-mini" /></label>
                    <label className="settings-wide"><span>API Key</span><input type="password" value={openaiApiKey} disabled={clearOpenaiKey} onChange={(event) => setOpenaiApiKey(event.target.value)} placeholder={state.aiSettings.openai.hasApiKey ? `已保存 ${state.aiSettings.openai.apiKeyHint}；留空保持不变` : "输入 API Key"} /></label>
                    {state.aiSettings.openai.hasApiKey && <label className="settings-checkbox"><input type="checkbox" checked={clearOpenaiKey} onChange={(event) => setClearOpenaiKey(event.target.checked)} />清除已保存的 API Key</label>}
                    <p className="settings-wide settings-note">仅 Director 请求使用该凭据；不会写入项目源码、Worker 环境或发布适配器。</p>
                  </div>
                )}
                {aiProvider === "deepseek" && (
                  <div className="settings-form-grid">
                    <label><span>API Base URL</span><input value={deepseekBaseUrl} onChange={(event) => setDeepseekBaseUrl(event.target.value)} placeholder="https://api.deepseek.com" /></label>
                    <label><span>模型</span><input value={deepseekModel} onChange={(event) => setDeepseekModel(event.target.value)} placeholder="deepseek-flash" /></label>
                    <label className="settings-wide"><span>API Key</span><input type="password" value={deepseekApiKey} disabled={clearDeepseekKey} onChange={(event) => setDeepseekApiKey(event.target.value)} placeholder={state.aiSettings.deepseek.hasApiKey ? `已保存 ${state.aiSettings.deepseek.apiKeyHint}；留空保持不变` : "输入 DeepSeek API Key"} /></label>
                    {state.aiSettings.deepseek.hasApiKey && <label className="settings-checkbox"><input type="checkbox" checked={clearDeepseekKey} onChange={(event) => setClearDeepseekKey(event.target.checked)} />清除已保存的 API Key</label>}
                    <p className="settings-wide settings-note">直连 /chat/completions；推理强度默认 max，可由 FOUNDRY_REASONING_EFFORT 显式覆盖。</p>
                  </div>
                )}
                {aiProvider === "codex" && (
                  <div className="settings-form-grid">
                    <label><span>Codex 命令</span><input value={codexCommand} onChange={(event) => setCodexCommand(event.target.value)} placeholder="codex" /></label>
                    <label><span>模型覆盖（可选）</span><input value={codexModel} onChange={(event) => setCodexModel(event.target.value)} placeholder={`留空沿用：${state.aiSettings.codex.effectiveModel ?? "本机默认模型"}`} /></label>
                    <div className="settings-wide cli-probe">
                      <strong>{state.aiSettings.codex.available ? (state.aiSettings.codex.authenticated === false ? "Codex CLI 已安装，但未发现可用认证" : "本机 Codex 配置已接入") : "未检测到 Codex CLI"}</strong>
                      <code>{state.aiSettings.codex.detectedPath ?? "请填写可执行命令或完整路径"}</code>
                      <span><b>Provider</b> {state.aiSettings.codex.effectiveProvider ?? "default"} · <b>模型</b> {state.aiSettings.codex.effectiveModel ?? "由 Codex 默认决定"} · <b>认证</b> {state.aiSettings.codex.authSource}</span>
                      <span><b>配置文件</b> {state.aiSettings.codex.configPath ?? "未发现 config.toml；将使用 CLI 默认配置"}</span>
                      <small>{!state.aiSettings.codex.available ? "请填写可执行命令或完整路径，再保存配置。" : state.aiSettings.codex.authenticated === false ? "请在终端完成本机 Codex 配置或登录，再保存配置。" : "只读复用当前 CODEX_HOME 的模型、Provider、Profile 与认证；单次 exec 会剥离插件、MCP、桌面市场和通知进程，避免冷启动卡住。"}</small>
                    </div>
                  </div>
                )}
                {aiProvider === "claude_code" && (
                  <div className="settings-form-grid">
                    <label><span>Claude Code 命令</span><input value={claudeCommand} onChange={(event) => setClaudeCommand(event.target.value)} placeholder="claude" /></label>
                    <label><span>模型覆盖（可选）</span><input value={claudeModel} onChange={(event) => setClaudeModel(event.target.value)} placeholder={`留空沿用：${state.aiSettings.claudeCode.effectiveModel ?? "本机默认模型"}`} /></label>
                    <div className="settings-wide cli-probe">
                      <strong>{state.aiSettings.claudeCode.available ? (state.aiSettings.claudeCode.authenticated === false ? "Claude Code 已安装，但未发现可用认证" : "本机 Claude Code 配置已接入") : "未检测到 Claude Code CLI"}</strong>
                      <code>{state.aiSettings.claudeCode.detectedPath ?? "请填写可执行命令或完整路径"}</code>
                      <span><b>Provider</b> {state.aiSettings.claudeCode.effectiveProvider} · <b>模型</b> {state.aiSettings.claudeCode.effectiveModel ?? "由 Claude Code 默认决定"} · <b>推理</b> {state.aiSettings.claudeCode.effort} · <b>认证</b> {state.aiSettings.claudeCode.authSource}</span>
                      <span><b>配置</b> {state.aiSettings.claudeCode.configPath ?? "未发现 settings.json"}{state.aiSettings.claudeCode.globalConfigPath ? ` · ${state.aiSettings.claudeCode.globalConfigPath}` : ""}</span>
                      {state.aiSettings.claudeCode.baseUrl && <span><b>Base URL</b> {state.aiSettings.claudeCode.baseUrl}</span>}
                      <small>{!state.aiSettings.claudeCode.available ? "请填写可执行命令或完整路径，再保存配置。" : state.aiSettings.claudeCode.authenticated === false ? "请先在终端完成 Claude Code 认证，再重新保存配置。" : "只读复用本机 Claude Code 认证、模型与 Provider；单次 print 使用 safe-mode 禁用插件、MCP、记忆自动发现和工具，不持久化平台会话。"}</small>
                    </div>
                  </div>
                )}
                <div className="settings-actions">
                  <button className="settings-save" disabled={busy || savingSettings} onClick={() => void saveAISettings()}><Check size={14} />{savingSettings ? "保存中…" : "保存 AI 配置"}</button>
                  <small>同一台电脑上的项目共用这份 AI 配置。</small>
                </div>
              </section>

              <section className="settings-card workspace-settings-card">
                <div className="settings-card-head"><div><FolderOpen size={18} /><strong>项目工作目录</strong></div><small>{state.project.name}</small></div>
                <p className="workspace-description">当前项目后续的 Godot 微原型、游戏代码与设计产物统一写入此目录。不同项目应使用不同目录。</p>
                <label className="settings-workspace-path"><span>绝对路径</span><input value={workspaceDraft} disabled={state.project.isSample} onChange={(event) => setWorkspaceDraft(event.target.value)} /></label>
                {state.project.isSample && <p className="settings-note">这是只读示例模板。以它为模板新建项目后，可配置自己的目录。</p>}
                {!state.project.isSample && (
                  <>
                    <div className="workspace-actions">
                      <button disabled={busy} onClick={() => void chooseWorkspaceDirectory()}><FolderOpen size={14} />选择目录</button>
                      <button className="settings-save" disabled={busy || !workspaceDraft.trim()} onClick={() => void saveWorkspaceDirectory()}><Check size={14} />保存目录</button>
                      <button disabled={busy || !state.project.workspacePath} onClick={() => void openWorkspaceDirectory()}><FolderKanban size={14} />在资源管理器打开</button>
                    </div>
                    <div className="workspace-generated-example">
                      <small>自动生成位置示例</small>
                      <code>{state.project.workspacePath}\labs\pulse-timing\&lt;scenario&gt;\rN</code>
                    </div>
                  </>
                )}
                {settingsMessage && <div className="settings-success"><Check size={14} />{settingsMessage}</div>}
              </section>
            </div>
          </div>
        )}
      </main>
      {renderProjectCenter()}
      {renderDirectoryPicker()}
    </div>
  );
}
