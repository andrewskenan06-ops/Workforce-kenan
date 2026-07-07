// /api/reconciliation/pull-plaid-statement
//
// POST { bank_account, statement_id? }
//
// One-click "pull statement from Plaid → parse with Claude → create
// reconciliation_statements row" flow. Mirrors /upload-statement but
// the PDF source is Plaid instead of a user file picker.
//
// Steps:
//   1. Look up the Plaid item access token for this statement.
//   2. If statement_id omitted, pick the most recent available
//      statement for the active bank_account.
//   3. Call Plaid /statements/download to get the PDF bytes.
//   4. Stash the PDF in plaid_statements.pdf_url (Vercel Blob) so
//      we don't re-download next time.
//   5. Send the PDF to Claude with the same extraction prompt as
//      /upload-statement.
//   6. Upsert reconciliation_statements with the extracted period +
//      ending balance + plaid_statement_id linkage.
//   7. Return the extracted preview for the UI to show.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { decryptToken } from '@/lib/plaid/client';
import { downloadStatement } from '@/lib/plaid/statements';
import { extractStatementFromPdf } from '@/lib/reconciliation/parse-statement-pdf';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const bankAccount = String(body.bank_account || '');
    const statementId = body.statement_id ? String(body.statement_id) : null;

    if (!bankAccount) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }

    // Resolve statement_id → access token. If the caller didn't
    // specify one, pick the most recent cached statement for the
    // account.
    type Row = {
      statement_id: string;
      item_id: string;
      access_token_enc: string;
      period_end: string | null;
      pdf_url: string | null;
    };
    const baseQuery = `
      SELECT ps.statement_id, ps.item_id, pi.access_token_enc,
             to_char(ps.period_end, 'YYYY-MM-DD') as period_end,
             ps.pdf_url
      FROM plaid_statements ps
      JOIN plaid_items pi ON pi.item_id = ps.item_id
      WHERE ps.bank_account_label = $1
    `;
    const { rows } = statementId
      ? await pool.query<Row>(
          `${baseQuery} AND ps.statement_id = $2 LIMIT 1`,
          [bankAccount, statementId]
        )
      : await pool.query<Row>(
          `${baseQuery} ORDER BY ps.period_end DESC NULLS LAST LIMIT 1`,
          [bankAccount]
        );
    const row = rows[0];
    if (!row) {
      return NextResponse.json({
        success: false,
        error: 'No Plaid statements cached for this account. Sync them first via /api/bank-feeds/plaid/statements (POST), or re-link the bank if statements product isn\'t enabled.',
      }, { status: 404 });
    }

    // Download the PDF if we don't have it cached. The
    // plaid_statements.pdf_url update keeps us idempotent for next
    // call.
    let pdfBuffer: Buffer;
    if (row.pdf_url) {
      // Use cached PDF — fetch from Blob.
      const res = await fetch(row.pdf_url);
      if (!res.ok) {
        // Fall through and re-download from Plaid if the blob is gone.
        pdfBuffer = await fetchAndCachePdf(row, bankAccount);
      } else {
        pdfBuffer = Buffer.from(await res.arrayBuffer());
      }
    } else {
      pdfBuffer = await fetchAndCachePdf(row, bankAccount);
    }

    const pdfBase64 = pdfBuffer.toString('base64');

    // Extract via shared tool-use parser — same code path as
    // /upload-statement so both flows produce identical shape.
    let extracted;
    let aiCost = 0;
    try {
      const ext = await extractStatementFromPdf({
        pdfBase64,
        feature: 'reconciliation.parse-statement.plaid',
      });
      extracted = ext.result;
      aiCost = ext.cost_usd;
    } catch (e) {
      return NextResponse.json({
        success: false,
        error: e instanceof Error ? e.message : 'Extraction failed',
      }, { status: 422 });
    }

    // Auto-compute period_start from prior reconciled if Claude
    // didn't surface it.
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

    // Upsert reconciliation_statements with the plaid_statement_id
    // linkage + full extracted_data so the modal can show what's on
    // the statement without re-parsing.
    const extractedData = {
      beginning_balance: extracted.beginning_balance,
      bank_name: extracted.bank_name,
      account_number_last4: extracted.account_number_last4,
      transactions: extracted.transactions,
      pdf_url: row.pdf_url,
      plaid_statement_id: row.statement_id,
      parsed_at: new Date().toISOString(),
    };

    const { rows: stmts } = await pool.query(
      `INSERT INTO reconciliation_statements
        (bank_account, period_start, period_end, ending_balance, status,
         plaid_statement_id, notes, extracted_data)
       VALUES ($1, $2::date, $3::date, $4::numeric, 'open', $5, $6, $7::jsonb)
       ON CONFLICT (tenant_id, bank_account, period_end) DO UPDATE SET
         ending_balance = EXCLUDED.ending_balance,
         period_start = COALESCE(EXCLUDED.period_start, reconciliation_statements.period_start),
         plaid_statement_id = COALESCE(EXCLUDED.plaid_statement_id, reconciliation_statements.plaid_statement_id),
         notes = COALESCE(EXCLUDED.notes, reconciliation_statements.notes),
         extracted_data = EXCLUDED.extracted_data,
         updated_at = NOW()
       RETURNING id, bank_account,
                 to_char(period_start, 'YYYY-MM-DD') as period_start,
                 to_char(period_end, 'YYYY-MM-DD') as period_end,
                 ending_balance::float as ending_balance,
                 status, plaid_statement_id`,
      [
        bankAccount, effectivePeriodStart, extracted.period_end, extracted.ending_balance,
        row.statement_id, `Pulled from Plaid statement ${row.statement_id}`,
        JSON.stringify(extractedData),
      ]
    );

    return NextResponse.json({
      success: true,
      statement: stmts[0],
      extracted: {
        period_start: extracted.period_start || null,
        period_end: extracted.period_end,
        beginning_balance: extracted.beginning_balance ?? null,
        ending_balance: extracted.ending_balance,
        bank_name: extracted.bank_name || null,
        account_number_last4: extracted.account_number_last4 || null,
        transaction_count: extracted.transactions?.length || 0,
        transactions_sample: (extracted.transactions || []).slice(0, 5),
      },
      plaid_statement_id: row.statement_id,
      pdf_url: row.pdf_url,
      ai_cost_usd: aiCost,
    });
  } catch (err) {
    console.error('[pull-plaid-statement] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

/** Pull a fresh PDF from Plaid, push to Blob, update plaid_statements.pdf_url. */
async function fetchAndCachePdf(
  row: { statement_id: string; access_token_enc: string },
  bankAccount: string
): Promise<Buffer> {
  const token = decryptToken(row.access_token_enc);
  const pdf = await downloadStatement(token, row.statement_id);

  // Stash in Blob (best-effort).
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const { put } = await import('@vercel/blob');
      const safeAccount = bankAccount.replace(/[^a-zA-Z0-9-]/g, '_').toLowerCase();
      const key = `bank-statements/${safeAccount}/plaid-${row.statement_id}.pdf`;
      const blob = await put(key, pdf, {
        access: 'public',
        token: process.env.BLOB_READ_WRITE_TOKEN,
        contentType: 'application/pdf',
      });
      await pool.query(
        `UPDATE plaid_statements
         SET pdf_url = $1, pdf_bytes = $2, downloaded_at = NOW()
         WHERE statement_id = $3`,
        [blob.url, pdf.length, row.statement_id]
      );
    } catch (e) {
      console.warn('[pull-plaid-statement] blob cache failed (continuing):', e);
    }
  }
  return pdf;
}
