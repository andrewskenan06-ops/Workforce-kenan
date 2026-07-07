import { NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

export const dynamic = 'force-dynamic';

const sql = neon(process.env.DATABASE_URL!);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  try {
    const channelBreakdown = await sql`
      SELECT 
        COALESCE(source, '(not set)') as source,
        COALESCE(medium, '(not set)') as medium,
        SUM(sessions) as sessions,
        SUM(users) as users,
        SUM(transactions) as transactions,
        SUM(revenue) as revenue
      FROM ga4_daily
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
      GROUP BY source, medium
      ORDER BY SUM(sessions) DESC
      LIMIT 20
    `;

    const topQueries = await sql`
      SELECT 
        query_text,
        total_clicks,
        total_impressions,
        CASE WHEN total_impressions > 0 
          THEN (total_clicks::float / total_impressions) * 100 
          ELSE 0 
        END as ctr
      FROM gsc_queries
      ORDER BY total_clicks DESC
      LIMIT 20
    `;

    return NextResponse.json({
      channels: channelBreakdown,
      topQueries
    });
  } catch (error) {
    console.error('Error fetching channels:', error);
    return NextResponse.json({ error: 'Failed to fetch channels' }, { status: 500 });
  }
}