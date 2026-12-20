import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export class FoundryDatabase {
  readonly db: DatabaseSync;
  readonly filePath: string;
  private transactionDepth = 0;
  private closed = false;

  constructor(filePath: string) {
    this.filePath = filePath;
    if (filePath !== ":memory:") {
      mkdirSync(path.dirname(filePath), { recursive: true });
    }
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.migrate();
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    if (this.transactionDepth > 0) {
      const savepoint = `foundry_sp_${this.transactionDepth}`;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.transactionDepth += 1;
      try {
        const result = fn();
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        throw error;
      } finally {
        this.transactionDepth -= 1;
      }
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.transactionDepth = 1;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.transactionDepth = 0;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_sample INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        workspace_path TEXT,
        stage TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS graph_revisions (
        project_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        cause TEXT NOT NULL,
        source_id TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, revision),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS graph_nodes (
        project_id TEXT NOT NULL,
        id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, id),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS graph_edges (
        project_id TEXT NOT NULL,
        id TEXT NOT NULL,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, id),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_graph_edges_from ON graph_edges(project_id, from_id);
      CREATE INDEX IF NOT EXISTS idx_graph_edges_to ON graph_edges(project_id, to_id);

      CREATE TABLE IF NOT EXISTS audit_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        actor TEXT NOT NULL,
        command TEXT NOT NULL,
        target TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scenarios (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        base_revision INTEGER NOT NULL,
        baseline_json TEXT NOT NULL DEFAULT '{}',
        patches_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sketches (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        proposal_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        workspace_path TEXT,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        summary TEXT NOT NULL DEFAULT '',
        memory_json TEXT NOT NULL DEFAULT '{}',
        provider TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_project ON conversations(project_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS conversation_messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        conversation_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_conversation_messages_conversation
        ON conversation_messages(conversation_id, seq);
      CREATE INDEX IF NOT EXISTS idx_conversation_messages_project
        ON conversation_messages(project_id, seq);

      CREATE TABLE IF NOT EXISTS evidence (
        project_id TEXT NOT NULL,
        id TEXT NOT NULL,
        scenario_id TEXT,
        graph_revision INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        subject_ids_json TEXT NOT NULL,
        dependency_ids_json TEXT NOT NULL,
        dependency_digest TEXT NOT NULL,
        environment_digest TEXT NOT NULL,
        artifact_uri TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, id),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS research_briefs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        idea TEXT NOT NULL,
        query TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ready',
        recommendation TEXT NOT NULL,
        recommendation_label TEXT NOT NULL,
        recommendation_reason TEXT NOT NULL,
        strongest_counterargument TEXT NOT NULL,
        next_validation TEXT NOT NULL,
        sources_json TEXT NOT NULL DEFAULT '[]',
        comparables_json TEXT NOT NULL DEFAULT '[]',
        findings_json TEXT NOT NULL DEFAULT '[]',
        decision TEXT,
        decision_note TEXT NOT NULL DEFAULT '',
        decided_at TEXT,
        created_at TEXT NOT NULL,
        valid_until TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_research_briefs_project ON research_briefs(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS gate_approvals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        gate TEXT NOT NULL,
        subject_digest TEXT NOT NULL,
        research_brief_id TEXT,
        approved_by TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (research_brief_id) REFERENCES research_briefs(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gate_approvals_project ON gate_approvals(project_id, gate, created_at DESC);

      CREATE TABLE IF NOT EXISTS vertical_slices (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'draft',
        graph_revision INTEGER NOT NULL,
        contract_json TEXT NOT NULL DEFAULT '{}',
        quality_json TEXT NOT NULL DEFAULT '{}',
        capacity_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        frozen_at TEXT,
        frozen_evidence_seq INTEGER NOT NULL DEFAULT 0,
        approved_at TEXT,
        approved_by TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS slice_hook_observations (
        id TEXT PRIMARY KEY,
        slice_id TEXT NOT NULL,
        participant TEXT NOT NULL,
        first_contact INTEGER NOT NULL DEFAULT 1,
        understand INTEGER NOT NULL DEFAULT 0,
        remembers_moment INTEGER NOT NULL DEFAULT 0,
        wants_continue INTEGER NOT NULL DEFAULT 0,
        can_describe INTEGER NOT NULL DEFAULT 0,
        quote TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (slice_id) REFERENCES vertical_slices(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_slice_hook_slice ON slice_hook_observations(slice_id, created_at);

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        state TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 1,
        budget_cents INTEGER NOT NULL DEFAULT 0,
        cost_cents INTEGER NOT NULL DEFAULT 0,
        lease_owner TEXT,
        lease_expires_at TEXT,
        heartbeat_at TEXT,
        checkpoint_json TEXT,
        result_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state, created_at);

      CREATE TABLE IF NOT EXISTS outbox (
        operation_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        intent_json TEXT NOT NULL,
        state TEXT NOT NULL,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS grants (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        action TEXT NOT NULL,
        agent_run_id TEXT NOT NULL,
        work_order_id TEXT NOT NULL,
        resource_namespace TEXT NOT NULL,
        target TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        max_uses INTEGER NOT NULL,
        used_count INTEGER NOT NULL DEFAULT 0,
        max_cost_cents INTEGER NOT NULL DEFAULT 0,
        spent_cents INTEGER NOT NULL DEFAULT 0,
        state_revision INTEGER NOT NULL,
        artifact_digest TEXT,
        approved_by TEXT NOT NULL,
        approval_evidence TEXT NOT NULL,
        nonce TEXT NOT NULL UNIQUE,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        status TEXT NOT NULL,
        context_hash TEXT NOT NULL,
        tools_policy_json TEXT NOT NULL,
        input_revision INTEGER NOT NULL,
        output_digest TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS work_orders (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        scope_json TEXT NOT NULL,
        acceptance_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS builds (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        commit_hash TEXT NOT NULL,
        artifact_sha256 TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS alpha_cycles (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        current_build_id TEXT,
        beta_risk_tests_json TEXT NOT NULL DEFAULT '[]',
        placeholders_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        frozen_at TEXT,
        note TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS beta_cycles (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        version TEXT NOT NULL DEFAULT 'rc-1',
        materials_json TEXT NOT NULL DEFAULT '{}',
        welfare_json TEXT NOT NULL DEFAULT '{}',
        rc_manifest_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        frozen_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS g4_test_matrix (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        applicability TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'not_run',
        note TEXT NOT NULL DEFAULT '',
        build_id TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_g4_tests_project ON g4_test_matrix(project_id, category);

      CREATE TABLE IF NOT EXISTS asset_rights (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        asset_name TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        license TEXT NOT NULL DEFAULT '',
        proof_uri TEXT NOT NULL DEFAULT '',
        ai_generated INTEGER NOT NULL DEFAULT 0,
        accepted INTEGER NOT NULL DEFAULT 0,
        restriction TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS asset_candidates (
        id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        kind TEXT NOT NULL,
        original_name TEXT NOT NULL,
        raw_path TEXT NOT NULL,
        cleaned_path TEXT,
        bytes INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending_human',
        source TEXT NOT NULL DEFAULT '',
        license TEXT NOT NULL DEFAULT '',
        ai_generated INTEGER,
        role TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, id),
        UNIQUE (project_id, sha256),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_asset_rights_project ON asset_rights(project_id, asset_type);

      CREATE TABLE IF NOT EXISTS online_feedback (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        release_id TEXT,
        source TEXT NOT NULL,
        summary TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        evidence_uri TEXT NOT NULL DEFAULT '',
        reporter TEXT NOT NULL DEFAULT '',
        affected_version TEXT NOT NULL DEFAULT '',
        fingerprint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        category TEXT,
        severity TEXT,
        triage_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        UNIQUE (project_id, fingerprint)
      );
      CREATE INDEX IF NOT EXISTS idx_online_feedback_project ON online_feedback(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS online_feedback_iterations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        feedback_id TEXT NOT NULL,
        problem_statement TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'proposed',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (feedback_id) REFERENCES online_feedback(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS online_incidents (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        release_id TEXT NOT NULL,
        title TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        evidence TEXT NOT NULL DEFAULT '',
        mitigation_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS online_hotfixes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        incident_id TEXT NOT NULL,
        base_release_id TEXT NOT NULL,
        title TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'proposed',
        patch_release_id TEXT,
        result_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (incident_id) REFERENCES online_incidents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS release_observations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        release_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'watching',
        window_hours INTEGER NOT NULL DEFAULT 24,
        summary TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        closed_at TEXT,
        outcome TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS test_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        build_id TEXT,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS defects (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        regression_build_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS releases (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version TEXT NOT NULL,
        build_id TEXT,
        status TEXT NOT NULL,
        artifact_sha256 TEXT,
        approval_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS decision_cards (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        gate TEXT NOT NULL,
        question TEXT NOT NULL,
        recommendation TEXT NOT NULL,
        confidence REAL NOT NULL,
        strongest_counterargument TEXT NOT NULL,
        stronger_alternative TEXT,
        evidence_ids_json TEXT NOT NULL,
        worst_case TEXT NOT NULL,
        reversible INTEGER NOT NULL,
        options_json TEXT NOT NULL,
        status TEXT NOT NULL,
        response TEXT,
        created_at TEXT NOT NULL,
        answered_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS experiments (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        scenario_id TEXT,
        name TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        target_players TEXT NOT NULL,
        positive_signal TEXT NOT NULL,
        negative_signal TEXT NOT NULL,
        ambiguous_signal TEXT NOT NULL,
        evidence_kind TEXT NOT NULL DEFAULT 'player_behavior',
        required_participants INTEGER NOT NULL DEFAULT 2,
        subject_ids_json TEXT NOT NULL,
        dependency_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'planned',
        outcome TEXT,
        scenario_revision INTEGER,
        scenario_context_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS observations (
        id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        participant TEXT NOT NULL,
        phase TEXT NOT NULL,
        elapsed_seconds INTEGER,
        behavior TEXT NOT NULL,
        quote TEXT NOT NULL DEFAULT '',
        signal TEXT NOT NULL,
        source_kind TEXT NOT NULL DEFAULT 'manual',
        source_session_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_observations_experiment ON observations(experiment_id, created_at);

      CREATE TABLE IF NOT EXISTS microlab_sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        experiment_id TEXT,
        preview_revision INTEGER NOT NULL,
        variant TEXT NOT NULL,
        prototype_dir TEXT NOT NULL,
        trace_path TEXT NOT NULL,
        build_digest TEXT NOT NULL,
        engine_version TEXT NOT NULL,
        driver_mode TEXT NOT NULL,
        lab_kind TEXT NOT NULL DEFAULT 'heat_loop',
        pid INTEGER,
        status TEXT NOT NULL DEFAULT 'launched',
        trace_sha256 TEXT,
        report_json TEXT,
        review_json TEXT,
        screenshots_json TEXT,
        observation_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_microlab_sessions_project ON microlab_sessions(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_microlab_sessions_experiment ON microlab_sessions(experiment_id, created_at);

      CREATE TABLE IF NOT EXISTS mechanism_tournaments (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        mechanism_kind TEXT NOT NULL,
        base_revision INTEGER NOT NULL,
        required_samples INTEGER NOT NULL DEFAULT 2,
        max_samples INTEGER NOT NULL DEFAULT 3,
        order_seed INTEGER NOT NULL DEFAULT 0,
        practice_required INTEGER NOT NULL DEFAULT 1,
        reorder_count INTEGER NOT NULL DEFAULT 0,
        selected_entrant_id TEXT,
        decision_status TEXT NOT NULL DEFAULT 'pending',
        promotion_status TEXT NOT NULL DEFAULT 'not_promoted',
        promoted_revision INTEGER,
        promoted_at TEXT,
        rolled_back_at TEXT,
        comparison_status TEXT NOT NULL DEFAULT 'not_compared',
        compared_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tournament_entrants (
        id TEXT PRIMARY KEY,
        tournament_id TEXT NOT NULL,
        candidate_id TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL,
        simulation_json TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        experiment_id TEXT NOT NULL,
        proposal_json TEXT NOT NULL,
        blind_code TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (tournament_id) REFERENCES mechanism_tournaments(id) ON DELETE CASCADE,
        FOREIGN KEY (scenario_id) REFERENCES scenarios(id) ON DELETE CASCADE,
        FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tournament_entrants_tournament ON tournament_entrants(tournament_id, created_at);

      CREATE TABLE IF NOT EXISTS tournament_trials (
        id TEXT PRIMARY KEY,
        tournament_id TEXT NOT NULL,
        entrant_id TEXT NOT NULL,
        round_index INTEGER NOT NULL,
        order_index INTEGER NOT NULL,
        session_id TEXT,
        launched_at TEXT,
        is_practice INTEGER NOT NULL DEFAULT 0,
        fatigue TEXT,
        familiarity TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (tournament_id) REFERENCES mechanism_tournaments(id) ON DELETE CASCADE,
        FOREIGN KEY (entrant_id) REFERENCES tournament_entrants(id) ON DELETE CASCADE,
        UNIQUE (tournament_id, round_index, order_index),
        UNIQUE (tournament_id, entrant_id, round_index)
      );
      CREATE INDEX IF NOT EXISTS idx_tournament_trials_plan ON tournament_trials(tournament_id, round_index, order_index);
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_turn_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        client_message_id TEXT NOT NULL,
        role TEXT NOT NULL,
        room TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'project',
        status TEXT NOT NULL,
        phase TEXT NOT NULL DEFAULT 'queued',
        request_json TEXT NOT NULL DEFAULT '{}',
        context_digest TEXT,
        context_summary_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        usage_json TEXT NOT NULL DEFAULT '{}',
        provider TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        UNIQUE(thread_id, client_message_id),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_agent_turn_runs_project ON agent_turn_runs(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_agent_turn_runs_status ON agent_turn_runs(status, created_at);

      CREATE TABLE IF NOT EXISTS agent_actions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        thread_id TEXT,
        run_id TEXT,
        tool_id TEXT NOT NULL,
        risk_tier TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        args_json TEXT NOT NULL DEFAULT '{}',
        args_digest TEXT NOT NULL,
        context_digest TEXT,
        base_revision INTEGER,
        status TEXT NOT NULL,
        result_json TEXT,
        error TEXT,
        idempotency_key TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        confirmed_at TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_agent_actions_project ON agent_actions(project_id, status, created_at);

      CREATE TABLE IF NOT EXISTS agent_trigger_events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_key TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        evidence_digest TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        processed_at TEXT,
        UNIQUE(project_id, trigger_key),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_agent_triggers_status ON agent_trigger_events(status, created_at);

      CREATE TABLE IF NOT EXISTS investment_mandates (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        objective TEXT NOT NULL DEFAULT '',
        success_definition TEXT NOT NULL DEFAULT '',
        deadline TEXT,
        weekly_hours REAL,
        total_hours REAL,
        cash_budget_cents INTEGER,
        ai_budget_cents INTEGER,
        currency TEXT NOT NULL DEFAULT 'CNY',
        risk_tolerance TEXT NOT NULL DEFAULT '',
        max_loss_cents INTEGER,
        red_lines_json TEXT NOT NULL DEFAULT '[]',
        financial_privacy INTEGER NOT NULL DEFAULT 1,
        approved_by TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, version),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS resource_ledger_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        mandate_version INTEGER,
        kind TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        amount_cents INTEGER,
        hours REAL,
        note TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL,
        source_ref TEXT,
        occurred_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_ledger_source
        ON resource_ledger_entries(source, source_ref) WHERE source_ref IS NOT NULL;

      CREATE TABLE IF NOT EXISTS investment_theses (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        content_json TEXT NOT NULL DEFAULT '{}',
        approved_tranche_json TEXT NOT NULL DEFAULT '{}',
        source_review_id TEXT,
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, version),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS board_reviews (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_key TEXT NOT NULL,
        as_of_revision INTEGER NOT NULL DEFAULT 0,
        evidence_digest TEXT NOT NULL DEFAULT '',
        resource_digest TEXT NOT NULL DEFAULT '',
        mandate_version INTEGER,
        thesis_version INTEGER,
        status TEXT NOT NULL,
        memo_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, trigger_key),
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_board_reviews_project ON board_reviews(project_id, created_at);

      CREATE TABLE IF NOT EXISTS board_decisions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        review_id TEXT NOT NULL,
        option_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        approved_tranche_json TEXT NOT NULL DEFAULT '{}',
        conditions TEXT NOT NULL DEFAULT '',
        override_reason TEXT NOT NULL DEFAULT '',
        board_reservation TEXT NOT NULL DEFAULT '',
        decided_by TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
    `);
    this.ensureColumn("conversations", "kind", "TEXT NOT NULL DEFAULT 'director'");
    this.ensureColumn("conversations", "last_room", "TEXT NOT NULL DEFAULT 'studio'");
    this.ensureColumn("conversations", "pinned_refs_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("scenarios", "baseline_json", "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn("projects", "description", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("projects", "is_sample", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("projects", "archived_at", "TEXT");
    this.ensureColumn("projects", "workspace_path", "TEXT");
    this.ensureColumn("scenarios", "status", "TEXT NOT NULL DEFAULT 'open'");
    this.ensureColumn("scenarios", "promoted_revision", "INTEGER");
    this.ensureColumn("scenarios", "rolled_back_at", "TEXT");
    this.ensureColumn("evidence", "scenario_id", "TEXT");
    this.ensureColumn("evidence", "graph_revision", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("experiments", "scenario_revision", "INTEGER");
    this.ensureColumn("experiments", "scenario_context_json", "TEXT");
    this.ensureColumn("experiments", "required_participants", "INTEGER NOT NULL DEFAULT 2");
    this.ensureColumn("observations", "source_kind", "TEXT NOT NULL DEFAULT 'manual'");
    this.ensureColumn("observations", "source_session_id", "TEXT");
    this.ensureColumn("microlab_sessions", "pid", "INTEGER");
    this.ensureColumn("microlab_sessions", "review_json", "TEXT");
    this.ensureColumn("microlab_sessions", "screenshots_json", "TEXT");
    this.ensureColumn("microlab_sessions", "lab_kind", "TEXT NOT NULL DEFAULT 'heat_loop'");
    this.ensureColumn("decision_cards", "tournament_id", "TEXT");
    this.ensureColumn("mechanism_tournaments", "required_samples", "INTEGER NOT NULL DEFAULT 2");
    this.ensureColumn("mechanism_tournaments", "max_samples", "INTEGER NOT NULL DEFAULT 3");
    this.ensureColumn("mechanism_tournaments", "order_seed", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("mechanism_tournaments", "practice_required", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("mechanism_tournaments", "reorder_count", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("mechanism_tournaments", "selected_entrant_id", "TEXT");
    this.ensureColumn("mechanism_tournaments", "decision_status", "TEXT NOT NULL DEFAULT 'pending'");
    this.ensureColumn("mechanism_tournaments", "promotion_status", "TEXT NOT NULL DEFAULT 'not_promoted'");
    this.ensureColumn("mechanism_tournaments", "promoted_revision", "INTEGER");
    this.ensureColumn("mechanism_tournaments", "promoted_at", "TEXT");
    this.ensureColumn("mechanism_tournaments", "rolled_back_at", "TEXT");
    this.ensureColumn("tournament_entrants", "blind_code", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("tournament_trials", "is_practice", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("tournament_trials", "fatigue", "TEXT");
    this.ensureColumn("tournament_trials", "familiarity", "TEXT");
    this.ensureColumn("vertical_slices", "frozen_at", "TEXT");
    this.ensureColumn("vertical_slices", "frozen_evidence_seq", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("work_orders", "kind", "TEXT NOT NULL DEFAULT 'godot_feature'");
    this.ensureColumn("work_orders", "objective", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("work_orders", "autonomy", "TEXT NOT NULL DEFAULT 'A2'");
    this.ensureColumn("work_orders", "worker_summary", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("work_orders", "files_json", "TEXT NOT NULL DEFAULT '[]'");
    this.ensureColumn("work_orders", "artifact_sha256", "TEXT");
    this.ensureColumn("work_orders", "verifier_report_json", "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn("work_orders", "build_id", "TEXT");
    this.ensureColumn("work_orders", "error", "TEXT");
    this.ensureColumn("work_orders", "updated_at", "TEXT");
    this.ensureColumn("builds", "sequence", "INTEGER NOT NULL DEFAULT 1");
    this.ensureColumn("builds", "directory", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("builds", "manifest_json", "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn("builds", "work_order_id", "TEXT");
    this.ensureColumn("defects", "details", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("defects", "disposition_note", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("defects", "build_id", "TEXT");
    this.ensureColumn("releases", "package_dir", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("releases", "package_sha256", "TEXT");
    this.ensureColumn("releases", "archive_path", "TEXT");
    this.ensureColumn("releases", "archive_sha256", "TEXT");
    this.ensureColumn("releases", "channel", "TEXT NOT NULL DEFAULT 'windows'");
    this.ensureColumn("releases", "visibility", "TEXT NOT NULL DEFAULT 'unlisted'");
    this.ensureColumn("releases", "published_at", "TEXT");
    this.ensureColumn("releases", "external_version", "TEXT");
    this.ensureColumn("releases", "rollback_release_id", "TEXT");
    this.ensureColumn("releases", "notes", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("releases", "rc_manifest_sha256", "TEXT");
    this.ensureColumn("releases", "updated_at", "TEXT");
    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_observations_source_session ON observations(source_session_id) WHERE source_session_id IS NOT NULL"
    );
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((item) => item.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
