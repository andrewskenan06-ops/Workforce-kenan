import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { 
  parseDateParams, 
  getDateRanges, 
  calculateChange,
  buildDateResponse 
} from '@/lib/dates';

/**
 * Trucking Analytics API
 * 
 * Query Params:
 *   period: ytd | mtd | qtd | last30 | last90 | lastMonth | lastQuarter | lastYear
 *   comparison: previousYear | previousPeriod | previousMonth | previousQuarter | none
 *   startDate: YYYY-MM-DD (for custom range)
 *   endDate: YYYY-MM-DD (for custom range)
 */

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const limit = parseInt(searchParams.get('limit') || '20');

  try {
    // Parse dates using unified library
    const dateParams = parseDateParams(searchParams);
    const ranges = getDateRanges(
      dateParams.period, 
      dateParams.comparison,
      dateParams.startDate,
      dateParams.endDate
    );

    // Fetch current period data
    const currentData = await fetchTruckingData(
      ranges.current.startDate, 
      ranges.current.endDate,
      limit
    );

    // Fetch comparison period data if requested
    let previousData = null;
    if (ranges.comparison) {
      previousData = await fetchTruckingData(
        ranges.comparison.startDate,
        ranges.comparison.endDate,
        limit
      );
    }

    // Calculate changes
    const changes = previousData ? {
      deliveries: calculateChange(currentData.summary.deliveries, previousData.summary.deliveries),
      productRevenue: calculateChange(currentData.summary.productRevenue, previousData.summary.productRevenue),
      shippingRevenue: calculateChange(currentData.summary.shippingRevenue, previousData.summary.shippingRevenue),
      totalRevenue: calculateChange(currentData.summary.totalRevenue, previousData.summary.totalRevenue),
      grossProfit: calculateChange(currentData.summary.grossProfit, previousData.summary.grossProfit),
    } : null;

    return NextResponse.json({
      success: true,
      current: {
        ...currentData.summary,
        grossMarginPct: currentData.summary.productRevenue > 0 
          ? (currentData.summary.grossProfit / currentData.summary.productRevenue) * 100 
          : 0,
        avgRevenuePerDelivery: currentData.summary.deliveries > 0 
          ? currentData.summary.totalRevenue / currentData.summary.deliveries 
          : 0,
        avgShippingPerDelivery: currentData.summary.deliveries > 0 
          ? currentData.summary.shippingRevenue / currentData.summary.deliveries 
          : 0,
      },
      previous: previousData?.summary || null,
      changes,
      byTruck: currentData.byTruck,
      byZone: currentData.byZone,
      monthlyTrend: currentData.monthly,
      ...buildDateResponse(ranges),
      timestamp: new Date().toISOString(),
    });

  } catch (error) {
    console.error('Trucking API error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    }, { status: 500 });
  }
}

// ============================================
// DATA FETCHING
// ============================================

interface TruckingSummary {
  deliveries: number;
  activeTrucks: number;
  productRevenue: number;
  shippingRevenue: number;
  totalRevenue: number;
  grossProfit: number;
  diyDeliveries: number;
  proDeliveries: number;
}

interface TruckingData {
  summary: TruckingSummary;
  byTruck: Array<{
    truck: string;
    deliveries: number;
    productRevenue: number;
    shippingRevenue: number;
    totalRevenue: number;
    grossProfit: number;
    grossMarginPct: number;
  }>;
  byZone: Array<{
    zone: string;
    deliveries: number;
    productRevenue: number;
    shippingRevenue: number;
    totalRevenue: number;
  }>;
  monthly: Array<{
    month: string;
    monthLabel: string;
    deliveries: number;
    productRevenue: number;
    shippingRevenue: number;
    totalRevenue: number;
  }>;
}

async function fetchTruckingData(
  startDate: string, 
  endDate: string,
  limit: number
): Promise<TruckingData> {
  
  // SUMMARY
  const summaryQuery = await sql`
    WITH 
    unique_lines AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key,
        document_number,
        is_individual,
        CAST(NULLIF(amount, '') AS DECIMAL) as amount,
        CAST(NULLIF(est_gross_profit, '') AS DECIMAL) as gross_profit,
        applying_tran_truck as truck
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL
        AND applying_tran_truck != ''
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, amount DESC NULLS LAST
    ),
    unique_shipping AS (
      SELECT DISTINCT ON (document_number)
        document_number,
        CAST(NULLIF(shipping_rate, '') AS DECIMAL) as shipping_rate
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL
        AND applying_tran_truck != ''
        AND document_number IS NOT NULL
      ORDER BY document_number, shipping_rate DESC NULLS LAST
    )
    SELECT
      COUNT(DISTINCT ul.document_number) as deliveries,
      COUNT(DISTINCT ul.truck) as active_trucks,
      COALESCE(SUM(ul.amount), 0) as product_revenue,
      COALESCE((SELECT SUM(shipping_rate) FROM unique_shipping), 0) as shipping_revenue,
      COALESCE(SUM(ul.gross_profit), 0) as gross_profit,
      COUNT(DISTINCT CASE WHEN ul.is_individual = 'T' THEN ul.document_number END) as diy_deliveries,
      COUNT(DISTINCT CASE WHEN ul.is_individual = 'F' THEN ul.document_number END) as pro_deliveries
    FROM unique_lines ul
  `;

  const row = summaryQuery[0];
  const productRevenue = Number(row?.product_revenue) || 0;
  const shippingRevenue = Number(row?.shipping_revenue) || 0;

  // BY TRUCK
  const byTruckQuery = await sql`
    WITH 
    unique_lines AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key,
        document_number,
        CAST(NULLIF(amount, '') AS DECIMAL) as amount,
        CAST(NULLIF(est_gross_profit, '') AS DECIMAL) as gross_profit,
        applying_tran_truck as truck
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL
        AND applying_tran_truck != ''
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, amount DESC NULLS LAST
    ),
    unique_shipping AS (
      SELECT DISTINCT ON (document_number)
        document_number,
        applying_tran_truck as truck,
        CAST(NULLIF(shipping_rate, '') AS DECIMAL) as shipping_rate
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL
        AND applying_tran_truck != ''
        AND document_number IS NOT NULL
      ORDER BY document_number, shipping_rate DESC NULLS LAST
    ),
    truck_product AS (
      SELECT 
        truck,
        COUNT(DISTINCT document_number) as deliveries,
        COALESCE(SUM(amount), 0) as product_revenue,
        COALESCE(SUM(gross_profit), 0) as gross_profit
      FROM unique_lines
      GROUP BY truck
    ),
    truck_shipping AS (
      SELECT truck, COALESCE(SUM(shipping_rate), 0) as shipping_revenue
      FROM unique_shipping
      GROUP BY truck
    )
    SELECT 
      tp.truck,
      tp.deliveries,
      tp.product_revenue,
      COALESCE(ts.shipping_revenue, 0) as shipping_revenue,
      tp.product_revenue + COALESCE(ts.shipping_revenue, 0) as total_revenue,
      tp.gross_profit,
      CASE WHEN tp.product_revenue > 0 THEN (tp.gross_profit / tp.product_revenue) * 100 ELSE 0 END as gross_margin_pct
    FROM truck_product tp
    LEFT JOIN truck_shipping ts ON tp.truck = ts.truck
    ORDER BY total_revenue DESC
    LIMIT ${limit}
  `;

  // BY ZONE
  const byZoneQuery = await sql`
    WITH 
    unique_lines AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key, document_number, zone_location,
        CAST(NULLIF(amount, '') AS DECIMAL) as amount
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL AND applying_tran_truck != ''
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, amount DESC NULLS LAST
    ),
    unique_shipping AS (
      SELECT DISTINCT ON (document_number)
        document_number, zone_location,
        CAST(NULLIF(shipping_rate, '') AS DECIMAL) as shipping_rate
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL AND applying_tran_truck != ''
        AND document_number IS NOT NULL
      ORDER BY document_number, shipping_rate DESC NULLS LAST
    ),
    zone_product AS (
      SELECT COALESCE(zone_location, 'Unknown') as zone,
        COUNT(DISTINCT document_number) as deliveries,
        COALESCE(SUM(amount), 0) as product_revenue
      FROM unique_lines GROUP BY zone_location
    ),
    zone_shipping AS (
      SELECT COALESCE(zone_location, 'Unknown') as zone,
        COALESCE(SUM(shipping_rate), 0) as shipping_revenue
      FROM unique_shipping GROUP BY zone_location
    )
    SELECT zp.zone, zp.deliveries, zp.product_revenue,
      COALESCE(zs.shipping_revenue, 0) as shipping_revenue,
      zp.product_revenue + COALESCE(zs.shipping_revenue, 0) as total_revenue
    FROM zone_product zp
    LEFT JOIN zone_shipping zs ON zp.zone = zs.zone
    ORDER BY total_revenue DESC
    LIMIT ${limit}
  `;

  // MONTHLY TREND
  const monthlyQuery = await sql`
    WITH 
    unique_lines AS (
      SELECT DISTINCT ON (line_unique_key)
        line_unique_key, document_number,
        applying_tran_delivery_date::date as delivery_date,
        CAST(NULLIF(amount, '') AS DECIMAL) as amount
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL AND applying_tran_truck != ''
        AND line_unique_key IS NOT NULL
      ORDER BY line_unique_key, amount DESC NULLS LAST
    ),
    unique_shipping AS (
      SELECT DISTINCT ON (document_number)
        document_number,
        applying_tran_delivery_date::date as delivery_date,
        CAST(NULLIF(shipping_rate, '') AS DECIMAL) as shipping_rate
      FROM sales_order_detail
      WHERE applying_tran_delivery_date IS NOT NULL
        AND applying_tran_delivery_date != ''
        AND applying_tran_delivery_date::date >= ${startDate}::date
        AND applying_tran_delivery_date::date <= ${endDate}::date
        AND applying_tran_truck IS NOT NULL AND applying_tran_truck != ''
        AND document_number IS NOT NULL
      ORDER BY document_number, shipping_rate DESC NULLS LAST
    ),
    monthly_product AS (
      SELECT TO_CHAR(delivery_date, 'YYYY-MM') as month,
        COUNT(DISTINCT document_number) as deliveries,
        COALESCE(SUM(amount), 0) as product_revenue
      FROM unique_lines GROUP BY TO_CHAR(delivery_date, 'YYYY-MM')
    ),
    monthly_shipping AS (
      SELECT TO_CHAR(delivery_date, 'YYYY-MM') as month,
        COALESCE(SUM(shipping_rate), 0) as shipping_revenue
      FROM unique_shipping GROUP BY TO_CHAR(delivery_date, 'YYYY-MM')
    )
    SELECT mp.month, mp.deliveries, mp.product_revenue,
      COALESCE(ms.shipping_revenue, 0) as shipping_revenue,
      mp.product_revenue + COALESCE(ms.shipping_revenue, 0) as total_revenue
    FROM monthly_product mp
    LEFT JOIN monthly_shipping ms ON mp.month = ms.month
    ORDER BY mp.month
  `;

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  return {
    summary: {
      deliveries: Number(row?.deliveries) || 0,
      activeTrucks: Number(row?.active_trucks) || 0,
      productRevenue,
      shippingRevenue,
      totalRevenue: productRevenue + shippingRevenue,
      grossProfit: Number(row?.gross_profit) || 0,
      diyDeliveries: Number(row?.diy_deliveries) || 0,
      proDeliveries: Number(row?.pro_deliveries) || 0,
    },
    byTruck: byTruckQuery.map((r: any) => ({
      truck: r.truck,
      deliveries: Number(r.deliveries) || 0,
      productRevenue: Number(r.product_revenue) || 0,
      shippingRevenue: Number(r.shipping_revenue) || 0,
      totalRevenue: Number(r.total_revenue) || 0,
      grossProfit: Number(r.gross_profit) || 0,
      grossMarginPct: Number(r.gross_margin_pct) || 0,
    })),
    byZone: byZoneQuery.map((r: any) => ({
      zone: r.zone,
      deliveries: Number(r.deliveries) || 0,
      productRevenue: Number(r.product_revenue) || 0,
      shippingRevenue: Number(r.shipping_revenue) || 0,
      totalRevenue: Number(r.total_revenue) || 0,
    })),
    monthly: monthlyQuery.map((r: any) => {
      const [year, month] = r.month.split('-');
      return {
        month: r.month,
        monthLabel: `${monthNames[parseInt(month) - 1]} ${year.slice(2)}`,
        deliveries: Number(r.deliveries) || 0,
        productRevenue: Number(r.product_revenue) || 0,
        shippingRevenue: Number(r.shipping_revenue) || 0,
        totalRevenue: Number(r.total_revenue) || 0,
      };
    }),
  };
}