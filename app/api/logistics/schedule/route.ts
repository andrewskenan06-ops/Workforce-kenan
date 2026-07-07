import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.WEBSITE_DATABASE_URL });

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const date = sp.get('date') || new Date().toISOString().split('T')[0];
  const search = sp.get('search') || '';

  const client = await pool.connect();
  try {
    // ─── 1. TODAY'S SCHEDULE BY TRUCK ────────────────────────
    const scheduleRes = await client.query(`
      SELECT
        tr.name AS truck_name,
        tt.name AS truck_type,
        t.stop_number,
        t.customer_name,
        t.customer_phone,
        t.ship_city,
        t.ship_zip,
        t.zone_location,
        t.status,
        t.loading_status,
        t.total_tsv,
        t.pallet_count,
        t.cubic_yards,
        t.time_window,
        t.delivery_notes,
        t.dispatch_notes,
        t.route_id,
        t.distance_from_fulfillment,
        t.shipping_fee,
        t.items,
        t.sales_order_netsuite_id,
        t.start_delivery_window,
        t.end_delivery_window
      FROM trips t
      JOIN trucks tr ON t.truck_id = tr.id
      LEFT JOIN truck_types tt ON tr.truck_type_id = tt.id
      WHERE t.delivery_date = $1::DATE
        AND t.status NOT IN ('cancelled')
        AND tr.name NOT IN ('TBD', 'Customer Pick up', 'Item Vendor')
      ORDER BY tr.name, t.stop_number
    `, [date]);

    // ─── 2. TRUCK CAPACITY SUMMARY ───────────────────────────
    const capacityRes = await client.query(`
      SELECT
        tr.name AS truck_name,
        tt.name AS truck_type,
        COUNT(*) AS stop_count,
        COALESCE(SUM(t.total_tsv), 0) AS used_tsv,
        COALESCE(SUM(t.pallet_count), 0) AS used_pallets,
        tr.tsv_limit,
        tr.pallet_limit,
        CASE WHEN tr.tsv_limit > 0
          THEN ROUND(100.0 * COALESCE(SUM(t.total_tsv), 0) / tr.tsv_limit, 0)
          ELSE 0 END AS pct_tsv_used
      FROM trips t
      JOIN trucks tr ON t.truck_id = tr.id
      LEFT JOIN truck_types tt ON tr.truck_type_id = tt.id
      WHERE t.delivery_date = $1::DATE
        AND t.status NOT IN ('cancelled')
        AND tr.name NOT IN ('TBD', 'Customer Pick up', 'Item Vendor')
      GROUP BY tr.name, tt.name, tr.tsv_limit, tr.pallet_limit
      ORDER BY tr.name
    `, [date]);

    // ─── 3. UNASSIGNED TRIPS ─────────────────────────────────
    const unassignedRes = await client.query(`
      SELECT
        t.customer_name,
        t.customer_phone,
        t.ship_city,
        t.ship_zip,
        t.total_tsv,
        t.pallet_count,
        t.time_window,
        t.delivery_notes,
        t.start_delivery_window,
        t.end_delivery_window,
        t.items,
        t.sales_order_netsuite_id
      FROM trips t
      WHERE t.delivery_date = $1::DATE
        AND (t.truck_id IS NULL OR t.status = 'pending')
      ORDER BY t.start_delivery_window
    `, [date]);

    // ─── 4. FIRST LOADS (dump trucks first for morning prep) ──
    const firstLoadsRes = await client.query(`
      SELECT
        tr.name AS truck_name,
        tt.name AS truck_type,
        t.stop_number,
        t.customer_name,
        t.ship_city,
        t.ship_zip,
        t.total_tsv,
        t.cubic_yards,
        t.items,
        t.loading_status,
        t.time_window
      FROM trips t
      JOIN trucks tr ON t.truck_id = tr.id
      LEFT JOIN truck_types tt ON tr.truck_type_id = tt.id
      WHERE t.delivery_date = $1::DATE
        AND t.stop_number = 1
        AND tr.name NOT IN ('TBD', 'Customer Pick up', 'Item Vendor')
      ORDER BY
        CASE WHEN tt.name = 'Single Axle' THEN 0 WHEN tt.name = 'Tandem Axle' THEN 1 ELSE 2 END,
        tr.name
    `, [date]);

    // ─── 5. OVERDUE PENDING ORDERS ───────────────────────────
    let overdueRows: any[] = [];
    try {
      const overdueRes = await client.query(`
        SELECT
          entity_name, item_name, quantity, amount, total_tsv,
          preferred_delivery_type, start_delivery_window, end_delivery_window,
          ship_zip, tran_id, why_not_on_schedule, date_created
        FROM pending_sales_orders
        WHERE end_delivery_window IS NOT NULL
          AND end_delivery_window < CURRENT_DATE
        ORDER BY end_delivery_window
      `);
      overdueRows = overdueRes.rows;
    } catch {
      // end_delivery_window may be text — try text comparison
      try {
        const overdueRes2 = await client.query(`
          SELECT
            entity_name, item_name, quantity, amount, total_tsv,
            preferred_delivery_type, start_delivery_window, end_delivery_window,
            ship_zip, tran_id, why_not_on_schedule, date_created
          FROM pending_sales_orders
          WHERE end_delivery_window IS NOT NULL
            AND end_delivery_window::TEXT != ''
          ORDER BY end_delivery_window
        `);
        overdueRows = overdueRes2.rows;
      } catch { /* ignore */ }
    }

    // ─── 6. UPCOMING DAYS SUMMARY ────────────────────────────
    const upcomingRes = await client.query(`
      SELECT
        t.delivery_date::TEXT AS date,
        COUNT(*) AS stops,
        COUNT(DISTINCT tr.name) FILTER (WHERE tr.name NOT IN ('TBD','Customer Pick up','Item Vendor')) AS trucks,
        COUNT(*) FILTER (WHERE t.truck_id IS NULL OR t.status = 'pending') AS unassigned,
        COALESCE(SUM(t.total_tsv), 0) AS total_tsv
      FROM trips t
      LEFT JOIN trucks tr ON t.truck_id = tr.id
      WHERE t.delivery_date >= $1::DATE
        AND t.delivery_date <= ($1::DATE + INTERVAL '7 days')
        AND t.status NOT IN ('cancelled')
      GROUP BY t.delivery_date
      ORDER BY t.delivery_date
    `, [date]);

    // ─── 7. CUSTOMER LOOKUP ──────────────────────────────────
    let customerResults: any[] = [];
    if (search) {
      const searchPattern = `%${search}%`;
      customerResults = (await client.query(`
        SELECT
          t.delivery_date::TEXT AS date,
          t.customer_name,
          t.customer_phone,
          tr.name AS truck_name,
          t.status,
          t.loading_status,
          t.ship_city,
          t.ship_zip,
          t.time_window,
          t.stop_number,
          t.total_tsv,
          t.items,
          t.sales_order_netsuite_id,
          t.delivery_notes
        FROM trips t
        LEFT JOIN trucks tr ON t.truck_id = tr.id
        WHERE (t.customer_name ILIKE $1
          OR t.customer_phone ILIKE $1
          OR t.sales_order_netsuite_id ILIKE $1)
          AND t.delivery_date >= CURRENT_DATE - INTERVAL '30 days'
        ORDER BY t.delivery_date DESC
        LIMIT 20
      `, [searchPattern])).rows;
    }

    // ─── 8. AVAILABLE DELIVERY DATES BY ZIP ──────────────────
    const zip = sp.get('zip');
    let availability = null;
    if (zip) {
      const zoneRes = await client.query(`
        SELECT zone, single_axle_lead_days, tandem_lead_days, flatbed_lead_days,
               single_axle_rate, tandem_axle_rate, flatbed_rate, distance_from_fc
        FROM shipping_zones WHERE zipcode = $1
      `, [zip]);
      if (zoneRes.rows.length > 0) {
        const z = zoneRes.rows[0];
        const today = new Date();
        const addDays = (d: Date, n: number) => { const r = new Date(d); r.setDate(r.getDate() + n); return r.toISOString().split('T')[0]; };
        availability = {
          zip,
          zone: z.zone,
          distance: z.distance_from_fc,
          singleAxle: { rate: z.single_axle_rate, leadDays: z.single_axle_lead_days, firstAvailable: addDays(today, z.single_axle_lead_days || 2) },
          tandem: { rate: z.tandem_axle_rate, leadDays: z.tandem_lead_days, firstAvailable: addDays(today, z.tandem_lead_days || 2) },
          flatbed: { rate: z.flatbed_rate, leadDays: z.flatbed_lead_days, firstAvailable: addDays(today, z.flatbed_lead_days || 3) },
        };
      }
    }

    return NextResponse.json({
      success: true,
      date,
      schedule: scheduleRes.rows,
      capacity: capacityRes.rows,
      unassigned: unassignedRes.rows,
      firstLoads: firstLoadsRes.rows,
      overdue: overdueRows,
      upcoming: upcomingRes.rows,
      customerSearch: customerResults,
      availability,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  } finally {
    client.release();
  }
}
