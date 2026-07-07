// /app/api/seo/snapshot/route.ts
// Save weekly position snapshot for tracking changes over time
// Run this weekly via cron or manually

import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';

const sql = neon(process.env.DATABASE_URL!);

export async function POST(request: Request) {
  try {
    // Get current keyword stats from GSC data
    const keywordStats = await sql`
      WITH keyword_stats AS (
        SELECT 
          query_text,
          ROUND(AVG(position)::numeric, 2) as avg_position,
          SUM(impressions) as total_impressions,
          SUM(clicks) as total_clicks,
          ROUND((SUM(clicks)::numeric / NULLIF(SUM(impressions), 0) * 100), 2) as ctr
        FROM gsc_performance
        WHERE report_date >= CURRENT_DATE - INTERVAL '7 days'
        GROUP BY query_text
        HAVING SUM(impressions) >= 5
      )
      SELECT 
        *,
        ROUND((total_impressions * GREATEST(21 - avg_position, 1) / 100)::numeric, 2) as opportunity_score
      FROM keyword_stats
    `;
    
    if (keywordStats.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'No GSC data found for the last 7 days'
      }, { status: 400 });
    }
    
    const snapshotDate = new Date().toISOString().split('T')[0];
    let inserted = 0;
    let updated = 0;
    
    // Upsert each keyword
    for (const kw of keywordStats) {
      const result = await sql`
        INSERT INTO seo_position_history (
          snapshot_date,
          query_text,
          avg_position,
          total_impressions,
          total_clicks,
          ctr,
          opportunity_score
        ) VALUES (
          ${snapshotDate},
          ${kw.query_text},
          ${kw.avg_position},
          ${kw.total_impressions},
          ${kw.total_clicks},
          ${kw.ctr},
          ${kw.opportunity_score}
        )
        ON CONFLICT (snapshot_date, query_text) 
        DO UPDATE SET
          avg_position = EXCLUDED.avg_position,
          total_impressions = EXCLUDED.total_impressions,
          total_clicks = EXCLUDED.total_clicks,
          ctr = EXCLUDED.ctr,
          opportunity_score = EXCLUDED.opportunity_score
        RETURNING (xmax = 0) as is_insert
      `;
      
      if (result[0]?.is_insert) {
        inserted++;
      } else {
        updated++;
      }
    }
    
    return NextResponse.json({
      success: true,
      snapshot_date: snapshotDate,
      keywords_processed: keywordStats.length,
      inserted,
      updated,
      message: `Position snapshot saved for ${snapshotDate}`
    });
    
  } catch (error) {
    console.error('Snapshot error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

// GET - View snapshot history
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('query');
  
  try {
    if (query) {
      // Track a specific keyword over time
      const history = await sql`
        SELECT 
          snapshot_date,
          avg_position,
          total_impressions,
          total_clicks,
          ctr,
          opportunity_score
        FROM seo_position_history
        WHERE query_text = ${query}
        ORDER BY snapshot_date DESC
        LIMIT 12
      `;
      
      return NextResponse.json({
        success: true,
        query,
        history
      });
    }
    
    // List all snapshots
    const snapshots = await sql`
      SELECT 
        snapshot_date,
        COUNT(*) as keyword_count,
        ROUND(AVG(avg_position)::numeric, 2) as avg_position,
        SUM(total_impressions) as total_impressions,
        SUM(total_clicks) as total_clicks
      FROM seo_position_history
      GROUP BY snapshot_date
      ORDER BY snapshot_date DESC
      LIMIT 12
    `;
    
    return NextResponse.json({
      success: true,
      snapshots
    });
    
  } catch (error) {
    console.error('Snapshot history error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}