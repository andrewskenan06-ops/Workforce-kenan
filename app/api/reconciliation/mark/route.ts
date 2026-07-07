// /api/reconciliation/mark — Mark bank/CC transactions as matched or reconciled in NetSuite
import { NextRequest, NextResponse } from 'next/server';
import { markReconciled } from '@/lib/po-verification/netsuite-client';

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { transaction_ids, mark_type, batch_name, reconcile_date, group_name } = body;

    if (!transaction_ids?.length) {
      return NextResponse.json({ error: 'transaction_ids array required' }, { status: 400 });
    }

    if (!['matched', 'reconciled', 'unmatch', 'unreconcile'].includes(mark_type)) {
      return NextResponse.json({ error: 'mark_type must be: matched, reconciled, unmatch, unreconcile' }, { status: 400 });
    }

    const result = await markReconciled({
      transaction_ids,
      mark_type,
      batch_name,
      reconcile_date,
      group_name,
    });

    return NextResponse.json({
      ...result,
      duration: `${Date.now() - startTime}ms`,
    });
  } catch (error: any) {
    console.error('Mark reconciled error:', error);
    return NextResponse.json({
      error: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
