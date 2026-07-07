// /app/api/sync/marketing/ga4/route.ts
// Syncs Google Analytics 4 metrics to Neon database
// FIXED: Split into 2 API calls (max 10 metrics per request)

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

const GA4_PROPERTY_ID = '343406814';

async function getAccessToken(): Promise<string | null> {
  const clientId = process.env.CLIENT_ID_GOOGLE;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await response.json();
  return data.access_token || null;
}

async function runGA4Report(accessToken: string, startDate: string, endDate: string, metrics: string[]) {
  const requestBody = {
    dateRanges: [{
      startDate: startDate,
      endDate: endDate,
    }],
    dimensions: [{ name: 'date' }],
    metrics: metrics.map(m => ({ name: m })),
    orderBys: [{
      dimension: { dimensionName: 'date' },
      desc: false,
    }],
  };

  const response = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${GA4_PROPERTY_ID}:runReport`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    }
  );

  return response.json();
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  try {
    const accessToken = await getAccessToken();
    if (!accessToken) {
      return NextResponse.json({ error: 'Could not obtain Google access token' }, { status: 500 });
    }

    // Calculate date range
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1); // Yesterday
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // Split metrics into 2 requests (max 10 each)
    const metricsSet1 = [
      'totalUsers',
      'newUsers', 
      'activeUsers',
      'sessions',
      'engagedSessions',
      'sessionsPerUser',
      'screenPageViews',
      'screenPageViewsPerSession',
      'averageSessionDuration',
      'bounceRate',
    ];

    const metricsSet2 = [
      'engagementRate',
      'transactions',
      'purchaseRevenue',
      'ecommercePurchases',
      'addToCarts',
      'checkouts',
    ];

    // Run both reports
    const [data1, data2] = await Promise.all([
      runGA4Report(accessToken, startDateStr, endDateStr, metricsSet1),
      runGA4Report(accessToken, startDateStr, endDateStr, metricsSet2),
    ]);

    if (data1.error) {
      return NextResponse.json({ 
        error: 'GA4 API error (request 1)', 
        details: data1.error 
      }, { status: 500 });
    }

    if (data2.error) {
      return NextResponse.json({ 
        error: 'GA4 API error (request 2)', 
        details: data2.error 
      }, { status: 500 });
    }

    // Merge results by date
    const mergedData: Record<string, any> = {};

    // Process first dataset
    for (const row of data1.rows || []) {
      const dateRaw = row.dimensionValues[0].value;
      const reportDate = `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`;
      
      const v = row.metricValues;
      mergedData[reportDate] = {
        report_date: reportDate,
        total_users: parseInt(v[0]?.value || '0'),
        new_users: parseInt(v[1]?.value || '0'),
        active_users: parseInt(v[2]?.value || '0'),
        sessions: parseInt(v[3]?.value || '0'),
        engaged_sessions: parseInt(v[4]?.value || '0'),
        sessions_per_user: parseFloat(v[5]?.value || '0'),
        screen_page_views: parseInt(v[6]?.value || '0'),
        views_per_session: parseFloat(v[7]?.value || '0'),
        average_session_duration: parseFloat(v[8]?.value || '0'),
        bounce_rate: parseFloat(v[9]?.value || '0') * 100,
      };
    }

    // Process second dataset and merge
    for (const row of data2.rows || []) {
      const dateRaw = row.dimensionValues[0].value;
      const reportDate = `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`;
      
      const v = row.metricValues;
      if (mergedData[reportDate]) {
        mergedData[reportDate].engagement_rate = parseFloat(v[0]?.value || '0') * 100;
        mergedData[reportDate].transactions = parseInt(v[1]?.value || '0');
        mergedData[reportDate].purchase_revenue = parseFloat(v[2]?.value || '0');
        mergedData[reportDate].ecommerce_purchases = parseInt(v[3]?.value || '0');
        mergedData[reportDate].add_to_carts = parseInt(v[4]?.value || '0');
        mergedData[reportDate].checkouts = parseInt(v[5]?.value || '0');
      }
    }

    // Upsert to database
    let synced = 0;
    const errors: string[] = [];
    const processedData = Object.values(mergedData);

    for (const record of processedData) {
      // Calculate derived fields
      record.returning_users = record.total_users - record.new_users;
      record.conversion_rate = record.sessions > 0 ? (record.transactions / record.sessions) : 0;

      try {
        await sql`
          INSERT INTO ga4_metrics (
            report_date, total_users, new_users, returning_users, active_users,
            sessions, engaged_sessions, sessions_per_user, screen_page_views,
            views_per_session, average_session_duration, bounce_rate, engagement_rate,
            transactions, purchase_revenue, ecommerce_purchases, add_to_carts,
            checkouts, conversion_rate, updated_at
          ) VALUES (
            ${record.report_date}, ${record.total_users}, ${record.new_users},
            ${record.returning_users}, ${record.active_users}, ${record.sessions},
            ${record.engaged_sessions}, ${record.sessions_per_user}, ${record.screen_page_views},
            ${record.views_per_session}, ${record.average_session_duration},
            ${record.bounce_rate}, ${record.engagement_rate}, ${record.transactions},
            ${record.purchase_revenue}, ${record.ecommerce_purchases}, ${record.add_to_carts},
            ${record.checkouts}, ${record.conversion_rate}, NOW()
          )
          ON CONFLICT (report_date) DO UPDATE SET
            total_users = EXCLUDED.total_users,
            new_users = EXCLUDED.new_users,
            returning_users = EXCLUDED.returning_users,
            active_users = EXCLUDED.active_users,
            sessions = EXCLUDED.sessions,
            engaged_sessions = EXCLUDED.engaged_sessions,
            sessions_per_user = EXCLUDED.sessions_per_user,
            screen_page_views = EXCLUDED.screen_page_views,
            views_per_session = EXCLUDED.views_per_session,
            average_session_duration = EXCLUDED.average_session_duration,
            bounce_rate = EXCLUDED.bounce_rate,
            engagement_rate = EXCLUDED.engagement_rate,
            transactions = EXCLUDED.transactions,
            purchase_revenue = EXCLUDED.purchase_revenue,
            ecommerce_purchases = EXCLUDED.ecommerce_purchases,
            add_to_carts = EXCLUDED.add_to_carts,
            checkouts = EXCLUDED.checkouts,
            conversion_rate = EXCLUDED.conversion_rate,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`${record.report_date}: ${err.message}`);
      }
    }

    // Calculate totals for summary
    const totals = processedData.reduce((acc: any, d: any) => ({
      users: acc.users + d.total_users,
      sessions: acc.sessions + d.sessions,
      pageViews: acc.pageViews + d.screen_page_views,
      transactions: acc.transactions + d.transactions,
      revenue: acc.revenue + d.purchase_revenue,
    }), { users: 0, sessions: 0, pageViews: 0, transactions: 0, revenue: 0 });

    return NextResponse.json({
      success: true,
      source: 'ga4',
      propertyId: GA4_PROPERTY_ID,
      period: { startDate: startDateStr, endDate: endDateStr, days },
      synced,
      errors: errors.length > 0 ? errors : undefined,
      duration: `${Date.now() - startTime}ms`,
      totals: {
        users: totals.users.toLocaleString(),
        sessions: totals.sessions.toLocaleString(),
        pageViews: totals.pageViews.toLocaleString(),
        transactions: totals.transactions.toLocaleString(),
        revenue: `$${totals.revenue.toFixed(2)}`,
        conversionRate: totals.sessions > 0 
          ? `${((totals.transactions / totals.sessions) * 100).toFixed(2)}%` 
          : '0%',
      },
      sample: processedData.slice(-3).map((d: any) => ({
        date: d.report_date,
        users: d.total_users,
        sessions: d.sessions,
        transactions: d.transactions,
        revenue: `$${d.purchase_revenue.toFixed(2)}`,
        conversionRate: `${(d.conversion_rate * 100).toFixed(2)}%`,
      })),
    });

  } catch (error: any) {
    return NextResponse.json({ 
      error: 'Sync failed', 
      message: error.message 
    }, { status: 500 });
  }
}