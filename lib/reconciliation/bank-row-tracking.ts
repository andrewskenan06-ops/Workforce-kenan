// Helpers for updating the bank_statement_transactions ledger when a
// user takes an action on a bank row from the reconciliation UI.
//
// Keeps the write-back routes (create-check / create-bill-payment /
// create-deposit) from each repeating the same SQL.

import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export interface BankRowRef {
  bank_account?: string;
  fitid?: string;
  row_hash?: string;
}

/**
 * After a Check / BillPayment / Deposit is created in NetSuite via the
 * write-back flow, stamp the originating bank row so the next upload of
 * the same statement shows it as already handled — without needing a
 * NetSuite re-sync first.
 *
 * All three identifiers are optional so callers can pass whatever the UI
 * has; if we can't identify the row, we quietly no-op rather than
 * breaking the NS write. The NS record is the source of truth — this is
 * just a UX bookmark.
 */
export async function recordNsCreation(
  ref: BankRowRef,
  created: {
    ns_type: 'check' | 'bill_payment' | 'deposit';
    ns_id: string;
    ns_tranid?: string;
  }
): Promise<void> {
  if (!ref.bank_account || (!ref.fitid && !ref.row_hash)) return;
  try {
    if (ref.fitid) {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = 'created',
             created_ns_type = $3,
             created_ns_id = $4,
             created_ns_tranid = $5,
             created_at = NOW(),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND fitid = $2`,
        [ref.bank_account, ref.fitid, created.ns_type, created.ns_id, created.ns_tranid || null]
      );
    } else {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = 'created',
             created_ns_type = $3,
             created_ns_id = $4,
             created_ns_tranid = $5,
             created_at = NOW(),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
        [ref.bank_account, ref.row_hash, created.ns_type, created.ns_id, created.ns_tranid || null]
      );
    }
  } catch (e) {
    console.error('[recordNsCreation] bank row tracking failed (non-fatal):', e);
  }
}

/**
 * Mark a bank row as matched to an existing NS transaction (used when
 * the match engine or a manual link resolves a row — we don't want to
 * re-present it as new on the next upload).
 */
export async function recordBankRowMatch(
  ref: BankRowRef,
  nsId: string,
  nsType: string = 'existing'
): Promise<void> {
  if (!ref.bank_account || (!ref.fitid && !ref.row_hash)) return;
  try {
    if (ref.fitid) {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = 'matched',
             matched_ns_id = $3,
             matched_ns_type = $4,
             matched_at = NOW(),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND fitid = $2`,
        [ref.bank_account, ref.fitid, nsId, nsType]
      );
    } else {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = 'matched',
             matched_ns_id = $3,
             matched_ns_type = $4,
             matched_at = NOW(),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
        [ref.bank_account, ref.row_hash, nsId, nsType]
      );
    }
  } catch (e) {
    console.error('[recordBankRowMatch] bank row tracking failed (non-fatal):', e);
  }
}

/**
 * Stamp a bank row with a user-declared status (e.g. "I entered this in
 * NetSuite myself, don't show it as unmatched again"). Reversible — pass
 * 'new' to unmark.
 */
export async function setBankRowStatus(
  ref: BankRowRef,
  status: 'new' | 'reviewed' | 'manual_entered' | 'skip',
  notes?: string
): Promise<void> {
  if (!ref.bank_account || (!ref.fitid && !ref.row_hash)) return;
  try {
    if (ref.fitid) {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = $3,
             notes = COALESCE($4, notes),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND fitid = $2`,
        [ref.bank_account, ref.fitid, status, notes || null]
      );
    } else {
      await pool.query(
        `UPDATE bank_statement_transactions
         SET status = $3,
             notes = COALESCE($4, notes),
             last_seen_at = NOW()
         WHERE bank_account = $1 AND row_hash = $2 AND fitid IS NULL`,
        [ref.bank_account, ref.row_hash, status, notes || null]
      );
    }
  } catch (e) {
    console.error('[setBankRowStatus] bank row status update failed (non-fatal):', e);
  }
}
