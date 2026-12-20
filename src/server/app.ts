import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { FoundryRuntime } from "../core/foundry.js";
import { GraphService, GraphValidationError, RevisionConflictError } from "../core/graph.js";
import { analyzeDesign } from "../core/rules.js";
import { analyzeSimulation } from "../core/simulation.js";
import { stableHash } from "../core/evidence.js";
import { createDirectory, listDirectory } from "../core/directory-browser.js";
import type { AgentAnchor, AgentRole, AgentRoom } from "../core/agent-context.js";
import {
  SYSTEM_MODEL_VERSION,
  SystemModelSchema,
  runSystemSimulation,
  systemModelFingerprint,
  validateSystemModel
} from "../core/system-model.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer"
  });
  response.end(body);
}

async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new Error("Request body exceeds 1 MB.");
    chunks.push(buffer);
  }
  if (!chunks.length) return {} as T;
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.split(":")[0].toLowerCase();
  return host === "127.0.0.1" || host === "localhost";
}

function allowedOrigin(origin: string | undefined, hostHeader?: string): boolean {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") return false;
    if (["4317", "4173"].includes(url.port)) return true;
    if (!hostHeader) return false;
    const host = new URL(`http://${hostHeader}`);
    return (host.hostname === "127.0.0.1" || host.hostname === "localhost") && host.port === url.port;
  } catch {
    return false;
  }
}

export function createFoundryServer(
  runtime: FoundryRuntime,
  token = randomBytes(32).toString("base64url"),
  playerTicketTtlMs = 15 * 60 * 1000,
  onBrowserClosed?: () => void
) {
  const webRoot = path.join(runtime.rootDir, "dist", "web");
  const workbenchClients = new Map<string, { lastSeen: number; closed: boolean }>();
  let browserEverConnected = false;
  const playerTickets = new Map<
    string,
    {
      projectId: string;
      trialId: string;
      expiresAt: number;
      status: "issued" | "launched" | "retired";
    }
  >();

  const server = createServer(async (request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    if (!isLoopbackHost(request.headers.host)) {
      sendJson(response, 403, { error: "Host is not loopback." });
      return;
    }
    if (!allowedOrigin(request.headers.origin, request.headers.host)) {
      sendJson(response, 403, { error: "Origin is not allowed." });
      return;
    }
    response.setHeader(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );

    try {
      if (requestUrl.pathname.startsWith("/api/")) {
        if (requestUrl.pathname === "/api/player/next" || requestUrl.pathname === "/api/player/launch") {
          const playerToken = request.headers["x-foundry-player-token"];
          const ticket = typeof playerToken === "string" ? playerTickets.get(playerToken) : undefined;
          if (!ticket || ticket.expiresAt <= Date.now()) {
            if (typeof playerToken === "string") playerTickets.delete(playerToken);
            sendJson(response, 401, { error: "Missing, expired or invalid player ticket." });
            return;
          }
          await handlePlayerApi(runtime, request, response, requestUrl, ticket);
          return;
        }
        if (request.headers["x-foundry-token"] !== token) {
          sendJson(response, 401, { error: "Missing or invalid local session token." });
          return;
        }
        if (requestUrl.pathname === "/api/workbench/heartbeat" && request.method === "POST") {
          const body = await readJson<{ clientId?: string }>(request);
          if (!body.clientId) throw new Error("clientId is required.");
          workbenchClients.set(body.clientId, { lastSeen: Date.now(), closed: false });
          browserEverConnected = true;
          sendJson(response, 200, { ok: true, autoClose: Boolean(onBrowserClosed) });
          return;
        }
        if (requestUrl.pathname === "/api/workbench/closed" && request.method === "POST") {
          const body = await readJson<{ clientId?: string }>(request);
          if (!body.clientId) throw new Error("clientId is required.");
          const client = workbenchClients.get(body.clientId);
          if (client) client.closed = true;
          sendJson(response, 200, { ok: true });
          return;
        }
        if (requestUrl.pathname === "/api/player/tickets" && request.method === "POST") {
          const body = await readJson<{ projectId?: string }>(request);
          const playerProject = body.projectId ?? runtime.demoProjectId;
          runtime.graph.getProject(playerProject);
          const playerTicket = randomBytes(32).toString("base64url");
          const expiresAt = Date.now() + playerTicketTtlMs;
          const nextTrial = runtime.tournaments.playerNext(playerProject);
          if (nextTrial.done || nextTrial.status !== "ready") {
            throw new Error("No ready player trial is available for a new ticket.");
          }
          playerTickets.set(playerTicket, {
            projectId: playerProject,
            trialId: nextTrial.trialId,
            expiresAt,
            status: "issued"
          });
          sendJson(response, 200, {
            ticket: playerTicket,
            projectId: playerProject,
            expiresAt: new Date(expiresAt).toISOString()
          });
          return;
        }
        await handleApi(runtime, request, response, requestUrl);
        return;
      }

      serveStatic(webRoot, requestUrl.pathname, response, requestUrl, token);
    } catch (error) {
      if (error instanceof RevisionConflictError) {
        sendJson(response, 409, { error: error.message, code: "REVISION_CONFLICT", expected: error.expected, actual: error.actual });
      } else if (error instanceof GraphValidationError) {
        sendJson(response, 422, { error: error.message, code: "GRAPH_VALIDATION", findings: error.findings });
      } else {
        sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }
  });
  const monitor = onBrowserClosed
    ? setInterval(() => {
        const now = Date.now();
        for (const [id, client] of workbenchClients) {
          if (now - client.lastSeen > 60_000) workbenchClients.delete(id);
        }
        if (!browserEverConnected) return;
        const active = [...workbenchClients.values()].some(
          (client) => !client.closed && now - client.lastSeen < 20_000
        );
        if (!active && server.listening) onBrowserClosed();
      }, 2500)
    : null;
  monitor?.unref();
  server.once("close", () => {
    if (monitor) clearInterval(monitor);
  });

  return { server, token };
}

async function handlePlayerApi(
  runtime: FoundryRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ticket: { projectId: string; trialId: string; expiresAt: number; status: "issued" | "launched" | "retired" }
): Promise<void> {
  if (url.pathname === "/api/player/next" && request.method === "GET") {
    const requestedProject = url.searchParams.get("projectId");
    if (requestedProject && requestedProject !== ticket.projectId) {
      sendJson(response, 403, { error: "Player ticket is scoped to another project." });
      return;
    }
    if (ticket.status === "retired") {
      sendJson(response, 200, { done: true });
      return;
    }
    const next = runtime.tournaments.playerNext(ticket.projectId);
    if (next.done || next.trialId !== ticket.trialId) {
      ticket.status = "retired";
      sendJson(response, 200, { done: true });
      return;
    }
    if (ticket.status === "issued" && next.status !== "ready") {
      ticket.status = "retired";
      sendJson(response, 200, { done: true });
      return;
    }
    if (ticket.status === "launched" && next.status !== "in_progress") {
      ticket.status = "retired";
      sendJson(response, 200, { done: true });
      return;
    }
    sendJson(response, 200, next);
    return;
  }
  if (url.pathname === "/api/player/launch" && request.method === "POST") {
    const body = await readJson<{ trialId?: string; projectId?: string }>(request);
    if (!body.trialId || !body.projectId) throw new Error("trialId and projectId are required.");
    if (body.projectId !== ticket.projectId) {
      sendJson(response, 403, { error: "Player ticket is scoped to another project." });
      return;
    }
    if (ticket.status !== "issued") {
      sendJson(response, 409, { error: "This one-time player ticket has already been used or retired." });
      return;
    }
    if (body.trialId !== ticket.trialId) {
      sendJson(response, 403, { error: "Player ticket is bound to another trial." });
      return;
    }
    const launched = runtime.tournaments.playerLaunch(body.trialId, ticket.projectId);
    ticket.status = "launched";
    sendJson(response, 200, launched);
    return;
  }
  sendJson(response, 404, { error: "Unknown player API route." });
}

async function handleApi(
  runtime: FoundryRuntime,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL
): Promise<void> {
  const projectId = url.searchParams.get("projectId") ?? runtime.demoProjectId;
  const projectListPayload = (project?: ReturnType<GraphService["getProject"]>) => ({
    ...(project ? { project } : {}),
    projects: runtime.graph.listProjects(true),
    activeProjectId: runtime.graph.getActiveProjectId()
  });
  if (url.pathname === "/api/projects" && request.method === "GET") {
    sendJson(response, 200, projectListPayload());
    return;
  }
  if (url.pathname === "/api/projects" && request.method === "POST") {
    const body = await readJson<{
      name?: string;
      description?: string;
      templateId?: string | null;
      workspacePath?: string;
    }>(request);
    if (!body.name?.trim()) throw new Error("项目名称不能为空。");
    let project: ReturnType<GraphService["getProject"]>;
    if (body.templateId && body.templateId !== "blank") {
      const template = runtime.graph.getProject(body.templateId);
      if (!template.isSample) throw new Error("只能从系统示例模板创建项目。");
      project = runtime.graph.cloneProject(
        template.id,
        body.name,
        body.description ?? "",
        body.workspacePath
      );
    } else {
      project = runtime.graph.createProject(body.name, undefined, {
        description: body.description ?? "",
        isSample: false,
        workspacePath: body.workspacePath
      });
    }
    runtime.graph.setActiveProjectId(project.id);
    sendJson(response, 200, projectListPayload(project));
    return;
  }
  const projectRoute = /^\/api\/projects\/([^/]+)$/.exec(url.pathname);
  if (projectRoute && request.method === "PATCH") {
    const body = await readJson<{ name?: string; description?: string }>(request);
    if (typeof body.name !== "string" && typeof body.description !== "string") throw new Error("项目名称不能为空。");
    const project = runtime.graph.updateProjectMeta(decodeURIComponent(projectRoute[1]), {
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.description === "string" ? { description: body.description } : {})
    });
    sendJson(response, 200, projectListPayload(project));
    return;
  }
  if (projectRoute && request.method === "DELETE") {
    const body = await readJson<{ confirmName?: string }>(request);
    if (!body.confirmName) throw new Error("永久删除需要输入准确项目名确认。");
    runtime.graph.deleteProject(decodeURIComponent(projectRoute[1]), body.confirmName);
    sendJson(response, 200, projectListPayload());
    return;
  }
  const projectActionRoute =
    /^\/api\/projects\/([^/]+)\/(active|archive|restore|workspace|open-folder)$/.exec(url.pathname);
  if (projectActionRoute && request.method === "POST") {
    const target = decodeURIComponent(projectActionRoute[1]);
    const action = projectActionRoute[2];
    if (action === "active") {
      const project = runtime.graph.setActiveProjectId(target);
      sendJson(response, 200, projectListPayload(project));
      return;
    }
    if (action === "workspace") {
      const body = await readJson<{ workspacePath?: string }>(request);
      if (!body.workspacePath) throw new Error("workspacePath is required.");
      const project = runtime.graph.updateProjectWorkspace(target, body.workspacePath);
      runtime.conversations.syncWorkspaceMemory(target);
      sendJson(response, 200, projectListPayload(project));
      return;
    }
    if (action === "open-folder") {
      const project = runtime.graph.getProject(target);
      if (!project.workspacePath) throw new Error("该项目尚未配置工作目录。");
      spawn("explorer.exe", [project.workspacePath], {
        detached: true,
        stdio: "ignore",
        windowsHide: false
      }).unref();
      sendJson(response, 200, { ok: true, workspacePath: project.workspacePath });
      return;
    }
    const project = action === "archive"
      ? runtime.graph.archiveProject(target)
      : runtime.graph.restoreProject(target);
    sendJson(response, 200, projectListPayload(project));
    return;
  }
  if (url.pathname === "/api/system/directories/list" && request.method === "POST") {
    const body = await readJson<{ path?: string; strict?: boolean }>(request);
    sendJson(response, 200, { listing: listDirectory({ path: body.path, strict: body.strict === true }) });
    return;
  }
  if (url.pathname === "/api/system/directories/create" && request.method === "POST") {
    const body = await readJson<{ parent?: string; name?: string }>(request);
    sendJson(response, 200, { listing: createDirectory({ parent: body.parent, name: body.name }) });
    return;
  }
  if (url.pathname === "/api/agent/threads" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, {
      threads: runtime.agents.listThreads(targetProject, url.searchParams.get("includeArchived") === "1"),
      provider: runtime.agents.providerInfo(),
      pending: runtime.agents.getPendingDecisions(targetProject)
    });
    return;
  }
  if (url.pathname === "/api/agent/threads" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; title?: string; kind?: "director" | "agent" | "board"; lastRoom?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { thread: runtime.agents.createThread(targetProject, { title: body.title, kind: body.kind, lastRoom: body.lastRoom }) });
    return;
  }
  const agentTurnsRoute = /^\/api\/agent\/threads\/([^/]+)\/turns$/.exec(url.pathname);
  if (agentTurnsRoute && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      message?: string;
      clientMessageId?: string;
      room?: AgentRoom;
      role?: AgentRole;
      anchors?: AgentAnchor[];
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const threadId = decodeURIComponent(agentTurnsRoute[1]);
    const result = runtime.agents.startTurn(targetProject, threadId, {
      message: body.message ?? "",
      clientMessageId: body.clientMessageId ?? "",
      room: body.room,
      role: body.role,
      anchors: body.anchors
    });
    sendJson(response, 202, result);
    return;
  }
  const agentRunRoute = /^\/api\/agent\/runs\/([^/]+)$/.exec(url.pathname);
  if (agentRunRoute && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, { run: runtime.agents.getRun(targetProject, decodeURIComponent(agentRunRoute[1])) });
    return;
  }
  const agentThreadRoute = /^\/api\/agent\/threads\/([^/]+)$/.exec(url.pathname);
  if (agentThreadRoute) {
    const threadId = decodeURIComponent(agentThreadRoute[1]);
    if (request.method === "GET") {
      const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
      sendJson(response, 200, { thread: runtime.agents.getThread(targetProject, threadId) });
      return;
    }
    if (request.method === "PATCH") {
      const body = await readJson<{ projectId?: string; title?: string; status?: "active" | "archived" }>(request);
      const targetProject = body.projectId ?? runtime.demoProjectId;
      let thread;
      if (body.status === "archived") thread = runtime.agents.archiveThread(targetProject, threadId);
      else if (body.status === "active") thread = runtime.agents.restoreThread(targetProject, threadId);
      else if (typeof body.title === "string") thread = runtime.agents.renameThread(targetProject, threadId, body.title);
      else throw new Error("没有需要更新的线程字段。");
      sendJson(response, 200, { thread });
      return;
    }
    if (request.method === "DELETE") {
      const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
      sendJson(response, 200, runtime.agents.deleteThread(targetProject, threadId));
      return;
    }
  }
  if (url.pathname === "/api/agent/context-preview" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    const room = (url.searchParams.get("room") ?? "board") as AgentRoom;
    const role: AgentRole = url.searchParams.get("role") === "board_agent" ? "board_agent" : "project_agent";
    const anchorType = url.searchParams.get("anchorType");
    const anchorId = url.searchParams.get("anchorId");
    const context = await runtime.agents.contextPreview(targetProject, {
      room,
      role,
      anchors: anchorType && anchorId ? [{ type: anchorType as AgentAnchor["type"], id: anchorId }] : []
    });
    sendJson(response, 200, { context });
    return;
  }
  if (url.pathname === "/api/agent/actions" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, { actions: runtime.agents.listActions(targetProject), pending: runtime.agents.getPendingDecisions(targetProject) });
    return;
  }
  const agentActionRoute = /^\/api\/agent\/actions\/([^/]+)\/(confirm|reject)$/.exec(url.pathname);
  if (agentActionRoute && request.method === "POST") {
    const body = await readJson<{ projectId?: string; reason?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const actionId = decodeURIComponent(agentActionRoute[1]);
    const action = agentActionRoute[2] === "confirm"
      ? await runtime.agents.confirmAction(targetProject, actionId)
      : runtime.agents.rejectAction(targetProject, actionId, body.reason ?? "");
    sendJson(response, 200, {
      action,
      board: runtime.board.getState(targetProject),
      gates: runtime.evidence.gates(targetProject),
      pending: runtime.agents.getPendingDecisions(targetProject)
    });
    return;
  }
  if (url.pathname === "/api/board/state" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, { board: runtime.board.getState(targetProject), gates: runtime.evidence.gates(targetProject), pending: runtime.agents.getPendingDecisions(targetProject) });
    return;
  }
  if (url.pathname === "/api/board/mandate" && request.method === "PUT") {
    const body = await readJson<Record<string, unknown> & { projectId?: string; expectedVersion?: number | null }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const mandate = runtime.board.saveMandate(targetProject, body as Parameters<typeof runtime.board.saveMandate>[1], { expectedVersion: body.expectedVersion ?? null, approvedBy: "Human via Board Room" });
    sendJson(response, 200, { mandate, board: runtime.board.getState(targetProject) });
    return;
  }
  if (url.pathname === "/api/board/ledger/entries" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; hours?: number | null; cashCents?: number | null; aiCents?: number | null; note?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const position = runtime.board.confirmLedger(targetProject, { hours: body.hours, cashCents: body.cashCents, aiCents: body.aiCents, note: body.note });
    sendJson(response, 200, { ledger: position, board: runtime.board.getState(targetProject) });
    return;
  }
  if (url.pathname === "/api/board/reviews" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const result = await runtime.board.requestManualReview(targetProject);
    sendJson(response, 200, { ...result, board: result.state, pending: runtime.agents.getPendingDecisions(targetProject) });
    return;
  }
  const boardDecisionRoute = /^\/api\/board\/reviews\/([^/]+)\/decide$/.exec(url.pathname);
  if (boardDecisionRoute && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      optionId?: string;
      decision?: Parameters<typeof runtime.board.decideReview>[2]["decision"];
      approvedTranche?: Parameters<typeof runtime.board.decideReview>[2]["approvedTranche"];
      conditions?: string;
      overrideReason?: string;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const board = runtime.board.decideReview(
      targetProject,
      decodeURIComponent(boardDecisionRoute[1]),
      { optionId: body.optionId, decision: body.decision, approvedTranche: body.approvedTranche, conditions: body.conditions, overrideReason: body.overrideReason },
      "Human via Board Room"
    );
    sendJson(response, 200, { board, pending: runtime.agents.getPendingDecisions(targetProject) });
    return;
  }
  if (url.pathname === "/api/decisions" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, { decisions: runtime.agents.getPendingDecisions(targetProject), board: runtime.board.getState(targetProject) });
    return;
  }
  if (url.pathname === "/api/conversations" && request.method === "GET") {
    sendJson(response, 200, {
      projectId,
      workspacePath: runtime.conversations.workspaceFor(projectId),
      conversations: runtime.conversations.list(projectId, url.searchParams.get("includeArchived") === "1")
    });
    return;
  }
  if (url.pathname === "/api/conversations" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; id?: string; title?: string }>(request);
    const targetProject = body.projectId ?? projectId;
    sendJson(response, 200, {
      conversation: runtime.conversations.create(targetProject, { id: body.id, title: body.title })
    });
    return;
  }
  const conversationRoute = /^\/api\/conversations\/([^/]+)$/.exec(url.pathname);
  if (conversationRoute) {
    const conversationId = decodeURIComponent(conversationRoute[1]);
    if (request.method === "GET") {
      sendJson(response, 200, {
        conversation: runtime.conversations.get(projectId, conversationId),
        workspaceMemory: runtime.conversations.readWorkspaceMemory(projectId)
      });
      return;
    }
    if (request.method === "PATCH") {
      const body = await readJson<{ projectId?: string; title?: string; status?: "active" | "archived" }>(request);
      const targetProject = body.projectId ?? projectId;
      let conversation;
      if (body.status === "archived") {
        conversation = runtime.conversations.archive(targetProject, conversationId);
      } else if (body.status === "active") {
        conversation = runtime.conversations.restore(targetProject, conversationId);
      } else if (body.title !== undefined) {
        conversation = runtime.conversations.rename(targetProject, conversationId, body.title);
      } else {
        throw new Error("title 或 status 至少需要一项。");
      }
      sendJson(response, 200, { conversation });
      return;
    }
    if (request.method === "DELETE") {
      sendJson(response, 200, runtime.conversations.delete(projectId, conversationId));
      return;
    }
  }
  const conversationMessageRoute = /^\/api\/conversations\/([^/]+)\/messages$/.exec(url.pathname);
  if (conversationMessageRoute && request.method === "POST") {
    const conversationId = decodeURIComponent(conversationMessageRoute[1]);
    const body = await readJson<{
      projectId?: string;
      id?: string;
      role?: "user" | "assistant" | "system";
      content?: string;
      metadata?: Record<string, unknown>;
      provider?: string;
    }>(request);
    if (!body.role || !body.content?.trim()) throw new Error("role 与 content 必填。");
    if (!["user", "assistant", "system"].includes(body.role)) throw new Error("不支持的消息角色。");
    sendJson(
      response,
      200,
      runtime.conversations.appendMessage(body.projectId ?? projectId, conversationId, {
        id: body.id,
        role: body.role,
        content: body.content,
        metadata: body.metadata,
        provider: body.provider
      })
    );
    return;
  }
  const projectMemoryRoute = /^\/api\/projects\/([^/]+)\/memory$/.exec(url.pathname);
  if (projectMemoryRoute && request.method === "GET") {
    sendJson(response, 200, {
      memory: runtime.conversations.readWorkspaceMemory(decodeURIComponent(projectMemoryRoute[1]))
    });
    return;
  }
  if (url.pathname === "/api/settings/ai" && request.method === "GET") {
    sendJson(response, 200, { settings: runtime.aiSettings.publicSettings() });
    return;
  }
  if (url.pathname === "/api/settings/ai" && request.method === "PUT") {
    const body = await readJson<Parameters<typeof runtime.aiSettings.save>[0]>(request);
    sendJson(response, 200, { settings: runtime.aiSettings.save(body) });
    return;
  }
  const screenshotRoute = /^\/api\/labs\/sessions\/([^/]+)\/screenshots\/(start|result)$/.exec(url.pathname);
  if (screenshotRoute && request.method === "GET") {
    const screenshotPath = runtime.labs.screenshot(
      decodeURIComponent(screenshotRoute[1]),
      screenshotRoute[2] as "start" | "result"
    );
    if (!screenshotPath) {
      sendJson(response, 404, { error: "Screenshot is not available for this session." });
      return;
    }
    response.writeHead(200, {
      "content-type": "image/png",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(readFileSync(screenshotPath));
    return;
  }
  const storeMediaRoute = /^\/api\/beta\/media\/([^/]+)\/(screenshot|video)$/.exec(url.pathname);
  if (storeMediaRoute && request.method === "GET") {
    const projectId = decodeURIComponent(storeMediaRoute[1]);
    const kind = storeMediaRoute[2] as "screenshot" | "video";
    const mediaPath = runtime.beta.storeMediaFile(projectId, kind);
    if (!mediaPath) {
      sendJson(response, 404, { error: "Store media candidate is not available for the current Alpha build." });
      return;
    }
    response.writeHead(200, {
      "content-type": kind === "screenshot" ? "image/png" : "video/x-msvideo",
      "content-disposition": kind === "video" ? 'inline; filename="recording.avi"' : 'inline; filename="screenshot.png"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(readFileSync(mediaPath));
    return;
  }
  const assetFileRoute = /^\/api\/assets\/([^/]+)\/([^/]+)\/cleaned$/.exec(url.pathname);
  if (assetFileRoute && request.method === "GET") {
    const projectId = decodeURIComponent(assetFileRoute[1]);
    const candidateId = decodeURIComponent(assetFileRoute[2]);
    const filePath = runtime.assets.cleanedFile(projectId, candidateId);
    const candidate = runtime.assets.list(projectId).find((item) => item.id === candidateId);
    if (!filePath || !candidate) {
      sendJson(response, 404, { error: "Cleaned asset candidate is not available." });
      return;
    }
    response.writeHead(200, {
      "content-type": candidate.kind === "image" ? "image/png" : "audio/wav",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(readFileSync(filePath));
    return;
  }
  if (url.pathname === "/api/state" && request.method === "GET") {
    if (runtime.graph.getProject(projectId).archivedAt) {
      throw new Error("该项目已归档，请先在项目中心恢复后再打开。");
    }
    const state = runtime.graph.getState(projectId);
    const findings = runtime.evidence.gates(projectId);
    const evidence = runtime.evidence.list(projectId);
    const mainFreshness = runtime.evidence.freshness(projectId);
    const fresh = new Map(mainFreshness.map((item) => [item.id, item.fresh]));
    const designHealth = analyzeDesign(state.nodes, state.edges, mainFreshness);
    const simulation = analyzeSimulation(state);
    const scenarios = runtime.iterations.listScenarios(projectId).map((scenario) => ({
      ...scenario,
      labStrategy: runtime.labs.strategyForState(scenario.state)
    }));
    const freshScenarioEvidence = new Set(
      scenarios.flatMap((scenario) => scenario.gates.flatMap((gate) => gate.evidenceIds))
    );
    sendJson(response, 200, {
      project: state.project,
      projects: runtime.graph.listProjects(),
      nodes: state.nodes,
      edges: state.edges,
      gates: findings,
      evidence: evidence.map((item) => ({
        ...item,
        fresh: item.scenarioId ? freshScenarioEvidence.has(item.id) : fresh.get(item.id) ?? false
      })),
      jobs: runtime.jobs.list(projectId),
      grants: runtime.grants.list(projectId),
      audit: runtime.graph.getAudit(projectId, 30),
      revisions: runtime.graph.listRevisions(projectId, 20),
      rollback: runtime.graph.rollbackTarget(projectId),
      sketches: runtime.iterations.listSketches(projectId),
      scenarios,
      experiments: runtime.experiments.list(projectId),
      labs: runtime.labs.descriptors(state),
      labSessions: runtime.labs.listSessions(projectId),
      tournaments: runtime.tournaments.list(projectId),
      designHealth,
      simulation,
      doctor: { godot: runtime.godot.doctor(), itch: runtime.itch.doctor() },
      aiSettings: runtime.aiSettings.publicSettings(),
      board: runtime.board.getState(projectId),
      agentProvider: runtime.agents.providerInfo(),
      research: runtime.research.stateFor(projectId),
      slice: runtime.slices.stateFor(projectId),
      production: runtime.production.stateFor(projectId),
      beta: runtime.beta.stateFor(projectId),
      release: runtime.release.stateFor(projectId),
      online: runtime.online.stateFor(projectId),
      assets: runtime.assets.list(projectId),
      assetProvider: runtime.assetProvider.doctor()
    });
    return;
  }

  if (url.pathname === "/api/doctor" && request.method === "GET") {
    sendJson(response, 200, { godot: runtime.godot.doctor(), itch: runtime.itch.doctor() });
    return;
  }

  if (url.pathname === "/api/player/next" && request.method === "GET") {
    const targetProject = url.searchParams.get("projectId") ?? runtime.demoProjectId;
    sendJson(response, 200, runtime.tournaments.playerNext(targetProject));
    return;
  }

  if (url.pathname === "/api/player/launch" && request.method === "POST") {
    const body = await readJson<{ trialId?: string; projectId?: string }>(request);
    if (!body.trialId || !body.projectId) throw new Error("trialId and projectId are required.");
    sendJson(response, 200, runtime.tournaments.playerLaunch(body.trialId, body.projectId));
    return;
  }

  if (url.pathname === "/api/slices/start" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.startG2(targetProject),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/contract" && request.method === "PUT") {
    const body = await readJson<{ projectId?: string; contract?: unknown }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.updateContract(targetProject, body.contract),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/freeze" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.freezeContract(targetProject),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/technical" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      checkType?: "platform_input" | "performance" | "save_state";
      status?: "passed" | "failed";
      summary?: string;
      metrics?: Record<string, unknown>;
    }>(request);
    if (!body.checkType || !body.status) throw new Error("checkType and status are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.recordTechnicalCheck(targetProject, {
        checkType: body.checkType,
        status: body.status,
        summary: body.summary ?? "",
        metrics: body.metrics
      }),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/hook" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      participant?: string;
      firstContact?: boolean;
      understand?: boolean;
      remembersMoment?: boolean;
      wantsContinue?: boolean;
      canDescribe?: boolean;
      quote?: string;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.recordHookObservation(targetProject, {
        participant: body.participant ?? "",
        firstContact: Boolean(body.firstContact),
        understand: Boolean(body.understand),
        remembersMoment: Boolean(body.remembersMoment),
        wantsContinue: Boolean(body.wantsContinue),
        canDescribe: Boolean(body.canDescribe),
        quote: body.quote ?? ""
      }),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/capacity" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; capacity?: unknown }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.saveCapacity(targetProject, body.capacity),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/quality/register" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; relativePath?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.registerQualitySample(targetProject, body.relativePath ?? ""),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/quality/approve" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; approved?: boolean; note?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.approveQuality(targetProject, Boolean(body.approved), body.note ?? ""),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/slices/advance" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      slice: runtime.slices.advanceToG3(targetProject),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/production/start-alpha" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      production: runtime.production.startAlpha(targetProject),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/production/work-orders" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; goal?: string; title?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const production = await runtime.production.runWorkOrder(targetProject, {
      goal: body.goal ?? "",
      title: body.title
    });
    sendJson(response, 200, {
      production,
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/production/work-orders/batch" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      goals?: Array<string | { goal?: string; title?: string }>;
      maxParallel?: number;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const inputs = Array.isArray(body.goals)
      ? body.goals.map((item) =>
          typeof item === "string" ? { goal: item } : { goal: item.goal ?? "", title: item.title }
        )
      : [];
    const production = await runtime.production.runWorkOrderBatch(targetProject, inputs, {
      maxParallel: body.maxParallel
    });
    sendJson(response, 200, {
      production,
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/production/freeze-alpha" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; note?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      production: runtime.production.freezeAlpha(targetProject, body.note ?? ""),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/beta/start" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.startBeta(targetProject), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/assets/scan" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { scan: runtime.assets.scanInbox(targetProject), assets: runtime.assets.list(targetProject) });
    return;
  }

  if (url.pathname === "/api/assets/generate" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; prompt?: string; kind?: "image" | "audio"; count?: number }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const generated = await runtime.assetProvider.generate(targetProject, {
      prompt: body.prompt ?? "",
      kind: body.kind ?? "image",
      count: Number(body.count ?? 1)
    });
    sendJson(response, 200, { generated, assets: runtime.assets.list(targetProject), provider: runtime.assetProvider.doctor() });
    return;
  }

  if (url.pathname === "/api/assets/decide" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      candidateId?: string;
      decision?: "accept" | "reject";
      role?: string;
      source?: string;
      license?: string;
      aiGenerated?: boolean;
      reason?: string;
    }>(request);
    if (!body.candidateId || !body.decision) throw new Error("candidateId and decision are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const candidate = runtime.assets.decide(
      targetProject,
      body.candidateId,
      body.decision === "accept"
        ? {
            decision: "accept",
            role: body.role ?? "",
            source: body.source ?? "",
            license: body.license ?? "",
            aiGenerated: body.aiGenerated as boolean
          }
        : { decision: "reject", reason: body.reason ?? "" }
    );
    sendJson(response, 200, { candidate, assets: runtime.assets.list(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/tests/result" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; testId?: string; status?: "not_run" | "passed" | "failed" | "not_applicable"; note?: string }>(request);
    if (!body.testId || !body.status) throw new Error("testId and status are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.updateTest(targetProject, body.testId, { status: body.status, note: body.note }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/tests/custom" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; title?: string; applicability?: "required" | "conditional" }>(request);
    if (!body.title?.trim() || !body.applicability) throw new Error("项目专项测试名称和适用性不能为空。");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      beta: runtime.beta.addTest(targetProject, { title: body.title, applicability: body.applicability }),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/beta/tests/custom/remove" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; testId?: string }>(request);
    if (!body.testId) throw new Error("testId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      beta: runtime.beta.removeTest(targetProject, body.testId),
      gates: runtime.evidence.gates(targetProject)
    });
    return;
  }

  if (url.pathname === "/api/beta/defects" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; summary?: string; severity?: "S1" | "S2" | "S3" | "S4"; details?: string }>(request);
    if (!body.summary || !body.severity) throw new Error("summary and severity are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.addDefect(targetProject, { summary: body.summary, severity: body.severity, details: body.details }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/defects/disposition" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; defectId?: string; status?: "verified" | "deferred" | "accepted"; note?: string; regressionBuildId?: string }>(request);
    if (!body.defectId || !body.status) throw new Error("defectId and status are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.dispositionDefect(targetProject, body.defectId, { status: body.status, note: body.note, regressionBuildId: body.regressionBuildId }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/rights" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; rightId?: string; source?: string; license?: string; proofUri?: string; aiGenerated?: boolean; accepted?: boolean; restriction?: string }>(request);
    if (!body.rightId) throw new Error("rightId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.updateAssetRight(targetProject, body.rightId, { source: body.source ?? "", license: body.license ?? "", proofUri: body.proofUri ?? "", aiGenerated: body.aiGenerated, accepted: body.accepted, restriction: body.restriction }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/materials/prepare" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; price?: string; supportPath?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.prepareMaterials(targetProject, { price: body.price ?? "", supportPath: body.supportPath ?? "" }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/media/capture" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: await runtime.beta.captureStoreMedia(targetProject), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/welfare" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; category?: string; status?: "pending" | "passed" | "blocked"; note?: string }>(request);
    if (!body.category || !body.status) throw new Error("category and status are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.updateWelfare(targetProject, body.category as Parameters<typeof runtime.beta.updateWelfare>[1], body.status, body.note ?? ""), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/beta/freeze-rc" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; note?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { beta: runtime.beta.freezeRC(targetProject, body.note ?? ""), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/release/start" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; version?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { release: runtime.release.startRelease(targetProject, body.version ?? "v0.1.0"), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/release/export" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; releaseId?: string }>(request);
    if (!body.releaseId) throw new Error("releaseId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { release: await runtime.release.exportCandidate(targetProject, body.releaseId), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/release/decision" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; releaseId?: string; decision?: "go" | "no_go"; note?: string }>(request);
    if (!body.releaseId || !body.decision) throw new Error("releaseId and decision are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { release: runtime.release.decideGo(targetProject, body.releaseId, body.decision, body.note ?? ""), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/release/publish" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; releaseId?: string }>(request);
    if (!body.releaseId) throw new Error("releaseId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { release: await runtime.release.publish(targetProject, body.releaseId), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/release/rollback" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; releaseId?: string }>(request);
    if (!body.releaseId) throw new Error("releaseId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { release: await runtime.release.rollback(targetProject, body.releaseId), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/feedback" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; source?: string; summary?: string; detail?: string; evidenceUri?: string; reporter?: string; affectedVersion?: string }>(request);
    if (!body.source || !body.summary) throw new Error("source and summary are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.addFeedback(targetProject, { source: body.source as Parameters<typeof runtime.online.addFeedback>[1]["source"], summary: body.summary, detail: body.detail, evidenceUri: body.evidenceUri, reporter: body.reporter, affectedVersion: body.affectedVersion }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/feedback/import" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const imported = runtime.online.importFeedbackInbox(targetProject);
    sendJson(response, 200, { online: imported.state, imported: imported.imported, skipped: imported.skipped, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/feedback/sync-external" && request.method === "POST") {
    const body = await readJson<{ projectId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const synced = await runtime.online.syncExternalFeedback(targetProject);
    sendJson(response, 200, { online: synced.state, imported: synced.imported, skipped: synced.skipped, received: synced.received, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/feedback/triage" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; feedbackId?: string; decision?: "accepted" | "deferred" | "rejected" | "needs_evidence"; category?: "defect" | "feature_request" | "balance" | "narrative" | "performance" | "other"; severity?: "S1" | "S2" | "S3" | "S4"; note?: string }>(request);
    if (!body.feedbackId || !body.decision || !body.category || !body.severity) throw new Error("feedbackId, decision, category and severity are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.triageFeedback(targetProject, body.feedbackId, { decision: body.decision, category: body.category, severity: body.severity, note: body.note }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/incidents" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; title?: string; triggerType?: "data_loss" | "security" | "privacy" | "payment_error" | "player_harm" | "crash"; severity?: "S1" | "S2"; evidence?: string }>(request);
    if (!body.title || !body.triggerType || !body.severity) throw new Error("title, triggerType and severity are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.createIncident(targetProject, { title: body.title, triggerType: body.triggerType, severity: body.severity, evidence: body.evidence }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/incidents/mitigate" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; incidentId?: string }>(request);
    if (!body.incidentId) throw new Error("incidentId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: await runtime.online.mitigateIncident(targetProject, body.incidentId), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/hotfixes" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; incidentId?: string; title?: string; scope?: string[] }>(request);
    if (!body.incidentId || !body.title || !Array.isArray(body.scope)) throw new Error("incidentId, title and scope are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.proposeHotfix(targetProject, body.incidentId, body.title, body.scope), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/hotfixes/execute" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; hotfixId?: string }>(request);
    if (!body.hotfixId) throw new Error("hotfixId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: await runtime.online.executeHotfix(targetProject, body.hotfixId), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/observations/start" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; windowHours?: number; summary?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.startObservation(targetProject, { windowHours: body.windowHours, summary: body.summary }), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/online/observations/close" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; observationId?: string; outcome?: "passed" | "rollback_recommended"; summary?: string }>(request);
    if (!body.observationId || !body.outcome) throw new Error("observationId and outcome are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, { online: runtime.online.closeObservation(targetProject, body.observationId, body.outcome, body.summary ?? ""), gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/research/run" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; idea?: string; query?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const research = await runtime.research.run(targetProject, {
      idea: body.idea,
      query: body.query
    });
    sendJson(response, 200, { research, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/research/decision" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      briefId?: string;
      decision?: "proceed" | "narrow" | "stop";
      note?: string;
    }>(request);
    if (!body.briefId || !body.decision) throw new Error("briefId and decision are required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const research = runtime.research.decide(targetProject, body.briefId, body.decision, body.note ?? "");
    sendJson(response, 200, { research, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/research/confirm-g0" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; briefId?: string; note?: string }>(request);
    if (!body.briefId) throw new Error("briefId is required.");
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const research = runtime.research.confirmG0(targetProject, body.briefId, body.note ?? "");
    sendJson(response, 200, { research, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/design/propose" && request.method === "POST") {
    const body = await readJson<{
      message?: string;
      projectId?: string;
      scenarioId?: string;
      conversationId?: string;
      clientMessageId?: string;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const message = (body.message ?? "").trim();
    if (!message) throw new Error("Message is required.");
    const state = body.scenarioId
      ? runtime.iterations.getScenario(body.scenarioId).state
      : runtime.graph.getState(targetProject);
    const conversationId = body.conversationId?.trim() || null;
    const conversationContext = conversationId
      ? runtime.conversations.contextForDirector(targetProject, conversationId)
      : undefined;
    const userMessage = conversationId
      ? runtime.conversations.appendMessage(targetProject, conversationId, {
          id: body.clientMessageId,
          role: "user",
          content: message,
          metadata: { source: "director", scenarioId: body.scenarioId ?? null }
        })
      : null;
    try {
      const proposal = await runtime.director.propose(
        message,
        state,
        runtime.iterationMemory.snapshot(targetProject, state),
        conversationContext
      );
      const preview = body.scenarioId
        ? null
        : runtime.iterations.previewPatchImpact(targetProject, proposal.patch);
      const assistantMessage = conversationId
        ? runtime.conversations.appendMessage(targetProject, conversationId, {
            role: "assistant",
            content: proposal.reply,
            provider: runtime.aiSettings.get().provider,
            metadata: {
              kind: "director_proposal",
              proposal,
              previewFindings: preview?.findings ?? [],
              impact: preview?.impact ?? null,
              previewRevision: preview?.state.project.revision ?? state.project.revision + 1,
              inReplyTo: userMessage?.message.id ?? null
            }
          })
        : null;
      sendJson(response, 200, {
        proposal,
        previewFindings: preview?.findings ?? [],
        impact: preview?.impact ?? null,
        previewRevision: preview?.state.project.revision ?? state.project.revision + 1,
        conversation: assistantMessage?.conversation ?? null,
        userMessageId: userMessage?.message.id ?? null,
        assistantMessageId: assistantMessage?.message.id ?? null
      });
    } catch (error) {
      if (conversationId) {
        runtime.conversations.appendMessage(targetProject, conversationId, {
          role: "system",
          content: `Director 调用失败：${error instanceof Error ? error.message : String(error)}`,
          metadata: { kind: "director_error", retryable: true, inReplyTo: userMessage?.message.id ?? null }
        });
      }
      throw error;
    }
    return;
  }

  if (url.pathname === "/api/design/preview" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; patch?: unknown }>(request);
    const preview = runtime.iterations.previewPatchImpact(body.projectId ?? runtime.demoProjectId, body.patch);
    sendJson(response, 200, {
      findings: preview.findings,
      impact: preview.impact,
      previewRevision: preview.state.project.revision
    });
    return;
  }

  if (url.pathname === "/api/design/commit" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; patch?: unknown }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const state = runtime.graph.applyPatch(targetProject, body.patch, "Director AI via Studio");
    sendJson(response, 200, { state, gates: runtime.evidence.gates(targetProject) });
    return;
  }

  if (url.pathname === "/api/systems/evidence" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; nodeId?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    if (!body.nodeId) throw new Error("nodeId is required.");
    const projectState = runtime.graph.getState(targetProject);
    const node = projectState.nodes.find((item) => item.id === body.nodeId);
    if (!node?.data.systemModel) throw new Error("该节点没有可验证的系统数值模型。");
    const model = SystemModelSchema.parse(node.data.systemModel);
    const diagnostics = validateSystemModel(model);
    const hardDiagnostics = diagnostics.filter((item) => item.severity === "hard");
    if (hardDiagnostics.length) {
      sendJson(response, 400, { error: "系统模型存在硬错误，不能记录为已验证。", diagnostics });
      return;
    }
    const report = runSystemSimulation(model);
    if (report.completedTicks !== report.requestedTicks || report.diagnostics.some((item) => item.severity === "hard")) {
      sendJson(response, 400, { error: "数值模拟未完整运行，不能记录为已验证。", report });
      return;
    }
    const fingerprint = systemModelFingerprint(model);
    const existing = runtime.evidence
      .list(targetProject)
      .find(
        (item) =>
          item.kind === "technical" &&
          item.subjectIds.includes(node.id) &&
          item.report.modelFingerprint === fingerprint &&
          item.report.simulator === `systems-v${SYSTEM_MODEL_VERSION}`
      );
    const evidence =
      existing ??
      runtime.evidence.attach(targetProject, {
        kind: "technical",
        status: "passed",
        subjectIds: [node.id],
        dependencyIds: [node.id],
        environmentDigest: stableHash({
          simulator: `systems-v${SYSTEM_MODEL_VERSION}`,
          modelFingerprint: fingerprint,
          requestedTicks: model.simulation.ticks
        }),
        artifactUri: `foundry://systems/${encodeURIComponent(node.id)}/${fingerprint}/simulation.json`,
        artifactSha256: stableHash(report),
        report: {
          summary: `数值流模拟已完成 ${report.completedTicks}/${report.requestedTicks} 回合；${report.diagnostics.length} 条诊断。`,
          simulator: `systems-v${SYSTEM_MODEL_VERSION}`,
          systemNodeId: node.id,
          modelFingerprint: fingerprint,
          final: report.final,
          diagnostics: report.diagnostics,
          note: report.note
        }
      });
    sendJson(response, 200, { evidence, report, reused: Boolean(existing) });
    return;
  }

  if (url.pathname === "/api/iterations" && request.method === "GET") {
    sendJson(response, 200, {
      project: runtime.graph.getProject(projectId),
      sketches: runtime.iterations.listSketches(projectId),
      scenarios: runtime.iterations.listScenarios(projectId),
      gates: runtime.evidence.gates(projectId),
      evidence: runtime.evidence.list(projectId)
    });
    return;
  }

  if (url.pathname === "/api/sketches" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; prompt?: string; proposal?: unknown }>(request);
    if (!body.prompt || !body.proposal) throw new Error("Prompt and proposal are required.");
    const sketch = runtime.iterations.saveSketch(
      body.projectId ?? runtime.demoProjectId,
      body.prompt,
      body.proposal as Parameters<typeof runtime.iterations.saveSketch>[2]
    );
    sendJson(response, 200, { sketch });
    return;
  }

  if (url.pathname === "/api/scenarios" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      name?: string;
      proposal?: unknown;
      sketchId?: string;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    if (body.sketchId) {
      const scenario = runtime.iterations.createScenarioFromSketch(targetProject, body.sketchId, body.name);
      sendJson(response, 200, { scenario });
      return;
    }
    if (!body.proposal) throw new Error("Proposal or sketchId is required.");
    const scenario = runtime.iterations.createScenario({
      projectId: targetProject,
      name: body.name ?? "未命名推演",
      proposal: body.proposal as Parameters<typeof runtime.iterations.createScenario>[0]["proposal"]
    });
    sendJson(response, 200, { scenario });
    return;
  }

  if (url.pathname === "/api/scenarios/layer" && request.method === "POST") {
    const body = await readJson<{ scenarioId?: string; proposal?: unknown }>(request);
    if (!body.scenarioId || !body.proposal) throw new Error("scenarioId and proposal are required.");
    const scenario = runtime.iterations.addLayer(
      body.scenarioId,
      body.proposal as Parameters<typeof runtime.iterations.addLayer>[1]
    );
    sendJson(response, 200, { scenario });
    return;
  }

  if (url.pathname === "/api/scenarios/promote" && request.method === "POST") {
    const body = await readJson<{ scenarioId?: string }>(request);
    if (!body.scenarioId) throw new Error("scenarioId is required.");
    const result = runtime.iterations.promote(body.scenarioId);
    sendJson(response, 200, { ...result, scenarios: runtime.iterations.listScenarios(result.state.project.id) });
    return;
  }

  if (url.pathname === "/api/scenarios/abandon" && request.method === "POST") {
    const body = await readJson<{ scenarioId?: string }>(request);
    if (!body.scenarioId) throw new Error("scenarioId is required.");
    sendJson(response, 200, { scenario: runtime.iterations.abandon(body.scenarioId) });
    return;
  }

  if (url.pathname === "/api/revisions/rollback" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; expectedRevision?: number }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    if (!Number.isInteger(body.expectedRevision)) {
      throw new Error("expectedRevision is required for a safe rollback.");
    }
    sendJson(
      response,
      200,
      runtime.iterations.rollbackLast(targetProject, Number(body.expectedRevision))
    );
    return;
  }

  if (url.pathname === "/api/experiments" && request.method === "GET") {
    sendJson(response, 200, { experiments: runtime.experiments.list(projectId) });
    return;
  }

  if (url.pathname === "/api/experiments" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      scenarioId?: string | null;
      name?: string;
      hypothesis?: string;
      targetPlayers?: string;
      positiveSignal?: string;
      negativeSignal?: string;
      ambiguousSignal?: string;
      evidenceKind?: "technical" | "player_behavior" | "echo" | "rights" | "verifier";
      requiredParticipants?: number;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    if (!body.name || !body.hypothesis) throw new Error("name and hypothesis are required.");
    const experiment = runtime.experiments.create({
      projectId: targetProject,
      scenarioId: body.scenarioId ?? null,
      name: body.name,
      hypothesis: body.hypothesis,
      targetPlayers: body.targetPlayers ?? "首次接触目标体验的玩家",
      positiveSignal: body.positiveSignal ?? "无需帮助主动继续、重试或正确执行目标行为",
      negativeSignal: body.negativeSignal ?? "停顿、误读、放弃或需要主持提示",
      ambiguousSignal: body.ambiguousSignal ?? "口头说好但行为停止，或结果无法解释",
      evidenceKind: body.evidenceKind ?? "player_behavior",
      requiredParticipants: body.requiredParticipants
    });
    sendJson(response, 200, { experiment });
    return;
  }

  const experimentRoute = /^\/api\/experiments\/([^/]+)$/.exec(url.pathname);
  if (experimentRoute && request.method === "PATCH") {
    const body = await readJson<{
      name?: string;
      hypothesis?: string;
      targetPlayers?: string;
      positiveSignal?: string;
      negativeSignal?: string;
      ambiguousSignal?: string;
      evidenceKind?: "player_behavior" | "echo" | "technical" | "rights" | "verifier";
      requiredParticipants?: number;
    }>(request);
    if (body.evidenceKind !== undefined && !["player_behavior", "echo", "technical", "rights", "verifier"].includes(body.evidenceKind)) {
      throw new Error("evidenceKind 必须是 player_behavior、echo、technical、rights 或 verifier。");
    }
    sendJson(response, 200, {
      experiment: runtime.experiments.updateDesign(decodeURIComponent(experimentRoute[1]), {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.hypothesis !== undefined ? { hypothesis: body.hypothesis } : {}),
        ...(body.targetPlayers !== undefined ? { targetPlayers: body.targetPlayers } : {}),
        ...(body.positiveSignal !== undefined ? { positiveSignal: body.positiveSignal } : {}),
        ...(body.negativeSignal !== undefined ? { negativeSignal: body.negativeSignal } : {}),
        ...(body.ambiguousSignal !== undefined ? { ambiguousSignal: body.ambiguousSignal } : {}),
        ...(body.evidenceKind !== undefined ? { evidenceKind: body.evidenceKind } : {}),
        ...(body.requiredParticipants !== undefined ? { requiredParticipants: body.requiredParticipants } : {})
      })
    });
    return;
  }

  if (url.pathname === "/api/observations" && request.method === "POST") {
    const body = await readJson<{
      experimentId?: string;
      participant?: string;
      phase?: string;
      elapsedSeconds?: number | null;
      behavior?: string;
      quote?: string;
      signal?: "positive" | "negative" | "ambiguous";
    }>(request);
    if (!body.experimentId || !body.participant || !body.behavior || !body.signal) {
      throw new Error("experimentId, participant, behavior and signal are required.");
    }
    const experiment = runtime.experiments.addObservation({
      experimentId: body.experimentId,
      participant: body.participant,
      phase: body.phase ?? "core_loop",
      elapsedSeconds: body.elapsedSeconds ?? null,
      behavior: body.behavior,
      quote: body.quote ?? "",
      signal: body.signal
    });
    sendJson(response, 200, { experiment });
    return;
  }

  if (url.pathname === "/api/experiments/outcome" && request.method === "POST") {
    const body = await readJson<{ experimentId?: string; outcome?: "passed" | "failed" | "inconclusive" }>(request);
    if (!body.experimentId || !body.outcome) throw new Error("experimentId and outcome are required.");
    sendJson(response, 200, {
      experiment: runtime.experiments.decideOutcome(body.experimentId, body.outcome)
    });
    return;
  }

  if (url.pathname === "/api/experiments/next-layer" && request.method === "POST") {
    const body = await readJson<{ experimentId?: string }>(request);
    if (!body.experimentId) throw new Error("experimentId is required.");
    const result = await runtime.experiments.generateNextLayer(body.experimentId);
    sendJson(response, 200, result);
    return;
  }

  const labRoute = /^\/api\/labs\/([^/]+)\/(run-auto|capture-scripted|launch|sessions\/review|sessions\/decide|sessions\/promote)$/.exec(
    url.pathname
  );
  if (labRoute && request.method === "POST") {
    const labId = decodeURIComponent(labRoute[1]);
    const action = labRoute[2];
    const lab = runtime.labs.get(labId);
    if (action === "run-auto") {
      const body = await readJson<{ scenarioId?: string; policy?: string }>(request);
      if (!body.scenarioId) throw new Error("scenarioId is required.");
      sendJson(response, 200, { run: runtime.labs.runAuto(labId, body.scenarioId, body.policy) });
      return;
    }
    if (action === "capture-scripted") {
      const body = await readJson<{ experimentId?: string; policy?: string }>(request);
      if (!body.experimentId) throw new Error("experimentId is required.");
      sendJson(response, 200, { session: await lab.runScriptedTrace(body.experimentId, body.policy) });
      return;
    }
    if (action === "launch") {
      const body = await readJson<{ scenarioId?: string; experimentId?: string | null }>(request);
      if (!body.scenarioId || !body.experimentId) throw new Error("scenarioId and experimentId are required.");
      const launched = await lab.launchWindow(body.scenarioId, body.experimentId);
      sendJson(response, 200, { launched, session: launched.session });
      return;
    }
    if (action === "sessions/review") {
      const body = await readJson<{ sessionId?: string }>(request);
      if (!body.sessionId) throw new Error("sessionId is required.");
      sendJson(response, 200, await lab.reviewSession(body.sessionId));
      return;
    }
    if (action === "sessions/decide") {
      const body = await readJson<{
        sessionId?: string;
        decision?: "confirm" | "override";
        signal?: "positive" | "negative" | "ambiguous";
      }>(request);
      if (!body.sessionId || !body.decision) throw new Error("sessionId and decision are required.");
      sendJson(response, 200, await lab.decideSession(body.sessionId, { decision: body.decision, signal: body.signal }));
      return;
    }
    const body = await readJson<{ sessionId?: string; signal?: "positive" | "negative" | "ambiguous"; quote?: string }>(
      request
    );
    if (!body.sessionId || !body.signal) throw new Error("sessionId and signal are required.");
    sendJson(response, 200, await lab.promoteSession(body.sessionId, { signal: body.signal, quote: body.quote }));
    return;
  }

  if (url.pathname === "/api/mechanisms/search" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; includeSettled?: boolean }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      report: runtime.mechanismSearch.run(runtime.graph.getState(targetProject), {
        includeSettled: body.includeSettled === true
      })
    });
    return;
  }

  if (url.pathname === "/api/tournaments" && request.method === "POST") {
    const body = await readJson<{
      projectId?: string;
      mechanismKind?: string | null;
      maxSurvivors?: number;
      requiredSamples?: number;
      maxSamples?: number;
      orderSeed?: number;
      practiceRequired?: boolean;
      includeSettled?: boolean;
    }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    sendJson(response, 200, {
      tournament: runtime.tournaments.create({
        projectId: targetProject,
        mechanismKind: body.mechanismKind,
        maxSurvivors: body.maxSurvivors,
        requiredSamples: body.requiredSamples,
        maxSamples: body.maxSamples,
        orderSeed: body.orderSeed,
        practiceRequired: body.practiceRequired,
        includeSettled: body.includeSettled
      })
    });
    return;
  }

  if (url.pathname === "/api/tournaments/evaluate" && request.method === "POST") {
    const body = await readJson<{ tournamentId?: string }>(request);
    if (!body.tournamentId) throw new Error("tournamentId is required.");
    sendJson(response, 200, { tournament: runtime.tournaments.evaluate(body.tournamentId) });
    return;
  }

  if (url.pathname === "/api/tournaments/trials/launch" && request.method === "POST") {
    const body = await readJson<{ trialId?: string }>(request);
    if (!body.trialId) throw new Error("trialId is required.");
    sendJson(response, 200, runtime.tournaments.launchTrial(body.trialId));
    return;
  }

  if (url.pathname === "/api/tournaments/promote-winner" && request.method === "POST") {
    const body = await readJson<{ tournamentId?: string }>(request);
    if (!body.tournamentId) throw new Error("tournamentId is required.");
    sendJson(response, 200, runtime.tournaments.promoteWinner(body.tournamentId));
    return;
  }

  if (url.pathname === "/api/tournaments/trials/context" && request.method === "POST") {
    const body = await readJson<{
      trialId?: string;
      fatigue?: "fresh" | "neutral" | "fatigued" | null;
      familiarity?: "new" | "familiar" | "fluent" | null;
    }>(request);
    if (!body.trialId) throw new Error("trialId is required.");
    sendJson(
      response,
      200,
      runtime.tournaments.setTrialContext(body.trialId, {
        fatigue: body.fatigue,
        familiarity: body.familiarity
      })
    );
    return;
  }

  if (url.pathname === "/api/decision-cards/respond" && request.method === "POST") {
    const body = await readJson<{ cardId?: string; optionId?: string }>(request);
    if (!body.cardId || !body.optionId) throw new Error("cardId and optionId are required.");
    sendJson(response, 200, { card: runtime.tournaments.respond(body.cardId, body.optionId) });
    return;
  }

  if (url.pathname === "/api/jobs/enqueue-example" && request.method === "POST") {
    const body = await readJson<{ projectId?: string; idempotencyKey?: string }>(request);
    const targetProject = body.projectId ?? runtime.demoProjectId;
    const job = runtime.jobs.enqueue({
      projectId: targetProject,
      type: "godot.probe",
      payload: { note: "Safe probe; real Godot execution requires M0 adapter verification." },
      idempotencyKey: body.idempotencyKey ?? `probe:${targetProject}:${Date.now()}`,
      maxAttempts: 1,
      budgetCents: 0
    });
    sendJson(response, 200, { job });
    return;
  }

  sendJson(response, 404, { error: "Unknown API route." });
}

function serveStatic(
  root: string,
  pathname: string,
  response: ServerResponse,
  requestUrl: URL,
  adminToken: string
): void {
  const normalized = pathname === "/" ? "/index.html" : pathname;
  const safeRelative = path.normalize(normalized).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(root, safeRelative);
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) filePath = path.join(root, "index.html");
  if (!existsSync(filePath)) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Game Foundry web build is not available. Run `pnpm build` or `pnpm dev`.");
    return;
  }
  const mime = MIME[path.extname(filePath)] ?? "application/octet-stream";
  response.writeHead(200, { "content-type": mime, "cache-control": filePath.endsWith("index.html") ? "no-store" : "public, max-age=3600" });
  if (filePath.endsWith("index.html") && requestUrl.searchParams.get("player") !== "1") {
    const html = readFileSync(filePath, "utf8");
    response.end(
      html.replace(
        "</head>",
        `    <meta name="foundry-admin-token" content="${adminToken}" />\n  </head>`
      )
    );
    return;
  }
  response.end(readFileSync(filePath));
}
