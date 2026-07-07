import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: Request) {
  try {
    const { netsuite_internal_id } = await request.json();

    if (!netsuite_internal_id) {
      return NextResponse.json(
        { success: false, error: 'netsuite_internal_id is required' },
        { status: 400 }
      );
    }

    const client = await pool.connect();
    try {
      await client.query(
        `UPDATE sub_contract SET cls_bill_number = '', has_sub_bill = '' WHERE netsuite_internal_id = $1`,
        [netsuite_internal_id]
      );
      return NextResponse.json({ success: true, netsuite_internal_id });
    } finally {
      client.release();
    }
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
