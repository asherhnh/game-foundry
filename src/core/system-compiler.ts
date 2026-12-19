import {
  SystemModelSchema,
  systemModelFingerprint,
  type SystemModel
} from "./system-model.js";

export type CompiledSystemFile = {
  path: string;
  language: "json" | "gdscript";
  content: string;
};

export type CompiledSystemContract = {
  engineVersion: string;
  modelFingerprint: string;
  notes: string[];
  files: CompiledSystemFile[];
};

function gdLiteral(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(gdLiteral).join(", ")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.entries(object)
    .map(([key, entry]) => `${JSON.stringify(key)}: ${gdLiteral(entry)}`)
    .join(", ")}}`;
}

export function compileSystemModel(input: SystemModel): CompiledSystemContract {
  const model = SystemModelSchema.parse(input);
  const fingerprint = systemModelFingerprint(model);
  const attributeDefaults = Object.fromEntries(
    model.definitions.attributes
      .filter((item) => item.defaultValue !== undefined)
      .map((item) => [item.id, item.defaultValue])
  );
  const parameterLimits = Object.fromEntries(
    model.parameters.map((item) => [
      item.id,
      { min: item.min, max: item.max, step: item.step, attribute: item.attributeId ?? item.id }
    ])
  );
  const manifest = {
    schemaVersion: model.schemaVersion,
    engineVersion: model.engineVersion,
    modelFingerprint: fingerprint,
    name: model.name,
    definitions: {
      enums: model.definitions.enums,
      attributes: model.definitions.attributes,
      classes: model.definitions.classes
    },
    parameters: model.parameters,
    flow: {
      nodes: model.flow.nodes.map(({ x: _x, y: _y, color: _color, ...node }) => node),
      edges: model.flow.edges
    },
    analysis: model.analysis,
    simulation: model.simulation
  };
  const gdscript = `extends RefCounted
## Generated from Game Foundry SystemModel. Do not hand-edit constants.

const ENGINE_VERSION := ${gdLiteral(model.engineVersion)}
const MODEL_FINGERPRINT := ${gdLiteral(fingerprint)}
const ATTRIBUTE_DEFAULTS := ${gdLiteral(attributeDefaults)}
const PARAMETER_LIMITS := ${gdLiteral(parameterLimits)}

static func validate_parameters(parameters: Dictionary) -> Array[String]:
\tvar errors: Array[String] = []
\tfor parameter_id in PARAMETER_LIMITS:
\t\tif not parameters.has(parameter_id):
\t\t\terrors.append("missing parameter: " + str(parameter_id))
\t\t\tcontinue
\t\tvar value = float(parameters[parameter_id])
\t\tvar limit: Dictionary = PARAMETER_LIMITS[parameter_id]
\t\tif value < float(limit["min"]) or value > float(limit["max"]):
\t\t\terrors.append("parameter out of range: " + str(parameter_id))
\treturn errors
`;
  return {
    engineVersion: model.engineVersion,
    modelFingerprint: fingerprint,
    notes: [
      "已生成数据结构、参数边界与模型清单的 Godot 契约。",
      "公式求值与 tick 顺序仍需 Godot 运行时适配器并对账后才能记录为实机证据。"
    ],
    files: [
      { path: `generated/systems/${fingerprint}/model_manifest.json`, language: "json", content: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: `generated/systems/${fingerprint}/runtime_contract.gd`, language: "gdscript", content: gdscript }
    ]
  };
}
