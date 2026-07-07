// /api/reconciliation/clear-bank-data — wipe persisted bank rows for an
// account. Use when you've imported bad data and want a clean slate, or
// when old rows from prior months are cluttering the mirror.
//
// Modes:
//   all           — every persisted bank row for the account
//   older_than    — bank rows with posted_date < cutoff (YYYY-MM-DD)
//   status        — bank rows in a specific status ('skip','reviewed',etc)
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const { bank_account, mode, older_than, status, source_format, source_filename } = body as {
      bank_account?: string;
      mode?: 'all' | 'older_than' | 'status' | 'source';
      older_than?: string;
      status?: string;
      source_format?: string | null;
      source_filename?: string | null;
    };

    if (!bank_account) {
      return NextResponse.json({ success: false, error: 'bank_account required' }, { status: 400 });
    }
    if (!mode || !['all', 'older_than', 'status', 'source'].includes(mode)) {
      return NextResponse.json({ success: false, error: 'mode must be: all, older_than, status, source' }, { status: 400 });
    }

    let result;
    if (mode === 'all') {
      result = await pool.query(
        `DELETE FROM bank_statement_transactions WHERE bank_account = $1`,
        [bank_account]
      );
    } else if (mode === 'older_than') {
      if (!older_than) {
        return NextResponse.json({ success: false, error: 'older_than (YYYY-MM-DD) required' }, { status: 400 });
      }
      result = await pool.query(
        `DELETE FROM bank_statement_transactions
         WHERE bank_account = $1 AND posted_date < $2::date`,
        [bank_account, older_than]
      );
    } else if (mode === 'source') {
      // Purge a specific (source_format, source_filename) batch from
      // this account. Either param can be null-matching when the user
      // is cleaning up rows that were stored without a source tag.
      if (source_format === undefined && source_filename === undefined) {
        return NextResponse.json({
          success: false,
          error: 'mode=source requires source_format and/or source_filename',
        }, { status: 400 });
      }
      const clauses = ['bank_account = $1'];
      const params: (string | null)[] = [bank_account];
      if (source_format === null) {
        clauses.push('source_format IS NULL');
      } else if (source_format) {
        clauses.push(`source_format = $${params.length + 1}`);
        params.push(source_format);
      }
      if (source_filename === null) {
        clauses.push('source_filename IS NULL');
      } else if (source_filename) {
        clauses.push(`source_filename = $${params.length + 1}`);
        params.push(source_filename);
      }
      result = await pool.query(
        `DELETE FROM bank_statement_transactions WHERE ${clauses.join(' AND ')}`,
        params
      );
    } else {
      if (!status) {
        return NextResponse.json({ success: false, error: 'status required' }, { status: 400 });
      }
      result = await pool.query(
        `DELETE FROM bank_statement_transactions
         WHERE bank_account = $1 AND status = $2`,
        [bank_account, status]
      );
    }

    return NextResponse.json({
      success: true,
      deleted: result.rowCount,
      mode,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[clear-bank-data error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
