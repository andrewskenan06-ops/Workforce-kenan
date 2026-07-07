import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * Guidance Content API
 * GET - Fetch all guidance sections
 * PUT - Update a guidance section
 */

export async function GET() {
  try {
    const content = await sql(`
      SELECT section_key, section_title, content, last_updated, updated_by
      FROM guidance_content
      ORDER BY id
    `, []);

    const settings = await sql(`
      SELECT setting_name, setting_value, description
      FROM projection_settings
    `, []);

    // Convert to key-value format
    const guidanceContent: Record<string, any> = {};
    content.forEach((row: any) => {
      guidanceContent[row.section_key] = {
        title: row.section_title,
        content: row.content,
        lastUpdated: row.last_updated,
        updatedBy: row.updated_by,
      };
    });

    const projectionSettings: Record<string, number> = {};
    settings.forEach((row: any) => {
      projectionSettings[row.setting_name] = parseFloat(row.setting_value);
    });

    return NextResponse.json({
      guidance: guidanceContent,
      settings: projectionSettings,
    });

  } catch (error) {
    console.error('Guidance Content GET Error:', error);
    // Return default content if tables don't exist yet
    return NextResponse.json({
      guidance: {
        executive_summary: {
          title: 'Executive Summary',
          content: 'Cummin Landscape Supply continues to execute on our growth strategy while maintaining focus on operational efficiency and margin improvement.',
        },
        financial_outlook: {
          title: 'Financial Outlook',
          content: 'We expect full-year revenue to reach $6.5-7.0M with gross margins in the 48-52% range.',
        },
        strategic_initiatives: {
          title: 'Strategic Initiatives',
          content: 'Key initiatives include: dynamic pricing, delivery expansion, cost optimization.',
        },
        risk_factors: {
          title: 'Risk Factors',
          content: 'Principal risks include: weather, fuel prices, labor, raw materials, competition.',
        },
        key_assumptions: {
          title: 'Key Assumptions',
          content: 'Projections assume stable conditions and successful strategy execution.',
        },
      },
      settings: {
        revenue_growth_target: 10,
        net_margin_target: 12,
        projection_months: 6,
      },
    });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { sectionKey, content, updatedBy } = body;

    if (!sectionKey || !content) {
      return NextResponse.json({ error: 'Section key and content required' }, { status: 400 });
    }

    const result = await sql(`
      UPDATE guidance_content 
      SET content = $2, last_updated = NOW(), updated_by = $3, version = version + 1
      WHERE section_key = $1
      RETURNING *
    `, [sectionKey, content, updatedBy || 'Admin']);

    if (result.length === 0) {
      // Insert if not exists
      await sql(`
        INSERT INTO guidance_content (section_key, section_title, content, updated_by)
        VALUES ($1, $1, $2, $3)
      `, [sectionKey, content, updatedBy || 'Admin']);
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('Guidance Content PUT Error:', error);
    return NextResponse.json({ error: 'Failed to update guidance', details: String(error) }, { status: 500 });
  }
}