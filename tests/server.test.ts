import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry } from "../src/core/foundry.js";
import { LabRegistry } from "../src/core/lab-registry.js";
import { TournamentService } from "../src/core/tournament.js";
import { createFoundryServer } from "../src/server/app.js";

test("local server requires session token and exposes real blocked doctor state", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-server-"));
  const runtime = createFoundry(root, { seed: true });
  const { server } = createFoundryServer(runtime, "test-token");
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const unauthorized = await fetch(`${base}/api/state`);
    assert.equal(unauthorized.status, 401);
    const state = await fetch(`${base}/api/state`, { headers: { "x-foundry-token": "test-token" } });
    assert.equal(state.status, 200);
    const payload = (await state.json()) as { doctor: { godot: { available: boolean }; itch: { available: boolean } }; gates: unknown[]; project: { name: string } };
    assert.equal(payload.project.name, "Ember Ring");
    assert.equal(typeof payload.doctor.godot.available, "boolean");
    assert.equal(typeof payload.doctor.itch.available, "boolean");
    assert.ok(payload.gates.length >= 7);

    const proposed = await fetch(`${base}/api/design/propose`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-token": "test-token" },
      body: JSON.stringify({ message: "把过热做得更紧张，让玩家在贪刀和主动释放之间判断" })
    });
    assert.equal(proposed.status, 200);
    const proposal = (await proposed.json()) as {
      proposal: { patch: { baseRevision: number } };
      previewFindings: unknown[];
    };
    assert.equal(proposal.proposal.patch.baseRevision, 2);

    const committed = await fetch(`${base}/api/design/commit`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-token": "test-token" },
      body: JSON.stringify({ patch: proposal.proposal.patch })
    });
    assert.equal(committed.status, 200);
    const after = (await committed.json()) as { state: { project: { revision: number } } };
    assert.equal(after.state.project.revision, 3);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("workbench lifecycle heartbeat keeps the server alive on reload and triggers auto-exit after the last window closes", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-lifecycle-"));
  const runtime = createFoundry(root, { seed: true });
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const { server } = createFoundryServer(runtime, "lifecycle-token", undefined, resolveClosed);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const headers = { "content-type": "application/json", "x-foundry-token": "lifecycle-token" };
    const heartbeat = (clientId: string) =>
      fetch(`${base}/api/workbench/heartbeat`, {
        method: "POST",
        headers,
        body: JSON.stringify({ clientId })
      });
    const closeWindow = (clientId: string) =>
      fetch(`${base}/api/workbench/closed`, {
        method: "POST",
        headers,
        body: JSON.stringify({ clientId })
      });

    assert.equal((await heartbeat("reload-client")).status, 200);
    assert.equal((await closeWindow("reload-client")).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await heartbeat("reload-client")).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 2800));

    assert.equal((await closeWindow("reload-client")).status, 200);
    await Promise.race([
      closed,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("auto-exit callback did not fire")), 6000)
      )
    ]);
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("admin bootstrap is injected only into workbench HTML and player tickets are project-scoped, expiring and non-admin", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-player-auth-"));
  mkdirSync(path.join(root, "dist", "web"), { recursive: true });
  writeFileSync(
    path.join(root, "dist", "web", "index.html"),
    "<!doctype html><html><head><title>Test</title></head><body><div id=\"root\"></div></body></html>",
    "utf8"
  );
  const runtime = createFoundry(root, { seed: true });
  const tournament = runtime.tournaments.create({
    projectId: runtime.demoProjectId,
    mechanismKind: "heat_loop",
    maxSurvivors: 2,
    orderSeed: 0,
    practiceRequired: false
  });
  const fakeViews: Array<Record<string, any>> = [];
  const fakeLabs = {
    listSessions: () => fakeViews,
    get: () => ({
      launchWindow: () => {
        const session = {
          id: "player_launch_1",
          experimentId: tournament.entrants[0].experimentId,
          status: "launched",
          driverMode: "human",
          observationId: null,
          createdAt: new Date().toISOString()
        };
        fakeViews.push({ session });
        return { sessionId: session.id, session };
      }
    })
  } as unknown as LabRegistry;
  runtime.tournaments = new TournamentService(
    runtime.database,
    runtime.graph,
    runtime.iterations,
    runtime.experiments,
    runtime.evidence,
    fakeLabs,
    runtime.mechanisms,
    runtime.mechanismSearch
  );
  const { server } = createFoundryServer(runtime, "admin-test", 1500);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const adminHtml = await fetch(`${base}/`).then((response) => response.text());
    assert.match(adminHtml, /name="foundry-admin-token" content="admin-test"/);
    const playerHtml = await fetch(`${base}/?player=1`).then((response) => response.text());
    assert.equal(playerHtml.includes("admin-test"), false);
    assert.equal((await fetch(`${base}/api/session`)).status, 401);

    const issue = await fetch(`${base}/api/player/tickets`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-token": "admin-test" },
      body: JSON.stringify({ projectId: runtime.demoProjectId })
    });
    assert.equal(issue.status, 200);
    const issued = (await issue.json()) as { ticket: string; projectId: string; expiresAt: string };
    assert.equal(issued.projectId, runtime.demoProjectId);
    assert.ok(Date.parse(issued.expiresAt) > Date.now());

    assert.equal(
      (await fetch(`${base}/api/state`, { headers: { "x-foundry-player-token": issued.ticket } })).status,
      401
    );
    assert.equal(
      (await fetch(`${base}/api/player/next?projectId=${runtime.demoProjectId}`, {
        headers: { "x-foundry-token": "admin-test" }
      })).status,
      401
    );
    const next = await fetch(`${base}/api/player/next?projectId=${runtime.demoProjectId}`, {
      headers: { "x-foundry-player-token": issued.ticket }
    });
    assert.equal(next.status, 200);
    const nextPayload = (await next.json()) as { done: boolean; trialId: string; status: string; blindCode: string };
    assert.equal(nextPayload.done, false);
    assert.equal(nextPayload.status, "ready");
    assert.equal(nextPayload.blindCode, "候选 A");
    assert.equal(
      (await fetch(`${base}/api/player/next?projectId=${runtime.holdoutProjectId}`, {
        headers: { "x-foundry-player-token": issued.ticket }
      })).status,
      403
    );
    assert.equal(
      (await fetch(`${base}/api/player/launch`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-foundry-player-token": issued.ticket },
        body: JSON.stringify({ trialId: "x", projectId: runtime.holdoutProjectId })
      })).status,
      403
    );
    const firstLaunch = await fetch(`${base}/api/player/launch`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-player-token": issued.ticket },
      body: JSON.stringify({ trialId: nextPayload.trialId, projectId: runtime.demoProjectId })
    });
    assert.equal(firstLaunch.status, 200);
    const firstLaunchPayload = (await firstLaunch.json()) as {
      launched: boolean;
      trial: { status: string; trialId: string; blindCode: string };
    };
    assert.equal(firstLaunchPayload.launched, true);
    assert.equal(firstLaunchPayload.trial.status, "in_progress");
    assert.deepEqual(Object.keys(firstLaunchPayload).sort(), ["launched", "trial"]);
    const replayLaunch = await fetch(`${base}/api/player/launch`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-player-token": issued.ticket },
      body: JSON.stringify({ trialId: nextPayload.trialId, projectId: runtime.demoProjectId })
    });
    assert.equal(replayLaunch.status, 409);
    const waiting = await fetch(`${base}/api/player/next?projectId=${runtime.demoProjectId}`, {
      headers: { "x-foundry-player-token": issued.ticket }
    });
    assert.equal(waiting.status, 200);
    assert.equal(((await waiting.json()) as { status: string }).status, "in_progress");

    fakeViews[0].session.observationId = "obs_completed";
    fakeViews[0].session.status = "captured";
    const retired = await fetch(`${base}/api/player/next?projectId=${runtime.demoProjectId}`, {
      headers: { "x-foundry-player-token": issued.ticket }
    });
    assert.equal(retired.status, 200);
    assert.deepEqual(await retired.json(), { done: true });
    const reissue = await fetch(`${base}/api/player/tickets`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-foundry-token": "admin-test" },
      body: JSON.stringify({ projectId: runtime.demoProjectId })
    });
    const reissued = (await reissue.json()) as { ticket: string };
    assert.notEqual(reissued.ticket, issued.ticket);

    await new Promise((resolve) => setTimeout(resolve, 1550));
    assert.equal(
      (await fetch(`${base}/api/player/next?projectId=${runtime.demoProjectId}`, {
        headers: { "x-foundry-player-token": issued.ticket }
      })).status,
      401
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});
