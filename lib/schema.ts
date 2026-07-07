/**
 * CLS Analytics - Neon Database Schema Reference
 * Generated: December 30, 2025
 * Total: 3,309,801 rows across 21 tables + 4 views
 * 
 * This file is the SINGLE SOURCE OF TRUTH for database schema
 * Copy to: lib/db/schema.ts
 */

// =============================================================================
// TABLE DEFINITIONS
// =============================================================================

export const TABLES = {
  // Core Financial (2.3M rows)
  general_ledger: {
    rows: 2308801,
    description: 'Core financial data - P&L, Balance Sheet, AP, AR, Bank',
    dateField: 'trandate',
    syncField: 'last_modified',
    searchId: 'customsearch_general_ledger_master',
  },
  
  // Sales (560K rows total)
  sales_by_item: {
    rows: 337839,
    description: 'Line-item sales detail with costs and margins',
    dateField: 'trandate',
    syncField: 'updated_at',
    searchId: 'customsearch_sales_by_item_trm',
  },
  sales_transactions: {
    rows: 177754,
    description: 'Transaction headers - invoices, cash sales, refunds',
    dateField: 'trandate',
    syncField: 'updated_at',
    searchId: 'customsearch_sales_transactions_tableau',
  },
  sales_orders: {
    rows: 47098,
    description: 'Sales order data',
    dateField: 'order_date',
    syncField: 'updated_at',
    searchId: 'customsearch_sales_order_master',
  },
  
  // Payroll (183K rows total)
  paycheck: {
    rows: 144021,
    description: 'Payroll data by employee and payroll item',
    dateField: 'check_date',
    syncField: 'updated_at',
    searchId: 'customsearch_paycheck',
  },
  employee_time: {
    rows: 39375,
    description: 'Time tracking entries',
    dateField: 'work_date',
    syncField: 'updated_at',
    searchId: 'customsearch_employee_time',
  },
  
  // Operations (130K rows total)
  deliveries_shipped_detail: {
    rows: 61783,
    description: 'Delivery line items by truck',
    dateField: 'delivery_date',
    syncField: 'updated_at',
    searchId: 'customsearch_deliveries_shipped_detail',
  },
  delivery_tat: {
    rows: 44377,
    description: 'Delivery turnaround times and metrics',
    dateField: 'delivery_date',
    syncField: 'updated_at',
    searchId: 'customsearch_deliveries_shipped_tat',
  },
  item_receipts: {
    rows: 22184,
    description: 'Receiving/inventory receipts',
    dateField: 'receive_date',
    syncField: 'updated_at',
    searchId: 'customsearch_item_receipt_tableau',
  },
  production_data: {
    rows: 6357,
    description: 'Dirt division production (builds)',
    dateField: 'trandate',
    syncField: 'updated_at',
    searchId: 'customsearch_production_data_script',
  },
  truck_data: {
    rows: 1199,
    description: 'Daily truck metrics from telematics',
    dateField: 'delivery_date',
    syncField: 'updated_at',
    searchId: 'customsearch_truck_data',
  },
  fuel_bills: {
    rows: 1241,
    description: 'Fuel purchases',
    dateField: 'trandate',
    syncField: 'updated_at',
    searchId: 'customsearch2360',
  },
  
  // Marketing & CRM (115K rows total)
  call_data: {
    rows: 91773,
    description: 'Phone call records from Contivio',
    dateField: 'phone_call_date',
    syncField: 'updated_at',
    searchId: 'customsearch_call_data_contivio',
  },
  engagement: {
    rows: 10195,
    description: 'Customer interactions',
    dateField: 'engagement_date',
    syncField: 'updated_at',
    searchId: 'customsearch_engagement_search_tableau',
  },
  marketing_data: {
    rows: 9554,
    description: 'Marketing metrics by platform',
    dateField: 'report_date',
    syncField: 'updated_at',
    searchId: 'customsearch_marketing_data',
  },
  shopping_cart: {
    rows: 3839,
    description: 'Abandoned cart data',
    dateField: 'cart_date',
    syncField: 'updated_at',
    searchId: 'customsearch_shopping_cart_abandoned_1',
  },
  cases: {
    rows: 221,
    description: 'Support tickets',
    dateField: 'incident_date',
    syncField: 'updated_at',
    searchId: 'customsearch_case_tableau',
  },
  marketing_actions: {
    rows: 171,
    description: 'Marketing tasks',
    dateField: 'action_start_date',
    syncField: 'updated_at',
    searchId: 'customsearch_marketing_action_tableau',
  },
  google_search_console: {
    rows: 183,
    description: 'SEO data',
    dateField: 'report_date',
    syncField: 'updated_at',
    searchId: 'customsearch_google_search_console_data',
  },
  google_query: {
    rows: 126,
    description: 'Search queries',
    dateField: 'date_created',
    syncField: 'updated_at',
    searchId: 'customsearch_google_querry',
  },
} as const;

// =============================================================================
// ACCOUNT TYPES (for general_ledger)
// =============================================================================

export const ACCOUNT_TYPES = {
  // Balance Sheet - Assets
  BANK: 'Bank',
  ACCOUNTS_RECEIVABLE: 'Accounts Receivable',
  OTHER_CURRENT_ASSET: 'Other Current Asset',
  FIXED_ASSET: 'Fixed Asset',
  OTHER_ASSET: 'Other Asset',
  
  // Balance Sheet - Liabilities
  ACCOUNTS_PAYABLE: 'Accounts Payable',
  CREDIT_CARD: 'Credit Card',
  OTHER_CURRENT_LIABILITY: 'Other Current Liability',
  LONG_TERM_LIABILITY: 'Long Term Liability',
  
  // Balance Sheet - Equity
  EQUITY: 'Equity',
  
  // P&L
  INCOME: 'Income',
  COGS: 'Cost of Goods Sold',
  EXPENSE: 'Expense',
  OTHER_INCOME: 'Other Income',
  OTHER_EXPENSE: 'Other Expense',
} as const;

export type AccountType = typeof ACCOUNT_TYPES[keyof typeof ACCOUNT_TYPES];

// Row counts by account type
export const ACCOUNT_TYPE_COUNTS: Record<AccountType, number> = {
  'Other Current Asset': 761731,
  'Other Current Liability': 719958,
  'Income': 337504,
  'Cost of Goods Sold': 259306,
  'Expense': 115341,
  'Accounts Receivable': 39894,
  'Bank': 30236,
  'Accounts Payable': 29817,
  'Credit Card': 10751,
  'Fixed Asset': 1254,
  'Other Expense': 1213,
  'Long Term Liability': 1114,
  'Equity': 351,
  'Other Income': 326,
  'Other Asset': 5,
};

// =============================================================================
// ACCOUNT GROUPINGS (custom field on general_ledger)
// =============================================================================

export const ACCOUNT_GROUPINGS = {
  REVENUE: 'Revenue',
  PAYROLL_EXCL_TRUCKERS: 'Payroll Excluding Truckers',
  TRUCKER_PAYROLL: 'Trucker Payroll',
  DELIVERY: 'Delivery',
  LANDED_COST: 'Landed Cost',
  TRUCKING_EXPENSE: 'Trucking Expense',
  SOIL_PRODUCTION_COST: 'Soil Production Cost',
} as const;

// =============================================================================
// TRUCK SEGMENTS
// =============================================================================

export const TRUCK_SEGMENTS = {
  DELIVERY_TRUCKS: ['T-001', 'T-002', 'T-003', 'T-004', 'T-005', 'T-006', 'T-007', 
                    'T-008', 'T-009', 'T-010', 'T-011', 'T-012', 'T-013', 'T-014', 'T-015'],
  LOADERS: ['L-PB2', 'L-PB3', 'L-PB4', 'L-PB5'],
  DUMP_TRUCK: ['901-DTR'],
  FLATBED_TRUCKS: ['902-FTR', '903-FTR', '904-FTR'],
} as const;

export const ALL_TRUCKS = [
  ...TRUCK_SEGMENTS.DELIVERY_TRUCKS,
  ...TRUCK_SEGMENTS.LOADERS,
  ...TRUCK_SEGMENTS.DUMP_TRUCK,
  ...TRUCK_SEGMENTS.FLATBED_TRUCKS,
];

// =============================================================================
// COLUMN DEFINITIONS
// =============================================================================

export const COLUMNS = {
  general_ledger: [
    'id', 'transaction_type', 'trandate', 'custom_date', 'account', 'account_type',
    'posting_period', 'amount', 'trucks_loaders_segment', 'document_number',
    'customer_internal_id', 'is_individual', 'customer_name', 'source', 'vendor_name',
    'item', 'item_class', 'common_uom', 'base_unit_to_sale_unit', 'base_unit_conversion_rate',
    'quantity', 'quantity_uom', 'created_from', 'account_grouping', 'last_modified',
    'user_field', 'created_at', 'updated_at', 'source_file', 'netsuite_internal_id'
  ],
  sales_by_item: [
    'id', 'trandate', 'item_class', 'transaction_id', 'item_internal_id', 'item',
    'rate', 'quantity_uom', 'document_number', 'est_unit_cost', 'amount', 'is_individual',
    'customer_internal_id', 'customer_name', 'location', 'date_created', 'transaction_type',
    'shipping_cost', 'entity_name', 'shipping_method', 'shipping_rate', 'est_extended_cost',
    'est_gross_profit', 'source', 'created_from', 'parent_item', 'common_uom', 'created_by',
    'how_did_you_find_us', 'customer_created_date', 'amount_net_of_tax', 'date_of_first_sale',
    'date_of_last_sale', 'method_of_placing_order', 'shipping_city', 'shipping_zip',
    'tax_total', 'sales_rep', 'phone', 'email', 'shipping_address1', 'ship_date',
    'zone_location', 'user_field', 'payment_method', 'created_at', 'updated_at',
    'source_file', 'netsuite_internal_id'
  ],
  paycheck: [
    'id', 'batch_number', 'amended_date', 'check_date', 'employee', 'employee_internal_id',
    'payroll_item', 'payroll_item_type', 'account', 'hours', 'amount', 'subject_wages',
    'taxable_wages', 'period_start_date', 'period_ending_date', 'created_at', 'updated_at',
    'source_file', 'netsuite_internal_id'
  ],
  delivery_tat: [
    'id', 'document_number', 'tat', 'entity_name', 'shipped_date', 'order_date', 'truck',
    'shipping_cost', 'is_individual', 'shipping_address1', 'created_from', 'delivery_date',
    'shipping_zip', 'shipping_city', 'shipping_address', 'assigned_route', 'product_revenue',
    'shipping_rate', 'distance_from_fulfillment', 'minutes_from_last_stop',
    'time_from_fulfillment', 'zone_location', 'created_at', 'updated_at', 'source_file',
    'netsuite_internal_id'
  ],
  truck_data: [
    'id', 'internal_id', 'truck_number', 'delivery_date', 'engine_start_time', 'first_out',
    'end_of_day', 'engine_end_time', 'miles_driven', 'engine_hours', 'drive_time',
    'time_on_site', 'last_modified', 'created_at', 'updated_at', 'source_file',
    'netsuite_internal_id'
  ],
  fuel_bills: [
    'id', 'vendor_name', 'trandate', 'item', 'quantity_billed', 'quantity', 'document_number',
    'reference_number', 'load_number', 'gallons_delivered', 'amount', 'status',
    'invoice_number', 'ticket_number', 'created_at', 'updated_at', 'source_file',
    'netsuite_internal_id'
  ],
  production_data: [
    'id', 'item', 'quantity', 'created_by', 'trandate', 'document_number', 'item_class',
    'created_at', 'updated_at', 'source_file', 'netsuite_internal_id'
  ],
} as const;

// =============================================================================
// VIEWS
// =============================================================================

export const VIEWS = {
  v_pl_summary: {
    description: 'P&L by period, account type, account grouping',
    columns: ['posting_period', 'account_type', 'account_grouping', 'total_amount'],
  },
  v_labor_summary: {
    description: 'Labor by date, employee, type',
    columns: ['check_date', 'employee', 'payroll_item_type', 'total_hours', 'total_amount'],
  },
  v_daily_revenue: {
    description: 'Daily revenue summary',
    columns: ['trandate', 'transaction_count', 'invoice_revenue', 'cash_sale_revenue', 'refunds', 'net_revenue'],
  },
  v_delivery_performance: {
    description: 'Truck performance by day',
    columns: ['truck', 'delivery_date', 'deliveries', 'avg_tat', 'min_tat', 'max_tat', 'total_revenue', 'total_miles'],
  },
} as const;

// =============================================================================
// SQL QUERY BUILDERS
// =============================================================================

// Account type filters
export const SQL_FILTERS = {
  // P&L account types
  PL_TYPES: `account_type IN ('Income', 'Cost of Goods Sold', 'Expense', 'Other Income', 'Other Expense')`,
  
  // Balance sheet account types
  BALANCE_SHEET_TYPES: `account_type IN ('Bank', 'Accounts Receivable', 'Accounts Payable', 'Fixed Asset', 'Equity', 'Other Current Asset', 'Other Current Liability', 'Credit Card', 'Long Term Liability', 'Other Asset')`,
  
  // Individual account types
  INCOME: `account_type = 'Income'`,
  COGS: `account_type = 'Cost of Goods Sold'`,
  EXPENSE: `account_type = 'Expense'`,
  OTHER_INCOME: `account_type = 'Other Income'`,
  OTHER_EXPENSE: `account_type = 'Other Expense'`,
  BANK: `account_type = 'Bank'`,
  AR: `account_type = 'Accounts Receivable'`,
  AP: `account_type = 'Accounts Payable'`,
  CREDIT_CARD: `account_type = 'Credit Card'`,
  FIXED_ASSET: `account_type = 'Fixed Asset'`,
  
  // Account groupings
  DELIVERY_REVENUE: `account_grouping = 'Delivery'`,
  LANDED_COST: `account_grouping = 'Landed Cost'`,
  TRUCKING_EXPENSE: `account_grouping = 'Trucking Expense'`,
  PAYROLL_EXCL_TRUCKERS: `account_grouping = 'Payroll Excluding Truckers'`,
  TRUCKER_PAYROLL: `account_grouping = 'Trucker Payroll'`,
  
  // Truck segments
  ALL_TRUCKS: `trucks_loaders_segment IN ('T-001', 'T-002', 'T-003', 'T-004', 'T-005', 'T-006', 'T-007', 'T-008', 'T-009', 'T-010', 'T-011', 'T-012', 'T-013', 'T-014', 'T-015', 'L-PB2', 'L-PB3', 'L-PB4', 'L-PB5', '901-DTR', '902-FTR', '903-FTR', '904-FTR')`,
};

// =============================================================================
// REPORT QUERIES
// =============================================================================

export const QUERIES = {
  // P&L Summary
  plSummary: (startDate: string, endDate: string) => `
    SELECT 
      account_type,
      SUM(amount) as total
    FROM general_ledger 
    WHERE trandate >= '${startDate}' AND trandate <= '${endDate}'
      AND ${SQL_FILTERS.PL_TYPES}
    GROUP BY account_type
  `,
  
  // Cash Position
  cashPosition: () => `
    SELECT 
      account,
      SUM(amount) as balance
    FROM general_ledger 
    WHERE ${SQL_FILTERS.BANK}
    GROUP BY account
    ORDER BY balance DESC
  `,
  
  // AP by Vendor
  apByVendor: () => `
    SELECT 
      vendor_name,
      SUM(amount) as balance,
      COUNT(*) as transactions
    FROM general_ledger 
    WHERE ${SQL_FILTERS.AP}
      AND vendor_name IS NOT NULL AND vendor_name != ''
    GROUP BY vendor_name
    ORDER BY balance
    LIMIT 50
  `,
  
  // AR by Customer
  arByCustomer: () => `
    SELECT 
      customer_name,
      SUM(amount) as balance,
      COUNT(*) as transactions
    FROM general_ledger 
    WHERE ${SQL_FILTERS.AR}
      AND customer_name IS NOT NULL AND customer_name != ''
    GROUP BY customer_name
    ORDER BY balance DESC
    LIMIT 50
  `,
  
  // Credit Card Balances
  creditCardBalances: () => `
    SELECT 
      account,
      SUM(amount) as balance
    FROM general_ledger 
    WHERE ${SQL_FILTERS.CREDIT_CARD}
    GROUP BY account
    ORDER BY balance
  `,
  
  // Gross Margin by Product
  grossMarginByProduct: (startDate: string, endDate: string) => `
    SELECT 
      item_class,
      item,
      SUM(amount) as revenue,
      SUM(est_extended_cost) as cost,
      SUM(est_gross_profit) as gross_profit,
      CASE WHEN SUM(amount) > 0 THEN SUM(est_gross_profit) / SUM(amount) * 100 ELSE 0 END as margin_pct
    FROM sales_by_item
    WHERE trandate >= '${startDate}' AND trandate <= '${endDate}'
    GROUP BY item_class, item
    ORDER BY revenue DESC
  `,
  
  // Trucking P&L
  truckingPL: (startDate: string, endDate: string) => `
    SELECT
      SUM(CASE WHEN ${SQL_FILTERS.DELIVERY_REVENUE} THEN amount ELSE 0 END) as delivery_revenue,
      SUM(CASE WHEN ${SQL_FILTERS.LANDED_COST} THEN amount * -1 ELSE 0 END) as landed_cost,
      SUM(CASE WHEN ${SQL_FILTERS.TRUCKING_EXPENSE} THEN amount ELSE 0 END) as trucking_expense,
      SUM(CASE WHEN ${SQL_FILTERS.TRUCKER_PAYROLL} THEN amount ELSE 0 END) as trucker_payroll
    FROM general_ledger
    WHERE trandate >= '${startDate}' AND trandate <= '${endDate}'
  `,
};

// =============================================================================
// TYPES
// =============================================================================

export interface GeneralLedgerRow {
  id: number;
  transaction_type: string;
  trandate: Date;
  account: string;
  account_type: AccountType;
  posting_period: string;
  amount: number;
  trucks_loaders_segment?: string;
  document_number?: string;
  customer_name?: string;
  vendor_name?: string;
  item?: string;
  item_class?: string;
  account_grouping?: string;
  is_individual?: string;
  netsuite_internal_id?: string;
}

export interface SalesByItemRow {
  id: number;
  trandate: Date;
  item: string;
  item_class: string;
  customer_name: string;
  amount: number;
  est_unit_cost: number;
  est_extended_cost: number;
  est_gross_profit: number;
  quantity_uom: number;
  rate: number;
  is_individual?: string;
  zone_location?: string;
  method_of_placing_order?: string;
}

export interface PaycheckRow {
  id: number;
  check_date: Date;
  employee: string;
  payroll_item: string;
  payroll_item_type: string;
  hours: number;
  amount: number;
  period_start_date: Date;
  period_ending_date: Date;
}

export interface TruckDataRow {
  id: number;
  truck_number: string;
  delivery_date: Date;
  engine_start_time: string;
  first_out: string;
  end_of_day: string;
  miles_driven: number;
  engine_hours: number;
  drive_time: string;
  time_on_site: string;
}