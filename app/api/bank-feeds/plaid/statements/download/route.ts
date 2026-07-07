// /api/bank-feeds/plaid/statements/download
//
// POST { statement_id }
//   → fetches the PDF from Plaid, uploads to Vercel Blob, stores the
//     public URL on plaid_statements.pdf_url. Idempotent — re-running
//     skips the Plaid call and returns the existing URL.
//
// Response: { success, pdf_url, bytes, cached: bool }
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import { decryptToken } from '@/lib/plaid/client';
import { downloadStatement } from '@/lib/plaid/statements';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const statementId = String(body.statement_id || '');
    if (!statementId) {
      return NextResponse.json({ success: false, error: 'statement_id required' }, { status: 400 });
    }

    // Load the statement row + its item's access token.
    const { rows } = await pool.query<{
      pdf_url: string | null;
      pdf_bytes: number | null;
      bank_account_label: string | null;
      period_end: string | null;
      access_token_enc: string;
      item_id: string;
    }>(
      `SELECT ps.pdf_url, ps.pdf_bytes, ps.bank_account_label,
              to_char(ps.period_end, 'YYYY-MM-DD') AS period_end,
              pi.access_token_enc, pi.item_id
       FROM plaid_statements ps
       JOIN plaid_items pi ON pi.item_id = ps.item_id
       WHERE ps.statement_id = $1`,
      [statementId]
    );
    const row = rows[0];
    if (!row) {
      return NextResponse.json({ success: false, error: 'statement not found in cache; run sync first' }, { status: 404 });
    }
    if (row.pdf_url) {
      return NextResponse.json({ success: true, pdf_url: row.pdf_url, bytes: row.pdf_bytes, cached: true });
    }

    // Pull the PDF bytes from Plaid.
    const token = decryptToken(row.access_token_enc);
    const pdf = await downloadStatement(token, statementId);

    // Push to Vercel Blob. Falls back to a data URL if the token isn't
    // configured — the same fallback shape uploadMedia uses, just
    // open-coded here because @vercel/blob's `put` accepts a Buffer
    // directly (no File needed).
    let pdfUrl: string;
    const safeAccount = (row.bank_account_label || 'unknown')
      .replace(/[^a-zA-Z0-9-]/g, '_').toLowerCase();
    const key = `bank-statements/${safeAccount}/${row.period_end || 'unknown'}-${statementId}.pdf`;

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const { put } = await import('@vercel/blob');
      const blob = await put(key, pdf, {
        access: 'public',
        token: process.env.BLOB_READ_WRITE_TOKEN,
        contentType: 'application/pdf',
      });
      pdfUrl = blob.url;
    } else {
      // Dev fallback — data URL. Works for one-off testing but big
      // PDFs will blow up the page. Configure BLOB_READ_WRITE_TOKEN.
      pdfUrl = `data:application/pdf;base64,${pdf.toString('base64')}`;
    }

    await pool.query(
      `UPDATE plaid_statements
       SET pdf_url = $1, pdf_bytes = $2, downloaded_at = NOW()
       WHERE statement_id = $3`,
      [pdfUrl, pdf.length, statementId]
    );

    return NextResponse.json({
      success: true,
      pdf_url: pdfUrl,
      bytes: pdf.length,
      cached: false,
    });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
