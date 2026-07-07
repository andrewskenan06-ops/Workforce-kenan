// /api/agent/ap — Accounts Payable AI Agent
// Pulls real-time AP data (aging, cash, vendor bills) and answers payment questions via Claude.
// Actions:
//   GET  ?action=snapshot    — Full AP snapshot (aging, cash, vendors, bills)
//   POST { question }        — Ask Claude about AP with full context
//   POST { action: 'generate_ach', bill_ids: [], bank_account }  — Generate ACH CSV
//   POST { action: 'pay_bills', bill_ids: [], bank_account }     — Create payments in NetSuite

import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { getBillsForACH } from '@/lib/po-verification/netsuite-client';
import { getBalance as getMercuryBalance } from '@/lib/mercury-client';
import { callAnthropic } from '@/lib/anthropic/client';
import { getTenantContext } from '@/lib/tenant';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// ============================================================
// DATA QUERIES — build the AP snapshot
// ============================================================

async function getAPSnapshot() {
  const queries = await Promise.all([
    // 1. Cash position from GL bank accounts
    pool.query(`
      SELECT account, SUM(amount::float) as balance
      FROM general_ledger
      WHERE account_type = 'Bank'
      GROUP BY account
      ORDER BY balance DESC
    `),

    // 2. AP aging from vendor_bills (synced from NetSuite)
    pool.query(`
      SELECT
        vendor_name,
        COUNT(*) as bill_count,
        SUM(amount::float) as total_owed,
        MIN(trandate) as oldest_bill,
        MIN(due_date) as earliest_due,
        SUM(CASE WHEN due_date IS NOT NULL AND due_date::date < CURRENT_DATE THEN amount::float ELSE 0 END) as overdue_amount,
        SUM(CASE WHEN due_date IS NULL OR due_date::date >= CURRENT_DATE THEN amount::float ELSE 0 END) as current_amount
      FROM netsuite_vendor_bills
      WHERE status IN ('Open', 'Approved', 'Pending Payment')
        AND vendor_name IS NOT NULL AND vendor_name != ''
      GROUP BY vendor_name
      ORDER BY total_owed ASC
    `),

    // 3. Aging buckets
    pool.query(`
      SELECT
        CASE
          WHEN due_date IS NULL THEN 'No Due Date'
          WHEN due_date::date >= CURRENT_DATE THEN 'Current'
          WHEN due_date::date >= CURRENT_DATE - 30 THEN '1-30 Past Due'
          WHEN due_date::date >= CURRENT_DATE - 60 THEN '31-60 Past Due'
          WHEN due_date::date >= CURRENT_DATE - 90 THEN '61-90 Past Due'
          ELSE '90+ Past Due'
        END as bucket,
        COUNT(*) as bill_count,
        SUM(amount::float) as total_amount
      FROM netsuite_vendor_bills
      WHERE status IN ('Open', 'Approved', 'Pending Payment')
      GROUP BY bucket
      ORDER BY
        CASE bucket
          WHEN '90+ Past Due' THEN 1
          WHEN '61-90 Past Due' THEN 2
          WHEN '31-60 Past Due' THEN 3
          WHEN '1-30 Past Due' THEN 4
          WHEN 'Current' THEN 5
          ELSE 6
        END
    `),

    // 4. All unpaid bills detail (for agent context)
    pool.query(`
      SELECT
        netsuite_internal_id as bill_id,
        document_number as bill_number,
        vendor_name,
        vendor_id,
        trandate as bill_date,
        due_date,
        amount::float as amount,
        status,
        memo,
        CASE
          WHEN due_date IS NOT NULL AND due_date::date < CURRENT_DATE
          THEN CURRENT_DATE - due_date::date
          ELSE 0
        END as days_overdue
      FROM netsuite_vendor_bills
      WHERE status IN ('Open', 'Approved', 'Pending Payment')
      ORDER BY due_date ASC NULLS LAST, trandate ASC
      LIMIT 200
    `),

    // 5. Bills from email agent (bills_due table)
    pool.query(`
      SELECT vendor_name, invoice_number, amount::float as amount, due_date, status, description
      FROM bills_due
      WHERE status = 'pending'
      ORDER BY due_date ASC
      LIMIT 50
    `).catch(() => ({ rows: [] })),

    // 6. Credit card / other payables from GL
    pool.query(`
      SELECT account, SUM(amount::float) as balance
      FROM general_ledger
      WHERE account_type = 'Credit Card'
      GROUP BY account
      ORDER BY balance ASC
    `).catch(() => ({ rows: [] })),

    // 7. Recent payments made (last 30 days)
    pool.query(`
      SELECT vendor_name, SUM(amount::float) as total_paid, COUNT(*) as payment_count
      FROM general_ledger
      WHERE account_type = 'Accounts Payable'
        AND amount > 0
        AND trandate >= CURRENT_DATE - INTERVAL '30 days'
        AND vendor_name IS NOT NULL
      GROUP BY vendor_name
      ORDER BY total_paid DESC
      LIMIT 20
    `).catch(() => ({ rows: [] })),
  ]);

  const cashAccounts = queries[0].rows;
  const vendorAging = queries[1].rows;
  const agingBuckets = queries[2].rows;
  const allBills = queries[3].rows;
  const emailBills = queries[4].rows;
  const creditCards = queries[5].rows;
  const recentPayments = queries[6].rows;

  const totalCash = cashAccounts.reduce((s: number, a: any) => s + (a.balance || 0), 0);
  const totalOwed = vendorAging.reduce((s: number, v: any) => s + (v.total_owed || 0), 0);
  const totalOverdue = vendorAging.reduce((s: number, v: any) => s + (v.overdue_amount || 0), 0);
  const totalCreditCard = creditCards.reduce((s: number, c: any) => s + Math.abs(c.balance || 0), 0);

  return {
    summary: {
      total_cash: totalCash,
      total_ap_owed: totalOwed,
      total_overdue: totalOverdue,
      total_credit_card: totalCreditCard,
      bill_count: allBills.length,
      vendor_count: vendorAging.length,
      cash_after_ap: totalCash + totalOwed, // totalOwed is negative
    },
    cash_accounts: cashAccounts,
    credit_cards: creditCards,
    aging_buckets: agingBuckets,
    vendor_aging: vendorAging,
    bills: allBills,
    email_bills: emailBills,
    recent_payments: recentPayments,
  };
}

// ============================================================
// GET — AP Snapshot
// ============================================================
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  try {
    const snapshot = await getAPSnapshot();
    return NextResponse.json({
      success: true,
      ...snapshot,
      duration: `${Date.now() - startTime}ms`,
    });
  } catch (err: any) {
    console.error('[AP Agent] Snapshot error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ============================================================
// POST — Ask Claude about AP / Generate ACH / Pay Bills
// ============================================================
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action, question, budget, bill_ids } = body;

    // ── Generate ACH CSV from selected bills ─────────────────
    if (action === 'generate_ach') {
      const result = await getBillsForACH({ include_open: true });
      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error }, { status: 500 });
      }

      const selectedBills = bill_ids
        ? result.bills.filter((b: any) => bill_ids.includes(b.bill_id))
        : result.bills;

      const csvLines = ['Payee ID,Amount,Addenda'];
      let csvTotal = 0;
      const skipped: string[] = [];

      for (const bill of selectedBills) {
        if (!bill.payee_id) { skipped.push(bill.bill_number); continue; }
        const addenda = `${bill.bill_number}${bill.memo ? ' - ' + bill.memo : ''}`.replace(/,/g, ' ');
        csvLines.push(`${bill.payee_id},${bill.amount.toFixed(2)},${addenda}`);
        csvTotal += bill.amount;
      }

      return NextResponse.json({
        success: true,
        csv: csvLines.join('\n'),
        filename: `ACH_SouthState_${new Date().toISOString().slice(0, 10)}.csv`,
        bill_count: selectedBills.length - skipped.length,
        total_amount: csvTotal,
        skipped_no_payee: skipped,
      });
    }

    // ── Ask Claude about AP ──────────────────────────────────
    const snapshot = await getAPSnapshot();

    // Fetch Mercury balance for payment context
    let mercuryInfo = '';
    try {
      const mercury = await getMercuryBalance();
      mercuryInfo = `
### MERCURY PAYMENT ACCOUNT
- Account: ${mercury.name}
- Available Balance: $${mercury.available.toLocaleString('en-US', { minimumFractionDigits: 2 })}
- Current Balance: $${mercury.current.toLocaleString('en-US', { minimumFractionDigits: 2 })}
**This is the account used for ACH vendor payments. Payment recommendations should not exceed the Mercury available balance unless the user plans to fund it first.**
`;
    } catch (mercErr) {
      mercuryInfo = '\n### MERCURY PAYMENT ACCOUNT\nUnable to fetch Mercury balance — account may not be set up yet.\n';
    }

    // Build context for Claude
    const apContext = `
## ACCOUNTS PAYABLE SNAPSHOT (as of ${new Date().toLocaleDateString()})
${mercuryInfo}

### CASH POSITION
${snapshot.cash_accounts.map((a: any) => `- ${a.account}: $${(a.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join('\n')}
**Total Cash Available: $${snapshot.summary.total_cash.toLocaleString('en-US', { minimumFractionDigits: 2 })}**

### CREDIT CARDS
${snapshot.credit_cards.length > 0 ? snapshot.credit_cards.map((c: any) => `- ${c.account}: $${Math.abs(c.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join('\n') : 'No credit card balances'}

### AP AGING SUMMARY
${snapshot.aging_buckets.map((b: any) => `- ${b.bucket}: ${b.bill_count} bills, $${(b.total_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join('\n')}
**Total AP Owed: $${Math.abs(snapshot.summary.total_ap_owed).toLocaleString('en-US', { minimumFractionDigits: 2 })}**
**Total Overdue: $${Math.abs(snapshot.summary.total_overdue).toLocaleString('en-US', { minimumFractionDigits: 2 })}**

### VENDOR BREAKDOWN (by total owed)
${snapshot.vendor_aging.map((v: any) =>
  `- ${v.vendor_name}: ${v.bill_count} bills, $${Math.abs(v.total_owed || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}${v.overdue_amount ? ` (OVERDUE: $${Math.abs(v.overdue_amount).toLocaleString('en-US', { minimumFractionDigits: 2 })})` : ''} | oldest: ${v.oldest_bill || 'N/A'} | due: ${v.earliest_due || 'N/A'}`
).join('\n')}

### ALL UNPAID BILLS (${snapshot.bills.length} bills)
${snapshot.bills.map((b: any) =>
  `| ${b.bill_number || 'N/A'} | ${b.vendor_name} | $${Math.abs(b.amount || 0).toFixed(2)} | Due: ${b.due_date || 'N/A'} | ${b.days_overdue > 0 ? b.days_overdue + ' days overdue' : 'Current'} | ${b.status} |`
).join('\n')}

### RECENT PAYMENTS (last 30 days)
${snapshot.recent_payments.map((p: any) => `- ${p.vendor_name}: $${(p.total_paid || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} (${p.payment_count} payments)`).join('\n')}

### BILLS TRACKED FROM EMAIL (pending)
${snapshot.email_bills.map((b: any) => `- ${b.vendor_name}: ${b.invoice_number || 'N/A'} $${(b.amount || 0).toFixed(2)} due ${b.due_date || 'N/A'}`).join('\n') || 'None'}
${budget ? `\n### USER BUDGET CONSTRAINT\nThe user wants to spend up to $${parseFloat(budget).toLocaleString('en-US', { minimumFractionDigits: 2 })} on AP this cycle.` : ''}
`;

    const systemPrompt = `You are the AP Manager for Cummin Landscape Supply, a landscape materials company.
You have full visibility into accounts payable, cash position, vendor bills, and the Mercury payment account.

Your job:
1. Answer questions about what we owe, who we should pay, and payment prioritization
2. When asked "what should we pay", recommend a payment run based on:
   - Overdue bills first (oldest first)
   - Vendor relationships (material suppliers are critical)
   - Mercury available balance (this is the account payments are sent from)
   - Budget constraints if specified
3. Format payment recommendations as a clear list with vendor, bill #, amount, and why
4. Show a running total against the Mercury balance so the user knows exactly how much is left after each payment
5. If the recommended total exceeds Mercury balance, say how much needs to be transferred from South State to cover it
6. Be concise and direct — this is an operational tool, not a report

Key vendors to know:
- Material suppliers (stone, sand, gravel, soil) are CRITICAL — late payment risks delivery stops
- Equipment vendors (Toyota, Nextran) — important but usually have terms
- Subcontractors (ADR, TQL, SLD Transport) — pay promptly to maintain fleet capacity
- Utilities/services — can usually wait if cash is tight

Always show dollar amounts. Always mention overdue bills prominently.
Payments are sent via ACH from the Mercury account. The user can fund Mercury from South State bank.`;

    const userMessage = question || 'Give me a summary of our AP position and what we should pay next.';

    const ctx = await getTenantContext();
    const claudeResult = await callAnthropic({
      feature: 'agent.ap',
      model: 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      system: systemPrompt,
      messages: [
        { role: 'user', content: apContext + '\n\n---\n\n' + userMessage },
      ],
      tenantId: ctx?.tenant.id,
      userId: ctx?.userId,
    });
    const answer = claudeResult.text || 'No response from Claude';

    return NextResponse.json({
      success: true,
      answer,
      snapshot: {
        summary: snapshot.summary,
        aging_buckets: snapshot.aging_buckets,
        cash_accounts: snapshot.cash_accounts,
        vendor_count: snapshot.vendor_aging.length,
        bill_count: snapshot.bills.length,
      },
      duration: `${Date.now() - startTime}ms`,
    });

  } catch (err: any) {
    console.error('[AP Agent] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
