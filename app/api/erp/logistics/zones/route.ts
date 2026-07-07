// Shipping zones — list + ZIP lookup.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

export const GET = withTenant('inventory', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const zip = url.searchParams.get('zip')?.trim();
  const search = url.searchParams.get('q')?.trim() ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 5000);

  if (zip) {
    const rows = await tsql<Record<string, unknown>>`
      SELECT * FROM shipping_zones
      WHERE tenant_id = ${ctx.tenant.id} AND zipcode = ${zip}
      LIMIT 1
    `;
    return NextResponse.json({ zone: rows[0] ?? null });
  }

  const pattern = `%${search}%`;
  const rows = await tsql<Record<string, unknown>>`
    SELECT id, zipcode, zone, city, state, county, distance_from_fc,
           time_from_fc_minutes,
           single_axle_rate, tandem_axle_rate, flatbed_rate,
           single_axle_lead_days, tandem_lead_days, flatbed_lead_days,
           min_lead_days, is_active
    FROM shipping_zones
    WHERE tenant_id = ${ctx.tenant.id}
      AND is_active = true
      AND (${search === ''}
           OR zipcode ILIKE ${pattern}
           OR city ILIKE ${pattern}
           OR zone ILIKE ${pattern})
    ORDER BY state, city, zipcode
    LIMIT ${limit}
  `;
  return NextResponse.json({ zones: rows, count: rows.length });
});
