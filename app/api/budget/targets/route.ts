import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

// GET - Fetch budget targets
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const year = searchParams.get('year') || new Date().getFullYear();

    const result = await sql(`
      SELECT * FROM budget_targets 
      WHERE fiscal_year = $1
    `, [year]);

    if (result.length === 0) {
      // Return defaults if no target set
      return NextResponse.json({
        fiscal_year: Number(year),
        target_revenue: null,
        target_gross_margin: 45.0,
        target_net_margin: 16.0,
        target_cogs_percent: 55.0,
        target_opex_percent: 29.0,
      });
    }

    return NextResponse.json(result[0]);
  } catch (error) {
    console.error('Budget targets GET error:', error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

// POST - Save budget targets
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { 
      fiscal_year, 
      target_revenue, 
      target_gross_margin, 
      target_net_margin,
      target_cogs_percent,
      target_opex_percent,
      notes 
    } = body;

    const result = await sql(`
      INSERT INTO budget_targets (
        fiscal_year, target_revenue, target_gross_margin, target_net_margin,
        target_cogs_percent, target_opex_percent, notes, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      ON CONFLICT (fiscal_year) 
      DO UPDATE SET 
        target_revenue = $2,
        target_gross_margin = $3,
        target_net_margin = $4,
        target_cogs_percent = $5,
        target_opex_percent = $6,
        notes = $7,
        updated_at = NOW()
      RETURNING *
    `, [fiscal_year, target_revenue, target_gross_margin, target_net_margin, target_cogs_percent, target_opex_percent, notes]);

    return NextResponse.json(result[0]);
  } catch (error) {
    console.error('Budget targets POST error:', error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}