// Single Journal Entry — header + lines with account detail.
//
// GET /api/erp/journal-entries/:id

import { NextResponse } from 'next/server';
import { withTenant, validate } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface JournalEntryHeader {
  id: number;
  entry_number: string;
  entry_date: string;
  period_id: number | null;
  memo: string | null;
  source: string | null;
  source_type: string | null;
  source_id: string | null;
  status: string;
  is_reversing: boolean;
  reversed_by_id: number | null;
  total_debit: number;
  total_credit: number;
  posted_at: string | null;
  posted_by: string | null;
  created_by: string | null;
  created_at: string;
}

interface JournalEntryLine {
  id: number;
  line_number: number;
  account_id: number;
  account_number: string | null;
  account_name: string | null;
  account_type: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  entity_type: string | null;
  entity_id: number | null;
  department: string | null;
  location: string | null;
  class: string | null;
  tax_code: string | null;
}

function getIdParam(req: Request): number {
  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  return parseInt(segments[segments.length - 1], 10);
}

export const GET = withTenant('gl', async (req, { ctx, tsql }) => {
  const id = getIdParam(req);
  validate(Number.isFinite(id), 'invalid id');

  const headers = await tsql<JournalEntryHeader>`
    SELECT id, entry_number, entry_date, period_id, memo,
           source, source_type, source_id, status, is_reversing, reversed_by_id,
           total_debit, total_credit, posted_at, posted_by, created_by, created_at
    FROM journal_entries
    WHERE tenant_id = ${ctx.tenant.id} AND id = ${id}
    LIMIT 1
  `;
  if (headers.length === 0) {
    return NextResponse.json({ error: 'Journal entry not found' }, { status: 404 });
  }

  const lines = await tsql<JournalEntryLine>`
    SELECT jel.id, jel.line_number, jel.account_id,
           ga.account_number, ga.name AS account_name, ga.account_type,
           jel.debit, jel.credit, jel.memo,
           jel.entity_type, jel.entity_id, jel.department, jel.location, jel.class, jel.tax_code
    FROM journal_entry_lines jel
    LEFT JOIN gl_accounts ga ON ga.id = jel.account_id AND ga.tenant_id = jel.tenant_id
    WHERE jel.tenant_id = ${ctx.tenant.id} AND jel.journal_entry_id = ${id}
    ORDER BY jel.line_number
  `;

  return NextResponse.json({ journal_entry: headers[0], lines });
});
