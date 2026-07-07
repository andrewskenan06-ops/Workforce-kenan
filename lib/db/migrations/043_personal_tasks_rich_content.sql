-- Personal tasks: mirror the rich content + interaction model that
-- workforce_briefings has, so a personal task can carry text/video/audio,
-- gate clock actions, and require an interaction (acknowledge / quiz /
-- checklist / response). All columns are additive and nullable; existing
-- rows continue to work as plain title-and-description tasks.

ALTER TABLE workforce_personal_tasks
  ADD COLUMN IF NOT EXISTS briefing_category    TEXT NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS content_type         TEXT NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS text_content         TEXT,
  ADD COLUMN IF NOT EXISTS video_url            TEXT,
  ADD COLUMN IF NOT EXISTS video_playback_id    TEXT,
  ADD COLUMN IF NOT EXISTS video_duration_sec   INTEGER,
  ADD COLUMN IF NOT EXISTS thumbnail_url        TEXT,
  ADD COLUMN IF NOT EXISTS audio_url            TEXT,
  ADD COLUMN IF NOT EXISTS interaction_type     TEXT NOT NULL DEFAULT 'acknowledge',
  ADD COLUMN IF NOT EXISTS interaction_prompt   TEXT,
  ADD COLUMN IF NOT EXISTS checklist_items      JSONB,
  ADD COLUMN IF NOT EXISTS min_watch_pct        INTEGER NOT NULL DEFAULT 80,
  ADD COLUMN IF NOT EXISTS gates_clock_in       BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS gates_clock_out      BOOLEAN NOT NULL DEFAULT FALSE;
