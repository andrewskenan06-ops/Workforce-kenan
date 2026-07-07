import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * Scenarios API
 * GET - Fetch scenarios
 * POST - Create/save scenario
 * PUT - Update scenario
 * DELETE - Remove scenario
 */

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const id = searchParams.get('id');
    const activeOnly = searchParams.get('activeOnly') !== 'false';

    if (id) {
      const result = await sql(`SELECT * FROM scenarios WHERE id = $1`, [id]);
      if (result.length === 0) {
        return NextResponse.json({ error: 'Scenario not found' }, { status: 404 });
      }
      return NextResponse.json({ scenario: result[0] });
    }

    let query = `
      SELECT 
        id, scenario_name, description, 
        base_period_start, base_period_end,
        expense_adjustments, product_adjustments,
        projected_revenue, projected_cogs, projected_expenses,
        projected_net_income, projected_net_margin,
        is_active, created_at, updated_at, created_by
      FROM scenarios
    `;
    
    if (activeOnly) {
      query += ` WHERE is_active = true`;
    }
    
    query += ` ORDER BY updated_at DESC`;

    const scenarios = await sql(query, []);

    return NextResponse.json({ scenarios });

  } catch (error) {
    console.error('Scenarios GET Error:', error);
    return NextResponse.json({ error: 'Failed to fetch scenarios', details: String(error) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      scenarioName,
      description,
      basePeriodStart,
      basePeriodEnd,
      expenseAdjustments,
      productAdjustments,
      projectedRevenue,
      projectedCogs,
      projectedExpenses,
      projectedNetIncome,
      projectedNetMargin,
      createdBy
    } = body;

    if (!scenarioName) {
      return NextResponse.json({ error: 'Scenario name is required' }, { status: 400 });
    }

    const result = await sql(`
      INSERT INTO scenarios (
        scenario_name, description, 
        base_period_start, base_period_end,
        expense_adjustments, product_adjustments,
        projected_revenue, projected_cogs, projected_expenses,
        projected_net_income, projected_net_margin,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `, [
      scenarioName, description,
      basePeriodStart, basePeriodEnd,
      JSON.stringify(expenseAdjustments || {}),
      JSON.stringify(productAdjustments || {}),
      projectedRevenue, projectedCogs, projectedExpenses,
      projectedNetIncome, projectedNetMargin,
      createdBy
    ]);

    return NextResponse.json({ success: true, scenario: result[0] });

  } catch (error) {
    console.error('Scenarios POST Error:', error);
    return NextResponse.json({ error: 'Failed to create scenario', details: String(error) }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, ...updates } = body;

    if (!id) {
      return NextResponse.json({ error: 'Scenario ID is required' }, { status: 400 });
    }

    // Build dynamic update query
    const fields = [];
    const values = [];
    let paramIndex = 1;

    if (updates.scenarioName !== undefined) {
      fields.push(`scenario_name = $${paramIndex++}`);
      values.push(updates.scenarioName);
    }
    if (updates.description !== undefined) {
      fields.push(`description = $${paramIndex++}`);
      values.push(updates.description);
    }
    if (updates.expenseAdjustments !== undefined) {
      fields.push(`expense_adjustments = $${paramIndex++}`);
      values.push(JSON.stringify(updates.expenseAdjustments));
    }
    if (updates.productAdjustments !== undefined) {
      fields.push(`product_adjustments = $${paramIndex++}`);
      values.push(JSON.stringify(updates.productAdjustments));
    }
    if (updates.projectedRevenue !== undefined) {
      fields.push(`projected_revenue = $${paramIndex++}`);
      values.push(updates.projectedRevenue);
    }
    if (updates.projectedCogs !== undefined) {
      fields.push(`projected_cogs = $${paramIndex++}`);
      values.push(updates.projectedCogs);
    }
    if (updates.projectedExpenses !== undefined) {
      fields.push(`projected_expenses = $${paramIndex++}`);
      values.push(updates.projectedExpenses);
    }
    if (updates.projectedNetIncome !== undefined) {
      fields.push(`projected_net_income = $${paramIndex++}`);
      values.push(updates.projectedNetIncome);
    }
    if (updates.projectedNetMargin !== undefined) {
      fields.push(`projected_net_margin = $${paramIndex++}`);
      values.push(updates.projectedNetMargin);
    }
    if (updates.isActive !== undefined) {
      fields.push(`is_active = $${paramIndex++}`);
      values.push(updates.isActive);
    }

    fields.push(`updated_at = NOW()`);
    values.push(id);

    const result = await sql(`
      UPDATE scenarios 
      SET ${fields.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `, values);

    if (result.length === 0) {
      return NextResponse.json({ error: 'Scenario not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, scenario: result[0] });

  } catch (error) {
    console.error('Scenarios PUT Error:', error);
    return NextResponse.json({ error: 'Failed to update scenario', details: String(error) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing scenario ID' }, { status: 400 });
    }

    // Soft delete - just mark as inactive
    await sql(`UPDATE scenarios SET is_active = false, updated_at = NOW() WHERE id = $1`, [id]);

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('Scenarios DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to delete scenario', details: String(error) }, { status: 500 });
  }
}