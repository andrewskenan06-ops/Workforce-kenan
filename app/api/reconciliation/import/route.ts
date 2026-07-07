// /api/reconciliation/import — Bulk import bank/CC transactions from NetSuite CSV export
// Use for initial load, then rely on incremental sync going forward
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') { current += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { current += ch; }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === ',') { cells.push(current.trim()); current = ''; }
        else { current += ch; }
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

// Map CSV column headers to DB columns
const COLUMN_MAP: Record<string, string> = {
  'Internal ID': 'netsuite_internal_id',
  'Type': 'transaction_type',
  'Date': 'trandate',
  'Account': 'account',
  'Account Internal ID': 'account_internal_id',
  'Account Type': 'account_type',
  'Period': 'posting_period',
  'Amount': 'amount',
  'Document Number': 'document_number',
  'Last Modified': 'last_modified',
  'Cleared': 'cleared',
  'Created By': 'created_by',
  'Reconciled (c)': 'reconciled',
  'Reconcile Batch': 'reconcile_batch',
  'Reconcile Date': 'reconcile_date',
  'Reconcile Group': 'reconcile_group',
  'Matched': 'matched',
  'Matched Date': 'matched_date',
};

export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const mode = (formData.get('mode') as string) || 'replace'; // 'replace' or 'upsert'

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

    const text = await file.text();
    const allRows = parseCSV(text);
    if (allRows.length < 2) {
      return NextResponse.json({ error: 'CSV has insufficient data' }, { status: 400 });
    }

    const headers = allRows[0];
    const dataRows = allRows.slice(1);

    // Map CSV headers to DB columns
    const colIndices: { csvIndex: number; dbCol: string }[] = [];
    for (let i = 0; i < headers.length; i++) {
      const dbCol = COLUMN_MAP[headers[i]];
      if (dbCol) {
        colIndices.push({ csvIndex: i, dbCol });
      }
    }

    // Handle duplicate "Internal ID" columns — use first occurrence only
    const seen = new Set<string>();
    const uniqueColIndices = colIndices.filter(c => {
      if (seen.has(c.dbCol)) return false;
      seen.add(c.dbCol);
      return true;
    });

    if (uniqueColIndices.length === 0) {
      return NextResponse.json({
        error: 'No matching columns found. Expected headers: ' + Object.keys(COLUMN_MAP).join(', '),
        found_headers: headers,
      }, { status: 400 });
    }

    const client = await pool.connect();
    try {
      // Ensure table exists
      await client.query(`
        CREATE TABLE IF NOT EXISTS bank_cc_transactions (
          id SERIAL PRIMARY KEY,
          netsuite_internal_id TEXT,
          transaction_type TEXT,
          trandate TEXT,
          account TEXT,
          account_internal_id TEXT,
          account_type TEXT,
          posting_period TEXT,
          amount TEXT,
          document_number TEXT,
          last_modified TEXT,
          cleared TEXT,
          created_by TEXT,
          reconciled TEXT,
          reconcile_batch TEXT,
          reconcile_date TEXT,
          reconcile_group TEXT,
          matched TEXT,
          matched_date TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      // Add unique constraint if not exists
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_cc_ns_id ON bank_cc_transactions(netsuite_internal_id)
      `).catch(() => {}); // ignore if already exists

      if (mode === 'replace') {
        await client.query('DROP TABLE IF EXISTS bank_cc_transactions');
        await client.query(`
          CREATE TABLE bank_cc_transactions (
            id SERIAL PRIMARY KEY,
            netsuite_internal_id TEXT UNIQUE,
            transaction_type TEXT,
            trandate TEXT,
            account TEXT,
            account_internal_id TEXT,
            account_type TEXT,
            posting_period TEXT,
            amount TEXT,
            document_number TEXT,
            last_modified TEXT,
            cleared TEXT,
            created_by TEXT,
            reconciled TEXT,
            reconcile_batch TEXT,
            reconcile_date TEXT,
            reconcile_group TEXT,
            matched TEXT,
            matched_date TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
          )
        `);
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let errors = 0;

      for (const row of dataRows) {
        if (row.length < 3) { skipped++; continue; }

        const values: Record<string, string> = {};
        for (const { csvIndex, dbCol } of uniqueColIndices) {
          values[dbCol] = row[csvIndex] || '';
        }

        // Skip rows without internal ID
        if (!values.netsuite_internal_id) { skipped++; continue; }

        // Convert NetSuite date format (M/D/YYYY) for trandate
        if (values.trandate) {
          const parts = values.trandate.split('/');
          if (parts.length === 3) {
            values.trandate = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
          }
        }

        try {
          const dbCols = Object.keys(values);
          const dbVals = Object.values(values);
          const placeholders = dbVals.map((_, i) => `$${i + 1}`);

          await client.query(`
            INSERT INTO bank_cc_transactions (${dbCols.join(', ')})
            VALUES (${placeholders.join(', ')})
            ON CONFLICT (netsuite_internal_id) DO UPDATE SET
              ${dbCols.filter(c => c !== 'netsuite_internal_id').map(c => `${c} = EXCLUDED.${c}`).join(', ')},
              updated_at = NOW()
          `, dbVals);

          if (mode === 'replace') inserted++;
          else updated++;
        } catch (err: any) {
          errors++;
          if (errors <= 3) console.error('Import row error:', err.message, values.netsuite_internal_id);
        }
      }

      // Sample first row for debugging
      const sampleRow: Record<string, string> = {};
      if (dataRows.length > 0) {
        for (const { csvIndex, dbCol } of uniqueColIndices) {
          sampleRow[dbCol] = dataRows[0][csvIndex] || '';
        }
      }

      return NextResponse.json({
        success: true,
        mode,
        total_rows: dataRows.length,
        inserted: mode === 'replace' ? inserted : updated,
        skipped,
        errors,
        columns_mapped: uniqueColIndices.map(c => `${c.dbCol} (col ${c.csvIndex})`),
        sample_row: sampleRow,
        duration: `${Date.now() - startTime}ms`,
      });
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error('Import error:', error);
    return NextResponse.json({
      error: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
