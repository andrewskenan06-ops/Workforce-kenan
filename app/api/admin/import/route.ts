import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Allowed tables and their primary key
const ALLOWED_TABLES: Record<string, string> = {
  sales_orders:       'netsuite_internal_id',
  sales_order_detail: 'line_unique_key',
  general_ledger:     'line_unique_key',
  sales_by_item:      'line_unique_key',
};

// Date columns that need conversion
const DATE_COLS = new Set([
  'order_date','last_sale_date','date_created','last_modified',
  'trandate','shipped_date','delivery_date','check_date','work_date',
  'receive_date','report_date','action_start_date','phone_call_date',
  'incident_date','engagement_date','first_sale_date','first_order_date',
  'last_order_date','date_of_first_sale','date_of_last_sale',
]);

function coerceDate(v: any): string | null {
  if (!v || v === '') return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // M/D/YYYY or M/D/YYYY H:MM
  const parts = s.split(' ')[0].split('/');
  if (parts.length === 3) {
    const [m, d, y] = parts;
    return `${y.padStart(4,'0')}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;
  }
  return null;
}

export async function POST(request: NextRequest) {
  let body: { table: string; records: Record<string, any>[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { table, records } = body;

  if (!table || !ALLOWED_TABLES[table]) {
    return NextResponse.json(
      { error: `Table not allowed. Allowed: ${Object.keys(ALLOWED_TABLES).join(', ')}` },
      { status: 400 }
    );
  }
  if (!Array.isArray(records) || records.length === 0) {
    return NextResponse.json({ error: 'records must be a non-empty array' }, { status: 400 });
  }

  const keyCol = ALLOWED_TABLES[table];
  const client = await pool.connect();
  let inserted = 0, errors = 0;
  const errs: string[] = [];

  try {
    for (const raw of records) {
      // Coerce dates
      const rec: Record<string, any> = {};
      for (const [k, v] of Object.entries(raw)) {
        rec[k] = DATE_COLS.has(k) ? coerceDate(v) : (v === '' ? null : v);
      }

      if (!rec[keyCol]) { errors++; continue; }

      const cols   = Object.keys(rec);
      const vals   = Object.values(rec);
      const ph     = cols.map((_, i) => `$${i + 1}`).join(', ');
      const update = cols.filter(c => c !== keyCol).map(c => `${c} = EXCLUDED.${c}`).join(', ');

      try {
        await client.query(
          `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph})
           ON CONFLICT (${keyCol}) DO UPDATE SET ${update}`,
          vals
        );
        inserted++;
      } catch (e: any) {
        errors++;
        errs.push(`id=${rec[keyCol]}: ${e.message}`);
      }
    }
  } finally {
    client.release();
  }

  return NextResponse.json({
    success: true,
    table,
    total:    records.length,
    inserted,
    errors,
    ...(errs.length ? { errorSamples: errs.slice(0, 5) } : {}),
  });
}
