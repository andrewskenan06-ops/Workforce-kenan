// Financial Metrics Types

export interface GrossMarginData {
  period: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  productRevenue?: number;
  deliveryRevenue?: number;
}

export interface GrossMarginByCategory {
  category: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
  itemCount: number;
}

export interface GrossMarginByProduct {
  item: string;
  itemClass: string;
  revenue: number;
  cost: number;
  grossProfit: number;
  marginPercent: number;
  quantity: number;
}

export interface SalesMetrics {
  period: string;
  totalSales: number;
  orderCount: number;
  avgOrderValue: number;
  newCustomers: number;
  returningCustomers: number;
}

export interface SalesBySource {
  source: string;
  revenue: number;
  orderCount: number;
  avgOrderValue: number;
  percentOfTotal: number;
}

export interface SalesByCustomer {
  customerId: string;
  customerName: string;
  isIndividual: boolean;
  totalRevenue: number;
  orderCount: number;
  avgOrderValue: number;
  firstSaleDate: string;
  lastSaleDate: string;
}

export interface TopProduct {
  item: string;
  itemClass: string;
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
  quantitySold: number;
  unitOfMeasure: string;
}

export interface PLSummary {
  revenue: number;
  productRevenue: number;
  deliveryRevenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  operatingExpenses: number;
  operatingIncome: number;
  operatingMarginPercent: number;
  otherIncome: number;
  otherExpenses: number;
  netIncome: number;
  netMarginPercent: number;
}

export interface ExpenseCategory {
  category: string;
  accountGrouping: string;
  amount: number;
  percentOfRevenue: number;
  trend: number; // % change from prior period
}

export interface LaborMetrics {
  period: string;
  totalLaborCost: number;
  totalHours: number;
  avgHourlyRate: number;
  laborAsPercentOfRevenue: number;
  overtimeHours: number;
  overtimeCost: number;
}

// Dashboard State Types
export interface DateFilter {
  period: 'today' | 'wtd' | 'mtd' | 'ytd' | 'last30' | 'last90' | 'last12months' | 'custom';
  startDate?: string;
  endDate?: string;
}

export interface DashboardMetrics {
  grossMargin: GrossMarginData;
  sales: SalesMetrics;
  pl: PLSummary;
  labor: LaborMetrics;
  lastUpdated: string;
}

// API Response Types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
}

// Chart data types
export interface ChartDataPoint {
  name: string;
  value: number;
  value2?: number;
  label?: string;
}

export interface TrendData {
  date: string;
  current: number;
  previous: number;
  target?: number;
}
