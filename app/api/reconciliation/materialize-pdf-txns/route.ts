// /api/reconciliation/materialize-pdf-txns
//
// POST { statement_id, pdf_indexes: number[] }
//
// Inserts the selected PDF-extracted transactions into
// bank_statement_transactions so the matcher / tie-out math treats
// them like any other bank row. Used when Plaid missed a transaction
// the statement shows — the user clicks "Add to matcher" on the
// statement-coverage panel and we materialize that row.
//
// Rows are tagged source_format='statement_pdf' so they're visually
// distinct in the grid and the user can filter them out if needed.
// Dedup via row_hash keyed on (statement_id, pdf_index, date,
// amount, description) so re-clicking the button doesn't duplicate.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import crypto from 'crypto';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

interface PdfTxn {
  date: string;
  description: string;
  amount: number;
}

function rowHash(statementId: number, idx: number, t: PdfTxn): string {
  const s = `pdf|${statementId}|${idx}|${t.date}|${t.amount.toFixed(2)}|${(t.description || '').toLowerCase().trim()}`;
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const statementId = Number(body.statement_id);
    const pdfIndexes: number[] = Array.isArray(body.pdf_indexes)
      ? body.pdf_indexes.map(Number).filter(Number.isFinite)
      : [];
    if (!statementId) {
      return NextResponse.json({ success: false, error: 'statement_id required' }, { status: 400 });
    }
    if (pdfIndexes.length === 0) {
      return NextResponse.json({ success: false, error: 'pdf_indexes (array) required' }, { status: 400 });
    }

    const { rows: stmts } = await pool.query<{
      id: number;
      bank_account: string;
      period_end: string;
      extracted_data: { transactions?: PdfTxn[] } | null;
    }>(
      `SELECT id, bank_account,
              to_char(period_end, 'YYYY-MM-DD') as period_end,
              extracted_data
       FROM reconciliation_statements
       WHERE id = $1 LIMIT 1`,
      [statementId]
    );
    const stmt = stmts[0];
    if (!stmt) {
      return NextResponse.json({ success: false, error: 'Statement not found' }, { status: 404 });
    }
    const allTxns: PdfTxn[] = Array.isArray(stmt.extracted_data?.transactions)
      ? stmt.extracted_data!.transactions!
      : [];
    if (allTxns.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'Statement has no extracted transactions to materialize',
      }, { status: 422 });
    }

    let inserted = 0;
    let skipped = 0;
    const errors: Array<{ pdf_index: number; error: string }> = [];

    for (const idx of pdfIndexes) {
      const t = allTxns[idx];
      if (!t || !t.date || !Number.isFinite(t.amount)) {
        errors.push({ pdf_index: idx, error: 'Out of range or malformed' });
        continue;
      }
      const hash = rowHash(stmt.id, idx, t);
      try {
        const res = await pool.query(
          `INSERT INTO bank_statement_transactions
             (bank_account, fitid, row_hash, posted_date, amount, description,
              reference, trn_type, balance, source_format, source_filename, status, notes)
           VALUES ($1, NULL, $2, $3::date, $4::numeric, $5, '', '', NULL,
                   'statement_pdf', $6, 'new', $7)
           ON CONFLICT (bank_account, row_hash) WHERE fitid IS NULL AND row_hash IS NOT NULL
           DO NOTHING`,
          [
            stmt.bank_account,
            hash,
            t.date,
            t.amount,
            t.description || '',
            `stmt:${stmt.period_end}:#${stmt.id}`,
            `From statement PDF #${stmt.id} (${stmt.period_end}), line ${idx + 1}. Materialized because Plaid did not deliver this transaction.`,
          ]
        );
        if (res.rowCount && res.rowCount > 0) inserted++;
        else skipped++;
      } catch (e) {
        errors.push({ pdf_index: idx, error: e instanceof Error ? e.message : String(e) });
      }
    }

    return NextResponse.json({
      success: true,
      inserted,
      skipped_existing: skipped,
      errors,
      bank_account: stmt.bank_account,
    });
  } catch (err) {
    console.error('[materialize-pdf-txns] error:', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
