import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { getDateRange, getComparisonDateRange, type ComparisonPeriod } from '@/lib/dates';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const period = sp.get('period') || 'ytd';
  const comparison = (sp.get('comparison') || 'none') as ComparisonPeriod;

  const { startDate, endDate } = getDateRange(period);
  const comp = getComparisonDateRange(startDate, endDate, comparison);

  const client = await pool.connect();
  // Standard filter: exclude TBD, null trucks, non-delivery records
  const TRUCK_FILTER = `AND truck IS NOT NULL AND truck NOT IN ('TBD')`;

  try {
    // ─── 1. KPI SUMMARY ──────────────────────────────────────
    const kpiSql = `
      SELECT
        COUNT(DISTINCT document_number) AS total_deliveries,
        COUNT(DISTINCT CASE WHEN item_class LIKE '%Super Sack%' THEN document_number END) AS supersack_deliveries,
        COUNT(DISTINCT CASE WHEN item_class NOT LIKE '%Super Sack%' THEN document_number END) AS bulk_deliveries,
        COUNT(DISTINCT entity_name) AS unique_customers,
        COUNT(DISTINCT truck) FILTER (WHERE truck IS NOT NULL) AS trucks_used,
        SUM(COALESCE(qty_formula, 0)) AS total_qty
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
    `;
    const kpi = (await client.query(kpiSql, [startDate, endDate])).rows[0];
    let kpiPrev = null;
    if (comp) {
      kpiPrev = (await client.query(kpiSql, [comp.startDate, comp.endDate])).rows[0];
    }

    // ─── 2. DELIVERIES BY TRUCK ──────────────────────────────
    const byTruckSql = `
      SELECT
        truck,
        CASE
          WHEN truck LIKE 'SA%' THEN 'Single Axle'
          WHEN truck LIKE 'TA%' THEN 'Tandem Axle'
          WHEN truck LIKE 'FB%' OR truck LIKE 'Rental%' THEN 'Flatbed'
          ELSE 'Other'
        END AS truck_type,
        COUNT(DISTINCT document_number) AS deliveries,
        SUM(COALESCE(qty_formula, 0)) AS total_qty,
        ROUND(AVG(COALESCE(qty_formula, 0)),1) AS avg_qty
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
      GROUP BY truck
      ORDER BY deliveries DESC
      LIMIT 20
    `;
    const byTruck = (await client.query(byTruckSql, [startDate, endDate])).rows;
    let byTruckPrev: any[] = [];
    if (comp) {
      byTruckPrev = (await client.query(byTruckSql, [comp.startDate, comp.endDate])).rows;
    }

    // ─── 3. SUPERSACK vs BULK TREND (monthly) ────────────────
    const trendSql = `
      SELECT
        TO_CHAR(delivery_date, 'YYYY-MM') AS month,
        COUNT(DISTINCT CASE WHEN item_class LIKE '%Super Sack%' THEN document_number END) AS supersack,
        COUNT(DISTINCT CASE WHEN item_class NOT LIKE '%Super Sack%' THEN document_number END) AS bulk
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
      GROUP BY TO_CHAR(delivery_date, 'YYYY-MM')
      ORDER BY month
    `;
    const trend = (await client.query(trendSql, [startDate, endDate])).rows;
    let trendPrev: any[] = [];
    if (comp) {
      trendPrev = (await client.query(trendSql, [comp.startDate, comp.endDate])).rows;
    }

    // ─── 4. SA TRUCK ORDER SIZE DISTRIBUTION ─────────────────
    const saDistSql = `
      WITH delivery_totals AS (
        SELECT document_number, truck,
          SUM(COALESCE(qty_formula, 0)) AS total_qty
        FROM deliveries_shipped_detail
        WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
          AND truck LIKE 'SA%'
        GROUP BY document_number, truck
      )
      SELECT
        CASE
          WHEN total_qty < 3 THEN 'Under 3'
          WHEN total_qty < 5 THEN '3-4'
          WHEN total_qty < 6 THEN '5'
          WHEN total_qty < 8 THEN '6-7'
          WHEN total_qty < 10 THEN '8-9'
          WHEN total_qty < 15 THEN '10-14'
          ELSE '15+'
        END AS qty_range,
        COUNT(*) AS deliveries,
        CASE
          WHEN total_qty < 3 THEN 1
          WHEN total_qty < 5 THEN 2
          WHEN total_qty < 6 THEN 3
          WHEN total_qty < 8 THEN 4
          WHEN total_qty < 10 THEN 5
          WHEN total_qty < 15 THEN 6
          ELSE 7
        END AS sort_order
      FROM delivery_totals
      GROUP BY qty_range, sort_order
      ORDER BY sort_order
    `;
    const saDist = (await client.query(saDistSql, [startDate, endDate])).rows;
    let saDistPrev: any[] = [];
    if (comp) {
      saDistPrev = (await client.query(saDistSql, [comp.startDate, comp.endDate])).rows;
    }

    // ─── 5. IMPACT ANALYSIS: what shifts at min 5 vs min 6 ──
    const impactSql = `
      WITH delivery_totals AS (
        SELECT document_number, truck,
          SUM(COALESCE(qty_formula, 0)) AS total_qty,
          COUNT(*) AS line_items
        FROM deliveries_shipped_detail
        WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
          AND truck LIKE 'SA%'
        GROUP BY document_number, truck
      )
      SELECT
        COUNT(*) AS total_sa_deliveries,
        COUNT(*) FILTER (WHERE total_qty < 5) AS under_5,
        COUNT(*) FILTER (WHERE total_qty < 6) AS under_6,
        ROUND(100.0 * COUNT(*) FILTER (WHERE total_qty < 5) / NULLIF(COUNT(*),0), 1) AS pct_under_5,
        ROUND(100.0 * COUNT(*) FILTER (WHERE total_qty < 6) / NULLIF(COUNT(*),0), 1) AS pct_under_6,
        ROUND(AVG(total_qty) FILTER (WHERE total_qty < 5), 1) AS avg_qty_under_5,
        ROUND(AVG(total_qty) FILTER (WHERE total_qty < 6), 1) AS avg_qty_under_6
      FROM delivery_totals
    `;
    const impact = (await client.query(impactSql, [startDate, endDate])).rows[0];
    let impactPrev = null;
    if (comp) {
      impactPrev = (await client.query(impactSql, [comp.startDate, comp.endDate])).rows[0];
    }

    // ─── 6. TOP PRODUCTS ON SMALL SA ORDERS (<5) ─────────────
    const smallSaProductsSql = `
      WITH small_deliveries AS (
        SELECT document_number
        FROM deliveries_shipped_detail
        WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
          AND truck LIKE 'SA%'
        GROUP BY document_number
        HAVING SUM(COALESCE(qty_formula, 0)) < 5
      )
      SELECT
        d.item,
        d.item_class,
        COUNT(DISTINCT d.document_number) AS deliveries,
        SUM(COALESCE(d.qty_formula, 0)) AS total_qty
      FROM deliveries_shipped_detail d
      JOIN small_deliveries s ON d.document_number = s.document_number
      WHERE d.delivery_date >= $1::DATE AND d.delivery_date <= $2::DATE AND d.truck IS NOT NULL AND d.truck NOT IN ('TBD')
      GROUP BY d.item, d.item_class
      ORDER BY deliveries DESC
      LIMIT 15
    `;
    const smallSaProducts = (await client.query(smallSaProductsSql, [startDate, endDate])).rows;

    // ─── 7. SUPERSACK TOP PRODUCTS ───────────────────────────
    const ssProductsSql = `
      SELECT
        item,
        COUNT(DISTINCT document_number) AS deliveries,
        SUM(COALESCE(quantity, 0)) AS total_qty
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE
        AND item_class LIKE '%Super Sack%' ${TRUCK_FILTER}
      GROUP BY item
      ORDER BY total_qty DESC
      LIMIT 15
    `;
    const ssProducts = (await client.query(ssProductsSql, [startDate, endDate])).rows;
    let ssProductsPrev: any[] = [];
    if (comp) {
      ssProductsPrev = (await client.query(ssProductsSql, [comp.startDate, comp.endDate])).rows;
    }

    // ─── 8. DELIVERIES BY ZONE ───────────────────────────────
    const byZoneSql = `
      SELECT
        COALESCE(zone_location, 'Unknown') AS zone,
        COUNT(DISTINCT document_number) AS deliveries,
        ROUND(AVG(distance_from_fulfillment),1) AS avg_distance
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
      GROUP BY zone_location
      ORDER BY deliveries DESC
      LIMIT 15
    `;
    const byZone = (await client.query(byZoneSql, [startDate, endDate])).rows;

    // ─── 9. WEEKLY VOLUME TREND ──────────────────────────────
    const weeklyTrendSql = `
      SELECT
        DATE_TRUNC('week', delivery_date)::DATE::TEXT AS week,
        COUNT(DISTINCT document_number) AS deliveries,
        COUNT(DISTINCT CASE WHEN truck LIKE 'SA%' THEN document_number END) AS sa_deliveries,
        COUNT(DISTINCT CASE WHEN item_class LIKE '%Super Sack%' THEN document_number END) AS supersack_deliveries
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
      GROUP BY DATE_TRUNC('week', delivery_date)
      ORDER BY week
    `;
    const weeklyTrend = (await client.query(weeklyTrendSql, [startDate, endDate])).rows;

    // ─── 10. HOMEOWNER VS PRO SPLIT ──────────────────────────
    const custTypeSql = `
      SELECT
        CASE WHEN is_individual IN ('true','T','Yes') THEN 'Homeowner' ELSE 'Contractor' END AS customer_type,
        COUNT(DISTINCT document_number) AS deliveries,
        SUM(COALESCE(qty_formula, 0)) AS total_qty
      FROM deliveries_shipped_detail
      WHERE delivery_date >= $1::DATE AND delivery_date <= $2::DATE ${TRUCK_FILTER}
      GROUP BY CASE WHEN is_individual IN ('true','T','Yes') THEN 'Homeowner' ELSE 'Contractor' END
      ORDER BY deliveries DESC
    `;
    const custType = (await client.query(custTypeSql, [startDate, endDate])).rows;
    let custTypePrev: any[] = [];
    if (comp) {
      custTypePrev = (await client.query(custTypeSql, [comp.startDate, comp.endDate])).rows;
    }

    client.release();

    return NextResponse.json({
      success: true,
      period: { startDate, endDate, label: period },
      comparison: comp ? { startDate: comp.startDate, endDate: comp.endDate, type: comparison } : null,
      kpi: { current: kpi, previous: kpiPrev },
      byTruck: { current: byTruck, previous: byTruckPrev },
      trend: { current: trend, previous: trendPrev },
      saDist: { current: saDist, previous: saDistPrev },
      impact: { current: impact, previous: impactPrev },
      smallSaProducts,
      ssProducts: { current: ssProducts, previous: ssProductsPrev },
      byZone,
      weeklyTrend,
      custType: { current: custType, previous: custTypePrev },
    });
  } catch (error: any) {
    client.release();
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
