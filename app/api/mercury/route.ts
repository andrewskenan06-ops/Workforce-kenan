// /api/mercury — Mercury Banking API proxy
// Actions:
//   GET  ?action=balance        — Get Mercury account balance
//   GET  ?action=accounts       — List all Mercury accounts
//   GET  ?action=transactions   — Recent transactions (optional: account_id, limit, status)
//   GET  ?action=recipients     — List payment recipients
//   POST { action: 'send_payment', account_id, recipient_id, amount, note, bill_id }
//   POST { action: 'send_batch', account_id, payments: [...] }
//   POST { action: 'create_recipient', account_id, name, account_number, routing_number, account_type }

import { NextRequest, NextResponse } from 'next/server';
import {
  getAccounts,
  getBalance,
  getTransactions,
  getRecipients,
  createRecipient,
  sendPayment,
  sendPaymentBatch,
} from '@/lib/mercury-client';

// ============================================================
// GET — Read operations
// ============================================================

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');

  try {
    if (!action) {
      return NextResponse.json({
        success: false,
        error: 'Missing action parameter',
        available_actions: ['balance', 'accounts', 'transactions', 'recipients'],
      });
    }

    if (action === 'balance') {
      const balance = await getBalance();
      return NextResponse.json({
        success: true,
        ...balance,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    if (action === 'accounts') {
      const accounts = await getAccounts();
      return NextResponse.json({
        success: true,
        accounts,
        count: accounts.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    if (action === 'transactions') {
      const accountId = searchParams.get('account_id');
      if (!accountId) {
        // Auto-get from primary account
        const bal = await getBalance();
        const txns = await getTransactions(bal.accountId, {
          limit: parseInt(searchParams.get('limit') || '50'),
          status: searchParams.get('status') || undefined,
          start: searchParams.get('start') || undefined,
          end: searchParams.get('end') || undefined,
        });
        return NextResponse.json({
          success: true,
          account_id: bal.accountId,
          transactions: txns,
          count: txns.length,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      const txns = await getTransactions(accountId, {
        limit: parseInt(searchParams.get('limit') || '50'),
        status: searchParams.get('status') || undefined,
      });
      return NextResponse.json({
        success: true,
        account_id: accountId,
        transactions: txns,
        count: txns.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    if (action === 'recipients') {
      const accountId = searchParams.get('account_id');
      let acctId = accountId;
      if (!acctId) {
        const bal = await getBalance();
        acctId = bal.accountId;
      }
      const recipients = await getRecipients(acctId);
      return NextResponse.json({
        success: true,
        account_id: acctId,
        recipients,
        count: recipients.length,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    return NextResponse.json({
      success: false,
      error: `Unknown action: ${action}`,
      available_actions: ['balance', 'accounts', 'transactions', 'recipients'],
    });

  } catch (err: any) {
    console.error('[Mercury API] GET error:', err);
    return NextResponse.json(
      { success: false, error: err.message, duration: `${Date.now() - startTime}ms` },
      { status: 500 }
    );
  }
}

// ============================================================
// POST — Write operations (payments, recipients)
// ============================================================

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action } = body;

    if (!action) {
      return NextResponse.json({
        success: false,
        error: 'Missing action field',
        available_actions: ['send_payment', 'send_batch', 'create_recipient'],
      });
    }

    // ── Single ACH payment ──────────────────────────────────
    if (action === 'send_payment') {
      const { account_id, recipient_id, amount, note, bill_id } = body;

      if (!recipient_id || !amount) {
        return NextResponse.json(
          { success: false, error: 'recipient_id and amount are required' },
          { status: 400 }
        );
      }

      let acctId = account_id;
      if (!acctId) {
        const bal = await getBalance();
        acctId = bal.accountId;
      }

      const batchDate = new Date().toISOString().slice(0, 10);
      const result = await sendPayment(acctId, {
        recipientId: recipient_id,
        amount: parseFloat(amount),
        paymentMethod: 'ach',
        idempotencyKey: `cao-ap-${bill_id || Date.now()}-${batchDate}`,
        note: note || '',
      });

      return NextResponse.json({
        success: true,
        payment: result,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Batch ACH payments ──────────────────────────────────
    if (action === 'send_batch') {
      const { account_id, payments } = body;

      if (!payments || !Array.isArray(payments) || payments.length === 0) {
        return NextResponse.json(
          { success: false, error: 'payments array is required' },
          { status: 400 }
        );
      }

      let acctId = account_id;
      if (!acctId) {
        const bal = await getBalance();
        acctId = bal.accountId;
      }

      // Check balance before sending
      const balance = await getBalance();
      const totalAmount = payments.reduce((sum: number, p: any) => sum + (parseFloat(p.amount) || 0), 0);

      if (balance.available < totalAmount) {
        return NextResponse.json({
          success: false,
          error: `Insufficient funds. Available: $${balance.available.toFixed(2)}, Batch total: $${totalAmount.toFixed(2)}`,
          available: balance.available,
          required: totalAmount,
          shortfall: totalAmount - balance.available,
        }, { status: 400 });
      }

      const results = await sendPaymentBatch(acctId, payments);
      const succeeded = results.filter(r => r.success);
      const failed = results.filter(r => !r.success);

      return NextResponse.json({
        success: true,
        total_payments: payments.length,
        succeeded: succeeded.length,
        failed: failed.length,
        total_sent: succeeded.reduce((sum, r) => sum + (r.payment?.amount || 0), 0),
        results,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Create recipient (vendor payee) ─────────────────────
    if (action === 'create_recipient') {
      const { account_id, name, account_number, routing_number, account_type } = body;

      if (!name || !account_number || !routing_number) {
        return NextResponse.json(
          { success: false, error: 'name, account_number, and routing_number are required' },
          { status: 400 }
        );
      }

      let acctId = account_id;
      if (!acctId) {
        const bal = await getBalance();
        acctId = bal.accountId;
      }

      const recipient = await createRecipient(acctId, {
        name,
        paymentMethod: 'ach',
        electronicRoutingInfo: {
          accountNumber: account_number,
          routingNumber: routing_number,
          accountType: account_type || 'checking',
        },
      });

      return NextResponse.json({
        success: true,
        recipient,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    return NextResponse.json({
      success: false,
      error: `Unknown action: ${action}`,
      available_actions: ['send_payment', 'send_batch', 'create_recipient'],
    });

  } catch (err: any) {
    console.error('[Mercury API] POST error:', err);
    return NextResponse.json(
      { success: false, error: err.message, duration: `${Date.now() - startTime}ms` },
      { status: 500 }
    );
  }
}
