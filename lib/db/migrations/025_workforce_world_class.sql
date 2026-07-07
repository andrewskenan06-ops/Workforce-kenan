-- Workforce Platform — World-Class Extension
--
-- Adds everything that moves the workforce module from "really good" to
-- world-class:
--   1. Briefing localization (auto-translated content per locale)
--   2. Briefing transcripts + captions (video/audio)
--   3. TTS generation for text/ mixed briefings
--   4. Offline cache manifest per employee
--   5. Briefing certificates (issued on completion)
--   6. AI comprehension grading (free-form rubric-graded responses)
--   7. Per-employee knowledge graph + spaced repetition
--   8. Safety incidents (becomes source for auto-generated next-day briefings)
--   9. Cases — observations, kudos, concerns, near-miss
--  10. Coaching notes (running 1:1 log)
--  11. Goals (SMART goals per employee)
--  12. Review cycles + questionnaire templates (extends performance_reviews)
--  13. Recognition (kudos, streaks)
--
-- Everything is tenant-scoped. Everything that can be AI-touched has
-- ai_generated / ai_confidence / ai_metadata / ai_reviewed_by columns.

-- ============================================================================
-- 1. BRIEFING LOCALIZATION
-- ============================================================================

-- Briefings are authored in a source language (workforce_briefings.source_locale)
-- and rendered into any number of target locales. One row per locale.
ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS source_locale VARCHAR(10) NOT NULL DEFAULT 'en-US',
  ADD COLUMN IF NOT EXISTS supported_locales JSONB NOT NULL DEFAULT '["en-US"]'::jsonb;

CREATE TABLE IF NOT EXISTS workforce_briefing_translations (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  locale                VARCHAR(10) NOT NULL,  -- en-US, es-MX, etc.
  title                 VARCHAR(255) NOT NULL,
  description           TEXT,
  text_content          TEXT,
  interaction_prompt    TEXT,
  interaction_config    JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Optional per-locale media (dubbed audio, captioned video)
  audio_url             TEXT,
  audio_duration_sec    INTEGER,
  video_caption_url     TEXT,  -- WebVTT url for this locale
  -- Translation provenance
  translation_source    VARCHAR(20) NOT NULL DEFAULT 'ai',  -- ai, human, mixed
  ai_model              VARCHAR(50),
  ai_confidence         NUMERIC(3,2),
  human_reviewed_by     INTEGER REFERENCES workforce_employees(id),
  human_reviewed_at     TIMESTAMPTZ,
  status                VARCHAR(20) NOT NULL DEFAULT 'generated',  -- generated, reviewed, published
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, briefing_id, locale)
);

CREATE INDEX IF NOT EXISTS idx_wf_bt_tenant_brief ON workforce_briefing_translations(tenant_id, briefing_id);
CREATE INDEX IF NOT EXISTS idx_wf_bt_tenant_locale ON workforce_briefing_translations(tenant_id, locale);

-- Preferred locale on employee record
ALTER TABLE workforce_employees
  ADD COLUMN IF NOT EXISTS preferred_locale VARCHAR(10) NOT NULL DEFAULT 'en-US';

-- ============================================================================
-- 2. TRANSCRIPTS + CAPTIONS
-- ============================================================================

-- Every uploaded video or audio gets a transcript (via Whisper/Mux captions).
-- Transcripts drive: search, TTS fallback, closed captions, translations.
CREATE TABLE IF NOT EXISTS workforce_briefing_transcripts (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  locale                VARCHAR(10) NOT NULL DEFAULT 'en-US',
  -- Source & provider
  source_type           VARCHAR(20) NOT NULL,  -- video, audio
  source_url            TEXT,                   -- media URL used to transcribe
  provider              VARCHAR(30) NOT NULL,  -- whisper-1, mux, manual
  -- Content
  full_text             TEXT NOT NULL,
  segments              JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- segments = [{ start_sec, end_sec, speaker, text }]
  webvtt_url            TEXT,                   -- URL of stored .vtt file if rendered
  word_count            INTEGER,
  -- AI-native
  ai_summary            TEXT,
  ai_key_points         JSONB,                  -- array of pulled-out "this is the key takeaway" points
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                VARCHAR(20) NOT NULL DEFAULT 'processing',  -- processing, ready, failed
  error                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, briefing_id, locale)
);

CREATE INDEX IF NOT EXISTS idx_wf_btr_tenant_brief ON workforce_briefing_transcripts(tenant_id, briefing_id);

-- Briefings gain a pointer to the primary transcript
ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS primary_transcript_id INTEGER REFERENCES workforce_briefing_transcripts(id);

-- ============================================================================
-- 3. TTS LISTEN-MODE
-- ============================================================================

-- For text briefings or mixed briefings, pre-generate an audio rendering so
-- employees can listen from the truck. One row per locale.
CREATE TABLE IF NOT EXISTS workforce_briefing_tts (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  locale                VARCHAR(10) NOT NULL DEFAULT 'en-US',
  provider              VARCHAR(30) NOT NULL DEFAULT 'openai',  -- openai, elevenlabs, azure
  voice                 VARCHAR(50),
  audio_url             TEXT NOT NULL,
  duration_sec          INTEGER,
  status                VARCHAR(20) NOT NULL DEFAULT 'processing',  -- processing, ready, failed
  error                 TEXT,
  source_text_hash      VARCHAR(64),  -- hash of the text it was rendered from (invalidates if edited)
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, briefing_id, locale)
);

CREATE INDEX IF NOT EXISTS idx_wf_btts_tenant_brief ON workforce_briefing_tts(tenant_id, briefing_id);

-- ============================================================================
-- 4. OFFLINE CACHE MANIFEST
-- ============================================================================

-- Clock terminals pre-download today's briefings at a quiet time (e.g., 5am)
-- so the 6am clock-in rush doesn't hit a flaky network. This table records
-- what the terminal has cached and when it refreshes.
CREATE TABLE IF NOT EXISTS workforce_terminal_cache (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  terminal_id           VARCHAR(100) NOT NULL,  -- physical terminal identifier (set at setup)
  location_id           INTEGER REFERENCES locations(id),
  manifest              JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- manifest = { briefings: [{id, updated_at, media_urls[]}], generated_at, version }
  last_sync_at          TIMESTAMPTZ,
  last_sync_status      VARCHAR(20),  -- success, partial, failed
  last_sync_error       TEXT,
  item_count            INTEGER NOT NULL DEFAULT 0,
  bytes_estimated       BIGINT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, terminal_id)
);

-- ============================================================================
-- 5. BRIEFING CERTIFICATES
-- ============================================================================

-- Issued when an employee completes a briefing (optionally, only when briefing
-- is marked certifiable). Auto-files under workforce_credentials with expiry.
CREATE TABLE IF NOT EXISTS workforce_briefing_certificates (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  completion_id         INTEGER NOT NULL REFERENCES workforce_briefing_completions(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  certificate_number    VARCHAR(60) NOT NULL,
  issued_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at            TIMESTAMPTZ,
  -- PDF rendering
  pdf_url               TEXT,
  pdf_generated_at      TIMESTAMPTZ,
  -- Link back to the credential record if one was created
  credential_id         INTEGER REFERENCES workforce_credentials(id),
  -- Verification
  verification_token    VARCHAR(80),  -- public token to verify authenticity
  revoked_at            TIMESTAMPTZ,
  revoked_reason        TEXT,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, certificate_number)
);

CREATE INDEX IF NOT EXISTS idx_wf_bc2_tenant_emp   ON workforce_briefing_certificates(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_bc2_tenant_brief ON workforce_briefing_certificates(tenant_id, briefing_id);

-- Briefings gain cert config
ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS issues_certificate BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS certificate_validity_days INTEGER,  -- NULL = no expiry
  ADD COLUMN IF NOT EXISTS certificate_credential_type VARCHAR(40);  -- e.g. 'osha', 'safety'

-- ============================================================================
-- 6. AI COMPREHENSION GRADING
-- ============================================================================

-- When interaction_type = 'response' (free-form), Claude grades the answer
-- against a rubric. This table stores the rubric + the grade per attempt.
CREATE TABLE IF NOT EXISTS workforce_briefing_rubrics (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  -- Rubric definition
  key_concepts          JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- key_concepts = [{concept: "lockout/tagout before service", weight: 1, keywords: [...]}]
  pass_threshold        NUMERIC(3,2) NOT NULL DEFAULT 0.70,
  min_length_chars      INTEGER DEFAULT 20,
  max_length_chars      INTEGER DEFAULT 2000,
  rubric_prompt         TEXT,  -- custom grading prompt (optional)
  -- AI
  ai_model              VARCHAR(50) DEFAULT 'claude-haiku-4-5',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, briefing_id)
);

-- Per-attempt grading output
CREATE TABLE IF NOT EXISTS workforce_response_grades (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  completion_id         INTEGER NOT NULL REFERENCES workforce_briefing_completions(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Input
  response_text         TEXT NOT NULL,
  -- AI grade
  overall_score         NUMERIC(3,2) NOT NULL,  -- 0.00-1.00
  passed                BOOLEAN NOT NULL,
  concept_scores        JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- concept_scores = [{concept, hit: true/false, evidence: "..."}]
  ai_feedback           TEXT,                   -- short feedback to show the employee
  ai_coaching_tip       TEXT,                   -- what they should re-learn if failed
  ai_model              VARCHAR(50),
  ai_cost_usd           NUMERIC(10,6),
  -- Human override
  reviewed_by           INTEGER REFERENCES workforce_employees(id),
  reviewed_at           TIMESTAMPTZ,
  override_passed       BOOLEAN,
  override_notes        TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_rg_tenant_emp  ON workforce_response_grades(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_rg_tenant_brief ON workforce_response_grades(tenant_id, briefing_id);

-- ============================================================================
-- 7. KNOWLEDGE GRAPH + SPACED REPETITION
-- ============================================================================

-- Each briefing is tagged with topics ("lockout-tagout", "ppe", "ladder-safety").
-- Per-employee mastery of each topic is tracked so we can resurface weak areas.
CREATE TABLE IF NOT EXISTS workforce_knowledge_topics (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slug                  VARCHAR(60) NOT NULL,
  label                 VARCHAR(255) NOT NULL,
  category              VARCHAR(40),   -- safety, ops, culture, compliance
  description           TEXT,
  parent_id             INTEGER REFERENCES workforce_knowledge_topics(id),
  -- Suggested repeat interval for spaced repetition
  default_refresh_days  INTEGER NOT NULL DEFAULT 90,
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, slug)
);

-- Many-to-many: briefing ↔ topics (with weight)
CREATE TABLE IF NOT EXISTS workforce_briefing_topics (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  briefing_id           INTEGER NOT NULL REFERENCES workforce_briefings(id) ON DELETE CASCADE,
  topic_id              INTEGER NOT NULL REFERENCES workforce_knowledge_topics(id) ON DELETE CASCADE,
  weight                NUMERIC(3,2) NOT NULL DEFAULT 1.00,
  ai_suggested          BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, briefing_id, topic_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_bt_tenant_topic ON workforce_briefing_topics(tenant_id, topic_id);

-- Per-employee mastery per topic — updated on every completion
CREATE TABLE IF NOT EXISTS workforce_topic_mastery (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  topic_id              INTEGER NOT NULL REFERENCES workforce_knowledge_topics(id) ON DELETE CASCADE,
  mastery_score         NUMERIC(3,2) NOT NULL DEFAULT 0.50,  -- 0.00-1.00
  attempts              INTEGER NOT NULL DEFAULT 0,
  passes                INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at      TIMESTAMPTZ,
  last_passed_at        TIMESTAMPTZ,
  next_review_due       TIMESTAMPTZ,            -- spaced-repetition scheduler
  streak                INTEGER NOT NULL DEFAULT 0,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, topic_id)
);

CREATE INDEX IF NOT EXISTS idx_wf_tm_tenant_emp ON workforce_topic_mastery(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_tm_due        ON workforce_topic_mastery(tenant_id, next_review_due);

-- ============================================================================
-- 8. SAFETY INCIDENTS (auto-brief source)
-- ============================================================================

-- Any incident logged feeds the next-day briefing generator.
CREATE TABLE IF NOT EXISTS workforce_safety_incidents (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  incident_number       VARCHAR(40) NOT NULL,
  occurred_at           TIMESTAMPTZ NOT NULL,
  reported_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reported_by           INTEGER REFERENCES workforce_employees(id),
  location_id           INTEGER REFERENCES locations(id),
  department_id         INTEGER REFERENCES workforce_departments(id),
  -- Classification
  severity              VARCHAR(20) NOT NULL DEFAULT 'minor',  -- near_miss, minor, recordable, serious, critical
  category              VARCHAR(40),  -- fall, strike, ppe_violation, vehicle, chemical, tool, other
  involved_employee_ids JSONB,        -- array of employee IDs involved
  -- Content
  summary               TEXT NOT NULL,
  root_cause            TEXT,
  corrective_action     TEXT,
  media_urls            JSONB,        -- photos / videos attached
  -- Linkage to generated briefings
  briefing_id           INTEGER REFERENCES workforce_briefings(id),
  briefing_generated_at TIMESTAMPTZ,
  -- AI classification
  ai_category_confidence NUMERIC(3,2),
  ai_severity_confidence NUMERIC(3,2),
  ai_suggested_topics    JSONB,        -- topic slugs the AI suggests reinforcing
  ai_metadata            JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'open',  -- open, investigating, resolved
  resolved_at           TIMESTAMPTZ,
  resolved_by           INTEGER REFERENCES workforce_employees(id),
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, incident_number)
);

CREATE INDEX IF NOT EXISTS idx_wf_inc_tenant_date ON workforce_safety_incidents(tenant_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_wf_inc_tenant_status ON workforce_safety_incidents(tenant_id, status);

-- ============================================================================
-- 9. CASES — observations, kudos, concerns, near-miss
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_cases (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_number           VARCHAR(40) NOT NULL,
  -- Subject (who the case is about)
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Classification
  case_type             VARCHAR(30) NOT NULL,  -- observation, kudos, concern, near_miss, disciplinary, coaching
  severity              VARCHAR(20) NOT NULL DEFAULT 'info',  -- info, low, med, high, critical
  category              VARCHAR(40),  -- safety, performance, attendance, quality, behavior
  -- Content
  title                 VARCHAR(255) NOT NULL,
  description           TEXT NOT NULL,
  -- Evidence
  media_urls            JSONB,
  linked_briefing_id    INTEGER REFERENCES workforce_briefings(id),
  linked_incident_id    INTEGER REFERENCES workforce_safety_incidents(id),
  linked_clock_event_id INTEGER REFERENCES workforce_clock_events(id),
  -- Workflow
  status                VARCHAR(20) NOT NULL DEFAULT 'open',  -- open, in_progress, resolved, closed, dismissed
  assigned_to           INTEGER REFERENCES workforce_employees(id),
  due_date              DATE,
  resolution            TEXT,
  resolved_at           TIMESTAMPTZ,
  resolved_by           INTEGER REFERENCES workforce_employees(id),
  -- Visibility
  is_confidential       BOOLEAN NOT NULL DEFAULT false,  -- HR-only if true
  visible_to_employee   BOOLEAN NOT NULL DEFAULT true,   -- shows in employee portal
  -- AI-native
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  ai_suggested_actions  JSONB,
  ai_related_cases      JSONB,  -- IDs of similar past cases AI identified
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Provenance
  opened_by             INTEGER REFERENCES workforce_employees(id),
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, case_number)
);

CREATE INDEX IF NOT EXISTS idx_wf_case_tenant_emp    ON workforce_cases(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_case_tenant_status ON workforce_cases(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_wf_case_tenant_type   ON workforce_cases(tenant_id, case_type);
CREATE INDEX IF NOT EXISTS idx_wf_case_tenant_due    ON workforce_cases(tenant_id, due_date) WHERE status IN ('open','in_progress');

-- Updates / comments on a case — the running thread
CREATE TABLE IF NOT EXISTS workforce_case_updates (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_id               INTEGER NOT NULL REFERENCES workforce_cases(id) ON DELETE CASCADE,
  author_employee_id    INTEGER REFERENCES workforce_employees(id),
  update_type           VARCHAR(20) NOT NULL DEFAULT 'comment',  -- comment, status_change, assignment, action
  body                  TEXT,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_cu_tenant_case ON workforce_case_updates(tenant_id, case_id, created_at);

-- ============================================================================
-- 10. COACHING NOTES — 1:1 running log
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_coaching_sessions (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  manager_id            INTEGER NOT NULL REFERENCES workforce_employees(id),
  session_date          DATE NOT NULL,
  session_type          VARCHAR(30) NOT NULL DEFAULT '1on1',  -- 1on1, check_in, post_incident, performance
  duration_min          INTEGER,
  -- Content (manager visible; employee CAN see unless is_private)
  agenda                TEXT,
  notes                 TEXT,
  action_items          JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- action_items = [{text, due, status, owner}]
  employee_comments     TEXT,  -- employee may optionally add their side
  is_private            BOOLEAN NOT NULL DEFAULT false,
  -- AI-native
  ai_summary            TEXT,
  ai_followups          JSONB,  -- AI-generated "here's what to check on next time"
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_coach_tenant_emp ON workforce_coaching_sessions(tenant_id, employee_id, session_date);
CREATE INDEX IF NOT EXISTS idx_wf_coach_tenant_mgr ON workforce_coaching_sessions(tenant_id, manager_id, session_date);

-- ============================================================================
-- 11. GOALS — SMART goals per employee
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_employee_goals (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Goal definition (SMART)
  title                 VARCHAR(255) NOT NULL,
  description           TEXT,
  category              VARCHAR(40),  -- performance, safety, skills, behavior, career, custom
  -- Metrics
  target_metric         VARCHAR(255), -- "briefings completed on time", "zero near-miss incidents"
  target_value          NUMERIC(12,2),
  current_value         NUMERIC(12,2),
  unit                  VARCHAR(40),  -- "count", "percent", "hours", "$"
  measurement_source    VARCHAR(40),  -- briefings, incidents, attendance, sales, manual, ai_assessed
  -- Timeline
  start_date            DATE NOT NULL,
  target_date           DATE NOT NULL,
  cadence               VARCHAR(20) DEFAULT 'monthly',  -- weekly, biweekly, monthly, quarterly
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'active',  -- draft, active, at_risk, achieved, missed, cancelled
  progress_pct          INTEGER NOT NULL DEFAULT 0,
  last_checkin_at       TIMESTAMPTZ,
  -- Relationships
  manager_id            INTEGER REFERENCES workforce_employees(id),
  review_cycle_id       INTEGER,  -- FK added below after review_cycles table
  parent_goal_id        INTEGER REFERENCES workforce_employee_goals(id),  -- sub-goals
  -- AI-native
  ai_suggested          BOOLEAN NOT NULL DEFAULT false,
  ai_auto_track         BOOLEAN NOT NULL DEFAULT false,  -- AI watches data and updates current_value
  ai_risk_score         NUMERIC(3,2),  -- 0.00-1.00 probability goal is at risk
  ai_last_assessment    JSONB,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  custom_fields         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_goal_tenant_emp    ON workforce_employee_goals(tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_wf_goal_tenant_status ON workforce_employee_goals(tenant_id, status);

-- Goal check-ins (running log of progress updates)
CREATE TABLE IF NOT EXISTS workforce_goal_checkins (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  goal_id               INTEGER NOT NULL REFERENCES workforce_employee_goals(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  checkin_date          DATE NOT NULL,
  new_value             NUMERIC(12,2),
  progress_pct          INTEGER,
  status_note           TEXT,
  blockers              TEXT,
  -- AI-native
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  ai_summary            TEXT,
  ai_risk_change        NUMERIC(3,2),  -- delta in risk score since last check-in
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_gci_tenant_goal ON workforce_goal_checkins(tenant_id, goal_id, checkin_date);

-- ============================================================================
-- 12. REVIEW CYCLES + QUESTIONNAIRES
-- ============================================================================

-- A review cycle (e.g., "2026-Q2 Reviews") manages a batch of reviews at once.
CREATE TABLE IF NOT EXISTS workforce_review_cycles (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cycle_code            VARCHAR(40) NOT NULL,
  name                  VARCHAR(255) NOT NULL,
  cycle_type            VARCHAR(20) NOT NULL DEFAULT 'quarterly',  -- quarterly, annual, probationary, custom
  period_start          DATE NOT NULL,
  period_end            DATE NOT NULL,
  -- Dates
  self_review_due       DATE,
  manager_review_due    DATE,
  peer_review_due       DATE,
  calibration_date      DATE,
  published_at          TIMESTAMPTZ,
  -- Scope
  target_audience       VARCHAR(30) NOT NULL DEFAULT 'all',  -- all, department, position, individual
  target_ids            JSONB,
  -- Template
  template_id           INTEGER,  -- FK added below after templates table
  -- Status
  status                VARCHAR(20) NOT NULL DEFAULT 'draft',  -- draft, open, closed, archived
  -- AI-native
  ai_draft_enabled      BOOLEAN NOT NULL DEFAULT true,
  ai_metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by            INTEGER REFERENCES workforce_employees(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, cycle_code)
);

CREATE INDEX IF NOT EXISTS idx_wf_rcy_tenant_status ON workforce_review_cycles(tenant_id, status);

-- Review questionnaire templates (the structured form)
CREATE TABLE IF NOT EXISTS workforce_review_templates (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code                  VARCHAR(40) NOT NULL,
  name                  VARCHAR(255) NOT NULL,
  description           TEXT,
  template_type         VARCHAR(20) NOT NULL DEFAULT 'standard',  -- standard, probationary, promotion
  -- Sections & questions stored as JSONB
  sections              JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- sections = [{title, weight, questions: [{id, type: 'rating'|'text'|'multi', prompt, options, required, ai_score_rubric}]}]
  include_self_review   BOOLEAN NOT NULL DEFAULT true,
  include_peer_review   BOOLEAN NOT NULL DEFAULT false,
  peer_min              INTEGER NOT NULL DEFAULT 3,
  peer_max              INTEGER NOT NULL DEFAULT 5,
  include_goal_review   BOOLEAN NOT NULL DEFAULT true,
  is_active             BOOLEAN NOT NULL DEFAULT true,
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

-- Add FK on review_cycles.template_id now that template table exists
ALTER TABLE workforce_review_cycles
  DROP CONSTRAINT IF EXISTS fk_wf_rcy_template;
ALTER TABLE workforce_review_cycles
  ADD CONSTRAINT fk_wf_rcy_template FOREIGN KEY (template_id)
  REFERENCES workforce_review_templates(id);

-- Attach reviews to a cycle + template. Extend the existing
-- workforce_performance_reviews to support this.
ALTER TABLE workforce_performance_reviews
  ADD COLUMN IF NOT EXISTS cycle_id INTEGER REFERENCES workforce_review_cycles(id),
  ADD COLUMN IF NOT EXISTS template_id INTEGER REFERENCES workforce_review_templates(id),
  -- Structured responses per question (matches template.sections)
  ADD COLUMN IF NOT EXISTS self_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS manager_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS peer_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- AI can now generate a full draft from the data corpus
  ADD COLUMN IF NOT EXISTS ai_draft_cost_usd NUMERIC(10,6),
  ADD COLUMN IF NOT EXISTS ai_summary JSONB NOT NULL DEFAULT '{}'::jsonb;
-- ai_summary = { strengths, growth_areas, risk_flags, trend_vs_prior }

-- Peer review invitations
CREATE TABLE IF NOT EXISTS workforce_peer_review_invites (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  review_id             INTEGER NOT NULL REFERENCES workforce_performance_reviews(id) ON DELETE CASCADE,
  reviewer_id           INTEGER NOT NULL REFERENCES workforce_employees(id),
  status                VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending, submitted, declined
  answers               JSONB NOT NULL DEFAULT '{}'::jsonb,
  submitted_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, review_id, reviewer_id)
);

-- Now that review_cycles exists, add the FK on employee_goals.review_cycle_id
ALTER TABLE workforce_employee_goals
  DROP CONSTRAINT IF EXISTS fk_wf_goal_cycle;
ALTER TABLE workforce_employee_goals
  ADD CONSTRAINT fk_wf_goal_cycle FOREIGN KEY (review_cycle_id)
  REFERENCES workforce_review_cycles(id);

-- ============================================================================
-- 13. RECOGNITION — kudos + streaks
-- ============================================================================

CREATE TABLE IF NOT EXISTS workforce_recognition (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Who gave / received
  from_employee_id      INTEGER REFERENCES workforce_employees(id),  -- NULL if system-generated
  to_employee_id        INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  -- Content
  recognition_type      VARCHAR(30) NOT NULL DEFAULT 'kudos',  -- kudos, milestone, streak, award
  title                 VARCHAR(255),
  message               TEXT NOT NULL,
  value                 VARCHAR(40),   -- company value tied to it (e.g., "safety_first")
  -- Visibility
  is_public             BOOLEAN NOT NULL DEFAULT true,  -- visible on recognition wall
  -- Reactions
  reactions             JSONB NOT NULL DEFAULT '{}'::jsonb,  -- {emp_id: "👍"}
  -- AI-native
  ai_generated          BOOLEAN NOT NULL DEFAULT false,
  ai_source             VARCHAR(60),   -- "perfect briefing week", "safety_streak_30", etc.
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wf_rec_tenant_to    ON workforce_recognition(tenant_id, to_employee_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wf_rec_tenant_date  ON workforce_recognition(tenant_id, created_at);

-- Streak tracking — derived, cached for perf
CREATE TABLE IF NOT EXISTS workforce_employee_streaks (
  id                    SERIAL PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id           INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  streak_type           VARCHAR(30) NOT NULL,  -- briefings_on_time, attendance, safety_clean, kudos_given
  current_days          INTEGER NOT NULL DEFAULT 0,
  longest_days          INTEGER NOT NULL DEFAULT 0,
  last_event_date       DATE,
  last_broken_date      DATE,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, streak_type)
);

-- ============================================================================
-- 14. MODULE REGISTRATION — enable new sub-modules for cummin
-- ============================================================================

INSERT INTO tenant_modules (tenant_id, module)
SELECT t.id, m.module
FROM tenants t
CROSS JOIN (VALUES
  ('workforce_coaching'),
  ('workforce_cases'),
  ('workforce_goals'),
  ('workforce_reviews'),
  ('workforce_recognition')
) AS m(module)
WHERE t.slug = 'cummin'
ON CONFLICT DO NOTHING;
