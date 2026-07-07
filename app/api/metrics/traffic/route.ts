import { NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

export const dynamic = 'force-dynamic';

const sql = neon(process.env.DATABASE_URL!);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const days    = parseInt(searchParams.get('days') || '30');
  const prevDays = days * 2; // prior period window

  try {
    const [gscDaily, adsDaily, fbDaily, topQueries, topPages,
           prevGsc, prevAds, prevFb] = await Promise.all([
      // GSC organic — note 2-day lag
      sql`
        SELECT
          report_date,
          total_clicks      AS organic_clicks,
          total_impressions AS organic_impressions,
          avg_ctr,
          avg_position
        FROM gsc_daily_summary
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
        ORDER BY report_date
      `,
      // Google Ads paid search — current
      sql`
        SELECT
          report_date,
          SUM(clicks)           AS paid_search_clicks,
          SUM(impressions)      AS paid_search_impressions,
          SUM(cost)             AS paid_search_spend,
          SUM(conversions)      AS paid_search_conversions,
          SUM(conversion_value) AS paid_search_revenue
        FROM google_ads
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
        GROUP BY report_date
        ORDER BY report_date
      `,
      // Facebook / Meta paid social — current
      sql`
        SELECT
          report_date,
          SUM(clicks)           AS paid_social_clicks,
          SUM(impressions)      AS paid_social_impressions,
          SUM(spend)            AS paid_social_spend,
          SUM(conversions)      AS paid_social_conversions,
          SUM(conversion_value) AS paid_social_revenue
        FROM facebook_ads
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
        GROUP BY report_date
        ORDER BY report_date
      `,
      // Top search queries from GSC
      sql`
        SELECT
          query_text                                          AS query,
          query_category,
          product_category,
          total_clicks                                        AS clicks,
          total_impressions                                   AS impressions,
          CASE WHEN total_impressions > 0
            THEN ROUND((total_clicks::numeric / total_impressions) * 100, 2)
            ELSE 0 END                                        AS ctr,
          avg_position
        FROM gsc_queries
        WHERE last_seen >= CURRENT_DATE - INTERVAL '1 day' * ${days}
        ORDER BY total_clicks DESC
        LIMIT 50
      `,
      // Top landing pages
      sql`
        SELECT
          landing_page                                        AS page,
          SUM(clicks)                                         AS clicks,
          SUM(impressions)                                    AS impressions,
          AVG(position)                                       AS avg_position,
          CASE WHEN SUM(impressions) > 0
            THEN ROUND((SUM(clicks)::numeric / SUM(impressions)) * 100, 2)
            ELSE 0 END                                        AS ctr
        FROM gsc_performance
        WHERE date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
        GROUP BY landing_page
        ORDER BY clicks DESC
        LIMIT 20
      `,
      // ---- Prior period aggregates (same window shifted back) ----
      sql`
        SELECT
          SUM(total_clicks)      AS organic_clicks,
          SUM(total_impressions) AS organic_impressions
        FROM gsc_daily_summary
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${prevDays}
          AND report_date <  CURRENT_DATE - INTERVAL '1 day' * ${days}
      `,
      sql`
        SELECT
          SUM(clicks)           AS paid_search_clicks,
          SUM(cost)             AS paid_search_spend,
          SUM(conversions)      AS paid_search_conversions,
          SUM(conversion_value) AS paid_search_revenue
        FROM google_ads
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${prevDays}
          AND report_date <  CURRENT_DATE - INTERVAL '1 day' * ${days}
      `,
      sql`
        SELECT
          SUM(clicks)           AS paid_social_clicks,
          SUM(spend)            AS paid_social_spend,
          SUM(conversions)      AS paid_social_conversions,
          SUM(conversion_value) AS paid_social_revenue
        FROM facebook_ads
        WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${prevDays}
          AND report_date <  CURRENT_DATE - INTERVAL '1 day' * ${days}
      `,
    ]);

    // Merge daily data by date
    const dateMap = new Map<string, any>();

    for (const row of gscDaily) {
      const d = String(row.report_date).split('T')[0];
      dateMap.set(d, {
        date: d,
        organicClicks: parseInt(String(row.organic_clicks)) || 0,
        organicImpressions: parseInt(String(row.organic_impressions)) || 0,
        paidSearchClicks: 0, paidSearchSpend: 0, paidSearchConversions: 0, paidSearchRevenue: 0,
        paidSocialClicks: 0, paidSocialSpend: 0, paidSocialConversions: 0, paidSocialRevenue: 0,
      });
    }
    for (const row of adsDaily) {
      const d = String(row.report_date).split('T')[0];
      const e = dateMap.get(d) ?? { date: d, organicClicks: 0, organicImpressions: 0, paidSocialClicks: 0, paidSocialSpend: 0, paidSocialConversions: 0, paidSocialRevenue: 0 };
      dateMap.set(d, {
        ...e,
        paidSearchClicks: parseInt(String(row.paid_search_clicks)) || 0,
        paidSearchSpend: parseFloat(String(row.paid_search_spend)) || 0,
        paidSearchConversions: parseFloat(String(row.paid_search_conversions)) || 0,
        paidSearchRevenue: parseFloat(String(row.paid_search_revenue)) || 0,
      });
    }
    for (const row of fbDaily) {
      const d = String(row.report_date).split('T')[0];
      const e = dateMap.get(d) ?? { date: d, organicClicks: 0, organicImpressions: 0, paidSearchClicks: 0, paidSearchSpend: 0, paidSearchConversions: 0, paidSearchRevenue: 0 };
      dateMap.set(d, {
        ...e,
        paidSocialClicks: parseInt(String(row.paid_social_clicks)) || 0,
        paidSocialSpend: parseFloat(String(row.paid_social_spend)) || 0,
        paidSocialConversions: parseFloat(String(row.paid_social_conversions)) || 0,
        paidSocialRevenue: parseFloat(String(row.paid_social_revenue)) || 0,
      });
    }

    const daily = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    // Aggregate totals
    const t = daily.reduce((acc, d) => ({
      organicClicks:         acc.organicClicks         + d.organicClicks,
      paidSearchClicks:      acc.paidSearchClicks      + d.paidSearchClicks,
      paidSearchSpend:       acc.paidSearchSpend       + d.paidSearchSpend,
      paidSearchConversions: acc.paidSearchConversions + d.paidSearchConversions,
      paidSearchRevenue:     acc.paidSearchRevenue     + d.paidSearchRevenue,
      paidSocialClicks:      acc.paidSocialClicks      + d.paidSocialClicks,
      paidSocialSpend:       acc.paidSocialSpend       + d.paidSocialSpend,
      paidSocialConversions: acc.paidSocialConversions + d.paidSocialConversions,
      paidSocialRevenue:     acc.paidSocialRevenue     + d.paidSocialRevenue,
    }), {
      organicClicks: 0, paidSearchClicks: 0, paidSearchSpend: 0,
      paidSearchConversions: 0, paidSearchRevenue: 0,
      paidSocialClicks: 0, paidSocialSpend: 0,
      paidSocialConversions: 0, paidSocialRevenue: 0,
    });

    const totalClicks = t.organicClicks + t.paidSearchClicks + t.paidSocialClicks;
    const totalSpend  = t.paidSearchSpend + t.paidSocialSpend;

    // Build prior-period summary from the three aggregate queries
    const prevOrganicClicks      = parseInt(String(prevGsc[0]?.organic_clicks))          || 0;
    const prevPaidSearchClicks   = parseInt(String(prevAds[0]?.paid_search_clicks))      || 0;
    const prevPaidSearchSpend    = parseFloat(String(prevAds[0]?.paid_search_spend))     || 0;
    const prevPaidSearchConv     = parseFloat(String(prevAds[0]?.paid_search_conversions)) || 0;
    const prevPaidSearchRevenue  = parseFloat(String(prevAds[0]?.paid_search_revenue))   || 0;
    const prevPaidSocialClicks   = parseInt(String(prevFb[0]?.paid_social_clicks))       || 0;
    const prevPaidSocialSpend    = parseFloat(String(prevFb[0]?.paid_social_spend))      || 0;
    const prevPaidSocialConv     = parseFloat(String(prevFb[0]?.paid_social_conversions)) || 0;
    const prevPaidSocialRevenue  = parseFloat(String(prevFb[0]?.paid_social_revenue))    || 0;
    const prevTotalClicks = prevOrganicClicks + prevPaidSearchClicks + prevPaidSocialClicks;
    const prevTotalSpend  = prevPaidSearchSpend + prevPaidSocialSpend;

    return NextResponse.json({
      daily,
      summary: {
        ...t,
        totalClicks,
        totalSpend,
        organicShare:     totalClicks > 0 ? (t.organicClicks    / totalClicks) * 100 : 0,
        paidSearchShare:  totalClicks > 0 ? (t.paidSearchClicks / totalClicks) * 100 : 0,
        paidSocialShare:  totalClicks > 0 ? (t.paidSocialClicks / totalClicks) * 100 : 0,
        googleRoas:       t.paidSearchSpend > 0 ? t.paidSearchRevenue / t.paidSearchSpend : 0,
        googleCpc:        t.paidSearchClicks > 0 ? t.paidSearchSpend  / t.paidSearchClicks : 0,
        fbRoas:           t.paidSocialSpend  > 0 ? t.paidSocialRevenue / t.paidSocialSpend : 0,
        fbCpc:            t.paidSocialClicks > 0 ? t.paidSocialSpend   / t.paidSocialClicks : 0,
      },
      previousSummary: {
        organicClicks:         prevOrganicClicks,
        paidSearchClicks:      prevPaidSearchClicks,
        paidSearchSpend:       prevPaidSearchSpend,
        paidSearchConversions: prevPaidSearchConv,
        paidSearchRevenue:     prevPaidSearchRevenue,
        paidSocialClicks:      prevPaidSocialClicks,
        paidSocialSpend:       prevPaidSocialSpend,
        paidSocialConversions: prevPaidSocialConv,
        paidSocialRevenue:     prevPaidSocialRevenue,
        totalClicks:           prevTotalClicks,
        totalSpend:            prevTotalSpend,
      },
      queries: topQueries.map((r: any) => ({
        query:           r.query,
        category:        parseInt(String(r.query_category)) || 0,
        productCategory: r.product_category,
        clicks:          parseInt(String(r.clicks)) || 0,
        impressions:     parseInt(String(r.impressions)) || 0,
        ctr:             parseFloat(String(r.ctr)) || 0,
        avgPosition:     parseFloat(String(r.avg_position)) || 0,
      })),
      pages: topPages.map((r: any) => ({
        page:         r.page,
        clicks:       parseInt(String(r.clicks)) || 0,
        impressions:  parseInt(String(r.impressions)) || 0,
        avgPosition:  parseFloat(String(r.avg_position)) || 0,
        ctr:          parseFloat(String(r.ctr)) || 0,
      })),
    });
  } catch (error) {
    console.error('Traffic API error:', error);
    return NextResponse.json({ error: 'Failed to fetch traffic data' }, { status: 500 });
  }
}
