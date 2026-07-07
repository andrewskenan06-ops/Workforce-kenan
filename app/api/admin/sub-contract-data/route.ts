import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Normalize NetSuite date (MM/DD/YYYY, YYYY-MM-DD, or Date object) to a UTC Date
function parseDate(dateStr: string | Date): Date {
  if (dateStr instanceof Date) return dateStr;
  const str = String(dateStr);
  // Handle MM/DD/YYYY format
  const mdyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdyMatch) {
    return new Date(Date.UTC(parseInt(mdyMatch[3]), parseInt(mdyMatch[1]) - 1, parseInt(mdyMatch[2])));
  }
  return new Date(str + 'T00:00:00Z');
}

// Calculate the Monday (start of week) for a given date string
function getWeekStart(dateStr: string | Date): string {
  const d = parseDate(dateStr);
  const day = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diff = day === 0 ? 6 : day - 1; // days since Monday
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().split('T')[0];
}

// Format week range label: "March 3-7, 2026"
function formatWeekLabel(weekStart: string): string {
  const start = new Date(weekStart + 'T00:00:00Z');
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);

  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const startMonth = months[start.getUTCMonth()];
  const endMonth = months[end.getUTCMonth()];

  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${startMonth} ${start.getUTCDate()}-${end.getUTCDate()}, ${start.getUTCFullYear()}`;
  }
  return `${startMonth} ${start.getUTCDate()} - ${endMonth} ${end.getUTCDate()}, ${end.getUTCFullYear()}`;
}

// All known logistics/subcontractor vendors from NetSuite
const TRUCKING_VENDORS: { name: string; id: string }[] = [
  { name: 'ADR Contracting', id: '6224' },
  { name: 'Compliance Commodities', id: '45655' },
  { name: 'Cowart', id: '163210' },
  { name: 'Delta', id: '37654' },
  { name: 'EMO Trans Atlanta', id: '40185' },
  { name: 'Grier Brothers', id: '6346' },
  { name: 'Interstate Nationalease', id: '49597' },
  { name: 'Lewis Contracting Services, LLC', id: '31966' },
  { name: 'MBW Trucking', id: '31608' },
  { name: 'Primitivo Novoa', id: '24698' },
  { name: 'Scott Harper Trucking', id: '15776' },
  { name: 'SLD Transport', id: '209920' },
  { name: 'Total Quality Logistics', id: '10291' },
  { name: 'Trexler Trucking, Inc', id: '6497' },
  { name: 'US Bulk Transport Inc.', id: '24437' },
];

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const company = searchParams.get('company');
  const status = searchParams.get('status') || 'all';
  const fromDate = searchParams.get('from');
  const toDate = searchParams.get('to');

  const client = await pool.connect();

  try {
    // Build WHERE clauses
    const conditions: string[] = [];
    const params: any[] = [];
    let paramIdx = 1;

    if (company) {
      conditions.push(`trucking_company = $${paramIdx++}`);
      params.push(company);
    }

    if (status === 'unbilled') {
      conditions.push(`(cls_bill_number IS NULL OR cls_bill_number = '')`);
    } else if (status === 'billed') {
      conditions.push(`cls_bill_number IS NOT NULL AND cls_bill_number != ''`);
    }

    if (fromDate) {
      conditions.push(`delivery_date >= $${paramIdx++}`);
      params.push(fromDate);
    }

    if (toDate) {
      conditions.push(`delivery_date <= $${paramIdx++}`);
      params.push(toDate);
    }

    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    // Ensure rate overrides table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS sub_contract_rate_overrides (
        netsuite_internal_id TEXT PRIMARY KEY,
        approved_rate NUMERIC,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Fetch records with rate overrides joined in
    // Use a subquery to avoid column name conflicts with sc.*
    const query = `
      SELECT t.*,
        COALESCE(ro.approved_rate::text, t.approved_sub_rate) as effective_approved_rate
      FROM sub_contract t
      LEFT JOIN sub_contract_rate_overrides ro ON t.netsuite_internal_id = ro.netsuite_internal_id
      ${whereClause ? whereClause.replace(/delivery_date/g, 't.delivery_date').replace(/cls_bill_number/g, 't.cls_bill_number').replace(/trucking_company/g, 't.trucking_company') : ''}
      ORDER BY t.delivery_date DESC, t.document_number`;
    const { rows: rawRows } = await client.query(query, params);

    // Replace approved_sub_rate with the effective rate (override or original)
    const rows = rawRows.map(r => ({
      ...r,
      approved_sub_rate: r.effective_approved_rate || r.approved_sub_rate,
    }));

    // Get distinct trucking companies for filter dropdown
    const companiesResult = await client.query(
      `SELECT DISTINCT trucking_company FROM sub_contract WHERE trucking_company IS NOT NULL AND trucking_company != '' ORDER BY trucking_company`
    );

    // Compute summary stats
    const totalTransactions = rows.length;
    const unbilled = rows.filter(r => !r.cls_bill_number || r.cls_bill_number === '').length;
    const billed = rows.filter(r => r.cls_bill_number && r.cls_bill_number !== '').length;
    const totalApproved = rows.reduce((sum, r) => sum + (parseFloat(r.approved_sub_rate) || 0), 0);
    const totalCls = rows.reduce((sum, r) => sum + (parseFloat(r.shipping_rate_cls) || 0), 0);

    // Group by week
    const weekMap: Record<string, { weekStart: string; weekLabel: string; rows: any[] }> = {};

    for (const row of rows) {
      const dateStr = row.delivery_date || '';
      if (!dateStr) continue;

      const weekStart = getWeekStart(dateStr);
      if (!weekMap[weekStart]) {
        weekMap[weekStart] = {
          weekStart,
          weekLabel: formatWeekLabel(weekStart),
          rows: []
        };
      }
      weekMap[weekStart].rows.push(row);
    }

    // Sort weeks descending and compute week totals
    const weeks = Object.values(weekMap)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
      .map(week => ({
        ...week,
        totalApproved: week.rows.reduce((sum, r) => sum + (parseFloat(r.approved_sub_rate) || 0), 0),
        totalCls: week.rows.reduce((sum, r) => sum + (parseFloat(r.shipping_rate_cls) || 0), 0),
        count: week.rows.length,
        unbilledCount: week.rows.filter(r => !r.cls_bill_number || r.cls_bill_number === '').length
      }));

    // Include rows with no delivery date in a separate group
    const noDateRows = rows.filter(r => !r.delivery_date || r.delivery_date === '');

    return NextResponse.json({
      success: true,
      summary: {
        totalTransactions,
        unbilled,
        billed,
        totalApproved: Math.round(totalApproved * 100) / 100,
        totalCls: Math.round(totalCls * 100) / 100
      },
      companies: companiesResult.rows.map(r => r.trucking_company),
      truckingVendors: TRUCKING_VENDORS,
      weeks,
      noDateRows
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  } finally {
    client.release();
  }
}
