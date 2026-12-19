import { randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "../core/database.js";
import { JobRecord, JobState } from "../core/schema.js";

type JobRow = {
  id: string;
  project_id: string;
  type: string;
  payload_json: string;
  state: JobState;
  idempotency_key: string;
  attempts: number;
  max_attempts: number;
  budget_cents: number;
  cost_cents: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  heartbeat_at: string | null;
  checkpoint_json: string | null;
  result_json: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

function mapJob(row: JobRow): JobRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    type: row.type,
    payload: parseJson(row.payload_json, {}),
    state: row.state,
    idempotencyKey: row.idempotency_key,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    budgetCents: Number(row.budget_cents),
    costCents: Number(row.cost_cents),
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    heartbeatAt: row.heartbeat_at,
    checkpoint: row.checkpoint_json ? parseJson(row.checkpoint_json, {}) : null,
    result: row.result_json ? parseJson(row.result_json, {}) : null,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export class JobStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobStateError";
  }
}

export class JobQueue {
  constructor(private readonly database: FoundryDatabase) {}

  enqueue(input: {
    projectId: string;
    type: string;
    payload: Record<string, unknown>;
    idempotencyKey: string;
    maxAttempts?: number;
    budgetCents?: number;
  }): JobRecord {
    return this.database.transaction(() => {
      const existing = this.findByIdempotencyKey(input.idempotencyKey);
      if (existing) return existing;
      const id = `job_${randomUUID().slice(0, 10)}`;
      const timestamp = nowIso();
      this.database.db
        .prepare(
          `INSERT INTO jobs(
             id,project_id,type,payload_json,state,idempotency_key,attempts,max_attempts,
             budget_cents,cost_cents,created_at,updated_at
           ) VALUES (?,?,?,?,'queued',?,0,?,?,0,?,?)`
        )
        .run(
          id,
          input.projectId,
          input.type,
          JSON.stringify(input.payload),
          input.idempotencyKey,
          input.maxAttempts ?? 1,
          input.budgetCents ?? 0,
          timestamp,
          timestamp
        );
      return this.get(id);
    });
  }

  findByIdempotencyKey(key: string): JobRecord | null {
    const row = this.database.db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?").get(key) as JobRow | undefined;
    return row ? mapJob(row) : null;
  }

  get(id: string): JobRecord {
    const row = this.database.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
    if (!row) throw new JobStateError(`Unknown job: ${id}`);
    return mapJob(row);
  }

  list(projectId?: string): JobRecord[] {
    const rows = (
      projectId
        ? this.database.db.prepare("SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC").all(projectId)
        : this.database.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all()
    ) as JobRow[];
    return rows.map(mapJob);
  }

  claim(owner: string, leaseMs = 30_000, now = new Date(), jobId?: string): JobRecord | null {
    return this.database.transaction(() => {
      const timestamp = now.toISOString();
      const row = this.database.db
        .prepare(
          `SELECT * FROM jobs
           WHERE state = 'queued' AND attempts < max_attempts AND (? IS NULL OR id = ?)
           ORDER BY created_at ASC LIMIT 1`
        )
        .get(jobId ?? null, jobId ?? null) as JobRow | undefined;
      if (!row) return null;
      const expires = new Date(now.getTime() + leaseMs).toISOString();
      this.database.db
        .prepare(
          `UPDATE jobs SET state = 'leased', lease_owner = ?, lease_expires_at = ?, heartbeat_at = ?,
             attempts = attempts + 1, updated_at = ? WHERE id = ? AND state = 'queued'`
        )
        .run(owner, expires, timestamp, timestamp, row.id);
      return this.get(row.id);
    });
  }

  start(id: string, owner: string, now = new Date()): JobRecord {
    const job = this.get(id);
    if (job.state !== "leased" || job.leaseOwner !== owner) throw new JobStateError("Job is not leased by this owner.");
    const timestamp = now.toISOString();
    this.database.db.prepare("UPDATE jobs SET state = 'running', updated_at = ? WHERE id = ?").run(timestamp, id);
    return this.get(id);
  }

  heartbeat(id: string, owner: string, leaseMs = 30_000, now = new Date()): JobRecord {
    const job = this.get(id);
    if (!["leased", "running"].includes(job.state) || job.leaseOwner !== owner) {
      throw new JobStateError("Only the active lease owner can heartbeat a job.");
    }
    const timestamp = now.toISOString();
    const expires = new Date(now.getTime() + leaseMs).toISOString();
    this.database.db
      .prepare("UPDATE jobs SET heartbeat_at = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?")
      .run(timestamp, expires, timestamp, id);
    return this.get(id);
  }

  checkpoint(id: string, owner: string, checkpoint: Record<string, unknown>): JobRecord {
    const job = this.get(id);
    if (!["leased", "running"].includes(job.state) || job.leaseOwner !== owner) {
      throw new JobStateError("Only the active lease owner can checkpoint a job.");
    }
    this.database.db
      .prepare("UPDATE jobs SET checkpoint_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(checkpoint), nowIso(), id);
    return this.get(id);
  }

  succeed(id: string, owner: string, result: Record<string, unknown>, costCents = 0): JobRecord {
    return this.finish(id, owner, "succeeded", result, null, costCents);
  }

  fail(id: string, owner: string, error: string, retryable = false, costCents = 0): JobRecord {
    return this.database.transaction(() => {
      const job = this.get(id);
      if (!["leased", "running"].includes(job.state) || job.leaseOwner !== owner) {
        throw new JobStateError("Only the active lease owner can fail a job.");
      }
      const nextState: JobState = retryable && job.attempts < job.maxAttempts ? "queued" : "failed";
      const timestamp = nowIso();
      this.database.db
        .prepare(
          `UPDATE jobs SET state = ?, error = ?, cost_cents = cost_cents + ?, lease_owner = NULL,
             lease_expires_at = NULL, updated_at = ? WHERE id = ?`
        )
        .run(nextState, error, costCents, timestamp, id);
      return this.get(id);
    });
  }

  markUnknown(id: string, owner: string, reason: string): JobRecord {
    const job = this.get(id);
    if (!["leased", "running"].includes(job.state) || job.leaseOwner !== owner) {
      throw new JobStateError("Only the active lease owner can mark a job unknown.");
    }
    const timestamp = nowIso();
    this.database.db
      .prepare(
        "UPDATE jobs SET state = 'unknown_outcome', error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?"
      )
      .run(reason, timestamp, id);
    return this.get(id);
  }

  cancel(id: string, owner?: string): JobRecord {
    const job = this.get(id);
    if (!["queued", "leased", "running"].includes(job.state)) {
      throw new JobStateError(`Cannot cancel a job in state ${job.state}.`);
    }
    if (owner && job.leaseOwner && job.leaseOwner !== owner) throw new JobStateError("Lease owner mismatch.");
    this.database.db
      .prepare(
        "UPDATE jobs SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?"
      )
      .run(nowIso(), id);
    return this.get(id);
  }

  recoverExpired(now = new Date()): JobRecord[] {
    return this.database.transaction(() => {
      const rows = this.database.db
        .prepare(
          "SELECT * FROM jobs WHERE state IN ('leased','running') AND lease_expires_at IS NOT NULL AND lease_expires_at < ?"
        )
        .all(now.toISOString()) as JobRow[];
      const recovered: JobRecord[] = [];
      for (const row of rows) {
        this.database.db
          .prepare(
            "UPDATE jobs SET state = 'unknown_outcome', error = 'Lease expired; outcome requires reconciliation.', lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?"
          )
          .run(now.toISOString(), row.id);
        recovered.push(this.get(row.id));
      }
      return recovered;
    });
  }

  private finish(
    id: string,
    owner: string,
    state: Extract<JobState, "succeeded">,
    result: Record<string, unknown>,
    error: string | null,
    costCents: number
  ): JobRecord {
    return this.database.transaction(() => {
      const job = this.get(id);
      if (!["leased", "running"].includes(job.state) || job.leaseOwner !== owner) {
        throw new JobStateError("Only the active lease owner can finish a job.");
      }
      this.database.db
        .prepare(
          `UPDATE jobs SET state = ?, result_json = ?, error = ?, cost_cents = cost_cents + ?,
             lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?`
        )
        .run(state, JSON.stringify(result), error, costCents, nowIso(), id);
      return this.get(id);
    });
  }
}
