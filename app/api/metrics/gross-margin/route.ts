import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { 
  parseDateParams, 
  getDateRanges, 
  calculateChange,
  buildDateResponse 
} from '@/lib/dates';

/**
 * Gross Margin Analytics API
 * 
 * Query Params:
 *   period: ytd | mtd | qtd | last30 | last90 | lastMonth | lastQuarter | lastYear
 *   comparison: previousYear | previousPeriod | previousMonth | previousQuarter | none
 *   startDate: YYYY-MM-DD (for custom range)
 *   endDate: YYYY-MM-DD (for custom range)
 *   groupBy: summary | monthly | category | product
 *   limit: number (for product view, default 50)
 *   category: filter by category name
 */

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const groupBy = searchParams.get('groupBy') || 'summary';
  const limit = parseInt(searchParams.get('limit') || '50');
  const categoryFilter = searchParams.get('category');

  try {
    // Parse dates using unified library
    const dateParams = parseDateParams(searchParams);
    const ranges = getDateRanges(
      dateParams.period,
      dateParams.comparison,
      dateParams.startDate,
      dateParams.endDate
    );

    // Fetch current period data
    const currentData = await fetchGrossMarginData(
      ranges.current.startDate,
      ranges.current.endDate,
      groupBy,
      limit,
      categoryFilter
    );

    // Fetch comparison period data if requested
    let previousData = null;
    if (ranges.comparison) {
      previousData = await fetchGrossMarginData(
        ranges.comparison.startDate,
        ranges.comparison.endDate,
        groupBy,
        limit,
        categoryFilter
      );
    }

    // Calculate changes for summary
    const changes = previousData ? {
      revenue: calculateChange(currentData.summary.revenue, previousData.summary.revenue),
      cogs: calculateChange(currentData.summary.cogs, previousData.summary.cogs),
      grossProfit: calculateChange(currentData.summary.grossProfit, previousData.summary.grossProfit),
      marginPercent: calculateChange(currentData.summary.marginPercent, previousData.summary.marginPercent),
      transactionCount: calculateChange(currentData.summary.transactionCount, previousData.summary.transactionCount),
    } : null;

    // Build response based on groupBy
    let responseData: any = {
      success: true,
      summary: {
        current: currentData.summary,
        previous: previousData?.summary || null,
        changes,
      },
      ...buildDateResponse(ranges),
      timestamp: new Date().toISOString(),
    };

    // Add specific data based on groupBy
    switch (groupBy) {
      case 'monthly':
        responseData.monthly = currentData.monthly;
        responseData.previousMonthly = previousData?.monthly || null;
        break;
      case 'category':
        responseData.categories = mergeWithComparison(
          currentData.categories,
          previousData?.categories || [],
          'category'
        );
        break;
      case 'product':
        responseData.products = mergeWithComparison(
          currentData.products,
          previousData?.products || [],
          'item'
        );
        break;
      case 'summary':
      default:
        // Include top categories and products in summary view
        responseData.topCategories = currentData.categories.slice(0, 5);
        responseData.topProducts = currentData.products.slice(0, 10);
        responseData.bottomProducts = currentData.products
          .filter(p => p.marginPercent < 30)
          .sort((a, b) => a.marginPercent - b.marginPercent)
          .slice(0, 10);
        break;
    }

    return NextResponse.json(responseData);

  } catch (error) {
    console.error('Gross margin API error:', error);
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to fetch data',
      timestamp: new Date().toISOString(),
    }, { status: 500 });
  }
}

// ============================================
// DATA FETCHING
// ============================================

interface GrossMarginSummary {
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  transactionCount: number;
  avgOrderMargin: number;
}

interface CategoryData {
  category: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  itemCount: number;
}

interface ProductData {
  item: string;
  category: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  quantity: number;
}

interface MonthlyData {
  period: string;
  monthLabel: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

interface GrossMarginData {
  summary: GrossMarginSummary;
  monthly: MonthlyData[];
  categories: CategoryData[];
  products: ProductData[];
}

async function fetchGrossMarginData(
  startDate: string,
  endDate: string,
  groupBy: string,
  limit: number,
  categoryFilter: string | null
): Promise<GrossMarginData> {
  
  // SUMMARY
  const summaryQuery = await sql`
    SELECT
      SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
      SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
      COUNT(DISTINCT document_number) as transaction_count
    FROM general_ledger
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
      AND item IS NOT NULL
  `;

  const summaryRow = summaryQuery[0];
  const revenue = Number(summaryRow?.revenue) || 0;
  const cogs = Number(summaryRow?.cogs) || 0;
  const grossProfit = revenue - cogs;
  const transactionCount = Number(summaryRow?.transaction_count) || 0;

  const summary: GrossMarginSummary = {
    revenue,
    cogs,
    grossProfit,
    marginPercent: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
    transactionCount,
    avgOrderMargin: transactionCount > 0 ? grossProfit / transactionCount : 0,
  };

  // MONTHLY
  const monthlyQuery = await sql`
    SELECT
      DATE_TRUNC('month', trandate) as period,
      SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
      SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs
    FROM general_ledger
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
      AND item IS NOT NULL
    GROUP BY DATE_TRUNC('month', trandate)
    ORDER BY period
  `;

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  
  const monthly: MonthlyData[] = monthlyQuery.map((row: any) => {
    const rev = Number(row.revenue) || 0;
    const cost = Number(row.cogs) || 0;
    const profit = rev - cost;
    const date = new Date(row.period);
    return {
      period: row.period,
      monthLabel: `${monthNames[date.getMonth()]} ${date.getFullYear().toString().slice(2)}`,
      revenue: rev,
      cogs: cost,
      grossProfit: profit,
      marginPercent: rev > 0 ? (profit / rev) * 100 : 0,
    };
  });

  // CATEGORIES
  const categoryQuery = await sql`
    SELECT 
      COALESCE(item_class, 'Uncategorized') as category,
      SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
      SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
      COUNT(DISTINCT item) as item_count
    FROM general_ledger
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
      AND item IS NOT NULL
    GROUP BY item_class
    HAVING SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) > 0
    ORDER BY revenue DESC
    LIMIT 20
  `;

  const categories: CategoryData[] = categoryQuery.map((row: any) => {
    const rev = Number(row.revenue) || 0;
    const cost = Number(row.cogs) || 0;
    const profit = rev - cost;
    return {
      category: row.category,
      revenue: rev,
      cogs: cost,
      grossProfit: profit,
      marginPercent: rev > 0 ? (profit / rev) * 100 : 0,
      itemCount: Number(row.item_count) || 0,
    };
  });

  // PRODUCTS
  let productQuery;
  if (categoryFilter) {
    productQuery = await sql`
      SELECT 
        COALESCE(item, 'Unknown') as item,
        COALESCE(item_class, 'Uncategorized') as category,
        SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
        SUM(CASE WHEN account_type = 'Income' THEN ABS(CAST(quantity AS DECIMAL)) ELSE 0 END) as quantity
      FROM general_ledger
      WHERE trandate >= ${startDate}::date 
        AND trandate <= ${endDate}::date
        AND item IS NOT NULL
        AND item != ''
        AND item_class = ${categoryFilter}
      GROUP BY item, item_class
      HAVING SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) > 0
      ORDER BY revenue DESC
      LIMIT ${limit}
    `;
  } else {
    productQuery = await sql`
      SELECT 
        COALESCE(item, 'Unknown') as item,
        COALESCE(item_class, 'Uncategorized') as category,
        SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(CAST(amount AS DECIMAL)) ELSE 0 END) as cogs,
        SUM(CASE WHEN account_type = 'Income' THEN ABS(CAST(quantity AS DECIMAL)) ELSE 0 END) as quantity
      FROM general_ledger
      WHERE trandate >= ${startDate}::date 
        AND trandate <= ${endDate}::date
        AND item IS NOT NULL
        AND item != ''
      GROUP BY item, item_class
      HAVING SUM(CASE WHEN account_type = 'Income' THEN CAST(amount AS DECIMAL) ELSE 0 END) > 0
      ORDER BY revenue DESC
      LIMIT ${limit}
    `;
  }

  const products: ProductData[] = productQuery.map((row: any) => {
    const rev = Number(row.revenue) || 0;
    const cost = Number(row.cogs) || 0;
    const profit = rev - cost;
    return {
      item: row.item,
      category: row.category,
      revenue: rev,
      cogs: cost,
      grossProfit: profit,
      marginPercent: rev > 0 ? (profit / rev) * 100 : 0,
      quantity: Number(row.quantity) || 0,
    };
  });

  return { summary, monthly, categories, products };
}

// ============================================
// HELPERS
// ============================================

function mergeWithComparison<T extends { [key: string]: any }>(
  current: T[],
  previous: T[],
  keyField: string
): Array<T & { 
  prevRevenue: number; 
  prevMargin: number; 
  revenueChange: number; 
  marginChange: number;
}> {
  return current.map(item => {
    const prev = previous.find(p => p[keyField] === item[keyField]);
    const prevRevenue = prev?.revenue || 0;
    const prevMargin = prev?.marginPercent || 0;
    
    return {
      ...item,
      prevRevenue,
      prevMargin,
      revenueChange: prevRevenue > 0 ? ((item.revenue - prevRevenue) / prevRevenue) * 100 : 0,
      marginChange: item.marginPercent - prevMargin,
    };
  });
}