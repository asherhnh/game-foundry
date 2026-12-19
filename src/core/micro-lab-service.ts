import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GodotAdapter } from "../adapters/godot.js";
import { FoundryDatabase } from "./database.js";
import { dependencyDigestForState, EvidenceService, stableHash } from "./evidence.js";
import { ExperimentService } from "./experiment.js";
import { IterationService, ScenarioPreview } from "./iteration.js";
import { LabReviewRecord, LabSessionKernel, LabSessionRecord } from "./lab-kernel.js";
import {
  gdScript,
  mainScene,
  MicroLabRunResult,
  MicroLabSessionRecord,
  projectGodot
} from "./microlab.js";
import { analyzeSimulation } from "./simulation.js";
import {
  describeTraceBehavior,
  MicroLabTraceSchema,
  recommendTraceSignal,
  summarizeTrace
} from "./microtrace.js";

export class MicroLabService {
  private readonly kernel: LabSessionKernel;

  constructor(
    database: FoundryDatabase,
    private readonly iterations: IterationService,
    private readonly evidence: EvidenceService,
    private readonly godot: GodotAdapter,
    private readonly rootDir: string,
    private readonly experiments: ExperimentService
  ) {
    this.kernel = new LabSessionKernel(database, iterations, experiments, rootDir, {
      labKind: "heat_loop",
      parseTrace: (value) => MicroLabTraceSchema.parse(value),
      summarize: (trace) => summarizeTrace(trace),
      recommend: (trace) => recommendTraceSignal(trace),
      describe: (trace) => describeTraceBehavior(trace)
    });
  }

  private asHeat(session: LabSessionRecord): MicroLabSessionRecord {
    return session as unknown as MicroLabSessionRecord;
  }

  materialize(scenarioId: string): { scenario: ScenarioPreview; prototypeDir: string; variant: string; parameters: Record<string, unknown> } {
    const scenario = this.iterations.getScenario(scenarioId);
    if (scenario.status !== "open") throw new Error("Only open scenarios can be materialized.");
    const mechanic = scenario.state.nodes.find((node) => node.id === "mechanic:overheat");
    const simulation = scenario.simulation ?? analyzeSimulation(scenario.state);
    if (!mechanic || !simulation) throw new Error("No supported simulation model is attached to this scenario.");
    const variant = String(
      mechanic.data.variant ?? (simulation.parameters.releaseEnabled ? "active_release" : "passive_decay")
    );
    const safeId = scenario.id.replace(/[^a-zA-Z0-9_-]/g, "_");
    const prototypeDir = path.join(
      this.iterations.workspaceFor(scenario.projectId),
      "labs",
      "heat-loop",
      safeId,
      `r${scenario.previewRevision}`
    );
    mkdirSync(prototypeDir, { recursive: true });
    const dummyHp = Math.max(
      1000,
      Math.ceil(Math.max(0, ...simulation.strategies.map((strategy) => strategy.damage)) * 2)
    );
    const parameters: Record<string, unknown> = { ...simulation.parameters, variant, dummyHp };
    writeFileSync(path.join(prototypeDir, "project.godot"), projectGodot(), "utf8");
    writeFileSync(path.join(prototypeDir, "main.tscn"), mainScene(), "utf8");
    writeFileSync(path.join(prototypeDir, "main.gd"), gdScript(parameters), "utf8");
    return { scenario, prototypeDir, variant, parameters };
  }

  private buildDigest(scenario: ScenarioPreview, prototypeDir: string): string {
    return stableHash({
      schemaVersion: 1,
      scenarioId: scenario.id,
      previewRevision: scenario.previewRevision,
      files: {
        project: readFileSync(path.join(prototypeDir, "project.godot"), "utf8"),
        scene: readFileSync(path.join(prototypeDir, "main.tscn"), "utf8"),
        script: readFileSync(path.join(prototypeDir, "main.gd"), "utf8")
      }
    });
  }

  getSession(id: string): MicroLabSessionRecord {
    return this.asHeat(this.kernel.getSession(id));
  }

  screenshotPath(id: string, kind: "start" | "result"): string | null {
    return this.kernel.screenshotPath(id, kind);
  }

  captureSession(id: string): MicroLabSessionRecord {
    return this.asHeat(this.kernel.captureSession(id));
  }

  listSessions(projectId: string, experimentId?: string): MicroLabSessionRecord[] {
    return this.kernel.listSessions(projectId, experimentId).map((session) => this.asHeat(session));
  }

  private assertExperimentBinding(scenarioId: string, experimentId: string | null): void {
    if (!experimentId) return;
    this.experiments.assertCapturable(experimentId, scenarioId);
  }

  runAuto(scenarioId: string, requestedPolicy?: string): MicroLabRunResult {
    const doctor = this.godot.doctor();
    if (!doctor.available || !doctor.path) throw new Error(doctor.detail);
    const { scenario, prototypeDir } = this.materialize(scenarioId);
    const simulation = scenario.simulation ?? analyzeSimulation(scenario.state);
    const policy =
      requestedPolicy ??
      ((simulation?.parameters.openingEvery ?? 0) > 0 ? "opening_safe" : "threshold_85");
    const maxTurns = simulation?.horizon ?? 18;
    const importResult = spawnSync(doctor.path, ["--headless", "--path", prototypeDir, "--editor", "--quit"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 30_000
    });
    const runResult = spawnSync(
      doctor.path,
      ["--headless", "--path", prototypeDir, "--", `--autoplay=${policy}`, `--turns=${maxTurns}`],
      { encoding: "utf8", windowsHide: true, timeout: 30_000 }
    );
    const stdout = `${runResult.stdout ?? ""}`;
    const stderr = `${runResult.stderr ?? ""}`;
    const resultLine = stdout.split(/\r?\n/).find((line) => line.startsWith("FOUNDRY_MICRO_RESULT "));
    let parsed: Record<string, unknown> | null = null;
    if (resultLine) {
      try {
        parsed = JSON.parse(resultLine.slice("FOUNDRY_MICRO_RESULT ".length)) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    const passed =
      importResult.status === 0 &&
      runResult.status === 0 &&
      stdout.includes("FOUNDRY_MICRO_READY") &&
      parsed !== null;
    let evidenceId: string | null = null;
    if (passed) {
      evidenceId = `ev:microlab:${scenario.id.replace(/[^a-zA-Z0-9_-]/g, "_")}:r${scenario.previewRevision}:${policy}`;
      if (!this.evidence.list(scenario.projectId).some((item) => item.id === evidenceId)) {
        const subjectIds = ["experiment:heat"];
        const dependencyIds = ["mechanic:overheat", "loop:arena"];
        this.evidence.attach(scenario.projectId, {
          id: evidenceId,
          scenarioId: scenario.id,
          graphRevision: scenario.previewRevision,
          kind: "technical",
          status: "passed",
          subjectIds,
          dependencyIds,
          dependencyDigestOverride: dependencyDigestForState(scenario.state, subjectIds, dependencyIds),
          environmentDigest: stableHash({
            godot: doctor.path,
            version: doctor.version,
            policy,
            os: process.platform
          }),
          artifactUri: `foundry://microlabs/${scenario.id}/r${scenario.previewRevision}/${policy}.json`,
          artifactSha256: stableHash({ parsed, stdout, stderr, parameters: simulation?.parameters }),
          report: {
            summary: `真实 Godot 无头运行通过：${policy}，${maxTurns} 回合${policy === "opening_safe" ? "，策略会读取破绽窗口并在过热前保底兑现" : ""}。`,
            engine: doctor.version,
            policy,
            result: parsed,
            limitations: [
              "真实 Godot 无头规则运行，不等于真实窗口渲染、输入手感、截图/录屏或真人体验。",
              "该证据仅证明当前推演修订的微原型能按脚本策略运行。"
            ]
          }
        });
      }
    }
    return {
      scenarioId: scenario.id,
      revision: scenario.previewRevision,
      prototypeDir,
      engineVersion: doctor.version ?? "unknown",
      policy,
      status: passed ? "passed" : "failed",
      result: parsed,
      stdout,
      stderr,
      exitCode: runResult.status,
      evidenceId,
      limitations: [
        "无头真实 Godot 规则验证，不等于窗口渲染、输入手感或真人乐趣。",
        "微实验使用程序化占位画面，只用于验证规则与反馈节奏。"
      ]
    };
  }

  launchWindow(
    scenarioId: string,
    experimentId?: string | null
  ): { prototypeDir: string; pid: number | null; engineVersion: string; sessionId: string; session: MicroLabSessionRecord } {
    const doctor = this.godot.doctor();
    if (!doctor.available || !doctor.path) throw new Error(doctor.detail);
    this.assertExperimentBinding(scenarioId, experimentId ?? null);
    const { scenario, prototypeDir, variant } = this.materialize(scenarioId);
    const session = this.asHeat(
      this.kernel.createSession({
        scenario,
        prototypeDir,
        experimentId: experimentId ?? null,
        driverMode: "human",
        engineVersion: doctor.version ?? "unknown",
        variant,
        buildDigest: this.buildDigest(scenario, prototypeDir)
      })
    );
    const tracePath = this.kernel.tracePath(session.id);
    const screenshotDir = path.join(this.rootDir, ".foundry", "screenshots");
    const startScreenshot = path.join(screenshotDir, `${session.id}-start.png`);
    const resultScreenshot = path.join(screenshotDir, `${session.id}-result.png`);
    const child = spawn(
      doctor.path,
      [
        "--path",
        prototypeDir,
        "--",
        `--trace-file=${tracePath}`,
        `--session-id=${session.id}`,
        `--experiment-id=${experimentId ?? ""}`,
        `--scenario-id=${scenario.id}`,
        `--preview-revision=${scenario.previewRevision}`,
        `--engine-version=${session.engineVersion}`,
        `--build-digest=${session.buildDigest}`,
        `--screenshot-start=${startScreenshot}`,
        `--screenshot-result=${resultScreenshot}`
      ],
      { detached: true, stdio: "ignore", windowsHide: false }
    );
    child.unref();
    const pid = child.pid ?? null;
    const launched = this.asHeat(this.kernel.setPid(session.id, pid));
    return {
      prototypeDir,
      pid,
      engineVersion: launched.engineVersion,
      sessionId: launched.id,
      session: launched
    };
  }

  runScriptedTrace(experimentId: string, requestedPolicy?: string): MicroLabSessionRecord {
    const doctor = this.godot.doctor();
    if (!doctor.available || !doctor.path) throw new Error(doctor.detail);
    const experiment = this.experiments.get(experimentId);
    if (!experiment.scenarioId) throw new Error("Trace capture requires an experiment bound to a scenario.");
    this.experiments.assertCapturable(experiment.id, experiment.scenarioId);
    const { scenario, prototypeDir, variant } = this.materialize(experiment.scenarioId);
    const simulation = scenario.simulation ?? analyzeSimulation(scenario.state);
    const policy =
      requestedPolicy ??
      ((simulation?.parameters.openingEvery ?? 0) > 0 ? "opening_safe" : "threshold_85");
    const maxTurns = simulation?.horizon ?? 18;
    const session = this.asHeat(
      this.kernel.createSession({
        scenario,
        prototypeDir,
        experimentId: experiment.id,
        driverMode: "scripted",
        engineVersion: doctor.version ?? "unknown",
        variant,
        buildDigest: this.buildDigest(scenario, prototypeDir)
      })
    );
    const tracePath = this.kernel.tracePath(session.id);
    const importResult = spawnSync(doctor.path, ["--headless", "--path", prototypeDir, "--editor", "--quit"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 30_000
    });
    const runResult = spawnSync(
      doctor.path,
      [
        "--headless",
        "--path",
        prototypeDir,
        "--",
        `--autoplay=${policy}`,
        `--turns=${maxTurns}`,
        `--trace-file=${tracePath}`,
        `--session-id=${session.id}`,
        `--experiment-id=${experiment.id}`,
        `--scenario-id=${scenario.id}`,
        `--preview-revision=${scenario.previewRevision}`,
        `--engine-version=${session.engineVersion}`,
        `--build-digest=${session.buildDigest}`
      ],
      { encoding: "utf8", windowsHide: true, timeout: 30_000 }
    );
    const captured = this.captureSession(session.id);
    if (
      importResult.status !== 0 ||
      runResult.status !== 0 ||
      captured.status !== "captured" ||
      !`${runResult.stdout ?? ""}`.includes("FOUNDRY_MICRO_READY")
    ) {
      throw new Error(
        `Scripted trace run failed: status=${captured.status}, error=${captured.error ?? "none"}, stderr=${`${runResult.stderr ?? ""}`.slice(-600)}`
      );
    }
    return captured;
  }

  async reviewSession(
    sessionId: string
  ): Promise<{ session: MicroLabSessionRecord; review: NonNullable<MicroLabSessionRecord["review"]> }> {
    const result = await this.kernel.reviewSession(sessionId);
    return {
      session: this.asHeat(result.session),
      review: result.review as unknown as NonNullable<MicroLabSessionRecord["review"]>
    };
  }

  promoteSession(
    sessionId: string,
    input: { signal: "positive" | "negative" | "ambiguous"; quote?: string }
  ): { session: MicroLabSessionRecord; experiment: ReturnType<ExperimentService["get"]>; observationId: string } {
    const result = this.kernel.promoteSession(sessionId, { signal: input.signal, quote: input.quote });
    return { ...result, session: this.asHeat(result.session) };
  }

  async decideSession(
    sessionId: string,
    input: { decision: "confirm" | "override"; signal?: "positive" | "negative" | "ambiguous" }
  ) {
    const result = await this.kernel.decideSession(sessionId, input);
    return { ...result, session: this.asHeat(result.session) };
  }
}
