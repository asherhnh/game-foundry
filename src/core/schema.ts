import { z } from "zod";

export const RULE_PACK_VERSION = "2026.12.19.1";

export const NodeTypeSchema = z.enum([
  "charter",
  "promise",
  "pillar",
  "loop",
  "mechanic",
  "system",
  "constraint",
  "assumption",
  "experiment",
  "evidence",
  "decision",
  "artifact"
]);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const EdgeTypeSchema = z.enum([
  "supports",
  "depends_on",
  "produces",
  "consumes",
  "validates",
  "blocks",
  "replaces",
  "derived_from"
]);
export type EdgeType = z.infer<typeof EdgeTypeSchema>;

export const GraphNodeSchema = z.object({
  id: z.string().min(1),
  type: NodeTypeSchema,
  title: z.string().min(1),
  subtitle: z.string().default(""),
  status: z.enum(["draft", "active", "stale", "archived"]).default("active"),
  data: z.record(z.unknown()).default({}),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const GraphEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  type: EdgeTypeSchema,
  createdAt: z.string()
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  isSample: z.boolean().default(false),
  archivedAt: z.string().nullable().default(null),
  workspacePath: z.string().nullable().default(null),
  stage: z.string(),
  revision: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type Project = z.infer<typeof ProjectSchema>;

const BaseOperation = z.object({
  reason: z.string().optional()
});

export const PatchOperationSchema = z.discriminatedUnion("kind", [
  BaseOperation.extend({
    kind: z.literal("add_node"),
    node: z.object({
      id: z.string().min(1),
      type: NodeTypeSchema,
      title: z.string().min(1),
      subtitle: z.string().default(""),
      data: z.record(z.unknown()).default({})
    })
  }),
  BaseOperation.extend({
    kind: z.literal("update_node"),
    id: z.string().min(1),
    title: z.string().optional(),
    subtitle: z.string().optional(),
    data: z.record(z.unknown()).optional()
  }),
  BaseOperation.extend({
    kind: z.literal("remove_node"),
    id: z.string().min(1)
  }),
  BaseOperation.extend({
    kind: z.literal("add_edge"),
    edge: z.object({
      id: z.string().min(1),
      from: z.string().min(1),
      to: z.string().min(1),
      type: EdgeTypeSchema
    })
  }),
  BaseOperation.extend({
    kind: z.literal("remove_edge"),
    id: z.string().min(1)
  })
]);

export const DesignPatchSchema = z.object({
  id: z.string(),
  baseRevision: z.number().int().positive(),
  title: z.string(),
  rationale: z.string(),
  confidence: z.number().min(0).max(1),
  assumptions: z.array(z.string()).default([]),
  operations: z.array(PatchOperationSchema).min(1)
});
export type DesignPatch = z.infer<typeof DesignPatchSchema>;

export const EvidenceKindSchema = z.enum([
  "technical",
  "player_behavior",
  "echo",
  "rights",
  "verifier"
]);
export type EvidenceKind = z.infer<typeof EvidenceKindSchema>;

export const EvidenceReportSchema = z.object({
  id: z.string(),
  scenarioId: z.string().nullable().optional(),
  graphRevision: z.number().int().nonnegative().optional(),
  kind: EvidenceKindSchema,
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  subjectIds: z.array(z.string()).min(1),
  dependencyIds: z.array(z.string()).default([]),
  environmentDigest: z.string(),
  artifactUri: z.string(),
  artifactSha256: z.string(),
  report: z.record(z.unknown()).default({}),
  createdAt: z.string()
});
export type EvidenceReport = z.infer<typeof EvidenceReportSchema> & {
  dependencyDigest: string;
};

export const RuleSeveritySchema = z.enum(["hard", "warning", "advisory"]);
export type RuleSeverity = z.infer<typeof RuleSeveritySchema>;

export type RuleFinding = {
  code: string;
  severity: RuleSeverity;
  title: string;
  message: string;
  nodeIds: string[];
  gate?: GateId;
  fix?: string;
};

export const GateIdSchema = z.enum(["G0", "G1", "G2", "G3", "G4", "G5", "G6"]);
export type GateId = z.infer<typeof GateIdSchema>;

export type GateEvaluation = {
  gate: GateId;
  status: "passed" | "blocked" | "needs_decision";
  blockers: RuleFinding[];
  warnings: RuleFinding[];
  evidenceIds: string[];
  revision: number;
  rulePackVersion: string;
  reason: string;
};

export const CapabilityActionSchema = z.enum([
  "fs.read",
  "fs.write",
  "process.run",
  "model.call",
  "git.write",
  "build.run",
  "tests.run",
  "release.publish"
]);
export type CapabilityAction = z.infer<typeof CapabilityActionSchema>;

export type CapabilityGrant = {
  id: string;
  projectId: string;
  action: CapabilityAction;
  agentRunId: string;
  workOrderId: string;
  resourceNamespace: string;
  target: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  maxCostCents: number;
  spentCents: number;
  stateRevision: number;
  artifactDigest: string | null;
  approvedBy: string;
  approvalEvidence: string;
  nonce: string;
  revokedAt: string | null;
  createdAt: string;
};

export type JobState =
  | "queued"
  | "leased"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "unknown_outcome";

export type JobRecord = {
  id: string;
  projectId: string;
  type: string;
  payload: Record<string, unknown>;
  state: JobState;
  idempotencyKey: string;
  attempts: number;
  maxAttempts: number;
  budgetCents: number;
  costCents: number;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  heartbeatAt: string | null;
  checkpoint: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DecisionCard = {
  id: string;
  projectId: string;
  gate: GateId;
  question: string;
  recommendation: string;
  confidence: number;
  strongestCounterargument: string;
  strongerAlternative: string | null;
  evidenceIds: string[];
  worstCase: string;
  reversible: boolean;
  options: Array<{ id: string; label: string; tradeoff: string }>;
  status: "open" | "answered";
  response: string | null;
  createdAt: string;
  answeredAt: string | null;
};
