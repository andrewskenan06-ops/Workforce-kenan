// /api/mercury/recipients — Vendor-to-Mercury recipient mapping
// Manages the mapping between NetSuite vendor names and Mercury recipient IDs
// Also handles bulk import from South State payee data
//
// GET  ?action=list           — List all vendor-recipient mappings
// GET  ?action=unmapped       — List vendors with open bills but no Mercury recipient
// POST { action: 'create' }   — Create a Mercury recipient and save mapping
// POST { action: 'bulk_create' } — Bulk create recipients from South State payee data
// POST { action: 'link' }     — Link existing Mercury recipient to vendor
// POST { action: 'unlink' }   — Remove a mapping

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';
import {
  getBalance,
  getRecipients,
  createRecipient,
} from '@/lib/mercury-client';

const sql = neon(process.env.DATABASE_URL!);

// ============================================================
// Ensure table exists
// ============================================================

async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS vendor_mercury_recipients (
      id SERIAL PRIMARY KEY,
      vendor_name TEXT NOT NULL,
      vendor_id TEXT,
      mercury_recipient_id TEXT,
      mercury_recipient_name TEXT,
      payee_name TEXT,
      account_number TEXT,
      routing_number TEXT,
      account_type TEXT DEFAULT 'checking',
      payee_type TEXT DEFAULT 'BUSINESS',
      southstate_payee_id TEXT,
      status TEXT DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(vendor_name)
    )
  `;
  // Add columns that may not exist yet
  await sql`ALTER TABLE vendor_mercury_recipients ADD COLUMN IF NOT EXISTS netsuite_vendor_id TEXT`;
}

// ============================================================
// GET handlers
// ============================================================

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'list';

  try {
    await ensureTable();

    if (action === 'list') {
      const rows = await sql`
        SELECT * FROM vendor_mercury_recipients
        ORDER BY vendor_name ASC
      `;
      return NextResponse.json({
        success: true,
        recipients: rows,
        count: rows.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    if (action === 'unmapped') {
      // Find vendors with open bills that don't have a Mercury recipient
      const rows = await sql`
        SELECT DISTINCT vb.vendor_name, vb.vendor_id,
          COUNT(*) as bill_count,
          SUM(vb.amount::float) as total_owed
        FROM netsuite_vendor_bills vb
        LEFT JOIN vendor_mercury_recipients vmr ON LOWER(vb.vendor_name) = LOWER(vmr.vendor_name)
        WHERE vb.status IN ('Open', 'Approved', 'Pending Payment')
          AND vb.vendor_name IS NOT NULL AND vb.vendor_name != ''
          AND vmr.id IS NULL
        GROUP BY vb.vendor_name, vb.vendor_id
        ORDER BY total_owed ASC
      `;
      return NextResponse.json({
        success: true,
        unmapped_vendors: rows,
        count: rows.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    return NextResponse.json({ success: false, error: `Unknown action: ${action}` });

  } catch (err: any) {
    console.error('[Mercury Recipients] GET error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ============================================================
// POST handlers
// ============================================================

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    await ensureTable();
    const body = await request.json();
    const { action } = body;

    // ── Create single recipient ─────────────────────────────
    if (action === 'create') {
      const { vendor_name, vendor_id, routing_number, account_number, account_type, payee_type } = body;

      if (!vendor_name || !routing_number || !account_number) {
        return NextResponse.json(
          { success: false, error: 'vendor_name, routing_number, and account_number are required' },
          { status: 400 }
        );
      }

      // Create in Mercury
      const balance = await getBalance();
      const recipient = await createRecipient(balance.accountId, {
        name: vendor_name,
        paymentMethod: 'ach',
        electronicRoutingInfo: {
          accountNumber: account_number,
          routingNumber: routing_number,
          accountType: (account_type || 'checking') as 'checking' | 'savings',
        },
      });

      // Save mapping
      await sql`
        INSERT INTO vendor_mercury_recipients
          (vendor_name, vendor_id, mercury_recipient_id, mercury_recipient_name,
           account_number, routing_number, account_type, payee_type, status)
        VALUES
          (${vendor_name}, ${vendor_id || null}, ${recipient.id}, ${recipient.name},
           ${account_number}, ${routing_number}, ${account_type || 'checking'},
           ${payee_type || 'BUSINESS'}, 'active')
        ON CONFLICT (vendor_name) DO UPDATE SET
          mercury_recipient_id = EXCLUDED.mercury_recipient_id,
          mercury_recipient_name = EXCLUDED.mercury_recipient_name,
          account_number = EXCLUDED.account_number,
          routing_number = EXCLUDED.routing_number,
          account_type = EXCLUDED.account_type,
          status = 'active',
          updated_at = NOW()
      `;

      return NextResponse.json({
        success: true,
        recipient_id: recipient.id,
        vendor_name,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Bulk import from South State payee data ─────────────
    if (action === 'bulk_import') {
      const { payees } = body;
      // payees: [{ vendor_name, account_number, payee_id, payee_type, routing_number? }]

      if (!payees || !Array.isArray(payees) || payees.length === 0) {
        return NextResponse.json(
          { success: false, error: 'payees array is required' },
          { status: 400 }
        );
      }

      let imported = 0;
      const errors: Array<{ vendor: string; error: string }> = [];

      for (const p of payees) {
        try {
          await sql`
            INSERT INTO vendor_mercury_recipients
              (vendor_name, account_number, southstate_payee_id, payee_type,
               routing_number, account_type, status)
            VALUES
              (${p.vendor_name || p.payee_name}, ${p.account_number}, ${p.payee_id || null},
               ${p.payee_type || 'BUSINESS'}, ${p.routing_number || null},
               ${p.account_type || 'checking'},
               ${p.routing_number ? 'ready' : 'needs_routing'})
            ON CONFLICT (vendor_name) DO UPDATE SET
              account_number = EXCLUDED.account_number,
              southstate_payee_id = EXCLUDED.southstate_payee_id,
              payee_type = EXCLUDED.payee_type,
              routing_number = COALESCE(EXCLUDED.routing_number, vendor_mercury_recipients.routing_number),
              updated_at = NOW()
          `;
          imported++;
        } catch (err: any) {
          errors.push({ vendor: p.vendor_name || p.payee_name, error: err.message });
        }
      }

      return NextResponse.json({
        success: true,
        imported,
        errors,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Bulk create Mercury recipients from saved mappings ──
    if (action === 'bulk_create') {
      // Find all mappings that have routing numbers but no Mercury recipient
      const pending = await sql`
        SELECT * FROM vendor_mercury_recipients
        WHERE routing_number IS NOT NULL AND routing_number != ''
          AND (mercury_recipient_id IS NULL OR mercury_recipient_id = '')
          AND status IN ('ready', 'needs_routing')
      `;

      if (pending.length === 0) {
        return NextResponse.json({
          success: true,
          message: 'No recipients to create — all mapped or missing routing numbers',
          created: 0,
        });
      }

      const balance = await getBalance();
      let created = 0;
      const errors: Array<{ vendor: string; error: string }> = [];

      for (const row of pending) {
        try {
          const recipient = await createRecipient(balance.accountId, {
            name: row.vendor_name,
            paymentMethod: 'ach',
            electronicRoutingInfo: {
              accountNumber: row.account_number,
              routingNumber: row.routing_number,
              accountType: (row.account_type || 'checking') as 'checking' | 'savings',
            },
          });

          await sql`
            UPDATE vendor_mercury_recipients
            SET mercury_recipient_id = ${recipient.id},
                mercury_recipient_name = ${recipient.name},
                status = 'active',
                updated_at = NOW()
            WHERE id = ${row.id}
          `;
          created++;
        } catch (err: any) {
          errors.push({ vendor: row.vendor_name, error: err.message });
        }
      }

      return NextResponse.json({
        success: true,
        created,
        errors,
        total_pending: pending.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Update routing number for a vendor ──────────────────
    if (action === 'update_routing') {
      const { vendor_name, routing_number } = body;
      if (!vendor_name || !routing_number) {
        return NextResponse.json(
          { success: false, error: 'vendor_name and routing_number required' },
          { status: 400 }
        );
      }

      await sql`
        UPDATE vendor_mercury_recipients
        SET routing_number = ${routing_number},
            status = 'ready',
            updated_at = NOW()
        WHERE vendor_name = ${vendor_name}
      `;

      return NextResponse.json({ success: true, vendor_name, duration: `${Date.now() - startTime}ms` });
    }

    // ── Link existing Mercury recipient to vendor ───────────
    if (action === 'link') {
      const { vendor_name, mercury_recipient_id } = body;
      if (!vendor_name || !mercury_recipient_id) {
        return NextResponse.json(
          { success: false, error: 'vendor_name and mercury_recipient_id required' },
          { status: 400 }
        );
      }

      await sql`
        INSERT INTO vendor_mercury_recipients (vendor_name, mercury_recipient_id, status)
        VALUES (${vendor_name}, ${mercury_recipient_id}, 'active')
        ON CONFLICT (vendor_name) DO UPDATE SET
          mercury_recipient_id = EXCLUDED.mercury_recipient_id,
          status = 'active',
          updated_at = NOW()
      `;

      return NextResponse.json({ success: true, vendor_name, mercury_recipient_id, duration: `${Date.now() - startTime}ms` });
    }

    return NextResponse.json({
      success: false,
      error: `Unknown action: ${action}`,
      available_actions: ['create', 'bulk_import', 'bulk_create', 'update_routing', 'link'],
    });

  } catch (err: any) {
    console.error('[Mercury Recipients] POST error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
