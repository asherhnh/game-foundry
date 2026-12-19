import { chromium } from "playwright-core";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFoundry, FoundryRuntime } from "../src/core/foundry.js";
import { createFoundryServer } from "../src/server/app.js";

function cloneHumanTrace(
  runtime: FoundryRuntime,
  templateId: string,
  newId: string,
  elapsedMs: number
): string {
  const row = runtime.database.db
    .prepare("SELECT * FROM microlab_sessions WHERE id = ?")
    .get(templateId) as Record<string, unknown>;
  const trace = JSON.parse(readFileSync(String(row.trace_path), "utf8")) as Record<string, any>;
  const tracePath = path.join(runtime.dataDir, "traces", `${newId}.json`);
  writeFileSync(
    tracePath,
    JSON.stringify(
      {
        ...trace,
        sessionId: newId,
        driverMode: "human",
        elapsedMs,
        actions: trace.actions.map((action: Record<string, unknown>) => ({
          ...action,
          elapsedMs: Math.min(elapsedMs, Number(action.elapsedMs) + 800)
        }))
      },
      null,
      2
    ),
    "utf8"
  );
  runtime.database.db
    .prepare(
      `INSERT INTO microlab_sessions(
         id,project_id,scenario_id,experiment_id,preview_revision,variant,prototype_dir,trace_path,build_digest,
         engine_version,driver_mode,lab_kind,status,created_at,updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?, 'human','heat_loop','launched',?,?)`
    )
    .run(
      newId,
      String(row.project_id),
      String(row.scenario_id),
      String(row.experiment_id),
      Number(row.preview_revision),
      String(row.variant),
      String(row.prototype_dir),
      tracePath,
      String(row.build_digest),
      String(row.engine_version),
      new Date().toISOString(),
      new Date().toISOString()
    );
  return tracePath;
}

function writeTinyScreenshots(runtime: FoundryRuntime, sessionId: string): void {
  const dir = path.join(runtime.dataDir, "screenshots");
  mkdirSync(dir, { recursive: true });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2SJ8AAAAASUVORK5CYII=",
    "base64"
  );
  writeFileSync(path.join(dir, `${sessionId}-start.png`), png);
  writeFileSync(path.join(dir, `${sessionId}-result.png`), png);
}

const projectRoot = process.cwd();
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "foundry-tournament-ui-"));
cpSync(path.join(projectRoot, "dist"), path.join(tempRoot, "dist"), { recursive: true });
let runtime: FoundryRuntime | null = null;
let server: ReturnType<typeof createFoundryServer>["server"] | null = null;
let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

try {
  runtime = createFoundry(tempRoot, { seed: true });
  if (!runtime.godot.doctor().available) {
    process.stdout.write(`${JSON.stringify({ ok: true, skipped: "Godot is not installed." })}\n`);
  } else {
    const tournament = runtime.tournaments.create({
      projectId: runtime.demoProjectId,
      mechanismKind: "heat_loop",
      maxSurvivors: 2,
      requiredSamples: 2,
      maxSamples: 2,
      orderSeed: 0,
      practiceRequired: false
    });
    const signals = new Map([
      [tournament.entrants[0].id, "positive" as const],
      [tournament.entrants[1].id, "negative" as const]
    ]);
    for (const round of [0, 1]) {
      const planned = runtime.tournaments
        .get(tournament.id)
        .trials.filter((trial) => trial.roundIndex === round)
        .sort((left, right) => left.orderIndex - right.orderIndex);
      for (const [index, trial] of planned.entries()) {
        const entrant = tournament.entrants.find((item) => item.id === trial.entrantId)!;
        const scripted = runtime.microlab.runScriptedTrace(entrant.experimentId);
        const sessionId = `ui_human_trace_${round}_${index}`;
        cloneHumanTrace(runtime, scripted.id, sessionId, 18_000 + round * 5_000 + index * 700);
        writeTinyScreenshots(runtime, sessionId);
        runtime.database.db
          .prepare(
            "UPDATE tournament_trials SET session_id = ?, launched_at = ? WHERE id = ?"
          )
          .run(sessionId, new Date().toISOString(), trial.id);
        runtime.microlab.promoteSession(sessionId, { signal: signals.get(entrant.id)! });
      }
    }
    const evaluated = runtime.tournaments.evaluate(tournament.id);
    if (evaluated.comparisonStatus !== "divergent" || evaluated.decisionCards.length !== 1) {
      throw new Error(`Expected one divergent DecisionCard, got ${evaluated.comparisonStatus}.`);
    }
    const systemWinner = evaluated.entrants.find(
      (entrant) => signals.get(entrant.id) === "positive"
    )!;
    const humanWinner = evaluated.entrants.find(
      (entrant) => signals.get(entrant.id) === "negative"
    )!;
    const beforeRevision = runtime.graph.getProject(runtime.demoProjectId).revision;
    const created = createFoundryServer(runtime, "tournament-ui-smoke-admin-token");
    server = created.server;
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(4317, "127.0.0.1", resolve);
    });

    const executablePath =
      process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));

    const baseUrl = "http://127.0.0.1:4317";
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    if ((await page.getByRole("heading", { name: "Ember Ring" }).count()) === 0) {
      await page.getByRole("button", { name: /浏览示例项目/ }).click();
      await page.locator(".sample-projects summary").click();
      await page.locator(".project-card.sample").filter({ hasText: "Ember Ring" }).getByRole("button", { name: "打开示例" }).click();
    }
    await page.getByRole("heading", { name: "Ember Ring" }).waitFor();
    await page.locator(".nav-item").filter({ hasText: "Iteration Lab" }).click();
    await page.getByRole("heading", { name: "Iteration Lab" }).waitFor();
    await page.getByText("ONE HUMAN DECISION").waitFor();
    await page.getByText(`优先保留「${systemWinner.label}」`, { exact: false }).waitFor();
    await page.getByRole("button", { name: /运行机制搜索/ }).click();
    await page.locator(".search-report-counts", { hasText: /2\s*历史已验/ }).waitFor();
    if (
      (await page.locator(".search-survivor").count()) !== 1 ||
      (await page.locator(".search-survivor").filter({ hasText: /快速降温/ }).count()) !== 1 ||
      (await page.getByRole("button", { name: /创建前 .* 幸存者锦标赛/ }).count()) !== 0
    ) {
      throw new Error("The UI did not suppress in-flight candidates or exposed a duplicate tournament.");
    }
    await page.getByRole("button", { name: "明确复测已有候选", exact: true }).click();
    await page.locator(".search-flags", { hasText: "你正在明确复测已有候选" }).first().waitFor();
    if ((await page.locator(".search-survivor").count()) !== 3) {
      throw new Error("Explicit retest did not reopen the remembered candidates with a warning.");
    }
    await page.getByRole("button", { name: /运行机制搜索/ }).click();
    await page.locator(".search-report-counts", { hasText: /2\s*历史已验/ }).waitFor();

    // Deliberately override the Director recommendation through the real UI.
    await page.getByRole("button", { name: `保留「${humanWinner.label}」`, exact: true }).click();
    await page.getByText(`已选择：保留「${humanWinner.label}」`, { exact: false }).waitFor();
    await page.getByRole("button", { name: /提升获胜方案为主线/ }).waitFor();

    const beforePromotion = await page.evaluate(async () => {
      const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
      if (!adminToken) throw new Error("Admin token meta is missing.");
      return fetch("/api/state", { headers: { "x-foundry-token": adminToken } }).then((response) => response.json()) as Promise<any>;
    });
    if (beforePromotion.project.revision !== beforeRevision) {
      throw new Error("Answering the tournament card changed main before explicit promotion.");
    }
    const beforeTournament = beforePromotion.tournaments.find((item: any) => item.id === tournament.id);
    if (beforeTournament.decisionStatus !== "selected" || beforeTournament.promotionStatus !== "not_promoted") {
      throw new Error("Tournament did not stop at selected / not_promoted after the human choice.");
    }
    const selectedExperiment = beforePromotion.experiments.find(
      (item: any) => item.id === humanWinner.experimentId
    );
    const rejectedExperiment = beforePromotion.experiments.find(
      (item: any) => item.id === systemWinner.experimentId
    );
    if (selectedExperiment.status !== "running" || rejectedExperiment.status !== "abandoned") {
      throw new Error("Winner/loser experiment lifecycle is wrong after the human choice.");
    }

    await page.getByRole("button", { name: /提升获胜方案为主线/ }).click();
    await page
      .getByText(`获胜方案已提升到主线 rev ${beforeRevision + 1}；但观测信号未包含预期行为，实验记为 inconclusive`, {
        exact: false
      })
      .waitFor();
    const afterPromotion = await page.evaluate(async () => {
      const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
      if (!adminToken) throw new Error("Admin token meta is missing.");
      return fetch("/api/state", { headers: { "x-foundry-token": adminToken } }).then((response) => response.json()) as Promise<any>;
    });
    const promoted = afterPromotion.tournaments.find((item: any) => item.id === tournament.id);
    if (
      afterPromotion.project.revision !== beforeRevision + 1 ||
      promoted.promotionStatus !== "promoted" ||
      promoted.promotedRevision !== beforeRevision + 1
    ) {
      throw new Error("Winner promotion did not advance main exactly once.");
    }
    const technicalId = `ev:tournament:${tournament.id}:technical`;
    const playerId = `ev:${humanWinner.experimentId}:passed`;
    const technical = afterPromotion.evidence.find((item: any) => item.id === technicalId);
    const player = afterPromotion.evidence.find((item: any) => item.id === playerId);
    if (technical?.kind !== "technical" || !technical.fresh) {
      throw new Error("Promoted tournament technical evidence is missing or stale.");
    }
    const promotedExperiment = afterPromotion.experiments.find(
      (item: any) => item.id === humanWinner.experimentId
    );
    if (player || promotedExperiment.outcome !== "inconclusive") {
      throw new Error("A human override with no positive observed signal manufactured player-behavior pass evidence.");
    }
    await page.locator(".search-report-counts", { hasText: /1\s*历史已验/ }).waitFor();
    if ((await page.locator(".search-survivor").count()) !== 1) {
      throw new Error("Search did not reopen only the remaining untested candidate after promotion.");
    }

    await page.locator(".nav-item").filter({ hasText: "Evidence" }).click();
    await page.getByRole("heading", { name: "Evidence Viewer" }).waitFor();
    await page.getByText(technicalId, { exact: true }).waitFor();
    if ((await page.getByText(playerId, { exact: true }).count()) !== 0) {
      throw new Error("Evidence Viewer displayed passed player evidence for an inconclusive override.");
    }
    if (process.env.FOUNDRY_SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(process.env.FOUNDRY_SCREENSHOT_DIR, "foundry-tournament-promoted-evidence.png"),
        fullPage: true
      });
    }
    await page.locator(".nav-item").filter({ hasText: "Iteration Lab" }).click();
    await page.getByRole("button", { name: /撤销最近一次主线改动/ }).click();
    await page.getByText(`已生成主线 rev ${beforeRevision + 2}：恢复 r${beforeRevision} 的内容`, { exact: false }).waitFor();
    const afterRollback = await page.evaluate(async () => {
      const adminToken = document.querySelector<HTMLMetaElement>('meta[name="foundry-admin-token"]')?.content;
      if (!adminToken) throw new Error("Admin token meta is missing.");
      return fetch("/api/state", { headers: { "x-foundry-token": adminToken } }).then((response) => response.json()) as Promise<any>;
    });
    const rolledBackTournament = afterRollback.tournaments.find((item: any) => item.id === tournament.id);
    const rolledBackScenario = afterRollback.scenarios.find((item: any) => item.id === humanWinner.scenarioId);
    const rolledBackExperiment = afterRollback.experiments.find((item: any) => item.id === humanWinner.experimentId);
    if (
      afterRollback.project.revision !== beforeRevision + 2 ||
      rolledBackTournament.promotionStatus !== "rolled_back" ||
      rolledBackScenario.status !== "rolled_back" ||
      rolledBackExperiment.status !== "completed" ||
      rolledBackExperiment.outcome !== "inconclusive"
    ) {
      throw new Error("Rollback did not append a restored revision while preserving historical experiment results.");
    }
    if (afterRollback.evidence.find((item: any) => item.id === technicalId)?.fresh) {
      throw new Error("Evidence from the undone state remained fresh after rollback.");
    }
    await page.locator(".nav-item").filter({ hasText: "Evidence" }).click();
    await page.getByRole("heading", { name: "Evidence Viewer" }).waitFor();
    await page.locator(".evidence-card.stale", { hasText: technicalId }).waitFor();
    if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          project: "demo_ember",
          humanOverrodeRecommendation: true,
          answerDidNotChangeMain: true,
          loserAbandoned: true,
          promotedRevision: beforeRevision + 1,
          technicalEvidence: technicalId,
          playerEvidence: null,
          overrideWithoutPositiveSignalRecordedAsInconclusive: true,
          evidenceVisibleInViewer: true,
          duplicateTrialSuppressedInUi: true,
          explicitRetestOverrideAvailable: true,
          remainingUntestedCandidateReopened: true,
          rollbackRevision: beforeRevision + 2,
          rolledBackEvidenceStale: true
        },
        null,
        2
      )}\n`
    );
  }
} finally {
  if (browser) await browser.close();
  if (server?.listening) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  runtime?.database.close();
  rmSync(tempRoot, { recursive: true, force: true });
}
