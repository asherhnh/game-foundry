# Game Foundry

Local-first, single-user, AI-native game design and production workbench. This is the thin vertical slice approved after expert review—not a generic graph database, event-sourcing platform, or multi-tenant SaaS.

## What is implemented

- **Hybrid authority model**
  - Intent and constraints live in a small typed graph.
  - Jobs, grants, evidence, audit and operation intents live in SQLite transaction tables.
  - Real files remain in Git or are referenced by content URI and SHA-256.
- **Transactional design patches**
  - Zod-validated `DesignPatch`.
  - Compare-and-swap on project revision.
  - Atomic rollback on invalid patches.
  - Hard dependency-cycle rejection.
- **Atomic iteration operations**
  - SQLite transactions use nested savepoints, so domain services can safely compose without falsely claiming a new outer transaction.
  - Creating a tournament is one atomic unit across its tournament row, entrant scenarios, bound experiments and ordered trial plan. A failure on any entrant rolls back every earlier entrant.
  - Recording an experiment outcome updates the experiment and attaches/fails its evidence in one transaction. An injected evidence-write failure leaves the experiment running with no partial evidence.
  - Promoting a scenario and promoting a tournament winner are each atomic across graph revision/snapshot/audit, evidence binding, experiment outcome and status changes. An injected failure after the graph merge rolls back the merged graph, new snapshot/audit, technical evidence, experiment outcome, scenario status and tournament status together; a retry then succeeds once.
- **Deterministic rules and gates**
  - `hard`, `warning`, `advisory` findings.
  - Full-graph deterministic evaluation.
  - Evidence binds subject IDs, dependency digest, environment digest and artifact hash.
  - A design change automatically makes dependent evidence stale and re-blocks the gate.
  - Evidence coverage follows the intent graph: an active `experiment` node is covered when fresh passed evidence targets the node itself or the subject connected through a `validates` relation (either edge direction). This fixes the previous false “missing evidence” health report when evidence correctly targeted the mechanic tested by the experiment.
  - G1 therefore requires at least one active design experiment to be covered by fresh passed player-behavior evidence. Technical + player evidence attached to an unrelated node no longer makes G1 pass; it returns the hard blocker `GF-G1-EXPERIMENT-COVERAGE`.
  - Design Health now includes **pillar evidence chain** coverage. Fresh passed player-behavior evidence covers a pillar only when its subject is the pillar itself or can reach it along directed `produces` / `supports` edges (for example mechanic → loop → promise → pillar). Missing chains are reported as exact pillar gaps instead of a fake score.
  - G1 now enforces the same pillar chain: every active pillar must be reachable from fresh passed player-behavior evidence. Otherwise the gate is hard-blocked with `GF-G1-PILLAR-COVERAGE` and the exact uncovered pillar IDs, preventing “a mechanic passed” from masquerading as validated player experience.
  - Design-quality checks cover player verb, decision tension, observable feedback, pillar observability, pacing variation, prewritten experiment signals, content demand versus scope cap, and valid evidence coverage.
  - Content demand above explicit enemy/Boss caps is a hard conflict; missing design articulation is a warning with the exact node and fix.
- **Design Health**
  - No fake numeric score: each dimension reports covered/total, status (`covered`, `thin`, `missing`), exact gap nodes and a fix.
  - Content budget is calculated from active systems against numeric constraints.
  - Evidence coverage only counts fresh, passed evidence bound to active experiments on the current revision.
- **Director Studio**
  - Local React/Vite UI.
  - Conversation + local impact projection + gate inspector.
  - Proposed patch shows rationale, confidence, strongest counterargument, stronger alternative, real-time findings and explicit apply action.
  - Key design conflicts produce multiple executable alternative patches (for example active release, passive cooling, staged burst), each with its own counterargument and rules preview.
  - Demo Director works without credentials; optional OpenAI-compatible provider is enabled only when `OPENAI_API_KEY` is configured.
  - `IterationMemoryService` builds an as-of-revision memory brief before every design proposal: fresh evidence, recent experiment outcomes and behavior summaries, candidates rejected/rolled back in the same context, recent rollback revisions, and the current G0–G6 blockers/warnings recomputed against the exact state being proposed on. The OpenAI-compatible gateway receives this authoritative brief in its prompt and is explicitly instructed not to re-propose a rejected direction without explaining what evidence or constraint changed.
  - Every proposal carries `memoryUsed` counts plus the latest concrete lesson. Director Studio displays this directly under the proposed patch, so the user can see which real iteration history informed the recommendation instead of trusting an opaque model context.
  - Proposal output is checked against remembered candidate signatures after normalizing parameters through the registered mechanism schema. If a local or model-generated patch recreates a candidate rejected/rolled back in the same context, the proposal gets `memoryConflict` and Director Studio shows the exact rejected label in a high-visibility warning. The proposal is not silently rewritten; the human can still choose to revisit it knowingly.
  - The same memory provider and post-generation conflict check now run on the automatic `trace → Director review → next layer` and feedback-to-layer paths, not just the chat box. A remembered collision is displayed inside the trace review's next-patch card before the human confirms or overrides the signal.
- **Iteration Lab**
  - `Sketch` stores free-form, non-binding candidates without touching main state or gates.
  - A `Scenario` is an immutable baseline + ordered patch layers; scenarios never merge with each other.
  - Iteration Lab can ask Director for the next layer against the scenario's own preview revision without touching main.
  - A layer that only changes timestamps, labels or reapplies identical mechanism parameters is rejected as a no-op instead of manufacturing fake progress.
  - Every layer immediately previews node/edge changes, evidence invalidation, rule findings and gate transitions.
  - Promotion is compare-and-swap against the original main revision; stale scenarios are rejected instead of silently merged.
  - Committed or abandoned scenarios remain inspectable; main state only changes when the user promotes a scenario.
- **Safe rollback**
  - Every project creation and main-state patch writes an immutable `graph_revisions` snapshot in the same SQLite transaction as the graph change. This is a compact snapshot history for recovery, not event sourcing.
  - “撤销最近一次主线改动” in Iteration Lab never deletes or rewrites old revisions. It requires the current revision (CAS), restores the previous snapshot's nodes and edges, and records the result as a new revision with `cause=rollback`.
  - Rollback marks superseded promoted scenarios and tournaments as `rolled_back`, preserves the historical experiment result, and refuses to re-promote the rolled-back tournament directly. A new experiment is required.
  - Evidence is not manually edited during rollback: dependency digests are recomputed against the restored main state, so evidence from the undone state becomes stale while evidence whose dependencies match again can become fresh.
  - A rollback snapshot cannot be rolled back past the seeded/onboarding baseline; repeated explicit rollback continues one earlier original revision at a time rather than toggling back to the bad state.
- **Experiment Lab**
  - Creates playtest experiments against either main state or one open scenario.
  - Locks hypothesis, target players and positive/negative/ambiguous signals before observation.
  - Locks a participant sample floor at creation. Player-behavior experiments require at least **2 distinct participants** and cannot be weakened through the API; technical/other evidence defaults to 1 unless a higher floor is supplied. Tournament entrants inherit their planned `requiredSamples` (2–3) as the floor.
  - Duplicate observations from the same participant (case/whitespace normalized) do not increase the floor. With one distinct participant, “passed” is rejected in the service and disabled in the UI; a clear blocker may still be stopped early as `failed` or `inconclusive`, and its evidence records the unmet floor explicitly.
  - Records participant, phase, elapsed time, raw behavior, exact quote and signal; interpretations remain separate.
  - A passed/failed outcome becomes evidence bound to the scenario preview revision and its dependency digest.
  - Passed outcome is allowed only after the distinct-participant floor is met. Evidence reports include `sampleFloor` (`requiredParticipants`, `distinctParticipants`, `met`, `remaining`) and the summary states whether the floor was met; a failed early-stop keeps the experiment honest instead of manufacturing a pass.
  - For `player_behavior`, passing requires the count of preset **positive** observations to be strictly greater than the count of **negative** observations. Zero positive observations produce `NO_POSITIVE_SIGNAL`; a tie or negative majority (for example 1 positive / 1 negative) produces `POSITIVE_NOT_DOMINANT`. Ambiguous observations never count as positive, and the human can record `failed` or `inconclusive`, never a fake `passed`.
  - Tournament promotion respects the same boundary. A human may override the Director and promote a candidate whose observed signals contain no positive behavior, but the experiment is recorded as `inconclusive`, no passed player evidence is manufactured, and G1 remains blocked for missing player evidence. If positive behavior exists and the sample floor is met, promotion records `passed` and transfers both technical + player evidence normally.
  - Scenario-bound evidence is excluded from main gates until that scenario is promoted; promotion transfers it atomically to main.
  - Negative and ambiguous observations are summarized into a grounded feedback prompt used by Director to generate the next scenario layer.
  - Director reads the current mechanism before responding: when “wait until full, then press” feedback arrives on a `staged_burst` layer, it proposes a different testable hypothesis, `opening_window`, rather than reapplying the same burst parameters.
  - Every experiment stores the exact scenario revision and graph snapshot it was created against. Its observations and evidence remain bound to that revision even if the scenario later gains more layers.
  - Experiment records expose `scenarioRevision`, `latestScenarioRevision` and `bindingStale`. Once a scenario gains a layer, the old experiment is historical only: manual observations, Godot launches, scripted captures and further feedback-to-layer generation are rejected in the service and disabled in the UI with the exact two revisions shown. A fresh experiment must be created against the current scenario revision.
  - Committing, abandoning or rolling back a scenario automatically abandons any still-running experiments on that scenario; completed historical outcomes remain intact.
  - Scenario promotion transfers only evidence bound to the final promoted revision. Evidence from earlier intermediate layers stays tied to the committed scenario and cannot silently validate later layers.
- **Strategy Sandbox**
  - Recomputes a deterministic heat-loop policy simulation for every scenario preview layer.
  - Compares threshold strategies for damage, damage/turn, releases, waits and overheats.
  - `opening_window` adds a visible, predictable opening cadence: an opening-aware policy waits for the window, but cashes out before the next attack would overheat.
  - When timing matters, the sandbox reports `GF-SIM-OPENING-TIMING-MATTERS` and compares the opening-aware result against every fixed heat threshold.
  - Flags dominant strategies, unrewarded risk and threshold choices with identical outcomes.
  - Results explicitly remain hypotheses for a real playable experiment, not evidence of fun or final balance.
- **Godot Micro Lab**
  - Materializes the selected open scenario into a real Godot 4.7.2 project under `.foundry/microlabs/<scenario>/r<revision>/` using that layer's variant, heat parameters and opening cadence.
  - The normal window supports keyboard play: `Space` attack, `S` wait, `R` release, `Enter` restart and `Esc` exit.
  - Headless autoplay supports fixed heat thresholds and `opening_safe`; an opening-window scenario automatically runs `opening_safe`.
  - The training dummy's durability is derived from the strategy upper bound so all policies run the full horizon. Automated tests assert exact parity between the TypeScript strategy sandbox and the Godot result for damage, attacks, releases, opening releases, waits and overheats.
  - A passed headless run attaches a real technical evidence report bound to the scenario preview revision and environment digest. Adding another layer makes that evidence stale and re-blocks G1 until a new run is verified.
  - This is real engine execution, but not real-window rendering, input hardware, feel or human-player evidence; those remain separate evidence kinds.
- **Real window trace capture**
  - Experiment Lab can launch the bound scenario in the real Godot window and assign it a server-created session id; no participant name, OS user name or free-text personal data is collected.
  - The generated game records a strict `schemaVersion: 1` trace of semantic actions only (`attack`, `wait`, `release`, `restart`), monotonic elapsed milliseconds, heat before/after, damage, opening-window use and overheat outcome. It also records attempts, finish reason, dropped-event count, variant, engine version and build digest.
  - Traces are written to a temporary file and renamed into `.foundry/traces/` at window exit. The server hashes the raw file, validates it with Zod and checks session, scenario, experiment, preview revision, variant, engine version, driver mode and build digest before accepting it.
  - Experiment Lab polls only while a window session is pending. A captured session appears with an inspectable action timeline and an eight-value summary.
  - Director then reads the verified trace and returns `trace-review-v1`: recommended signal, confidence, trace facts supporting it, strongest counterargument, limitations, and a concrete next-layer patch preview generated against the scenario's current revision.
  - The user makes one decision: confirm the recommendation or override it to `positive`, `negative`, or `ambiguous`. Confirmation/override persists an idempotent trace-backed observation and adds the Director patch as the next scenario layer. An override regenerates the patch from the overridden signal; repeating the same decision returns the existing observation/layer instead of duplicating either.
  - Scripted traces may run the same analysis as a clearly labeled self-test preview, but they show no human decision button and cannot create observations, evidence, or scenario layers.
  - Trace-backed observations keep `sourceKind: godot_window_trace` and `sourceSessionId`; experiment evidence lists `sourceSessionIds` and embeds the exact observations used.
  - A trace becomes stale if the scenario gains a new layer, a tampered digest is rejected, a crashed/closed process with no trace becomes `rejected`, and scripted self-tests cannot be promoted into human behavior evidence.
  - The signal judgment is intentionally the only manual classification step. Deriving the raw behavior summary is deterministic; the platform does not let an LLM invent what the player did.
  - Window launches pass deterministic `--screenshot-start` and `--screenshot-result` paths under `.foundry/screenshots/`. After `process_frame` + `RenderingServer.frame_post_draw`, Godot saves the actual 960×540 viewport PNG at start and at a terminal result; scripted/headless runs do not pass these arguments and cannot fabricate a window screenshot.
  - `LabSessionKernel` checks PNG signature, 8-byte–5 MB size bounds and SHA-256 before exposing screenshot metadata. Experiment Lab fetches them through the admin-authenticated `/api/labs/sessions/:id/screenshots/:kind` route and displays the start/result frames beside the trace timeline; player tickets cannot access this route.
- **Non-heat holdout: Lantern Measure**
  - A second seeded project, `holdout_lantern_jug`, is a turn-based two-jug measuring puzzle using only the existing 12 node types and edge vocabulary.
  - `BalanceLabService` is a mechanism adapter (`jug_puzzle`) with its own Godot project, BFS optimal solution, v1 semantic trace, recommendation profile and patch variants. Core graph patches, scenarios, experiments, trace review, observation promotion, evidence and gates contain no water-jug-specific rules.
  - The real Godot headless solve must reach 4 liters in exactly 6 moves for the 5/3 baseline. A Director review recommends the next mechanism parameter patch (`7/4`, target 5, 10-turn window), and a hard 8-turn follow-up; scripted traces remain calibration-only.
  - Holdout tests also verify revision isolation: evidence collected on r3 is not accepted on r4, while evidence collected on r4 survives promotion to main.
  - The topbar project selector switches among Ember Ring, Lantern Measure and Pulse Gate without mixing their records. Each project routes only through the lab adapters declared for its active mechanism while sharing the same window-capture, review, observation and next-layer flow.
- **Third mechanism shape: Pulse Timing**
  - A third seeded project, `demo_pulse` (“Pulse Gate”), activates the `pulse_timing` plugin: a moving target crosses a central hit zone and the player presses one key at the chosen moment.
  - The plugin is registered in the same `GameMechanismCatalog` as heat and jug. It supplies its own parameter proposal/search provider, Godot project generator, semantic trace schema/reviewer, real-window controls and generic lab presentation; no project-specific branch was added to Director, server dispatch, Experiment Lab or the kernel.
  - Search evaluates 6 timing candidates. Static target, sub-120ms impossible window and over-640ms no-pressure window are eliminated; the current baseline is excluded and `pulse_tight` / `pulse_fast` remain for real validation.
  - Scripted Godot execution runs the real timing state machine and records hit/miss/phase trace data as technical evidence only. A windowed run records `Space` strikes, `Enter` restarts and `Esc` exit with actual start/result screenshots.
  - The same experiment → trace review → observation → sample/pass gates → G1 path works end-to-end, including mechanic → loop → promise → pillar evidence reachability.
  - Two Pulse survivors complete the full paired tournament: planned players, repeated positive/negative signal patterns, stable divergent DecisionCard, human selection, winning experiment `passed`, hash-bound technical + player evidence, atomic promotion and G1 pass. Repeated scripted rounds for the same candidate revision now write the revision-level technical evidence idempotently instead of violating the evidence primary key.
  - The same revision-level technical evidence idempotence now applies to all three labs: rerunning Heat `runAuto` with the same policy, Jug `runScriptedTrace`, or Pulse `runScriptedTrace` creates a fresh session/trace but reuses the existing technical evidence row for that scenario revision instead of failing on a duplicate primary key.
  - Generic iteration memory is plugin-independent: abandoning a Pulse candidate and immediately asking Director for another timing proposal returns `memoryConflict` for the same normalized `pulse_fast` signature, just as it does for Heat and Jug.
- **Lab Session Kernel**
  - Heat-loop and jug-puzzle labs share one `LabSessionKernel` for trace storage, SHA-256 hashing, schema/binding verification, crash rejection, stale-revision checks, Director review persistence, confirm/override decisions, idempotent observation promotion and scenario layer generation.
  - Each lab supplies only an adapter: mechanism parameters, Godot project generation, trace parser, deterministic summary, recommendation and behavior description.
- **Lab Adapter Registry**
  - `LabRegistry.fromPlugins(...)` builds runtime registrations from the same plugins used by Director. It produces descriptors with mechanism kind, controls, capabilities and whether the adapter is active for the current graph.
  - `/api/state` returns `labs` descriptors and unified `labSessions` views containing summary cards and a normalized timeline. Experiment Lab no longer checks for heat/jug project IDs; it renders one session card component from those views.
  - All runtime actions use generic routes under `/api/labs/:labId/...` (`run-auto`, `launch`, `capture-scripted`, `sessions/review`, `sessions/decide`, `sessions/promote`). Legacy `/api/microlab/*`, `/api/balance-lab/*` routes and duplicate session arrays have been removed.
  - Strategy sandboxes are optional adapter-provided data: columns, rows, highlights, flags, note and default policy. Iteration Lab renders one generic table for heat-loop policies and the jug BFS shortest path; Pulse explicitly declares no deterministic strategy sandbox rather than fabricating one.
  - Adding a third mechanism requires one registered adapter and its presentation profile; project switching, Foundry construction by ID, server dispatch and Experiment Lab rendering stay unchanged.
- **Mechanism Proposal Adapters**
  - `MechanismRegistry` supplies the Director with mechanism labels, candidate templates, typed parameter schemas, active-mechanic discovery and proposal functions.
  - Heat-loop, water-jug and pulse-timing proposal text, candidate patches, defaults and Zod validation live in `mechanism-adapters.ts`; `director.ts` contains no mechanism-parameter branches or project-specific mechanic IDs.
  - Registered adapters are validated before leaving Director: a proposal must update exactly one active mechanic, keep its `simulation.kind`, and satisfy that mechanism's schema. Invalid parameter values are rejected before a scenario or commit is created.
  - `GameMechanismPlugin` combines the proposal adapter with the lab runtime factory, descriptor, strategy provider and session presenter. `createDefaultGameMechanismCatalog().extend(plugin)` is the single third-mechanism registration point.
  - Tests create one `toggle_demo` plugin and from that single object obtain Director templates/schema validation, Lab Registry discovery, session presentation and generic `/api/labs/toggle_demo/*` dispatch without changing Director, App, Server or Foundry.
  - The optional OpenAI-compatible gateway receives the registered mechanism contracts in its system prompt and applies the same post-generation parameter validation.
- **Plugin-bounded mechanism search**
  - Each plugin may declare a search provider: bounded candidate enumeration, deterministic evaluation, signature deduplication and a concrete proposal builder.
  - `MechanismSearchService` validates every generated candidate through the plugin schema, eliminates degenerate outcomes, removes duplicate strategy signatures, ranks only the survivors and emits proposals that already pass Director's mechanism validation.
  - Heat search evaluates 7 candidates: the currently active baseline is excluded as `GF-SEARCH-ALREADY-ACTIVE`; risk-unrewarded thresholds, a dominant fast-opening variant and a no-op cooling loop are also removed; only `opening_window`, `passive_baseline` and `passive_fast_cool` reach Iteration Lab / Godot / human choice.
  - Jug search evaluates 6 candidates: current `jug_classic` is excluded as already active; BFS removes an unsolvable 6/4 configuration and a 20-turn overly loose configuration; the 7/4 10-turn, 7/4 zero-slack and 8/5 alternate survive with distinct signatures.
  - Iteration Lab exposes “运行机制搜索”; it shows survivors, deterministic metrics, advisory flags and a single action to send a survivor into a scenario. Search never edits main, never creates evidence and never treats a score as fun.
  - Search now reads iteration memory from both tournament entrants and standalone scenarios/layers. In-flight trials, prior human rejections and prior promoted winners with the same mechanism-and-context signature are suppressed as `GF-SEARCH-IN_FLIGHT`, `GF-SEARCH-PRIOR-REJECTION` or `GF-SEARCH-PRIOR-WINNER`; this prevents duplicate tournaments and A/B oscillation.
  - Memory is context-sensitive rather than permanent. The fingerprint keeps every non-target design node/edge but masks the mutable details of the mechanism being searched. If surrounding design changes, old candidates reopen with `GF-SEARCH-HISTORY-CONTEXT-CHANGED`; if nothing changed, an explicit “明确复测已有候选” action is required and every reopened candidate carries `GF-SEARCH-HISTORY-RETEST`.
  - Creating a tournament or sending a survivor into Iteration Lab immediately refreshes the visible search report; answering or promoting a card likewise refreshes remaining candidates, so the UI never leaves a stale “create tournament” action behind.
- **Survivor tournament**
  - From a search report, one action creates the top 2–3 survivors as isolated open scenarios sharing the same main baseline, plus one bound experiment per entrant using the plugin-provided hypothesis and pass/fail/ambiguous signals.
  - Each entrant must collect at least 2 `P1/P2` paired human traces (configurable up to 3) before a product decision is eligible. Timings are excluded from the behavior signature; action labels, stable outcome metrics and the human signal are compared per paired participant.
  - Trial order is planned in advance: two entrants alternate `AB / BA / AB`; three entrants use a cyclic Latin square so each candidate occupies each position once. Only one ordered launch slot is ready at a time; the next unlock requires the previous Godot session to be captured, judged and promoted.
  - Only sessions bound to their planned `tournament_trials.session_id` count toward comparison, preventing post-hoc cherry-picking. Locked trials reject launch, and plan rows expose `P1/P2/P3`, order position, entrant and `locked/ready/in_progress/completed` status.
  - Missing samples with no observed divergence → `needs_more_traces`; a single-trial difference or incomplete pair → `sampling_transient` with no DecisionCard.
  - Repeated identical signatures/signals across pairs → `converged` with no card. Repeated divergence in the same winner direction → `divergent` and exactly one DecisionCard with paired-sample tradeoffs, recommendation, confidence, strongest counterargument, evidence/session references and “keep none”.
  - Divergence that flips direction before max samples stays `sampling_transient`; if it remains unstable at max samples → `unstable_no_decision` and no card.
  - Each completed planned sample carries its actual `orderIndex` and elapsed seconds. Order-effect diagnostics compare each entrant's early-position sample with its later-position sample: higher signal score or ≥20% faster at the later position counts as improvement.
  - If at least two entrants improve when late and none regress → `order_effect_suspected`, no DecisionCard. Mixed direction is recorded as `mixed`; insufficient distinct positions as `insufficient`.
  - Tournament UI shows `顺序 1→2` / elapsed-time diagnostics per entrant and blocks stable-divergence cards when late-position advantage is suspected.
  - Every judged human trial carries its validated start/result screenshot metadata. When a stable divergent DecisionCard is created, the card renders each observed candidate’s latest real Godot result frame (or start frame if no terminal frame) side by side with blind code, candidate label and participant, so behavior, signal and actual presentation can be judged together.
  - DecisionCard candidates now load both start and result frames through admin-authenticated blob URLs. Browser-side deterministic analysis downsamples to 240×135 and reports only visible facts: mean luminance band, mean colorfulness band, non-background coverage/density band, and the percentage of pixels that changed meaningfully from start to result.
  - The card explicitly states “仅描述像素可见差异，不判断美丑、可读性优劣或玩家喜好；最终由人决定.” AI/automation never converts these metrics into an aesthetic winner.
  - Creation stores a deterministic `orderSeed` and per-entrant blind code. The seed randomizes the balanced starting rotation while preserving AB/BA or Latin-square coverage; before completion the plan shows only the blind code, not the candidate name.
  - When enabled, one fixed non-scored practice trial runs before `P1`. It uses the same lab controls but is excluded from signatures, pairing and evidence counts; no experimental trial unlocks until the practice trial is captured and judged.
  - If `order_effect_suspected` is detected before all max samples are used, remaining unstarted trial orders are reversed transactionally and `reorder_count` is recorded.
  - Completed trials accept optional fatigue (`fresh/neutral/fatigued`) and familiarity (`new/familiar/fluent`) context. Diagnostics include later-position reports in the order-effect explanation.
  - **Pure player entry**: facilitator opens `/?player=1&projectId=<id>` in a separate page. That page calls only `/api/player/next` and `/api/player/launch`, never `/api/state`; it shows only Practice/round/order/blind code, “打开游戏”, and a waiting/completed message. Candidate names, mechanism controls/descriptions, signals, Director recommendations, metrics and history are absent from its API and DOM. The facilitator keeps the admin tab for signal judgment.
  - After the player closes Godot, the host trial row distinguishes “窗口仍开着” from “轨迹已捕获待判定”. A captured trial shows **去判定并解锁下一位**; clicking selects the bound experiment and opens Experiment Lab, where the existing auto-review flow runs. Confirming a signal writes the observation and returns to Iteration Lab with the next ordered trial unlocked.
  - `/api/session` no longer exposes the admin token. The local server injects `foundry-admin-token` meta only into workbench HTML; `?player=1` HTML contains no admin bootstrap. The facilitator exchanges its admin token for a 15-minute, project-scoped player ticket; ticket travels in the URL fragment and only authenticates `/api/player/next|launch`.
  - Player-ticket requests are rejected by `/api/state` and all other admin APIs; wrong-project and expired tickets return 403/401. Tickets live only in server memory and can be reissued when they expire.
  - Each ticket is now **single-trial one-time**: issuance binds it to the currently ready `trialId`. Launch is accepted exactly once; replay returns 409. The used ticket can only poll that trial’s `in_progress` status. When the trial is completed, the ticket retires and its next poll returns `{done:true}`; no later trial can be launched with the old URL. The facilitator must reissue a fresh ticket for the next ready trial.
  - Before React renders, PlayerRunner reads the fragment ticket into an in-memory prop and immediately runs `history.replaceState` to remove the hash. Address-bar screenshots, copied URLs, back/forward entries and reloads contain no ticket; a reload shows “缺少受限期票” and requires facilitator reissue.
  - The user answers through the card once; answered cards are not silently recreated on re-evaluation. Tournament entrants remain isolated until the user explicitly promotes one.
  - Answering a winner is consequential in one transaction: the selected entrant stays `open/running`, every losing entrant scenario becomes `abandoned`, every losing experiment becomes `abandoned`, and the tournament records `decision_status=selected`, `selected_entrant_id`. Choosing “都不保留” sets `decision_status=discarded` and abandons every entrant. DecisionCard UI then exposes one **打开获胜推演** action; main remains untouched until the user explicitly promotes that winner.
  - The answered card also exposes **提升获胜方案为主线**. Before any side effect, `TournamentService.promoteWinner` verifies CAS against the winner scenario base revision. It then records the human selection as the winner experiment’s `passed` outcome (creating player-behavior evidence at the experiment snapshot), attaches hash-bound technical evidence for the winner’s planned human traces/screenshots (trace SHA, engine, snapshot hashes, participants/signals), and delegates to scenario promotion. Success moves the winner scenario to `committed`, transfers only final-revision technical+player evidence, and records `promotion_status=promoted`, `promoted_revision`, `promoted_at`. If the rules have no remaining warnings G1 becomes `passed`; repeated promotion is idempotent. If main changed first, CAS rejects before evidence/outcome side effects and tournament remains `not_promoted`.
  - `pnpm run smoke:tournament-ui` is an isolated browser-level acceptance test. It seeds four real Godot window-trace fixtures into a temporary database, verifies the UI suppresses in-flight search candidates and offers only an explicit retest override, deliberately clicks the candidate the Director did **not** recommend, checks that answering abandons the loser without changing main, then clicks promotion and verifies the new revision, technical + player-behavior evidence in the actual Evidence Viewer and that only the remaining untested candidate reopens. It then clicks rollback, verifies the new restored revision, `rolled_back` records, the preserved experiment outcome and stale evidence in the Viewer.
- **Security kernel**
  - Loopback-only local HTTP service with per-process session token, Origin/Host checks and CSP.
  - Capability Grants bound to action, AgentRun, WorkOrder, namespace, target, expiry, use count, cost, state revision and artifact digest.
  - Grants are single-use by default, revocable and reject replay/stale revisions.
  - Shell-free Command Broker with executable allowlist, path containment, sanitized environment and process-tree timeout kill.
- **Recovery kernel**
  - Persistent Job Queue with idempotency key, lease, heartbeat, checkpoint, bounded retries and explicit `unknown_outcome`.
  - Outbox / Operation Intent reconciliation on restart.
  - Append-only hash-chained audit entries written in the same transaction as graph state.
- **Adapters and doctor**
  - Godot 4 + GdUnit4 detection.
  - itch.io Butler / credential / target detection.
  - Missing tools are reported as blocked; fixture evidence can never pass a gate.

## Run

Requires Node.js 24+ and pnpm.

### Windows one-click launcher

Double-click `outputs/启动 Game Foundry.vbs`. It runs without a console window, installs dependencies on first launch if needed, builds, starts the local server in the background, waits until `127.0.0.1:4317` is ready and opens the browser. A second double-click reuses the running server. Close the Game Foundry workbench browser window and the launcher-managed Node process exits automatically after its heartbeat expires; no separate stop file is required.

The same launcher also lives inside the project root. The operator-facing manual integrated into the Feishu SOP is available at [docs/平台使用说明书.md](docs/平台使用说明书.md).

```powershell
pnpm install
pnpm run doctor
pnpm test
pnpm build
pnpm run smoke:tournament-ui
pnpm run smoke:pulse-ui
pnpm run holdout
pnpm run dev:server
```

Open <http://127.0.0.1:4317>.

For UI hot reload use two terminals:

```powershell
pnpm run dev:server
pnpm run dev:web
```

Then open <http://127.0.0.1:4173>. Vite proxies `/api` to the local server.

## Current M0 status

`pnpm run doctor` now detects the existing local Godot 4.7.2 installation:

```json
{
  "godot": {
    "available": true,
    "path": "<local Godot 4.7.2 executable>",
    "version": "4.7.2.stable.official.ed1daf0bf",
    "matchesPin": true
  },
  "itch": { "available": false }
}
```

`pnpm run m0:godot` has executed the fixed fixture in real Godot headlessly: import, boot, `FOUNDRY_SMOKE_READY`, `FOUNDRY_SMOKE_PASS` and exit all passed. The engine executable and fixture hashes are recorded in `m0-evidence/godot-headless.json`.

This is deliberately narrow evidence. GdUnit4, a real rendered window, input replay, screenshot/video, performance, save, matching export templates, clean-directory Windows export, OS-level Worker isolation and Butler/itch remain blocked or unverified. The workbench therefore does **not** claim full M0 or itch.io completion.

To continue M0:

1. The adapter already discovers the local Desktop Godot 4.7.2 installation; optionally set `FOUNDRY_GODOT_BIN` to make deployment path-independent.
2. Install export templates matching the exact engine version and set `FOUNDRY_GODOT_TEMPLATES_VERIFIED=1` only after checksum verification.
3. Vendor and pin GdUnit4 in the Godot fixture; run headless unit/integration/startup tests.
4. Run the fixed 2D fixture in a real window, capture scripted input, screenshot, short recording, performance report and save evidence.
5. Export a Windows release build and verify it from a clean directory.
6. Install Butler, set `FOUNDRY_BUTLER_BIN`, prepare an unlisted itch.io project and `windows` channel, and configure credentials outside Worker-visible environment.
7. Only after all seven M0 checks pass should the project move to the real walking skeleton.

## Optional model configuration

The demo Director is deterministic and requires no API key. To use an OpenAI-compatible endpoint:

```powershell
$env:OPENAI_API_KEY = "..."
$env:OPENAI_BASE_URL = "https://api.openai.com/v1"
$env:OPENAI_MODEL = "gpt-4.1-mini"
pnpm run dev:server
```

Model output is still treated as an untrusted proposed patch and must pass schema, CAS and hard-rule validation.

## Security boundary

The current Windows implementation does **not** yet provide OS-level container isolation for a Worker running AI-generated Godot code. Git worktrees are not treated as a sandbox. Until a low-privilege Windows sandbox/container policy is verified:

- do not run untrusted generated Godot/plugin code as a production Worker;
- do not expose release or payment credentials;
- keep real external publishing disabled.

The Command Broker, short-lived grants, secret-free environment and separate release adapter are implemented, but real Worker sandboxing remains an M0 prerequisite.

## Tests

`pnpm test` covers:

- compare-and-swap and stale revision rejection;
- atomic rejection of dependency cycles;
- evidence freshness and automatic gate invalidation;
- sketches do not mutate main state;
- scenario impact preview without touching main;
- atomic scenario promotion and stale-baseline rejection;
- player observations generating a concrete next scenario layer;
- experiment outcomes becoming scenario-bound evidence and promoting with the scenario;
- dominant/risk-reward simulation flags across mechanical variants;
- simulation recomputation after a later scenario layer changes parameters;
- opening-window timing outperforming every fixed heat threshold;
- feedback changing a failed `staged_burst` hypothesis into `opening_window` instead of repeating it;
- rejection of no-op scenario layers;
- real Godot micro-lab execution and exact TypeScript simulation ↔ Godot policy parity;
- scenario technical evidence becoming stale after a later layer and passing again after a fresh Godot run;
- real Godot scripted trace capture with schema, hash, session and build-digest binding;
- scripted trace rejection from human evidence and idempotent one-time trace promotion;
- trace-backed observation → experiment evidence provenance;
- deterministic trace recommendation facts, confidence, counterargument and limitations;
- Director review preview followed by one-click confirm or human override;
- overridden signal regenerating the next patch and idempotent repeated decisions;
- scripted trace analysis preview without human decision/evidence privileges;
- tampered trace, invalid schema, crashed window and post-layer stale trace rejection;
- real viewport PNG signature/hash metadata, admin-only screenshot retrieval and scripted-run exclusion;
- turn-based water-jug holdout on the generic 12-node vocabulary;
- real Godot optimal 6-move solve and `jug_puzzle` trace/recommendation;
- no cross-revision evidence leakage: r3 evidence stays stale on r4, r4 evidence promotes to main;
- third lab adapter discovery/presentation/generic API dispatch;
- third mechanism proposal adapter with template and schema validation through Director;
- plugin-bounded search that eliminates degenerate/no-op/unsolvable/duplicate candidates before human testing;
- ordered AB/BA and Latin-square trial plans; locked launch rejection; trial-bound session filtering;
- early-vs-late order effect detection that blocks false mechanism-win cards;
- tournament observation screenshot metadata and side-by-side DecisionCard candidate frames;
- deterministic start→result visual facts (brightness/colorfulness/density/pixel-change) with human-only aesthetic judgment;
- seeded blind order rotation, fixed non-scored practice trial, automatic remaining-trial reorder and fatigue/familiarity context;
- minimal player API/DOM with no candidate, signal, recommendation or history leakage;
- scoped expiring player tickets with no admin-token bootstrap in player HTML and server-side admin API rejection;
- single-trial one-use ticket binding, replay rejection, post-completion retirement and fresh reissue;
- immediate ticket-fragment scrubbing with memory-only holding and reload non-replayability;
- two-player paired tournament sampling, transient/unstable no-card states and repeat-confirmed one-card divergence;
- transactional winner selection that abandons losing scenarios/experiments and preserves the winner for main promotion;
- one-action CAS winner promotion that attaches real trace/screenshot technical evidence plus selected player outcome, promotes both, reaches G1, and rejects stale main before side effects;
- advisory/warning semantics;
- design quality coverage and missing-field diagnostics without a fake score;
- content demand over enemy/Boss hard caps;
- Capability Grant scope, budget, binding, replay and revocation;
- idempotent Job creation, lease recovery and `unknown_outcome`;
- Outbox reconciliation;
- path escape, array arguments and shell-free command execution;
- local session authentication and real blocked adapter state;
- HTTP propose → commit flow.

`scripts/ui-smoke.ts` verifies the core browser path using installed Chrome: proposal → passive scenario → staged-burst layer → observation recording → Director-generated opening-window layer → strategy-sandbox timing warning → real Godot `opening_safe` run with opening releases → real Godot scripted self-test trace → captured timeline → Director self-test review preview with next patch and no human decision button → experiment outcome evidence → promotion → Evidence Viewer.

`scripts/holdout-ui-smoke.ts` switches the workbench to `Lantern Measure · Holdout`, creates a 7/4 jug scenario through Director Studio, launches the holdout lab from Iteration Lab → Experiment Lab, captures a real Godot optimal solve, and verifies the shared review panel hides human decisions for the scripted self-test.

```powershell
pnpm run dev:server
pnpm exec tsx scripts/ui-smoke.ts
pnpm exec tsx scripts/holdout-ui-smoke.ts
```

## Deliberately deferred

Dynamic multi-Worker scheduling, configurable A1–A3 upgrade UI, multi-engine, Steam, SaaS/multi-user, cloud sync, event sourcing/CQRS, graph merging, automatic rule hot-update, automatic paid-call retry and production Godot/itch execution before M0.
