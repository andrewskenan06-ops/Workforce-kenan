import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.WEBSITE_DATABASE_URL });

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const table = searchParams.get('table');

  const client = await pool.connect();
  try {
    if (table) {
      // Get columns for a specific table
      const { rows: columns } = await client.query(`
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_name = $1 AND table_schema = 'public'
        ORDER BY ordinal_position
      `, [table]);

      // Get sample row
      const { rows: sample } = await client.query(`SELECT * FROM "${table}" LIMIT 1`);

      return NextResponse.json({ success: true, table, columns, sample: sample[0] || null });
    }

    // List all tables
    const { rows: tables } = await client.query(`
      SELECT table_name,
             (SELECT COUNT(*) FROM information_schema.columns c WHERE c.table_name = t.table_name AND c.table_schema = 'public') as column_count
      FROM information_schema.tables t
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    const results = [];
    for (const t of tables) {
      try {
        const { rows } = await client.query(`SELECT COUNT(*) as cnt FROM "${t.table_name}"`);
        results.push({ table: t.table_name, columns: t.column_count, rows: rows[0].cnt });
      } catch {
        results.push({ table: t.table_name, columns: t.column_count, rows: 'error' });
      }
    }

    return NextResponse.json({ success: true, tables: results });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  } finally {
    client.release();
  }
}
