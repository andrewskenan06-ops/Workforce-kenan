-- Personal tasks: lightweight admin-created assignments targeted at specific
-- employees (vs. tenant-wide briefings). One task → many assignments → many
-- per-employee completion records.

CREATE TABLE IF NOT EXISTS workforce_personal_tasks (
  id                   SERIAL PRIMARY KEY,
  tenant_id            UUID NOT NULL,
  title                TEXT NOT NULL,
  description          TEXT,
  due_date             DATE,
  created_by_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workforce_personal_tasks_tenant
  ON workforce_personal_tasks (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workforce_personal_task_assignments (
  id                SERIAL PRIMARY KEY,
  task_id           INTEGER NOT NULL REFERENCES workforce_personal_tasks(id) ON DELETE CASCADE,
  tenant_id         UUID NOT NULL,
  employee_id       INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  assigned_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at      TIMESTAMPTZ,
  completion_note   TEXT,
  UNIQUE (task_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_personal_task_assignments_employee_open
  ON workforce_personal_task_assignments (tenant_id, employee_id, completed_at);

CREATE INDEX IF NOT EXISTS idx_personal_task_assignments_task
  ON workforce_personal_task_assignments (task_id);
