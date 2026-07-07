// Diagnose the $704 delta between our backfill ($53,210.06) and the
// NetSuite Sales Tax Liability report ($52,505.99) for March 2026.
//
// Strategy: slice our historical_sales_tax_lines by (a) transaction type,
// (b) day-of-month, (c) voided status — to pinpoint what NetSuite's native
// report excludes that our SuiteQL does not.

import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL);

const TARGET = 52505.99;

console.log('═'.repeat(70));
console.log('MARCH 2026 DELTA DIAGNOSIS');
console.log('═'.repeat(70));

// 1. By transaction type
console.log('\n1. Tax collected by transaction type:');
const byType = await sql`
  SELECT transaction_type,
         COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
         SUM(tax_amount)::float8 AS tax_total,
         SUM(net_amount)::float8 AS sales_total
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND voided = false
    AND is_taxline = false
  GROUP BY transaction_type
  ORDER BY SUM(tax_amount) DESC
`;
for (const r of byType) {
  console.log(`  ${r.transaction_type.padEnd(12)} trans=${String(r.tran_count).padStart(5)}  tax=$${Number(r.tax_total).toFixed(2).padStart(12)}  sales=$${Number(r.sales_total).toFixed(2).padStart(12)}`);
}
const totalTax = byType.reduce((s, r) => s + Number(r.tax_total), 0);
console.log(`  ${'TOTAL'.padEnd(12)} ${''.padStart(11)}  tax=$${totalTax.toFixed(2).padStart(12)}`);

// 2. Excluding credit memos + refunds
console.log('\n2. Hypothesis: NetSuite report excludes CustCred + CashRefund?');
const invoicesOnly = await sql`
  SELECT SUM(tax_amount)::float8 AS tax_total
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND voided = false AND is_taxline = false
    AND transaction_type IN ('CustInvc', 'CashSale')
`;
const invOnlyTotal = Number(invoicesOnly[0].tax_total);
console.log(`  Invoices+CashSale only: $${invOnlyTotal.toFixed(2)}`);
console.log(`  NetSuite screenshot:    $${TARGET.toFixed(2)}`);
const delta2 = invOnlyTotal - TARGET;
console.log(`  delta:                  $${delta2.toFixed(2)} (${(Math.abs(delta2)/TARGET*100).toFixed(3)}%)`);

// 3. By day (boundary check)
console.log('\n3. Tax by day (watch March 1 and March 31 for boundary shifts):');
const byDay = await sql`
  SELECT invoice_date,
         COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
         SUM(tax_amount)::float8 AS tax_total
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-02-28' AND '2026-04-01'
    AND voided = false AND is_taxline = false
    AND transaction_type IN ('CustInvc', 'CashSale')
  GROUP BY invoice_date
  ORDER BY invoice_date
`;
for (const r of byDay) {
  const d = new Date(r.invoice_date).toISOString().slice(0, 10);
  const flag = (d < '2026-03-01' || d > '2026-03-31') ? '  ← OUT-OF-PERIOD' : '';
  console.log(`  ${d}  trans=${String(r.tran_count).padStart(4)}  tax=$${Number(r.tax_total).toFixed(2).padStart(11)}${flag}`);
}

// 4. Voided check
console.log('\n4. Voided-transaction summary:');
const voided = await sql`
  SELECT voided,
         COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
         SUM(tax_amount)::float8 AS tax_total
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND is_taxline = false
  GROUP BY voided
`;
for (const r of voided) {
  console.log(`  voided=${r.voided}  trans=${r.tran_count}  tax=$${Number(r.tax_total).toFixed(2)}`);
}

// 5. Single-line transaction count by day-of-week (for sanity)
console.log('\n5. Biggest single contributors (top 5 CustCred or CashRefund):');
const refunds = await sql`
  SELECT netsuite_tran_id, transaction_type, invoice_date, customer_name,
         SUM(tax_amount)::float8 AS tax_total
  FROM historical_sales_tax_lines
  WHERE invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND transaction_type IN ('CustCred', 'CashRefund')
    AND is_taxline = false
  GROUP BY netsuite_tran_id, transaction_type, invoice_date, customer_name
  ORDER BY SUM(tax_amount) ASC
  LIMIT 10
`;
for (const r of refunds) {
  const d = new Date(r.invoice_date).toISOString().slice(0, 10);
  console.log(`  ${d}  ${r.transaction_type.padEnd(12)} ${(r.netsuite_tran_id ?? '').padEnd(10)} ${(r.customer_name ?? '').substring(0, 30).padEnd(30)} tax=$${Number(r.tax_total).toFixed(2)}`);
}

console.log('\n═'.repeat(70));
console.log('CONCLUSION');
console.log('═'.repeat(70));
