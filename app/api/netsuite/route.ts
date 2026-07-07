// /api/netsuite — Proxy to NetSuite RESTlet for COA, vendors, standalone bills
// Provides frontend access to NetSuite searches and bill creation
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';
import {
  searchChartOfAccounts,
  searchVendors,
  searchCustomSegmentValues,
  createStandaloneBill,
  type COAAccount,
} from '@/lib/po-verification/netsuite-client';

const sql = neon(process.env.DATABASE_URL!);

// ── Ensure COA cache table ──
async function ensureCOATable() {
  await sql`
    CREATE TABLE IF NOT EXISTS chart_of_accounts (
      id TEXT PRIMARY KEY,
      number TEXT,
      name TEXT NOT NULL,
      display_name TEXT,
      type TEXT NOT NULL,
      type_id TEXT,
      description TEXT,
      synced_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

// ── Ensure vendor cache table ──
// Mirrors NS vendor master so typeahead can search BOTH entityid and
// companyname locally. The deployed RESTlet only filters on entityid,
// which misses vendors whose entityid is a code (e.g. "GPC1234") and
// the user typed the company name. Local cache solves it the same way
// COA does — search Postgres, not NS.
async function ensureVendorsTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS netsuite_vendors_cache (
      id TEXT PRIMARY KEY,
      entityid TEXT,
      company_name TEXT,
      email TEXT,
      synced_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

// Pull every vendor from NS into the cache. The RESTlet caps at 200
// per call and only supports an `entityid contains` filter, so we
// sweep across a-z and 0-9 prefixes plus an unfiltered call to get
// comprehensive coverage, then dedupe by internalid. Calls run in
// parallel batches so the first-search latency stays bounded.
async function syncVendorsFromNS() {
  await ensureVendorsTable();
  const seen = new Map<string, { id: string; name: string; company_name: string; email: string }>();

  const prefixes = ['', ...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')];
  const batchSize = 8;
  for (let i = 0; i < prefixes.length; i += batchSize) {
    const batch = prefixes.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(p => searchVendors({ search_text: p }).catch(() => null))
    );
    for (const r of results) {
      if (r && r.success && Array.isArray(r.vendors)) {
        for (const v of r.vendors) {
          if (v.id && !seen.has(v.id)) seen.set(v.id, v);
        }
      }
    }
  }

  for (const v of seen.values()) {
    await sql`
      INSERT INTO netsuite_vendors_cache (id, entityid, company_name, email, synced_at)
      VALUES (${v.id}, ${v.name || ''}, ${v.company_name || ''}, ${v.email || ''}, NOW())
      ON CONFLICT (id) DO UPDATE SET
        entityid = EXCLUDED.entityid,
        company_name = EXCLUDED.company_name,
        email = EXCLUDED.email,
        synced_at = NOW()
    `;
  }
  return seen.size;
}

// ── GET: Search COA, vendors, or sync COA ──
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || '';

  try {
    switch (action) {
      // Search COA from local cache (fast). `type` accepts comma-
      // separated values (e.g. "bank,credit card") so a single call
      // can pull every account a bank-rec write-back might target.
      //
      // NetSuite's display text for type can be "Bank", "Credit Card"
      // (with a space), "Accounts Payable", etc. — matching is done
      // against both the display `type` column AND the internal
      // `type_id` column, with common CC aliases auto-expanded, so
      // callers don't have to know the exact casing NS uses.
      case 'coa': {
        await ensureCOATable();
        const search = searchParams.get('search') || '';
        const typeRaw = searchParams.get('type') || '';
        const requested = typeRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

        // Expand aliases — if user asked for "creditcard", also match
        // "credit card" and NS's internal code "CredCard". `liability`
        // is a shortcut that covers both current and long-term liab
        // (used for loan paydowns on Check: the debit side is the
        // liability account, not an expense).
        const aliases: Record<string, string[]> = {
          'creditcard': ['credit card', 'credcard'],
          'credit card': ['creditcard', 'credcard'],
          'bank': ['bank'],
          'accounts payable': ['ap', 'accts payable', 'accountspayable', 'acctpay'],
          'accounts receivable': ['ar', 'accts receivable', 'accountsreceivable', 'acctrec'],
          'liability': ['other current liability', 'othcurrliab', 'long term liability', 'longtermliab'],
          'fixedasset': ['fixed asset'],
          'fixed asset': ['fixedasset'],
          'othexpense': ['other expense'],
          'other expense': ['othexpense'],
        };
        const expanded = new Set<string>();
        for (const t of requested) {
          expanded.add(t);
          for (const extra of aliases[t] || []) expanded.add(extra);
        }
        const types = Array.from(expanded);

        let rows;
        if (search && types.length) {
          rows = await sql`
            SELECT * FROM chart_of_accounts
            WHERE (LOWER(name) LIKE ${'%' + search.toLowerCase() + '%'} OR number LIKE ${'%' + search + '%'})
              AND (LOWER(type) = ANY(${types}) OR LOWER(type_id) = ANY(${types}))
            ORDER BY number ASC LIMIT 100
          `;
        } else if (search) {
          rows = await sql`
            SELECT * FROM chart_of_accounts
            WHERE LOWER(name) LIKE ${'%' + search.toLowerCase() + '%'} OR number LIKE ${'%' + search + '%'}
            ORDER BY number ASC LIMIT 100
          `;
        } else if (types.length) {
          rows = await sql`
            SELECT * FROM chart_of_accounts
            WHERE LOWER(type) = ANY(${types}) OR LOWER(type_id) = ANY(${types})
            ORDER BY number ASC LIMIT 200
          `;
        } else {
          rows = await sql`SELECT * FROM chart_of_accounts ORDER BY number ASC LIMIT 300`;
        }

        return NextResponse.json({
          success: true, action: 'coa', accounts: rows, count: rows.length,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // Sync COA from NetSuite → local cache
      case 'sync-coa': {
        await ensureCOATable();
        const result = await searchChartOfAccounts();
        if (!result.success) {
          return NextResponse.json({ success: false, error: result.error }, { status: 500 });
        }

        // Upsert all accounts
        let inserted = 0;
        for (const acc of result.accounts) {
          await sql`
            INSERT INTO chart_of_accounts (id, number, name, display_name, type, type_id, description, synced_at)
            VALUES (${acc.id}, ${acc.number}, ${acc.name}, ${acc.display_name}, ${acc.type}, ${acc.type_id}, ${acc.description}, NOW())
            ON CONFLICT (id) DO UPDATE SET
              number = EXCLUDED.number, name = EXCLUDED.name, display_name = EXCLUDED.display_name,
              type = EXCLUDED.type, type_id = EXCLUDED.type_id, description = EXCLUDED.description,
              synced_at = NOW()
          `;
          inserted++;
        }

        return NextResponse.json({
          success: true, action: 'sync-coa', synced: inserted,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // Search vendors from local cache (same pattern as COA).
      //
      // The deployed RESTlet only filters `entityid contains <search>`,
      // so vendors whose entityid is a code (e.g. "GPC1234") never show
      // up when the user types the company name. Cache mirrors NS once
      // (see syncVendorsFromNS) and we search BOTH entityid and
      // company_name locally. First call auto-syncs if cache is empty.
      case 'vendors': {
        await ensureVendorsTable();
        const searchQ = (searchParams.get('search') || '').trim();

        // Auto-sync on first use so the user doesn't have to think
        // about it. The 36-prefix sweep takes ~30s but only runs once;
        // subsequent typeahead hits are pure local-DB queries.
        const count = await sql`SELECT COUNT(*)::int AS n FROM netsuite_vendors_cache`;
        if ((count[0]?.n ?? 0) === 0) {
          await syncVendorsFromNS();
        }

        let rows: any[];
        if (searchQ) {
          const like = '%' + searchQ.toLowerCase() + '%';
          rows = await sql`
            SELECT id, entityid AS name, company_name, email
            FROM netsuite_vendors_cache
            WHERE LOWER(entityid) LIKE ${like}
               OR LOWER(company_name) LIKE ${like}
               OR LOWER(email) LIKE ${like}
            ORDER BY entityid ASC
            LIMIT 50
          `;
        } else {
          rows = await sql`
            SELECT id, entityid AS name, company_name, email
            FROM netsuite_vendors_cache
            ORDER BY entityid ASC
            LIMIT 50
          `;
        }

        // Cache miss + we have a query → fall back to live NS call.
        // The deployed RESTlet's entityid filter does match vendors
        // whose entityid contains the typed string (e.g. "SBA"), even
        // when those vendors aren't in the alphabetical first-200
        // initial sync. Cache the new rows so the next search is fast.
        let fellBack = false;
        if (rows.length === 0 && searchQ) {
          const live = await searchVendors({ search_text: searchQ });
          if (live.success && Array.isArray(live.vendors)) {
            rows = live.vendors.map((v: any) => ({
              id: v.id,
              name: v.name || '',
              company_name: v.company_name || '',
              email: v.email || '',
            }));
            fellBack = true;
            // Best-effort backfill into cache; don't block the response.
            for (const v of rows) {
              try {
                await sql`
                  INSERT INTO netsuite_vendors_cache (id, entityid, company_name, email, synced_at)
                  VALUES (${v.id}, ${v.name}, ${v.company_name}, ${v.email}, NOW())
                  ON CONFLICT (id) DO UPDATE SET
                    entityid = EXCLUDED.entityid,
                    company_name = EXCLUDED.company_name,
                    email = EXCLUDED.email,
                    synced_at = NOW()
                `;
              } catch { /* ignore */ }
            }
          }
        }

        return NextResponse.json({
          success: true,
          vendors: rows,
          count: rows.length,
          action: 'vendors',
          fallback_live: fellBack,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // Force a fresh sync of all NS vendors into the local cache.
      // Useful after adding/renaming vendors in NS.
      case 'sync-vendors': {
        const synced = await syncVendorsFromNS();
        return NextResponse.json({
          success: true, action: 'sync-vendors', synced,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // Get COA account types (for filter dropdown)
      case 'coa-types': {
        await ensureCOATable();
        const types = await sql`
          SELECT DISTINCT type, COUNT(*)::int as count
          FROM chart_of_accounts
          GROUP BY type ORDER BY type
        `;
        return NextResponse.json({
          success: true, action: 'coa-types', types,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // Custom segment value lookup. ?segment=cseg1 → returns the
      // active values from customrecord_cseg1 (Trucks & Loaders),
      // ?segment=cseg5 → customrecord_cseg5 (Finance Accounts), etc.
      // Used by the bank-rec Create modal so the user can tag
      // expense lines with the correct truck / finance account.
      case 'segments': {
        const seg = (searchParams.get('segment') || '').replace(/[^a-z0-9_]/gi, '');
        if (!seg) {
          return NextResponse.json({ error: 'segment param required (e.g. cseg1)' }, { status: 400 });
        }
        const result = await searchCustomSegmentValues({
          record_type: `customrecord_${seg}`,
        });
        return NextResponse.json({
          ...result, action: 'segments', segment: seg,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: 'Unknown action. Valid: coa, sync-coa, vendors, sync-vendors, coa-types, segments' }, { status: 400 });
    }
  } catch (error: any) {
    console.error('NetSuite API error:', error);
    return NextResponse.json({ error: error.message, duration: `${Date.now() - startTime}ms` }, { status: 500 });
  }
}

// ── POST: Create standalone bill ──
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action } = body;

    switch (action) {
      case 'create-standalone-bill': {
        const { vendor_id, invoice_number, invoice_date, due_date, memo, expense_lines, item_lines } = body;

        if (!vendor_id) {
          return NextResponse.json({ error: 'vendor_id is required' }, { status: 400 });
        }
        if ((!expense_lines || expense_lines.length === 0) && (!item_lines || item_lines.length === 0)) {
          return NextResponse.json({ error: 'At least one expense_line or item_line is required' }, { status: 400 });
        }

        const result = await createStandaloneBill({
          vendor_id, invoice_number, invoice_date, due_date, memo, expense_lines, item_lines,
        });

        return NextResponse.json({
          ...result, action: 'create-standalone-bill',
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: 'Unknown action. Valid POST: create-standalone-bill' }, { status: 400 });
    }
  } catch (error: any) {
    console.error('NetSuite POST error:', error);
    return NextResponse.json({ error: error.message, duration: `${Date.now() - startTime}ms` }, { status: 500 });
  }
}
