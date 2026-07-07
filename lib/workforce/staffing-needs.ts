// Staffing needs — required headcount per (weekday, position).
// See migration 062_workforce_staffing_needs.sql.

import { sql } from '@/lib/db';

export interface StaffingNeed {
  id: string;
  position_id: number;
  position_title: string;
  weekday: number; // 0=Sun … 6=Sat
  required_count: number;
}

export async function getStaffingNeeds(tenantId: string): Promise<StaffingNeed[]> {
  try {
    const rows = (await sql`
      SELECT n.id::text AS id,
             n.position_id,
             p.title AS position_title,
             n.weekday,
             n.required_count
      FROM workforce_staffing_needs n
      JOIN workforce_positions p ON p.id = n.position_id
      WHERE n.tenant_id = ${tenantId}
      ORDER BY n.weekday, p.title
    `) as unknown as StaffingNeed[];
    return rows;
  } catch (err) {
    console.warn('[staffing-needs] table missing or query failed:', err);
    return [];
  }
}

export async function setStaffingNeed(
  tenantId: string,
  positionId: number,
  weekday: number,
  requiredCount: number,
): Promise<void> {
  if (requiredCount <= 0) {
    await sql`
      DELETE FROM workforce_staffing_needs
      WHERE tenant_id = ${tenantId} AND position_id = ${positionId} AND weekday = ${weekday}
    `;
    return;
  }
  await sql`
    INSERT INTO workforce_staffing_needs (tenant_id, position_id, weekday, required_count)
    VALUES (${tenantId}, ${positionId}, ${weekday}, ${requiredCount})
    ON CONFLICT (tenant_id, position_id, weekday) DO UPDATE
      SET required_count = EXCLUDED.required_count,
          updated_at = NOW()
  `;
}
