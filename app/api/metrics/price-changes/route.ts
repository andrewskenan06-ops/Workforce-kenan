import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * Price Changes API
 * GET - Fetch price changes with filters
 * POST - Create price change record
 * PUT - Update status (approve, export, etc.)
 * DELETE - Remove pending price change
 */

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get('status');
    const scenarioId = searchParams.get('scenarioId');
    const format = searchParams.get('format'); // 'csv' for NetSuite export

    let query = `
      SELECT 
        pc.id,
        pc.item,
        pc.item_class,
        pc.current_price,
        pc.new_price,
        pc.change_percent,
        pc.change_reason,
        pc.effective_date,
        pc.status,
        pc.approved_by,
        pc.approved_at,
        pc.exported_at,
        pc.netsuite_reference,
        pc.scenario_id,
        pc.created_at,
        pc.created_by,
        s.scenario_name
      FROM price_changes pc
      LEFT JOIN scenarios s ON pc.scenario_id = s.id
      WHERE 1=1
    `;
    const params: any[] = [];
    let paramIndex = 1;

    if (status) {
      query += ` AND pc.status = $${paramIndex++}`;
      params.push(status);
    }

    if (scenarioId) {
      query += ` AND pc.scenario_id = $${paramIndex++}`;
      params.push(scenarioId);
    }

    query += ` ORDER BY pc.created_at DESC`;

    const priceChanges = await sql(query, params);

    // If CSV format requested, return as downloadable CSV
    if (format === 'csv') {
      const csvRows = [
        'Item,Item Class,Current Price,New Price,Change %,Effective Date,Status'
      ];
      
      priceChanges.forEach((pc: any) => {
        csvRows.push(
          `"${pc.item}","${pc.item_class || ''}",${pc.current_price},${pc.new_price},${pc.change_percent},${pc.effective_date},${pc.status}`
        );
      });

      return new NextResponse(csvRows.join('\n'), {
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="price-changes-${new Date().toISOString().split('T')[0]}.csv"`
        }
      });
    }

    // Get summary stats
    const stats = {
      pending: priceChanges.filter((pc: any) => pc.status === 'pending').length,
      approved: priceChanges.filter((pc: any) => pc.status === 'approved').length,
      exported: priceChanges.filter((pc: any) => pc.status === 'exported').length,
      applied: priceChanges.filter((pc: any) => pc.status === 'applied').length,
    };

    return NextResponse.json({ priceChanges, stats });

  } catch (error) {
    console.error('Price Changes GET Error:', error);
    return NextResponse.json({ error: 'Failed to fetch price changes', details: String(error) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    
    // Support bulk insert from scenario
    if (Array.isArray(body.changes)) {
      const results = [];
      
      for (const change of body.changes) {
        const {
          item, itemClass, currentPrice, newPrice, changePercent,
          changeReason, effectiveDate, scenarioId, createdBy
        } = change;

        const result = await sql(`
          INSERT INTO price_changes (
            item, item_class, current_price, new_price, change_percent,
            change_reason, effective_date, scenario_id, created_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *
        `, [
          item, itemClass, currentPrice, newPrice, changePercent,
          changeReason, effectiveDate, scenarioId, createdBy
        ]);
        
        results.push(result[0]);
      }

      return NextResponse.json({ success: true, priceChanges: results, count: results.length });
    }

    // Single insert
    const {
      item, itemClass, currentPrice, newPrice, changePercent,
      changeReason, effectiveDate, scenarioId, createdBy
    } = body;

    if (!item || newPrice === undefined) {
      return NextResponse.json({ error: 'Item and new price are required' }, { status: 400 });
    }

    const result = await sql(`
      INSERT INTO price_changes (
        item, item_class, current_price, new_price, change_percent,
        change_reason, effective_date, scenario_id, created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `, [
      item, itemClass, currentPrice, newPrice, changePercent,
      changeReason, effectiveDate || new Date().toISOString().split('T')[0],
      scenarioId, createdBy
    ]);

    return NextResponse.json({ success: true, priceChange: result[0] });

  } catch (error) {
    console.error('Price Changes POST Error:', error);
    return NextResponse.json({ error: 'Failed to create price change', details: String(error) }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, ids, action, approvedBy, netsuiteReference } = body;

    // Bulk update
    if (ids && Array.isArray(ids)) {
      let updateQuery = '';
      
      switch (action) {
        case 'approve':
          updateQuery = `UPDATE price_changes SET status = 'approved', approved_by = $1, approved_at = NOW() WHERE id = ANY($2)`;
          await sql(updateQuery, [approvedBy, ids]);
          break;
        case 'export':
          updateQuery = `UPDATE price_changes SET status = 'exported', exported_at = NOW() WHERE id = ANY($1) AND status = 'approved'`;
          await sql(updateQuery, [ids]);
          break;
        case 'apply':
          updateQuery = `UPDATE price_changes SET status = 'applied', netsuite_reference = $1 WHERE id = ANY($2) AND status = 'exported'`;
          await sql(updateQuery, [netsuiteReference, ids]);
          break;
        case 'reject':
          updateQuery = `UPDATE price_changes SET status = 'rejected' WHERE id = ANY($1)`;
          await sql(updateQuery, [ids]);
          break;
        default:
          return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
      }

      return NextResponse.json({ success: true, updatedCount: ids.length });
    }

    // Single update
    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    let result;
    switch (action) {
      case 'approve':
        result = await sql(
          `UPDATE price_changes SET status = 'approved', approved_by = $2, approved_at = NOW() WHERE id = $1 RETURNING *`,
          [id, approvedBy]
        );
        break;
      case 'export':
        result = await sql(
          `UPDATE price_changes SET status = 'exported', exported_at = NOW() WHERE id = $1 AND status = 'approved' RETURNING *`,
          [id]
        );
        break;
      case 'apply':
        result = await sql(
          `UPDATE price_changes SET status = 'applied', netsuite_reference = $2 WHERE id = $1 AND status = 'exported' RETURNING *`,
          [id, netsuiteReference]
        );
        break;
      case 'reject':
        result = await sql(
          `UPDATE price_changes SET status = 'rejected' WHERE id = $1 RETURNING *`,
          [id]
        );
        break;
      default:
        // Generic update
        const { newPrice, changeReason, effectiveDate } = body;
        result = await sql(
          `UPDATE price_changes SET new_price = COALESCE($2, new_price), change_reason = COALESCE($3, change_reason), effective_date = COALESCE($4, effective_date) WHERE id = $1 RETURNING *`,
          [id, newPrice, changeReason, effectiveDate]
        );
    }

    return NextResponse.json({ success: true, priceChange: result?.[0] });

  } catch (error) {
    console.error('Price Changes PUT Error:', error);
    return NextResponse.json({ error: 'Failed to update price change', details: String(error) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing ID' }, { status: 400 });
    }

    // Only allow deletion of pending changes
    const result = await sql(
      `DELETE FROM price_changes WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id]
    );

    if (result.length === 0) {
      return NextResponse.json({ error: 'Cannot delete non-pending price change' }, { status: 400 });
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('Price Changes DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to delete price change', details: String(error) }, { status: 500 });
  }
}