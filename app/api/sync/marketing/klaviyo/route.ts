// /app/api/sync/klaviyo/route.ts
// Syncs Klaviyo email metrics to Neon database

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

// Klaviyo metrics we want to track
const METRIC_MAPPING: Record<string, string> = {
  'Received Email': 'emails_sent',
  'Opened Email': 'opens',
  'Clicked Email': 'clicks',
  'Placed Order': 'conversions',  // Also captures revenue
  'Unsubscribed': 'unsubscribes',
  'Unsubscribed from Email Marketing': 'unsubscribes',
  'Bounced Email': 'bounces',
  'Marked Email as Spam': 'spam_complaints',
  'Subscribed to List': 'new_subscribers',
  'Subscribed to SMS Marketing': 'sms_sent',  // Proxy
  'Clicked SMS': 'sms_clicks',
};

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '30');

  const klaviyoKey = process.env.KLAVIYO_API;
  if (!klaviyoKey) {
    return NextResponse.json({ error: 'KLAVIYO_API not configured' }, { status: 500 });
  }

  try {
    // Calculate date range
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1); // Yesterday
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // Step 1: Get all available metrics
    const metricsResponse = await fetch('https://a.klaviyo.com/api/metrics/', {
      headers: {
        'Authorization': `Klaviyo-API-Key ${klaviyoKey}`,
        'Accept': 'application/json',
        'revision': '2024-02-15',
      },
    });

    const metricsData = await metricsResponse.json();
    if (metricsData.errors) {
      return NextResponse.json({ error: 'Klaviyo API error', details: metricsData.errors }, { status: 500 });
    }

    // Map metric names to IDs
    const metricIds: Record<string, string> = {};
    for (const metric of metricsData.data || []) {
      const name = metric.attributes?.name;
      if (METRIC_MAPPING[name]) {
        metricIds[name] = metric.id;
      }
    }

    // Step 2: Initialize daily data structure
    const dailyData: Record<string, any> = {};
    for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
      const dateStr = d.toISOString().split('T')[0];
      dailyData[dateStr] = {
        report_date: dateStr,
        emails_sent: 0,
        opens: 0,
        clicks: 0,
        conversions: 0,
        revenue: 0,
        unsubscribes: 0,
        bounces: 0,
        spam_complaints: 0,
        new_subscribers: 0,
        sms_sent: 0,
        sms_clicks: 0,
      };
    }

    // Step 3: Query each metric
    for (const [metricName, metricId] of Object.entries(metricIds)) {
      const fieldName = METRIC_MAPPING[metricName];
      
      const queryBody = {
        data: {
          type: 'metric-aggregate',
          attributes: {
            metric_id: metricId,
            measurements: ['count', 'sum_value'],
            interval: 'day',
            filter: [
              `greater-or-equal(datetime,${startDateStr}T00:00:00)`,
              `less-than(datetime,${endDateStr}T23:59:59)`
            ]
          }
        }
      };

      try {
        const aggResponse = await fetch('https://a.klaviyo.com/api/metric-aggregates/', {
          method: 'POST',
          headers: {
            'Authorization': `Klaviyo-API-Key ${klaviyoKey}`,
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'revision': '2024-02-15',
          },
          body: JSON.stringify(queryBody),
        });

        const aggData = await aggResponse.json();
        
        if (aggData.errors) continue; // Skip rate-limited metrics

        const dates = aggData.data?.attributes?.dates || [];
        const measurements = aggData.data?.attributes?.data?.[0]?.measurements || {};
        const counts = measurements.count || [];
        const sumValues = measurements.sum_value || [];

        for (let i = 0; i < dates.length; i++) {
          const dateStr = dates[i].split('T')[0];
          if (!dailyData[dateStr]) continue;

          const count = counts[i] || 0;
          const sumValue = sumValues[i] || 0;

          dailyData[dateStr][fieldName] = count;
          
          // Capture revenue from Placed Order
          if (metricName === 'Placed Order') {
            dailyData[dateStr].revenue = sumValue;
          }
        }

        // Small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 100));
        
      } catch (err) {
        console.error(`Error fetching ${metricName}:`, err);
      }
    }

    // Step 4: Calculate rates and upsert to database
    let synced = 0;
    const errors: string[] = [];

    for (const [dateStr, data] of Object.entries(dailyData)) {
      // Calculate rates
      const sent = data.emails_sent || 1; // Avoid division by zero
      data.open_rate = data.opens ? ((data.opens / sent) * 100).toFixed(2) : 0;
      data.click_rate = data.clicks ? ((data.clicks / sent) * 100).toFixed(2) : 0;
      data.click_to_open_rate = data.opens ? ((data.clicks / data.opens) * 100).toFixed(2) : 0;
      data.bounce_rate = data.bounces ? ((data.bounces / sent) * 100).toFixed(2) : 0;
      data.unsubscribe_rate = data.unsubscribes ? ((data.unsubscribes / sent) * 100).toFixed(2) : 0;

      try {
        await sql`
          INSERT INTO klaviyo_metrics (
            report_date, emails_sent, opens, clicks, conversions, revenue,
            unsubscribes, bounces, spam_complaints, new_subscribers,
            sms_sent, sms_clicks, open_rate, click_rate, click_to_open_rate,
            bounce_rate, unsubscribe_rate, updated_at
          ) VALUES (
            ${data.report_date}, ${data.emails_sent}, ${data.opens}, ${data.clicks},
            ${data.conversions}, ${data.revenue}, ${data.unsubscribes}, ${data.bounces},
            ${data.spam_complaints}, ${data.new_subscribers}, ${data.sms_sent},
            ${data.sms_clicks}, ${data.open_rate}, ${data.click_rate},
            ${data.click_to_open_rate}, ${data.bounce_rate}, ${data.unsubscribe_rate}, NOW()
          )
          ON CONFLICT (report_date) DO UPDATE SET
            emails_sent = EXCLUDED.emails_sent,
            opens = EXCLUDED.opens,
            clicks = EXCLUDED.clicks,
            conversions = EXCLUDED.conversions,
            revenue = EXCLUDED.revenue,
            unsubscribes = EXCLUDED.unsubscribes,
            bounces = EXCLUDED.bounces,
            spam_complaints = EXCLUDED.spam_complaints,
            new_subscribers = EXCLUDED.new_subscribers,
            sms_sent = EXCLUDED.sms_sent,
            sms_clicks = EXCLUDED.sms_clicks,
            open_rate = EXCLUDED.open_rate,
            click_rate = EXCLUDED.click_rate,
            click_to_open_rate = EXCLUDED.click_to_open_rate,
            bounce_rate = EXCLUDED.bounce_rate,
            unsubscribe_rate = EXCLUDED.unsubscribe_rate,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        errors.push(`${dateStr}: ${err.message}`);
      }
    }

    return NextResponse.json({
      success: true,
      source: 'klaviyo',
      period: { startDate: startDateStr, endDate: endDateStr, days },
      synced,
      errors: errors.length > 0 ? errors : undefined,
      duration: `${Date.now() - startTime}ms`,
      sample: Object.values(dailyData).slice(-3).map(d => ({
        date: d.report_date,
        sent: d.emails_sent,
        opens: d.opens,
        clicks: d.clicks,
        revenue: `$${d.revenue.toFixed(2)}`,
        openRate: `${d.open_rate}%`,
      })),
    });

  } catch (error: any) {
    return NextResponse.json({ 
      error: 'Sync failed', 
      message: error.message 
    }, { status: 500 });
  }
}