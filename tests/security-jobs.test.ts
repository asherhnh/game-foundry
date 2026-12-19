import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FoundryDatabase } from "../src/core/database.js";
import { GraphService } from "../src/core/graph.js";
import { CommandBroker, assertInside, BrokerError } from "../src/security/broker.js";
import { GrantError, GrantService } from "../src/security/grants.js";
import { JobQueue } from "../src/jobs/queue.js";
import { Outbox } from "../src/jobs/outbox.js";

test("capability grants are scoped, bound to revision and cannot be replayed", () => {
  const db = new FoundryDatabase(":memory:");
  const graph = new GraphService(db);
  graph.createProject("Grant Test", "p");
  const grants = new GrantService(db);
  const grant = grants.mint({
    projectId: "p",
    action: "fs.write",
    agentRunId: "run1",
    workOrderId: "wo1",
    resourceNamespace: "task-1/",
    target: "task-1/file.txt",
    ttlMs: 60_000,
    maxUses: 1,
    maxCostCents: 10,
    stateRevision: 1,
    artifactDigest: "abc",
    approvedBy: "user",
    approvalEvidence: "decision-1"
  });
  const ok = grants.authorize({
    grantId: grant.id,
    action: "fs.write",
    agentRunId: "run1",
    workOrderId: "wo1",
    target: "task-1/file.txt",
    stateRevision: 1,
    artifactDigest: "abc",
    costCents: 3
  });
  assert.equal(ok.usedCount, 1);
  assert.throws(
    () =>
      grants.authorize({
        grantId: grant.id,
        action: "fs.write",
        agentRunId: "run1",
        workOrderId: "wo1",
        target: "task-1/file.txt",
        stateRevision: 1,
        artifactDigest: "abc"
      }),
    (error: unknown) => error instanceof GrantError && error.code === "GF-GRANT-USES"
  );
  assert.throws(
    () =>
      grants.authorize({
        grantId: grant.id,
        action: "fs.write",
        agentRunId: "run1",
        workOrderId: "wo1",
        target: "task-2/file.txt",
        stateRevision: 1,
        artifactDigest: "abc"
      }),
    (error: unknown) => error instanceof GrantError && error.code === "GF-GRANT-SCOPE"
  );
  grants.revoke(grant.id);
  assert.ok(grants.get(grant.id).revokedAt);
  db.close();
});

test("job queue is idempotent, leased and expired leases become unknown_outcome", () => {
  const db = new FoundryDatabase(":memory:");
  const graph = new GraphService(db);
  graph.createProject("Jobs", "p");
  const jobs = new JobQueue(db);
  const attempts = Array.from({ length: 10 }, () =>
    jobs.enqueue({
      projectId: "p",
      type: "model.expensive",
      payload: { prompt: "pay once" },
      idempotencyKey: "same-key",
      maxAttempts: 1,
      budgetCents: 25
    })
  );
  assert.equal(new Set(attempts.map((job) => job.id)).size, 1);
  assert.equal(jobs.list("p").length, 1);
  const now = new Date("2026-01-01T00:00:00.000Z");
  const claimed = jobs.claim("worker-1", 1000, now);
  assert.equal(claimed?.state, "leased");
  assert.equal(jobs.start(claimed!.id, "worker-1", now).state, "running");
  const recovered = jobs.recoverExpired(new Date("2026-01-01T00:00:02.000Z"));
  assert.equal(recovered[0].state, "unknown_outcome");
  assert.equal(jobs.get(claimed!.id).attempts, 1);
  db.close();
});

test("pending outbox entries are reconciled as unknown after restart", () => {
  const db = new FoundryDatabase(":memory:");
  const graph = new GraphService(db);
  graph.createProject("Outbox", "p");
  const outbox = new Outbox(db);
  const op = outbox.begin({ projectId: "p", kind: "itch.publish", intent: { target: "itch:unlisted/windows" } });
  assert.equal(op.state, "pending");
  const recovered = outbox.reconcileStartup();
  assert.equal(recovered[0].state, "unknown_outcome");
  assert.equal(outbox.get(op.operationId).state, "unknown_outcome");
  db.close();
});

test("command broker rejects path escape and runs with array arguments and no shell", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-broker-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "foundry-outside-"));
  try {
    mkdirSync(path.join(root, "task"), { recursive: true });
    assert.throws(() => assertInside(root, outside), BrokerError);
    const broker = new CommandBroker(root);
    await assert.rejects(
      () =>
        broker.run({
          command: process.execPath,
          args: ["-e", "console.log('nope')"],
          cwd: outside,
          allowedCommands: [process.execPath]
        }),
      BrokerError
    );
    const result = await broker.run({
      command: process.execPath,
      args: ["-e", "console.log(JSON.stringify({ok:true,args:process.argv.length}))", "a;b"],
      cwd: path.join(root, "task"),
      allowedCommands: [process.execPath],
      timeoutMs: 10_000
    });
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /"ok":true/);
    assert.equal(result.timedOut, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
