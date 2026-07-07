import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { netsuite_internal_id, approved_rate } = body;
    console.log('[Rate Update] Request:', JSON.stringify(body));

    if (!netsuite_internal_id || approved_rate === undefined) {
      console.log('[Rate Update] REJECTED: missing fields', { netsuite_internal_id, approved_rate });
      return NextResponse.json(
        { success: false, error: 'netsuite_internal_id and approved_rate are required' },
        { status: 400 }
      );
    }

    const client = await pool.connect();
    try {
      // Store rate overrides in a separate table that survives full-replace syncs
      await client.query(`
        CREATE TABLE IF NOT EXISTS sub_contract_rate_overrides (
          netsuite_internal_id TEXT PRIMARY KEY,
          approved_rate NUMERIC,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      const result = await client.query(
        `INSERT INTO sub_contract_rate_overrides (netsuite_internal_id, approved_rate)
         VALUES ($1, $2)
         ON CONFLICT (netsuite_internal_id) DO UPDATE SET approved_rate = $2, updated_at = NOW()`,
        [netsuite_internal_id, approved_rate]
      );
      console.log('[Rate Update] Saved:', { netsuite_internal_id, approved_rate, rowCount: result.rowCount });

      return NextResponse.json({ success: true, netsuite_internal_id, approved_rate });
    } finally {
      client.release();
    }
  } catch (err: any) {
    console.error('[Rate Update] ERROR:', err.message, err.stack);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
