// /app/api/sync/marketing/facebook/route.ts
// Syncs Facebook/Meta Ads metrics to Neon database
// WITH PAGINATION for full historical data

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

const FB_AD_ACCOUNT_ID = '1021549172757318';
const FB_API_VERSION = 'v18.0';

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  // Check both possible env var names
  const fbToken = process.env.FACEBOOK_ACCESS_TOKEN || process.env.FACEBOOK_API_TOKEN;
  if (!fbToken) {
    return NextResponse.json({ error: 'Facebook token not configured (tried FACEBOOK_ACCESS_TOKEN and FACEBOOK_API_TOKEN)' }, { status: 500 });
  }

  try {
    // Calculate date range
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1); // Yesterday
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // Facebook Insights API - daily breakdown
    const fields = [
      'spend',
      'impressions',
      'reach',
      'frequency',
      'clicks',
      'unique_clicks',
      'ctr',
      'cpc',
      'cpm',
      'actions',
      'action_values',
      'conversions',
      'cost_per_action_type',
    ].join(',');

    const baseUrl = `https://graph.facebook.com/${FB_API_VERSION}/act_${FB_AD_ACCOUNT_ID}/insights`;
    const params = new URLSearchParams({
      fields,
      time_range: JSON.stringify({ since: startDateStr, until: endDateStr }),
      time_increment: '1', // Daily breakdown
      limit: '500', // Max per page
      access_token: fbToken,
    });

    // Collect all data with pagination
    let allData: any[] = [];
    let nextUrl: string | null = `${baseUrl}?${params}`;
    let pageCount = 0;

    while (nextUrl && pageCount < 50) { // Safety limit of 50 pages
      pageCount++;
      const response: Response = await fetch(nextUrl);
      const data: any = await response.json();

      if (data.error) {
        return NextResponse.json({ 
          error: 'Facebook API error', 
          details: data.error,
          pagesProcessed: pageCount - 1,
          recordsCollected: allData.length
        }, { status: 500 });
      }

      if (data.data && data.data.length > 0) {
        allData = allData.concat(data.data);
      }

      // Check for next page
      nextUrl = data.paging?.next || null;
    }

    // Process and upsert data
    let synced = 0;
    const errors: string[] = [];
    const processedData: any[] = [];

    for (const row of allData) {
      const reportDate = row.date_start;

      // Extract conversions and values from actions array
      let conversions = 0;
      let conversionValue = 0;
      let purchases = 0;
      let purchaseValue = 0;
      let leads = 0;

      if (row.actions) {
        for (const action of row.actions) {
          if (action.action_type === 'purchase' || action.action_type === 'omni_purchase') {
            purchases += parseFloat(action.value) || 0;
          }
          if (action.action_type === 'lead') {
            leads += parseFloat(action.value) || 0;
          }
          // Total conversions
          if (['purchase', 'omni_purchase', 'lead', 'complete_registration'].includes(action.action_type)) {
            conversions += parseFloat(action.value) || 0;
          }
        }
      }

      if (row.action_values) {
        for (const av of row.action_values) {
          if (av.action_type === 'purchase' || av.action_type === 'omni_purchase') {
            purchaseValue += parseFloat(av.value) || 0;
          }
          conversionValue += parseFloat(av.value) || 0;
        }
      }

      const spend = parseFloat(row.spend) || 0;
      const clicks = parseInt(row.clicks) || 0;
      const impressions = parseInt(row.impressions) || 0;

      // Calculate ROAS
      const roas = spend > 0 ? (purchaseValue / spend) : 0;
      const costPerConversion = conversions > 0 ? (spend / conversions) : 0;

      const record = {
        report_date: reportDate,
        spend,
        impressions,
        reach: parseInt(row.reach) || 0,
        frequency: parseFloat(row.frequency) || 0,
        clicks,
        unique_clicks: parseInt(row.unique_clicks) || 0,
        ctr: parseFloat(row.ctr) || 0,
        cpc: parseFloat(row.cpc) || 0,
        cpm: parseFloat(row.cpm) || 0,
        conversions,
        conversion_value: conversionValue,
        purchases,
        purchase_value: purchaseValue,
        leads,
        cost_per_conversion: costPerConversion,
        roas,
      };

      processedData.push(record);

      try {
        await sql`
          INSERT INTO facebook_ads (
            report_date, spend, impressions, reach, frequency,
            clicks, unique_clicks, ctr, cpc, cpm,
            conversions, conversion_value, purchases, purchase_value,
            leads, cost_per_conversion, roas, updated_at
          ) VALUES (
            ${record.report_date}, ${record.spend}, ${record.impressions},
            ${record.reach}, ${record.frequency}, ${record.clicks},
            ${record.unique_clicks}, ${record.ctr}, ${record.cpc}, ${record.cpm},
            ${record.conversions}, ${record.conversion_value}, ${record.purchases},
            ${record.purchase_value}, ${record.leads}, ${record.cost_per_conversion},
            ${record.roas}, NOW()
          )
          ON CONFLICT (report_date) DO UPDATE SET
            spend = EXCLUDED.spend,
            impressions = EXCLUDED.impressions,
            reach = EXCLUDED.reach,
            frequency = EXCLUDED.frequency,
            clicks = EXCLUDED.clicks,
            unique_clicks = EXCLUDED.unique_clicks,
            ctr = EXCLUDED.ctr,
            cpc = EXCLUDED.cpc,
            cpm = EXCLUDED.cpm,
            conversions = EXCLUDED.conversions,
            conversion_value = EXCLUDED.conversion_value,
            purchases = EXCLUDED.purchases,
            purchase_value = EXCLUDED.purchase_value,
            leads = EXCLUDED.leads,
            cost_per_conversion = EXCLUDED.cost_per_conversion,
            roas = EXCLUDED.roas,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`${reportDate}: ${err.message}`);
      }
    }

    // Calculate totals for summary
    const totals = processedData.reduce((acc, d) => ({
      spend: acc.spend + d.spend,
      clicks: acc.clicks + d.clicks,
      impressions: acc.impressions + d.impressions,
      conversions: acc.conversions + d.conversions,
      revenue: acc.revenue + d.purchase_value,
    }), { spend: 0, clicks: 0, impressions: 0, conversions: 0, revenue: 0 });

    return NextResponse.json({
      success: true,
      source: 'facebook',
      period: { startDate: startDateStr, endDate: endDateStr, days },
      synced,
      pagesProcessed: pageCount,
      errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
      duration: `${Date.now() - startTime}ms`,
      totals: {
        spend: `$${totals.spend.toFixed(2)}`,
        clicks: totals.clicks.toLocaleString(),
        impressions: totals.impressions.toLocaleString(),
        conversions: totals.conversions,
        revenue: `$${totals.revenue.toFixed(2)}`,
        roas: totals.spend > 0 ? (totals.revenue / totals.spend).toFixed(2) : '0',
      },
      sample: processedData.slice(-3).map(d => ({
        date: d.report_date,
        spend: `$${d.spend.toFixed(2)}`,
        clicks: d.clicks,
        conversions: d.conversions,
        revenue: `$${d.purchase_value.toFixed(2)}`,
        roas: d.roas.toFixed(2),
      })),
    });

  } catch (error: any) {
    return NextResponse.json({ 
      error: 'Sync failed', 
      message: error.message 
    }, { status: 500 });
  }
}