import { sql } from '@/lib/db';
import type { SyncRecord, SyncResult } from '@/lib/integrations/sync-connectors';

interface EmployeeRow {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  email: string | null;
  employment_type: string;
  employment_status: string;
  pay_type: string;
  pay_rate: string | number | null;
  hire_date: string;
  department_name: string | null;
  location_name: string | null;
}

export async function loadEmployeeRecords(tenantId: string, employeeIds?: number[]): Promise<SyncRecord[]> {
  const rows = (await sql`
    SELECT
      e.id, e.employee_number, e.first_name, e.last_name, e.email,
      e.employment_type, e.employment_status, e.pay_type, e.pay_rate,
      e.hire_date::text AS hire_date,
      d.name AS department_name,
      loc.name AS location_name
    FROM workforce_employees e
    LEFT JOIN workforce_departments d ON d.id = e.department_id
    LEFT JOIN locations loc ON loc.id = e.primary_location_id
    WHERE e.tenant_id = ${tenantId}
      AND (${employeeIds ?? null}::int[] IS NULL OR e.id = ANY(${employeeIds ?? null}))
  `) as unknown as EmployeeRow[];

  return rows.map((r) => ({
    externalId: String(r.id),
    data: {
      employee_number: r.employee_number,
      first_name: r.first_name,
      last_name: r.last_name,
      email: r.email,
      employment_type: r.employment_type,
      employment_status: r.employment_status,
      pay_type: r.pay_type,
      pay_rate: r.pay_rate,
      hire_date: r.hire_date,
      department: r.department_name,
      location: r.location_name,
    },
  }));
}

export async function persistEmployeeSyncResults(tenantId: string, results: SyncResult[]): Promise<void> {
  for (const r of results) {
    if (r.ok) {
      await sql`
        UPDATE workforce_employees SET
          synced_at = NOW(), sync_error = NULL, updated_at = NOW()
        WHERE tenant_id = ${tenantId} AND id = ${Number(r.externalId)}
      `;
    } else {
      await sql`
        UPDATE workforce_employees SET
          sync_error = ${r.error ?? 'Sync failed'}, updated_at = NOW()
        WHERE tenant_id = ${tenantId} AND id = ${Number(r.externalId)}
      `;
    }
  }
}
