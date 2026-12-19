import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { DemoDirectorGateway } from "../src/agent/director.js";
import { MechanismAdapter, MechanismRegistry } from "../src/agent/mechanism-adapters.js";
import { createFoundry } from "../src/core/foundry.js";
import { LabRegistry, LabRuntime } from "../src/core/lab-registry.js";
import type { LabPlugin } from "../src/core/mechanism-plugin.js";
import { createDefaultGameMechanismCatalog } from "../src/core/mechanism-plugins.js";
import { DesignPatchSchema } from "../src/core/schema.js";
import { createFoundryServer } from "../src/server/app.js";

test("one GameMechanismPlugin registers proposal, runtime, presentation and generic API dispatch", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "foundry-registry-"));
  const runtime = createFoundry(root, { seed: true });
  const thirdSession = {
    id: "third_session_1",
    projectId: "project_third",
    scenarioId: "scenario_third",
    experimentId: "experiment_third",
    previewRevision: 3,
    status: "captured",
    driverMode: "scripted",
    review: null,
    observationId: null,
    stale: false,
    traceSha256: "abc123"
  };
  const runtimeAdapter: LabRuntime = {
    getSession: () => thirdSession,
    screenshotPath: () => null,
    listSessions: (projectId) => (projectId === "project_third" ? [thirdSession] : []),
    runScriptedTrace: () => thirdSession,
    launchWindow: () => {
      throw new Error("The minimal third adapter does not launch a window.");
    },
    reviewSession: async () => {
      throw new Error("The minimal third adapter does not implement review.");
    },
    decideSession: async () => {
      throw new Error("The minimal third adapter does not implement decisions.");
    },
    promoteSession: () => {
      throw new Error("The minimal third adapter does not implement promotion.");
    }
  };
  const thirdPlugin: LabPlugin = {
    id: "toggle_demo",
    mechanism: {
      kind: "toggle_demo",
      label: "开关机制",
      templates: [{ id: "toggle_once", label: "翻转奇偶", summary: "0 → 1" }],
      simulationSchema: z.object({ kind: z.literal("toggle_demo"), parity: z.union([z.literal(0), z.literal(1)]) }).strict(),
      findMechanic: () => null,
      propose: () => null
    },
    lab: {
      descriptor: {
        id: "toggle_demo",
        label: "Toggle Demo Lab",
        shortLabel: "开关试验",
        mechanismKind: "toggle_demo",
        description: "只用于证明第三插件无需修改核心路由。",
        controls: "Space toggle",
        capabilities: {
          autoRun: false,
          strategySandbox: false,
          windowCapture: false,
          scriptedCapture: true,
          reviewAndDecide: false
        }
      },
      createRuntime: () => runtimeAdapter,
      present: (session) => ({
        driverLabel: "脚本自检 · 第三适配器",
        scriptBoundary: "最小适配器不产生玩家证据。",
        session,
        summaryCards: [{ label: "结果", value: "captured" }],
        timeline: [{ label: "开关", detail: "0 → 1", tone: "good" }]
      })
    }
  };

  try {
    const catalog = createDefaultGameMechanismCatalog().extend(thirdPlugin);
    const extended = LabRegistry.fromPlugins(catalog.plugins, {
      database: runtime.database,
      iterations: runtime.iterations,
      evidence: runtime.evidence,
      godot: runtime.godot,
      rootDir: runtime.rootDir,
      experiments: runtime.experiments
    });
    runtime.labs = extended;
    const descriptors = extended.descriptors(runtime.graph.getState(runtime.demoProjectId));
    assert.deepEqual(descriptors.map((item) => item.id), ["heat_loop", "jug_puzzle", "pulse_timing", "toggle_demo"]);
    assert.equal(descriptors.find((item) => item.id === "toggle_demo")?.label, "Toggle Demo Lab");
    const views = extended.listSessions("project_third");
    assert.equal(views.length, 1);
    assert.equal(views[0].labId, "toggle_demo");
    assert.equal(views[0].timeline[0].label, "开关");
    assert.equal(catalog.mechanisms().describeContracts().some((item) => item.kind === "toggle_demo"), true);
    assert.throws(() => catalog.extend(thirdPlugin), /already registered/);

    const { server } = createFoundryServer(runtime, "registry-token");
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const base = `http://127.0.0.1:${address.port}`;
      const headers = { "content-type": "application/json", "x-foundry-token": "registry-token" };
      const stateResponse = await fetch(`${base}/api/state`, { headers });
      const statePayload = (await stateResponse.json()) as { labs: Array<{ id: string }>; labSessions: unknown[] };
      assert.ok(statePayload.labs.some((item) => item.id === "toggle_demo"));
      assert.equal(Array.isArray(statePayload.labSessions), true);
      const capture = await fetch(`${base}/api/labs/toggle_demo/capture-scripted`, {
        method: "POST",
        headers,
        body: JSON.stringify({ experimentId: "experiment_third" })
      });
      assert.equal(capture.status, 200);
      const payload = (await capture.json()) as { session: { id: string } };
      assert.equal(payload.session.id, "third_session_1");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    runtime.database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a third mechanism proposal adapter supplies templates and validated parameters to Director", async () => {
  const timestamp = new Date().toISOString();
  const state = {
    project: { id: "p", name: "Toggle", stage: "G0", revision: 4, createdAt: timestamp, updatedAt: timestamp },
    nodes: [
      {
        id: "mechanic:toggle",
        type: "mechanic" as const,
        title: "开关谜题",
        subtitle: "测试机制",
        status: "active" as const,
        data: { variant: "off", simulation: { kind: "toggle_demo", parity: 0 } },
        createdAt: timestamp,
        updatedAt: timestamp
      }
    ],
    edges: []
  };
  const toggleAdapter: MechanismAdapter = {
    kind: "toggle_demo",
    label: "开关机制",
    templates: [{ id: "toggle_once", label: "翻转奇偶", summary: "把 parity 从 0 改为 1" }],
    simulationSchema: z.object({ kind: z.literal("toggle_demo"), parity: z.union([z.literal(0), z.literal(1)]) }).strict(),
    findMechanic: (graph) =>
      graph.nodes.find((node) => (node.data.simulation as Record<string, unknown> | undefined)?.kind === "toggle_demo") ?? null,
    propose: ({ state: graph, mechanic }) => ({
      mode: "demo",
      reply: "已由第三机制适配器生成候选。",
      strongestCounterargument: "奇偶翻转可能过于简单。",
      strongerAlternative: "增加第二步约束。",
      patch: DesignPatchSchema.parse({
        id: "patch_toggle",
        baseRevision: graph.project.revision,
        title: "把奇偶从 0 翻到 1",
        rationale: "验证参数 Schema 与提案模板来自适配器。",
        confidence: 0.8,
        assumptions: [],
        operations: [
          {
            kind: "update_node",
            id: mechanic.id,
            data: { variant: "on", simulation: { kind: "toggle_demo", parity: 1 } }
          }
        ]
      })
    })
  };
  const mechanisms = new MechanismRegistry([toggleAdapter]);
  assert.equal(mechanisms.describeContracts().find((item) => item.kind === "toggle_demo")?.templates[0].id, "toggle_once");
  assert.deepEqual(
    mechanisms.describeContracts().find((item) => item.kind === "toggle_demo")?.parameterKeys,
    ["kind", "parity"]
  );
  const proposal = await new DemoDirectorGateway(mechanisms).propose("试一下第三机制", state);
  assert.equal(proposal.patch.title, "把奇偶从 0 翻到 1");
  assert.deepEqual((proposal.patch.operations[0] as unknown as { data: { simulation: unknown } }).data.simulation, {
    kind: "toggle_demo",
    parity: 1
  });

  const invalidAdapter: MechanismAdapter = {
    ...toggleAdapter,
    propose: ({ state: graph, mechanic }) => ({
      ...proposal,
      patch: DesignPatchSchema.parse({
        ...proposal.patch,
        id: "patch_toggle_invalid",
        baseRevision: graph.project.revision,
        operations: [
          {
            kind: "update_node",
            id: mechanic.id,
            data: { simulation: { kind: "toggle_demo", parity: 2 } }
          }
        ]
      })
    })
  };
  const invalidMechanisms = new MechanismRegistry([invalidAdapter]);
  await assert.rejects(
    () => new DemoDirectorGateway(invalidMechanisms).propose("触发无效参数", state),
    /Invalid input|invalid_union|parity|simulation kind/i
  );
});
