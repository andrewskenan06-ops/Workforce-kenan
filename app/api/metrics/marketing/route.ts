import { NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

export const dynamic = 'force-dynamic';

const sql = neon(process.env.DATABASE_URL!);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  try {
    // Current period - Google Ads
    const googleAds = await sql`
      SELECT 
        COALESCE(SUM(cost), 0) as spend,
        COALESCE(SUM(clicks), 0) as clicks,
        COALESCE(SUM(impressions), 0) as impressions,
        COALESCE(SUM(conversions), 0) as conversions,
        COALESCE(SUM(conversion_value), 0) as revenue,
        CASE WHEN SUM(cost) > 0 THEN SUM(conversion_value) / SUM(cost) ELSE 0 END as roas,
        CASE WHEN SUM(clicks) > 0 THEN SUM(cost) / SUM(clicks) ELSE 0 END as cpc
      FROM google_ads
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Previous period - Google Ads
    const googleAdsPrev = await sql`
      SELECT 
        COALESCE(SUM(cost), 0) as spend,
        COALESCE(SUM(conversion_value), 0) as revenue,
        CASE WHEN SUM(cost) > 0 THEN SUM(conversion_value) / SUM(cost) ELSE 0 END as roas
      FROM google_ads
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days * 2}
        AND report_date < CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Current period - Facebook Ads
    const facebookAds = await sql`
      SELECT 
        COALESCE(SUM(spend), 0) as spend,
        COALESCE(SUM(clicks), 0) as clicks,
        COALESCE(SUM(impressions), 0) as impressions,
        COALESCE(SUM(conversions), 0) as conversions,
        COALESCE(SUM(conversion_value), 0) as revenue,
        CASE WHEN SUM(spend) > 0 THEN SUM(conversion_value) / SUM(spend) ELSE 0 END as roas,
        CASE WHEN SUM(clicks) > 0 THEN SUM(spend) / SUM(clicks) ELSE 0 END as cpc
      FROM facebook_ads
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Previous period - Facebook Ads
    const facebookAdsPrev = await sql`
      SELECT 
        COALESCE(SUM(spend), 0) as spend,
        COALESCE(SUM(conversion_value), 0) as revenue,
        CASE WHEN SUM(spend) > 0 THEN SUM(conversion_value) / SUM(spend) ELSE 0 END as roas
      FROM facebook_ads
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days * 2}
        AND report_date < CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Current period - GA4
    const ga4 = await sql`
      SELECT 
        COALESCE(SUM(sessions), 0) as sessions,
        COALESCE(SUM(total_users), 0) as users,
        COALESCE(SUM(transactions), 0) as transactions,
        COALESCE(SUM(purchase_revenue), 0) as revenue
      FROM ga4_metrics
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Previous period - GA4
    const ga4Prev = await sql`
      SELECT 
        COALESCE(SUM(sessions), 0) as sessions,
        COALESCE(SUM(transactions), 0) as transactions
      FROM ga4_metrics
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days * 2}
        AND report_date < CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Current period - GSC
    const gsc = await sql`
      SELECT 
        COALESCE(SUM(total_clicks), 0) as clicks,
        COALESCE(SUM(total_impressions), 0) as impressions,
        COALESCE(AVG(avg_ctr), 0) as ctr,
        COALESCE(AVG(avg_position), 0) as avg_position
      FROM gsc_daily_summary
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Previous period - GSC
    const gscPrev = await sql`
      SELECT COALESCE(SUM(total_clicks), 0) as clicks
      FROM gsc_daily_summary
      WHERE report_date >= CURRENT_DATE - INTERVAL '1 day' * ${days * 2}
        AND report_date < CURRENT_DATE - INTERVAL '1 day' * ${days}
    `;

    // Calculate totals
    const totalSpend = parseFloat(googleAds[0]?.spend || 0) + parseFloat(facebookAds[0]?.spend || 0);
    const totalRevenue = parseFloat(googleAds[0]?.revenue || 0) + parseFloat(facebookAds[0]?.revenue || 0);
    const blendedRoas = totalSpend > 0 ? totalRevenue / totalSpend : 0;

    const prevTotalSpend = parseFloat(googleAdsPrev[0]?.spend || 0) + parseFloat(facebookAdsPrev[0]?.spend || 0);
    const prevTotalRevenue = parseFloat(googleAdsPrev[0]?.revenue || 0) + parseFloat(facebookAdsPrev[0]?.revenue || 0);
    const prevBlendedRoas = prevTotalSpend > 0 ? prevTotalRevenue / prevTotalSpend : 0;

    return NextResponse.json({
      summary: {
        totalSpend,
        totalRevenue,
        blendedRoas,
        sessions: parseInt(ga4[0]?.sessions || 0),
        users: parseInt(ga4[0]?.users || 0),
        transactions: parseInt(ga4[0]?.transactions || 0),
        organicClicks: parseInt(gsc[0]?.clicks || 0),
      },
      previousPeriod: {
        totalSpend: prevTotalSpend,
        totalRevenue: prevTotalRevenue,
        blendedRoas: prevBlendedRoas,
        sessions: parseInt(ga4Prev[0]?.sessions || 0),
        transactions: parseInt(ga4Prev[0]?.transactions || 0),
        organicClicks: parseInt(gscPrev[0]?.clicks || 0),
      },
      googleAds: googleAds[0],
      facebookAds: facebookAds[0],
      ga4: ga4[0],
      gsc: gsc[0],
    });
  } catch (error) {
    console.error('Error fetching metrics:', error);
    return NextResponse.json({ error: 'Failed to fetch metrics' }, { status: 500 });
  }
}