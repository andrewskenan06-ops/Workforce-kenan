// /api/ap-management — Accounts Payable Dashboard + Bank Reconciliation State
// POs pending bills, AP aging, vendor bill summary, recon state with prior balances
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// ============================================================
// DB SETUP — reconciliation sessions + cleared items
// ============================================================
async function ensureTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reconciliation_sessions (
      id SERIAL PRIMARY KEY,
      account_name TEXT NOT NULL,
      statement_date TEXT,
      statement_balance DECIMAL(14,2),
      gl_balance DECIMAL(14,2),
      prior_balance DECIMAL(14,2),
      total_transactions INT DEFAULT 0,
      matched_count INT DEFAULT 0,
      unmatched_count INT DEFAULT 0,
      adjusted_count INT DEFAULT 0,
      status TEXT DEFAULT 'in_progress',
      -- 'interim' = mid-period daily check (no statement balance to tie out)
      -- 'statement' = full statement reconciliation at period close
      session_type TEXT DEFAULT 'interim',
      matches JSONB DEFAULT '[]',
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Backfill column for pre-existing tables
  await pool.query(`
    ALTER TABLE reconciliation_sessions
      ADD COLUMN IF NOT EXISTS session_type TEXT DEFAULT 'interim'
  `).catch(() => {});

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bank_cleared_items (
      id SERIAL PRIMARY KEY,
      account_name TEXT NOT NULL,
      gl_id INTEGER NOT NULL,
      gl_trandate TEXT,
      gl_amount DECIMAL(14,2),
      gl_document_number TEXT,
      gl_transaction_type TEXT,
      gl_vendor_name TEXT,
      bank_date TEXT,
      bank_amount DECIMAL(14,2),
      bank_description TEXT,
      bank_reference TEXT,
      match_type TEXT,
      reconciliation_session_id INTEGER REFERENCES reconciliation_sessions(id),
      cleared_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(account_name, gl_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bank_account_balances (
      id SERIAL PRIMARY KEY,
      account_name TEXT NOT NULL,
      as_of_date TEXT NOT NULL,
      statement_balance DECIMAL(14,2),
      gl_balance DECIMAL(14,2),
      cleared_balance DECIMAL(14,2),
      outstanding_deposits DECIMAL(14,2) DEFAULT 0,
      outstanding_checks DECIMAL(14,2) DEFAULT 0,
      difference DECIMAL(14,2) DEFAULT 0,
      -- Baseline row marks the cutoff: nothing before this date is in
      -- scope for the matcher. Set ONCE per account on first use.
      is_baseline BOOLEAN DEFAULT FALSE,
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(account_name, as_of_date)
    )
  `);
  // Backfill columns on pre-existing tables
  await pool.query(`ALTER TABLE bank_account_balances ADD COLUMN IF NOT EXISTS is_baseline BOOLEAN DEFAULT FALSE`).catch(() => {});
  await pool.query(`ALTER TABLE bank_account_balances ADD COLUMN IF NOT EXISTS notes TEXT`).catch(() => {});

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_cleared_account ON bank_cleared_items(account_name)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_cleared_gl_id ON bank_cleared_items(gl_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_balances_account ON bank_account_balances(account_name)`);
}

// ============================================================
// GET — AP Dashboard + Recon queries
// ============================================================
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'dashboard';

  try {
    switch (action) {
      // ---- DASHBOARD: Full AP overview ----
      case 'dashboard': {
        const apAging = await pool.query(`
          SELECT
            CASE
              WHEN trandate >= CURRENT_DATE - INTERVAL '30 days' THEN 'current'
              WHEN trandate >= CURRENT_DATE - INTERVAL '60 days' THEN '31-60'
              WHEN trandate >= CURRENT_DATE - INTERVAL '90 days' THEN '61-90'
              ELSE '90+'
            END as aging_bucket,
            COUNT(*) as transaction_count,
            SUM(amount::float) as total_amount
          FROM general_ledger
          WHERE account_type = 'Accounts Payable'
            AND trandate >= CURRENT_DATE - INTERVAL '180 days'
          GROUP BY aging_bucket
          ORDER BY
            CASE aging_bucket
              WHEN 'current' THEN 1 WHEN '31-60' THEN 2 WHEN '61-90' THEN 3 ELSE 4
            END
        `);

        const topVendors = await pool.query(`
          SELECT
            vendor_name,
            COUNT(*) as transaction_count,
            SUM(amount::float) as total_amount,
            MIN(trandate::text) as oldest_date,
            MAX(trandate::text) as newest_date
          FROM general_ledger
          WHERE account_type = 'Accounts Payable'
            AND trandate >= CURRENT_DATE - INTERVAL '90 days'
            AND vendor_name IS NOT NULL AND vendor_name != ''
          GROUP BY vendor_name
          ORDER BY SUM(amount::float) ASC
          LIMIT 20
        `);

        const billsDue = await pool.query(`
          SELECT status, COUNT(*) as count, COALESCE(SUM(amount), 0)::float as total_amount
          FROM bills_due GROUP BY status
        `);

        const overdueBills = await pool.query(`
          SELECT * FROM bills_due
          WHERE status = 'pending' AND due_date < CURRENT_DATE
          ORDER BY due_date ASC LIMIT 25
        `);

        const billsDueThisWeek = await pool.query(`
          SELECT * FROM bills_due
          WHERE status = 'pending'
            AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days'
          ORDER BY due_date ASC
        `);

        // PO pending bills summary
        let pendingBillsSummary = { count: 0, total_amount: 0, vendors: [] as any[] };
        try {
          const pbCount = await pool.query(`
            SELECT COUNT(*) as count, COALESCE(SUM(amount::float), 0) as total
            FROM po_pending_bills
          `);
          const pbVendors = await pool.query(`
            SELECT vendor_name, COUNT(*) as count, COALESCE(SUM(amount::float), 0) as total
            FROM po_pending_bills
            GROUP BY vendor_name ORDER BY SUM(amount::float) DESC LIMIT 10
          `);
          pendingBillsSummary = {
            count: parseInt(pbCount.rows[0]?.count || '0'),
            total_amount: parseFloat(pbCount.rows[0]?.total || '0'),
            vendors: pbVendors.rows,
          };
        } catch { /* table not synced yet */ }

        await ensureTables();
        const recentRecons = await pool.query(`
          SELECT id, account_name, statement_date, statement_balance, prior_balance,
                 total_transactions, matched_count, unmatched_count, status, created_at
          FROM reconciliation_sessions
          ORDER BY created_at DESC LIMIT 5
        `);

        return NextResponse.json({
          success: true, action: 'dashboard',
          ap_aging: apAging.rows,
          top_vendors: topVendors.rows,
          bills_due: {
            by_status: billsDue.rows,
            overdue: overdueBills.rows,
            due_this_week: billsDueThisWeek.rows,
          },
          pending_bills: pendingBillsSummary,
          recent_reconciliations: recentRecons.rows,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- POS_PENDING_BILLS: Item receipts where PO is pending billing ----
      case 'pos_pending_bills': {
        const vendorFilter = searchParams.get('vendor') || '';
        const limit = parseInt(searchParams.get('limit') || '50');

        // Try po_pending_bills (synced from NetSuite search) first
        let rows: any[];
        let summaryRows: any[];
        let sourceTable = 'po_pending_bills';

        try {
          let query = `
            SELECT pb.netsuite_internal_id,
                   COALESCE(NULLIF(pb.vendor_name, ''), po.vendor_name, 'Unknown') as vendor_name,
                   pb.vendor_internal_id,
                   COALESCE(pb.po_number, po.tranid) as po_number,
                   pb.po_internal_id, pb.po_date, pb.po_amount,
                   pb.document_number, pb.receive_date, pb.amount,
                   COALESCE(pb.truck, po.truck) as truck,
                   pb.ticket_number, pb.shipping_rate_cls,
                   pb.trucking_company, pb.sub_truck,
                   pb.total_landed_cost, pb.memo, pb.ordered_by, pb.created_by
            FROM po_pending_bills pb
            LEFT JOIN (
              SELECT DISTINCT ON (netsuite_internal_id) netsuite_internal_id, vendor_name, tranid, truck
              FROM purchase_orders_open
            ) po ON pb.po_internal_id = po.netsuite_internal_id
            WHERE 1=1
          `;
          const params: any[] = [];

          if (vendorFilter) {
            params.push(`%${vendorFilter}%`);
            query += ` AND COALESCE(NULLIF(pb.vendor_name, ''), po.vendor_name, '') ILIKE $${params.length}`;
          }

          query += ` ORDER BY pb.receive_date DESC LIMIT $${params.length + 1}`;
          params.push(limit);

          const result = await pool.query(query, params);
          rows = result.rows;

          // Summary by vendor
          const summary = await pool.query(`
            SELECT COALESCE(NULLIF(pb.vendor_name, ''), po.vendor_name, 'Unknown') as vendor_name,
              COUNT(*) as receipt_count,
              COALESCE(SUM(pb.amount::float), 0) as total_receipt_amount,
              COALESCE(SUM(pb.po_amount::float), 0) as total_po_amount,
              COALESCE(SUM(pb.shipping_rate_cls::float), 0) as total_shipping,
              COALESCE(SUM(pb.total_landed_cost::float), 0) as total_landed_cost
            FROM po_pending_bills pb
            LEFT JOIN (
              SELECT DISTINCT ON (netsuite_internal_id) netsuite_internal_id, vendor_name
              FROM purchase_orders_open
            ) po ON pb.po_internal_id = po.netsuite_internal_id
            ${vendorFilter ? `WHERE COALESCE(NULLIF(pb.vendor_name, ''), po.vendor_name, '') ILIKE '%${vendorFilter}%'` : ''}
            GROUP BY COALESCE(NULLIF(pb.vendor_name, ''), po.vendor_name, 'Unknown')
            ORDER BY SUM(pb.amount::float) DESC
          `);
          summaryRows = summary.rows;

        } catch {
          // Fall back to purchase_orders_open
          sourceTable = 'purchase_orders_open';
          let query = `
            SELECT po_number, vendor_name, po_date, po_total, status, item_count, memo
            FROM purchase_orders_open
            WHERE status IN ('Pending Billing', 'Partially Received', 'Pending Receipt')
          `;
          const params: any[] = [];

          if (vendorFilter) {
            params.push(`%${vendorFilter}%`);
            query += ` AND vendor_name ILIKE $${params.length}`;
          }

          query += ` ORDER BY po_date DESC LIMIT $${params.length + 1}`;
          params.push(limit);

          const result = await pool.query(query, params);
          rows = result.rows;

          const summary = await pool.query(`
            SELECT status as vendor_name, COUNT(*) as receipt_count,
              COALESCE(SUM(po_total::float), 0) as total_receipt_amount
            FROM purchase_orders_open
            WHERE status IN ('Pending Billing', 'Partially Received', 'Pending Receipt')
            GROUP BY status
          `);
          summaryRows = summary.rows;
        }

        // Totals
        let totalAmount = 0;
        let totalPOAmount = 0;
        for (const r of rows) {
          totalAmount += parseFloat(r.amount || r.po_total || 0);
          totalPOAmount += parseFloat(r.po_amount || r.po_total || 0);
        }

        return NextResponse.json({
          success: true, action: 'pos_pending_bills',
          source_table: sourceTable,
          receipts: rows,
          summary: summaryRows,
          totals: {
            count: rows.length,
            receipt_amount: Math.round(totalAmount * 100) / 100,
            po_amount: Math.round(totalPOAmount * 100) / 100,
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- AP_AGING ----
      case 'ap_aging': {
        const { rows } = await pool.query(`
          SELECT
            vendor_name,
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '30 days' THEN amount::float ELSE 0 END) as current_amount,
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '60 days' AND trandate < CURRENT_DATE - INTERVAL '30 days' THEN amount::float ELSE 0 END) as days_31_60,
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '90 days' AND trandate < CURRENT_DATE - INTERVAL '60 days' THEN amount::float ELSE 0 END) as days_61_90,
            SUM(CASE WHEN trandate < CURRENT_DATE - INTERVAL '90 days' THEN amount::float ELSE 0 END) as days_90_plus,
            SUM(amount::float) as total_balance,
            COUNT(*) as transaction_count
          FROM general_ledger
          WHERE account_type = 'Accounts Payable'
            AND trandate >= CURRENT_DATE - INTERVAL '365 days'
            AND vendor_name IS NOT NULL AND vendor_name != ''
          GROUP BY vendor_name
          HAVING SUM(amount::float) != 0
          ORDER BY SUM(amount::float) ASC
          LIMIT 100
        `);

        const totals = await pool.query(`
          SELECT
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '30 days' THEN amount::float ELSE 0 END) as current_amount,
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '60 days' AND trandate < CURRENT_DATE - INTERVAL '30 days' THEN amount::float ELSE 0 END) as days_31_60,
            SUM(CASE WHEN trandate >= CURRENT_DATE - INTERVAL '90 days' AND trandate < CURRENT_DATE - INTERVAL '60 days' THEN amount::float ELSE 0 END) as days_61_90,
            SUM(CASE WHEN trandate < CURRENT_DATE - INTERVAL '90 days' THEN amount::float ELSE 0 END) as days_90_plus,
            SUM(amount::float) as total_balance
          FROM general_ledger
          WHERE account_type = 'Accounts Payable'
            AND trandate >= CURRENT_DATE - INTERVAL '365 days'
        `);

        return NextResponse.json({
          success: true, action: 'ap_aging',
          vendors: rows, totals: totals.rows[0],
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- VENDOR_BILLS ----
      case 'vendor_bills': {
        const vendor = searchParams.get('vendor') || '';
        const limit = parseInt(searchParams.get('limit') || '500');

        // Query the synced vendor_bills table (line-level), aggregate to bill-level
        let query = `
          SELECT
            MIN(netsuite_internal_id) as netsuite_internal_id,
            document_number,
            vendor_name,
            vendor_id,
            MIN(trandate) as trandate,
            MIN(due_date) as due_date,
            SUM(CAST(NULLIF(amount, '') AS DECIMAL(14,2))) as amount,
            MIN(status) as status,
            STRING_AGG(DISTINCT NULLIF(memo, ''), '; ') as memo,
            STRING_AGG(DISTINCT NULLIF(created_from_doc_number, ''), ', ') as created_from_doc_number,
            STRING_AGG(DISTINCT NULLIF(ticket_number, ''), ', ') as ticket_number,
            COUNT(*) as line_count
          FROM netsuite_vendor_bills
          WHERE 1=1
        `;
        const params: any[] = [];

        if (vendor) {
          params.push(`%${vendor}%`);
          query += ` AND vendor_name ILIKE $${params.length}`;
        }

        query += ` GROUP BY document_number, vendor_name, vendor_id`;
        query += ` ORDER BY MIN(trandate) DESC`;
        query += ` LIMIT $${params.length + 1}`;
        params.push(limit);

        const { rows } = await pool.query(query, params);

        return NextResponse.json({
          success: true, action: 'vendor_bills',
          bills: rows, total: rows.length,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- BANK_ACCOUNTS ----
      case 'bank_accounts': {
        const { rows } = await pool.query(`
          SELECT DISTINCT account,
            COUNT(*) as transaction_count,
            MIN(trandate::text) as earliest,
            MAX(trandate::text) as latest,
            SUM(amount::float) as balance
          FROM general_ledger
          WHERE account_type = 'Bank'
          GROUP BY account
          ORDER BY account
        `);

        return NextResponse.json({
          success: true, action: 'bank_accounts',
          accounts: rows, duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- RECON_SESSIONS ----
      // Filter by account when provided so the UI can show the user
      // the recent sessions for the account they just selected. Enables
      // the "pick up where you left off" resume flow.
      case 'recon_sessions': {
        await ensureTables();
        const acct = searchParams.get('account') || '';
        const { rows } = acct
          ? await pool.query(
              `SELECT * FROM reconciliation_sessions
               WHERE account_name ILIKE $1
               ORDER BY created_at DESC LIMIT 20`,
              [`%${acct}%`]
            )
          : await pool.query(
              `SELECT * FROM reconciliation_sessions ORDER BY created_at DESC LIMIT 20`
            );

        return NextResponse.json({
          success: true, action: 'recon_sessions',
          sessions: rows, duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- GET_BASELINE: First-use baseline for an account ----
      // Returns the row marked is_baseline=TRUE for the given account,
      // or null if no baseline has been set yet. Drives the
      // "set a baseline" prompt + the matcher's pre-baseline filter.
      case 'get_baseline': {
        await ensureTables();
        const acct = searchParams.get('account') || '';
        if (!acct) return NextResponse.json({ error: 'account param required' }, { status: 400 });

        const { rows } = await pool.query(
          `SELECT * FROM bank_account_balances
           WHERE account_name ILIKE $1 AND is_baseline = TRUE
           ORDER BY as_of_date DESC LIMIT 1`,
          [`%${acct}%`]
        );

        return NextResponse.json({
          success: true, action: 'get_baseline',
          baseline: rows[0] || null,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- RECON_STATUS: Full reconciliation status for an account ----
      case 'recon_status': {
        await ensureTables();
        const acct = searchParams.get('account') || '';
        if (!acct) return NextResponse.json({ error: 'account param required' }, { status: 400 });

        // GL balance for this account
        const glBal = await pool.query(`
          SELECT SUM(amount::float) as gl_balance
          FROM general_ledger
          WHERE account ILIKE $1 AND account_type = 'Bank'
        `, [`%${acct}%`]);

        // Cleared total
        const clearedBal = await pool.query(`
          SELECT
            COUNT(*) as cleared_count,
            COALESCE(SUM(gl_amount::float), 0) as cleared_total
          FROM bank_cleared_items
          WHERE account_name ILIKE $1
        `, [`%${acct}%`]);

        // Outstanding (uncleared) GL items
        const outstanding = await pool.query(`
          SELECT id, trandate::text as trandate, amount::float, document_number,
                 transaction_type, COALESCE(vendor_name, customer_name, '') as entity_name
          FROM general_ledger gl
          WHERE gl.account ILIKE $1 AND gl.account_type = 'Bank'
            AND NOT EXISTS (
              SELECT 1 FROM bank_cleared_items bci
              WHERE bci.gl_id = gl.id AND bci.account_name ILIKE $1
            )
          ORDER BY gl.trandate DESC
          LIMIT 100
        `, [`%${acct}%`]);

        // Prior balance history
        const balHistory = await pool.query(`
          SELECT * FROM bank_account_balances
          WHERE account_name ILIKE $1
          ORDER BY as_of_date DESC LIMIT 12
        `, [`%${acct}%`]);

        return NextResponse.json({
          success: true, action: 'recon_status',
          account: acct,
          gl_balance: glBal.rows[0]?.gl_balance || 0,
          cleared: {
            count: parseInt(clearedBal.rows[0]?.cleared_count || '0'),
            total: clearedBal.rows[0]?.cleared_total || 0,
          },
          outstanding_items: outstanding.rows,
          outstanding_count: outstanding.rows.length,
          balance_history: balHistory.rows,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── AP STATUS BOARD: Cross-reference emails → processing → NetSuite bills ──
      case 'ap-status': {
        const statusFilter = searchParams.get('status') || '';
        const search = searchParams.get('search') || '';
        const limit = parseInt(searchParams.get('limit') || '200');

        // Main query: join email_agent_log → email_bill_processing → vendor_bills
        let query = `
          SELECT
            e.id as email_id, e.mailbox, e.message_id, e.subject,
            e.sender_email, e.sender_name, e.received_at, e.category,
            e.summary, e.resolved, e.resolved_at,
            p.id as processing_id, p.document_number, p.vendor_name,
            p.extracted_total::float, p.po_tranid, p.suggested_action,
            p.action_taken, p.status as processing_status, p.reviewed,
            vb.document_number as netsuite_bill_number,
            vb.status as netsuite_status,
            vb.amount::float as netsuite_amount,
            vb.due_date as netsuite_due_date
          FROM email_agent_log e
          LEFT JOIN email_bill_processing p ON p.mailbox = e.mailbox AND p.message_id = e.message_id
          LEFT JOIN (
            SELECT DISTINCT ON (vendor_name, document_number)
              vendor_name, document_number, status, amount, due_date
            FROM netsuite_vendor_bills
            ORDER BY vendor_name, document_number, trandate DESC
          ) vb ON LOWER(COALESCE(p.vendor_name, e.sender_name, '')) = LOWER(vb.vendor_name)
            AND p.document_number IS NOT NULL AND p.document_number = vb.document_number
          WHERE e.category IN ('invoice', 'bill', 'weight_ticket')
        `;
        const params: any[] = [];

        if (search) {
          params.push(`%${search.toLowerCase()}%`);
          query += ` AND (
            LOWER(e.subject) LIKE $${params.length}
            OR LOWER(COALESCE(p.vendor_name, e.sender_name, '')) LIKE $${params.length}
            OR LOWER(COALESCE(p.document_number, '')) LIKE $${params.length}
          )`;
        }

        // Status filtering
        if (statusFilter === 'missing') {
          query += ` AND p.id IS NULL AND vb.document_number IS NULL`;
        } else if (statusFilter === 'pending') {
          query += ` AND p.id IS NOT NULL AND vb.document_number IS NULL`;
        } else if (statusFilter === 'in_netsuite') {
          query += ` AND vb.document_number IS NOT NULL AND LOWER(COALESCE(vb.status, '')) != 'paid in full'`;
        } else if (statusFilter === 'paid') {
          query += ` AND LOWER(COALESCE(vb.status, '')) = 'paid in full'`;
        }

        query += ` ORDER BY e.received_at DESC LIMIT $${params.length + 1}`;
        params.push(limit);

        const { rows } = await pool.query(query, params);

        // Count by status
        const countQuery = await pool.query(`
          SELECT
            COUNT(*) as total,
            COUNT(*) FILTER (WHERE p.id IS NULL AND vb.document_number IS NULL) as missing,
            COUNT(*) FILTER (WHERE p.id IS NOT NULL AND vb.document_number IS NULL) as pending,
            COUNT(*) FILTER (WHERE vb.document_number IS NOT NULL AND LOWER(COALESCE(vb.status, '')) != 'paid in full') as in_netsuite,
            COUNT(*) FILTER (WHERE LOWER(COALESCE(vb.status, '')) = 'paid in full') as paid
          FROM email_agent_log e
          LEFT JOIN email_bill_processing p ON p.mailbox = e.mailbox AND p.message_id = e.message_id
          LEFT JOIN (
            SELECT DISTINCT ON (vendor_name, document_number)
              vendor_name, document_number, status, amount, due_date
            FROM netsuite_vendor_bills
            ORDER BY vendor_name, document_number, trandate DESC
          ) vb ON LOWER(COALESCE(p.vendor_name, e.sender_name, '')) = LOWER(vb.vendor_name)
            AND p.document_number IS NOT NULL AND p.document_number = vb.document_number
          WHERE e.category IN ('invoice', 'bill', 'weight_ticket')
        `);

        const c = countQuery.rows[0] || {};

        return NextResponse.json({
          success: true, action: 'ap-status',
          items: rows,
          counts: {
            all: parseInt(c.total || '0'),
            missing: parseInt(c.missing || '0'),
            pending: parseInt(c.pending || '0'),
            in_netsuite: parseInt(c.in_netsuite || '0'),
            paid: parseInt(c.paid || '0'),
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}. Valid: dashboard, pos_pending_bills, ap_aging, vendor_bills, bank_accounts, recon_sessions, recon_status, ap-status`,
        }, { status: 400 });
    }
  } catch (error: any) {
    console.error('AP Management error:', error);
    return NextResponse.json({
      error: 'AP Management query failed', message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}

// ============================================================
// POST — Save recon sessions, clear items, record balances
// ============================================================
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    await ensureTables();
    const body = await request.json();
    const { action } = body;

    switch (action) {
      // ---- Save reconciliation session ----
      case 'save_recon': {
        const {
          id, account_name, statement_date, statement_balance, gl_balance,
          prior_balance, total_transactions, matched_count, unmatched_count,
          adjusted_count, matches, notes, status, session_type,
        } = body;

        // 'interim' = mid-period check without statement-balance tie-out.
        // 'statement' = full period-close reconciliation; requires balance.
        const resolvedType =
          session_type === 'statement' || session_type === 'interim'
            ? session_type
            : (statement_balance != null && statement_balance !== '' ? 'statement' : 'interim');

        if (id) {
          await pool.query(`
            UPDATE reconciliation_sessions SET
              matched_count = $1, unmatched_count = $2, adjusted_count = $3,
              matches = $4, notes = $5, status = $6, session_type = $7, updated_at = NOW()
            WHERE id = $8
          `, [matched_count, unmatched_count, adjusted_count, JSON.stringify(matches), notes, status || 'in_progress', resolvedType, id]);

          return NextResponse.json({ success: true, action: 'save_recon', id, session_type: resolvedType, duration: `${Date.now() - startTime}ms` });
        }

        const result = await pool.query(`
          INSERT INTO reconciliation_sessions (
            account_name, statement_date, statement_balance, gl_balance, prior_balance,
            total_transactions, matched_count, unmatched_count, adjusted_count,
            matches, notes, status, session_type
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
          RETURNING id
        `, [
          account_name, statement_date, statement_balance, gl_balance, prior_balance || null,
          total_transactions, matched_count || 0, unmatched_count || 0, adjusted_count || 0,
          JSON.stringify(matches || []), notes || '', status || 'in_progress', resolvedType,
        ]);

        return NextResponse.json({
          success: true, action: 'save_recon', id: result.rows[0].id,
          session_type: resolvedType,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- SET_BASELINE: First-use baseline for an account ----
      // User declares an as-of date + statement balance that's "known
      // good". Anything before this date is out of scope for the
      // matcher. Re-running set_baseline replaces the prior baseline
      // (only one is_baseline=TRUE row per account at a time).
      case 'set_baseline': {
        const { account_name, as_of_date, statement_balance, gl_balance, notes } = body;
        if (!account_name) return NextResponse.json({ error: 'account_name required' }, { status: 400 });
        if (!as_of_date) return NextResponse.json({ error: 'as_of_date required (YYYY-MM-DD)' }, { status: 400 });
        if (statement_balance == null) return NextResponse.json({ error: 'statement_balance required' }, { status: 400 });

        // Clear any prior baseline for this account so there's only one.
        await pool.query(
          `UPDATE bank_account_balances
           SET is_baseline = FALSE
           WHERE account_name ILIKE $1 AND is_baseline = TRUE`,
          [account_name]
        );

        // Upsert the new baseline row (account_name, as_of_date is unique)
        const result = await pool.query(`
          INSERT INTO bank_account_balances (
            account_name, as_of_date, statement_balance, gl_balance, is_baseline, notes
          ) VALUES ($1, $2, $3, $4, TRUE, $5)
          ON CONFLICT (account_name, as_of_date) DO UPDATE SET
            statement_balance = EXCLUDED.statement_balance,
            gl_balance = EXCLUDED.gl_balance,
            is_baseline = TRUE,
            notes = COALESCE(EXCLUDED.notes, bank_account_balances.notes)
          RETURNING id, as_of_date, statement_balance, gl_balance
        `, [account_name, as_of_date, statement_balance, gl_balance ?? null, notes || null]);

        return NextResponse.json({
          success: true, action: 'set_baseline',
          baseline: result.rows[0],
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- Mark GL items as cleared (matched to bank statement) ----
      case 'clear_items': {
        const { account_name, items, session_id } = body;
        if (!account_name || !items?.length) {
          return NextResponse.json({ error: 'account_name and items[] required' }, { status: 400 });
        }

        let cleared = 0;
        for (const item of items) {
          try {
            await pool.query(`
              INSERT INTO bank_cleared_items (
                account_name, gl_id, gl_trandate, gl_amount, gl_document_number,
                gl_transaction_type, gl_vendor_name,
                bank_date, bank_amount, bank_description, bank_reference,
                match_type, reconciliation_session_id
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
              ON CONFLICT (account_name, gl_id) DO UPDATE SET
                bank_date = EXCLUDED.bank_date,
                bank_amount = EXCLUDED.bank_amount,
                match_type = EXCLUDED.match_type,
                cleared_at = NOW()
            `, [
              account_name, item.gl_id, item.gl_trandate, item.gl_amount,
              item.gl_document_number, item.gl_transaction_type, item.gl_vendor_name,
              item.bank_date, item.bank_amount, item.bank_description, item.bank_reference,
              item.match_type, session_id || null,
            ]);
            cleared++;
          } catch (err: any) {
            console.error(`Error clearing item ${item.gl_id}:`, err.message);
          }
        }

        return NextResponse.json({
          success: true, action: 'clear_items', cleared,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- Unclear items ----
      case 'unclear_items': {
        const { account_name, gl_ids } = body;
        if (!account_name || !gl_ids?.length) {
          return NextResponse.json({ error: 'account_name and gl_ids[] required' }, { status: 400 });
        }

        await pool.query(`
          DELETE FROM bank_cleared_items
          WHERE account_name = $1 AND gl_id = ANY($2::int[])
        `, [account_name, gl_ids]);

        return NextResponse.json({
          success: true, action: 'unclear_items',
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- Record a balance snapshot ----
      case 'record_balance': {
        const {
          account_name, as_of_date, statement_balance, gl_balance,
          cleared_balance, outstanding_deposits, outstanding_checks,
        } = body;

        if (!account_name || !as_of_date) {
          return NextResponse.json({ error: 'account_name and as_of_date required' }, { status: 400 });
        }

        const diff = (statement_balance || 0) - (cleared_balance || gl_balance || 0);

        await pool.query(`
          INSERT INTO bank_account_balances (
            account_name, as_of_date, statement_balance, gl_balance,
            cleared_balance, outstanding_deposits, outstanding_checks, difference
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (account_name, as_of_date) DO UPDATE SET
            statement_balance = EXCLUDED.statement_balance,
            gl_balance = EXCLUDED.gl_balance,
            cleared_balance = EXCLUDED.cleared_balance,
            outstanding_deposits = EXCLUDED.outstanding_deposits,
            outstanding_checks = EXCLUDED.outstanding_checks,
            difference = EXCLUDED.difference
        `, [
          account_name, as_of_date, statement_balance || 0, gl_balance || 0,
          cleared_balance || 0, outstanding_deposits || 0, outstanding_checks || 0, diff,
        ]);

        return NextResponse.json({
          success: true, action: 'record_balance',
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- Update bill status ----
      case 'update_bill': {
        const { bill_id, status: billStatus } = body;
        if (!bill_id) return NextResponse.json({ error: 'bill_id required' }, { status: 400 });

        await pool.query(`
          UPDATE bills_due SET
            status = $1,
            paid_at = CASE WHEN $1 = 'paid' THEN NOW() ELSE paid_at END
          WHERE id = $2
        `, [billStatus || 'paid', bill_id]);

        return NextResponse.json({ success: true, action: 'update_bill', bill_id, duration: `${Date.now() - startTime}ms` });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}. Valid: save_recon, clear_items, unclear_items, record_balance, update_bill`,
        }, { status: 400 });
    }
  } catch (error: any) {
    console.error('AP Management POST error:', error);
    return NextResponse.json({
      error: error.message, duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
