-- Briefings: opt-in flag to require acknowledgement on EVERY clock action,
-- not just once per day. Default off — existing briefings keep their
-- once-per-day reset behavior.

ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS always_show BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN workforce_briefings.always_show IS
  'When true, the briefing pops up on every clock-in/clock-out attempt regardless of prior completions. Use for high-priority briefings (safety stand-up, pre-shift attestation).';
