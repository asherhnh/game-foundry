import { randomUUID } from "node:crypto";
import { FoundryDatabase, nowIso, parseJson } from "../core/database.js";

export type OutboxState = "pending" | "confirmed" | "unknown_outcome" | "failed";
export type OutboxRecord = {
  operationId: string;
  projectId: string;
  kind: string;
  intent: Record<string, unknown>;
  state: OutboxState;
  result: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
};

type Row = {
  operation_id: string;
  project_id: string;
  kind: string;
  intent_json: string;
  state: OutboxState;
  result_json: string | null;
  created_at: string;
  updated_at: string;
};

function mapRow(row: Row): OutboxRecord {
  return {
    operationId: row.operation_id,
    projectId: row.project_id,
    kind: row.kind,
    intent: parseJson(row.intent_json, {}),
    state: row.state,
    result: row.result_json ? parseJson(row.result_json, {}) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export class Outbox {
  constructor(private readonly database: FoundryDatabase) {}

  begin(input: { projectId: string; kind: string; intent: Record<string, unknown>; operationId?: string }): OutboxRecord {
    const operationId = input.operationId ?? `op_${randomUUID().slice(0, 10)}`;
    const existing = this.getOrNull(operationId);
    if (existing) return existing;
    const timestamp = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO outbox(operation_id,project_id,kind,intent_json,state,created_at,updated_at)
         VALUES (?,?,?,?, 'pending', ?, ?)`
      )
      .run(operationId, input.projectId, input.kind, JSON.stringify(input.intent), timestamp, timestamp);
    return this.get(operationId);
  }

  confirm(operationId: string, result: Record<string, unknown>): OutboxRecord {
    this.database.db
      .prepare("UPDATE outbox SET state = 'confirmed', result_json = ?, updated_at = ? WHERE operation_id = ?")
      .run(JSON.stringify(result), nowIso(), operationId);
    return this.getOrNull(operationId) as OutboxRecord;
  }

  markUnknown(operationId: string, result: Record<string, unknown>): OutboxRecord {
    this.database.db
      .prepare("UPDATE outbox SET state = 'unknown_outcome', result_json = ?, updated_at = ? WHERE operation_id = ?")
      .run(JSON.stringify(result), nowIso(), operationId);
    return this.getOrNull(operationId) as OutboxRecord;
  }

  reconcileStartup(): OutboxRecord[] {
    const timestamp = nowIso();
    const pending = this.database.db
      .prepare("SELECT * FROM outbox WHERE state = 'pending'")
      .all() as Row[];
    for (const row of pending) {
      this.database.db
        .prepare("UPDATE outbox SET state = 'unknown_outcome', updated_at = ? WHERE operation_id = ?")
        .run(timestamp, row.operation_id);
    }
    return pending.map((row) => this.get(row.operation_id));
  }

  get(operationId: string): OutboxRecord {
    const record = this.getOrNull(operationId);
    if (!record) throw new Error(`Unknown outbox operation: ${operationId}`);
    return record;
  }

  list(): OutboxRecord[] {
    const rows = this.database.db.prepare("SELECT * FROM outbox ORDER BY created_at DESC").all() as Row[];
    return rows.map(mapRow);
  }

  private getOrNull(operationId: string): OutboxRecord | null {
    const row = this.database.db.prepare("SELECT * FROM outbox WHERE operation_id = ?").get(operationId) as Row | undefined;
    return row ? mapRow(row) : null;
  }
}
