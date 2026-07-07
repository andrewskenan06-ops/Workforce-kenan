// /app/api/seo/opportunities/route.ts
// SEO Keyword Opportunity Analysis API
// Uses GSC data - no external APIs needed

import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';

const sql = neon(process.env.DATABASE_URL!);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const view = searchParams.get('view') || 'summary';
  const limit = parseInt(searchParams.get('limit') || '50');
  const product = searchParams.get('product'); // Filter by product category
  
  try {
    let data;
    
    switch (view) {
      // ============================================================
      // DASHBOARD SUMMARY - Overview of all opportunities
      // ============================================================
      case 'summary':
        const summary = await sql`
          SELECT 
            (SELECT COUNT(*) FROM v_seo_keyword_opportunities WHERE opportunity_type = 'QUICK_WIN') as quick_wins,
            (SELECT COUNT(*) FROM v_seo_keyword_opportunities WHERE opportunity_type = 'CONTENT_GAP') as content_gaps,
            (SELECT COUNT(*) FROM v_seo_keyword_opportunities WHERE opportunity_type = 'PAGE_2_OPPORTUNITY') as page_2_opportunities,
            (SELECT COUNT(*) FROM v_seo_keyword_opportunities WHERE opportunity_type = 'DEFENDED') as defended,
            (SELECT COUNT(*) FROM v_seo_keyword_opportunities WHERE opportunity_type = 'HIGH_VOLUME') as high_volume,
            (SELECT SUM(total_clicks) FROM v_seo_keyword_opportunities) as total_clicks_30d,
            (SELECT SUM(total_impressions) FROM v_seo_keyword_opportunities) as total_impressions_30d,
            (SELECT ROUND(AVG(ctr)::numeric, 2) FROM v_seo_keyword_opportunities WHERE total_impressions >= 50) as avg_ctr,
            (SELECT SUM(potential_monthly_clicks) FROM v_seo_keyword_opportunities WHERE opportunity_type IN ('QUICK_WIN', 'PAGE_2_OPPORTUNITY')) as potential_additional_clicks
        `;
        
        // Get top 5 quick wins
        const topQuickWins = await sql`
          SELECT query_text, avg_position, total_impressions, potential_monthly_clicks
          FROM v_seo_keyword_opportunities
          WHERE opportunity_type = 'QUICK_WIN'
          ORDER BY opportunity_score DESC
          LIMIT 5
        `;
        
        // Get top 5 content gaps
        const topContentGaps = await sql`
          SELECT query_text, avg_position, ctr, total_impressions
          FROM v_seo_keyword_opportunities
          WHERE opportunity_type = 'CONTENT_GAP'
          ORDER BY total_impressions DESC
          LIMIT 5
        `;
        
        // Get product breakdown
        const productBreakdown = await sql`
          SELECT * FROM v_seo_product_opportunities
          ORDER BY total_impressions DESC
          LIMIT 10
        `;
        
        data = {
          overview: summary[0],
          top_quick_wins: topQuickWins,
          top_content_gaps: topContentGaps,
          product_breakdown: productBreakdown
        };
        break;
      
      // ============================================================
      // QUICK WINS - Small effort, big gains
      // ============================================================
      case 'quick-wins':
        data = await sql`
          SELECT 
            query_text,
            total_clicks,
            total_impressions,
            avg_position,
            ctr,
            opportunity_score,
            recommended_action,
            potential_monthly_clicks,
            CASE 
              WHEN avg_position BETWEEN 4 AND 6 THEN 'LOW'
              WHEN avg_position BETWEEN 7 AND 10 THEN 'MEDIUM'
              ELSE 'HIGH'
            END as effort_level
          FROM v_seo_keyword_opportunities
          WHERE opportunity_type = 'QUICK_WIN'
          ORDER BY opportunity_score DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // CONTENT GAPS - Rank well but low CTR
      // ============================================================
      case 'content-gaps':
        data = await sql`
          SELECT *
          FROM v_seo_content_gaps
          ORDER BY total_impressions DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // PAGE 2 - Stuck on page 2, need content push
      // ============================================================
      case 'page-2':
        data = await sql`
          SELECT 
            query_text,
            total_clicks,
            total_impressions,
            avg_position,
            ctr,
            opportunity_score,
            recommended_action,
            potential_monthly_clicks
          FROM v_seo_keyword_opportunities
          WHERE opportunity_type = 'PAGE_2_OPPORTUNITY'
          ORDER BY opportunity_score DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // PRODUCTS - Keyword demand by product category
      // ============================================================
      case 'products':
        data = await sql`
          SELECT * FROM v_seo_product_opportunities
          ORDER BY total_impressions DESC
        `;
        break;
      
      // ============================================================
      // LOCAL - Near me, Atlanta, delivery keywords
      // ============================================================
      case 'local':
        data = await sql`
          SELECT * FROM v_seo_local_keywords
          ORDER BY total_impressions DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // ALL KEYWORDS - Full opportunity list
      // ============================================================
      case 'all':
        if (product) {
          // Filter by product category
          const productPattern = `%${product}%`;
          data = await sql`
            SELECT *
            FROM v_seo_keyword_opportunities
            WHERE query_text ILIKE ${productPattern}
            ORDER BY opportunity_score DESC
            LIMIT ${limit}
          `;
        } else {
          data = await sql`
            SELECT *
            FROM v_seo_keyword_opportunities
            ORDER BY opportunity_score DESC
            LIMIT ${limit}
          `;
        }
        break;
      
      // ============================================================
      // POSITION CHANGES - Week over week tracking
      // ============================================================
      case 'changes':
        data = await sql`
          SELECT * FROM v_seo_position_changes
          ORDER BY position_change DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // HIGH VOLUME - Keywords with lots of searches
      // ============================================================
      case 'high-volume':
        data = await sql`
          SELECT 
            query_text,
            total_clicks,
            total_impressions,
            avg_position,
            ctr,
            opportunity_score,
            opportunity_type,
            recommended_action,
            potential_monthly_clicks
          FROM v_seo_keyword_opportunities
          WHERE total_impressions >= 100
          ORDER BY total_impressions DESC
          LIMIT ${limit}
        `;
        break;
      
      // ============================================================
      // DEFENDED - Keywords you're winning
      // ============================================================
      case 'defended':
        data = await sql`
          SELECT 
            query_text,
            total_clicks,
            total_impressions,
            avg_position,
            ctr,
            opportunity_score
          FROM v_seo_keyword_opportunities
          WHERE opportunity_type = 'DEFENDED'
          ORDER BY total_clicks DESC
          LIMIT ${limit}
        `;
        break;
      
      default:
        return NextResponse.json({ error: 'Invalid view parameter' }, { status: 400 });
    }
    
    return NextResponse.json({
      success: true,
      view,
      count: Array.isArray(data) ? data.length : 1,
      data
    });
    
  } catch (error) {
    console.error('SEO opportunities error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}