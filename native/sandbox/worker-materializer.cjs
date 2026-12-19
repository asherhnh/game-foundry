const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const bundle = JSON.parse(fs.readFileSync("worker-bundle.json", "utf8"));
if (!bundle || !Array.isArray(bundle.files) || bundle.files.length < 1 || bundle.files.length > 20) {
  throw new Error("Invalid worker bundle.");
}

const allowed = ["game/"];
const normalized = [];
const seen = new Set();
for (const file of bundle.files) {
  const raw = typeof file.path === "string" ? file.path.replace(/\\/g, "/").replace(/^\.\//, "") : "";
  const clean = path.posix.normalize(raw);
  if (
    !raw ||
    clean.startsWith("../") ||
    clean === ".." ||
    path.posix.isAbsolute(clean) ||
    !allowed.some((scope) => clean.startsWith(scope)) ||
    seen.has(clean)
  ) {
    throw new Error("Worker path rejected: " + raw);
  }
  if (typeof file.content !== "string" || Buffer.byteLength(file.content, "utf8") > 400000) {
    throw new Error("Worker file content rejected: " + clean);
  }
  seen.add(clean);
  normalized.push({ path: clean, content: file.content });
}

const written = [];
for (const file of normalized) {
  const target = path.resolve(process.cwd(), ...file.path.split("/"));
  const rootPrefix = path.resolve(process.cwd()) + path.sep;
  if (!target.startsWith(rootPrefix)) throw new Error("Worker write escaped cwd.");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, file.content, "utf8");
  written.push({
    path: file.path,
    sha256: crypto.createHash("sha256").update(file.content, "utf8").digest("hex"),
    bytes: Buffer.byteLength(file.content, "utf8")
  });
}

const receipt = {
  schema: "foundry.worker-materialization.v1",
  status: "materialized",
  sandbox: process.env.FOUNDRY_SANDBOX || "unknown",
  files: written
};
fs.writeFileSync("worker-receipt.json", JSON.stringify(receipt, null, 2), "utf8");
console.log("FOUNDRY_WORKER_MATERIALIZED " + written.length);
