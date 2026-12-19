import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DirectorProposal } from "../agent/director.js";
import { FoundryDatabase, nowIso, parseJson } from "./database.js";
import { ExperimentService } from "./experiment.js";
import { IterationService, ScenarioPreview } from "./iteration.js";

export type LabDriverMode = "human" | "scripted";
export type LabSessionStatus = "launched" | "captured" | "rejected";
export type LabSignal = "positive" | "negative" | "ambiguous";
export type LabScreenshotInfo = { sha256: string; size: number };
export type LabScreenshots = {
  start: LabScreenshotInfo | null;
  result: LabScreenshotInfo | null;
};

export type LabReviewRecord<TRecommendation = unknown> = {
  version: 1;
  recommendation: TRecommendation;
  nextPatch: DirectorProposal | null;
  status: "proposed" | "generating" | "confirmed" | "overridden";
  finalSignal: LabSignal | null;
  observationId: string | null;
  generatedAt: string;
  decidedAt: string | null;
};

export type LabSessionRecord = {
  id: string;
  projectId: string;
  scenarioId: string;
  experimentId: string | null;
  previewRevision: number;
  variant: string;
  prototypeDir: string;
  buildDigest: string;
  engineVersion: string;
  driverMode: LabDriverMode;
  pid: number | null;
  status: LabSessionStatus;
  traceSha256: string | null;
  trace: any;
  summary: any;
  review: LabReviewRecord<any> | null;
  screenshots: LabScreenshots;
  observationId: string | null;
  stale: boolean;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export interface LabKernelAdapter {
  labKind: string;
  parseTrace(value: unknown): any;
  summarize(trace: any, scenario: ScenarioPreview): any;
  recommend(trace: any, scenario: ScenarioPreview): any;
  describe(trace: any, scenario: ScenarioPreview): string;
}

type SessionRow = {
  id: string;
  project_id: string;
  scenario_id: string;
  experiment_id: string | null;
  preview_revision: number;
  variant: string;
  prototype_dir: string;
  trace_path: string;
  build_digest: string;
  engine_version: string;
  driver_mode: LabDriverMode;
  lab_kind: string;
  pid: number | null;
  status: LabSessionStatus;
  trace_sha256: string | null;
  report_json: string | null;
  review_json: string | null;
  screenshots_json: string | null;
  observation_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export class LabSessionKernel {
  constructor(
    private readonly database: FoundryDatabase,
    private readonly iterations: IterationService,
    private readonly experiments: ExperimentService,
    private readonly rootDir: string,
    private readonly adapter: LabKernelAdapter
  ) {}

  private currentRevision(scenarioId: string): number | undefined {
    try {
      return this.iterations.getScenario(scenarioId).previewRevision;
    } catch {
      return undefined;
    }
  }

  private scenarioFor(row: Pick<SessionRow, "scenario_id">): ScenarioPreview | null {
    try {
      return this.iterations.getScenario(row.scenario_id);
    } catch {
      return null;
    }
  }

  private map(row: SessionRow, currentRevision = this.currentRevision(row.scenario_id)): LabSessionRecord {
    const trace = row.report_json ? parseJson<any>(row.report_json, null) : null;
    const review = row.review_json ? parseJson<LabReviewRecord<any> | null>(row.review_json, null) : null;
    const screenshots = parseJson<LabScreenshots>(row.screenshots_json, { start: null, result: null });
    const scenario = trace ? this.scenarioFor(row) : null;
    return {
      id: row.id,
      projectId: row.project_id,
      scenarioId: row.scenario_id,
      experimentId: row.experiment_id,
      previewRevision: Number(row.preview_revision),
      variant: row.variant,
      prototypeDir: row.prototype_dir,
      buildDigest: row.build_digest,
      engineVersion: row.engine_version,
      driverMode: row.driver_mode,
      pid: row.pid === null ? null : Number(row.pid),
      status: row.status,
      traceSha256: row.trace_sha256,
      trace,
      summary: trace && scenario ? this.adapter.summarize(trace, scenario) : null,
      review,
      screenshots,
      observationId: row.observation_id,
      stale: currentRevision !== undefined && currentRevision !== Number(row.preview_revision),
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private row(id: string): SessionRow {
    const row = this.database.db
      .prepare("SELECT * FROM microlab_sessions WHERE id = ? AND lab_kind = ?")
      .get(id, this.adapter.labKind) as SessionRow | undefined;
    if (!row) throw new Error(`Unknown ${this.adapter.labKind} session: ${id}`);
    return row;
  }

  tracePath(id: string): string {
    return this.row(id).trace_path;
  }

  createSession(input: {
    scenario: ScenarioPreview;
    prototypeDir: string;
    experimentId: string | null;
    driverMode: LabDriverMode;
    engineVersion: string;
    variant: string;
    buildDigest: string;
    pid?: number | null;
  }): LabSessionRecord {
    const idPrefix =
      this.adapter.labKind === "heat_loop"
        ? "trace"
        : this.adapter.labKind === "jug_puzzle"
          ? "jug_trace"
          : `${this.adapter.labKind}_trace`;
    const id = `${idPrefix}_${randomUUID().slice(0, 16)}`;
    const traceDir = path.join(this.rootDir, ".foundry", "traces");
    const screenshotDir = path.join(this.rootDir, ".foundry", "screenshots");
    mkdirSync(traceDir, { recursive: true });
    mkdirSync(screenshotDir, { recursive: true });
    const tracePath = path.join(traceDir, `${id}.json`);
    const allowedRoot = `${path.resolve(traceDir)}${path.sep}`;
    if (!path.resolve(tracePath).startsWith(allowedRoot)) throw new Error("Trace path escaped the local trace directory.");
    const timestamp = nowIso();
    this.database.db
      .prepare(
        `INSERT INTO microlab_sessions(
           id,project_id,scenario_id,experiment_id,preview_revision,variant,prototype_dir,trace_path,build_digest,
           engine_version,driver_mode,lab_kind,pid,status,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'launched',?,?)`
      )
      .run(
        id,
        input.scenario.projectId,
        input.scenario.id,
        input.experimentId,
        input.scenario.previewRevision,
        input.variant,
        input.prototypeDir,
        tracePath,
        input.buildDigest,
        input.engineVersion,
        input.driverMode,
        this.adapter.labKind,
        input.pid ?? null,
        timestamp,
        timestamp
      );
    return this.getSession(id);
  }

  setPid(id: string, pid: number | null): LabSessionRecord {
    this.database.db
      .prepare("UPDATE microlab_sessions SET pid = ?, updated_at = ? WHERE id = ? AND lab_kind = ?")
      .run(pid, nowIso(), id, this.adapter.labKind);
    return this.getSession(id);
  }

  getSession(id: string): LabSessionRecord {
    return this.map(this.row(id));
  }

  listSessions(projectId: string, experimentId?: string): LabSessionRecord[] {
    const rows = this.database.db
      .prepare(
        "SELECT id FROM microlab_sessions WHERE project_id = ? AND lab_kind = ? ORDER BY created_at DESC"
      )
      .all(projectId, this.adapter.labKind) as Array<{ id: string }>;
    return rows
      .map((item) => this.captureSession(item.id))
      .filter((session) => !experimentId || session.experimentId === experimentId);
  }

  private isProcessAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  }

  private reject(row: SessionRow, error: string, traceSha256: string | null = null): LabSessionRecord {
    this.database.db
      .prepare(
        "UPDATE microlab_sessions SET status = 'rejected', trace_sha256 = ?, error = ?, updated_at = ? WHERE id = ?"
      )
      .run(traceSha256, error, nowIso(), row.id);
    return this.getSession(row.id);
  }

  private screenshotInfo(id: string, kind: "start" | "result"): LabScreenshotInfo | null {
    const screenshotPath = path.join(this.rootDir, ".foundry", "screenshots", `${id}-${kind}.png`);
    if (!existsSync(screenshotPath)) return null;
    const stats = statSync(screenshotPath);
    if (stats.size < 8 || stats.size > 5_000_000) return null;
    const bytes = readFileSync(screenshotPath);
    const pngSignature = "89504e470d0a1a0a";
    if (bytes.subarray(0, 8).toString("hex") !== pngSignature) return null;
    return {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: stats.size
    };
  }

  screenshotPath(id: string, kind: "start" | "result"): string | null {
    this.row(id);
    const screenshotPath = path.join(this.rootDir, ".foundry", "screenshots", `${id}-${kind}.png`);
    return existsSync(screenshotPath) ? screenshotPath : null;
  }

  captureSession(id: string): LabSessionRecord {
    const row = this.row(id);
    if (row.status !== "launched") return this.getSession(id);
    const tracePath = path.resolve(row.trace_path);
    const allowedRoot = `${path.resolve(this.rootDir, ".foundry", "traces")}${path.sep}`;
    if (!tracePath.startsWith(allowedRoot)) return this.reject(row, "Recorded trace path is outside the trace directory.");
    if (!existsSync(tracePath)) {
      if (row.pid !== null && !this.isProcessAlive(Number(row.pid))) {
        return this.reject(row, "Godot 窗口进程已结束，但没有写出可校验的轨迹文件；该轮不能作为证据，请重新打开一次。");
      }
      return this.getSession(id);
    }
    const stats = statSync(tracePath);
    if (stats.size <= 0 || stats.size > 2_000_000) {
      return this.reject(row, `Trace size ${stats.size} bytes is outside the accepted 1–2,000,000 byte range.`);
    }
    const raw = readFileSync(tracePath, "utf8");
    const traceSha256 = createHash("sha256").update(raw).digest("hex");
    let trace: any;
    try {
      trace = this.adapter.parseTrace(JSON.parse(raw) as unknown);
    } catch (error) {
      return this.reject(
        row,
        `Trace schema validation failed: ${error instanceof Error ? error.message : String(error)}`,
        traceSha256
      );
    }
    const mismatches: string[] = [];
    if (trace.sessionId !== row.id) mismatches.push("sessionId");
    if (trace.scenarioId !== row.scenario_id) mismatches.push("scenarioId");
    if ((trace.experimentId || null) !== row.experiment_id) mismatches.push("experimentId");
    if (trace.previewRevision !== Number(row.preview_revision)) mismatches.push("previewRevision");
    if (trace.variant !== row.variant) mismatches.push("variant");
    if (trace.engineVersion !== row.engine_version) mismatches.push("engineVersion");
    if (trace.buildDigest !== row.build_digest) mismatches.push("buildDigest");
    if (trace.driverMode !== row.driver_mode) mismatches.push("driverMode");
    if (mismatches.length) {
      return this.reject(row, `Trace binding mismatch: ${mismatches.join(", ")}`, traceSha256);
    }
    const screenshots: LabScreenshots = {
      start: this.screenshotInfo(row.id, "start"),
      result: this.screenshotInfo(row.id, "result")
    };
    this.database.db
      .prepare(
        "UPDATE microlab_sessions SET status = 'captured', trace_sha256 = ?, report_json = ?, screenshots_json = ?, error = NULL, updated_at = ? WHERE id = ?"
      )
      .run(traceSha256, JSON.stringify(trace), JSON.stringify(screenshots), nowIso(), row.id);
    return this.getSession(id);
  }

  private persistReview(sessionId: string, review: LabReviewRecord<any>): LabSessionRecord {
    this.database.db
      .prepare("UPDATE microlab_sessions SET review_json = ?, updated_at = ? WHERE id = ? AND lab_kind = ?")
      .run(JSON.stringify(review), nowIso(), sessionId, this.adapter.labKind);
    return this.getSession(sessionId);
  }

  async reviewSession(sessionId: string): Promise<{ session: LabSessionRecord; review: LabReviewRecord<any> }> {
    let session = this.captureSession(sessionId);
    if (session.status !== "captured" || !session.trace) {
      throw new Error(`Session is ${session.status} and cannot be reviewed.`);
    }
    if (!session.experimentId) throw new Error("The trace session is not bound to an experiment.");
    if (session.stale) throw new Error("The scenario revision changed after this trace was recorded.");
    if (session.observationId && session.review?.status !== "proposed") {
      if (!session.review) throw new Error("This session was already promoted without a Director review.");
      return { session, review: session.review };
    }
    const experiment = this.experiments.get(session.experimentId);
    if (experiment.status === "completed" || experiment.status === "abandoned") {
      throw new Error("Completed or abandoned experiments cannot be reviewed for another layer.");
    }
    const scenario = this.iterations.getScenario(experiment.scenarioId!);
    const existing = session.review;
    if (
      existing &&
      existing.status === "proposed" &&
      existing.nextPatch?.patch.baseRevision === scenario.previewRevision
    ) {
      return { session, review: existing };
    }
    const recommendation = this.adapter.recommend(session.trace, scenario);
    const behavior = this.adapter.describe(session.trace, scenario);
    const { proposal } = await this.experiments.proposeNextLayerFromTrace(experiment.id, {
      signal: recommendation.recommendedSignal,
      behavior
    });
    const review: LabReviewRecord<any> = {
      version: 1,
      recommendation,
      nextPatch: proposal,
      status: "proposed",
      finalSignal: null,
      observationId: null,
      generatedAt: nowIso(),
      decidedAt: null
    };
    session = this.persistReview(session.id, review);
    return { session, review };
  }

  promoteSession(
    sessionId: string,
    input: { signal: LabSignal; quote?: string }
  ): { session: LabSessionRecord; experiment: ReturnType<ExperimentService["get"]>; observationId: string } {
    const session = this.captureSession(sessionId);
    if (session.status !== "captured" || !session.trace) {
      throw new Error(`Session is ${session.status} and has no validated trace to promote.`);
    }
    if (session.driverMode !== "human" || session.trace.driverMode !== "human") {
      throw new Error("Scripted trace sessions cannot be promoted into human behavior evidence.");
    }
    if (!session.experimentId) throw new Error("The trace session is not bound to an experiment.");
    if (session.stale) throw new Error("The scenario revision changed after this trace was recorded; capture a new session.");
    if (session.observationId) {
      return {
        session,
        experiment: this.experiments.get(session.experimentId),
        observationId: session.observationId
      };
    }
    const existing = this.database.db
      .prepare("SELECT id FROM observations WHERE source_session_id = ?")
      .get(session.id) as { id: string } | undefined;
    if (existing) {
      this.database.db
        .prepare("UPDATE microlab_sessions SET observation_id = ?, updated_at = ? WHERE id = ?")
        .run(existing.id, nowIso(), session.id);
      return {
        session: this.getSession(session.id),
        experiment: this.experiments.get(session.experimentId),
        observationId: existing.id
      };
    }
    const experiment = this.experiments.get(session.experimentId);
    if (experiment.status === "completed" || experiment.status === "abandoned") {
      throw new Error("Completed or abandoned experiments cannot accept captured observations.");
    }
    if (experiment.bindingStale || experiment.scenarioRevision !== session.previewRevision) {
      throw new Error(
        `Experiment r${experiment.scenarioRevision} cannot accept a session from scenario r${session.previewRevision}.`
      );
    }
    const scenario = this.iterations.getScenario(experiment.scenarioId!);
    const usedParticipants = new Set(experiment.observations.map((observation) => observation.participant));
    let participantNumber = 1;
    while (usedParticipants.has(`P${participantNumber}`)) participantNumber += 1;
    const terminal = session.trace.terminalReason;
    const completed = terminal === "completed" || terminal === "solved";
    const updated = this.experiments.addObservation({
      experimentId: experiment.id,
      participant: `P${participantNumber}`,
      phase: completed ? "core_loop" : "failure",
      elapsedSeconds: session.summary?.elapsedSeconds ?? null,
      behavior: this.adapter.describe(session.trace, scenario),
      quote: input.quote,
      signal: input.signal,
      sourceKind: "godot_window_trace",
      sourceSessionId: session.id
    });
    const observation = updated.observations.find((item) => item.sourceSessionId === session.id);
    if (!observation) throw new Error("Captured observation was not persisted.");
    this.database.db
      .prepare("UPDATE microlab_sessions SET observation_id = ?, updated_at = ? WHERE id = ?")
      .run(observation.id, nowIso(), session.id);
    return {
      session: this.getSession(session.id),
      experiment: updated,
      observationId: observation.id
    };
  }

  async decideSession(
    sessionId: string,
    input: { decision: "confirm" | "override"; signal?: LabSignal }
  ): Promise<{
    session: LabSessionRecord;
    experiment: ReturnType<ExperimentService["get"]>;
    scenario: ScenarioPreview;
    review: LabReviewRecord<any>;
    proposal: DirectorProposal;
    finalSignal: LabSignal;
    observationId: string;
  }> {
    let session = this.captureSession(sessionId);
    if (session.status !== "captured" || !session.trace) {
      throw new Error(`Session is ${session.status} and has no validated trace to decide.`);
    }
    if (session.driverMode !== "human" || session.trace.driverMode !== "human") {
      throw new Error("Scripted trace sessions cannot enter human decision or evidence flow.");
    }
    if (!session.experimentId) throw new Error("The trace session is not bound to an experiment.");
    const experimentId = session.experimentId;
    if (session.review?.status === "confirmed" || session.review?.status === "overridden") {
      const decidedSignal =
        input.decision === "confirm"
          ? session.review.recommendation.recommendedSignal
          : input.signal ?? session.review.recommendation.recommendedSignal;
      if (session.review.finalSignal !== decidedSignal) {
        throw new Error(`Session was already decided as ${session.review.finalSignal}; it cannot be silently rewritten.`);
      }
      const scenario = this.iterations.getScenario(this.experiments.get(experimentId).scenarioId!);
      const finalSignal: LabSignal = session.review.finalSignal!;
      return {
        session: this.getSession(session.id),
        experiment: this.experiments.get(experimentId),
        scenario,
        review: session.review,
        proposal: session.review.nextPatch!,
        finalSignal,
        observationId: session.review.observationId!
      };
    }
    if (session.stale) throw new Error("The scenario revision changed after this trace was recorded; capture a new session.");
    if (!session.review || (session.review.status === "proposed" && !session.observationId)) {
      session = (await this.reviewSession(session.id)).session;
    }
    let review = session.review;
    if (!review) throw new Error("Director review is unavailable for this session.");
    const scenarioNow = this.iterations.getScenario(this.experiments.get(experimentId).scenarioId!);
    const behavior = this.adapter.describe(session.trace, scenarioNow);
    const requestedSignal: LabSignal =
      input.decision === "confirm" ? review.recommendation.recommendedSignal : input.signal ?? review.recommendation.recommendedSignal;
    if (!["positive", "negative", "ambiguous"].includes(requestedSignal)) {
      throw new Error("Invalid trace signal decision.");
    }
    let proposal = review.nextPatch;
    let finalSignal = review.finalSignal;
    if (review.status === "proposed") {
      finalSignal = requestedSignal;
      if (!proposal || finalSignal !== review.recommendation.recommendedSignal) {
        proposal = (
          await this.experiments.proposeNextLayerFromTrace(experimentId, {
            signal: finalSignal,
            behavior
          })
        ).proposal;
      }
    }
    if (!proposal || !finalSignal) throw new Error("Trace review has no concrete next-layer proposal.");
    const decidedSignal: LabSignal = finalSignal;
    const promoted = this.promoteSession(session.id, { signal: decidedSignal });
    review = {
      ...review,
      nextPatch: proposal,
      status: "generating",
      finalSignal: decidedSignal,
      observationId: promoted.observationId
    };
    session = this.persistReview(session.id, review);
    const experimentBeforeLayer = this.experiments.get(experimentId);
    let scenario = this.iterations.getScenario(experimentBeforeLayer.scenarioId!);
    const alreadyAdded = scenario.patches.some((patch) => patch.id === proposal!.patch.id);
    if (!alreadyAdded) {
      if (proposal.patch.baseRevision !== scenario.previewRevision) {
        proposal = (
          await this.experiments.proposeNextLayerFromTrace(experimentId, {
            signal: decidedSignal,
            behavior
          })
        ).proposal;
        review = { ...review, nextPatch: proposal };
        session = this.persistReview(session.id, review);
      }
      scenario = this.iterations.addLayer(scenario.id, proposal);
    }
    review = {
      ...review,
      nextPatch: proposal,
      status: decidedSignal === review.recommendation.recommendedSignal ? "confirmed" : "overridden",
      finalSignal: decidedSignal,
      observationId: promoted.observationId,
      decidedAt: nowIso()
    };
    session = this.persistReview(session.id, review);
    return {
      session,
      experiment: this.experiments.get(experimentId),
      scenario,
      review,
      proposal,
      finalSignal: decidedSignal,
      observationId: promoted.observationId
    };
  }
}
