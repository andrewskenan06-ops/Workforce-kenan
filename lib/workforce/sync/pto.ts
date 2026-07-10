import { sql } from '@/lib/db';
import type { SyncRecord } from '@/lib/integrations/sync-connectors';

interface AccrualRow {
  id: number;
  employee_id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  accrual_type: string;
  balance_hours: string | number;
  accrued_ytd: string | number;
  used_ytd: string | number;
  max_balance: string | number | null;
}

export async function loadPtoRecords(tenantId: string, employeeIds?: number[]): Promise<SyncRecord[]> {
  const rows = (await sql`
    SELECT
      a.id, a.employee_id, e.employee_number, e.first_name, e.last_name,
      a.accrual_type, a.balance_hours, a.accrued_ytd, a.used_ytd, a.max_balance
    FROM workforce_time_accruals a
    JOIN workforce_employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
    WHERE a.tenant_id = ${tenantId}
      AND (${employeeIds ?? null}::int[] IS NULL OR a.employee_id = ANY(${employeeIds ?? null}))
  `) as unknown as AccrualRow[];

  return rows.map((r) => ({
    externalId: String(r.id),
    data: {
      employee_number: r.employee_number,
      employee_name: `${r.first_name} ${r.last_name}`,
      accrual_type: r.accrual_type,
      balance_hours: r.balance_hours,
      accrued_ytd: r.accrued_ytd,
      used_ytd: r.used_ytd,
      max_balance: r.max_balance,
    },
  }));
}
