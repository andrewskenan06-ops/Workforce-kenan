// PTO Policy — tenant-wide default + per-department overrides.
//
// Set the cap once instead of typing it on every employee form. When the
// admin saves the policy, every active employee gets snapped to their
// resolved cap (department override → tenant default), unless their
// accrual row is flagged manual_max_override.

import { sql } from '@/lib/db';

export interface PtoPolicy {
  tenant_default: number | null;
  departments: Array<{
    id: number;
    name: string;
    code: string;
    default_pto_hours: number | null;
    employee_count: number;
  }>;
}

export interface ApplyResult {
  total_active: number;
  updated: number;
  skipped_manual: number;
  skipped_no_cap: number;
}

export async function getPtoPolicy(tenantId: string): Promise<PtoPolicy> {
  const tRows = (await sql`
    SELECT default_pto_hours FROM tenants WHERE id = ${tenantId} LIMIT 1
  `) as Array<{ default_pto_hours: string | number | null }>;

  const dRows = (await sql`
    SELECT
      d.id,
      d.code,
      d.name,
      d.default_pto_hours,
      (SELECT COUNT(*)::int FROM workforce_employees e
        WHERE e.tenant_id = d.tenant_id
          AND e.department_id = d.id
          AND e.employment_status = 'active') AS employee_count
    FROM workforce_departments d
    WHERE d.tenant_id = ${tenantId} AND d.is_active = true
    ORDER BY d.name
  `) as Array<{
    id: number;
    code: string;
    name: string;
    default_pto_hours: string | number | null;
    employee_count: number;
  }>;

  return {
    tenant_default: tRows[0]?.default_pto_hours != null ? Number(tRows[0].default_pto_hours) : null,
    departments: dRows.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      default_pto_hours: d.default_pto_hours != null ? Number(d.default_pto_hours) : null,
      employee_count: d.employee_count,
    })),
  };
}

export async function setPtoPolicy(
  tenantId: string,
  input: {
    tenant_default: number | null;
    departments: Array<{ id: number; default_pto_hours: number | null }>;
  },
): Promise<void> {
  await sql`
    UPDATE tenants SET default_pto_hours = ${input.tenant_default} WHERE id = ${tenantId}
  `;
  for (const d of input.departments) {
    await sql`
      UPDATE workforce_departments SET default_pto_hours = ${d.default_pto_hours}
      WHERE tenant_id = ${tenantId} AND id = ${d.id}
    `;
  }
}

/** Return the resolved cap for an employee — department override beats
 *  tenant default. Null means no policy set yet. */
export async function resolveCapForEmployee(
  tenantId: string,
  employeeId: number,
): Promise<number | null> {
  const rows = (await sql`
    SELECT
      COALESCE(d.default_pto_hours, t.default_pto_hours) AS cap
    FROM workforce_employees e
    LEFT JOIN workforce_departments d
      ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    JOIN tenants t ON t.id = e.tenant_id
    WHERE e.tenant_id = ${tenantId} AND e.id = ${employeeId}
    LIMIT 1
  `) as Array<{ cap: string | number | null }>;
  const cap = rows[0]?.cap;
  return cap != null ? Number(cap) : null;
}

/** Snap every active, non-overridden employee's PTO bucket to the cap
 *  resolved by their department + the tenant default. Auto-creates the
 *  bucket if it doesn't exist yet. Writes a 'policy_apply' ledger entry. */
export async function applyPtoPolicy(
  tenantId: string,
  enteredBy: number,
): Promise<ApplyResult> {
  const employees = (await sql`
    SELECT
      e.id AS employee_id,
      COALESCE(d.default_pto_hours, t.default_pto_hours) AS cap
    FROM workforce_employees e
    LEFT JOIN workforce_departments d
      ON d.id = e.department_id AND d.tenant_id = e.tenant_id
    JOIN tenants t ON t.id = e.tenant_id
    WHERE e.tenant_id = ${tenantId} AND e.employment_status = 'active'
  `) as Array<{ employee_id: number; cap: string | number | null }>;

  const result: ApplyResult = {
    total_active: employees.length,
    updated: 0,
    skipped_manual: 0,
    skipped_no_cap: 0,
  };
  const today = new Date().toISOString().slice(0, 10);

  for (const emp of employees) {
    if (emp.cap == null) {
      result.skipped_no_cap += 1;
      continue;
    }
    const cap = Number(emp.cap);

    // Find or create the pto bucket. Read manual override flag too.
    const existing = (await sql`
      SELECT id, balance_hours, manual_max_override
      FROM workforce_time_accruals
      WHERE tenant_id = ${tenantId} AND employee_id = ${emp.employee_id} AND accrual_type = 'pto'
      LIMIT 1
    `) as Array<{ id: number; balance_hours: string | number; manual_max_override: boolean }>;

    let accrualId: number;
    let prevBalance: number;
    if (existing[0]) {
      if (existing[0].manual_max_override) {
        result.skipped_manual += 1;
        continue;
      }
      accrualId = existing[0].id;
      prevBalance = Number(existing[0].balance_hours);
    } else {
      const inserted = (await sql`
        INSERT INTO workforce_time_accruals (
          tenant_id, employee_id, accrual_type,
          balance_hours, max_balance, manual_max_override
        ) VALUES (
          ${tenantId}, ${emp.employee_id}, 'pto',
          0, ${cap}, false
        )
        ON CONFLICT (tenant_id, employee_id, accrual_type) DO NOTHING
        RETURNING id
      `) as Array<{ id: number }>;
      if (!inserted[0]) {
        // Race — fetch
        const reread = (await sql`
          SELECT id, balance_hours FROM workforce_time_accruals
          WHERE tenant_id = ${tenantId} AND employee_id = ${emp.employee_id} AND accrual_type = 'pto'
          LIMIT 1
        `) as Array<{ id: number; balance_hours: string | number }>;
        accrualId = reread[0].id;
        prevBalance = Number(reread[0].balance_hours);
      } else {
        accrualId = inserted[0].id;
        prevBalance = 0;
      }
    }

    // Snap-to-cap (per the user's chosen apply behavior).
    await sql`
      UPDATE workforce_time_accruals SET
        balance_hours = ${cap},
        max_balance   = ${cap},
        used_ytd      = 0,
        updated_at    = NOW()
      WHERE tenant_id = ${tenantId} AND id = ${accrualId}
    `;

    await sql`
      INSERT INTO workforce_time_accrual_ledger (
        tenant_id, accrual_id, employee_id, entry_type, hours,
        balance_after, effective_date, reference_type,
        notes, entered_by
      ) VALUES (
        ${tenantId}, ${accrualId}, ${emp.employee_id}, 'policy_apply',
        ${cap - prevBalance}, ${cap}, ${today}, 'policy',
        'Snapped to PTO policy cap', ${enteredBy}
      )
    `;

    result.updated += 1;
  }

  return result;
}
