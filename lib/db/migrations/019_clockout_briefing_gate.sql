-- Add clock-out briefing gate support.
--
-- Briefings can now gate clock-out as well as clock-in. Use cases:
--   - Clock-in: daily safety briefing, equipment checkout (radio, PPE)
--   - Clock-out: equipment return confirmation, end-of-day site checklist
--
-- Also adds briefing_category for operational vs culture briefings.

ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS gates_clock_out BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE workforce_briefings
  ADD COLUMN IF NOT EXISTS briefing_category VARCHAR(30) NOT NULL DEFAULT 'culture';
-- Categories: culture, safety, operational, equipment, compliance, custom

-- Clock events now track clock-out briefing completion too
ALTER TABLE workforce_clock_events
  ADD COLUMN IF NOT EXISTS clockout_briefing_completed BOOLEAN;

ALTER TABLE workforce_clock_events
  ADD COLUMN IF NOT EXISTS clockout_briefing_completion_id INTEGER REFERENCES workforce_briefing_completions(id);

-- Briefing completions: track whether this was for clock-in or clock-out context
ALTER TABLE workforce_briefing_completions
  ADD COLUMN IF NOT EXISTS gate_context VARCHAR(10) DEFAULT 'clock_in';
-- gate_context: 'clock_in' or 'clock_out'
