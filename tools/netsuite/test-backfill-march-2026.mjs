// End-to-end test: run the NetSuite tax backfill for March 2026 and
// reconcile the total against the $52,505.99 from the NetSuite report
// screenshot.
//
// Usage: node --env-file=.env.local tools/netsuite/test-backfill-march-2026.mjs

import { neon } from '@neondatabase/serverless';
import crypto from 'node:crypto';

const sql = neon(process.env.DATABASE_URL);

const cfg = {
  accountId:      process.env.NETSUITE_ACCOUNT_ID,
  consumerKey:    process.env.NETSUITE_CONSUMER_KEY,
  consumerSecret: process.env.NETSUITE_CONSUMER_SECRET,
  tokenId:        process.env.NETSUITE_TOKEN_ID,
  tokenSecret:    process.env.NETSUITE_TOKEN_SECRET,
};

const host = cfg.accountId.toLowerCase().replace(/_/g, '-');
const baseUrl = `https://${host}.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql`;

function oauthHeader(method, fullUrl) {
  const u = new URL(fullUrl);
  const base = `${u.protocol}//${u.host}${u.pathname}`;
  const qp = {};
  u.searchParams.forEach((v, k) => { qp[k] = v; });
  const op = {
    oauth_consumer_key: cfg.consumerKey,
    oauth_token: cfg.tokenId,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_version: '1.0',
  };
  const all = { ...qp, ...op };
  const sorted = Object.keys(all).sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(all[k])}`).join('&');
  const sigBase = [method.toUpperCase(), encodeURIComponent(base), encodeURIComponent(sorted)].join('&');
  const signingKey = `${encodeURIComponent(cfg.consumerSecret)}&${encodeURIComponent(cfg.tokenSecret)}`;
  op.oauth_signature = crypto.createHmac('sha256', signingKey).update(sigBase).digest('base64');
  const hp = Object.keys(op).map((k) => `${k}="${encodeURIComponent(op[k])}"`).join(', ');
  return `OAuth realm="${cfg.accountId}", ${hp}`;
}

async function suiteql(q, { limit = 1000, offset = 0 } = {}) {
  const url = `${baseUrl}?limit=${limit}&offset=${offset}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: oauthHeader('POST', url),
      'Content-Type': 'application/json',
      Prefer: 'transient',
    },
    body: JSON.stringify({ q }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`SuiteQL ${res.status}: ${text.substring(0, 500)}`);
  return JSON.parse(text);
}

async function suiteqlAll(q) {
  const all = [];
  let offset = 0;
  for (let page = 0; page < 50; page++) {
    const r = await suiteql(q, { limit: 1000, offset });
    all.push(...r.items);
    process.stdout.write(`  page ${page + 1}: +${r.items.length} rows (total ${all.length})\r`);
    if (!r.hasMore) break;
    offset += 1000;
  }
  console.log();
  return all;
}

const num = (v) => v == null || v === '' ? 0 : Number(v);
function normalizeDate(d) {
  if (!d) return null;
  const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return d;
  const [, mo, da, yr] = m;
  return `${yr}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`;
}

// ────────────────────────────────────────────────────────────────────

console.log('1. Finding tenant (Cummin Landscape Supply)...');
const tenants = await sql`SELECT id, name, slug FROM tenants WHERE status = 'active' LIMIT 5`;
console.log('   Active tenants:');
for (const t of tenants) console.log(`     ${t.id}  ${t.name} (${t.slug})`);

const cummin = tenants.find((t) =>
  t.name?.toLowerCase().includes('cummin') ||
  t.slug?.toLowerCase().includes('cummin')
) ?? tenants[0];
if (!cummin) {
  console.error('No active tenant found!');
  process.exit(1);
}
console.log(`   Using: ${cummin.name} (${cummin.id})\n`);

console.log('2. Opening backfill run record...');
const runRows = await sql`
  INSERT INTO historical_sales_tax_runs (tenant_id, period_start, period_end, status, triggered_by)
  VALUES (${cummin.id}, '2026-03-01'::date, '2026-03-31'::date, 'running', 'test-script')
  RETURNING id
`;
const runId = runRows[0].id;
console.log(`   run_id = ${runId}\n`);

console.log('3. Pulling March 2026 line-level data from NetSuite...');
const t0 = Date.now();
const query = `
  SELECT
    tl.transaction                              AS transaction_id,
    tl.uniquekey                                AS uniquekey,
    tl.linesequencenumber                       AS linesequencenumber,
    t.tranid                                    AS tranid,
    t.transactionnumber                         AS tran_number,
    t.type                                      AS tran_type,
    t.trandate                                  AS tran_date,
    t.voided                                    AS voided,
    t.entity                                    AS customer_id,
    BUILTIN.DF(t.entity)                        AS customer_name,
    tl.item                                     AS item_id,
    BUILTIN.DF(tl.item)                         AS item_name,
    tl.taxcode                                  AS taxcode_id,
    BUILTIN.DF(tl.taxcode)                      AS tax_code_name,
    tl.quantity                                 AS qty,
    tl.netamount                                AS netamount,
    tl.foreignamount                            AS grossamt,
    tl.taxrate1                                 AS taxrate1,
    tl.taxamount                                AS taxamount,
    tl.taxline                                  AS taxline,
    tl.mainline                                 AS mainline,
    t.nexus                                     AS nexus
  FROM TransactionLine tl
  JOIN Transaction t ON t.id = tl.transaction
  WHERE t.type IN ('CustInvc', 'CashSale', 'CustCred', 'CashRefund')
    AND t.trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD')
                       AND TO_DATE('2026-03-31','YYYY-MM-DD')
    AND t.posting = 'T'
    AND tl.mainline = 'F'
`;
const rawRows = await suiteqlAll(query);
console.log(`   Fetched ${rawRows.length} rows in ${((Date.now() - t0)/1000).toFixed(1)}s\n`);

console.log('4. Upserting into historical_sales_tax_lines...');
let upserted = 0;
let skipped = 0;
let taxCollected = 0;
let taxableSales = 0;

for (let i = 0; i < rawRows.length; i++) {
  const r = rawRows[i];
  if (!r.uniquekey) { skipped++; continue; }

  const isTaxline = r.taxline === 'T';
  const rawNet = num(r.netamount);
  const netAmount = isTaxline ? rawNet : -rawNet;
  const taxAmount = num(r.taxamount);   // already positive on item lines

  if (!isTaxline) {
    if (taxAmount > 0) taxableSales += netAmount;
    taxCollected += taxAmount;
  }

  await sql`
    INSERT INTO historical_sales_tax_lines (
      tenant_id, netsuite_transaction_id, netsuite_uniquekey, netsuite_linesequence,
      netsuite_tran_id, netsuite_tran_number, transaction_type, invoice_date,
      voided, netsuite_customer_id, customer_name, netsuite_item_id, item_name,
      netsuite_taxcode_id, tax_code_name,
      qty, gross_amount, net_amount, tax_rate, tax_amount,
      is_taxline, mainline, netsuite_nexus_id, raw_row
    ) VALUES (
      ${cummin.id},
      ${Number(r.transaction_id)},
      ${Number(r.uniquekey)},
      ${r.linesequencenumber ? Number(r.linesequencenumber) : null},
      ${r.tranid},
      ${r.tran_number},
      ${r.tran_type},
      ${normalizeDate(r.tran_date)},
      ${r.voided === 'T'},
      ${r.customer_id ? Number(r.customer_id) : null},
      ${r.customer_name},
      ${r.item_id ? Number(r.item_id) : null},
      ${r.item_name},
      ${r.taxcode_id ? Number(r.taxcode_id) : null},
      ${r.tax_code_name},
      ${num(r.qty)},
      ${-num(r.grossamt)},
      ${netAmount},
      ${num(r.taxrate1) / 100},
      ${taxAmount},
      ${isTaxline},
      ${r.mainline === 'T'},
      ${r.nexus ? Number(r.nexus) : null},
      ${JSON.stringify(r)}::jsonb
    )
    ON CONFLICT (tenant_id, netsuite_uniquekey) DO UPDATE SET
      invoice_date  = EXCLUDED.invoice_date,
      voided        = EXCLUDED.voided,
      net_amount    = EXCLUDED.net_amount,
      tax_amount    = EXCLUDED.tax_amount,
      tax_rate      = EXCLUDED.tax_rate,
      tax_code_name = EXCLUDED.tax_code_name,
      raw_row       = EXCLUDED.raw_row,
      synced_at     = NOW()
  `;
  upserted++;
  if ((i + 1) % 200 === 0) process.stdout.write(`  upserted ${i + 1}/${rawRows.length}\r`);
}
console.log(`   upserted ${upserted}, skipped ${skipped}\n`);

await sql`
  UPDATE historical_sales_tax_runs
  SET status = 'complete', rows_fetched = ${rawRows.length}, rows_upserted = ${upserted},
      rows_skipped = ${skipped}, total_tax_collected = ${taxCollected},
      total_taxable_sales = ${taxableSales}, completed_at = NOW()
  WHERE id = ${runId}
`;

console.log('5. Reconciliation (vs screenshot $52,505.99):');
console.log(`   Tax collected (this script, in-memory):  $${taxCollected.toFixed(2)}`);
console.log(`   Taxable sales (this script, in-memory):  $${taxableSales.toFixed(2)}`);

// Requery the DB to sanity-check what landed
const dbRoll = await sql`
  SELECT
    COUNT(*)::int AS row_count,
    COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
    SUM(net_amount)::float8 AS total_sales,
    SUM(CASE WHEN tax_rate > 0 THEN net_amount ELSE 0 END)::float8 AS taxable_sales,
    SUM(tax_amount)::float8 AS tax_collected
  FROM historical_sales_tax_lines
  WHERE tenant_id = ${cummin.id}
    AND invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND voided = false AND is_taxline = false
`;
console.log('\n6. Reconciliation (from DB post-insert):');
console.log(`   rows=${dbRoll[0].row_count}  trans=${dbRoll[0].tran_count}`);
console.log(`   total_sales  = $${Number(dbRoll[0].total_sales).toFixed(2)}`);
console.log(`   taxable_sales = $${Number(dbRoll[0].taxable_sales).toFixed(2)}`);
console.log(`   tax_collected = $${Number(dbRoll[0].tax_collected).toFixed(2)}`);
console.log(`   screenshot    = $52,505.99`);
const delta = Math.abs(Number(dbRoll[0].tax_collected) - 52505.99);
console.log(`   delta         = $${delta.toFixed(2)} (${(delta / 52505.99 * 100).toFixed(2)}%)`);

console.log('\n7. Top jurisdictions:');
const topJur = await sql`
  SELECT tax_code_name,
         COUNT(DISTINCT netsuite_transaction_id)::int AS tran_count,
         SUM(net_amount)::float8 AS total_sales,
         SUM(tax_amount)::float8 AS tax_collected
  FROM historical_sales_tax_lines
  WHERE tenant_id = ${cummin.id}
    AND invoice_date BETWEEN '2026-03-01' AND '2026-03-31'
    AND voided = false AND is_taxline = false
  GROUP BY tax_code_name
  ORDER BY SUM(tax_amount) DESC NULLS LAST
  LIMIT 10
`;
for (const j of topJur) {
  console.log(`   ${(j.tax_code_name ?? '(none)').padEnd(30)}  trans=${String(j.tran_count).padStart(5)}  sales=$${Number(j.total_sales ?? 0).toFixed(2).padStart(12)}  tax=$${Number(j.tax_collected ?? 0).toFixed(2).padStart(10)}`);
}

console.log(`\nDONE. run_id=${runId}, duration=${((Date.now() - t0)/1000).toFixed(1)}s`);
