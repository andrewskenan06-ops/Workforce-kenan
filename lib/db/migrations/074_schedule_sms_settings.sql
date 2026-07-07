-- 074_schedule_sms_settings.sql
--
-- Per-tenant filter that decides who actually gets a schedule-related SMS
-- when shifts are published / updated / cancelled. Without a row here,
-- every employee on the affected shift is notified (the historical default).
--
-- days_of_week     : ISO Mon=1 … Sun=7 array; only shifts whose date falls
--                    on one of these days trigger SMS. NULL = all days.
-- department_ids   : whitelist; NULL/empty = all departments.
-- on_publish/update/cancel: per-event toggle; default ON to match prior
--                    behavior.

CREATE TABLE IF NOT EXISTS workforce_schedule_sms_settings (
  tenant_id       UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  days_of_week    SMALLINT[] NULL,
  department_ids  INTEGER[]  NULL,
  on_publish      BOOLEAN NOT NULL DEFAULT TRUE,
  on_update       BOOLEAN NOT NULL DEFAULT TRUE,
  on_cancel       BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by      INTEGER NULL
);
