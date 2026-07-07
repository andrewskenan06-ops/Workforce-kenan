// Probe NetSuite to figure out which tax framework + column names this
// account uses. Run once, inspect output, THEN we write the real extractor.
//
// Usage: node --env-file=.env.local tools/netsuite/probe-tax-schema.mjs
//
// Expects these env vars (already used by the existing NetSuite client):
//   NETSUITE_ACCOUNT_ID, NETSUITE_CONSUMER_KEY, NETSUITE_CONSUMER_SECRET,
//   NETSUITE_TOKEN_ID, NETSUITE_TOKEN_SECRET

import crypto from 'node:crypto';

const cfg = {
  accountId:      process.env.NETSUITE_ACCOUNT_ID,
  consumerKey:    process.env.NETSUITE_CONSUMER_KEY,
  consumerSecret: process.env.NETSUITE_CONSUMER_SECRET,
  tokenId:        process.env.NETSUITE_TOKEN_ID,
  tokenSecret:    process.env.NETSUITE_TOKEN_SECRET,
};

for (const [k, v] of Object.entries(cfg)) {
  if (!v) {
    console.error(`Missing env var: NETSUITE_${k.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase()}`);
    process.exit(1);
  }
}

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

function printHeader(title) {
  console.log('\n' + '═'.repeat(70));
  console.log(title);
  console.log('═'.repeat(70));
}

function printColumns(items) {
  if (!items || items.length === 0) { console.log('(no rows)'); return; }
  const cols = Object.keys(items[0]).filter((k) => k !== 'links');
  console.log(`${cols.length} columns: ${cols.join(', ')}`);
  console.log('Sample row:');
  const r = items[0];
  for (const c of cols) {
    const v = r[c];
    if (v != null && String(v).trim() !== '') {
      console.log(`  ${c.padEnd(32)} = ${String(v).substring(0, 80)}`);
    }
  }
}

// ────────────────────────────────────────────────────────────────────
// Probes
// ────────────────────────────────────────────────────────────────────

printHeader('PROBE 1: Transaction table columns (a recent invoice)');
{
  const r = await suiteql(`
    SELECT *
    FROM Transaction
    WHERE type = 'CustInvc'
    ORDER BY tranDate DESC
  `, { limit: 1 });
  if (!r.ok) console.log(`FAILED: ${r.status} ${r.error}`);
  else printColumns(r.data?.items);
}

printHeader('PROBE 2: TransactionLine table columns');
{
  const r = await suiteql(`
    SELECT *
    FROM TransactionLine
    WHERE transaction IN (SELECT id FROM Transaction WHERE type = 'CustInvc' ORDER BY tranDate DESC)
      AND mainline = 'F'
  `, { limit: 1 });
  if (!r.ok) console.log(`FAILED: ${r.status} ${r.error}`);
  else printColumns(r.data?.items);
}

printHeader('PROBE 3: SuiteTax framework — does TransactionLineTaxDetails exist?');
{
  const r = await suiteql(`SELECT * FROM TransactionLineTaxDetails`, { limit: 1 });
  if (!r.ok) console.log(`NOT SuiteTax (table missing): ${r.error.substring(0, 200)}`);
  else {
    console.log('✓ SuiteTax framework detected');
    printColumns(r.data?.items);
  }
}

printHeader('PROBE 4: TaxItem master — your tax items (GA_COBB, GA_FULTON, etc.)');
{
  const r = await suiteql(`SELECT * FROM TaxItem WHERE isInactive = 'F' ORDER BY itemId`, { limit: 5 });
  if (!r.ok) console.log(`FAILED: ${r.status} ${r.error}`);
  else printColumns(r.data?.items);
}

printHeader('PROBE 5: TaxType master (state/local groupings)');
{
  const r = await suiteql(`SELECT * FROM TaxType`, { limit: 5 });
  if (!r.ok) console.log(`FAILED: ${r.status} ${r.error}`);
  else printColumns(r.data?.items);
}

printHeader('PROBE 6: Sample invoice header + key tax fields for March 2026');
{
  const r = await suiteql(`
    SELECT
      t.id,
      t.tranid,
      t.trandate,
      BUILTIN.DF(t.entity) AS customer_name,
      t.foreigntotal,
      t.foreignamountunpaid
    FROM Transaction t
    WHERE t.type = 'CustInvc'
      AND t.trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD') AND TO_DATE('2026-03-31','YYYY-MM-DD')
    ORDER BY t.trandate DESC
  `, { limit: 3 });
  if (!r.ok) console.log(`FAILED: ${r.status} ${r.error}`);
  else { printColumns(r.data?.items); console.log(`Total March invoices returned (of first 3): ${r.data?.items?.length ?? 0}`); }
}

printHeader('PROBE 7: March 2026 tax roll-up (Legacy Tax fields on TransactionLine)');
{
  const r = await suiteql(`
    SELECT
      COUNT(DISTINCT tl.transaction) AS invoice_count,
      SUM(tl.netamount) AS total_net,
      SUM(tl.taxamount) AS total_tax
    FROM TransactionLine tl
    JOIN Transaction t ON t.id = tl.transaction
    WHERE t.type = 'CustInvc'
      AND t.trandate BETWEEN TO_DATE('2026-03-01','YYYY-MM-DD') AND TO_DATE('2026-03-31','YYYY-MM-DD')
      AND tl.mainline = 'F'
  `);
  if (!r.ok) console.log(`FAILED (legacy fields may not exist): ${r.status} ${r.error?.substring(0, 300)}`);
  else console.log(JSON.stringify(r.data?.items?.[0], null, 2));
}

printHeader('DONE');
console.log('Paste this output back to Claude to calibrate the real extractor query.');
