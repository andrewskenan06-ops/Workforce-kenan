-- Track per-entry NetSuite Time Bill sync state. Idempotency on the NS side
-- is keyed off external_id = "workforce:<id>", so re-pushing the same row
-- updates the existing NS Time Bill rather than creating a duplicate. We
-- persist ns_time_id so the UI can show "synced → NS #87231" and so future
-- features (link out, unsync) have a handle.

ALTER TABLE workforce_timesheet_entries
  ADD COLUMN IF NOT EXISTS ns_time_id    VARCHAR(50),
  ADD COLUMN IF NOT EXISTS ns_synced_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ns_sync_error TEXT;

CREATE INDEX IF NOT EXISTS idx_wf_tse_ns_synced
  ON workforce_timesheet_entries(tenant_id, ns_synced_at)
  WHERE ns_synced_at IS NOT NULL;
