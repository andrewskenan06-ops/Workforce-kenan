// Journal Entries — list.
//
// GET /api/erp/journal-entries                        — filterable list
// GET /api/erp/journal-entries?source_type=X&source_id=Y  — find by doc
//
// Module gating: 'gl'.

import { NextResponse } from 'next/server';
import { withTenant } from '@/lib/api/erp';

export const runtime = 'nodejs';

interface JournalEntryRow {
  id: number;
  entry_number: string;
  entry_date: string;
  period_id: number | null;
  memo: string | null;
  source: string | null;
  source_type: string | null;
  source_id: string | null;
  status: string;
  total_debit: number;
  total_credit: number;
  posted_at: string | null;
  posted_by: string | null;
  created_at: string;
}

export const GET = withTenant('gl', async (req, { ctx, tsql }) => {
  const url = new URL(req.url);
  const sourceType = url.searchParams.get('source_type');
  const sourceId = url.searchParams.get('source_id');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const search = url.searchParams.get('q')?.trim() ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '200', 10) || 200, 1000);

  const pattern = `%${search}%`;

  const rows = await tsql<JournalEntryRow>`
    SELECT id, entry_number, entry_date, period_id, memo,
           source, source_type, source_id, status,
           total_debit, total_credit, posted_at, posted_by, created_at
    FROM journal_entries
    WHERE tenant_id = ${ctx.tenant.id}
      AND (${sourceType}::text IS NULL OR source_type = ${sourceType})
      AND (${sourceId}::text   IS NULL OR source_id = ${sourceId})
      AND (${from}::date       IS NULL OR entry_date >= ${from}::date)
      AND (${to}::date         IS NULL OR entry_date <= ${to}::date)
      AND (${search === ''}    OR entry_number ILIKE ${pattern} OR memo ILIKE ${pattern})
    ORDER BY entry_date DESC, id DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ journal_entries: rows, count: rows.length });
});
