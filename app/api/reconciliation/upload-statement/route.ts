// /api/reconciliation/upload-statement
//
// POST multipart/form-data: { file: <PDF>, bank_account: string }
//
// 1. Uploads the PDF to Vercel Blob (audit trail).
// 2. Calls extractStatementFromPdf (shared helper, tool-use mode) to
//    pull period_end, ending_balance, and the txn list.
// 3. Upserts reconciliation_statements with the extracted period +
//    balance.
// 4. Returns a preview so the UI can sanity-check before reconciling.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { extractStatementFromPdf } from '@/lib/reconciliation/parse-statement-pdf';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const bankAccount = String(formData.get('bank_account') || '');

    if (!bankAccount) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: 'file required' }, { status: 400 });
    }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      return NextResponse.json({ success: false, error: 'PDF expected' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const pdfBase64 = buffer.toString('base64');

    // Audit-trail upload to Vercel Blob — non-blocking on failure.
    let pdfUrl: string | null = null;
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      try {
        const { put } = await import('@vercel/blob');
        const safeAccount = bankAccount.replace(/[^a-zA-Z0-9-]/g, '_').toLowerCase();
        const key = `bank-statements/${safeAccount}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
        const blob = await put(key, buffer, {
          access: 'public',
          token: process.env.BLOB_READ_WRITE_TOKEN,
          contentType: 'application/pdf',
        });
        pdfUrl = blob.url;
      } catch (e) {
        console.warn('[upload-statement] Blob upload failed, continuing without storage:', e);
      }
    }

    // Extract via shared tool-use parser — no more "Claude returned
    // non-JSON" failures even on 200-txn statements.
    let extracted;
    try {
      const ext = await extractStatementFromPdf({
        pdfBase64,
        feature: 'reconciliation.parse-statement.upload',
      });
      extracted = ext.result;
    } catch (e) {
      return NextResponse.json({
        success: false,
        error: e instanceof Error ? e.message : 'Extraction failed',
      }, { status: 422 });
    }

    // Auto-compute period_start from prior reconciled statement if
    // Claude didn't surface one.
    let effectivePeriodStart: string | null = extracted.period_start || null;
    if (!effectivePeriodStart) {
      const { rows: prior } = await pool.query<{ next_day: string }>(
        `SELECT to_char(period_end + INTERVAL '1 day', 'YYYY-MM-DD') as next_day
         FROM reconciliation_statements
         WHERE bank_account = $1 AND status = 'reconciled' AND period_end < $2::date
         ORDER BY period_end DESC LIMIT 1`,
        [bankAccount, extracted.period_end]
      );
      if (prior[0]) effectivePeriodStart = prior[0].next_day;
    }

    // Persist the full extraction so the modal can display txns
    // without re-parsing the PDF. PDF URL stored in notes too.
    const extractedData = {
      beginning_balance: extracted.beginning_balance,
      bank_name: extracted.bank_name,
      account_number_last4: extracted.account_number_last4,
      transactions: extracted.transactions,
      pdf_url: pdfUrl,
      parsed_at: new Date().toISOString(),
    };

    const { rows: stmts } = await pool.query(
      `INSERT INTO reconciliation_statements
        (bank_account, period_start, period_end, ending_balance, status, notes, extracted_data)
       VALUES ($1, $2::date, $3::date, $4::numeric, 'open', $5, $6::jsonb)
       ON CONFLICT (tenant_id, bank_account, period_end) DO UPDATE SET
         ending_balance = EXCLUDED.ending_balance,
         period_start = COALESCE(EXCLUDED.period_start, reconciliation_statements.period_start),
         notes = COALESCE(EXCLUDED.notes, reconciliation_statements.notes),
         extracted_data = EXCLUDED.extracted_data,
         updated_at = NOW()
       RETURNING id, bank_account,
                 to_char(period_start, 'YYYY-MM-DD') as period_start,
                 to_char(period_end, 'YYYY-MM-DD') as period_end,
                 ending_balance::float as ending_balance,
                 status`,
      [
        bankAccount, effectivePeriodStart, extracted.period_end, extracted.ending_balance,
        pdfUrl ? `Uploaded PDF: ${pdfUrl}` : null,
        JSON.stringify(extractedData),
      ]
    );

    return NextResponse.json({
      success: true,
      statement: stmts[0],
      extracted: {
        period_start: extracted.period_start,
        period_end: extracted.period_end,
        beginning_balance: extracted.beginning_balance,
        ending_balance: extracted.ending_balance,
        bank_name: extracted.bank_name,
        account_number_last4: extracted.account_number_last4,
        transaction_count: extracted.transactions.length,
        transactions_sample: extracted.transactions.slice(0, 5),
      },
      pdf_url: pdfUrl,
    });
  } catch (err) {
    console.error('[upload-statement] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
