import { z } from "zod";
import { compileExpression, SYSTEM_EXPRESSION_FUNCTIONS, type ExpressionScope, type ExpressionValue } from "./system-expression.js";

export const SYSTEM_MODEL_VERSION = 1;

const Identifier = z.string().trim().min(1).max(64).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "标识符只能使用字母、数字、下划线，且不能以数字开头。");
const FormulaText = z.string().trim().min(1).max(500);

export const SystemEnumSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  values: z.array(z.object({ id: Identifier, label: z.string().trim().min(1) })).min(1)
});

export const SystemAttributeSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  kind: z.enum(["number", "integer", "boolean", "enum", "formula"]),
  unit: z.string().default(""),
  defaultValue: z.union([z.number(), z.boolean(), z.string()]).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  enumId: Identifier.optional(),
  formula: FormulaText.optional(),
  description: z.string().default("")
});

export const SystemClassSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  description: z.string().default(""),
  fields: z.array(z.object({ attributeId: Identifier, value: z.union([z.number(), z.boolean(), z.string()]).optional() })).default([])
});

export const SystemParameterSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  attributeId: Identifier.optional(),
  value: z.number(),
  min: z.number().default(0),
  max: z.number().default(100),
  step: z.number().positive().default(1),
  unit: z.string().default(""),
  description: z.string().default("")
});

export const SystemFlowNodeSchema = z.object({
  id: Identifier,
  kind: z.enum(["source", "pool", "drain", "gate", "converter", "register", "delay", "sink"]),
  label: z.string().trim().min(1),
  description: z.string().default(""),
  resource: z.string().trim().min(1).default("value"),
  value: z.number().default(1),
  formula: FormulaText.optional(),
  initial: z.number().default(0),
  capacity: z.number().nonnegative().optional(),
  capacityFormula: FormulaText.optional(),
  emitFormula: FormulaText.optional(),
  condition: FormulaText.optional(),
  inputResource: z.string().trim().min(1).optional(),
  outputResource: z.string().trim().min(1).optional(),
  ratio: z.number().default(1),
  ratioFormula: FormulaText.optional(),
  delayTicks: z.number().int().min(0).max(100).default(1),
  unit: z.string().default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  x: z.number().default(40),
  y: z.number().default(40)
});

export const SystemFlowEdgeSchema = z.object({
  id: Identifier,
  from: Identifier,
  to: Identifier,
  weight: z.number().nonnegative().default(1),
  gain: z.number().nonnegative().default(1),
  formula: FormulaText.optional(),
  label: z.string().default("")
});

export const SystemAnalysisDimensionSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  expression: FormulaText,
  unit: z.string().default(""),
  description: z.string().default(""),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
});

export const SystemAnalysisViewSchema = z.object({
  id: Identifier,
  label: z.string().trim().min(1),
  x: z.string().trim().min(1),
  y: z.string().trim().min(1),
  lag: z.number().int().min(0).max(24).default(0),
  note: z.string().default("")
});

export const SystemModelSchema = z.object({
  schemaVersion: z.literal(SYSTEM_MODEL_VERSION),
  engineVersion: z.string().default("systems-v1"),
  name: z.string().trim().min(1).max(120),
  description: z.string().default(""),
  definitions: z.object({
    enums: z.array(SystemEnumSchema).default([]),
    attributes: z.array(SystemAttributeSchema).default([]),
    classes: z.array(SystemClassSchema).default([])
  }),
  parameters: z.array(SystemParameterSchema).default([]),
  flow: z.object({
    nodes: z.array(SystemFlowNodeSchema).default([]),
    edges: z.array(SystemFlowEdgeSchema).default([])
  }),
  analysis: z.object({
    dimensions: z.array(SystemAnalysisDimensionSchema).default([]),
    views: z.array(SystemAnalysisViewSchema).default([])
  }).default({ dimensions: [], views: [] }),
  simulation: z.object({
    ticks: z.number().int().min(1).max(2000).default(18),
    seed: z.number().int().default(1),
    note: z.string().default("")
  })
});

export type SystemModel = z.infer<typeof SystemModelSchema>;
export type SystemFlowNode = z.infer<typeof SystemFlowNodeSchema>;
export type SystemFlowEdge = z.infer<typeof SystemFlowEdgeSchema>;
export type SystemParameter = z.infer<typeof SystemParameterSchema>;
export type SystemAnalysisDimension = z.infer<typeof SystemAnalysisDimensionSchema>;
export type SystemAnalysisView = z.infer<typeof SystemAnalysisViewSchema>;
export type SystemDiagnostic = {
  code: string;
  severity: "hard" | "warning" | "advisory";
  title: string;
  message: string;
  nodeId?: string;
};
export type SystemTickSnapshot = {
  tick: number;
  registers: Record<string, number>;
  pools: Record<string, number>;
  sinks: Record<string, number>;
  drains: Record<string, number>;
  sources: Record<string, number>;
  outputs: Record<string, number>;
  dimensions: Record<string, number>;
};
export type SystemSimulationReport = {
  modelVersion: number;
  modelFingerprint: string;
  label: string;
  requestedTicks: number;
  completedTicks: number;
  diagnostics: SystemDiagnostic[];
  history: SystemTickSnapshot[];
  final: {
    registers: Record<string, number>;
    pools: Record<string, number>;
    sinks: Record<string, number>;
    drains: Record<string, number>;
    sources: Record<string, number>;
  };
  note: string;
};
export type SensitivityPoint = {
  parameterValue: number;
  metricValue: number;
  diagnostics: number;
};
export type SystemRelationshipPoint = { x: number; y: number; tick: number };
export type SystemRelationshipReport = {
  xRef: string;
  yRef: string;
  lag: number;
  points: SystemRelationshipPoint[];
  pearson: number | null;
  slope: number | null;
  intercept: number | null;
  rSquared: number | null;
  note: string;
};

type FlowBatch = Record<string, number>;

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableSerialize(object[key])}`)
    .join(",")}}`;
}

export function systemModelFingerprint(model: SystemModel): string {
  const semantic = SystemModelSchema.parse(model);
  // Canvas position and color are presentation metadata. Dragging a node must
  // never change the semantic digest that simulation evidence is bound to.
  for (const node of semantic.flow.nodes) {
    delete (node as Partial<SystemFlowNode>).x;
    delete (node as Partial<SystemFlowNode>).y;
    delete (node as Partial<SystemFlowNode>).color;
  }
  // Analysis dimensions and saved views are read-only post-processing. They
  // never feed back into flow execution, so they are excluded from runtime
  // evidence digest and may evolve without invalidating simulation proof.
  delete (semantic as Partial<SystemModel>).analysis;
  const text = stableSerialize(semantic);
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `sys_${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

function numberValue(value: ExpressionValue): number {
  if (typeof value === "number") return value;
  return value ? 1 : 0;
}

function truthy(value: ExpressionValue): boolean {
  return typeof value === "boolean" ? value : value !== 0;
}

function batchTotal(batch: FlowBatch): number {
  return Object.values(batch).reduce((sum, value) => sum + value, 0);
}

function addBatch(target: FlowBatch, resource: string, amount: number): void {
  if (!Number.isFinite(amount) || amount === 0) return;
  target[resource] = (target[resource] ?? 0) + amount;
}

function mergeBatch(target: FlowBatch, source: FlowBatch, multiplier = 1): void {
  for (const [resource, amount] of Object.entries(source)) addBatch(target, resource, amount * multiplier);
}

function attributeDefaults(model: SystemModel): ExpressionScope {
  const scope: ExpressionScope = { true: true, false: false };
  for (const attribute of model.definitions.attributes) {
    if (attribute.defaultValue !== undefined) scope[attribute.id] = attribute.defaultValue as ExpressionValue;
  }
  return scope;
}

function parameterScope(model: SystemModel): ExpressionScope {
  const scope = attributeDefaults(model);
  for (const attribute of model.definitions.attributes) {
    if (attribute.kind === "formula" && attribute.formula) {
      try {
        scope[attribute.id] = compileExpression(attribute.formula).evaluate(scope);
      } catch {
        // Cross-reference errors are reported by validateSystemModel.
      }
    }
  }
  for (const parameter of model.parameters) {
    scope[parameter.id] = parameter.value;
    if (parameter.attributeId) scope[parameter.attributeId] = parameter.value;
  }
  return scope;
}

function formulaFields(node: SystemFlowNode): Array<{ field: string; formula?: string }> {
  return [
    { field: "formula", formula: node.formula },
    { field: "capacityFormula", formula: node.capacityFormula },
    { field: "emitFormula", formula: node.emitFormula },
    { field: "condition", formula: node.condition },
    { field: "ratioFormula", formula: node.ratioFormula }
  ];
}

function validateFormulaReferences(
  source: string,
  allowed: Set<string>,
  diagnostics: SystemDiagnostic[],
  context: string,
  nodeId?: string
): void {
  try {
    const compiled = compileExpression(source);
    for (const identifier of compiled.identifiers) {
      if (!allowed.has(identifier) && identifier !== "true" && identifier !== "false") {
        diagnostics.push({
          code: "SYS-UNKNOWN-REFERENCE",
          severity: "hard",
          title: "公式引用不存在",
          message: `${context}引用了未定义变量“${identifier}”。`,
          nodeId
        });
      }
    }
    for (const fn of compiled.functions) {
      if (!SYSTEM_EXPRESSION_FUNCTIONS.includes(fn)) {
        diagnostics.push({
          code: "SYS-UNKNOWN-FUNCTION",
          severity: "hard",
          title: "公式函数未注册",
          message: `${context}使用了未知函数“${fn}”。`,
          nodeId
        });
      }
    }
  } catch (error) {
    diagnostics.push({
      code: "SYS-FORMULA",
      severity: "hard",
      title: "公式无法解析",
      message: `${context}：${error instanceof Error ? error.message : String(error)}`,
      nodeId
    });
  }
}

export function validateSystemModel(input: SystemModel): SystemDiagnostic[] {
  const model = SystemModelSchema.parse(input);
  const diagnostics: SystemDiagnostic[] = [];
  const duplicateCheck = (label: string, ids: string[]) => {
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    for (const id of new Set(duplicates)) {
      diagnostics.push({
        code: "SYS-DUPLICATE-ID",
        severity: "hard",
        title: `${label}标识重复`,
        message: `“${id}”出现了多次，引用会产生歧义。`
      });
    }
  };
  duplicateCheck("枚举", model.definitions.enums.map((item) => item.id));
  duplicateCheck("属性", model.definitions.attributes.map((item) => item.id));
  duplicateCheck("类", model.definitions.classes.map((item) => item.id));
  duplicateCheck("参数", model.parameters.map((item) => item.id));
  duplicateCheck("节点", model.flow.nodes.map((item) => item.id));
  duplicateCheck("连线", model.flow.edges.map((item) => item.id));
  duplicateCheck("分析维度", model.analysis.dimensions.map((item) => item.id));
  duplicateCheck("分析视图", model.analysis.views.map((item) => item.id));
  const enumIds = new Set(model.definitions.enums.map((item) => item.id));
  const attributeIds = new Set(model.definitions.attributes.map((item) => item.id));
  const parameterIds = new Set(model.parameters.map((item) => item.id));
  const registerIds = new Set(model.flow.nodes.filter((node) => node.kind === "register").map((node) => node.id));
  const poolIds = new Set(model.flow.nodes.filter((node) => node.kind === "pool").map((node) => node.id));
  const nodeIds = new Set(model.flow.nodes.map((node) => node.id));
  const statefulNodeIds = new Set(
    model.flow.nodes
      .filter((node) => ["pool", "register", "sink", "drain", "source"].includes(node.kind))
      .map((node) => node.id)
  );

  for (const attribute of model.definitions.attributes) {
    if (attribute.kind === "enum" && (!attribute.enumId || !enumIds.has(attribute.enumId))) {
      diagnostics.push({
        code: "SYS-ENUM-REFERENCE",
        severity: "hard",
        title: "枚举属性缺少类型",
        message: `属性“${attribute.label}”引用了不存在的枚举。`
      });
    }
    if (attribute.min !== undefined && attribute.max !== undefined && attribute.min > attribute.max) {
      diagnostics.push({
        code: "SYS-RANGE",
        severity: "hard",
        title: "属性范围倒置",
        message: `属性“${attribute.label}”的最小值大于最大值。`
      });
    }
  }
  for (const systemClass of model.definitions.classes) {
    for (const field of systemClass.fields) {
      if (!attributeIds.has(field.attributeId)) {
        diagnostics.push({
          code: "SYS-CLASS-FIELD",
          severity: "hard",
          title: "类字段引用不存在",
          message: `类“${systemClass.label}”引用了不存在的属性“${field.attributeId}”。`
        });
      }
    }
  }
  for (const parameter of model.parameters) {
    if (parameter.attributeId && !attributeIds.has(parameter.attributeId)) {
      diagnostics.push({
        code: "SYS-PARAM-ATTRIBUTE",
        severity: "hard",
        title: "调参参数引用不存在",
        message: `参数“${parameter.label}”引用了不存在的属性“${parameter.attributeId}”。`
      });
    }
    if (parameter.min > parameter.max || parameter.value < parameter.min || parameter.value > parameter.max) {
      diagnostics.push({
        code: "SYS-PARAM-RANGE",
        severity: "hard",
        title: "参数越界",
        message: `参数“${parameter.label}”当前值或范围无效。`
      });
    }
  }

  const allowedWithoutLocals = new Set<string>([
    ...attributeIds,
    ...parameterIds,
    ...registerIds,
    ...poolIds,
    ...statefulNodeIds,
    "t"
  ]);
  for (const attribute of model.definitions.attributes.filter((item) => item.kind === "formula")) {
    if (!attribute.formula) {
      diagnostics.push({
        code: "SYS-FORMULA-MISSING",
        severity: "hard",
        title: "派生属性缺少公式",
        message: `属性“${attribute.label}”设置为公式类型，但没有填写表达式。`
      });
    } else {
      validateFormulaReferences(attribute.formula, allowedWithoutLocals, diagnostics, `派生属性“${attribute.label}”`);
    }
  }
  for (const node of model.flow.nodes) {
    const localAllowed = new Set([...allowedWithoutLocals, "input", "balance", "overflow"]);
    for (const field of formulaFields(node)) {
      if (field.formula) validateFormulaReferences(field.formula, localAllowed, diagnostics, `节点“${node.label}”的 ${field.field}`, node.id);
    }
    if (node.kind === "gate" && !node.condition) {
      diagnostics.push({
        code: "SYS-GATE-CONDITION",
        severity: "hard",
        title: "门缺少条件",
        message: `门“${node.label}”必须定义通过条件。`,
        nodeId: node.id
      });
    }
    if (node.kind === "register" && !node.formula) {
      diagnostics.push({
        code: "SYS-REGISTER-FORMULA",
        severity: "hard",
        title: "寄存器缺少公式",
        message: `寄存器“${node.label}”必须定义每回合更新公式。`,
        nodeId: node.id
      });
    }
    if (node.kind === "converter" && !node.outputResource) {
      diagnostics.push({
        code: "SYS-CONVERTER-OUTPUT",
        severity: "hard",
        title: "转换器缺少产出资源",
        message: `转换器“${node.label}”必须指定输出资源。`,
        nodeId: node.id
      });
    }
  }
  for (const edge of model.flow.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      diagnostics.push({
        code: "SYS-EDGE-ENDPOINT",
        severity: "hard",
        title: "连线端点不存在",
        message: `连线“${edge.id}”引用了不存在的节点。`
      });
    }
    if (edge.from === edge.to) {
      diagnostics.push({
        code: "SYS-SELF-LOOP",
        severity: "hard",
        title: "节点不能连接自身",
        message: `节点“${edge.from}”形成了自环。`,
        nodeId: edge.from
      });
    }
    if (edge.formula) {
      validateFormulaReferences(edge.formula, allowedWithoutLocals, diagnostics, `连线“${edge.label || edge.id}”`);
    }
  }
  const dimensionAllowed = new Set<string>([
    "t",
    "true",
    "false",
    ...attributeIds,
    ...parameterIds,
    ...nodeIds
  ]);
  for (const dimension of model.analysis.dimensions) {
    validateFormulaReferences(dimension.expression, dimensionAllowed, diagnostics, `分析维度“${dimension.label}”`);
    dimensionAllowed.add(dimension.id);
  }
  const metricReferences = new Set<string>([
    ...nodeIds,
    ...model.analysis.dimensions.map((dimension) => `dimension:${dimension.id}`)
  ]);
  for (const view of model.analysis.views) {
    if (!metricReferences.has(view.x) || !metricReferences.has(view.y)) {
      diagnostics.push({
        code: "SYS-ANALYSIS-VIEW",
        severity: "hard",
        title: "分析视图引用了不存在的变量",
        message: `视图“${view.label}”的 X 或 Y 维度已经不存在，请重新选择。`
      });
    }
  }

  const indegree = new Map(model.flow.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of model.flow.edges) {
    if (!indegree.has(edge.from) || !indegree.has(edge.to)) continue;
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }
  const queue = [...indegree.entries()].filter(([, count]) => count === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift()!;
    visited += 1;
    for (const target of outgoing.get(id) ?? []) {
      const next = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, next);
      if (next === 0) queue.push(target);
    }
  }
  if (visited !== model.flow.nodes.length) {
    diagnostics.push({
      code: "SYS-CYCLE",
      severity: "hard",
      title: "数值流存在环",
      message: "首版数值流要求有向无环。需要循环状态时请使用寄存器公式或延迟节点，避免同回合无限反馈。"
    });
  }
  return diagnostics;
}

function topologicalOrder(model: SystemModel): SystemFlowNode[] {
  const indegree = new Map(model.flow.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of model.flow.edges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }
  const queue = model.flow.nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const target of outgoing.get(id) ?? []) {
      const next = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, next);
      if (next === 0) queue.push(target);
    }
  }
  const byId = new Map(model.flow.nodes.map((node) => [node.id, node]));
  return order.map((id) => byId.get(id)!);
}

function evaluateNodeFormula(node: SystemFlowNode, scope: ExpressionScope, fallback: number): number {
  if (!node.formula) return fallback;
  return numberValue(compileExpression(node.formula).evaluate(scope));
}

export function runSystemSimulation(input: SystemModel): SystemSimulationReport {
  const model = SystemModelSchema.parse(input);
  const diagnostics = validateSystemModel(model);
  const fingerprint = systemModelFingerprint(model);
  const hard = diagnostics.some((item) => item.severity === "hard");
  const history: SystemTickSnapshot[] = [];
  const registers = Object.fromEntries(
    model.flow.nodes.filter((node) => node.kind === "register").map((node) => [node.id, Math.max(0, node.initial)])
  );
  const pools = Object.fromEntries(
    model.flow.nodes.filter((node) => node.kind === "pool").map((node) => [node.id, Math.max(0, node.initial)])
  );
  const sinks = Object.fromEntries(model.flow.nodes.filter((node) => node.kind === "sink").map((node) => [node.id, 0]));
  const drains = Object.fromEntries(model.flow.nodes.filter((node) => node.kind === "drain").map((node) => [node.id, 0]));
  const sources = Object.fromEntries(model.flow.nodes.filter((node) => node.kind === "source").map((node) => [node.id, 0]));
  const delays = new Map<string, Array<{ dueTick: number; batch: FlowBatch }>>();
  const outgoingByNode = new Map<string, SystemFlowEdge[]>();
  for (const edge of model.flow.edges) outgoingByNode.set(edge.from, [...(outgoingByNode.get(edge.from) ?? []), edge]);
  const order = hard ? [] : topologicalOrder(model);

  const buildScope = (tick: number, extra: ExpressionScope = {}): ExpressionScope => ({
    ...parameterScope(model),
    ...registers,
    ...pools,
    ...sinks,
    ...drains,
    ...sources,
    t: tick,
    ...extra
  });

  for (let tick = 1; tick <= model.simulation.ticks && !hard; tick += 1) {
    try {
      const previousScope = buildScope(tick);
      const nextRegisters: Record<string, number> = { ...registers };
      for (const node of model.flow.nodes.filter((item) => item.kind === "register")) {
        const value = evaluateNodeFormula(node, previousScope, node.value);
        if (!Number.isFinite(value)) throw new Error(`寄存器“${node.label}”产生非有限值。`);
        nextRegisters[node.id] = value;
      }
      Object.assign(registers, nextRegisters);

      const incoming = new Map<string, FlowBatch>();
      const outputs: Record<string, number> = {};
      for (const node of order) {
        const input = incoming.get(node.id) ?? {};
        const inputAmount = batchTotal(input);
        const scope = buildScope(tick, {
          input: inputAmount,
          balance: pools[node.id] ?? 0,
          overflow: 0
        });
        let output: FlowBatch = {};

        if (node.kind === "source") {
          const amount = Math.max(0, evaluateNodeFormula(node, scope, node.value));
          addBatch(output, node.resource, amount);
          sources[node.id] = (sources[node.id] ?? 0) + amount;
        } else if (node.kind === "pool") {
          const beforeCapacity = (pools[node.id] ?? 0) + inputAmount;
          const capacityValue = node.capacityFormula
            ? numberValue(compileExpression(node.capacityFormula).evaluate(scope))
            : node.capacity;
          const capacity = capacityValue === undefined ? Number.POSITIVE_INFINITY : Math.max(0, capacityValue);
          const overflow = Math.max(0, beforeCapacity - capacity);
          const balance = Math.min(beforeCapacity, capacity);
          pools[node.id] = balance;
          if (overflow > 1e-9) {
            diagnostics.push({
              code: "SYS-POOL-OVERFLOW",
              severity: "warning",
              title: "资源池溢出",
              message: `第 ${tick} 回合，池“${node.label}”溢出 ${overflow.toFixed(2)} ${node.unit}。`,
              nodeId: node.id
            });
          }
          const emitScope = buildScope(tick, { input: inputAmount, balance, overflow });
          const amount = node.emitFormula
            ? Math.max(0, numberValue(compileExpression(node.emitFormula).evaluate(emitScope)))
            : 0;
          const emitted = Math.min(balance, amount);
          pools[node.id] = balance - emitted;
          addBatch(output, node.resource, emitted);
        } else if (node.kind === "gate") {
          const passed = node.condition ? truthy(compileExpression(node.condition).evaluate(scope)) : true;
          if (passed) output = { ...input };
          else {
            diagnostics.push({
              code: "SYS-GATE-BLOCKED",
              severity: "advisory",
              title: "门在本回合阻断流量",
              message: `第 ${tick} 回合，门“${node.label}”阻断了 ${inputAmount.toFixed(2)} 单位流量。`,
              nodeId: node.id
            });
          }
        } else if (node.kind === "converter") {
          const ratio = node.ratioFormula
            ? numberValue(compileExpression(node.ratioFormula).evaluate(scope))
            : node.ratio;
          const amount = Math.max(0, inputAmount * ratio);
          addBatch(output, node.outputResource ?? node.resource, amount);
        } else if (node.kind === "register") {
          if (outgoingByNode.has(node.id)) addBatch(output, node.resource, Math.max(0, registers[node.id] ?? 0));
        } else if (node.kind === "delay") {
          const queue = delays.get(node.id) ?? [];
          if (node.delayTicks === 0) {
            output = { ...input };
          } else {
            if (inputAmount > 0) queue.push({ dueTick: tick + node.delayTicks, batch: { ...input } });
            const due = queue.filter((entry) => entry.dueTick <= tick);
            delays.set(
              node.id,
              queue.filter((entry) => entry.dueTick > tick)
            );
            for (const entry of due) mergeBatch(output, entry.batch);
          }
        } else if (node.kind === "drain") {
          drains[node.id] = (drains[node.id] ?? 0) + inputAmount;
        } else {
          sinks[node.id] = (sinks[node.id] ?? 0) + inputAmount;
        }

        const totalOutput = batchTotal(output);
        outputs[node.id] = totalOutput;
        const outgoing = outgoingByNode.get(node.id) ?? [];
        if (totalOutput > 0 && outgoing.length) {
          const edgeValues = outgoing.map((edge) => {
            const computed = edge.formula
              ? numberValue(compileExpression(edge.formula).evaluate(scope))
              : edge.gain;
            return Math.max(0, edge.weight * computed);
          });
          const totalWeight = edgeValues.reduce((sum, value) => sum + value, 0);
          if (totalWeight <= 0) continue;
          outgoing.forEach((edge, index) => {
            const targetBatch = incoming.get(edge.to) ?? {};
            mergeBatch(targetBatch, output, edgeValues[index] / totalWeight);
            incoming.set(edge.to, targetBatch);
          });
        }
      }
      for (const key of Object.keys(registers)) {
        if (!Number.isFinite(registers[key])) throw new Error(`寄存器 ${key} 出现非有限值。`);
      }
      const dimensionValues: Record<string, number> = {};
      for (const dimension of model.analysis.dimensions) {
        const value = numberValue(
          compileExpression(dimension.expression).evaluate({
            ...parameterScope(model),
            ...outputs,
            ...registers,
            ...pools,
            ...sinks,
            ...drains,
            ...dimensionValues,
            t: tick
          })
        );
        if (!Number.isFinite(value)) throw new Error(`分析维度“${dimension.label}”产生非有限值。`);
        dimensionValues[dimension.id] = value;
      }
      history.push({
        tick,
        registers: { ...registers },
        pools: { ...pools },
        sinks: { ...sinks },
        drains: { ...drains },
        sources: { ...sources },
        outputs,
        dimensions: dimensionValues
      });
    } catch (error) {
      diagnostics.push({
        code: "SYS-RUNTIME",
        severity: "hard",
        title: "模拟运行失败",
        message: `第 ${tick} 回合：${error instanceof Error ? error.message : String(error)}`
      });
      break;
    }
  }

  if (model.flow.nodes.length && !model.flow.nodes.some((node) => node.kind === "source")) {
    diagnostics.push({
      code: "SYS-NO-SOURCE",
      severity: "warning",
      title: "模型没有流量来源",
      message: "没有 Source 节点时，资源池与寄存器不会从外部获得新流量。"
    });
  }
  if (model.flow.nodes.some((node) => node.kind === "sink") && !Object.values(sinks).some((value) => value > 0) && !hard) {
    diagnostics.push({
      code: "SYS-EMPTY-SINK",
      severity: "warning",
      title: "终局指标没有收到流量",
      message: "模拟结束时没有任何 Sink 收到数值，请检查门条件、转换器或连线方向。"
    });
  }
  const seenDiagnostics = new Set<string>();
  const deduped = diagnostics.filter((item) => {
    const key = `${item.code}:${item.nodeId ?? ""}:${item.title}`;
    if (seenDiagnostics.has(key)) return false;
    seenDiagnostics.add(key);
    return true;
  });

  return {
    modelVersion: SYSTEM_MODEL_VERSION,
    modelFingerprint: fingerprint,
    label: model.name,
    requestedTicks: model.simulation.ticks,
    completedTicks: history.length,
    diagnostics: deduped,
    history,
    final: {
      registers: { ...registers },
      pools: { ...pools },
      sinks: { ...sinks },
      drains: { ...drains },
      sources: { ...sources }
    },
    note: "确定性数值模拟只用于暴露规则退化、支配策略与参数敏感性，不代表真实玩家体验。"
  };
}

export function systemMetricValue(report: SystemSimulationReport, nodeId: string): number {
  const series = systemMetricSeries(report, nodeId);
  return series[series.length - 1] ?? 0;
}

export function systemMetricSeries(
  report: SystemSimulationReport,
  reference: string
): number[] {
  const dimensionId = reference.startsWith("dimension:") ? reference.slice("dimension:".length) : null;
  return report.history.map((snapshot) => {
    if (dimensionId) return snapshot.dimensions[dimensionId] ?? 0;
    if (reference in snapshot.registers) return snapshot.registers[reference];
    if (reference in snapshot.pools) return snapshot.pools[reference];
    if (reference in snapshot.sinks) return snapshot.sinks[reference];
    if (reference in snapshot.drains) return snapshot.drains[reference];
    return snapshot.outputs[reference] ?? 0;
  });
}

export function analyzeSystemRelationship(
  report: SystemSimulationReport,
  xRef: string,
  yRef: string,
  lag = 0
): SystemRelationshipReport {
  const xSeries = systemMetricSeries(report, xRef);
  const ySeries = systemMetricSeries(report, yRef);
  const offset = Math.max(0, Math.min(Math.round(lag), Math.max(0, report.history.length - 1)));
  const length = report.history.length - offset;
  const points: SystemRelationshipPoint[] = [];
  for (let index = 0; index < length; index += 1) {
    points.push({ tick: index + 1, x: xSeries[index] ?? 0, y: ySeries[index + offset] ?? 0 });
  }
  if (points.length < 2) {
    return {
      xRef,
      yRef,
      lag: offset,
      points,
      pearson: null,
      slope: null,
      intercept: null,
      rSquared: null,
      note: "至少需要两个回合的数据点才能分析关系。"
    };
  }
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const covariance = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const varianceX = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const varianceY = points.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0);
  const denominator = Math.sqrt(varianceX * varianceY);
  const pearson = denominator > 1e-12 ? covariance / denominator : null;
  const slope = varianceX > 1e-12 ? covariance / varianceX : null;
  const intercept = slope === null ? null : meanY - slope * meanX;
  const rSquared = pearson === null ? null : pearson * pearson;
  return {
    xRef,
    yRef,
    lag: offset,
    points,
    pearson,
    slope,
    intercept,
    rSquared,
    note:
      points.length < 5
        ? "样本点较少，只能作为探索提示，不能据此宣称稳定因果。"
        : "相关不等于因果；两个累计 Sink 的共同增长尤其容易产生伪相关。回归只描述这条模拟轨迹，需改变参数或规则后复验。"
  };
}

export function runSystemSensitivity(
  input: SystemModel,
  parameterId: string,
  steps = 7,
  metricNodeId?: string
): SensitivityPoint[] {
  const model = SystemModelSchema.parse(input);
  const parameter = model.parameters.find((item) => item.id === parameterId);
  if (!parameter) throw new Error(`Unknown parameter: ${parameterId}`);
  const explicitMetric = metricNodeId;
  const explicitDimension = explicitMetric?.startsWith("dimension:")
    ? explicitMetric.slice("dimension:".length)
    : null;
  if (explicitDimension && !model.analysis.dimensions.some((item) => item.id === explicitDimension)) {
    throw new Error(`Unknown analysis dimension: ${explicitDimension}`);
  }
  const metricNode =
    (explicitMetric && !explicitDimension
      ? model.flow.nodes.find((node) => node.id === explicitMetric)
      : undefined) ??
    model.flow.nodes.find((node) => node.kind === "sink") ??
    model.flow.nodes.find((node) => node.kind === "register");
  const metricReference = explicitMetric ?? metricNode?.id;
  if (!metricReference) throw new Error("模型需要一个 Sink、Register 或分析维度作为敏感性指标。");
  const samples = Math.max(2, Math.min(21, Math.round(steps)));
  const points: SensitivityPoint[] = [];
  for (let index = 0; index < samples; index += 1) {
    const value = parameter.min + ((parameter.max - parameter.min) * index) / (samples - 1);
    const variant = structuredClone(model);
    variant.parameters.find((item) => item.id === parameterId)!.value = Number(value.toFixed(4));
    const report = runSystemSimulation(variant);
    points.push({
      parameterValue: Number(value.toFixed(4)),
      metricValue: Number(systemMetricValue(report, metricReference).toFixed(4)),
      diagnostics: report.diagnostics.filter((item) => item.severity === "hard").length
    });
  }
  return points;
}

export function createBlankSystemModel(name: string): SystemModel {
  return SystemModelSchema.parse({
    schemaVersion: SYSTEM_MODEL_VERSION,
    name,
    description: "",
    definitions: {
      enums: [],
      attributes: [
        { id: "inputRate", label: "每回合输入", kind: "number", unit: "单位", defaultValue: 1, min: 0, max: 100, step: 1, description: "" }
      ],
      classes: []
    },
    parameters: [
      { id: "inputRate", label: "输入速率", attributeId: "inputRate", value: 1, min: 0, max: 20, step: 1, unit: "单位", description: "Source 每回合向资源池注入的数量。" }
    ],
    flow: {
      nodes: [
        { id: "source_input", kind: "source", label: "输入源", resource: "resource", formula: "inputRate", value: 1, initial: 0, ratio: 1, delayTicks: 1, x: 36, y: 150, unit: "单位" },
        { id: "pool_main", kind: "pool", label: "主资源池", resource: "resource", emitFormula: "balance", value: 1, initial: 0, ratio: 1, delayTicks: 1, x: 230, y: 150, unit: "单位" },
        { id: "sink_total", kind: "sink", label: "累计产出", resource: "resource", value: 1, initial: 0, ratio: 1, delayTicks: 1, x: 424, y: 150, unit: "单位" }
      ],
      edges: [
        { id: "edge_input_pool", from: "source_input", to: "pool_main", weight: 1, gain: 1, label: "" },
        { id: "edge_pool_sink", from: "pool_main", to: "sink_total", weight: 1, gain: 1, label: "" }
      ]
    },
    simulation: { ticks: 18, seed: 1, note: "" }
  });
}

export function createHeatLoopSystemModel(): SystemModel {
  return SystemModelSchema.parse({
    schemaVersion: SYSTEM_MODEL_VERSION,
    name: "余烬热量循环 · 系统数值模型",
    description: "把每次行动的蓄热、阈值释放、过热浪费与基础输出放在同一套可模拟、可调参的模型里。",
    definitions: {
      enums: [
        {
          id: "heat_state",
          label: "热量状态",
          values: [
            { id: "safe", label: "安全" },
            { id: "release_ready", label: "可释放" },
            { id: "danger", label: "危险" }
          ]
        }
      ],
      attributes: [
        { id: "heatMax", label: "热量上限", kind: "number", unit: "heat", defaultValue: 100, min: 50, max: 200, step: 5, description: "玩家可承受的最大热量。" },
        { id: "heatPerAttack", label: "每次攻击蓄热", kind: "number", unit: "heat", defaultValue: 24, min: 4, max: 60, step: 1, description: "每次行动注入热量池的数量。" },
        { id: "releaseThreshold", label: "释放阈值", kind: "number", unit: "heat", defaultValue: 60, min: 20, max: 100, step: 1, description: "池达到该值时允许释放。" },
        { id: "attackDamage", label: "基础伤害", kind: "number", unit: "dmg", defaultValue: 10, min: 1, max: 40, step: 1, description: "未释放时每次行动的保底伤害。" },
        { id: "releaseBonus", label: "释放收益", kind: "number", unit: "dmg", defaultValue: 30, min: 0, max: 100, step: 1, description: "设计期望中的释放收益，用于定义与产品沟通。" },
        { id: "releaseConversion", label: "热量转化率", kind: "number", unit: "dmg/heat", defaultValue: 0.35, min: 0.05, max: 1, step: 0.05, description: "释放时每点热量转换为伤害的比率。" },
        { id: "releaseEnabled", label: "允许主动释放", kind: "boolean", defaultValue: true, description: "关闭后热量池不会自动触发释放。" }
      ],
      classes: [
        {
          id: "Player",
          label: "玩家",
          description: "承载角色战斗数值与成长目标的实体。",
          fields: [
            { attributeId: "heatMax", value: 100 },
            { attributeId: "attackDamage", value: 10 },
            { attributeId: "releaseThreshold", value: 60 }
          ]
        },
        {
          id: "Encounter",
          label: "遭遇",
          description: "定义压力输入与释放兑现规则。",
          fields: [
            { attributeId: "heatPerAttack", value: 24 },
            { attributeId: "releaseConversion", value: 0.35 },
            { attributeId: "releaseBonus", value: 30 }
          ]
        }
      ]
    },
    parameters: [
      { id: "heatMax", label: "热量上限", attributeId: "heatMax", value: 100, min: 60, max: 180, step: 5, unit: "heat", description: "资源池容量。" },
      { id: "heatPerAttack", label: "每次攻击蓄热", attributeId: "heatPerAttack", value: 24, min: 8, max: 50, step: 1, unit: "heat", description: "每回合注入量。" },
      { id: "releaseThreshold", label: "释放阈值", attributeId: "releaseThreshold", value: 60, min: 24, max: 100, step: 2, unit: "heat", description: "达到后清空热量并转化为伤害。" },
      { id: "attackDamage", label: "基础伤害", attributeId: "attackDamage", value: 10, min: 2, max: 30, step: 1, unit: "dmg", description: "独立于释放的稳定输出。" },
      { id: "releaseConversion", label: "热量转化率", attributeId: "releaseConversion", value: 0.35, min: 0.1, max: 0.8, step: 0.05, unit: "dmg/heat", description: "越高越鼓励蓄满后释放。" }
    ],
    flow: {
      nodes: [
        { id: "source_heat", kind: "source", label: "每回合蓄热", description: "每次玩家行动向热量池注入压力。", resource: "heat", formula: "heatPerAttack", value: 24, initial: 0, ratio: 1, delayTicks: 1, unit: "heat", color: "#ff8950", x: 36, y: 62 },
        { id: "pool_heat", kind: "pool", label: "热量池", description: "达到阈值后会释放并清空；超过上限的部分视为溢出。", resource: "heat", capacityFormula: "heatMax", emitFormula: "releaseEnabled && balance >= releaseThreshold ? balance : 0", value: 1, initial: 0, ratio: 1, delayTicks: 1, unit: "heat", color: "#e6c56f", x: 230, y: 62 },
        { id: "converter_release", kind: "converter", label: "释放兑现", description: "把蓄积的热量按转化率变成爆发伤害。", resource: "heat", inputResource: "heat", outputResource: "damage", ratioFormula: "releaseConversion", value: 1, initial: 0, ratio: 1, delayTicks: 1, unit: "dmg", color: "#69c6e8", x: 424, y: 62 },
        { id: "sink_burst", kind: "sink", label: "释放伤害", description: "主动释放累计造成的伤害。", resource: "damage", value: 1, initial: 0, ratio: 1, delayTicks: 1, unit: "dmg", color: "#8fd7a1", x: 424, y: 170 },
        { id: "source_base", kind: "source", label: "基础攻击", description: "每次行动提供稳定基础输出。", resource: "damage", formula: "attackDamage", value: 10, initial: 0, ratio: 1, delayTicks: 1, unit: "dmg", color: "#ff8950", x: 36, y: 170 },
        { id: "sink_base", kind: "sink", label: "基础伤害", description: "不依赖释放的稳定累计伤害。", resource: "damage", value: 1, initial: 0, ratio: 1, delayTicks: 1, unit: "dmg", color: "#8fd7a1", x: 230, y: 170 },
        { id: "register_dps", kind: "register", label: "平均每回合伤害", description: "实时派生指标，随基础伤害与释放伤害一起更新。", resource: "damage", formula: "(sink_base + sink_burst) / max(1, t)", value: 0, initial: 0, ratio: 1, delayTicks: 1, unit: "dmg/turn", color: "#b7d1df", x: 230, y: 278 }
      ],
      edges: [
        { id: "edge_heat_pool", from: "source_heat", to: "pool_heat", weight: 1, gain: 1, label: "蓄热" },
        { id: "edge_pool_release", from: "pool_heat", to: "converter_release", weight: 1, gain: 1, label: "达到阈值" },
        { id: "edge_release_burst", from: "converter_release", to: "sink_burst", weight: 1, gain: 1, label: "爆发伤害" },
        { id: "edge_base_damage", from: "source_base", to: "sink_base", weight: 1, gain: 1, label: "基础伤害" }
      ]
    },
    analysis: {
      dimensions: [
        {
          id: "release_share",
          label: "释放伤害占比",
          expression: "100 * sink_burst / max(1, sink_base + sink_burst)",
          unit: "%",
          description: "释放伤害在总输出中的占比；越高说明玩法越依赖兑现窗口。",
          color: "#69c6e8"
        },
        {
          id: "damage_per_heat",
          label: "每点蓄热产出",
          expression: "sink_burst / max(1, source_heat)",
          unit: "dmg/heat",
          description: "投入热量最终转成释放伤害的效率。",
          color: "#e6c56f"
        }
      ],
      views: [
        {
          id: "view_dps_burst",
          label: "平均输出 → 释放伤害（滞后 1 回合）",
          x: "register_dps",
          y: "sink_burst",
          lag: 1,
          note: "观察累计释放伤害是否跟随平均每回合伤害变化。"
        },
        {
          id: "view_release_share",
          label: "释放占比 → 释放伤害",
          x: "dimension:release_share",
          y: "sink_burst",
          lag: 0,
          note: "检查结构占比与实际累计输出是否一致。"
        }
      ]
    },
    simulation: {
      ticks: 18,
      seed: 1,
      note: "用于比较蓄热速率、阈值与转化率对释放伤害和总输出的影响。"
    }
  });
}
