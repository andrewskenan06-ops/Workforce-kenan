import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * P&L API - Fixed Version
 * - Correct net income calculation (no incorrect abs() usage)
 * - Product margins with sales unit pricing
 * - Payroll by employee with Earnings/Deductions/Tax
 */

// Account grouping rules (from Tableau workbook)
const ACCOUNT_GROUP_RULES = [
  { pattern: /^609[01]|^69[0-9]|trucking/i, group: 'Trucking Expense', adjustable: true },
  { pattern: /^605[2357]|^606[019]|^6075/i, group: 'Payroll Excluding Truckers', adjustable: true },
  { pattern: /^6072|health insurance/i, group: 'Health Insurance', adjustable: true },
  { pattern: /^607[01]|payroll tax/i, group: 'Payroll Taxes', adjustable: false },
  { pattern: /^6099|workers comp/i, group: 'Workers Comp', adjustable: false },
  { pattern: /rent|lease|property|facility|building/i, group: 'Property & Facilities', adjustable: true },
  { pattern: /utilit|electric|water|phone|internet|telecom/i, group: 'Utilities', adjustable: true },
  { pattern: /marketing|advertis|promotion/i, group: 'Sales & Marketing', adjustable: true },
  { pattern: /depreciation|amortization/i, group: 'Depreciation', adjustable: false },
  { pattern: /loader|equipment/i, group: 'Loader & Equipment', adjustable: true },
  { pattern: /insurance/i, group: 'Insurance', adjustable: true },
  { pattern: /^6074|uniform/i, group: 'Uniforms', adjustable: true },
  { pattern: /^607[36]|training|human resource/i, group: 'Human Resources', adjustable: true },
  { pattern: /erp|software|computer|technology/i, group: 'Technology & Software', adjustable: true },
  { pattern: /interest/i, group: 'Interest Expense', adjustable: false },
  { pattern: /bad debt/i, group: 'Bad Debt', adjustable: false },
  { pattern: /^6100|christmas/i, group: 'Christmas Tree Operations', adjustable: true },
];

function getExpenseGroup(account: string): { group: string; adjustable: boolean } {
  for (const rule of ACCOUNT_GROUP_RULES) {
    if (rule.pattern.test(account)) {
      return { group: rule.group, adjustable: rule.adjustable };
    }
  }
  return { group: 'Other Operating Expenses', adjustable: true };
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const startDate = searchParams.get('startDate') || `${new Date().getFullYear()}-01-01`;
    const endDate = searchParams.get('endDate') || new Date().toISOString().split('T')[0];
    const includeProducts = searchParams.get('includeProducts') === 'true';
    const includePayroll = searchParams.get('includePayroll') === 'true';
    const includeMonthly = searchParams.get('includeMonthly') === 'true';

    // 1. Main P&L by account type - use raw amounts from DB
    const summaryQuery = `
      SELECT 
        account_type,
        SUM(amount) as total
      FROM general_ledger
      WHERE trandate >= $1 AND trandate <= $2
      GROUP BY account_type
    `;
    const summaryResult = await sql(summaryQuery, [startDate, endDate]);

    // Build totals from raw DB values
    let revenue = 0;
    let cogs = 0;
    let expenses = 0;
    let otherIncome = 0;
    let otherExpense = 0;

    for (const row of summaryResult) {
      const amount = parseFloat(row.total) || 0;
      const accType = (row.account_type || '').toLowerCase().trim();

      if (accType === 'income') {
        revenue = amount;  // Positive in DB
      } else if (accType === 'cost of goods sold') {
        cogs = amount;  // Positive in DB (debit)
      } else if (accType === 'expense') {
        expenses = amount;  // Positive in DB (debit)
      } else if (accType === 'other income') {
        otherIncome = amount;  // Could be positive or negative
      } else if (accType === 'other expense') {
        otherExpense = amount;  // Positive in DB (debit)
      }
    }

    // Calculate P&L - CORRECT FORMULA
    const grossProfit = revenue - cogs;
    const operatingIncome = grossProfit - expenses;
    const netIncome = operatingIncome + otherIncome - otherExpense;

    // 2. Expense breakdown by account
    const expenseQuery = `
      SELECT 
        account,
        SUM(amount) as total
      FROM general_ledger
      WHERE trandate >= $1 AND trandate <= $2
        AND account_type = 'Expense'
      GROUP BY account
      ORDER BY SUM(amount) DESC
    `;
    const expenseResult = await sql(expenseQuery, [startDate, endDate]);

    const expensesByGroup: Record<string, { total: number; adjustable: boolean; accounts: { account: string; amount: number }[] }> = {};

    for (const row of expenseResult) {
      const amount = parseFloat(row.total) || 0;
      const account = row.account || 'Unknown';
      const { group, adjustable } = getExpenseGroup(account);

      if (!expensesByGroup[group]) {
        expensesByGroup[group] = { total: 0, adjustable, accounts: [] };
      }
      expensesByGroup[group].total += amount;
      expensesByGroup[group].accounts.push({ account, amount });
    }

    const sortedExpenseGroups = Object.entries(expensesByGroup)
      .map(([group, data]) => ({
        group,
        total: data.total,
        adjustable: data.adjustable,
        accounts: data.accounts.sort((a, b) => b.amount - a.amount),
        percentOfRevenue: revenue > 0 ? (data.total / revenue) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    // 3. Product margins - read pre-calculated columns
    let productMargins = null;
    if (includeProducts) {
      const productQuery = `
        SELECT 
          item,
          item_class,
          SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) as revenue,
          SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END) as cogs,
          SUM(CASE WHEN account_type = 'Income' THEN COALESCE(qty_sale_unit, 0) ELSE 0 END) as qty_sale_units,
          SUM(CASE WHEN account_type = 'Income' THEN COALESCE(qty_standard_unit, 0) ELSE 0 END) as qty_standard_units,
          AVG(CASE WHEN account_type = 'Income' AND price_per_sale_unit > 0 THEN price_per_sale_unit ELSE NULL END) as avg_price_per_unit
        FROM general_ledger
        WHERE trandate >= $1 AND trandate <= $2
          AND item IS NOT NULL AND item != ''
        GROUP BY item, item_class
        HAVING SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) > 0
        ORDER BY SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) DESC
        LIMIT 100
      `;
      const productResult = await sql(productQuery, [startDate, endDate]);

      productMargins = productResult.map((row: any) => {
        const rev = parseFloat(row.revenue) || 0;
        const cost = parseFloat(row.cogs) || 0;
        const qtySalesUnits = parseFloat(row.qty_sale_units) || 0;
        const qtyStandardUnits = parseFloat(row.qty_standard_units) || 0;
        const pricePerSaleUnit = parseFloat(row.avg_price_per_unit) || 0;
        const costPerSaleUnit = qtySalesUnits > 0 ? cost / qtySalesUnits : 0;

        const grossProfit = rev - cost;
        const marginPercent = rev > 0 ? (grossProfit / rev) * 100 : 0;

        return {
          item: row.item,
          itemClass: row.item_class,
          revenue: rev,
          cogs: cost,
          qtySalesUnits,
          qtyStandardUnits,
          pricePerSaleUnit,
          costPerSaleUnit,
          grossProfit,
          marginPercent,
        };
      });
    }

    // 4. Payroll by employee with Earnings/Deductions/Tax
    let payrollBreakdown = null;
    if (includePayroll) {
      const payrollQuery = `
        SELECT 
          employee,
          SUM(CASE WHEN payroll_item_type = 'Earning' THEN amount ELSE 0 END) as earnings,
          SUM(CASE WHEN payroll_item_type = 'Deduction' THEN amount ELSE 0 END) as deductions,
          SUM(CASE WHEN payroll_item_type = 'Tax' THEN amount ELSE 0 END) as taxes,
          SUM(CASE WHEN payroll_item_type = 'Earning' THEN COALESCE(hours, 0) ELSE 0 END) as total_hours,
          COUNT(DISTINCT check_date) as pay_periods
        FROM paycheck
        WHERE check_date >= $1 AND check_date <= $2
        GROUP BY employee
        HAVING SUM(CASE WHEN payroll_item_type = 'Earning' THEN amount ELSE 0 END) > 0
        ORDER BY SUM(CASE WHEN payroll_item_type = 'Earning' THEN amount ELSE 0 END) DESC
      `;
      const payrollResult = await sql(payrollQuery, [startDate, endDate]);

      payrollBreakdown = payrollResult.map((row: any) => {
        const earnings = parseFloat(row.earnings) || 0;
        const deductions = parseFloat(row.deductions) || 0;
        const taxes = parseFloat(row.taxes) || 0;
        const hours = parseFloat(row.total_hours) || 0;
        const netPay = earnings + deductions + taxes; // deductions and taxes are negative

        return {
          employee: row.employee,
          earnings,
          deductions,
          taxes,
          netPay,
          hours,
          payPeriods: parseInt(row.pay_periods) || 0,
          avgHourlyRate: hours > 0 ? earnings / hours : 0,
        };
      });
    }

    // 5. Monthly breakdown
    let monthlyData = null;
    if (includeMonthly) {
      const monthlyQuery = `
        SELECT 
          DATE_TRUNC('month', trandate)::date as month,
          SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) as revenue,
          SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END) as cogs,
          SUM(CASE WHEN account_type = 'Expense' THEN amount ELSE 0 END) as expenses,
          SUM(CASE WHEN account_type = 'Other Income' THEN amount ELSE 0 END) as other_income,
          SUM(CASE WHEN account_type = 'Other Expense' THEN amount ELSE 0 END) as other_expense
        FROM general_ledger
        WHERE trandate >= $1 AND trandate <= $2
        GROUP BY DATE_TRUNC('month', trandate)
        ORDER BY month
      `;
      const monthlyResult = await sql(monthlyQuery, [startDate, endDate]);

      monthlyData = monthlyResult.map((row: any) => {
        const rev = parseFloat(row.revenue) || 0;
        const cost = parseFloat(row.cogs) || 0;
        const exp = parseFloat(row.expenses) || 0;
        const othInc = parseFloat(row.other_income) || 0;
        const othExp = parseFloat(row.other_expense) || 0;

        const grossProfit = rev - cost;
        const operatingIncome = grossProfit - exp;
        const netIncome = operatingIncome + othInc - othExp;

        return {
          month: row.month,
          revenue: rev,
          cogs: cost,
          grossProfit,
          grossMargin: rev > 0 ? (grossProfit / rev) * 100 : 0,
          expenses: exp,
          operatingIncome,
          otherIncome: othInc,
          otherExpense: othExp,
          netIncome,
          netMargin: rev > 0 ? (netIncome / rev) * 100 : 0,
        };
      });
    }

    // Monthly trend for chart
    const monthlyTrend = monthlyData || [];

    // 6. Monthly expenses by group - FOR BUDGET DASHBOARD
    let monthlyExpensesByGroup: Record<string, Record<string, number>> = {};
    if (includeMonthly) {
      const monthlyExpenseQuery = `
        SELECT 
          TO_CHAR(trandate, 'YYYY-MM') as month,
          account,
          SUM(amount) as total
        FROM general_ledger
        WHERE trandate >= $1 AND trandate <= $2
          AND account_type = 'Expense'
        GROUP BY TO_CHAR(trandate, 'YYYY-MM'), account
        ORDER BY month, account
      `;
      const monthlyExpenseResult = await sql(monthlyExpenseQuery, [startDate, endDate]);
      
      for (const row of monthlyExpenseResult) {
        const month = row.month;
        const account = row.account || 'Unknown';
        const amount = parseFloat(row.total) || 0;
        const { group } = getExpenseGroup(account);
        
        if (!monthlyExpensesByGroup[month]) {
          monthlyExpensesByGroup[month] = {};
        }
        if (!monthlyExpensesByGroup[month][group]) {
          monthlyExpensesByGroup[month][group] = 0;
        }
        monthlyExpensesByGroup[month][group] += amount;
      }
    }

    // 7. Monthly payroll totals - FOR BUDGET DASHBOARD (fixes Labor % calculation)
    let monthlyPayroll: Array<{ month: string; hours: number; earnings: number }> = [];
    if (includePayroll) {
      const monthlyPayrollQuery = `
        SELECT 
          TO_CHAR(check_date, 'YYYY-MM') as month,
          SUM(CASE WHEN payroll_item_type = 'Earning' THEN COALESCE(hours, 0) ELSE 0 END) as hours,
          SUM(CASE WHEN payroll_item_type = 'Earning' THEN amount ELSE 0 END) as earnings
        FROM paycheck
        WHERE check_date >= $1 AND check_date <= $2
        GROUP BY TO_CHAR(check_date, 'YYYY-MM')
        ORDER BY month
      `;
      const monthlyPayrollResult = await sql(monthlyPayrollQuery, [startDate, endDate]);
      
      monthlyPayroll = monthlyPayrollResult.map((row: any) => ({
        month: row.month,
        hours: parseFloat(row.hours) || 0,
        earnings: parseFloat(row.earnings) || 0,
      }));
    }

    return NextResponse.json({
      period: { startDate, endDate },
      summary: {
        revenue,
        cogs,
        grossProfit,
        grossMargin: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
        operatingExpenses: expenses,
        operatingIncome,
        operatingMargin: revenue > 0 ? (operatingIncome / revenue) * 100 : 0,
        otherIncome,
        otherExpense,
        netIncome,
        netMargin: revenue > 0 ? (netIncome / revenue) * 100 : 0,
      },
      expensesByGroup: sortedExpenseGroups,
      productMargins,
      payrollBreakdown,
      monthlyData,
      monthlyTrend,
      monthlyExpensesByGroup,
      monthlyPayroll,
    });

  } catch (error) {
    console.error('P&L API Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch P&L data', details: String(error) },
      { status: 500 }
    );
  }
}