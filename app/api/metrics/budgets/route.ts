import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * Budgets API
 * GET - Fetch budgets with optional filters
 * POST - Create new budget
 * PUT - Update budget
 * DELETE - Remove budget
 */

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const fiscalYear = searchParams.get('fiscalYear') || new Date().getFullYear();
    const periodType = searchParams.get('periodType') || 'monthly';
    const category = searchParams.get('category');
    const includeActuals = searchParams.get('includeActuals') === 'true';

    let query = `
      SELECT 
        b.id,
        b.fiscal_year,
        b.period_type,
        b.period_number,
        b.category,
        b.budget_amount,
        b.notes,
        b.created_at,
        b.updated_at
      FROM budgets b
      WHERE b.fiscal_year = $1 AND b.period_type = $2
    `;
    const params: any[] = [fiscalYear, periodType];

    if (category) {
      query += ` AND b.category = $3`;
      params.push(category);
    }

    query += ` ORDER BY b.period_number, b.category`;

    const budgets = await sql(query, params);

    // Optionally include actuals for comparison
    let actuals = null;
    if (includeActuals) {
      const actualsQuery = `
        SELECT 
          EXTRACT(MONTH FROM trandate) as period_number,
          CASE 
            WHEN account_type = 'Income' THEN 'revenue'
            WHEN account_type = 'Cost of Goods Sold' THEN 'cogs'
            WHEN account_type = 'Expense' THEN 'operating_expenses'
            ELSE 'other'
          END as category,
          SUM(amount) as actual_amount
        FROM general_ledger
        WHERE EXTRACT(YEAR FROM trandate) = $1
        GROUP BY EXTRACT(MONTH FROM trandate), 
          CASE 
            WHEN account_type = 'Income' THEN 'revenue'
            WHEN account_type = 'Cost of Goods Sold' THEN 'cogs'
            WHEN account_type = 'Expense' THEN 'operating_expenses'
            ELSE 'other'
          END
        ORDER BY period_number
      `;
      actuals = await sql(actualsQuery, [fiscalYear]);
    }

    // Get available categories
    const categoriesQuery = `SELECT DISTINCT category FROM budgets ORDER BY category`;
    const categories = await sql(categoriesQuery, []);

    return NextResponse.json({
      budgets,
      actuals,
      categories: categories.map((c: any) => c.category),
      fiscalYear,
      periodType,
    });

  } catch (error) {
    console.error('Budgets GET Error:', error);
    return NextResponse.json({ error: 'Failed to fetch budgets', details: String(error) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { fiscalYear, periodType, periodNumber, category, budgetAmount, notes } = body;

    if (!fiscalYear || !periodType || !periodNumber || !category || budgetAmount === undefined) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const result = await sql(`
      INSERT INTO budgets (fiscal_year, period_type, period_number, category, budget_amount, notes)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (fiscal_year, period_type, period_number, category) 
      DO UPDATE SET budget_amount = $5, notes = $6, updated_at = NOW()
      RETURNING *
    `, [fiscalYear, periodType, periodNumber, category, budgetAmount, notes]);

    return NextResponse.json({ success: true, budget: result[0] });

  } catch (error) {
    console.error('Budgets POST Error:', error);
    return NextResponse.json({ error: 'Failed to create budget', details: String(error) }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, budgetAmount, notes } = body;

    if (!id || budgetAmount === undefined) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const result = await sql(`
      UPDATE budgets 
      SET budget_amount = $2, notes = $3, updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [id, budgetAmount, notes]);

    if (result.length === 0) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, budget: result[0] });

  } catch (error) {
    console.error('Budgets PUT Error:', error);
    return NextResponse.json({ error: 'Failed to update budget', details: String(error) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing budget ID' }, { status: 400 });
    }

    await sql(`DELETE FROM budgets WHERE id = $1`, [id]);

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('Budgets DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to delete budget', details: String(error) }, { status: 500 });
  }
}