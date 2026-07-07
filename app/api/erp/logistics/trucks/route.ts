// Trucks — list only (creation/edit lives on the fleet admin later).

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const activeOnly = url.searchParams.get('active') !== 'false';

  const rows = await tsql<Record<string, unknown>>`
    SELECT t.id, t.truck_number, t.name, t.truck_type_id,
           tt.code AS truck_type_code, tt.name AS truck_type_name,
           t.tsv_limit, t.pallet_limit, t.cubic_yard_limit,
           t.daily_revenue_target, t.is_active, t.legacy_id,
           t.created_at, t.updated_at
    FROM trucks t
    LEFT JOIN truck_types tt ON tt.id = t.truck_type_id AND tt.tenant_id = t.tenant_id
    WHERE t.tenant_id = ${ctx.tenant.id}
      AND (${activeOnly} = false OR t.is_active = true)
    ORDER BY t.truck_number
  `;
  return NextResponse.json({ trucks: rows, count: rows.length });
});
