import path from "node:path";
import { mkdirSync } from "node:fs";
import { GodotAdapter } from "../adapters/godot.js";
import { ItchAdapter } from "../adapters/itch.js";
import { ConfigurableDirectorGateway, DirectorGateway } from "../agent/director.js";
import { AISettingsService } from "../agent/ai-settings.js";
import { ConfigurableProductionWorkerGateway, ProductionWorkerGateway } from "../agent/production-worker.js";
import { JobQueue } from "../jobs/queue.js";
import { Outbox } from "../jobs/outbox.js";
import { CommandBroker } from "../security/broker.js";
import { WindowsAppContainerSandbox } from "../security/windows-sandbox.js";
import { GrantService } from "../security/grants.js";
import { FoundryDatabase } from "./database.js";
import { DEMO_PROJECT_ID, seedDemo } from "./demo.js";
import { BalanceLabService } from "./balance-lab-service.js";
import { EvidenceService } from "./evidence.js";
import { GraphService } from "./graph.js";
import { HOLDOUT_PROJECT_ID, seedHoldout } from "./holdout.js";
import { IterationService } from "./iteration.js";
import { IterationMemoryService } from "./iteration-memory.js";
import { LabRegistry } from "./lab-registry.js";
import { createDefaultGameMechanismCatalog } from "./mechanism-plugins.js";
import { MechanismSearchService } from "./mechanism-search.js";
import { MechanismRegistry } from "../agent/mechanism-adapters.js";
import { TournamentService } from "./tournament.js";
import { ExperimentService } from "./experiment.js";
import { MicroLabService } from "./micro-lab-service.js";
import { PulseLabService } from "./pulse-lab-service.js";
import { PULSE_PROJECT_ID, seedPulse } from "./pulse-demo.js";
import { ResearchConnector, ResearchService } from "./research.js";
import { SliceService } from "./slice.js";
import { ProductionService } from "./production.js";
import { BetaService } from "./beta.js";
import { LocalReleaseToolkit, ReleaseService, ReleaseToolkit } from "./release.js";
import { OnlineService } from "./online.js";
import { AssetIntakeService } from "./asset-intake.js";
import { ExternalAssetProvider } from "./asset-generation.js";
import { ConversationService } from "./conversation.js";
import { BoardService } from "./board.js";
import { AgentContextService } from "./agent-context.js";
import { AgentRuntime } from "./agent-runtime.js";
import { AgentModelClient } from "../agent/agent-model-client.js";

export type FoundryRuntime = {
  rootDir: string;
  dataDir: string;
  database: FoundryDatabase;
  graph: GraphService;
  research: ResearchService;
  evidence: EvidenceService;
  slices: SliceService;
  production: ProductionService;
  beta: BetaService;
  release: ReleaseService;
  online: OnlineService;
  assets: AssetIntakeService;
  assetProvider: ExternalAssetProvider;
  iterations: IterationService;
  iterationMemory: IterationMemoryService;
  experiments: ExperimentService;
  mechanisms: MechanismRegistry;
  mechanismSearch: MechanismSearchService;
  tournaments: TournamentService;
  microlab: MicroLabService;
  balanceLab: BalanceLabService;
  pulseLab: PulseLabService;
  labs: LabRegistry;
  jobs: JobQueue;
  outbox: Outbox;
  grants: GrantService;
  broker: CommandBroker;
  sandbox: WindowsAppContainerSandbox;
  godot: GodotAdapter;
  itch: ItchAdapter;
  director: DirectorGateway;
  aiSettings: AISettingsService;
  conversations: ConversationService;
  board: BoardService;
  agentContext: AgentContextService;
  agents: AgentRuntime;
  demoProjectId: string;
  holdoutProjectId: string;
  pulseProjectId: string;
};

export function createFoundry(
  rootDir = process.cwd(),
  options: {
    seed?: boolean;
    dbPath?: string;
    researchConnector?: ResearchConnector;
    researchClock?: () => Date;
    productionWorker?: ProductionWorkerGateway;
    releaseToolkit?: ReleaseToolkit;
  } = {}
): FoundryRuntime {
  const dataDir = path.join(rootDir, ".foundry");
  mkdirSync(dataDir, { recursive: true });
  const database = new FoundryDatabase(options.dbPath ?? path.join(dataDir, "foundry.db"));
  const graph = new GraphService(database, rootDir);
  const conversations = new ConversationService(database, graph);
  const research = new ResearchService(database, graph, options.researchConnector, options.researchClock);
  let slices!: SliceService;
  let production!: ProductionService;
  let beta!: BetaService;
  let release!: ReleaseService;
  let online!: OnlineService;
  const evidence = new EvidenceService(database, graph, (projectId) => ({
    ...research.gateContext(projectId),
    slice: slices?.gateContext(projectId),
    production: production?.gateContext(projectId),
    beta: beta?.gateContext(projectId),
    release: release?.gateContext(projectId),
    online: online?.gateContext(projectId)
  }));
  slices = new SliceService(database, graph, evidence);
  const iterations = new IterationService(database, graph, evidence);
  const catalog = createDefaultGameMechanismCatalog();
  const mechanisms = catalog.mechanisms();
  const aiSettings = new AISettingsService(database);
  const director = new ConfigurableDirectorGateway(mechanisms, aiSettings);
  const mechanismSearch = new MechanismSearchService(mechanisms, database);
  const experiments = new ExperimentService(database, graph, evidence, iterations, director);
  const godot = new GodotAdapter();
  const labs = LabRegistry.fromPlugins(catalog.plugins, {
    database,
    iterations,
    evidence,
    godot,
    rootDir,
    experiments
  });
  const microlab = labs.get("heat_loop") as MicroLabService;
  const balanceLab = labs.get("jug_puzzle") as BalanceLabService;
  const pulseLab = labs.get("pulse_timing") as PulseLabService;
  const tournaments = new TournamentService(
    database,
    graph,
    iterations,
    experiments,
    evidence,
    labs,
    mechanisms,
    mechanismSearch
  );
  const iterationMemory = new IterationMemoryService(database, evidence, experiments, mechanismSearch, research);
  experiments.setMemoryProvider((projectId, state) => iterationMemory.snapshot(projectId, state));
  const jobs = new JobQueue(database);
  const outbox = new Outbox(database);
  outbox.reconcileStartup();
  jobs.recoverExpired();
  const grants = new GrantService(database);
  const broker = new CommandBroker(path.join(dataDir, "workspaces"));
  const sandbox = new WindowsAppContainerSandbox(rootDir);
  const assets = new AssetIntakeService(database, graph);
  mkdirSync(path.join(dataDir, "workspaces"), { recursive: true });
  production = new ProductionService(
    database,
    graph,
    evidence,
    jobs,
    grants,
    godot,
    aiSettings,
    options.productionWorker ?? new ConfigurableProductionWorkerGateway(aiSettings),
    assets
  );
  beta = new BetaService(database, graph, evidence, production, godot);
  const itch = new ItchAdapter();
  release = new ReleaseService(
    database,
    graph,
    evidence,
    production,
    beta,
    options.releaseToolkit ?? new LocalReleaseToolkit(godot, itch)
  );
  online = new OnlineService(database, graph, evidence, release);
  const assetProvider = new ExternalAssetProvider(graph, assets);
  const board = new BoardService(database, graph, evidence, jobs, grants);
  board.setResearch(research);
  board.setExperiments(experiments);
  const agentContext = new AgentContextService(database, graph, evidence);
  const agentModelClient = new AgentModelClient(aiSettings);
  const agents = new AgentRuntime(
    database,
    graph,
    evidence,
    conversations,
    research,
    experiments,
    iterations,
    iterationMemory,
    director,
    board,
    agentContext,
    agentModelClient
  );
  agentContext.setSources({
    research,
    experiments,
    iterationMemory,
    board,
    iterations,
    slices,
    production,
    beta,
    release,
    online
  });
  board.setContextBuilder((projectId) => agents.contextPreview(projectId, { room: "board", role: "board_agent" }));
  board.setMemoGenerator((review, context) => agents.generateBoardMemo({ ...review, triggerLabel: review.triggerType }, context));
  research.setBriefReadyListener((projectId, briefId) => board.notifyResearchBriefReady(projectId, briefId));
  experiments.setOutcomeListener((projectId, experiment) => board.notifyExperimentOutcome(projectId, experiment));
  if (options.seed !== false) {
    seedDemo(database, graph, evidence);
    seedHoldout(database, graph, evidence);
    seedPulse(database, graph, evidence);
  }
  return {
    rootDir,
    dataDir,
    database,
    graph,
    research,
    evidence,
    slices,
    production,
    beta,
    release,
    online,
    assets,
    assetProvider,
    iterations,
    iterationMemory,
    experiments,
    mechanisms,
    mechanismSearch,
    tournaments,
    microlab,
    balanceLab,
    pulseLab,
    labs,
    jobs,
    outbox,
    grants,
    broker,
    sandbox,
    godot,
    itch,
    director,
    aiSettings,
    conversations,
    board,
    agentContext,
    agents,
    demoProjectId: DEMO_PROJECT_ID,
    holdoutProjectId: HOLDOUT_PROJECT_ID,
    pulseProjectId: PULSE_PROJECT_ID
  };
}
