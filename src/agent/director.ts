import { createHash, randomUUID } from "node:crypto";
import { DesignPatchSchema } from "../core/schema.js";
import { applyOperations, GraphState } from "../core/graph.js";
import { stableHash } from "../core/evidence.js";
import {
  MechanismRegistry,
  validateMechanismProposal
} from "./mechanism-adapters.js";
import { createDefaultGameMechanismCatalog } from "../core/mechanism-plugins.js";

export type DirectorProposal = {
  mode: "demo" | "model";
  reply: string;
  patch: DesignPatch;
  strongestCounterargument: string;
  strongerAlternative: string | null;
  memoryUsed?: {
    asOfRevision: number;
    freshEvidence: number;
    experimentsReviewed: number;
    rejectedCandidates: number;
    rollbacks: number;
    gateBlockers: number;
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
    patch: DesignPatch;
    strongestCounterargument: string;
    strongerAlternative: string;
  }>;
};

export type DirectorMemory = {
  asOfRevision: number;
  freshEvidence: Array<{
    id: string;
    kind: string;
    status: string;
    summary: string;
  }>;
  experiments: Array<{
    name: string;
    status: string;
    outcome: string | null;
    positive: number;
    negative: number;
    ambiguous: number;
    keyBehaviors: string[];
  }>;
  rejectedCandidates: Array<{
    label: string;
    status: string;
    signature: string;
    summary: string;
  }>;
  rollbacks: Array<{
    revision: number;
    restoredRevision: number;
    summary: string;
  }>;
  gateBlockers: Array<{
    gate: string;
    status: string;
    code: string;
    title: string;
    fix: string;
  }>;
};

export interface DirectorGateway {
  propose(message: string, state: GraphState, memory?: DirectorMemory): Promise<DirectorProposal>;
}

type DesignPatch = ReturnType<typeof DesignPatchSchema.parse>;

function withMemory(
  proposal: DirectorProposal,
  state: GraphState,
  memory?: DirectorMemory,
  mechanisms?: MechanismRegistry
): DirectorProposal {
  if (!memory) return proposal;
  const latestExperiment = memory.experiments.find((experiment) => experiment.outcome !== null);
  const latestCandidate = memory.rejectedCandidates[0];
  const latestRollback = memory.rollbacks[0];
  const latestLesson = latestExperiment
    ? `实验「${latestExperiment.name}」结论 ${latestExperiment.outcome}：${latestExperiment.keyBehaviors[0] ?? `${latestExperiment.positive} 正 / ${latestExperiment.negative} 负 / ${latestExperiment.ambiguous} 模糊`}`
    : latestRollback
      ? latestRollback.summary
      : latestCandidate
        ? latestCandidate.summary
        : null;
  const next = applyOperations(state.nodes, state.edges, proposal.patch).nodes;
  let conflict: DirectorProposal["memoryConflict"];
  for (const node of state.nodes) {
    if (node.type !== "mechanic" || typeof node.data.simulation !== "object" || node.data.simulation === null) continue;
    const updated = next.find((item) => item.id === node.id);
    if (!updated || typeof updated.data.simulation !== "object" || updated.data.simulation === null) continue;
    let simulation = updated.data.simulation;
    const kind = String((simulation as { kind?: unknown }).kind ?? "");
    if (mechanisms && kind) {
      try {
        simulation = mechanisms.validate(kind, simulation);
      } catch {
        continue;
      }
    }
    const signature = stableHash({
      variant: String(updated.data.variant ?? ""),
      simulation
    });
    const remembered = memory.rejectedCandidates.find((candidate) => candidate.signature === signature);
    if (remembered) {
      conflict = { label: remembered.label, summary: remembered.summary };
      break;
    }
  }
  return {
    ...proposal,
    memoryUsed: {
      asOfRevision: memory.asOfRevision,
      freshEvidence: memory.freshEvidence.length,
      experimentsReviewed: memory.experiments.length,
      rejectedCandidates: memory.rejectedCandidates.length,
      rollbacks: memory.rollbacks.length,
      gateBlockers: memory.gateBlockers.length,
      latestLesson
    },
    ...(conflict ? { memoryConflict: conflict } : {})
  };
}

function shortId(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 8);
}

export class DemoDirectorGateway implements DirectorGateway {
  constructor(
    private readonly mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory): Promise<DirectorProposal> {
    const trimmed = message.trim();
    for (const { adapter, mechanic } of this.mechanisms.active(state)) {
      const proposal = adapter.propose({ message: trimmed, state, mechanic });
      if (!proposal) continue;
      validateMechanismProposal(this.mechanisms, mechanic, proposal);
      return withMemory(proposal, state, memory, this.mechanisms);
    }

    const revision = state.project.revision;
    const id = `mechanic:idea_${shortId(trimmed)}`;
    const title = trimmed.length > 28 ? `${trimmed.slice(0, 28)}…` : trimmed || "新的核心机制候选";
    const loop = state.nodes.find((node) => node.type === "loop" && node.status === "active");
    const patch = DesignPatchSchema.parse({
      id: `patch_${randomUUID().slice(0, 8)}`,
      baseRevision: revision,
      title: `把“${title}”变成核心机制候选`,
      rationale: "先把想法变成能连接到循环、并能由可玩实验否定的结构。",
      confidence: 0.64,
      assumptions: ["这个方向会改变玩家的风险判断", "它可以在一个核心循环内被验证"],
      operations: [
        {
          kind: "add_node",
          node: {
            id,
            type: "mechanic",
            title,
            subtitle: "尚未经过可玩实验的核心机制候选",
            data: {
              playerVerb: "待通过微原型明确",
              risk: "尚未验证是否只是新鲜感",
              recentDirection: trimmed
            }
          }
        },
        ...(loop
          ? [
              {
                kind: "add_edge" as const,
                edge: { id: `edge:${id}:loop`, from: id, to: loop.id, type: "produces" as const }
              }
            ]
          : [])
      ]
    });
    return withMemory({
      mode: "demo",
      reply: "我先不替你把它写成结论，而是建成一个可被实验否定的机制候选，并接到核心循环。下一步最便宜的办法是做一个可玩微原型。",
      patch,
      strongestCounterargument: "目前只有语言描述，没有行为证据；它可能只是听起来吸引人。",
      strongerAlternative: "先用 2 至 3 个明显不同的微原型比较，再决定是否保留这条机制。"
    }, state, memory, this.mechanisms);
  }
}

export class OpenAICompatibleDirectorGateway implements DirectorGateway {
  constructor(
    private readonly mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
  ) {}

  async propose(message: string, state: GraphState, memory?: DirectorMemory): Promise<DirectorProposal> {
    const apiKey = process.env.OPENAI_API_KEY;
    const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
    const model = process.env.OPENAI_MODEL ?? "gpt-4.1-mini";
    if (!apiKey) throw new Error("OPENAI_API_KEY not configured.");
    const contracts = JSON.stringify(this.mechanisms.describeContracts());
    const system = `You are Game Foundry Director. Return strict JSON only: {"reply":string,"strongestCounterargument":string,"strongerAlternative":string|null,"patch":DesignPatch}. DesignPatch schema: {id,baseRevision,title,rationale,confidence(0..1),assumptions:string[],operations:[{kind:"add_node",node:{id,type,title,subtitle,data}}|{kind:"update_node",id,title?,subtitle?,data?}|{kind:"add_edge",edge:{id,from,to,type}}]}. Node types: charter,promise,pillar,loop,mechanic,system,constraint,assumption,experiment,evidence,decision,artifact. Edge types: supports,depends_on,produces,consumes,validates,blocks,replaces,derived_from. Use baseRevision from current project. Do not create cycles. Registered mechanism contracts: ${contracts}. When updating an existing mechanic, keep its simulation.kind unchanged and provide parameters that satisfy that contract. When the user message contains human playtest feedback, propose a materially different testable mechanism; never reapply parameters that just failed. Iteration memory is authoritative evidence from prior rounds: do not re-propose a candidate rejected or rolled back in the same context; if you revisit a tested direction, explain what new evidence or changed constraint makes it different.`;
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          {
            role: "user",
            content: `Current graph:${JSON.stringify(state)}\n\nIteration memory:${JSON.stringify(memory ?? null)}\n\nUser message:${message}`
          }
        ]
      })
    });
    if (!response.ok) throw new Error(`Model gateway ${response.status}: ${await response.text()}`);
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("Model gateway returned no content.");
    const parsed = JSON.parse(content) as Omit<DirectorProposal, "mode" | "patch"> & { patch: unknown };
    const proposal: DirectorProposal = {
      mode: "model",
      reply: parsed.reply,
      strongestCounterargument: parsed.strongestCounterargument,
      strongerAlternative: parsed.strongerAlternative ?? null,
      patch: DesignPatchSchema.parse(parsed.patch)
    };
    for (const { mechanic } of this.mechanisms.active(state)) {
      const touchesMechanic = proposal.patch.operations.some(
        (operation) => operation.kind === "update_node" && operation.id === mechanic.id
      );
      if (touchesMechanic) validateMechanismProposal(this.mechanisms, mechanic, proposal);
    }
    return withMemory(proposal, state, memory, this.mechanisms);
  }
}

export function createDirectorGateway(
  mechanisms: MechanismRegistry = createDefaultGameMechanismCatalog().mechanisms()
): DirectorGateway {
  return process.env.OPENAI_API_KEY
    ? new OpenAICompatibleDirectorGateway(mechanisms)
    : new DemoDirectorGateway(mechanisms);
}
