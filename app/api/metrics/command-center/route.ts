import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { sql } from '@/lib/db';
import { getDateRange } from '@/lib/dates';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// ─── Sync schedule metadata ──────────────────────────────────────
const SYNC_SCHEDULE: Record<string, { frequency: string; method: string; cron?: string }> = {
  // NetSuite tables — daily 6am EST via Vercel cron
  general_ledger:            { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  sales_by_item:             { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  sales_transactions:        { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  paycheck:                  { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  item_receipts:             { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  sales_orders:              { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  sales_order_detail:        { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  truck_data:                { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  deliveries_shipped_detail: { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  delivery_tat:              { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  production_data:           { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  fuel_bills:                { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  employee_time:             { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  equipment_hours:           { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  call_data:                 { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  cases:                     { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  engagement:                { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  marketing_actions:         { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  shopping_cart:             { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
  // Marketing API tables — daily via cron (3-day lookback)
  marketing_data:            { frequency: 'Daily 6:00 AM EST', method: 'Marketing APIs (GA4, FB, Klaviyo)', cron: '0 6 * * *' },
  google_search_console:     { frequency: 'Daily 6:00 AM EST', method: 'Google Search Console API', cron: '0 6 * * *' },
  google_search_query:       { frequency: 'Daily 6:00 AM EST', method: 'NetSuite RESTlet', cron: '0 6 * * *' },
};

// Table audit definitions
const TABLE_AUDIT = [
  { group: 'Financial',   label: 'general_ledger',          table: 'general_ledger',          dateCol: 'trandate' },
  { group: 'Financial',   label: 'sales_by_item',           table: 'sales_by_item',           dateCol: 'trandate' },
  { group: 'Financial',   label: 'sales_transactions',      table: 'sales_transactions',      dateCol: 'trandate' },
  { group: 'Financial',   label: 'paycheck',                table: 'paycheck',                dateCol: 'check_date' },
  { group: 'Financial',   label: 'item_receipts',           table: 'item_receipts',           dateCol: 'receive_date' },
  { group: 'Orders',      label: 'sales_orders',            table: 'sales_orders',            dateCol: 'order_date' },
  { group: 'Orders',      label: 'sales_order_detail',      table: 'sales_order_detail',      dateCol: 'trandate' },
  { group: 'Operations',  label: 'truck_data',              table: 'truck_data',              dateCol: 'delivery_date' },
  { group: 'Operations',  label: 'deliveries_shipped_detail', table: 'deliveries_shipped_detail', dateCol: 'delivery_date' },
  { group: 'Operations',  label: 'delivery_tat',            table: 'delivery_tat',            dateCol: 'shipped_date' },
  { group: 'Operations',  label: 'production_data',         table: 'production_data',         dateCol: 'trandate' },
  { group: 'Operations',  label: 'fuel_bills',              table: 'fuel_bills',              dateCol: 'trandate' },
  { group: 'Operations',  label: 'employee_time',           table: 'employee_time',           dateCol: 'work_date' },
  { group: 'Operations',  label: 'equipment_hours',         table: 'equipment_hours',         dateCol: 'date' },
  { group: 'Marketing',   label: 'marketing_data',          table: 'marketing_data',          dateCol: 'report_date' },
  { group: 'Marketing',   label: 'google_search_console',   table: 'google_search_console',   dateCol: 'report_date' },
  { group: 'Marketing',   label: 'google_search_query',     table: 'google_search_query',     dateCol: 'date_created' },
  { group: 'Marketing',   label: 'shopping_cart',           table: 'shopping_cart',           dateCol: 'cart_date' },
  { group: 'Marketing',   label: 'engagement',              table: 'engagement',              dateCol: 'engagement_date' },
  { group: 'Marketing',   label: 'marketing_actions',       table: 'marketing_actions',       dateCol: 'action_start_date' },
  { group: 'Marketing',   label: 'call_data',               table: 'call_data',               dateCol: 'phone_call_date' },
  { group: 'Marketing',   label: 'cases',                   table: 'cases',                   dateCol: 'incident_date' },
];

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const period = searchParams.get('period') || 'ytd';
  const { startDate, endDate } = getDateRange(period);

  const client = await pool.connect();

  try {
    // ─── 1. SYNC STATUS ────────────────────────────────────────
    const today = new Date().toISOString().split('T')[0];
    const cutoff7 = new Date(Date.now() - 7 * 86400000).toISOString().split('T')[0];

    const syncResults: any[] = [];
    for (const def of TABLE_AUDIT) {
      try {
        const existsRes = await client.query(
          `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1)`,
          [def.table]
        );
        if (!existsRes.rows[0].exists) {
          syncResults.push({
            ...def,
            status: 'MISSING',
            totalRows: 0,
            latestRecord: null,
            daysSinceLatest: null,
            rowsToday: 0,
            schedule: SYNC_SCHEDULE[def.label] || { frequency: 'Unknown', method: 'Unknown' },
          });
          continue;
        }

        const statsRes = await client.query(`
          SELECT
            COUNT(*) AS total_rows,
            MAX(${def.dateCol})::TEXT AS latest_record,
            COUNT(CASE WHEN ${def.dateCol} >= $1::DATE THEN 1 END) AS rows_last_7d,
            COUNT(CASE WHEN ${def.dateCol} = $2::DATE THEN 1 END) AS rows_today
          FROM ${def.table}
        `, [cutoff7, today]);

        const s = statsRes.rows[0];
        const totalRows = parseInt(s.total_rows);
        const latestRecord = s.latest_record ? s.latest_record.toString().split('T')[0] : null;
        const daysSinceLatest = latestRecord
          ? Math.floor((Date.now() - new Date(latestRecord).getTime()) / 86400000)
          : null;

        let status: string;
        if (totalRows === 0) status = 'EMPTY';
        else if (daysSinceLatest === null || daysSinceLatest > 7) status = 'STALE';
        else if (daysSinceLatest > 3) status = 'WARN';
        else status = 'OK';

        syncResults.push({
          ...def,
          status,
          totalRows,
          latestRecord,
          daysSinceLatest,
          rows7d: parseInt(s.rows_last_7d),
          rowsToday: parseInt(s.rows_today),
          schedule: SYNC_SCHEDULE[def.label] || { frequency: 'Unknown', method: 'Unknown' },
        });
      } catch (err: any) {
        syncResults.push({
          ...def,
          status: 'ERROR',
          totalRows: 0,
          latestRecord: null,
          daysSinceLatest: null,
          rowsToday: 0,
          error: err.message,
          schedule: SYNC_SCHEDULE[def.label] || { frequency: 'Unknown', method: 'Unknown' },
        });
      }
    }

    const syncSummary = {
      total: syncResults.length,
      ok: syncResults.filter(r => r.status === 'OK').length,
      warn: syncResults.filter(r => r.status === 'WARN').length,
      stale: syncResults.filter(r => r.status === 'STALE').length,
      empty: syncResults.filter(r => r.status === 'EMPTY').length,
      missing: syncResults.filter(r => r.status === 'MISSING').length,
      error: syncResults.filter(r => r.status === 'ERROR').length,
    };

    // ─── LAST SYNC from sync_log ─────────────────────────────
    let lastSyncByTable: Record<string, any> = {};
    try {
      const syncLogCheck = await client.query(
        `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'sync_log')`
      );
      if (syncLogCheck.rows[0].exists) {
        const logRes = await client.query(`
          SELECT DISTINCT ON (table_name)
            table_name, created_at, success, fetched, inserted, errors, error_message, duration_ms, triggered_by
          FROM sync_log
          ORDER BY table_name, created_at DESC
        `);
        for (const row of logRes.rows) {
          lastSyncByTable[row.table_name] = {
            syncedAt: row.created_at,
            success: row.success,
            fetched: row.fetched,
            inserted: row.inserted,
            errors: row.errors,
            errorMessage: row.error_message,
            durationMs: row.duration_ms,
            triggeredBy: row.triggered_by,
          };
        }
        // Attach last sync info to each table result
        for (const sr of syncResults) {
          sr.lastSync = lastSyncByTable[sr.table] || null;
        }
      }
    } catch (e) {
      // sync_log doesn't exist yet — that's fine
    }

    // ─── 2. KEY METRICS (from GL) ──────────────────────────────
    const metricsQuery = await sql`
      SELECT
        SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
        SUM(CASE WHEN account_type = 'Expense' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as opex,
        COUNT(DISTINCT CASE WHEN account_type = 'Income' THEN document_number END) as transaction_count
      FROM general_ledger
      WHERE trandate >= ${startDate}::date AND trandate <= ${endDate}::date
    `;
    const m = metricsQuery[0];
    const revenue = Number(m?.revenue) || 0;
    const cogs = Number(m?.cogs) || 0;
    const opex = Number(m?.opex) || 0;
    const grossProfit = revenue - cogs;
    const netIncome = grossProfit - opex;

    const keyMetrics = {
      revenue,
      cogs,
      grossProfit,
      grossMarginPct: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
      opex,
      netIncome,
      netMarginPct: revenue > 0 ? (netIncome / revenue) * 100 : 0,
      ebitda: netIncome, // simplified - operating income proxy
      transactionCount: Number(m?.transaction_count) || 0,
    };

    // ─── 3. TRENDING PRODUCTS ONLINE ───────────────────────────
    // From sales_by_item, filtered by online source
    const trendingQuery = await sql`
      SELECT
        item,
        COALESCE(item_class, 'Uncategorized') as category,
        SUM(CAST(amount AS DECIMAL)) as revenue,
        SUM(CAST(est_gross_profit AS DECIMAL)) as gross_profit,
        SUM(CAST(quantity_uom AS DECIMAL)) as quantity,
        COUNT(*) as line_count,
        CASE
          WHEN SUM(CAST(amount AS DECIMAL)) > 0
          THEN (SUM(CAST(est_gross_profit AS DECIMAL)) / SUM(CAST(amount AS DECIMAL))) * 100
          ELSE 0
        END as margin_pct
      FROM sales_by_item
      WHERE trandate >= ${startDate}::date
        AND trandate <= ${endDate}::date
        AND (
          LOWER(source) LIKE '%web%'
          OR LOWER(source) LIKE '%nlwebstore%'
          OR LOWER(source) LIKE '%online%'
          OR LOWER(source) LIKE '%ecommerce%'
          OR LOWER(method_of_placing_order) LIKE '%web%'
        )
        AND item IS NOT NULL
        AND item != ''
      GROUP BY item, item_class
      HAVING SUM(CAST(amount AS DECIMAL)) > 0
      ORDER BY revenue DESC
      LIMIT 20
    `;

    const trendingProducts = trendingQuery.map((row: any) => ({
      item: row.item,
      category: row.category,
      revenue: Number(row.revenue) || 0,
      grossProfit: Number(row.gross_profit) || 0,
      quantity: Number(row.quantity) || 0,
      lineCount: Number(row.line_count) || 0,
      marginPct: Number(row.margin_pct) || 0,
    }));

    // ─── 4. GROSS MARGIN BY CLASS (from GL, excl delivery) ─────
    const marginByClassQuery = await sql`
      SELECT
        COALESCE(item_class, 'Uncategorized') as class_name,
        SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
        COUNT(DISTINCT item) as item_count,
        COUNT(DISTINCT document_number) as txn_count
      FROM general_ledger
      WHERE trandate >= ${startDate}::date
        AND trandate <= ${endDate}::date
        AND item IS NOT NULL
        AND LOWER(COALESCE(item_class, '')) NOT LIKE '%delivery%'
        AND LOWER(COALESCE(item_class, '')) NOT LIKE '%shipping%'
        AND LOWER(COALESCE(item_class, '')) NOT LIKE '%freight%'
        AND LOWER(COALESCE(item, '')) NOT LIKE '%delivery%'
        AND LOWER(COALESCE(item, '')) NOT LIKE '%shipping%'
        AND LOWER(COALESCE(account, '')) NOT LIKE '%delivery%'
        AND LOWER(COALESCE(account, '')) NOT LIKE '%shipping%'
      GROUP BY item_class
      HAVING SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) > 0
      ORDER BY revenue DESC
    `;

    const marginByClass = marginByClassQuery.map((row: any) => {
      const rev = Number(row.revenue) || 0;
      const cost = Number(row.cogs) || 0;
      const profit = rev - cost;
      return {
        className: row.class_name,
        revenue: rev,
        cogs: cost,
        grossProfit: profit,
        marginPct: rev > 0 ? (profit / rev) * 100 : 0,
        itemCount: Number(row.item_count) || 0,
        txnCount: Number(row.txn_count) || 0,
      };
    });

    // Overall product margin totals (excluding delivery)
    const totalProductRevenue = marginByClass.reduce((s, r) => s + r.revenue, 0);
    const totalProductCogs = marginByClass.reduce((s, r) => s + r.cogs, 0);
    const totalProductProfit = totalProductRevenue - totalProductCogs;
    const productMarginSummary = {
      revenue: totalProductRevenue,
      cogs: totalProductCogs,
      grossProfit: totalProductProfit,
      marginPct: totalProductRevenue > 0 ? (totalProductProfit / totalProductRevenue) * 100 : 0,
    };

    client.release();

    return NextResponse.json({
      success: true,
      period: { startDate, endDate, label: period },
      syncReport: {
        summary: syncSummary,
        tables: syncResults,
        cronSchedule: 'Daily at 6:00 AM EST (0 6 * * *)',
        lastChecked: new Date().toISOString(),
      },
      keyMetrics,
      trendingProducts,
      grossMarginByClass: {
        summary: productMarginSummary,
        classes: marginByClass,
      },
      timestamp: new Date().toISOString(),
    });

  } catch (error: any) {
    client.release();
    console.error('Command center API error:', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'Failed to fetch command center data',
    }, { status: 500 });
  }
}
