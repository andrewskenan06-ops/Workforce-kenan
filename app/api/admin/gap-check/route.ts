import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const table = request.nextUrl.searchParams.get('table') || 'deliveries_shipped_detail';
  const dateCol = request.nextUrl.searchParams.get('dateCol') || 'delivery_date';
  const year = request.nextUrl.searchParams.get('year') || '2026';

  const client = await pool.connect();
  try {
    // Monthly row counts
    const monthly = await client.query(`
      SELECT
        TO_CHAR(${dateCol}, 'YYYY-MM') AS month,
        COUNT(*) AS row_count,
        MIN(${dateCol})::TEXT AS first_date,
        MAX(${dateCol})::TEXT AS last_date
      FROM ${table}
      WHERE EXTRACT(YEAR FROM ${dateCol}) = $1
      GROUP BY TO_CHAR(${dateCol}, 'YYYY-MM')
      ORDER BY month
    `, [parseInt(year)]);

    // Total for the year
    const total = await client.query(`
      SELECT COUNT(*) AS total, MIN(${dateCol})::TEXT AS first, MAX(${dateCol})::TEXT AS last
      FROM ${table}
      WHERE EXTRACT(YEAR FROM ${dateCol}) = $1
    `, [parseInt(year)]);

    // Overall table stats
    const overall = await client.query(`
      SELECT COUNT(*) AS total, MIN(${dateCol})::TEXT AS first, MAX(${dateCol})::TEXT AS last
      FROM ${table}
      WHERE ${dateCol} IS NOT NULL
    `);

    return NextResponse.json({
      table, dateCol, year,
      yearTotal: total.rows[0],
      monthly: monthly.rows,
      overall: overall.rows[0],
    });
  } finally {
    client.release();
  }
}
