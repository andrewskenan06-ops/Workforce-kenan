// Probe to reproduce NetSuite's Sales Tax Liability report numbers for
// April 2026 ($718,448.89 total sales, $56,780.07 tax collected).
//
// Tests four hypotheses for what aggregation NetSuite's native report uses:
//   H1: transaction-level total - taxtotal (foreigntotal-based)
//   H2: line-level netamount + shippingcost split
//   H3: line-level netamount but excluding zero-tax-rate lines from "Total Sales"
//   H4: line-level netamount but per tax-agency (taxitem) bucket

import crypto from 'node:crypto';
import fs from 'node:fs';

// Lightweight .env.local loader (avoid dotenv dep)
const envText = fs.readFileSync('.env.local', 'utf8');
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
}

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

async function suiteql(q, { limit = 50, offset = 0 } = {}) {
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
  if (!res.ok) return { ok: false, status: res.status, error: text.substring(0, 600) };
  try { return { ok: true, data: JSON.parse(text) }; }
  catch { return { ok: false, status: res.status, error: 'non-JSON: ' + text.substring(0, 200) }; }
}

function h(title) { console.log('\n' + '═'.repeat(70) + '\n' + title + '\n' + '═'.repeat(70)); }

const TARGET_SALES = 718448.89;
const TARGET_TAX = 56780.07;
console.log(`Target: NetSuite Sales Tax Liability report, April 2026`);
console.log(`  Total Sales: $${TARGET_SALES.toFixed(2)}`);
console.log(`  Tax Collected: $${TARGET_TAX.toFixed(2)}`);

// ─────────────────────────────────────────────────────────────────────
h('H1: probe Transaction fields available');
{
  const r = await suiteql(`SELECT * FROM Transaction WHERE id = 1741823`, { limit: 1 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else if (r.data.items.length > 0) {
    const cols = Object.keys(r.data.items[0]).filter(k => k !== 'links').sort();
    console.log(`${cols.length} columns. Tax-relevant ones:`);
    for (const c of cols) {
      if (/tax|total|foreign|gross|net/i.test(c)) {
        console.log(`  ${c.padEnd(35)} = ${String(r.data.items[0][c]).substring(0, 60)}`);
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────
h('H2: Probe TransactionLine fields for tax-base candidates');
{
  const r = await suiteql(`SELECT * FROM TransactionLine WHERE transaction = 1741823`, { limit: 3 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else if (r.data.items.length > 0) {
    const cols = Object.keys(r.data.items[0]).filter(k => k !== 'links').sort();
    console.log(`Tax-relevant TransactionLine fields:`);
    for (const c of cols) {
      if (/tax|base|exempt|gross/i.test(c)) {
        for (const it of r.data.items) {
          console.log(`  ${c.padEnd(30)} = ${String(it[c] ?? '').substring(0, 50)}`);
        }
        console.log('  ---');
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────
h('H3: line-level item lines only (exclude shipping subline)');
{
  const r = await suiteql(`
    SELECT
      SUM(CASE WHEN tl.itemtype NOT IN ('ShipItem','Discount') THEN tl.netamount ELSE 0 END) AS items_only_net,
      SUM(CASE WHEN tl.itemtype = 'ShipItem' THEN tl.netamount ELSE 0 END) AS ship_net,
      SUM(CASE WHEN tl.itemtype = 'Discount' THEN tl.netamount ELSE 0 END) AS disc_net,
      SUM(tl.taxamount) AS total_tax
    FROM TransactionLine tl
    JOIN Transaction t ON t.id = tl.transaction
    WHERE t.type IN ('CustInvc', 'CashSale')
      AND t.trandate BETWEEN TO_DATE('2026-04-01','YYYY-MM-DD') AND TO_DATE('2026-04-30','YYYY-MM-DD')
      AND t.posting = 'T'
      AND t.voided = 'F'
      AND tl.mainline = 'F'
      AND tl.taxline = 'F'
  `);
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    const row = r.data.items[0];
    console.log(JSON.stringify(row, null, 2));
  }
}

// ─────────────────────────────────────────────────────────────────────
h('H4: TaxItem (jurisdiction summary) record');
{
  const r = await suiteql(`SELECT * FROM SalesTaxItem WHERE isInactive = 'F'`, { limit: 1 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else if (r.data.items.length > 0) {
    const cols = Object.keys(r.data.items[0]).filter(k => k !== 'links').sort();
    console.log(`SalesTaxItem fields: ${cols.join(', ')}`);
  }
}

// ─────────────────────────────────────────────────────────────────────
h('H5: Group by line-level taxcode\'s parent (tax agency)');
{
  // The Sales Tax Liability "By Tax Agency" report groups taxcode by its
  // parent (the agency). Check the tax-code hierarchy.
  const r = await suiteql(`
    SELECT BUILTIN.DF(parent) AS parent_name, name, COUNT(*) AS cnt
    FROM SalesTaxItem
    WHERE isInactive = 'F' AND state = 'GA'
    GROUP BY BUILTIN.DF(parent), name
    ORDER BY parent_name, name
  `, { limit: 100 });
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else {
    console.log(`Returned ${r.data.items.length} tax codes`);
    let cur = '';
    for (const t of r.data.items.slice(0, 20)) {
      if (t.parent_name !== cur) { cur = t.parent_name; console.log(`\n  PARENT: ${cur}`); }
      console.log(`    - ${t.name}`);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────
h('H6: Match NetSuite report exactly — try shipping handled separately');
{
  // NetSuite's report likely uses item-line netamount for "Total Sales" but
  // shipping comes from Transaction.shippingcost (NOT the CLS item line).
  // Test: items_only (excluding the CLS shipping pseudo-item) + shippingcost.
  const r = await suiteql(`
    SELECT
      SUM(t.shippingcost) AS sum_shippingcost,
      SUM(t.foreigntotal) AS sum_foreigntotal,
      SUM(t.foreigntotal - COALESCE(t.shippingcost, 0)) AS sum_total_minus_ship
    FROM Transaction t
    WHERE t.type IN ('CustInvc', 'CashSale')
      AND t.trandate BETWEEN TO_DATE('2026-04-01','YYYY-MM-DD') AND TO_DATE('2026-04-30','YYYY-MM-DD')
      AND t.posting = 'T'
      AND t.voided = 'F'
  `);
  if (!r.ok) console.log(`FAILED: ${r.error}`);
  else console.log(JSON.stringify(r.data.items[0], null, 2));
}

console.log('\n' + '═'.repeat(70));
console.log('DONE');
console.log('═'.repeat(70));
