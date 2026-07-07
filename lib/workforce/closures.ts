// Closures — holidays + one-off operating overrides for the master calendar.
// See migration 061_workforce_closures.sql.

import { sql } from '@/lib/db';

export type ClosureType = 'full_close' | 'early_close' | 'holiday_hours';

export interface Closure {
  id: string;
  tenant_id: string;
  closure_date: string; // YYYY-MM-DD
  label: string;
  closure_type: ClosureType;
  alt_start_time: string | null;
  alt_end_time: string | null;
  notes: string | null;
}

export async function getClosuresInRange(
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<Closure[]> {
  try {
    const rows = (await sql`
      SELECT id, tenant_id,
             closure_date::text AS closure_date,
             label, closure_type,
             alt_start_time::text AS alt_start_time,
             alt_end_time::text   AS alt_end_time,
             notes
      FROM workforce_closures
      WHERE tenant_id = ${tenantId}
        AND closure_date BETWEEN ${startDate}::date AND ${endDate}::date
      ORDER BY closure_date
    `) as unknown as Closure[];
    return rows;
  } catch (err) {
    console.warn('[closures] table missing or query failed:', err);
    return [];
  }
}

export async function upsertClosure(
  tenantId: string,
  input: {
    closure_date: string;
    label: string;
    closure_type: ClosureType;
    alt_start_time?: string | null;
    alt_end_time?: string | null;
    notes?: string | null;
  },
): Promise<void> {
  await sql`
    INSERT INTO workforce_closures
      (tenant_id, closure_date, label, closure_type, alt_start_time, alt_end_time, notes)
    VALUES
      (${tenantId}, ${input.closure_date}, ${input.label}, ${input.closure_type},
       ${input.alt_start_time ?? null}, ${input.alt_end_time ?? null}, ${input.notes ?? null})
    ON CONFLICT (tenant_id, closure_date) DO UPDATE
      SET label = EXCLUDED.label,
          closure_type = EXCLUDED.closure_type,
          alt_start_time = EXCLUDED.alt_start_time,
          alt_end_time = EXCLUDED.alt_end_time,
          notes = EXCLUDED.notes,
          updated_at = NOW()
  `;
}

export async function deleteClosure(tenantId: string, closureDate: string): Promise<void> {
  await sql`
    DELETE FROM workforce_closures
    WHERE tenant_id = ${tenantId} AND closure_date = ${closureDate}::date
  `;
}
