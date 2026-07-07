// /api/reconciliation/mark-row — user-declared status on a bank row.
// Use when the user has entered the NS record outside this app and
// wants the row to stop appearing as unmatched on the next upload.
import { NextRequest, NextResponse } from 'next/server';
import { setBankRowStatus } from '@/lib/reconciliation/bank-row-tracking';

type Status = 'new' | 'reviewed' | 'manual_entered' | 'skip';
const ALLOWED: Status[] = ['new', 'reviewed', 'manual_entered', 'skip'];

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const { bank_account, bank_fitid, bank_row_hash, status, notes } = body as {
      bank_account?: string;
      bank_fitid?: string;
      bank_row_hash?: string;
      status?: Status;
      notes?: string;
    };

    if (!bank_account) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (!bank_fitid && !bank_row_hash) {
      return NextResponse.json({ success: false, error: 'bank_fitid or bank_row_hash required' }, { status: 400 });
    }
    if (!status || !ALLOWED.includes(status)) {
      return NextResponse.json({ success: false, error: `status must be one of: ${ALLOWED.join(', ')}` }, { status: 400 });
    }

    await setBankRowStatus(
      { bank_account, fitid: bank_fitid, row_hash: bank_row_hash },
      status,
      notes
    );

    return NextResponse.json({
      success: true,
      status,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[mark-row error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
