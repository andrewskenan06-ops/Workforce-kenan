// Peek at the in-flight backfill without waiting for the test script to finish.
import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL);

const runs = await sql`
  SELECT id, period_start, period_end, status, rows_fetched, rows_upserted, rows_skipped,
         total_tax_collected, total_taxable_sales, started_at, completed_at, error_message
  FROM historical_sales_tax_runs
  ORDER BY started_at DESC
  LIMIT 5
`;
console.log('Recent runs:');
for (const r of runs) {
  console.log(`  #${r.id}  ${r.period_start} → ${r.period_end}  status=${r.status}  fetched=${r.rows_fetched}  upserted=${r.rows_upserted}  started=${r.started_at}  completed=${r.completed_at ?? '(pending)'}`);
  if (r.error_message) console.log(`    error: ${r.error_message}`);
  if (r.total_tax_collected != null) console.log(`    tax_collected: $${Number(r.total_tax_collected).toFixed(2)}`);
}

const roll = await sql`
  SELECT
    COUNT(*)::int AS row_count,
    COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
    SUM(net_amount)::float8 AS total_sales,
    SUM(CASE WHEN tax_rate > 0 THEN net_amount ELSE 0 END)::float8 AS taxable_sales,
    SUM(tax_amount)::float8 AS tax_collected,
    MIN(synced_at) AS first_synced,
    MAX(synced_at) AS last_synced
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND voided = false AND is_taxline = false
`;
console.log('\nMarch 2026 totals in DB right now:');
console.log(`  rows loaded so far: ${roll[0].row_count}`);
console.log(`  distinct transactions: ${roll[0].tran_count}`);
console.log(`  total_sales:   $${Number(roll[0].total_sales ?? 0).toFixed(2)}`);
console.log(`  taxable_sales: $${Number(roll[0].taxable_sales ?? 0).toFixed(2)}`);
console.log(`  tax_collected: $${Number(roll[0].tax_collected ?? 0).toFixed(2)}`);
console.log(`  screenshot:    $52,505.99`);
const delta = Math.abs(Number(roll[0].tax_collected ?? 0) - 52505.99);
console.log(`  delta:         $${delta.toFixed(2)} (${(delta / 52505.99 * 100).toFixed(2)}%)`);
console.log(`  first synced: ${roll[0].first_synced}`);
console.log(`  last synced:  ${roll[0].last_synced}`);
