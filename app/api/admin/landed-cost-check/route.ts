import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import crypto from 'crypto';
import { logAction } from '@/lib/agent/action-log';

// Use Suitelet for landed cost updates (bypasses allocation issues)
const NETSUITE_LC_SUITELET_URL = process.env.NETSUITE_LC_SUITELET_URL;

// OAuth config for Suitelet calls
const NS_CONFIG = {
  accountId: process.env.NETSUITE_ACCOUNT_ID!,
  consumerKey: process.env.NETSUITE_CONSUMER_KEY!,
  consumerSecret: process.env.NETSUITE_CONSUMER_SECRET!,
  tokenId: process.env.NETSUITE_TOKEN_ID!,
  tokenSecret: process.env.NETSUITE_TOKEN_SECRET!,
};

function generateOAuthHeader(method: string, fullUrl: string): string {
  const urlObj = new URL(fullUrl);
  const baseUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}`;
  const urlParams: Record<string, string> = {};
  urlObj.searchParams.forEach((value, key) => { urlParams[key] = value; });

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString('hex');

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: NS_CONFIG.consumerKey,
    oauth_token: NS_CONFIG.tokenId,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: timestamp,
    oauth_nonce: nonce,
    oauth_version: '1.0',
  };

  const allParams = { ...urlParams, ...oauthParams };
  const sortedParams = Object.keys(allParams).sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(allParams[key])}`)
    .join('&');

  const signatureBaseString = [method.toUpperCase(), encodeURIComponent(baseUrl), encodeURIComponent(sortedParams)].join('&');
  const signingKey = `${encodeURIComponent(NS_CONFIG.consumerSecret)}&${encodeURIComponent(NS_CONFIG.tokenSecret)}`;
  const signature = crypto.createHmac('sha256', signingKey).update(signatureBaseString).digest('base64');

  oauthParams.oauth_signature = signature;
  const headerParams = Object.keys(oauthParams)
    .map(key => `${key}="${encodeURIComponent(oauthParams[key])}"`)
    .join(', ');

  return `OAuth realm="${NS_CONFIG.accountId}", ${headerParams}`;
}

async function callSuitelet(receiptId: string, amount: number): Promise<any> {
  if (!NETSUITE_LC_SUITELET_URL) {
    throw new Error('NETSUITE_LC_SUITELET_URL not configured');
  }

  const fullUrl = NETSUITE_LC_SUITELET_URL;
  const authHeader = generateOAuthHeader('POST', fullUrl);
  const body = JSON.stringify({ receipt_id: receiptId, amount });

  console.log('[Landed Cost Suitelet] Calling:', { receiptId, amount });

  const response = await fetch(fullUrl, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body,
  });

  const text = await response.text();
  console.log('[Landed Cost Suitelet] Response:', response.status, text.substring(0, 500));

  if (!response.ok) {
    throw new Error(`Suitelet error ${response.status}: ${text}`);
  }

  return JSON.parse(text);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function ensureTables(client: any) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS landed_cost_dismissed (
      netsuite_internal_id TEXT PRIMARY KEY,
      reason TEXT,
      dismissed_by TEXT DEFAULT 'user',
      dismissed_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS landed_cost_auto_rules (
      id SERIAL PRIMARY KEY,
      vendor_pattern TEXT DEFAULT '',
      truck_pattern TEXT DEFAULT '',
      item_pattern TEXT DEFAULT '',
      reason TEXT DEFAULT 'Auto-dismissed',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
}

export async function GET() {
  const client = await pool.connect();

  try {
    await ensureTables(client);

    // Load auto-dismiss rules
    const { rows: rules } = await client.query(`SELECT * FROM landed_cost_auto_rules ORDER BY id`);

    // Apply auto-dismiss rules before fetching — dismiss matching receipts
    if (rules.length > 0) {
      for (const rule of rules) {
        const conditions: string[] = [];
        const params: string[] = [];
        let paramIdx = 1;

        if (rule.vendor_pattern) {
          conditions.push(`ir.vendor_name ILIKE $${paramIdx}`);
          params.push(`%${rule.vendor_pattern}%`);
          paramIdx++;
        }
        if (rule.truck_pattern) {
          conditions.push(`ir.truck ILIKE $${paramIdx}`);
          params.push(`%${rule.truck_pattern}%`);
          paramIdx++;
        }
        if (rule.item_pattern) {
          conditions.push(`ir.item ILIKE $${paramIdx}`);
          params.push(`%${rule.item_pattern}%`);
          paramIdx++;
        }

        if (conditions.length > 0) {
          const reasonParam = `$${paramIdx}`;
          params.push(rule.reason || 'Auto-dismissed by rule');

          await client.query(`
            INSERT INTO landed_cost_dismissed (netsuite_internal_id, reason, dismissed_by)
            SELECT DISTINCT ir.netsuite_internal_id, ${reasonParam}, 'auto_rule'
            FROM item_receipts_web ir
            WHERE ${conditions.join(' AND ')}
              AND ir.netsuite_internal_id NOT IN (SELECT netsuite_internal_id FROM landed_cost_dismissed)
          `, params);
        }
      }
    }

    // Get item receipts grouped by receipt, excluding dismissed ones
    const { rows } = await client.query(`
      SELECT
        ir.netsuite_internal_id,
        ir.document_number,
        ir.receive_date,
        ir.po_number,
        ir.vendor_name,
        ir.truck,
        ir.truck_id,
        ir.shipping_rate_cls,
        ir.shipping_rate,
        ir.freight_rate_po,
        ir.landed_cost_c,
        ir.total_landed_cost,
        ir.ticket_number,
        ir.created_from,
        ir.created_from_id,
        STRING_AGG(DISTINCT ir.item, ', ') as items,
        SUM(CAST(NULLIF(ir.quantity, '') AS NUMERIC)) as total_quantity,
        SUM(CAST(NULLIF(ir.amount, '') AS NUMERIC)) as total_amount,
        COUNT(*) as line_count,
        -- PO data for cross-reference
        po.shipping_rate as po_shipping_rate,
        po.status as po_status,
        po.landed_cost_per_line as po_landed_cost
      FROM item_receipts_web ir
      LEFT JOIN purchase_orders_open po
        ON ir.created_from_id = po.netsuite_internal_id
        OR ir.po_number = po.tranid
      WHERE ir.netsuite_internal_id NOT IN (
        SELECT netsuite_internal_id FROM landed_cost_dismissed
      )
      GROUP BY
        ir.netsuite_internal_id, ir.document_number, ir.receive_date, ir.po_number,
        ir.vendor_name, ir.truck, ir.truck_id, ir.shipping_rate_cls, ir.shipping_rate,
        ir.freight_rate_po, ir.landed_cost_c, ir.total_landed_cost, ir.ticket_number, ir.created_from,
        ir.created_from_id, po.shipping_rate, po.status, po.landed_cost_per_line
      ORDER BY ir.receive_date DESC
    `);

    const missing_landed_cost: any[] = [];
    const has_landed_cost: any[] = [];
    let missing_truck = 0;
    let rate_mismatch = 0;

    for (const row of rows) {
      const receiptShippingRate = parseFloat(row.shipping_rate_cls) || 0;
      const totalLandedCost = parseFloat(row.total_landed_cost) || 0;
      const poShippingRate = parseFloat(row.po_shipping_rate) || 0;
      const freightRatePO = parseFloat(row.freight_rate_po) || 0;

      const issues: string[] = [];

      if (!row.truck || row.truck === '' || row.truck === 'TBD') {
        issues.push('no_truck');
        missing_truck++;
      }

      if (receiptShippingRate === 0) {
        issues.push('no_shipping_rate');
      }

      if (receiptShippingRate > 0 && freightRatePO > 0 && Math.abs(receiptShippingRate - freightRatePO) > 1) {
        issues.push('rate_mismatch');
        rate_mismatch++;
      }

      const enrichedRow = {
        ...row,
        receipt_shipping_rate: receiptShippingRate,
        po_shipping_rate: poShippingRate,
        freight_rate_po: freightRatePO,
        landed_cost_total: totalLandedCost,
        issues,
        has_issues: issues.length > 0,
      };

      if (totalLandedCost > 0 || receiptShippingRate > 0) {
        has_landed_cost.push(enrichedRow);
      } else {
        missing_landed_cost.push(enrichedRow);
      }
    }

    // Get dismissed count
    const { rows: dismissedRows } = await client.query(
      `SELECT COUNT(*) as count FROM landed_cost_dismissed`
    );
    const dismissed_count = parseInt(dismissedRows[0]?.count) || 0;

    // Get most recent receipt date from item_receipts_web table
    const { rows: syncRows } = await client.query(
      `SELECT MAX(receive_date::DATE) as last_synced FROM item_receipts_web WHERE receive_date IS NOT NULL`
    );
    const last_synced = syncRows[0]?.last_synced || null;

    return NextResponse.json({
      success: true,
      summary: {
        total: rows.length,
        missing_landed_cost: missing_landed_cost.length,
        has_landed_cost: has_landed_cost.length,
        missing_truck,
        rate_mismatch,
        dismissed_count,
      },
      last_synced,
      missing_landed_cost,
      has_landed_cost,
      auto_rules: rules,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { action } = body;

  if (action === 'dismiss') {
    const { receipt_id, reason } = body;
    if (!receipt_id) {
      return NextResponse.json({ success: false, error: 'receipt_id is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await ensureTables(client);
      await client.query(
        `INSERT INTO landed_cost_dismissed (netsuite_internal_id, reason)
         VALUES ($1, $2)
         ON CONFLICT (netsuite_internal_id) DO UPDATE SET reason = $2, dismissed_at = NOW()`,
        [receipt_id, reason || 'No landed cost needed']
      );
      // Pattern training — agent_action_log capture (best-effort).
      try {
        const { rows: ctxRows } = await client.query<{
          vendor_name: string | null;
          truck: string | null;
          item: string | null;
        }>(
          `SELECT vendor_name, truck, item FROM item_receipts_web
           WHERE netsuite_internal_id = $1 LIMIT 1`,
          [receipt_id]
        );
        const ctx = ctxRows[0] || {};
        await logAction({
          module: 'landed_cost',
          entity_type: 'item_receipt',
          entity_id: receipt_id,
          action: 'dismiss_landed_cost_alert',
          features: {
            vendor: ctx.vendor_name || null,
            truck: ctx.truck || null,
            item: ctx.item ? String(ctx.item).slice(0, 80) : null,
          },
          payload: { reason: reason || null },
        });
      } catch (logErr: any) {
        console.error('[LC] dismiss action log failed (non-blocking):', logErr?.message);
      }
      return NextResponse.json({ success: true, action: 'dismissed', receipt_id });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === 'bulk_dismiss') {
    const { receipt_ids, reason } = body;
    if (!receipt_ids || !Array.isArray(receipt_ids) || receipt_ids.length === 0) {
      return NextResponse.json({ success: false, error: 'receipt_ids array is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await ensureTables(client);
      // Use a single query with unnest for efficiency
      await client.query(
        `INSERT INTO landed_cost_dismissed (netsuite_internal_id, reason)
         SELECT unnest($1::text[]), $2
         ON CONFLICT (netsuite_internal_id) DO UPDATE SET reason = $2, dismissed_at = NOW()`,
        [receipt_ids, reason || 'Bulk dismissed']
      );
      return NextResponse.json({ success: true, action: 'bulk_dismissed', count: receipt_ids.length });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === 'undismiss') {
    const { receipt_id } = body;
    if (!receipt_id) {
      return NextResponse.json({ success: false, error: 'receipt_id is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await client.query(
        `DELETE FROM landed_cost_dismissed WHERE netsuite_internal_id = $1`,
        [receipt_id]
      );
      // Reversal of an earlier dismiss — strong negative training
      // signal. The detector subtracts reverted_count from net so a
      // pattern the user has explicitly undone fades.
      try {
        const { rows: ctxRows } = await client.query<{
          vendor_name: string | null;
          truck: string | null;
          item: string | null;
        }>(
          `SELECT vendor_name, truck, item FROM item_receipts_web
           WHERE netsuite_internal_id = $1 LIMIT 1`,
          [receipt_id]
        );
        const ctx = ctxRows[0] || {};
        await logAction({
          module: 'landed_cost',
          entity_type: 'item_receipt',
          entity_id: receipt_id,
          action: 'dismiss_landed_cost_alert',
          features: {
            vendor: ctx.vendor_name || null,
            truck: ctx.truck || null,
            item: ctx.item ? String(ctx.item).slice(0, 80) : null,
          },
          outcome: 'reverted',
        });
      } catch (logErr: any) {
        console.error('[LC] undismiss action log failed (non-blocking):', logErr?.message);
      }
      return NextResponse.json({ success: true, action: 'undismissed', receipt_id });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === 'add_auto_rule') {
    const { vendor_pattern, truck_pattern, item_pattern, reason } = body;
    if (!vendor_pattern && !truck_pattern && !item_pattern) {
      return NextResponse.json({ success: false, error: 'At least one pattern is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await ensureTables(client);
      const { rows } = await client.query(
        `INSERT INTO landed_cost_auto_rules (vendor_pattern, truck_pattern, item_pattern, reason)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [vendor_pattern || '', truck_pattern || '', item_pattern || '', reason || 'Auto-dismissed']
      );
      return NextResponse.json({ success: true, rule: rows[0] });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === 'delete_auto_rule') {
    const { rule_id } = body;
    if (!rule_id) {
      return NextResponse.json({ success: false, error: 'rule_id is required' }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      await client.query(`DELETE FROM landed_cost_auto_rules WHERE id = $1`, [rule_id]);
      return NextResponse.json({ success: true, action: 'rule_deleted', rule_id });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    } finally {
      client.release();
    }
  }

  if (action === 'update_landed_cost') {
    const { receipt_id, landed_cost_field, amount } = body;
    const lcSuiteletUrl = NETSUITE_LC_SUITELET_URL;
    console.log('[LC] === UPDATE LANDED COST ===');
    console.log('[LC] Input:', JSON.stringify({ receipt_id, landed_cost_field, amount }));
    console.log('[LC] Suitelet URL configured:', !!lcSuiteletUrl);

    if (!receipt_id || amount === undefined) {
      console.log('[LC] REJECTED: missing receipt_id or amount');
      return NextResponse.json(
        { success: false, error: 'receipt_id and amount are required' },
        { status: 400 }
      );
    }

    try {
      let result: any;
      if (lcSuiteletUrl) {
        console.log('[LC] Using SUITELET path');
        result = await callSuitelet(receipt_id, parseFloat(amount));
        console.log('[LC] Suitelet result:', JSON.stringify(result));
      } else {
        console.log('[LC] Using RESTLET path (no Suitelet URL)');
        const { updateLandedCost } = await import('@/lib/po-verification/netsuite-client');
        const payload = {
          receipt_id,
          landed_cost_field: landed_cost_field || 'landedcostamount7',
          amount: parseFloat(amount),
        };
        console.log('[LC] RESTlet payload:', JSON.stringify(payload));
        result = await updateLandedCost(payload);
        console.log('[LC] RESTlet result:', JSON.stringify(result));
      }

      // If NetSuite update succeeded, also update the local DB so the UI reflects immediately
      if (result && result.success) {
        try {
          const dbClient = await pool.connect();
          try {
            // Update the shipping_rate_cls (which is what the app checks for "has landed cost")
            // and landed_cost_c (total landed cost) in the local table
            await dbClient.query(
              `UPDATE item_receipts_web
               SET shipping_rate_cls = $1, landed_cost_c = $1, total_landed_cost = $1
               WHERE netsuite_internal_id = $2`,
              [String(amount), receipt_id]
            );
            console.log('[LC] Local DB updated for receipt', receipt_id);
          } finally {
            dbClient.release();
          }
        } catch (dbErr: any) {
          console.error('[LC] Local DB update failed (non-blocking):', dbErr.message);
        }

        // Pattern training: log this action with feature snapshot so
        // the agent can later detect "you keep doing X to rows like Y".
        // Best-effort feature enrichment — fall back to {} on error.
        try {
          const amt = parseFloat(amount);
          const isClear = amt === 0;
          const { rows: ctxRows } = await pool.query<{
            vendor_name: string | null;
            truck: string | null;
            item: string | null;
            po_number: string | null;
          }>(
            `SELECT vendor_name, truck, item, po_number
             FROM item_receipts_web
             WHERE netsuite_internal_id = $1 LIMIT 1`,
            [receipt_id]
          );
          const ctx = ctxRows[0] || {};
          await logAction({
            module: 'landed_cost',
            entity_type: 'item_receipt',
            entity_id: receipt_id,
            action: isClear ? 'clear_landed_cost' : 'set_landed_cost',
            features: {
              vendor: ctx.vendor_name || null,
              truck: ctx.truck || null,
              // Trim long item lists to first 80 chars so the
              // signature doesn't blow up uniqueness from variation.
              item: ctx.item ? String(ctx.item).slice(0, 80) : null,
            },
            payload: {
              receipt_id,
              landed_cost_field: landed_cost_field || 'landedcostamount7',
              amount: amt,
              po_number: ctx.po_number,
            },
          });
        } catch (logErr: any) {
          console.error('[LC] action log failed (non-blocking):', logErr.message);
        }
      }

      return NextResponse.json(result);
    } catch (err: any) {
      console.error('[LC] ERROR:', err.message);
      console.error('[LC] Stack:', err.stack);
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  if (action === 'sync') {
    const days = body.days || 30;
    try {
      const baseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : 'http://localhost:3000';

      // Sync item_receipts_web from NetSuite
      const syncRes = await fetch(`${baseUrl}/api/sync?action=item_receipts_web&days=${days}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
      });
      const syncText = await syncRes.text();
      let syncData;
      try {
        syncData = JSON.parse(syncText);
      } catch {
        console.error('[LC Sync] Non-JSON response:', syncRes.status, syncText.substring(0, 200));
        return NextResponse.json({ success: false, error: `Sync returned non-JSON (HTTP ${syncRes.status}). Check server logs.` }, { status: 500 });
      }

      if (!syncData.success) {
        return NextResponse.json({ success: false, error: syncData.error || 'Sync failed' }, { status: 500 });
      }

      // Also sync purchase_orders_open for cross-reference
      try {
        await fetch(`${baseUrl}/api/sync?action=purchase_orders_open&days=${days}`, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
        });
      } catch { /* non-blocking */ }

      return NextResponse.json({
        success: true,
        action: 'synced',
        days,
        fetched: syncData.fetched || 0,
        inserted: syncData.inserted || 0,
        updated: syncData.updated || 0,
      });
    } catch (err: any) {
      return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
  }

  return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
}
