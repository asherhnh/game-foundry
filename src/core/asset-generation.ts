import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { AssetIntakeService } from "./asset-intake.js";
import { GraphService } from "./graph.js";

export type AssetProviderDoctor = {
  name: "External AI Asset Provider Adapter";
  configured: boolean;
  command: string | null;
  detail: string;
};

type ProviderConfig = { bin: string; args: string[] };

function providerConfig(): ProviderConfig | null {
  const bin = process.env.FOUNDRY_ASSET_PROVIDER_BIN?.trim();
  if (!bin) return null;
  let args: string[] = [];
  const rawArgs = process.env.FOUNDRY_ASSET_PROVIDER_ARGS_JSON?.trim();
  if (rawArgs) {
    try {
      const parsed = JSON.parse(rawArgs) as unknown;
      if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || /[\0\r\n]/.test(item))) return null;
      args = parsed as string[];
    } catch {
      return null;
    }
  }
  return { bin, args };
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.unref();
  } else {
    child.kill("SIGKILL");
  }
}

export class ExternalAssetProvider {
  constructor(
    private readonly graph: GraphService,
    private readonly assets: AssetIntakeService
  ) {}

  doctor(): AssetProviderDoctor {
    const config = providerConfig();
    if (!config) {
      return {
        name: "External AI Asset Provider Adapter",
        configured: false,
        command: null,
        detail: "未配置 FOUNDRY_ASSET_PROVIDER_BIN。真实图像/音频生成保持阻塞；可继续用 assets/inbox 接外部工具产物。"
      };
    }
    if (!existsSync(config.bin) && !/^[A-Za-z0-9._-]+$/.test(config.bin)) {
      return {
        name: "External AI Asset Provider Adapter",
        configured: false,
        command: null,
        detail: "FOUNDRY_ASSET_PROVIDER_BIN 指向的文件不存在。"
      };
    }
    const argsValid = Array.isArray(config.args) && config.args.length <= 32;
    return argsValid
      ? {
          name: "External AI Asset Provider Adapter",
          configured: true,
          command: [config.bin, ...config.args].join(" "),
          detail: "Provider 已配置；生成产物只进入隔离运行目录，随后必须通过 Asset Intake 技术筛选与人工验收。"
        }
      : { name: "External AI Asset Provider Adapter", configured: false, command: null, detail: "FOUNDRY_ASSET_PROVIDER_ARGS_JSON 必须是字符串数组且不超过 32 项。" };
  }

  async generate(
    projectId: string,
    input: { prompt: string; kind: "image" | "audio"; count: number }
  ): Promise<ReturnType<AssetIntakeService["scanInbox"]>> {
    const config = providerConfig();
    const doctor = this.doctor();
    if (!config || !doctor.configured) throw new Error(doctor.detail);
    const project = this.graph.getProject(projectId);
    if (project.isSample) throw new Error("示例项目只读。");
    if (!project.workspacePath) throw new Error("项目缺少工作目录。");
    const prompt = input.prompt.trim();
    if (!prompt || prompt.length > 2000) throw new Error("素材生成提示词必须为 1–2000 字。");
    if (!["image", "audio"].includes(input.kind)) throw new Error("素材类型只支持 image 或 audio。");
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 4) throw new Error("单次候选数必须是 1–4。");
    const runId = `gen_${randomUUID().slice(0, 12)}`;
    const runDir = path.join(project.workspacePath, "assets", "generated", "runs", runId);
    mkdirSync(runDir, { recursive: true });
    const request = JSON.stringify({
      schema: "foundry.asset-provider.request.v1",
      runId,
      projectId,
      projectName: project.name,
      kind: input.kind,
      count: input.count,
      prompt,
      outputDirectory: runDir,
      outputFormats: input.kind === "image" ? ["png"] : ["wav"],
      requirements: {
        image: "PNG, 16x16..8192x8192, valid CRC; no trailing bytes required",
        audio: "16-bit PCM WAV, 1-2 channels, 8-96kHz, 0.03-180 seconds"
      },
      rights: "Provider must return only newly generated or properly licensed output and record model/source metadata in provider-metadata.json."
    });
    const startedAt = Date.now();
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve, reject) => {
      const child = spawn(config.bin, config.args, {
        cwd: runDir,
        shell: false,
        windowsHide: true,
        env: process.env,
        stdio: ["pipe", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const append = (current: string, chunk: Buffer) => (current + chunk.toString("utf8")).slice(-1_000_000);
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout = append(stdout, chunk);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = append(stderr, chunk);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, 120_000);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(new Error(`Asset Provider 无法启动：${error.message}`));
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr, timedOut });
      });
      child.stdin?.end(request);
    });
    if (result.timedOut || result.code !== 0) {
      throw new Error(`Asset Provider 生成失败（exit ${result.code}${result.timedOut ? ", timeout" : ""}, ${Date.now() - startedAt}ms）：${result.stderr.slice(-800)}`);
    }
    const extension = input.kind === "image" ? ".png" : ".wav";
    const outputs = readdirSync(runDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension))
      .map((entry) => path.join(runDir, entry.name))
      .slice(0, input.count);
    if (!outputs.length) throw new Error(`Asset Provider 没有在隔离运行目录产生 ${extension} 候选。`);
    const inbox = path.join(project.workspacePath, "assets", "inbox");
    mkdirSync(inbox, { recursive: true });
    outputs.forEach((file, index) => {
      if (statSync(file).size > 100 * 1024 * 1024) return;
      copyFileSync(file, path.join(inbox, `${runId}-candidate-${index + 1}${extension}`));
    });
    const scan = this.assets.scanInbox(projectId);
    this.graph.appendAudit(
      projectId,
      project.revision,
      "External Asset Provider",
      "assets.provider.generate",
      runId,
      { prompt, kind: input.kind, count: input.count, outputs: outputs.map((file) => path.basename(file)), added: scan.added, durationMs: Date.now() - startedAt },
      new Date().toISOString()
    );
    return scan;
  }
}
