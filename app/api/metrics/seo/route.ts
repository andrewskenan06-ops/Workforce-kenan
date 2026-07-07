import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');
  const type = searchParams.get('type') || 'summary';

  // GSC has ~2 day lag
  const endDate = new Date();
  endDate.setDate(endDate.getDate() - 2);
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days - 2);

  const prevEndDate = new Date(startDate);
  prevEndDate.setDate(prevEndDate.getDate() - 1);
  const prevStartDate = new Date(prevEndDate);
  prevStartDate.setDate(prevStartDate.getDate() - days);

  const endStr = endDate.toISOString().split('T')[0];
  const startStr = startDate.toISOString().split('T')[0];
  const prevEndStr = prevEndDate.toISOString().split('T')[0];
  const prevStartStr = prevStartDate.toISOString().split('T')[0];

  try {
    if (type === 'summary') {
      const [current, previous, daily, devices, categories] = await Promise.all([
        sql`
          SELECT
            COALESCE(SUM(total_clicks), 0) as clicks,
            COALESCE(SUM(total_impressions), 0) as impressions,
            CASE WHEN SUM(total_impressions) > 0
              THEN ROUND((SUM(total_clicks)::numeric / SUM(total_impressions)) * 100, 2)
              ELSE 0 END as ctr,
            ROUND(AVG(avg_position)::numeric, 1) as avg_position
          FROM gsc_daily_summary
          WHERE report_date BETWEEN ${startStr}::date AND ${endStr}::date
        `,
        sql`
          SELECT
            COALESCE(SUM(total_clicks), 0) as clicks,
            COALESCE(SUM(total_impressions), 0) as impressions,
            CASE WHEN SUM(total_impressions) > 0
              THEN ROUND((SUM(total_clicks)::numeric / SUM(total_impressions)) * 100, 2)
              ELSE 0 END as ctr,
            ROUND(AVG(avg_position)::numeric, 1) as avg_position
          FROM gsc_daily_summary
          WHERE report_date BETWEEN ${prevStartStr}::date AND ${prevEndStr}::date
        `,
        sql`
          SELECT
            report_date as date,
            total_clicks as clicks,
            total_impressions as impressions,
            avg_ctr as ctr,
            avg_position as position,
            desktop_clicks,
            mobile_clicks,
            tablet_clicks
          FROM gsc_daily_summary
          WHERE report_date BETWEEN ${startStr}::date AND ${endStr}::date
          ORDER BY report_date ASC
        `,
        sql`
          SELECT
            COALESCE(SUM(desktop_clicks), 0) as desktop,
            COALESCE(SUM(mobile_clicks), 0) as mobile,
            COALESCE(SUM(tablet_clicks), 0) as tablet
          FROM gsc_daily_summary
          WHERE report_date BETWEEN ${startStr}::date AND ${endStr}::date
        `,
        sql`
          SELECT
            query_category,
            COUNT(*) as query_count,
            COALESCE(SUM(total_clicks), 0) as total_clicks,
            COALESCE(SUM(total_impressions), 0) as total_impressions
          FROM gsc_queries
          WHERE query_category IS NOT NULL
          GROUP BY query_category
          ORDER BY total_clicks DESC
        `,
      ]);

      return NextResponse.json({
        success: true,
        period: { startDate: startStr, endDate: endStr, days },
        current: current[0],
        previous: previous[0],
        daily,
        devices: devices[0],
        categories,
      });
    }

    if (type === 'queries') {
      const category = searchParams.get('category');
      const queries = category
        ? await sql`
            SELECT query_text, query_category, product_category,
              total_clicks, total_impressions,
              CASE WHEN total_impressions > 0
                THEN ROUND((total_clicks::numeric / total_impressions) * 100, 2)
                ELSE 0 END as ctr,
              last_seen
            FROM gsc_queries
            WHERE query_category = ${parseInt(category)}
            ORDER BY total_clicks DESC
            LIMIT 100
          `
        : await sql`
            SELECT query_text, query_category, product_category,
              total_clicks, total_impressions,
              CASE WHEN total_impressions > 0
                THEN ROUND((total_clicks::numeric / total_impressions) * 100, 2)
                ELSE 0 END as ctr,
              last_seen
            FROM gsc_queries
            ORDER BY total_clicks DESC
            LIMIT 100
          `;

      return NextResponse.json({ success: true, queries });
    }

    if (type === 'pages') {
      const endDate2 = new Date();
      endDate2.setDate(endDate2.getDate() - 2);
      const startDate2 = new Date();
      startDate2.setDate(startDate2.getDate() - days - 2);

      const pages = await sql`
        SELECT
          landing_page,
          SUM(clicks) as total_clicks,
          SUM(impressions) as total_impressions,
          CASE WHEN SUM(impressions) > 0
            THEN ROUND((SUM(clicks)::numeric / SUM(impressions)) * 100, 2)
            ELSE 0 END as ctr,
          ROUND(AVG(position)::numeric, 1) as avg_position
        FROM gsc_performance
        WHERE report_date BETWEEN ${startDate2.toISOString().split('T')[0]}::date
          AND ${endDate2.toISOString().split('T')[0]}::date
        GROUP BY landing_page
        ORDER BY total_clicks DESC
        LIMIT 25
      `;

      return NextResponse.json({ success: true, pages });
    }

    return NextResponse.json({ error: 'Unknown type' }, { status: 400 });

  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
