// Round 2 probes: nail down TransactionLine structure, find the tax-item master
// record name, and reproduce the $52,505 March 2026 total from the NetSuite
// screenshot so we know the extractor query is correct.

import crypto from 'node:crypto';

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

async function suiteql(q, { limit = 5, offset = 0 } = {}) {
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
  if (!res.ok) return { ok: false, status: res.status, error: text.substring(0, 500) };
  try { return { ok: true, data: JSON.parse(text) }; }
  catch { return { ok: false, status: res.status, error: 'non-JSON: ' + text.substring(0, 200) }; }
}

function h(title) { console.log('\n' + '═'.repeat(70) + '\n' + title + '\n' + '═'.repeat(70)); }
function printCols(items) {
  if (!items || items.length === 0) { console.log('(no rows)'); return; }
  const cols = Object.keys(items[0]).filter((k) => k !== 'links');
  console.log(`${cols.length} columns: ${cols.join(', ')}`);
  const r = items[0];
  for (const c of cols) {
    const v = r[c];
    if (v != null && String(v).trim() !== '') {
      console.log(`  ${c.padEnd(28)} = ${String(v).substring(0, 80)}`);
    }
  }
}

// ────────────────────────────────────────────────────────────────────

h('P1: TransactionLine single row (use a known invoice id = 1723899)');
{
  const r = await suiteql(`
    SELECT *
    FROM TransactionLine
    WHERE transaction = 1723899
    ORDER BY linesequencenumber
  `, { limit: 3 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    console.log(`Returned ${r.data.items.length} line rows`);
    if (r.data.items.length > 0) printCols([r.data.items[0]]);
    console.log('\nAll lines summary:');
    for (const l of r.data.items) {
      console.log(`  linesequence=${l.linesequencenumber} mainline=${l.mainline} taxline=${l.taxline} netamount=${l.netamount} taxamount=${l.taxamount} taxcode=${l.taxcode} item=${l.item}`);
    }
  }
}

h('P2: All transaction types active in March 2026');
{
  const r = await suiteql(`
    SELECT type, COUNT(*) AS cnt, SUM(foreigntotal) AS total
    FROM Transaction
    WHERE trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD') AND TO_DATE('2026-03-31','YYYY-MM-DD')
      AND posting = 'T'
    GROUP BY type
    ORDER BY cnt DESC
  `, { limit: 20 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    for (const t of r.data.items) console.log(`  ${t.type.padEnd(12)} count=${String(t.cnt).padStart(6)}  total=${t.total}`);
  }
}

h('P3: SalesTaxItem master (corrected record name)');
{
  const r = await suiteql(`SELECT * FROM SalesTaxItem WHERE isInactive = 'F'`, { limit: 3 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    console.log(`Returned ${r.data.items.length} tax items`);
    printCols(r.data.items);
  }
}

h('P4: March 2026 — invoice+cashsale+credit, excluding tax lines, line-level');
{
  const r = await suiteql(`
    SELECT
      COUNT(DISTINCT tl.transaction) AS tran_count,
      SUM(CASE WHEN tl.taxline = 'T' THEN 0 ELSE tl.netamount END) AS net_ex_tax,
      SUM(tl.taxamount) AS tax_amt,
      SUM(CASE WHEN tl.taxline = 'T' THEN tl.netamount ELSE 0 END) AS tax_as_line
    FROM TransactionLine tl
    JOIN Transaction t ON t.id = tl.transaction
    WHERE t.type IN ('CustInvc', 'CashSale', 'CustCred', 'CashRefund')
      AND t.trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD') AND TO_DATE('2026-03-31','YYYY-MM-DD')
      AND t.posting = 'T'
      AND tl.mainline = 'F'
  `);
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else console.log(JSON.stringify(r.data.items[0], null, 2));
}

h('P5: Tax per tax-code for March 2026 (should reproduce the screenshot columns)');
{
  const r = await suiteql(`
    SELECT
      BUILTIN.DF(tl.taxcode) AS tax_code_name,
      COUNT(DISTINCT tl.transaction) AS tran_count,
      SUM(CASE WHEN tl.taxline = 'F' THEN tl.netamount ELSE 0 END) AS total_sales,
      SUM(CASE WHEN tl.taxline = 'F' AND tl.taxrate1 = 0 THEN tl.netamount ELSE 0 END) AS non_taxable_sales,
      SUM(CASE WHEN tl.taxline = 'F' AND tl.taxrate1 > 0 THEN tl.netamount ELSE 0 END) AS taxable_sales,
      SUM(tl.taxamount) AS tax_collected
    FROM TransactionLine tl
    JOIN Transaction t ON t.id = tl.transaction
    WHERE t.type IN ('CustInvc', 'CashSale', 'CustCred', 'CashRefund')
      AND t.trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD') AND TO_DATE('2026-03-31','YYYY-MM-DD')
      AND t.posting = 'T'
      AND tl.mainline = 'F'
      AND tl.taxcode IS NOT NULL
    GROUP BY BUILTIN.DF(tl.taxcode)
    ORDER BY tax_collected DESC NULLS LAST
  `, { limit: 50 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    console.log(`Returned ${r.data.items.length} tax-code rows`);
    console.log('TAX CODE                         TRAN  TOTAL SALES     NON-TAXABLE     TAXABLE         COLLECTED');
    console.log('─'.repeat(110));
    let totalCollected = 0;
    for (const row of r.data.items) {
      totalCollected += Number(row.tax_collected) || 0;
      console.log(`${(row.tax_code_name ?? '').toString().padEnd(30)}  ${String(row.tran_count ?? '').padStart(5)}  $${Number(row.total_sales ?? 0).toFixed(2).padStart(12)}  $${Number(row.non_taxable_sales ?? 0).toFixed(2).padStart(12)}  $${Number(row.taxable_sales ?? 0).toFixed(2).padStart(12)}  $${Number(row.tax_collected ?? 0).toFixed(2).padStart(12)}`);
    }
    console.log('─'.repeat(110));
    console.log(`TOTAL TAX COLLECTED: $${totalCollected.toFixed(2)}   (screenshot showed $52,505.99)`);
  }
}

h('DONE');
