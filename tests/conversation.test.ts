import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";

test("conversation CRUD and workspace memory stay isolated per project", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-conversation-test-"));
  const runtime = createFoundry(root, { seed: false });
  try {
    const workspaceA = path.join(root, "workspaces", "a");
    const workspaceB = path.join(root, "workspaces", "b");
    const projectA = runtime.graph.createProject("Project A", undefined, {
      workspacePath: workspaceA
    });
    const projectB = runtime.graph.createProject("Project B", undefined, {
      workspacePath: workspaceB
    });
    const conversations = runtime.conversations;
    const created = conversations.create(projectA.id, {
      id: `conv_default_${projectA.id}`,
      title: "新会话"
    });
    assert.equal(
      conversations.create(projectA.id, { id: `conv_default_${projectA.id}`, title: "重复" }).id,
      created.id
    );
    const first = conversations.appendMessage(projectA.id, created.id, {
      id: "u_fixture_1",
      role: "user",
      content: "只属于项目 A 的释放节奏问题"
    });
    assert.equal(first.reused, false);
    assert.equal(first.conversation.title, "只属于项目 A 的释放节奏问题");
    assert.equal(
      conversations.appendMessage(projectA.id, created.id, {
        id: "u_fixture_1",
        role: "user",
        content: "只属于项目 A 的释放节奏问题"
      }).reused,
      true
    );
    conversations.appendMessage(projectA.id, created.id, {
      role: "assistant",
      content: "项目 A 的方案",
      metadata: { kind: "director_proposal" },
      provider: "codex"
    });
    assert.equal(conversations.list(projectA.id).length, 1);
    assert.equal(conversations.list(projectB.id).length, 0);
    assert.throws(() => conversations.get(projectB.id, created.id), /不属于当前项目/);
    assert.throws(
      () =>
        conversations.appendMessage(projectB.id, created.id, {
          role: "user",
          content: "cross-project write"
        }),
      /不属于当前项目/
    );

    const memoryA = path.join(workspaceA, ".foundry", "memory", "project-context.json");
    const memoryB = path.join(workspaceB, ".foundry", "memory", "project-context.json");
    assert.equal(existsSync(memoryA), true);
    const snapshotA = readFileSync(memoryA, "utf8");
    assert.match(snapshotA, /只属于项目 A 的释放节奏问题/);
    assert.doesNotMatch(snapshotA, /项目 B/);
    assert.equal(snapshotA.includes(projectB.id), false);

    const renamed = conversations.rename(projectA.id, created.id, "释放节奏研究");
    assert.equal(renamed.title, "释放节奏研究");
    assert.equal(conversations.archive(projectA.id, created.id).status, "archived");
    assert.equal(conversations.list(projectA.id).length, 0);
    assert.equal(conversations.list(projectA.id, true).length, 1);
    assert.equal(conversations.restore(projectA.id, created.id).status, "active");

    const movedWorkspace = path.join(root, "workspaces", "a-moved");
    runtime.graph.updateProjectWorkspace(projectA.id, movedWorkspace);
    conversations.syncWorkspaceMemory(projectA.id);
    assert.equal(existsSync(path.join(movedWorkspace, ".foundry", "memory", "project-context.json")), true);
    assert.equal(conversations.get(projectA.id, created.id).workspacePath, movedWorkspace);

    const context = conversations.contextForDirector(projectA.id, created.id);
    assert.equal(context.projectId, projectA.id);
    assert.equal(context.workspacePath, movedWorkspace);
    assert.equal(context.messages.length, 2);
    assert.equal(context.messages[0].role, "user");

    const conversationMemoryFile = path.join(
      movedWorkspace,
      ".foundry",
      "memory",
      "conversations",
      `${created.id}.json`
    );
    assert.equal(existsSync(conversationMemoryFile), true);
    conversations.delete(projectA.id, created.id);
    assert.equal(existsSync(conversationMemoryFile), false);
    assert.equal(conversations.list(projectA.id, true).length, 0);
    assert.equal(existsSync(memoryB), false);
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
