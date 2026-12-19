import { randomBytes, randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "../core/database.js";
import { CapabilityAction, CapabilityGrant } from "../core/schema.js";

type GrantRow = {
  id: string;
  project_id: string;
  action: CapabilityAction;
  agent_run_id: string;
  work_order_id: string;
  resource_namespace: string;
  target: string;
  expires_at: string;
  max_uses: number;
  used_count: number;
  max_cost_cents: number;
  spent_cents: number;
  state_revision: number;
  artifact_digest: string | null;
  approved_by: string;
  approval_evidence: string;
  nonce: string;
  revoked_at: string | null;
  created_at: string;
};

export class GrantError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "GrantError";
  }
}

export type MintGrantInput = {
  projectId: string;
  action: CapabilityAction;
  agentRunId: string;
  workOrderId: string;
  resourceNamespace: string;
  target: string;
  ttlMs: number;
  maxUses?: number;
  maxCostCents?: number;
  stateRevision: number;
  artifactDigest?: string | null;
  approvedBy: string;
  approvalEvidence: string;
};

export type AuthorizeInput = {
  grantId: string;
  action: CapabilityAction;
  agentRunId: string;
  workOrderId: string;
  target: string;
  stateRevision: number;
  artifactDigest?: string | null;
  costCents?: number;
  now?: Date;
};

function mapGrant(row: GrantRow): CapabilityGrant {
  return {
    id: row.id,
    projectId: row.project_id,
    action: row.action,
    agentRunId: row.agent_run_id,
    workOrderId: row.work_order_id,
    resourceNamespace: row.resource_namespace,
    target: row.target,
    expiresAt: row.expires_at,
    maxUses: Number(row.max_uses),
    usedCount: Number(row.used_count),
    maxCostCents: Number(row.max_cost_cents),
    spentCents: Number(row.spent_cents),
    stateRevision: Number(row.state_revision),
    artifactDigest: row.artifact_digest,
    approvedBy: row.approved_by,
    approvalEvidence: row.approval_evidence,
    nonce: row.nonce,
    revokedAt: row.revoked_at,
    createdAt: row.created_at
  };
}

export class GrantService {
  constructor(private readonly database: FoundryDatabase) {}

  mint(input: MintGrantInput): CapabilityGrant & { token: string } {
    if (input.stateRevision < 1) throw new GrantError("GF-GRANT-REVISION", "Grant must bind to a concrete state revision.");
    const now = new Date();
    const grant: CapabilityGrant = {
      id: `grant_${randomUUID().slice(0, 10)}`,
      projectId: input.projectId,
      action: input.action,
      agentRunId: input.agentRunId,
      workOrderId: input.workOrderId,
      resourceNamespace: input.resourceNamespace,
      target: input.target,
      expiresAt: new Date(now.getTime() + input.ttlMs).toISOString(),
      maxUses: input.maxUses ?? 1,
      usedCount: 0,
      maxCostCents: input.maxCostCents ?? 0,
      spentCents: 0,
      stateRevision: input.stateRevision,
      artifactDigest: input.artifactDigest ?? null,
      approvedBy: input.approvedBy,
      approvalEvidence: input.approvalEvidence,
      nonce: randomBytes(18).toString("base64url"),
      revokedAt: null,
      createdAt: now.toISOString()
    };
    if (!grant.target.startsWith(grant.resourceNamespace)) {
      throw new GrantError("GF-GRANT-SCOPE", "Grant target must stay inside its resource namespace.");
    }
    this.database.db
      .prepare(
        `INSERT INTO grants(
           id,project_id,action,agent_run_id,work_order_id,resource_namespace,target,expires_at,max_uses,
           used_count,max_cost_cents,spent_cents,state_revision,artifact_digest,approved_by,approval_evidence,
           nonce,revoked_at,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        grant.id,
        grant.projectId,
        grant.action,
        grant.agentRunId,
        grant.workOrderId,
        grant.resourceNamespace,
        grant.target,
        grant.expiresAt,
        grant.maxUses,
        0,
        grant.maxCostCents,
        0,
        grant.stateRevision,
        grant.artifactDigest,
        grant.approvedBy,
        grant.approvalEvidence,
        grant.nonce,
        null,
        grant.createdAt
      );
    return { ...grant, token: `${grant.id}.${grant.nonce}` };
  }

  get(grantId: string): CapabilityGrant {
    const row = this.database.db.prepare("SELECT * FROM grants WHERE id = ?").get(grantId) as GrantRow | undefined;
    if (!row) throw new GrantError("GF-GRANT-MISSING", `Unknown grant: ${grantId}`);
    return mapGrant(row);
  }

  revoke(grantId: string): CapabilityGrant {
    const now = nowIso();
    this.database.db.prepare("UPDATE grants SET revoked_at = ? WHERE id = ?").run(now, grantId);
    return this.get(grantId);
  }

  authorize(input: AuthorizeInput): CapabilityGrant {
    return this.database.transaction(() => {
      const grant = this.get(input.grantId);
      const now = input.now ?? new Date();
      if (grant.revokedAt) throw new GrantError("GF-GRANT-REVOKED", "Capability grant has been revoked.");
      if (Date.parse(grant.expiresAt) <= now.getTime()) {
        throw new GrantError("GF-GRANT-EXPIRED", "Capability grant has expired.");
      }
      if (grant.action !== input.action) throw new GrantError("GF-GRANT-ACTION", "Action is outside the grant.");
      if (grant.agentRunId !== input.agentRunId) throw new GrantError("GF-GRANT-AGENT", "Grant is bound to another agent run.");
      if (grant.workOrderId !== input.workOrderId) throw new GrantError("GF-GRANT-WORK", "Grant is bound to another work order.");
      if (grant.stateRevision !== input.stateRevision) throw new GrantError("GF-GRANT-REVISION", "State revision changed; grant is stale.");
      if (!input.target.startsWith(grant.resourceNamespace) || (grant.target !== input.target && !grant.target.endsWith("*"))) {
        throw new GrantError("GF-GRANT-SCOPE", "Target is outside the granted resource scope.");
      }
      if (grant.artifactDigest && grant.artifactDigest !== input.artifactDigest) {
        throw new GrantError("GF-GRANT-ARTIFACT", "Artifact digest does not match the approved artifact.");
      }
      if (grant.usedCount >= grant.maxUses) throw new GrantError("GF-GRANT-USES", "Grant usage limit reached.");
      const cost = input.costCents ?? 0;
      if (grant.spentCents + cost > grant.maxCostCents) {
        throw new GrantError("GF-GRANT-BUDGET", "Grant budget would be exceeded.");
      }
      this.database.db
        .prepare("UPDATE grants SET used_count = used_count + 1, spent_cents = spent_cents + ? WHERE id = ?")
        .run(cost, grant.id);
      return this.get(grant.id);
    });
  }

  list(projectId: string): CapabilityGrant[] {
    const rows = this.database.db
      .prepare("SELECT * FROM grants WHERE project_id = ? ORDER BY created_at DESC")
      .all(projectId) as GrantRow[];
    return rows.map(mapGrant);
  }
}
