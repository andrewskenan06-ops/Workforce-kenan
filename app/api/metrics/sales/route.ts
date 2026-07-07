import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

// Helper to parse dates and calculate ranges
function getDateRange(period: string, compareToYear?: number) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const targetYear = compareToYear || currentYear;
  
  let startDate: Date;
  let endDate: Date;
  
  switch (period) {
    case 'today':
      startDate = new Date(targetYear, now.getMonth(), now.getDate());
      endDate = new Date(targetYear, now.getMonth(), now.getDate());
      break;
    case 'yesterday':
      const yest = new Date(now);
      yest.setDate(yest.getDate() - 1);
      startDate = new Date(compareToYear ? targetYear : yest.getFullYear(), yest.getMonth(), yest.getDate());
      endDate = new Date(startDate);
      break;
    case 'wtd': {
      const dow = now.getDay(); // 0=Sun
      const monday = new Date(now);
      monday.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1));
      startDate = new Date(targetYear, monday.getMonth(), monday.getDate());
      endDate = compareToYear ? new Date(targetYear, now.getMonth(), now.getDate()) : now;
      break;
    }
    case 'ytd':
      startDate = new Date(targetYear, 0, 1);
      endDate = compareToYear
        ? new Date(targetYear, now.getMonth(), now.getDate())
        : now;
      break;
    case 'mtd':
      startDate = new Date(targetYear, now.getMonth(), 1);
      endDate = compareToYear
        ? new Date(targetYear, now.getMonth(), now.getDate())
        : now;
      break;
    case 'qtd': {
      const quarter = Math.floor(now.getMonth() / 3);
      startDate = new Date(targetYear, quarter * 3, 1);
      endDate = compareToYear
        ? new Date(targetYear, now.getMonth(), now.getDate())
        : now;
      break;
    }
    case 'last7':
      endDate = compareToYear ? new Date(targetYear, now.getMonth(), now.getDate()) : now;
      startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 7);
      break;
    case 'last30':
      endDate = compareToYear ? new Date(targetYear, now.getMonth(), now.getDate()) : now;
      startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 30);
      break;
    case 'last90':
      endDate = compareToYear ? new Date(targetYear, now.getMonth(), now.getDate()) : now;
      startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 90);
      break;
    case 'last12months':
      endDate = compareToYear ? new Date(targetYear, now.getMonth(), now.getDate()) : now;
      startDate = new Date(endDate);
      startDate.setFullYear(startDate.getFullYear() - 1);
      break;
    case 'lastYear':
      startDate = new Date(currentYear - 1, 0, 1);
      endDate = new Date(currentYear - 1, 11, 31);
      break;
    default: // full year
      startDate = new Date(targetYear, 0, 1);
      endDate = new Date(targetYear, 11, 31);
  }
  
  return {
    startDate: startDate.toISOString().split('T')[0],
    endDate: endDate.toISOString().split('T')[0]
  };
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const view = searchParams.get('view') || 'summary';
  const period = searchParams.get('period') || 'ytd';
  const compareYear = searchParams.get('compareYear');
  const limit = parseInt(searchParams.get('limit') || '25');

  try {
    const { startDate, endDate } = getDateRange(period);
    
    // If comparing, get both periods
    let compareData = null;
    if (compareYear) {
      const compareDates = getDateRange(period, parseInt(compareYear));
      compareData = await getDataForView(view, compareDates.startDate, compareDates.endDate, limit);
    }
    
    const currentData = await getDataForView(view, startDate, endDate, limit);
    
    return NextResponse.json({
      success: true,
      data: currentData,
      comparison: compareData,
      period: { startDate, endDate },
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Sales API error:', error);
    return NextResponse.json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Failed to fetch data',
      timestamp: new Date().toISOString() 
    }, { status: 500 });
  }
}

async function getDataForView(view: string, startDate: string, endDate: string, limit: number) {
  switch (view) {
    case 'summary':
      return getSummary(startDate, endDate);
    case 'trends':
      return getTrends(startDate, endDate);
    case 'products':
      return getProducts(startDate, endDate, limit);
    case 'categories':
      return getCategories(startDate, endDate);
    case 'customers':
      return getCustomers(startDate, endDate, limit);
    case 'customerTypes':
      return getCustomerTypes(startDate, endDate);
    case 'channels':
      return getChannels(startDate, endDate);
    case 'methods':
      return getMethods(startDate, endDate);
    case 'fulfillment':
      return getFulfillment(startDate, endDate);
    case 'sources':
      return getSources(startDate, endDate);
    case 'employees':
      return getEmployees(startDate, endDate, limit);
    case 'zones':
      return getZones(startDate, endDate);
    default:
      return getSummary(startDate, endDate);
  }
}

// ============ VIEW FUNCTIONS ============
// Updated for NUMERIC columns (using COALESCE instead of CAST/NULLIF)

async function getSummary(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      COUNT(DISTINCT document_number) as transaction_count,
      COUNT(DISTINCT customer_name) as customer_count,
      COALESCE(SUM(amount), 0) as total_revenue,
      COALESCE(SUM(est_gross_profit), 0) as total_profit,
      COALESCE(SUM(quantity_uom), 0) as total_units,
      COALESCE(SUM(est_extended_cost), 0) as total_cost
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
  `;
  
  const row = data[0];
  const revenue = Number(row?.total_revenue) || 0;
  const profit = Number(row?.total_profit) || 0;
  const cost = Number(row?.total_cost) || 0;
  const transactions = Number(row?.transaction_count) || 0;
  
  return {
    totalRevenue: revenue,
    totalProfit: profit,
    totalCost: cost,
    grossMarginPercent: revenue > 0 ? (profit / revenue) * 100 : 0,
    transactionCount: transactions,
    customerCount: Number(row?.customer_count) || 0,
    totalUnits: Number(row?.total_units) || 0,
    avgOrderValue: transactions > 0 ? revenue / transactions : 0,
    avgUnitsPerOrder: transactions > 0 ? Number(row?.total_units) / transactions : 0
  };
}

async function getTrends(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      DATE_TRUNC('month', trandate) as period,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit,
      COALESCE(SUM(quantity_uom), 0) as units
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY DATE_TRUNC('month', trandate)
    ORDER BY period
  `;
  
  return data.map((row: any) => ({
    period: row.period,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    units: Number(row.units) || 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    avgOrderValue: Number(row.transactions) > 0
      ? Number(row.revenue) / Number(row.transactions)
      : 0
  }));
}

async function getProducts(startDate: string, endDate: string, limit: number) {
  const [data, totalRow] = await Promise.all([
    sql`
      SELECT
        COALESCE(item, 'Unknown') as product,
        COALESCE(item_class, 'Uncategorized') as category,
        COUNT(DISTINCT document_number) as transactions,
        COALESCE(SUM(amount), 0) as revenue,
        COALESCE(SUM(est_gross_profit), 0) as profit,
        COALESCE(SUM(quantity_uom), 0) as units
      FROM sales_by_item
      WHERE trandate >= ${startDate}::date
        AND trandate <= ${endDate}::date
      GROUP BY item, item_class
      ORDER BY revenue DESC
      LIMIT ${limit}
    `,
    sql`
      SELECT COALESCE(SUM(amount), 0) as total_revenue
      FROM sales_by_item
      WHERE trandate >= ${startDate}::date
        AND trandate <= ${endDate}::date
    `
  ]);

  const totalRevenue = Number(totalRow[0]?.total_revenue) || 0;

  return data.map((row: any, idx: number) => {
    const revenue = Number(row.revenue) || 0;
    const profit = Number(row.profit) || 0;
    return {
      rank: idx + 1,
      product: row.product,
      category: row.category,
      transactions: Number(row.transactions) || 0,
      revenue,
      profit,
      units: Number(row.units) || 0,
      marginPercent: revenue > 0 ? (profit / revenue) * 100 : 0,
      revenuePercent: totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0
    };
  });
}

async function getCategories(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      COALESCE(item_class, 'Uncategorized') as category,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT item) as product_count,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit,
      COALESCE(SUM(quantity_uom), 0) as units
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY item_class
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    category: row.category,
    transactions: Number(row.transactions) || 0,
    productCount: Number(row.product_count) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    units: Number(row.units) || 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}

async function getCustomers(startDate: string, endDate: string, limit: number) {
  const data = await sql`
    SELECT 
      COALESCE(customer_name, 'Unknown') as customer,
      COALESCE(is_individual, 'F') as is_individual,
      COUNT(DISTINCT document_number) as transactions,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY customer_name, is_individual
    ORDER BY revenue DESC
    LIMIT ${limit}
  `;
  
  return data.map((row: any) => ({
    customer: row.customer,
    type: row.is_individual === 'T' ? 'DIY' : 'Pro',
    transactions: Number(row.transactions) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0
  }));
}

async function getCustomerTypes(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      CASE WHEN is_individual = 'T' THEN 'DIY' ELSE 'Pro' END as customer_type,
      COUNT(DISTINCT customer_name) as customer_count,
      COUNT(DISTINCT document_number) as transactions,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit,
      COALESCE(SUM(quantity_uom), 0) as units
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY CASE WHEN is_individual = 'T' THEN 'DIY' ELSE 'Pro' END
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    type: row.customer_type,
    customerCount: Number(row.customer_count) || 0,
    transactions: Number(row.transactions) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    units: Number(row.units) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}

async function getChannels(startDate: string, endDate: string) {
  // Use method_of_placing_order (custbody71) as primary channel signal.
  // Value 6 = "Web" (set by NLWebStore sync script).
  // Fall back to source field if method_of_placing_order is null.
  const data = await sql`
    SELECT
      CASE
        WHEN method_of_placing_order ILIKE '%web%'
          OR source = 'NLWebStore'
        THEN 'Online'
        ELSE 'Offline'
      END as channel,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date
      AND trandate <= ${endDate}::date
    GROUP BY CASE
        WHEN method_of_placing_order ILIKE '%web%'
          OR source = 'NLWebStore'
        THEN 'Online'
        ELSE 'Offline'
      END
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    channel: row.channel,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}

async function getMethods(startDate: string, endDate: string) {
  const data = await sql`
    SELECT
      COALESCE(NULLIF(TRIM(method_of_placing_order), ''), 'Not Set') as method,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date
      AND trandate <= ${endDate}::date
    GROUP BY COALESCE(NULLIF(TRIM(method_of_placing_order), ''), 'Not Set')
    ORDER BY revenue DESC
  `;

  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);

  return data.map((row: any) => ({
    method: row.method,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    avgOrderValue: Number(row.transactions) > 0
      ? Number(row.revenue) / Number(row.transactions)
      : 0,
    marginPercent: Number(row.revenue) > 0
      ? (Number(row.profit) / Number(row.revenue)) * 100
      : 0,
    revenuePercent: totalRevenue > 0
      ? (Number(row.revenue) / totalRevenue) * 100
      : 0,
  }));
}

async function getFulfillment(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      CASE 
        WHEN shipping_method ILIKE '%delivery%' OR shipping_method ILIKE '%ship%' 
        THEN 'Delivery'
        ELSE 'Pick Up'
      END as fulfillment,
      COUNT(DISTINCT document_number) as transactions,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit,
      COALESCE(SUM(shipping_cost), 0) as shipping_revenue
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY CASE 
        WHEN shipping_method ILIKE '%delivery%' OR shipping_method ILIKE '%ship%' 
        THEN 'Delivery'
        ELSE 'Pick Up'
      END
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    fulfillment: row.fulfillment,
    transactions: Number(row.transactions) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    shippingRevenue: Number(row.shipping_revenue) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}

async function getSources(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      COALESCE(source, 'Unknown') as source,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY source
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    source: row.source,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}

async function getEmployees(startDate: string, endDate: string, limit: number) {
  const data = await sql`
    SELECT 
      COALESCE(created_by, 'Unknown') as employee,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY created_by
    ORDER BY revenue DESC
    LIMIT ${limit}
  `;
  
  return data.map((row: any) => ({
    employee: row.employee,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0
  }));
}

async function getZones(startDate: string, endDate: string) {
  const data = await sql`
    SELECT 
      COALESCE(zone_location, 'Unknown') as zone,
      COUNT(DISTINCT document_number) as transactions,
      COUNT(DISTINCT customer_name) as customers,
      COALESCE(SUM(amount), 0) as revenue,
      COALESCE(SUM(est_gross_profit), 0) as profit,
      COALESCE(SUM(shipping_cost), 0) as shipping_revenue
    FROM sales_by_item
    WHERE trandate >= ${startDate}::date 
      AND trandate <= ${endDate}::date
    GROUP BY zone_location
    ORDER BY revenue DESC
  `;
  
  const totalRevenue = data.reduce((sum: number, row: any) => sum + Number(row.revenue), 0);
  
  return data.map((row: any) => ({
    zone: row.zone,
    transactions: Number(row.transactions) || 0,
    customers: Number(row.customers) || 0,
    revenue: Number(row.revenue) || 0,
    profit: Number(row.profit) || 0,
    shippingRevenue: Number(row.shipping_revenue) || 0,
    avgOrderValue: Number(row.transactions) > 0 
      ? Number(row.revenue) / Number(row.transactions) 
      : 0,
    marginPercent: Number(row.revenue) > 0 
      ? (Number(row.profit) / Number(row.revenue)) * 100 
      : 0,
    revenuePercent: totalRevenue > 0 
      ? (Number(row.revenue) / totalRevenue) * 100 
      : 0
  }));
}