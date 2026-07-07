// /app/api/sync/gsc/route.ts
// Syncs Google Search Console data to Neon database

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

// Site URL for GSC API
const SITE_URL = 'sc-domain:cumminlandscapesupply.com';
const ENCODED_SITE_URL = encodeURIComponent(SITE_URL);
const GSC_API_URL = 'https://www.googleapis.com/webmasters/v3/sites/';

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

// Auto-categorize queries (matches NetSuite logic)
function categorizeQuery(queryText: string): number | null {
  const q = queryText.toLowerCase();

  // Brand terms
  const brandTerms = ['cummin', 'cummins', 'cummin landscape', 'cummins landscape'];
  if (brandTerms.some(term => q.includes(term))) {
    return 1; // Brand
  }

  // Transactional terms
  const transactionalTerms = ['buy', 'order', 'delivery', 'near me', 'price', 'cost', 'wholesale', 'bulk', 'pickup', 'for sale'];
  if (transactionalTerms.some(term => q.includes(term))) {
    return 2; // Transactional
  }

  // Informational terms
  const infoTerms = ['how to', 'how much', 'what is', 'calculator', 'guide', 'tips', 'best', 'vs', 'difference'];
  if (infoTerms.some(term => q.includes(term))) {
    return 3; // Informational
  }

  return null; // Uncategorized
}

// Detect product category (matches NetSuite logic)
function detectProductCategory(queryText: string): number | null {
  const q = queryText.toLowerCase();

  if (q.includes('sand') || q.includes('gravel') || q.includes('pea gravel')) {
    return 1; // Sand & Gravel
  }
  if (q.includes('mulch') || q.includes('pine straw') || q.includes('pinestraw')) {
    return 2; // Mulch & Pine Straw
  }
  if (q.includes('soil') || q.includes('topsoil') || q.includes('dirt') || q.includes('compost')) {
    return 3; // Soil
  }
  if (q.includes('stone') || q.includes('flagstone') || q.includes('river rock') || q.includes('boulder')) {
    return 4; // Stone
  }
  if (q.includes('paver') || q.includes('retaining wall') || q.includes('block')) {
    return 5; // Pavers & Retaining Wall
  }
  if (q.includes('mortar') || q.includes('drainage') || q.includes('edging')) {
    return 6; // Mortar, Drainage & Other
  }

  return null;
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

    // Calculate date range (GSC has ~2-3 day data lag)
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 2); // 2 days ago
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days - 2);

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // GSC Search Analytics API request
    const requestBody = {
      startDate: startDateStr,
      endDate: endDateStr,
      dimensions: ['date', 'query', 'page', 'device', 'country'],
      rowLimit: 25000, // Max allowed
      startRow: 0,
    };

    const response = await fetch(
      `${GSC_API_URL}${ENCODED_SITE_URL}/searchAnalytics/query`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      }
    );

    const data = await response.json();

    if (data.error) {
      return NextResponse.json({ 
        error: 'GSC API error', 
        details: data.error 
      }, { status: 500 });
    }

    const rows = data.rows || [];
    
    // Filter: clicks > 0 OR impressions >= 20 (matches NetSuite logic)
    const filteredRows = rows.filter((row: any) => 
      row.clicks > 0 || row.impressions >= 20
    );

    // Track unique queries for master table
    const queryMap = new Map<string, { clicks: number; impressions: number; firstSeen: string; lastSeen: string }>();

    // Process and upsert data
    let synced = 0;
    let queriesCreated = 0;
    const errors: string[] = [];

    for (const row of filteredRows) {
      const reportDate = row.keys[0]; // date
      const queryText = row.keys[1];   // query
      const landingPage = row.keys[2]; // page
      const device = row.keys[3];      // device (DESKTOP, MOBILE, TABLET)
      const country = row.keys[4];     // country

      // Track query totals
      const existing = queryMap.get(queryText);
      if (existing) {
        existing.clicks += row.clicks;
        existing.impressions += row.impressions;
        if (reportDate < existing.firstSeen) existing.firstSeen = reportDate;
        if (reportDate > existing.lastSeen) existing.lastSeen = reportDate;
      } else {
        queryMap.set(queryText, {
          clicks: row.clicks,
          impressions: row.impressions,
          firstSeen: reportDate,
          lastSeen: reportDate,
        });
      }

      try {
        // Upsert performance record
        await sql`
          INSERT INTO gsc_performance (
            report_date, query_text, landing_page, device, country,
            impressions, clicks, ctr, position, updated_at
          ) VALUES (
            ${reportDate}, ${queryText}, ${landingPage}, ${device}, ${country},
            ${row.impressions}, ${row.clicks}, ${(row.ctr * 100).toFixed(2)}, 
            ${row.position.toFixed(2)}, NOW()
          )
          ON CONFLICT (report_date, query_text, landing_page, device) DO UPDATE SET
            impressions = EXCLUDED.impressions,
            clicks = EXCLUDED.clicks,
            ctr = EXCLUDED.ctr,
            position = EXCLUDED.position,
            updated_at = NOW()
        `;
        synced++;
      } catch (err: any) {
        if (!errors.includes(err.message)) {
          errors.push(err.message);
        }
      }
    }

    // Upsert query master records
    for (const [queryText, totals] of queryMap) {
      const queryCategory = categorizeQuery(queryText);
      const productCategory = detectProductCategory(queryText);

      try {
        const result = await sql`
          INSERT INTO gsc_queries (
            query_text, query_category, product_category,
            first_seen, last_seen, total_clicks, total_impressions, updated_at
          ) VALUES (
            ${queryText}, ${queryCategory}, ${productCategory},
            ${totals.firstSeen}, ${totals.lastSeen}, ${totals.clicks}, ${totals.impressions}, NOW()
          )
          ON CONFLICT (query_text) DO UPDATE SET
            query_category = COALESCE(gsc_queries.query_category, EXCLUDED.query_category),
            product_category = COALESCE(gsc_queries.product_category, EXCLUDED.product_category),
            first_seen = LEAST(gsc_queries.first_seen, EXCLUDED.first_seen),
            last_seen = GREATEST(gsc_queries.last_seen, EXCLUDED.last_seen),
            total_clicks = (SELECT COALESCE(SUM(clicks), 0) FROM gsc_performance WHERE query_text = EXCLUDED.query_text),
            total_impressions = (SELECT COALESCE(SUM(impressions), 0) FROM gsc_performance WHERE query_text = EXCLUDED.query_text),
            updated_at = NOW()
          RETURNING id
        `;
        queriesCreated++;
      } catch (err: any) {
        // Query insert errors not critical
      }
    }

    // Update daily summary
    const dailySummary = await sql`
      INSERT INTO gsc_daily_summary (
        report_date, total_impressions, total_clicks, avg_ctr, avg_position,
        desktop_clicks, mobile_clicks, tablet_clicks,
        total_queries, queries_with_clicks, updated_at
      )
      SELECT 
        report_date,
        SUM(impressions) as total_impressions,
        SUM(clicks) as total_clicks,
        ROUND(AVG(ctr), 2) as avg_ctr,
        ROUND(AVG(position), 1) as avg_position,
        SUM(CASE WHEN device = 'DESKTOP' THEN clicks ELSE 0 END) as desktop_clicks,
        SUM(CASE WHEN device = 'MOBILE' THEN clicks ELSE 0 END) as mobile_clicks,
        SUM(CASE WHEN device = 'TABLET' THEN clicks ELSE 0 END) as tablet_clicks,
        COUNT(DISTINCT query_text) as total_queries,
        COUNT(DISTINCT CASE WHEN clicks > 0 THEN query_text END) as queries_with_clicks,
        NOW()
      FROM gsc_performance
      WHERE report_date BETWEEN ${startDateStr} AND ${endDateStr}
      GROUP BY report_date
      ON CONFLICT (report_date) DO UPDATE SET
        total_impressions = EXCLUDED.total_impressions,
        total_clicks = EXCLUDED.total_clicks,
        avg_ctr = EXCLUDED.avg_ctr,
        avg_position = EXCLUDED.avg_position,
        desktop_clicks = EXCLUDED.desktop_clicks,
        mobile_clicks = EXCLUDED.mobile_clicks,
        tablet_clicks = EXCLUDED.tablet_clicks,
        total_queries = EXCLUDED.total_queries,
        queries_with_clicks = EXCLUDED.queries_with_clicks,
        updated_at = NOW()
    `;

    // Calculate totals for response
    const totals = filteredRows.reduce((acc: any, row: any) => ({
      clicks: acc.clicks + row.clicks,
      impressions: acc.impressions + row.impressions,
    }), { clicks: 0, impressions: 0 });

    // Get top queries from this sync
    const topQueries = Array.from(queryMap.entries())
      .sort((a, b) => b[1].clicks - a[1].clicks)
      .slice(0, 5)
      .map(([q, data]) => ({
        query: q.substring(0, 50) + (q.length > 50 ? '...' : ''),
        clicks: data.clicks,
        impressions: data.impressions,
      }));

    return NextResponse.json({
      success: true,
      source: 'google_search_console',
      site: SITE_URL,
      period: { startDate: startDateStr, endDate: endDateStr, days },
      stats: {
        totalRows: rows.length,
        filteredRows: filteredRows.length,
        performanceRecordsSynced: synced,
        uniqueQueries: queryMap.size,
        queriesUpserted: queriesCreated,
      },
      totals: {
        clicks: totals.clicks.toLocaleString(),
        impressions: totals.impressions.toLocaleString(),
        avgCtr: totals.impressions > 0 
          ? `${((totals.clicks / totals.impressions) * 100).toFixed(2)}%` 
          : '0%',
      },
      topQueries,
      errors: errors.length > 0 ? errors.slice(0, 5) : undefined,
      duration: `${Date.now() - startTime}ms`,
    });

  } catch (error: any) {
    return NextResponse.json({ 
      error: 'Sync failed', 
      message: error.message 
    }, { status: 500 });
  }
}