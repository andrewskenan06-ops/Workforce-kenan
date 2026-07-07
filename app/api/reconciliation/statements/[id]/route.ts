// /api/reconciliation/statements/[id]
//
// PATCH  → edit an OPEN statement's period or ending balance.
//          Body: { period_end?, period_start?, ending_balance?, notes? }
//          Reconciled statements are immutable — caller must reopen
//          via /reconcile?reopen=true first.
//
// DELETE → discard an OPEN statement. Reconciled statements can't be
//          deleted directly (would orphan reconciled_statement_id on
//          bank rows). Reopen first to unlock the rows, then delete.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const statementId = Number(id);
    if (!Number.isFinite(statementId)) {
      return NextResponse.json({ success: false, error: 'invalid statement id' }, { status: 400 });
    }
    const body = await request.json();

    // Pull current row first so we can refuse edits on reconciled ones.
    const { rows: existing } = await pool.query<{ status: string }>(
      `SELECT status FROM reconciliation_statements WHERE id = $1`,
      [statementId]
    );
    if (!existing[0]) {
      return NextResponse.json({ success: false, error: 'statement not found' }, { status: 404 });
    }
    if (existing[0].status === 'reconciled') {
      return NextResponse.json({
        success: false,
        error: 'Cannot edit a reconciled statement. Reopen it first.',
      }, { status: 400 });
    }

    // Build a dynamic SET clause from whatever fields the caller sent.
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (body.period_end !== undefined) {
      sets.push(`period_end = $${sets.length + 1}::date`);
      values.push(String(body.period_end));
    }
    if (body.period_start !== undefined) {
      sets.push(`period_start = $${sets.length + 1}::date`);
      values.push(body.period_start ? String(body.period_start) : null);
    }
    if (body.ending_balance !== undefined) {
      const eb = Number(body.ending_balance);
      if (!Number.isFinite(eb)) {
        return NextResponse.json({ success: false, error: 'ending_balance must be numeric' }, { status: 400 });
      }
      sets.push(`ending_balance = $${sets.length + 1}::numeric`);
      values.push(eb);
    }
    if (body.notes !== undefined) {
      sets.push(`notes = $${sets.length + 1}`);
      values.push(body.notes ? String(body.notes) : null);
    }
    // Beginning balance is stored inside the extracted_data JSONB blob.
    // Merge in just that key so the rest of extraction stays intact
    // (transactions list, bank_name, etc.). Useful when Claude failed
    // to extract it and the user types it manually.
    if (body.beginning_balance !== undefined) {
      const bb = Number(body.beginning_balance);
      if (!Number.isFinite(bb)) {
        return NextResponse.json({ success: false, error: 'beginning_balance must be numeric' }, { status: 400 });
      }
      sets.push(`extracted_data = COALESCE(extracted_data, '{}'::jsonb) || jsonb_build_object('beginning_balance', $${sets.length + 1}::numeric)`);
      values.push(bb);
    }
    if (sets.length === 0) {
      return NextResponse.json({ success: false, error: 'no fields to update' }, { status: 400 });
    }
    sets.push(`updated_at = NOW()`);
    values.push(statementId);

    const { rows } = await pool.query(
      `UPDATE reconciliation_statements
       SET ${sets.join(', ')}
       WHERE id = $${values.length}
       RETURNING id, bank_account,
                 to_char(period_start, 'YYYY-MM-DD') as period_start,
                 to_char(period_end, 'YYYY-MM-DD') as period_end,
                 ending_balance::float as ending_balance,
                 status, plaid_statement_id`,
      values
    );
    return NextResponse.json({ success: true, statement: rows[0] });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const statementId = Number(id);
    if (!Number.isFinite(statementId)) {
      return NextResponse.json({ success: false, error: 'invalid statement id' }, { status: 400 });
    }

    const { rows: existing } = await pool.query<{ status: string }>(
      `SELECT status FROM reconciliation_statements WHERE id = $1`,
      [statementId]
    );
    if (!existing[0]) {
      return NextResponse.json({ success: false, error: 'statement not found' }, { status: 404 });
    }
    if (existing[0].status === 'reconciled') {
      return NextResponse.json({
        success: false,
        error: 'Cannot delete a reconciled statement. Reopen via /reconcile?reopen=true first.',
      }, { status: 400 });
    }

    await pool.query(`DELETE FROM reconciliation_statements WHERE id = $1`, [statementId]);
    return NextResponse.json({ success: true, deleted: statementId });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
