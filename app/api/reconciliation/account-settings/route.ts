// /api/reconciliation/account-settings — per-NS-account preferences
// (excluded from home, hidden from agent, etc.). Backs the kebab
// menu on each account card. Excluded accounts disappear from the
// rec home and from the agent's "list accounts" view but the
// underlying NS data is untouched.
//
// GET                 → { settings: SettingsRow[] }
// POST { account, excluded? } → upsert one account's settings
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SETUP_SQL = `
CREATE TABLE IF NOT EXISTS bank_account_settings (
  account_name   TEXT PRIMARY KEY,
  excluded       BOOLEAN NOT NULL DEFAULT FALSE,
  notes          TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

async function ensureSchema(): Promise<void> {
  await pool.query(SETUP_SQL);
}

export async function GET() {
  try {
    await ensureSchema();
    const { rows } = await pool.query(
      `SELECT account_name, excluded, notes, updated_at
       FROM bank_account_settings
       ORDER BY account_name`
    );
    return NextResponse.json({ success: true, settings: rows });
  } catch (err: unknown) {
    console.error('[account-settings GET]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureSchema();
    const body = await request.json();
    const account = String(body.account || '').trim();
    if (!account) {
      return NextResponse.json({ success: false, error: 'account required' }, { status: 400 });
    }
    const excluded = typeof body.excluded === 'boolean' ? body.excluded : null;
    const notes = body.notes !== undefined ? (body.notes || null) : null;

    const { rows } = await pool.query(
      `INSERT INTO bank_account_settings (account_name, excluded, notes, updated_at)
       VALUES ($1, COALESCE($2, FALSE), $3, NOW())
       ON CONFLICT (account_name) DO UPDATE SET
         excluded = COALESCE($2, bank_account_settings.excluded),
         notes    = COALESCE($3, bank_account_settings.notes),
         updated_at = NOW()
       RETURNING *`,
      [account, excluded, notes]
    );
    return NextResponse.json({ success: true, setting: rows[0] });
  } catch (err: unknown) {
    console.error('[account-settings POST]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
