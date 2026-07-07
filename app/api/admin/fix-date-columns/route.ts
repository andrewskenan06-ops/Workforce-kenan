import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Tables with date columns that may be stored as TEXT
// Maps table → { dateCol, additionalDateCols }
const TABLES_TO_FIX = [
  {
    table: 'deliveries_shipped_detail',
    dateCols: ['delivery_date', 'order_date', 'line_last_modified'],
  },
  {
    table: 'delivery_tat',
    dateCols: ['shipped_date', 'order_date', 'delivery_date'],
  },
  {
    table: 'production_data',
    dateCols: ['trandate'],
  },
  {
    table: 'fuel_bills',
    dateCols: ['trandate'],
  },
  {
    table: 'equipment_hours',
    dateCols: ['date'],
  },
  {
    table: 'marketing_data',
    dateCols: ['report_date'],
  },
  {
    table: 'google_search_console',
    dateCols: ['report_date'],
  },
];

export async function POST() {
  const client = await pool.connect();
  const results: any[] = [];

  try {
    for (const { table, dateCols } of TABLES_TO_FIX) {
      const tableResults: string[] = [];

      // Check if table exists
      const existsRes = await client.query(
        `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1)`,
        [table]
      );
      if (!existsRes.rows[0].exists) {
        results.push({ table, status: 'skipped', reason: 'table does not exist' });
        continue;
      }

      for (const col of dateCols) {
        try {
          // Check current column type
          const typeRes = await client.query(`
            SELECT data_type FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
          `, [table, col]);

          if (typeRes.rows.length === 0) {
            tableResults.push(`${col}: column does not exist, skipped`);
            continue;
          }

          const currentType = typeRes.rows[0].data_type;
          if (currentType === 'date') {
            tableResults.push(`${col}: already DATE, skipped`);
            continue;
          }

          // Step 1: Set empty strings and whitespace-only to NULL
          const nullified = await client.query(`
            UPDATE ${table} SET ${col} = NULL
            WHERE ${col}::TEXT = '' OR TRIM(${col}::TEXT) = '' OR ${col}::TEXT = 'null'
          `);
          tableResults.push(`${col}: nullified ${nullified.rowCount} empty values`);

          // Step 2: Convert remaining text dates to ISO format (handle NetSuite formats)
          // NetSuite sends "3/24/2026" or "3/24/2026 11:27 am" — convert to YYYY-MM-DD
          if (currentType === 'text' || currentType === 'character varying') {
            const converted = await client.query(`
              UPDATE ${table}
              SET ${col} = TO_CHAR(
                TO_DATE(SPLIT_PART(${col}, ' ', 1), 'MM/DD/YYYY'),
                'YYYY-MM-DD'
              )
              WHERE ${col} IS NOT NULL
                AND ${col} !~ '^\\d{4}-\\d{2}-\\d{2}'
                AND ${col} ~ '^\\d{1,2}/\\d{1,2}/\\d{4}'
            `);
            tableResults.push(`${col}: converted ${converted.rowCount} NetSuite-format dates to ISO`);
          }

          // Step 3: ALTER COLUMN to DATE (use NULLIF to handle any remaining empty strings)
          await client.query(`
            ALTER TABLE ${table}
            ALTER COLUMN ${col} TYPE DATE USING (
              CASE
                WHEN TRIM(${col}::TEXT) = '' THEN NULL
                WHEN ${col}::TEXT ~ '^\\d{4}-\\d{2}-\\d{2}' THEN ${col}::TEXT::DATE
                WHEN ${col}::TEXT ~ '^\\d{1,2}/\\d{1,2}/\\d{4}' THEN TO_DATE(SPLIT_PART(${col}::TEXT, ' ', 1), 'MM/DD/YYYY')
                ELSE NULL
              END
            )
          `);
          tableResults.push(`${col}: converted from ${currentType} to DATE`);

        } catch (colErr: any) {
          tableResults.push(`${col}: ERROR - ${colErr.message}`);
        }
      }

      results.push({ table, status: 'processed', details: tableResults });
    }
  } catch (err: any) {
    results.push({ error: err.message });
  } finally {
    client.release();
  }

  return NextResponse.json({ success: true, results });
}

// GET - dry run: show current column types without changing anything
export async function GET() {
  const client = await pool.connect();
  const audit: any[] = [];

  try {
    for (const { table, dateCols } of TABLES_TO_FIX) {
      const existsRes = await client.query(
        `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1)`,
        [table]
      );
      if (!existsRes.rows[0].exists) {
        audit.push({ table, exists: false });
        continue;
      }

      const colInfo: any[] = [];
      for (const col of dateCols) {
        const typeRes = await client.query(`
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
        `, [table, col]);

        if (typeRes.rows.length === 0) {
          colInfo.push({ column: col, exists: false });
          continue;
        }

        // Sample values and count empties
        const sampleRes = await client.query(`
          SELECT
            COUNT(*) AS total,
            COUNT(CASE WHEN ${col} IS NULL OR TRIM(${col}::TEXT) = '' THEN 1 END) AS empty_count,
            MAX(${col}::TEXT) AS max_val,
            MIN(CASE WHEN ${col} IS NOT NULL AND TRIM(${col}::TEXT) != '' THEN ${col}::TEXT END) AS min_val
          FROM ${table}
        `);

        colInfo.push({
          column: col,
          currentType: typeRes.rows[0].data_type,
          needsFix: typeRes.rows[0].data_type !== 'date',
          totalRows: parseInt(sampleRes.rows[0].total),
          emptyValues: parseInt(sampleRes.rows[0].empty_count),
          maxValue: sampleRes.rows[0].max_val,
          minValue: sampleRes.rows[0].min_val,
        });
      }

      audit.push({ table, exists: true, columns: colInfo });
    }
  } finally {
    client.release();
  }

  return NextResponse.json({ success: true, audit });
}
