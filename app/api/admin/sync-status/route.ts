import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// All tables the sync pipeline is supposed to maintain
// Maps: display label → { table, dateCol, keyCol }
const TABLE_AUDIT = [
  // ── CFO / Financial ──────────────────────────────────────────
  { group: 'Financial',   label: 'general_ledger',          table: 'general_ledger',          dateCol: 'trandate',         keyCol: 'line_unique_key' },
  { group: 'Financial',   label: 'sales_by_item',           table: 'sales_by_item',           dateCol: 'trandate',         keyCol: 'line_unique_key' },
  { group: 'Financial',   label: 'sales_transactions',      table: 'sales_transactions',      dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
  { group: 'Financial',   label: 'paycheck',                table: 'paycheck',                dateCol: 'check_date',       keyCol: 'netsuite_internal_id' },
  { group: 'Financial',   label: 'item_receipts',           table: 'item_receipts',           dateCol: 'receive_date',     keyCol: 'line_unique_key' },
  // ── Orders ───────────────────────────────────────────────────
  { group: 'Orders',      label: 'sales_orders',            table: 'sales_orders',            dateCol: 'order_date',       keyCol: 'netsuite_internal_id' },
  { group: 'Orders',      label: 'sales_order_detail',      table: 'sales_order_detail',      dateCol: 'trandate',         keyCol: 'line_unique_key' },
  // ── Operations ───────────────────────────────────────────────
  { group: 'Operations',  label: 'truck_data',              table: 'truck_data',              dateCol: 'delivery_date',    keyCol: 'netsuite_internal_id' },
  { group: 'Operations',  label: 'deliveries_shipped_detail', table: 'deliveries_shipped_detail', dateCol: 'delivery_date', keyCol: 'line_unique_key' },
  { group: 'Operations',  label: 'delivery_tat',            table: 'delivery_tat',            dateCol: 'shipped_date',     keyCol: 'netsuite_internal_id' },
  { group: 'Operations',  label: 'production_data',         table: 'production_data',         dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
  { group: 'Operations',  label: 'fuel_bills',              table: 'fuel_bills',              dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
  { group: 'Operations',  label: 'employee_time',           table: 'employee_time',           dateCol: 'work_date',        keyCol: 'netsuite_internal_id' },
  { group: 'Operations',  label: 'equipment_hours',         table: 'equipment_hours',         dateCol: 'date',             keyCol: 'netsuite_internal_id' },
  // ── Marketing ────────────────────────────────────────────────
  { group: 'Marketing',   label: 'marketing_data',          table: 'marketing_data',          dateCol: 'report_date',      keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'google_search_console',   table: 'google_search_console',   dateCol: 'report_date',      keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'google_search_query',     table: 'google_search_query',     dateCol: 'date_created',     keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'shopping_cart',           table: 'shopping_cart',           dateCol: 'cart_date',        keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'engagement',              table: 'engagement',              dateCol: 'engagement_date',  keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'marketing_actions',       table: 'marketing_actions',       dateCol: 'action_start_date',keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'call_data',               table: 'call_data',               dateCol: 'phone_call_date',  keyCol: 'netsuite_internal_id' },
  { group: 'Marketing',   label: 'cases',                   table: 'cases',                   dateCol: 'incident_date',    keyCol: 'netsuite_internal_id' },
  // ── Purchasing ──────────────────────────────────────────────
  { group: 'Purchasing',  label: 'purchase_orders_open',     table: 'purchase_orders_open',     dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
  { group: 'Purchasing',  label: 'vendor_bills',             table: 'vendor_bills',             dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
  { group: 'Purchasing',  label: 'item_receipts_web',        table: 'item_receipts_web',        dateCol: 'receive_date',     keyCol: 'line_unique_key' },
  { group: 'Purchasing',  label: 'sub_contract',             table: 'sub_contract',             dateCol: 'delivery_date',    keyCol: 'netsuite_internal_id' },
  { group: 'Purchasing',  label: 'po_pending_bills',          table: 'po_pending_bills',          dateCol: 'receive_date',     keyCol: 'netsuite_internal_id' },
  // ── Reconciliation ─────────────────────────────────────────
  { group: 'Reconciliation', label: 'bank_cc_transactions',   table: 'bank_cc_transactions',      dateCol: 'trandate',         keyCol: 'netsuite_internal_id' },
];

const today = new Date().toISOString().split('T')[0];
const cutoff7  = new Date(Date.now() - 7  * 86400000).toISOString().split('T')[0];
const cutoff30 = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];

export async function GET() {
  const client = await pool.connect();
  const results: any[] = [];

  for (const def of TABLE_AUDIT) {
    try {
      // Check table exists
      const existsRes = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = $1
        )
      `, [def.table]);

      if (!existsRes.rows[0].exists) {
        results.push({ ...def, status: 'MISSING', error: 'Table does not exist in database' });
        continue;
      }

      // Row count + date range + recent counts
      const statsRes = await client.query(`
        SELECT
          COUNT(*)                                                                        AS total_rows,
          MAX(${def.dateCol})::TEXT                                                        AS latest_record,
          MIN(${def.dateCol})::TEXT                                                        AS oldest_record,
          COUNT(CASE WHEN ${def.dateCol}::TEXT >= $1 THEN 1 END)                           AS rows_last_7d,
          COUNT(CASE WHEN ${def.dateCol}::TEXT >= $2 THEN 1 END)                           AS rows_last_30d,
          COUNT(CASE WHEN ${def.dateCol}::TEXT LIKE $3 || '%' THEN 1 END)                  AS rows_today
        FROM ${def.table}
      `, [cutoff7, cutoff30, today]);

      const s = statsRes.rows[0];
      const totalRows    = parseInt(s.total_rows);
      const latestRecord = s.latest_record ? s.latest_record.toString().split('T')[0] : null;
      const oldestRecord = s.oldest_record ? s.oldest_record.toString().split('T')[0] : null;
      const rows7d       = parseInt(s.rows_last_7d);
      const rows30d      = parseInt(s.rows_last_30d);
      const rowsToday    = parseInt(s.rows_today);

      // Compute staleness
      const daysSinceLatest = latestRecord
        ? Math.floor((Date.now() - new Date(latestRecord).getTime()) / 86400000)
        : null;

      let status: 'OK' | 'STALE' | 'EMPTY' | 'WARN';
      if (totalRows === 0) {
        status = 'EMPTY';
      } else if (daysSinceLatest === null || daysSinceLatest > 7) {
        status = 'STALE';
      } else if (daysSinceLatest > 3) {
        status = 'WARN';
      } else {
        status = 'OK';
      }

      results.push({
        ...def,
        status,
        totalRows,
        latestRecord,
        oldestRecord,
        daysSinceLatest,
        rows7d,
        rows30d,
        rowsToday,
      });

    } catch (err: any) {
      results.push({ ...def, status: 'ERROR', error: err.message });
    }
  }

  client.release();

  // Summary
  const summary = {
    total:   results.length,
    ok:      results.filter(r => r.status === 'OK').length,
    warn:    results.filter(r => r.status === 'WARN').length,
    stale:   results.filter(r => r.status === 'STALE').length,
    empty:   results.filter(r => r.status === 'EMPTY').length,
    missing: results.filter(r => r.status === 'MISSING').length,
    error:   results.filter(r => r.status === 'ERROR').length,
  };

  // Group results
  const grouped: Record<string, any[]> = {};
  for (const r of results) {
    if (!grouped[r.group]) grouped[r.group] = [];
    grouped[r.group].push(r);
  }

  return NextResponse.json({
    success:   true,
    asOf:      new Date().toISOString(),
    today,
    summary,
    grouped,
    all: results,
  });
}
