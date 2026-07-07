// SuiteQL client — hits NetSuite's native SuiteQL REST endpoint.
//
// Separate from the RESTlet-based client in netsuite-client.ts because it
// uses a different URL and a different request shape. Same OAuth1 credentials.
//
// Endpoint: POST https://{ACCOUNT_ID}.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql
// Auth:     OAuth 1.0a HMAC-SHA256 (same token as RESTlet)
// Body:     { "q": "SELECT ..." }
// Paging:   query param ?limit=1000&offset=0 — SuiteQL caps at 1000 rows/request.
//           Response has `hasMore: boolean` + `links.next.href`. We auto-paginate.
//
// Required NetSuite permissions on the integration role:
//   - REST Web Services (TransactionBundleInstalledByAccount)
//   - Log in using Access Tokens
//   - Read permissions on the entities being queried (Transactions, etc.)

import crypto from 'crypto';

const CONFIG = {
  accountId: process.env.NETSUITE_ACCOUNT_ID ?? '',
  consumerKey: process.env.NETSUITE_CONSUMER_KEY ?? '',
  consumerSecret: process.env.NETSUITE_CONSUMER_SECRET ?? '',
  tokenId: process.env.NETSUITE_TOKEN_ID ?? '',
  tokenSecret: process.env.NETSUITE_TOKEN_SECRET ?? '',
};

function assertConfig() {
  const missing = Object.entries(CONFIG)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    throw new Error(
      `NetSuite SuiteQL: missing env vars → ${missing.map((k) => 'NETSUITE_' + k.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase().replace('NETSUITE__', 'NETSUITE_')).join(', ')}. ` +
      `Add them to .env.local (pull from Vercel: npx vercel env pull .env.local).`
    );
  }
}

function suiteqlUrl(): string {
  // NetSuite uses account IDs with underscores converted to hyphens in the host
  // (e.g. "4523104_SB1" → "4523104-sb1.suitetalk.api.netsuite.com").
  const host = CONFIG.accountId.toLowerCase().replace(/_/g, '-');
  return `https://${host}.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql`;
}

function oauthHeader(method: string, fullUrl: string): string {
  const urlObj = new URL(fullUrl);
  const baseUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}`;

  const queryParams: Record<string, string> = {};
  urlObj.searchParams.forEach((v, k) => { queryParams[k] = v; });

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: CONFIG.consumerKey,
    oauth_token: CONFIG.tokenId,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_version: '1.0',
  };

  const allParams = { ...queryParams, ...oauthParams };
  const sortedParamString = Object.keys(allParams)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(allParams[k])}`)
    .join('&');

  const signatureBase = [
    method.toUpperCase(),
    encodeURIComponent(baseUrl),
    encodeURIComponent(sortedParamString),
  ].join('&');

  const signingKey = `${encodeURIComponent(CONFIG.consumerSecret)}&${encodeURIComponent(CONFIG.tokenSecret)}`;
  const signature = crypto.createHmac('sha256', signingKey).update(signatureBase).digest('base64');

  oauthParams.oauth_signature = signature;

  const headerParams = Object.keys(oauthParams)
    .map((k) => `${k}="${encodeURIComponent(oauthParams[k])}"`)
    .join(', ');

  return `OAuth realm="${CONFIG.accountId}", ${headerParams}`;
}

export interface SuiteQLResponse<T> {
  links: Array<{ rel: string; href: string }>;
  count: number;
  hasMore: boolean;
  items: T[];
  offset: number;
  totalResults: number;
}

/**
 * Run a SuiteQL query against NetSuite. Returns one page (up to `limit` rows).
 * Use `runSuiteQLAll` for automatic pagination.
 */
export async function runSuiteQL<T = Record<string, unknown>>(
  query: string,
  options: { limit?: number; offset?: number } = {}
): Promise<SuiteQLResponse<T>> {
  assertConfig();

  const limit = Math.min(options.limit ?? 1000, 1000);
  const offset = options.offset ?? 0;
  const fullUrl = `${suiteqlUrl()}?limit=${limit}&offset=${offset}`;

  const res = await fetch(fullUrl, {
    method: 'POST',
    headers: {
      Authorization: oauthHeader('POST', fullUrl),
      'Content-Type': 'application/json',
      Prefer: 'transient',   // required by NetSuite for SuiteQL
    },
    body: JSON.stringify({ q: query }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`SuiteQL ${res.status}: ${text.substring(0, 1000)}`);
  }

  let parsed: SuiteQLResponse<T>;
  try {
    parsed = JSON.parse(text) as SuiteQLResponse<T>;
  } catch {
    throw new Error(`SuiteQL returned non-JSON: ${text.substring(0, 500)}`);
  }
  return parsed;
}

/**
 * Run a SuiteQL query and auto-paginate through all pages. Returns the full
 * result set. Safety cap: 50 pages (50k rows) unless `maxPages` overridden.
 */
export async function runSuiteQLAll<T = Record<string, unknown>>(
  query: string,
  options: { pageSize?: number; maxPages?: number } = {}
): Promise<T[]> {
  const pageSize = Math.min(options.pageSize ?? 1000, 1000);
  const maxPages = options.maxPages ?? 50;

  const all: T[] = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const resp = await runSuiteQL<T>(query, { limit: pageSize, offset });
    all.push(...resp.items);
    if (!resp.hasMore) return all;
    offset += pageSize;
  }
  console.warn(`runSuiteQLAll: hit maxPages=${maxPages} (${all.length} rows). Query may have more — raise maxPages to continue.`);
  return all;
}
