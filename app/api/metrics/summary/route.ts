import { NextRequest, NextResponse } from 'next/server';
import { sql, getDateRange } from '@/lib/db';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const period      = searchParams.get('period')      || 'ytd';
  const compareYear = searchParams.get('compareYear') || '';

  try {
    const { startDate, endDate } = getDateRange(period);

    function shiftYear(dateStr: string, delta: number): string {
      const d = new Date(dateStr + 'T00:00:00');
      d.setFullYear(d.getFullYear() + delta);
      return d.toISOString().split('T')[0];
    }

    // P&L: use SIGNED amount (not ABS — reversals should net out, not double up).
    const plQuery = (start: string, end: string) => sql`
      SELECT
        SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Income' AND account NOT LIKE '%4800%' THEN amount ELSE 0 END) as product_revenue,
        SUM(CASE WHEN account_type = 'Income' AND account LIKE '%4800%' THEN amount ELSE 0 END) as delivery_revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END) as cogs,
        SUM(CASE WHEN account_type = 'Expense' THEN amount ELSE 0 END) as operating_expenses
      FROM general_ledger
      WHERE trandate >= ${start} AND trandate <= ${end}
    `;

    const laborQuery = (start: string, end: string) => sql`
      SELECT
        SUM(amount) as total_labor_cost,
        SUM(hours) as total_hours
      FROM paycheck
      WHERE check_date >= ${start} AND check_date <= ${end}
    `;

    const promises: Promise<any>[] = [plQuery(startDate, endDate), laborQuery(startDate, endDate)];

    if (compareYear) {
      const delta = parseInt(compareYear) - new Date().getFullYear();
      promises.push(plQuery(shiftYear(startDate, delta), shiftYear(endDate, delta)));
      promises.push(laborQuery(shiftYear(startDate, delta), shiftYear(endDate, delta)));
    }

    const results = await Promise.all(promises);
    const [plData, laborData] = results;
    const compPlData    = compareYear ? results[2] : null;
    const compLaborData = compareYear ? results[3] : null;

    function computeMetrics(pl: any[], labor: any[]) {
      const revenue           = Number(pl[0]?.revenue)            || 0;
      const productRevenue    = Number(pl[0]?.product_revenue)    || 0;
      const deliveryRevenue   = Number(pl[0]?.delivery_revenue)   || 0;
      const cogs              = Number(pl[0]?.cogs)               || 0;
      const operatingExpenses = Number(pl[0]?.operating_expenses) || 0;
      const grossProfit       = revenue - cogs;
      const operatingIncome   = grossProfit - operatingExpenses;
      const netIncome         = operatingIncome;
      const totalLaborCost    = Number(labor[0]?.total_labor_cost) || 0;
      return {
        pl: {
          revenue, productRevenue, deliveryRevenue, cogs, grossProfit,
          operatingExpenses, operatingIncome, netIncome,
          netMarginPercent:       revenue > 0 ? (netIncome       / revenue) * 100 : 0,
          operatingMarginPercent: revenue > 0 ? (operatingIncome / revenue) * 100 : 0,
        },
        grossMargin: { grossMarginPercent: revenue > 0 ? (grossProfit / revenue) * 100 : 0 },
        sales: { totalSales: revenue, orderCount: 0 },
        labor: {
          totalLaborCost,
          laborAsPercentOfRevenue: revenue > 0 ? (totalLaborCost / revenue) * 100 : 0,
        },
      };
    }

    return NextResponse.json({
      success: true,
      data:       computeMetrics(plData, laborData),
      comparison: compPlData ? computeMetrics(compPlData, compLaborData!) : null,
      period,
      compareYear: compareYear || null,
      timestamp: new Date().toISOString(),
    });

  } catch (error) {
    console.error('Summary API error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch data', timestamp: new Date().toISOString() },
      { status: 500 },
    );
  }
}