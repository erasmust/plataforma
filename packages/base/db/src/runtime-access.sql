-- Applied after Drizzle and pg-boss. The administrator owns all schema objects.
SELECT pg_advisory_xact_lock(hashtext('ea.runtime-access'));

DO $$
DECLARE
  app_oid oid;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ea_app') THEN
    CREATE ROLE ea_app LOGIN NOINHERIT;
  END IF;

  SELECT oid INTO app_oid FROM pg_roles
    WHERE rolname = 'ea_app' AND rolcanlogin AND NOT
      (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls);
  IF app_oid IS NULL
    OR EXISTS (SELECT FROM pg_auth_members WHERE member = app_oid)
    OR EXISTS (SELECT FROM pg_shdepend
      WHERE refclassid = 'pg_authid'::regclass AND refobjid = app_oid AND deptype = 'o')
  THEN
    RAISE EXCEPTION 'ea_app must be an unprivileged login without role memberships or ownership';
  END IF;

  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM ea_app', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ea_app', current_database());
  IF has_database_privilege('ea_app', current_database(), 'CREATE, TEMPORARY') THEN
    RAISE EXCEPTION 'ea_app cannot have CREATE or TEMPORARY on the application database';
  END IF;
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC, ea_app;
REVOKE ALL ON SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle FROM PUBLIC, ea_app;
GRANT USAGE ON SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine TO ea_app;
REVOKE ALL ON ALL TABLES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle FROM PUBLIC, ea_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle FROM PUBLIC, ea_app;
REVOKE ALL ON ALL ROUTINES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle FROM PUBLIC, ea_app;

-- Defaults belong to the migration role. PUBLIC's built-in routine EXECUTE
-- is global, and any defaults added per schema must be revoked separately.
ALTER DEFAULT PRIVILEGES REVOKE ALL ON SCHEMAS FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON SEQUENCES FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON ROUTINES FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle REVOKE ALL ON TABLES FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle REVOKE ALL ON SEQUENCES FROM PUBLIC, ea_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA identity, audit, jobs, sources, institutions, catalog, mobility, memory, ai_port, engine, drizzle REVOKE ALL ON ROUTINES FROM PUBLIC, ea_app;

-- Better Auth: registration, verification, session, 2FA, account deletion (S-07) and rate limiting.
-- identity.membership stays without direct DELETE: deleting a user removes memberships only via ON DELETE CASCADE.
GRANT SELECT, INSERT, UPDATE, DELETE ON identity."user" TO ea_app;
GRANT SELECT, INSERT, DELETE ON identity.account TO ea_app;
GRANT UPDATE (password, updated_at) ON identity.account TO ea_app;
-- Better Auth prunes expired rate limit rows with deleteMany.
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.session, identity.verification, identity.two_factor, identity.rate_limit TO ea_app;
GRANT SELECT, INSERT ON identity.membership TO ea_app;
GRANT INSERT ON audit.event TO ea_app;

-- The web inserts the initial student membership. Team grants and revocations
-- use the owner, which bypasses RLS.
ALTER TABLE identity.membership ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_membership_read ON identity.membership;
CREATE POLICY app_membership_read ON identity.membership FOR SELECT TO ea_app USING (true);
DROP POLICY IF EXISTS app_membership_insert_student ON identity.membership;
CREATE POLICY app_membership_insert_student ON identity.membership FOR INSERT TO ea_app
  WITH CHECK (
    role = 'student' AND scope_type = 'global' AND scope_id IS NULL
    AND granted_by IS NULL AND valid_until IS NULL AND revoked_at IS NULL
  );

-- pg-boss 12: common partition, runtime queue creation (DML only), job
-- transitions and retention. Keep the migration metadata and DDL helpers private.
GRANT EXECUTE ON FUNCTION jobs.job_now(), jobs.create_queue(text, jsonb) TO ea_app;
GRANT SELECT ON jobs.version TO ea_app;
GRANT UPDATE (flow_on, monitor_backoff_on) ON jobs.version TO ea_app;
GRANT SELECT, INSERT ON jobs.queue TO ea_app;
GRANT UPDATE (
  monitor_claim_on, monitor_on, maintain_on, deferred_count, blocked_count,
  queued_count, ready_count, active_count, failed_count, retained_count,
  retained_on, total_count, singletons_active, ready_history
) ON jobs.queue TO ea_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs.job, jobs.job_common TO ea_app;
GRANT SELECT, DELETE ON jobs.job_dependency TO ea_app;
-- The supervisor prunes stale instance records even with registration disabled.
GRANT SELECT (id, heartbeat_on, heartbeat_seconds, started_on, stopped_on) ON jobs.instance TO ea_app;
GRANT DELETE ON jobs.instance TO ea_app;
-- FOR UPDATE SKIP LOCKED requires UPDATE on a column. Allow locks without writes.
GRANT UPDATE (id) ON jobs.instance TO ea_app;
ALTER TABLE jobs.instance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_instance_prune ON jobs.instance;
CREATE POLICY app_instance_prune ON jobs.instance TO ea_app USING (true) WITH CHECK (false);

-- Sources (I1-05): source metadata can be updated (status, robots cache, TDM),
-- while capture, capture_review, fetch_attempt, extraction and fragment are strictly append-only.
-- No DELETE is granted on any sources table.
GRANT SELECT, INSERT, UPDATE ON sources.source TO ea_app;
GRANT SELECT, INSERT ON sources.capture, sources.capture_review, sources.fetch_attempt TO ea_app;
GRANT SELECT, INSERT ON sources.extraction, sources.fragment TO ea_app;
GRANT SELECT, INSERT ON sources.private_course_card TO ea_app;
-- Original deletion is recorded without mutating the capture (I1-16).
GRANT SELECT, INSERT ON sources.capture_purge TO ea_app;

-- Institution curation. Plan revisions are insert-only, and parent identifiers
-- and primary keys remain fixed. A cohort can select a plan of its own degree.
GRANT SELECT, INSERT ON institutions.institution, institutions.centre, institutions.degree,
  institutions.study_plan, institutions.plan_cohort, institutions.vocabulary_term TO ea_app;
GRANT UPDATE (code, name, country, website, erasmus_code, source_url, source_quote) ON institutions.institution TO ea_app;
GRANT UPDATE (name, source_url, source_quote) ON institutions.centre TO ea_app;
GRANT UPDATE (centre_id, name, level, source_url, source_quote) ON institutions.degree TO ea_app;
GRANT UPDATE (study_plan_id, academic_year, source_url, source_quote) ON institutions.plan_cohort TO ea_app;
GRANT UPDATE (key, label, scope, valid_from, valid_until, source_url, source_quote) ON institutions.vocabulary_term TO ea_app;
-- Rule publication and revisions are inserts, including when publishing a draft.
GRANT SELECT, INSERT ON institutions.rule TO ea_app;
-- Mobility offer model (I3-01): programmes, calls, agreements and offers.
-- Parent/scope foreign keys and primary keys stay fixed on update; no DELETE.
GRANT SELECT, INSERT ON institutions.programme, institutions.call, institutions.agreement, institutions.offer TO ea_app;
GRANT UPDATE (code, name, description, source_url, source_quote) ON institutions.programme TO ea_app;
GRANT UPDATE (title, application_opens_at, application_closes_at, deadlines, source_url, source_quote) ON institutions.call TO ea_app;
GRANT UPDATE (origin_centre_id, destination_centre_id, code, isced_code, valid_from, valid_until, source_url, source_quote) ON institutions.agreement TO ea_app;
GRANT UPDATE (places, months, level, languages, language_requirement, notes, source_url, source_quote) ON institutions.offer TO ea_app;

-- Catalog (I1-08, I2-05a): draft publication is the only allowed update on
-- course_edition. Versioned syllabus embeddings are strictly append-only.
GRANT SELECT, INSERT ON catalog.course, catalog.course_edition, catalog.plan_course, catalog.course_edition_embedding TO ea_app;
GRANT SELECT, INSERT ON catalog.plan_course_edition TO ea_app;
GRANT UPDATE (status, supersedes_edition_id, published_at, published_by) ON catalog.course_edition TO ea_app;

-- Mobility (I2-08): students manage and self-delete only their own context
-- (enforced by authorize() over UserResource); user_id, id and created_at stay immutable.
GRANT SELECT, INSERT, DELETE ON mobility.student_context TO ea_app;
GRANT UPDATE (
  institution_id, degree_id, study_plan_id, plan_cohort_id,
  academic_year, period, languages, origin_course_ids, updated_at
) ON mobility.student_context TO ea_app;

-- Mobility (I3-03): students manage and self-delete only their own destination
-- interests (enforced by authorize() over UserResource); id, user_id,
-- origin_institution_id, destination_institution_id and created_at stay immutable.
GRANT SELECT, INSERT, DELETE ON mobility.destination_interest TO ea_app;
GRANT UPDATE (offer_id, priority, notes, updated_at) ON mobility.destination_interest TO ea_app;

-- M7-07 (D39): an original selection may only be removed or read after creation.
GRANT SELECT, INSERT, DELETE ON mobility.saved_offer TO ea_app;

-- Mobility (I2-10): proposal drafts are privately editable and self-deletable
-- with column-scoped UPDATE (ownership and institution keys stay immutable).
-- Saved proposal versions and exports are strictly append-only (SELECT, INSERT);
-- proposal_version is also protected by the `proposal_version_immutable` trigger.
GRANT SELECT, INSERT, DELETE ON mobility.proposal_draft TO ea_app;
GRANT UPDATE (
  academic_year, period, title, revision, blocks, doubts, updated_at
) ON mobility.proposal_draft TO ea_app;
GRANT SELECT, INSERT ON mobility.proposal_version, mobility.proposal_export TO ea_app;

-- Mobility (M6-08): when the student last looked at their home, one row per
-- student keyed by the actor's own id (never by the request). The two instants
-- are overwritten on each visit; DELETE serves account deletion (S-07).
-- user_id stays immutable.
GRANT SELECT, INSERT, DELETE ON mobility.home_visit TO ea_app;
GRANT UPDATE (last_seen_at, since_at) ON mobility.home_visit TO ea_app;

-- Memory (I2-07): analysis_memory allows INSERT and review-status transition only;
-- analysis_dependency and invalidation_event are strictly append-only. No DELETE.
GRANT SELECT, INSERT ON memory.analysis_memory TO ea_app;
GRANT UPDATE (review_status, needs_review_reason, marked_for_review_at) ON memory.analysis_memory TO ea_app;
GRANT SELECT, INSERT ON memory.analysis_dependency, memory.invalidation_event TO ea_app;

-- AI Port (I2-02a, AR-18): ai_run, ai_cache and budget reservation/settlement/
-- reconciliation ledgers are strictly append-only (SELECT and INSERT only;
-- no UPDATE or DELETE). Ledger tables are also protected by append-only triggers.
GRANT SELECT, INSERT ON
  ai_port.ai_run,
  ai_port.ai_cache,
  ai_port.ai_budget_reservation,
  ai_port.ai_budget_settlement,
  ai_port.ai_budget_reconciliation
TO ea_app;

-- Engine (I2-06a): analysis blocks, claims and doubts are insert-only;
-- engine.analysis allows column-scoped lifecycle updates only. No DELETE.
GRANT SELECT, INSERT ON engine.analysis, engine.analysis_block, engine.analysis_claim, engine.analysis_doubt TO ea_app;
GRANT UPDATE (status, is_partial, llm_model_version, prompt_version, rule_verdicts, completed_at) ON engine.analysis TO ea_app;
