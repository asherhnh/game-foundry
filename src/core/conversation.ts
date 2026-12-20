import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { GraphService } from "./graph.js";

export type ConversationRole = "user" | "assistant" | "system";

export type ConversationMessage = {
  id: string;
  seq: number;
  conversationId: string;
  projectId: string;
  role: ConversationRole;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type ConversationSummary = {
  id: string;
  projectId: string;
  workspacePath: string;
  title: string;
  status: "active" | "archived";
  summary: string;
  memory: Record<string, unknown>;
  provider: string;
  kind: "director" | "agent" | "board";
  lastRoom: string;
  pinnedRefs: Array<{ type: string; id: string }>;
  messageCount: number;
  lastMessage: string;
  createdAt: string;
  updatedAt: string;
};

export type ConversationRecord = ConversationSummary & {
  messages: ConversationMessage[];
};

export type DirectorConversationContext = {
  id: string;
  projectId: string;
  workspacePath: string;
  title: string;
  summary: string;
  memory: Record<string, unknown>;
  messages: Array<{ role: "user" | "assistant"; content: string; createdAt: string }>;
};

type ConversationRow = {
  id: string;
  project_id: string;
  workspace_path: string | null;
  title: string;
  status: "active" | "archived";
  summary: string;
  memory_json: string;
  provider: string;
  kind?: string;
  last_room?: string;
  pinned_refs_json?: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
  last_message?: string | null;
};

type MessageRow = {
  seq: number;
  id: string;
  conversation_id: string;
  project_id: string;
  role: ConversationRole;
  content: string;
  metadata_json: string;
  created_at: string;
};

function mapMessage(row: MessageRow): ConversationMessage {
  return {
    id: row.id,
    seq: Number(row.seq),
    conversationId: row.conversation_id,
    projectId: row.project_id,
    role: row.role,
    content: row.content,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: row.created_at
  };
}

export class ConversationService {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly graph: GraphService
  ) {}

  workspaceFor(projectId: string): string {
    const project = this.graph.getProject(projectId);
    return (
      project.workspacePath ??
      path.join(process.cwd(), ".foundry", "fallback-workspaces", projectId)
    );
  }

  private mapConversation(row: ConversationRow): ConversationSummary {
    return {
      id: row.id,
      projectId: row.project_id,
      workspacePath: row.workspace_path ?? this.workspaceFor(row.project_id),
      title: row.title,
      status: row.status,
      summary: row.summary,
      memory: parseJson<Record<string, unknown>>(row.memory_json, {}),
      provider: row.provider,
      kind: row.kind === "board" ? "board" : row.kind === "agent" ? "agent" : "director",
      lastRoom: row.last_room || "studio",
      pinnedRefs: parseJson<Array<{ type: string; id: string }>>(row.pinned_refs_json, []),
      messageCount: Number(row.message_count ?? 0),
      lastMessage: row.last_message ?? "",
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private row(projectId: string, conversationId: string): ConversationRow {
    const row = this.database.db
      .prepare("SELECT * FROM conversations WHERE id = ? AND project_id = ?")
      .get(conversationId, projectId) as ConversationRow | undefined;
    if (!row) throw new Error("会话不存在，或不属于当前项目工作空间。");
    return row;
  }

  private messages(projectId: string, conversationId: string): ConversationMessage[] {
    const rows = this.database.db
      .prepare(
        "SELECT * FROM conversation_messages WHERE conversation_id = ? AND project_id = ? ORDER BY seq ASC"
      )
      .all(conversationId, projectId) as MessageRow[];
    return rows.map(mapMessage);
  }

  list(projectId: string, includeArchived = false): ConversationSummary[] {
    const rows = this.database.db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM conversation_messages m
             WHERE m.conversation_id = c.id AND m.project_id = c.project_id) AS message_count,
           (SELECT m.content FROM conversation_messages m
             WHERE m.conversation_id = c.id AND m.project_id = c.project_id
             ORDER BY m.seq DESC LIMIT 1) AS last_message
         FROM conversations c
         WHERE c.project_id = ? ${includeArchived ? "" : "AND c.status = 'active'"}
         ORDER BY (c.status = 'active') DESC, c.updated_at DESC`
      )
      .all(projectId) as ConversationRow[];
    return rows.map((row) => this.mapConversation(row));
  }

  create(projectId: string, input: { title?: string; id?: string; kind?: "director" | "agent" | "board"; lastRoom?: string } = {}): ConversationRecord {
    const workspacePath = this.workspaceFor(projectId);
    const timestamp = nowIso();
    const id =
      input.id && /^[A-Za-z0-9_-]{1,80}$/.test(input.id)
        ? input.id
        : `conv_${randomUUID().slice(0, 10)}`;
    if (input.id) {
      const existing = this.database.db
        .prepare("SELECT project_id FROM conversations WHERE id = ?")
        .get(id) as { project_id: string } | undefined;
      if (existing) {
        if (existing.project_id !== projectId) {
          throw new Error("会话 ID 已被其他项目占用。");
        }
        return this.get(projectId, id);
      }
    }
    const title = input.title?.trim().slice(0, 120) || "新会话";
    this.database.db
      .prepare(
        `INSERT INTO conversations(id,project_id,workspace_path,title,status,summary,memory_json,provider,kind,last_room,created_at,updated_at)
         VALUES (?,?,?,?, 'active', '', '{}', '', ?, ?, ?, ?)`
      )
      .run(id, projectId, workspacePath, title, input.kind ?? "agent", input.lastRoom ?? "studio", timestamp, timestamp);
    this.syncWorkspaceMemory(projectId);
    return this.get(projectId, id);
  }

  get(projectId: string, conversationId: string): ConversationRecord {
    const row = this.row(projectId, conversationId);
    const messages = this.messages(projectId, conversationId);
    return {
      ...this.mapConversation({
        ...row,
        message_count: messages.length,
        last_message: messages[messages.length - 1]?.content ?? ""
      }),
      messages
    };
  }

  rename(projectId: string, conversationId: string, title: string): ConversationRecord {
    const normalized = title.trim().slice(0, 120);
    if (!normalized) throw new Error("会话标题不能为空。");
    this.row(projectId, conversationId);
    this.database.db
      .prepare("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND project_id = ?")
      .run(normalized, nowIso(), conversationId, projectId);
    this.syncWorkspaceMemory(projectId);
    return this.get(projectId, conversationId);
  }

  archive(projectId: string, conversationId: string): ConversationRecord {
    this.row(projectId, conversationId);
    this.database.db
      .prepare(
        "UPDATE conversations SET status = 'archived', updated_at = ? WHERE id = ? AND project_id = ?"
      )
      .run(nowIso(), conversationId, projectId);
    this.syncWorkspaceMemory(projectId);
    return this.get(projectId, conversationId);
  }

  restore(projectId: string, conversationId: string): ConversationRecord {
    this.row(projectId, conversationId);
    this.database.db
      .prepare(
        "UPDATE conversations SET status = 'active', updated_at = ? WHERE id = ? AND project_id = ?"
      )
      .run(nowIso(), conversationId, projectId);
    this.syncWorkspaceMemory(projectId);
    return this.get(projectId, conversationId);
  }

  delete(projectId: string, conversationId: string): { deleted: true; id: string } {
    const row = this.row(projectId, conversationId);
    this.database.db
      .prepare("DELETE FROM conversations WHERE id = ? AND project_id = ?")
      .run(conversationId, projectId);
    const workspace = this.workspaceFor(projectId);
    const memoryFile = path.join(workspace, ".foundry", "memory", "conversations", `${row.id}.json`);
    if (existsSync(memoryFile)) rmSync(memoryFile, { force: true });
    this.syncWorkspaceMemory(projectId);
    return { deleted: true, id: conversationId };
  }

  appendMessage(
    projectId: string,
    conversationId: string,
    input: {
      id?: string;
      role: ConversationRole;
      content: string;
      metadata?: Record<string, unknown>;
      provider?: string;
    }
  ): { conversation: ConversationRecord; message: ConversationMessage; reused: boolean } {
    const conversationRow = this.row(projectId, conversationId);
    if (conversationRow.status === "archived") {
      throw new Error("已归档会话只读；恢复后才能继续发送消息。");
    }
    const content = input.content.trim();
    if (!content) throw new Error("消息内容不能为空。");
    if (content.length > 200_000) throw new Error("单条消息过长。");
    if (input.id) {
      const existing = this.database.db
        .prepare(
          "SELECT * FROM conversation_messages WHERE id = ? AND project_id = ? AND conversation_id = ?"
        )
        .get(input.id, projectId, conversationId) as MessageRow | undefined;
      if (existing) {
        return {
          conversation: this.get(projectId, conversationId),
          message: mapMessage(existing),
          reused: true
        };
      }
    }
    const timestamp = nowIso();
    const id = input.id ?? `msg_${randomUUID().slice(0, 12)}`;
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO conversation_messages(id,conversation_id,project_id,role,content,metadata_json,created_at)
           VALUES (?,?,?,?,?,?,?)`
        )
        .run(
          id,
          conversationId,
          projectId,
          input.role,
          content,
          JSON.stringify(input.metadata ?? {}),
          timestamp
        );
      const row = this.row(projectId, conversationId);
      const title =
        row.title === "新会话" && input.role === "user"
          ? content.split(/\r?\n/)[0].replace(/\s+/g, " ").trim().slice(0, 42) || "新会话"
          : row.title;
      this.database.db
        .prepare(
          `UPDATE conversations
             SET title = ?, provider = CASE WHEN ? <> '' THEN ? ELSE provider END, updated_at = ?
           WHERE id = ? AND project_id = ?`
        )
        .run(title, input.provider ?? "", input.provider ?? "", timestamp, conversationId, projectId);
    });
    this.syncWorkspaceMemory(projectId);
    const message = mapMessage(
      this.database.db
        .prepare("SELECT * FROM conversation_messages WHERE id = ? AND project_id = ?")
        .get(id, projectId) as MessageRow
    );
    return { conversation: this.get(projectId, conversationId), message, reused: false };
  }

  contextForDirector(projectId: string, conversationId: string): DirectorConversationContext {
    const conversation = this.get(projectId, conversationId);
    const workspacePath = this.workspaceFor(projectId);
    return {
      id: conversation.id,
      projectId,
      workspacePath,
      title: conversation.title,
      summary: conversation.summary,
      memory: conversation.memory,
      messages: conversation.messages
        .filter(
          (message): message is ConversationMessage & { role: "user" | "assistant" } =>
            message.role === "user" || message.role === "assistant"
        )
        .slice(-24)
        .map((message) => {
          const metadata = message.metadata;
          const proposal = metadata.proposal && typeof metadata.proposal === "object"
            ? (metadata.proposal as { reply?: unknown })
            : null;
          return {
            role: message.role,
            content:
              message.role === "assistant" && typeof proposal?.reply === "string"
                ? proposal.reply
                : message.content,
            createdAt: message.createdAt
          };
        })
    };
  }

  syncWorkspaceMemory(projectId: string): string {
    const workspacePath = this.workspaceFor(projectId);
    const timestamp = nowIso();
    this.database.db
      .prepare("UPDATE conversations SET workspace_path = ? WHERE project_id = ?")
      .run(workspacePath, projectId);
    const memoryRoot = path.join(workspacePath, ".foundry", "memory");
    const conversationDir = path.join(memoryRoot, "conversations");
    mkdirSync(conversationDir, { recursive: true });
    const conversations = this.list(projectId, true).map((item) => this.get(projectId, item.id));
    const projectSnapshot = {
      schemaVersion: 1,
      projectId,
      workspacePath,
      updatedAt: timestamp,
      isolation: "project-workspace-only",
      conversations: conversations.map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        status: conversation.status,
        summary: conversation.summary,
        memory: conversation.memory,
        updatedAt: conversation.updatedAt,
        messages: conversation.messages.slice(-40).map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt
        }))
      }))
    };
    const projectFile = path.join(memoryRoot, "project-context.json");
    writeFileSync(projectFile, `${JSON.stringify(projectSnapshot, null, 2)}\n`, "utf8");
    for (const conversation of conversations) {
      writeFileSync(
        path.join(conversationDir, `${conversation.id}.json`),
        `${JSON.stringify(
          {
            schemaVersion: 1,
            projectId,
            workspacePath,
            conversation: {
              id: conversation.id,
              title: conversation.title,
              status: conversation.status,
              summary: conversation.summary,
              memory: conversation.memory,
              updatedAt: conversation.updatedAt,
              messages: conversation.messages
            }
          },
          null,
          2
        )}\n`,
        "utf8"
      );
    }
    return projectFile;
  }

  readWorkspaceMemory(projectId: string): Record<string, unknown> {
    const filePath = path.join(this.workspaceFor(projectId), ".foundry", "memory", "project-context.json");
    if (!existsSync(filePath)) this.syncWorkspaceMemory(projectId);
    return parseJson<Record<string, unknown>>(readFileSync(filePath, "utf8"), {});
  }
}
