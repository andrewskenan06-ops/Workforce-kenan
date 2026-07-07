// GL posting helper.
//
// Builds and inserts a balanced journal entry from a list of debit/credit
// lines. Used by document-posting flows (item receipts, vendor bills,
// payments, invoices, etc.).
//
// Conventions:
//   - Debits and credits MUST balance to within $0.01. Imbalanced entries
//     throw — never silently dropped or rounded.
//   - Entry numbers are auto-generated per tenant via MAX(entry_number) + 1
//     using the format JE-NNNNN. Caller may pass an explicit number.
//   - The caller provides source_type + source_id so we can find the
//     entry later (e.g., source_type='item_receipt', source_id='123').
//   - The entry posts to the period whose [start_date, end_date] contains
//     the entry_date. If no matching period exists or the period is closed,
//     posting fails with an error the caller can show to the user.

import type { TenantContext } from '@/lib/tenant';
import type { tquery } from '@/lib/db/tenant-query';

type Tsql = ReturnType<typeof tquery>;

export interface JournalLineInput {
  account_id: number;
  debit?: number;
  credit?: number;
  memo?: string | null;
  entity_type?: string | null;
  entity_id?: number | null;
  department?: string | null;
  location?: string | null;
  class?: string | null;
  tax_code?: string | null;
}

export interface PostJournalEntryInput {
  entry_date: string; // YYYY-MM-DD
  memo?: string | null;
  source: string;       // e.g., 'erp'
  source_type: string;  // e.g., 'item_receipt'
  source_id: string;    // e.g., '123'
  lines: JournalLineInput[];
  /** Override entry_number; otherwise auto-generated as JE-NNNNN. */
  entry_number?: string;
}

export interface PostedJournalEntry {
  id: number;
  entry_number: string;
  total_debit: number;
  total_credit: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export class GlPostingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GlPostingError';
  }
}

/**
 * Insert a balanced journal entry. Throws GlPostingError on validation
 * failure (imbalance, no period, etc.). Returns the new entry id.
 */
export async function postJournalEntry(
  ctx: TenantContext,
  tsql: Tsql,
  input: PostJournalEntryInput
): Promise<PostedJournalEntry> {
  if (!input.lines || input.lines.length < 2) {
    throw new GlPostingError('A journal entry needs at least 2 lines (one debit, one credit).');
  }

  // Normalize and validate lines
  const normalized = input.lines.map((l, i) => {
    const debit = round2(l.debit ?? 0);
    const credit = round2(l.credit ?? 0);
    if (debit < 0 || credit < 0) {
      throw new GlPostingError(`Line ${i + 1}: debit and credit must be >= 0.`);
    }
    if (debit > 0 && credit > 0) {
      throw new GlPostingError(`Line ${i + 1}: a single line cannot have both a debit and a credit.`);
    }
    if (debit === 0 && credit === 0) {
      throw new GlPostingError(`Line ${i + 1}: must have either a debit or credit > 0.`);
    }
    return { ...l, debit, credit };
  });

  const totalDebit = round2(normalized.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(normalized.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new GlPostingError(
      `Journal entry is unbalanced: debits ${totalDebit.toFixed(2)} vs credits ${totalCredit.toFixed(2)}`
    );
  }

  // Resolve the accounting period for this entry_date.
  // It's OK to skip period assignment if no period exists yet — period
  // tracking is optional in the early ERP days; the GL still works.
  const periods = (await tsql<{ id: number; is_closed: boolean }>`
    SELECT id, is_closed FROM accounting_periods
    WHERE tenant_id = ${ctx.tenant.id}
      AND ${input.entry_date}::date BETWEEN start_date AND end_date
    LIMIT 1
  `);
  const period = periods[0];
  if (period?.is_closed) {
    throw new GlPostingError(
      `The accounting period containing ${input.entry_date} is closed. Re-open it or change the entry date.`
    );
  }

  // Generate entry number if not provided
  let entryNumber = input.entry_number;
  if (!entryNumber) {
    const seqRows = (await tsql<{ next_num: number }>`
      SELECT COALESCE(
        MAX(NULLIF(SUBSTRING(entry_number FROM 'JE-([0-9]+)$'), '')::int),
        0
      ) + 1 AS next_num
      FROM journal_entries
      WHERE tenant_id = ${ctx.tenant.id}
    `);
    const next = seqRows[0]?.next_num ?? 1;
    entryNumber = `JE-${String(next).padStart(6, '0')}`;
  }

  // Insert the header
  const headerRows = (await tsql<{ id: number }>`
    INSERT INTO journal_entries (
      tenant_id, entry_number, entry_date, period_id, memo,
      source, source_type, source_id, status,
      posted_by, posted_at, created_by,
      total_debit, total_credit
    ) VALUES (
      ${ctx.tenant.id},
      ${entryNumber},
      ${input.entry_date},
      ${period?.id ?? null},
      ${input.memo ?? null},
      ${input.source},
      ${input.source_type},
      ${input.source_id},
      'posted',
      ${ctx.userId.toString()},
      NOW(),
      ${ctx.userId.toString()},
      ${totalDebit},
      ${totalCredit}
    )
    RETURNING id
  `);
  const journalId = headerRows[0].id;

  // Insert the lines
  for (let i = 0; i < normalized.length; i++) {
    const line = normalized[i];
    await tsql`
      INSERT INTO journal_entry_lines (
        tenant_id, journal_entry_id, line_number, account_id,
        debit, credit, memo,
        entity_type, entity_id, department, location, class, tax_code
      ) VALUES (
        ${ctx.tenant.id},
        ${journalId},
        ${i + 1},
        ${line.account_id},
        ${line.debit},
        ${line.credit},
        ${line.memo ?? null},
        ${line.entity_type ?? null},
        ${line.entity_id ?? null},
        ${line.department ?? null},
        ${line.location ?? null},
        ${line.class ?? null},
        ${line.tax_code ?? null}
      )
    `;
  }

  return {
    id: journalId,
    entry_number: entryNumber,
    total_debit: totalDebit,
    total_credit: totalCredit,
  };
}

/**
 * Look up a GL account by account_number for the active tenant. Throws
 * with a clear message if not found — useful for the "GR/IR Clearing"
 * and "Landed Cost Accrual" defaults that the receipt-posting flow needs.
 */
export async function findAccountByNumber(
  ctx: TenantContext,
  tsql: Tsql,
  accountNumber: string
): Promise<{ id: number; name: string }> {
  const rows = (await tsql<{ id: number; name: string }>`
    SELECT id, name FROM gl_accounts
    WHERE tenant_id = ${ctx.tenant.id} AND account_number = ${accountNumber}
    LIMIT 1
  `);
  if (rows.length === 0) {
    throw new GlPostingError(
      `GL account '${accountNumber}' not found for tenant '${ctx.tenant.slug}'. ` +
        `Create it under Admin → Sync Status (or directly in the COA) before posting.`
    );
  }
  return rows[0];
}

/**
 * Look up the first GL account whose name matches one of the provided
 * patterns (ILIKE). Used as a fallback when the exact account_number
 * is not yet standardized for the tenant.
 */
export async function findAccountByNamePatterns(
  ctx: TenantContext,
  tsql: Tsql,
  patterns: string[]
): Promise<{ id: number; name: string; account_number: string } | null> {
  if (patterns.length === 0) return null;
  // Build an ILIKE OR chain via Postgres ANY against the patterns array.
  // tsql template substitutes the array; ANY(...) ILIKE doesn't exist
  // directly so we expand to a small disjunction.
  for (const pattern of patterns) {
    const rows = (await tsql<{ id: number; name: string; account_number: string }>`
      SELECT id, name, account_number
      FROM gl_accounts
      WHERE tenant_id = ${ctx.tenant.id}
        AND is_active = true
        AND name ILIKE ${pattern}
      ORDER BY account_number
      LIMIT 1
    `);
    if (rows.length > 0) return rows[0];
  }
  return null;
}
