// /api/reconciliation/rules — learned/manual rules that turn a bank row
// pattern into a suggested NS entry. When /api/reconciliation/match is
// called, unmatched bank rows are scored against these rules and the UI
// can one-click "apply rule" to create the NS record with the right
// defaults.
//
// A rule is:
//   pattern (substring or regex, case-insensitive) ± amount range
//   -> action_kind (check | bill_payment | deposit | mark_matched | skip)
//   -> default vendor / account / memo
//
// Rules are scoped per bank_account so fees on the operating account
// don't fire on the savings account's statements.
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const SETUP_SQL = `
CREATE TABLE IF NOT EXISTS reconciliation_rules (
  id                 SERIAL PRIMARY KEY,
  bank_account       TEXT,
  name               TEXT,
  pattern            TEXT NOT NULL,
  pattern_kind       TEXT NOT NULL DEFAULT 'contains',
  amount_min         NUMERIC(14,2),
  amount_max         NUMERIC(14,2),
  action_kind        TEXT NOT NULL,
  default_vendor_id  TEXT,
  default_vendor_name TEXT,
  default_account_id TEXT,
  default_account_name TEXT,
  default_memo       TEXT,
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  match_count        INT NOT NULL DEFAULT 0,
  last_matched_at    TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recon_rules_account ON reconciliation_rules (bank_account, enabled);
`;

type ActionKind = 'check' | 'bill_payment' | 'deposit' | 'mark_matched' | 'skip';
type PatternKind = 'contains' | 'regex' | 'equals' | 'starts_with';

interface Rule {
  id: number;
  bank_account: string | null;
  name: string | null;
  pattern: string;
  pattern_kind: PatternKind;
  amount_min: number | null;
  amount_max: number | null;
  action_kind: ActionKind;
  default_vendor_id: string | null;
  default_vendor_name: string | null;
  default_account_id: string | null;
  default_account_name: string | null;
  default_memo: string | null;
  enabled: boolean;
  match_count: number;
  last_matched_at: string | null;
}

/**
 * Pure matcher used by both the CRUD route and /match. Exported shape
 * kept lean so /match can import it without widening its response.
 */
export function ruleMatches(rule: Pick<Rule, 'pattern' | 'pattern_kind' | 'amount_min' | 'amount_max' | 'enabled'>,
                            row: { description: string; amount: number }): boolean {
  if (!rule.enabled) return false;
  const desc = (row.description || '').toLowerCase();
  const pat = (rule.pattern || '').toLowerCase();
  if (!pat) return false;

  let hit = false;
  switch (rule.pattern_kind) {
    case 'equals':      hit = desc === pat; break;
    case 'starts_with': hit = desc.startsWith(pat); break;
    case 'regex':
      try { hit = new RegExp(rule.pattern, 'i').test(row.description || ''); }
      catch { hit = false; }
      break;
    case 'contains':
    default:            hit = desc.includes(pat); break;
  }
  if (!hit) return false;

  if (rule.amount_min != null && row.amount < Number(rule.amount_min)) return false;
  if (rule.amount_max != null && row.amount > Number(rule.amount_max)) return false;
  return true;
}

/**
 * Load all active rules for an account (plus global rules where
 * bank_account IS NULL). Callers (like /match) use this to score every
 * unmatched bank row. Failures bubble up as [] so a schema hiccup
 * doesn't block matching.
 */
export async function loadActiveRules(bankAccount: string): Promise<Rule[]> {
  try {
    await pool.query(SETUP_SQL);
    const { rows } = await pool.query<Rule>(
      `SELECT * FROM reconciliation_rules
       WHERE enabled = TRUE
         AND (bank_account IS NULL OR bank_account = $1)
       ORDER BY bank_account NULLS LAST, id`,
      [bankAccount]
    );
    return rows;
  } catch (err) {
    console.error('[rules.loadActiveRules]', err);
    return [];
  }
}

/**
 * Increment match_count so the UI can show which rules are pulling
 * their weight. Non-fatal — a failure here never breaks /match.
 */
export async function recordRuleHits(ruleIds: number[]): Promise<void> {
  if (!ruleIds.length) return;
  try {
    await pool.query(
      `UPDATE reconciliation_rules
       SET match_count = match_count + 1,
           last_matched_at = NOW()
       WHERE id = ANY($1::int[])`,
      [ruleIds]
    );
  } catch (err) {
    console.error('[rules.recordRuleHits]', err);
  }
}

export async function GET(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account') || null;
    const { rows } = account
      ? await pool.query<Rule>(
          `SELECT * FROM reconciliation_rules
           WHERE bank_account IS NULL OR bank_account = $1
           ORDER BY bank_account NULLS LAST, id DESC`,
          [account]
        )
      : await pool.query<Rule>(`SELECT * FROM reconciliation_rules ORDER BY id DESC`);
    return NextResponse.json({ success: true, rules: rows });
  } catch (err: unknown) {
    console.error('[rules GET]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const body = await request.json();
    const {
      id,
      bank_account = null,
      name = null,
      pattern,
      pattern_kind = 'contains',
      amount_min = null,
      amount_max = null,
      action_kind,
      default_vendor_id = null,
      default_vendor_name = null,
      default_account_id = null,
      default_account_name = null,
      default_memo = null,
      enabled = true,
    } = body;

    if (!pattern || typeof pattern !== 'string') {
      return NextResponse.json({ success: false, error: 'pattern required' }, { status: 400 });
    }
    if (!action_kind || !['check', 'bill_payment', 'deposit', 'mark_matched', 'skip'].includes(action_kind)) {
      return NextResponse.json({ success: false, error: 'action_kind invalid' }, { status: 400 });
    }

    if (id) {
      const { rows } = await pool.query<Rule>(
        `UPDATE reconciliation_rules SET
           bank_account = $2, name = $3, pattern = $4, pattern_kind = $5,
           amount_min = $6, amount_max = $7, action_kind = $8,
           default_vendor_id = $9, default_vendor_name = $10,
           default_account_id = $11, default_account_name = $12,
           default_memo = $13, enabled = $14, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id, bank_account, name, pattern, pattern_kind, amount_min, amount_max,
          action_kind, default_vendor_id, default_vendor_name,
          default_account_id, default_account_name, default_memo, enabled]
      );
      return NextResponse.json({ success: true, rule: rows[0] });
    }

    const { rows } = await pool.query<Rule>(
      `INSERT INTO reconciliation_rules (
         bank_account, name, pattern, pattern_kind, amount_min, amount_max,
         action_kind, default_vendor_id, default_vendor_name,
         default_account_id, default_account_name, default_memo, enabled
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [bank_account, name, pattern, pattern_kind, amount_min, amount_max,
        action_kind, default_vendor_id, default_vendor_name,
        default_account_id, default_account_name, default_memo, enabled]
    );
    return NextResponse.json({ success: true, rule: rows[0] });
  } catch (err: unknown) {
    console.error('[rules POST]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await pool.query(SETUP_SQL);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
    }
    await pool.query(`DELETE FROM reconciliation_rules WHERE id = $1`, [id]);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('[rules DELETE]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
