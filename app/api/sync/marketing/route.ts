// /app/api/sync/marketing/route.ts
// Direct Marketing APIs → Neon sync (Google Ads, GA4, Klaviyo, Facebook)

import { neon } from '@neondatabase/serverless';
import { NextRequest, NextResponse } from 'next/server';

const sql = neon(process.env.DATABASE_URL!);

// ============================================================
// GOOGLE OAUTH TOKEN REFRESH
// ============================================================
async function refreshGoogleToken(): Promise<string> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.CLIENT_ID_GOOGLE!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN!,
      grant_type: 'refresh_token',
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Google token refresh failed: ${error}`);
  }

  const data = await response.json();
  return data.access_token;
}

// ============================================================
// GOOGLE ADS SYNC
// ============================================================
async function syncGoogleAds(startDate: string, endDate: string): Promise<{ synced: number; errors: string[] }> {
  const errors: string[] = [];
  let synced = 0;

  try {
    const accessToken = await refreshGoogleToken();
    
    // Google Ads API v23
    const customerId = (process.env.GOOGLE_ADS_CUSTOMER_ID || '2825455259').replace(/-/g, '');
    
    const query = `
      SELECT 
        campaign.id,
        campaign.name,
        segments.date,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign 
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;

    const response = await fetch(
      `https://googleads.googleapis.com/v23/customers/${customerId}/googleAds:searchStream`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN!,
          'login-customer-id': process.env.GOOGLE_ADS_MANAGER_ID || '5974239754',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
      }
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Google Ads API error: ${error}`);
    }

    const data = await response.json();
    const results = data[0]?.results || [];

    for (const row of results) {
      try {
        const reportDate = row.segments.date;
        const campaignId = row.campaign.id;
        const uniqueKey = `${reportDate}-${campaignId}`;
        const costDollars = (row.metrics.costMicros || 0) / 1000000;
        const clicks = row.metrics.clicks || 0;
        const impressions = row.metrics.impressions || 0;

        await sql`
          INSERT INTO google_ads_daily (
            ads_unique_key, report_date, campaign_id, campaign_name,
            impressions, clicks, cost, conversions, conversion_value,
            ctr, cpc, updated_at
          ) VALUES (
            ${uniqueKey}, ${reportDate}, ${campaignId}, ${row.campaign.name},
            ${impressions}, ${clicks}, ${costDollars},
            ${row.metrics.conversions || 0}, ${row.metrics.conversionsValue || 0},
            ${impressions > 0 ? clicks / impressions : 0},
            ${clicks > 0 ? costDollars / clicks : 0},
            NOW()
          )
          ON CONFLICT (ads_unique_key) DO UPDATE SET
            campaign_name = EXCLUDED.campaign_name,
            impressions = EXCLUDED.impressions,
            clicks = EXCLUDED.clicks,
            cost = EXCLUDED.cost,
            conversions = EXCLUDED.conversions,
            conversion_value = EXCLUDED.conversion_value,
            ctr = EXCLUDED.ctr,
            cpc = EXCLUDED.cpc,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`Google Ads row: ${err.message}`);
      }
    }
  } catch (err: any) {
    errors.push(`Google Ads API: ${err.message}`);
  }

  return { synced, errors };
}

// ============================================================
// GA4 SYNC
// ============================================================
async function syncGA4(startDate: string, endDate: string): Promise<{ synced: number; errors: string[] }> {
  const errors: string[] = [];
  let synced = 0;

  try {
    const accessToken = await refreshGoogleToken();
    const propertyId = process.env.GA4_PROPERTY_ID || '343406814';

    const response = await fetch(
      `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateRanges: [{ startDate, endDate }],
          dimensions: [
            { name: 'date' },
            { name: 'sessionSource' },
            { name: 'sessionMedium' },
            { name: 'sessionCampaignName' },
          ],
          metrics: [
            { name: 'sessions' },
            { name: 'totalUsers' },
            { name: 'newUsers' },
            { name: 'screenPageViews' },
            { name: 'transactions' },
            { name: 'purchaseRevenue' },
            { name: 'bounceRate' },
            { name: 'averageSessionDuration' },
          ],
          limit: 10000,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`GA4 API error: ${error}`);
    }

    const data = await response.json();
    const rows = data.rows || [];

    for (const row of rows) {
      try {
        const dims = row.dimensionValues;
        const mets = row.metricValues;
        
        // Format date from YYYYMMDD to YYYY-MM-DD
        const rawDate = dims[0].value;
        const reportDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
        
        const source = dims[1].value || '(direct)';
        const medium = dims[2].value || '(none)';
        const campaign = dims[3].value || '(not set)';
        const uniqueKey = `${reportDate}-${source}-${medium}`;

        await sql`
          INSERT INTO ga4_daily (
            ga4_unique_key, report_date, source, medium, campaign,
            sessions, users, new_users, page_views, transactions, revenue,
            bounce_rate, avg_session_duration, updated_at
          ) VALUES (
            ${uniqueKey}, ${reportDate}, ${source}, ${medium}, ${campaign},
            ${parseInt(mets[0].value) || 0}, ${parseInt(mets[1].value) || 0},
            ${parseInt(mets[2].value) || 0}, ${parseInt(mets[3].value) || 0},
            ${parseInt(mets[4].value) || 0}, ${parseFloat(mets[5].value) || 0},
            ${parseFloat(mets[6].value) || 0}, ${parseFloat(mets[7].value) || 0},
            NOW()
          )
          ON CONFLICT (ga4_unique_key) DO UPDATE SET
            campaign = EXCLUDED.campaign,
            sessions = EXCLUDED.sessions,
            users = EXCLUDED.users,
            new_users = EXCLUDED.new_users,
            page_views = EXCLUDED.page_views,
            transactions = EXCLUDED.transactions,
            revenue = EXCLUDED.revenue,
            bounce_rate = EXCLUDED.bounce_rate,
            avg_session_duration = EXCLUDED.avg_session_duration,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`GA4 row: ${err.message}`);
      }
    }
  } catch (err: any) {
    errors.push(`GA4 API: ${err.message}`);
  }

  return { synced, errors };
}

// ============================================================
// KLAVIYO SYNC
// ============================================================
async function syncKlaviyo(startDate: string, endDate: string): Promise<{ synced: number; errors: string[] }> {
  const errors: string[] = [];
  let synced = 0;

  try {
    // Klaviyo metric aggregates endpoint
    const response = await fetch('https://a.klaviyo.com/api/metric-aggregates/', {
      method: 'POST',
      headers: {
        'Authorization': `Klaviyo-API-Key ${process.env.KLAVIYO_API}`,
        'Content-Type': 'application/json',
        'revision': '2024-02-15',
      },
      body: JSON.stringify({
        data: {
          type: 'metric-aggregate',
          attributes: {
            metric_id: 'XXXXX', // Replace with actual metric IDs
            measurements: ['count', 'sum_value'],
            interval: 'day',
            filter: [
              'greater-or-equal(datetime,' + startDate + 'T00:00:00)',
              'less-than(datetime,' + endDate + 'T23:59:59)',
            ],
          },
        },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Klaviyo API error: ${error}`);
    }

    const data = await response.json();
    const results = data.data?.attributes?.data || [];

    for (const day of results) {
      try {
        const reportDate = day.dimensions?.datetime?.split('T')[0];
        if (!reportDate) continue;

        await sql`
          INSERT INTO klaviyo_daily (
            klaviyo_unique_key, report_date, emails_sent, emails_delivered,
            emails_opened, emails_clicked, unsubscribes, bounces, revenue,
            open_rate, click_rate, updated_at
          ) VALUES (
            ${reportDate}, ${reportDate}, ${day.measurements?.sent || 0},
            ${day.measurements?.delivered || 0}, ${day.measurements?.opened || 0},
            ${day.measurements?.clicked || 0}, ${day.measurements?.unsubscribed || 0},
            ${day.measurements?.bounced || 0}, ${day.measurements?.revenue || 0},
            ${day.measurements?.open_rate || 0}, ${day.measurements?.click_rate || 0},
            NOW()
          )
          ON CONFLICT (klaviyo_unique_key) DO UPDATE SET
            emails_sent = EXCLUDED.emails_sent,
            emails_delivered = EXCLUDED.emails_delivered,
            emails_opened = EXCLUDED.emails_opened,
            emails_clicked = EXCLUDED.emails_clicked,
            unsubscribes = EXCLUDED.unsubscribes,
            bounces = EXCLUDED.bounces,
            revenue = EXCLUDED.revenue,
            open_rate = EXCLUDED.open_rate,
            click_rate = EXCLUDED.click_rate,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`Klaviyo row: ${err.message}`);
      }
    }
  } catch (err: any) {
    errors.push(`Klaviyo API: ${err.message}`);
  }

  return { synced, errors };
}

// ============================================================
// FACEBOOK ADS SYNC
// ============================================================
async function syncFacebookAds(startDate: string, endDate: string): Promise<{ synced: number; errors: string[] }> {
  const errors: string[] = [];
  let synced = 0;

  try {
    const adAccountId = process.env.FACEBOOK_AD_ACCOUNT_ID || '1021549172757318';
    
    const fbToken = process.env.FACEBOOK_ACCESS_TOKEN || process.env.FACEBOOK_API_TOKEN;
    const fields = 'campaign_id,campaign_name,impressions,clicks,spend,reach,cpm,cpc,ctr';
    const params = new URLSearchParams({
      fields,
      time_range: JSON.stringify({ since: startDate, until: endDate }),
      time_increment: '1',
      level: 'campaign',
      access_token: fbToken!,
    });
    const url = `https://graph.facebook.com/v18.0/act_${adAccountId}/insights?${params}`;

    const response = await fetch(url);

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Facebook API error: ${error}`);
    }

    const data = await response.json();
    const results = data.data || [];

    for (const row of results) {
      try {
        const reportDate = row.date_start;
        const uniqueKey = `${reportDate}-${row.campaign_id}`;

        await sql`
          INSERT INTO facebook_ads_daily (
            fb_unique_key, report_date, campaign_id, campaign_name,
            impressions, clicks, spend, reach, cpm, cpc, ctr,
            conversions, conversion_value, updated_at
          ) VALUES (
            ${uniqueKey}, ${reportDate}, ${row.campaign_id}, ${row.campaign_name},
            ${parseInt(row.impressions) || 0}, ${parseInt(row.clicks) || 0},
            ${parseFloat(row.spend) || 0}, ${parseInt(row.reach) || 0},
            ${parseFloat(row.cpm) || 0}, ${parseFloat(row.cpc) || 0},
            ${parseFloat(row.ctr) || 0},
            ${row.conversions || 0}, ${row.conversion_value || 0},
            NOW()
          )
          ON CONFLICT (fb_unique_key) DO UPDATE SET
            campaign_name = EXCLUDED.campaign_name,
            impressions = EXCLUDED.impressions,
            clicks = EXCLUDED.clicks,
            spend = EXCLUDED.spend,
            reach = EXCLUDED.reach,
            cpm = EXCLUDED.cpm,
            cpc = EXCLUDED.cpc,
            ctr = EXCLUDED.ctr,
            conversions = EXCLUDED.conversions,
            conversion_value = EXCLUDED.conversion_value,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`Facebook row: ${err.message}`);
      }
    }
  } catch (err: any) {
    errors.push(`Facebook API: ${err.message}`);
  }

  return { synced, errors };
}

// ============================================================
// MAIN HANDLER
// ============================================================
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const syncType = searchParams.get('type') || 'all';
  const days = parseInt(searchParams.get('days') || '30');

  // Calculate date range
  const endDate = new Date();
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const startDateStr = startDate.toISOString().split('T')[0];
  const endDateStr = endDate.toISOString().split('T')[0];

  const results: Record<string, any> = {
    startDate: startDateStr,
    endDate: endDateStr,
    syncType,
  };

  try {
    if (syncType === 'all' || syncType === 'google_ads') {
      results.google_ads = await syncGoogleAds(startDateStr, endDateStr);
    }

    if (syncType === 'all' || syncType === 'ga4') {
      results.ga4 = await syncGA4(startDateStr, endDateStr);
    }

    if (syncType === 'all' || syncType === 'klaviyo') {
      results.klaviyo = await syncKlaviyo(startDateStr, endDateStr);
    }

    if (syncType === 'all' || syncType === 'facebook') {
      results.facebook = await syncFacebookAds(startDateStr, endDateStr);
    }

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      ...results,
    });

  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message,
      timestamp: new Date().toISOString(),
    }, { status: 500 });
  }
}