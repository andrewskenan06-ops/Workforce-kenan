// /app/api/sync/marketing/google-ads/route.ts
// Google Ads API - Fixed to match NetSuite script (v19 + :search endpoint)

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

const GOOGLE_ADS_CUSTOMER_ID = '2825455259';
const GOOGLE_ADS_MANAGER_ID = '5974239754';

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

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!developerToken) {
    return NextResponse.json({ error: 'GOOGLE_ADS_DEVELOPER_TOKEN not configured' }, { status: 500 });
  }

  try {
    const accessToken = await getAccessToken();
    if (!accessToken) {
      return NextResponse.json({ error: 'Could not obtain Google access token' }, { status: 500 });
    }

    // Calculate date range
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1);
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // GAQL query - matching NetSuite script
    const query = `
      SELECT
        segments.date,
        metrics.cost_micros,
        metrics.clicks,
        metrics.impressions,
        metrics.ctr,
        metrics.conversions,
        metrics.conversions_value
      FROM customer
      WHERE segments.date BETWEEN '${startDateStr}' AND '${endDateStr}'
      ORDER BY segments.date ASC
    `;

    // v23 (v19 deprecated Feb 2026)
    const url = `https://googleads.googleapis.com/v23/customers/${GOOGLE_ADS_CUSTOMER_ID}/googleAds:search`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'developer-token': developerToken,
        'login-customer-id': GOOGLE_ADS_MANAGER_ID,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
    });

    const responseText = await response.text();

    if (responseText.startsWith('<!DOCTYPE') || responseText.startsWith('<html')) {
      return NextResponse.json({
        error: 'Google Ads API returned HTML error page',
        httpStatus: response.status,
        url,
      }, { status: 500 });
    }

    let data;
    try {
      data = JSON.parse(responseText);
    } catch (e) {
      return NextResponse.json({
        error: 'Failed to parse response',
        responsePreview: responseText.substring(0, 500),
      }, { status: 500 });
    }

    if (data.error) {
      return NextResponse.json({
        error: 'Google Ads API error',
        details: data.error,
      }, { status: 500 });
    }

    const results = data.results || [];
    let synced = 0;
    const errors: string[] = [];
    const processedData: any[] = [];

    for (const row of results) {
      const reportDate = row.segments?.date;
      if (!reportDate) continue;

      const m = row.metrics || {};
      const cost = (parseInt(m.costMicros || '0') / 1000000);
      const clicks = parseInt(m.clicks || '0');
      const impressions = parseInt(m.impressions || '0');
      const conversions = parseFloat(m.conversions || '0');
      const conversionValue = parseFloat(m.conversionsValue || '0');
      const ctr = parseFloat(m.ctr || '0');

      const avgCpc = clicks > 0 ? cost / clicks : 0;
      const avgCpm = impressions > 0 ? (cost / impressions) * 1000 : 0;
      const costPerConversion = conversions > 0 ? cost / conversions : 0;
      const roas = cost > 0 ? conversionValue / cost : 0;

      const record = {
        report_date: reportDate, cost, impressions, clicks, conversions,
        conversion_value: conversionValue, ctr, avg_cpc: avgCpc,
        avg_cpm: avgCpm, cost_per_conversion: costPerConversion, roas,
      };

      processedData.push(record);

      try {
        await sql`
          INSERT INTO google_ads (
            report_date, cost, impressions, clicks, conversions,
            conversion_value, ctr, avg_cpc, avg_cpm,
            cost_per_conversion, roas, updated_at
          ) VALUES (
            ${record.report_date}, ${record.cost}, ${record.impressions},
            ${record.clicks}, ${record.conversions}, ${record.conversion_value},
            ${record.ctr}, ${record.avg_cpc}, ${record.avg_cpm},
            ${record.cost_per_conversion}, ${record.roas}, NOW()
          )
          ON CONFLICT (report_date) DO UPDATE SET
            cost = EXCLUDED.cost, impressions = EXCLUDED.impressions,
            clicks = EXCLUDED.clicks, conversions = EXCLUDED.conversions,
            conversion_value = EXCLUDED.conversion_value, ctr = EXCLUDED.ctr,
            avg_cpc = EXCLUDED.avg_cpc, avg_cpm = EXCLUDED.avg_cpm,
            cost_per_conversion = EXCLUDED.cost_per_conversion,
            roas = EXCLUDED.roas, updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`${reportDate}: ${err.message}`);
      }
    }

    const totals = processedData.reduce((acc, d) => ({
      cost: acc.cost + d.cost, clicks: acc.clicks + d.clicks,
      impressions: acc.impressions + d.impressions,
      conversions: acc.conversions + d.conversions,
      conversionValue: acc.conversionValue + d.conversion_value,
    }), { cost: 0, clicks: 0, impressions: 0, conversions: 0, conversionValue: 0 });

    return NextResponse.json({
      success: true,
      source: 'google_ads',
      customerId: GOOGLE_ADS_CUSTOMER_ID,
      apiVersion: 'v23',
      period: { startDate: startDateStr, endDate: endDateStr, days },
      synced,
      errors: errors.length > 0 ? errors : undefined,
      duration: `${Date.now() - startTime}ms`,
      totals: {
        cost: `$${totals.cost.toFixed(2)}`,
        clicks: totals.clicks.toLocaleString(),
        impressions: totals.impressions.toLocaleString(),
        conversions: totals.conversions.toFixed(1),
        conversionValue: `$${totals.conversionValue.toFixed(2)}`,
        roas: totals.cost > 0 ? (totals.conversionValue / totals.cost).toFixed(2) : '0',
      },
    });

  } catch (error: any) {
    return NextResponse.json({ error: 'Sync failed', message: error.message }, { status: 500 });
  }
}