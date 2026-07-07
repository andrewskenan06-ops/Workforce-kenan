-- Employee-submitted payroll forms: W-4 and direct deposit.
-- Sensitive fields (SSN, bank account/routing) are encrypted at rest via
-- lib/tenant-secrets (AES-256-GCM). A non-sensitive `data_summary` JSONB is
-- stored alongside so admins can list submissions without decrypting.

CREATE TABLE IF NOT EXISTS workforce_payroll_submissions (
  id SERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES workforce_employees(id) ON DELETE CASCADE,
  form_type TEXT NOT NULL CHECK (form_type IN ('w4', 'direct_deposit')),
  data_encrypted TEXT NOT NULL,
  data_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'applied', 'rejected')),
  signature_name TEXT NOT NULL,
  signature_ip TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by INTEGER REFERENCES workforce_employees(id),
  reviewer_notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_wf_payroll_subs_emp
  ON workforce_payroll_submissions(tenant_id, employee_id, form_type, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_wf_payroll_subs_pending
  ON workforce_payroll_submissions(tenant_id, status, submitted_at DESC)
  WHERE status = 'pending';
