// Truck shifts — list by date.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const date = url.searchParams.get('date');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 5000);

  const rows = await tsql<Record<string, unknown>>`
    SELECT s.id, s.truck_id, tr.truck_number, tr.name AS truck_name,
           tt.code AS truck_type_code, tt.name AS truck_type_name,
           s.shift_date, s.driver_user_id, s.driver_name_snap,
           s.start_time, s.end_time, s.allocated_minutes, s.total_trip_minutes,
           s.pickup_count, s.delivery_count, s.stop_count,
           s.status, s.is_active, s.daily_target_revenue, s.notes,
           s.created_at, s.updated_at
    FROM truck_shifts s
    LEFT JOIN trucks tr     ON tr.id = s.truck_id      AND tr.tenant_id = s.tenant_id
    LEFT JOIN truck_types tt ON tt.id = tr.truck_type_id AND tt.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${ctx.tenant.id}
      AND (${date}::date IS NULL OR s.shift_date = ${date}::date)
      AND (${from}::date IS NULL OR s.shift_date >= ${from}::date)
      AND (${to}::date   IS NULL OR s.shift_date <= ${to}::date)
    ORDER BY s.shift_date DESC, tr.truck_number
    LIMIT ${limit}
  `;
  return NextResponse.json({ shifts: rows, count: rows.length });
});
