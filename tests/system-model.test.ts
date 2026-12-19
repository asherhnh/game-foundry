import test from "node:test";
import assert from "node:assert/strict";
import { compileExpression } from "../src/core/system-expression.js";
import { compileSystemModel } from "../src/core/system-compiler.js";
import { dependencyDigestForState } from "../src/core/evidence.js";
import { FoundryDatabase } from "../src/core/database.js";
import { GraphService, GraphValidationError } from "../src/core/graph.js";
import {
  createBlankSystemModel,
  createHeatLoopSystemModel,
  analyzeSystemRelationship,
  runSystemSensitivity,
  runSystemSimulation,
  systemMetricValue,
  systemMetricSeries,
  systemModelFingerprint,
  validateSystemModel
} from "../src/core/system-model.js";

test("safe formula engine supports precedence, functions, comparisons and ternaries", () => {
  const expression = compileExpression("heatMax >= threshold ? clamp(heat + gain, 0, heatMax) : floor(input / 2)");
  assert.equal(expression.evaluate({ heatMax: 100, threshold: 60, heat: 54, gain: 24, input: 9 }), 78);
  assert.equal(expression.evaluate({ heatMax: 100, threshold: 160, heat: 10, gain: 0, input: 9 }), 4);
  assert.throws(() => compileExpression("this.constructor.constructor('return 1')()"), /无法解析|不支持|未知公式函数|不存在/);
});

test("system model validation catches unknown references, missing gate condition and cycles", () => {
  const model = createBlankSystemModel("Invalid");
  model.flow.nodes.push({
    id: "register_bad",
    kind: "register",
    label: "Bad register",
    description: "",
    resource: "value",
    value: 0,
    formula: "missingVariable + 1",
    initial: 0,
    ratio: 1,
    delayTicks: 1,
    unit: "",
    x: 0,
    y: 0
  });
  model.flow.edges.push({
    id: "edge_cycle",
    from: "sink_total",
    to: "source_input",
    weight: 1,
    gain: 1,
    label: ""
  });
  model.analysis.dimensions.push({
    id: "bad_dimension",
    label: "Bad dimension",
    expression: "unknownMetric * 2",
    unit: "",
    description: ""
  });
  const codes = validateSystemModel(model).map((item) => item.code);
  assert.ok(codes.includes("SYS-UNKNOWN-REFERENCE"));
  assert.ok(codes.includes("SYS-CYCLE"));
});

test("heat-loop simulation is deterministic and parameter tuning changes numeric outcomes", () => {
  const model = createHeatLoopSystemModel();
  assert.deepEqual(validateSystemModel(model), []);
  const first = runSystemSimulation(model);
  const second = runSystemSimulation(model);
  assert.equal(first.completedTicks, 18);
  assert.equal(first.modelFingerprint, systemModelFingerprint(model));
  assert.deepEqual(first.history, second.history);
  assert.ok(systemMetricValue(first, "sink_burst") > 0);
  assert.ok(systemMetricSeries(first, "dimension:release_share").some((value) => value > 0));
  assert.ok(systemMetricSeries(first, "dimension:damage_per_heat").at(-1)! > 0);
  const relationship = analyzeSystemRelationship(first, "sink_base", "sink_burst", 0);
  assert.ok(relationship.points.length > 5);
  assert.ok(relationship.pearson !== null && relationship.pearson > 0.8);
  assert.ok(relationship.rSquared !== null && relationship.rSquared > 0.6);
  const moved = structuredClone(model);
  moved.flow.nodes[0].x += 80;
  moved.flow.nodes[0].y -= 20;
  assert.equal(systemModelFingerprint(moved), first.modelFingerprint);
  const analysisChanged = structuredClone(model);
  analysisChanged.analysis.dimensions.push({
    id: "temporary_analysis",
    label: "Temporary analysis",
    expression: "sink_burst / max(1, sink_base)",
    unit: "",
    description: ""
  });
  assert.equal(systemModelFingerprint(analysisChanged), first.modelFingerprint);

  const changed = structuredClone(model);
  changed.parameters.find((item) => item.id === "releaseConversion")!.value = 0.6;
  assert.notEqual(systemModelFingerprint(changed), first.modelFingerprint);
  const systemNode = {
    id: "system:test",
    type: "system",
    title: "Heat",
    subtitle: "",
    status: "active",
    data: { systemModel: model },
    createdAt: "fixture",
    updatedAt: "fixture"
  };
  const digestBefore = dependencyDigestForState({ nodes: [systemNode], edges: [] } as never, ["system:test"]);
  const movedNode = structuredClone(systemNode);
  (movedNode.data.systemModel as any).flow.nodes[0].x += 100;
  const digestMoved = dependencyDigestForState({ nodes: [movedNode], edges: [] } as never, ["system:test"]);
  assert.equal(digestMoved, digestBefore);
  const analysisNode = structuredClone(systemNode);
  (analysisNode.data.systemModel as any).analysis.views.push({
    id: "view_temporary",
    label: "Temporary",
    x: "source_heat",
    y: "sink_burst",
    lag: 0,
    note: ""
  });
  const digestAnalysis = dependencyDigestForState({ nodes: [analysisNode], edges: [] } as never, ["system:test"]);
  assert.equal(digestAnalysis, digestBefore);
  const tunedNode = structuredClone(systemNode);
  (tunedNode.data.systemModel as any).parameters[0].value = 150;
  const digestTuned = dependencyDigestForState({ nodes: [tunedNode], edges: [] } as never, ["system:test"]);
  assert.notEqual(digestTuned, digestBefore);
  const tuned = runSystemSimulation(changed);
  assert.ok(systemMetricValue(tuned, "sink_burst") > systemMetricValue(first, "sink_burst"));
  assert.equal(model.parameters.find((item) => item.id === "releaseConversion")!.value, 0.35);

  const sweep = runSystemSensitivity(model, "releaseConversion", 5);
  assert.equal(sweep.length, 5);
  assert.ok(sweep[0].metricValue < sweep[sweep.length - 1].metricValue);
  const dimensionSweep = runSystemSensitivity(model, "releaseConversion", 3, "dimension:release_share");
  assert.ok(dimensionSweep.at(-1)!.metricValue >= dimensionSweep[0].metricValue);
});

test("blank system model is runnable and does not mutate input", () => {
  const model = createBlankSystemModel("Blank economy");
  const before = structuredClone(model);
  const report = runSystemSimulation(model);
  assert.equal(report.completedTicks, 18);
  assert.equal(report.final.sinks.sink_total, 18);
  assert.deepEqual(model, before);
});

test("generic flow engine covers gate, delay, converter, drain and weighted split", () => {
  const model = createBlankSystemModel("Non-heat holdout");
  model.parameters[0].value = 1;
  model.flow.nodes = [
    { ...model.flow.nodes[0], id: "source", x: 20, y: 80 },
    {
      ...model.flow.nodes[2],
      id: "gate",
      kind: "gate",
      label: "Unlock at tick 3",
      condition: "t >= 3",
      x: 200,
      y: 80
    },
    {
      ...model.flow.nodes[2],
      id: "delay",
      kind: "delay",
      label: "One tick delay",
      delayTicks: 1,
      x: 360,
      y: 80
    },
    {
      ...model.flow.nodes[2],
      id: "converter",
      kind: "converter",
      label: "Double output",
      inputResource: "resource",
      outputResource: "score",
      ratio: 2,
      x: 520,
      y: 80
    },
    { ...model.flow.nodes[2], id: "sink", kind: "sink", label: "Score", resource: "score", x: 680, y: 80 },
    { ...model.flow.nodes[2], id: "drain", kind: "drain", label: "Loss", resource: "resource", x: 200, y: 220 }
  ];
  model.flow.edges = [
    { id: "edge_gate", from: "source", to: "gate", weight: 1, gain: 1, label: "" },
    { id: "edge_drain", from: "source", to: "drain", weight: 1, gain: 1, label: "" },
    { id: "edge_delay", from: "gate", to: "delay", weight: 1, gain: 1, label: "" },
    { id: "edge_converter", from: "delay", to: "converter", weight: 1, gain: 1, label: "" },
    { id: "edge_sink", from: "converter", to: "sink", weight: 1, gain: 1, label: "" }
  ];
  model.simulation.ticks = 5;
  const report = runSystemSimulation(model);
  assert.equal(report.completedTicks, 5);
  assert.equal(report.final.sinks.sink, 2);
  assert.equal(report.final.drains.drain, 2.5);
  assert.ok(report.diagnostics.some((item) => item.code === "SYS-GATE-BLOCKED"));
  assert.equal(report.diagnostics.some((item) => item.severity === "hard"), false);
});

test("system model compiles a Godot runtime contract without leaking canvas layout", () => {
  const model = createHeatLoopSystemModel();
  const compiled = compileSystemModel(model);
  assert.equal(compiled.files.length, 2);
  assert.equal(compiled.engineVersion, model.engineVersion);
  const manifest = JSON.parse(compiled.files.find((file) => file.language === "json")!.content);
  assert.equal(manifest.modelFingerprint, compiled.modelFingerprint);
  assert.equal("x" in manifest.flow.nodes[0], false);
  assert.match(compiled.files.find((file) => file.language === "gdscript")!.content, /validate_parameters/);
  assert.ok(compiled.notes.some((note) => note.includes("仍需 Godot 运行时适配器")));
});

test("graph revisions reject invalid system models and accept complete structured systems", () => {
  const database = new FoundryDatabase(":memory:");
  try {
    const graph = new GraphService(database);
    const project = graph.createProject("System schema gate");
    const invalid = createBlankSystemModel("Invalid model");
    invalid.flow.nodes[0].formula = "missingInput + 1";
    assert.throws(
      () =>
        graph.applyPatch(project.id, {
          id: "patch_invalid_system",
          baseRevision: project.revision,
          title: "Add invalid system",
          rationale: "must be rejected",
          confidence: 1,
          assumptions: [],
          operations: [
            {
              kind: "add_node",
              node: {
                id: "system_invalid",
                type: "system",
                title: "Invalid",
                subtitle: "",
                data: { systemModel: invalid }
              }
            }
          ]
        }),
      GraphValidationError
    );
    const valid = createBlankSystemModel("Valid model");
    const next = graph.applyPatch(project.id, {
      id: "patch_valid_system",
      baseRevision: project.revision,
      title: "Add valid system",
      rationale: "definitions and flow are executable",
      confidence: 1,
      assumptions: [],
      operations: [
        {
          kind: "add_node",
          node: {
            id: "system_valid",
            type: "system",
            title: "Valid",
            subtitle: "",
            data: { systemModel: valid }
          }
        }
      ]
    });
    assert.equal(next.project.revision, project.revision + 1);
    assert.equal(next.nodes.find((node) => node.id === "system_valid")?.type, "system");
  } finally {
    database.close();
  }
});
