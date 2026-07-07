import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';
import crypto from 'crypto';

// NetSuite OAuth config
const ACCOUNT_ID = process.env.NETSUITE_ACCOUNT_ID!;
const CONSUMER_KEY = process.env.NETSUITE_CONSUMER_KEY!;
const CONSUMER_SECRET = process.env.NETSUITE_CONSUMER_SECRET!;
const TOKEN_ID = process.env.NETSUITE_TOKEN_ID!;
const TOKEN_SECRET = process.env.NETSUITE_TOKEN_SECRET!;
const RESTLET_URL = process.env.NETSUITE_CAO_RESTLET_URL!;

// Neon database pool
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// ============================================================
// SYNC LOG - persistent record of every sync run
// ============================================================
async function ensureSyncLogTable() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS sync_log (
        id SERIAL PRIMARY KEY,
        table_name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        success BOOLEAN NOT NULL,
        fetched INTEGER DEFAULT 0,
        inserted INTEGER DEFAULT 0,
        updated INTEGER DEFAULT 0,
        skipped INTEGER DEFAULT 0,
        errors INTEGER DEFAULT 0,
        error_message TEXT,
        duration_ms INTEGER,
        triggered_by TEXT DEFAULT 'api'
      )
    `);
    // Add columns that may be missing on older tables
    const cols = [
      { name: 'created_at', type: 'TIMESTAMPTZ DEFAULT NOW()' },
      { name: 'success', type: 'BOOLEAN DEFAULT true' },
      { name: 'fetched', type: 'INTEGER DEFAULT 0' },
      { name: 'inserted', type: 'INTEGER DEFAULT 0' },
      { name: 'updated', type: 'INTEGER DEFAULT 0' },
      { name: 'skipped', type: 'INTEGER DEFAULT 0' },
      { name: 'errors', type: 'INTEGER DEFAULT 0' },
      { name: 'error_message', type: 'TEXT' },
      { name: 'duration_ms', type: 'INTEGER' },
      { name: 'triggered_by', type: "TEXT DEFAULT 'api'" },
    ];
    for (const col of cols) {
      await client.query(`ALTER TABLE sync_log ADD COLUMN IF NOT EXISTS ${col.name} ${col.type}`).catch(() => {});
    }
  } finally {
    client.release();
  }
}

async function logSync(entry: {
  table_name: string;
  success: boolean;
  fetched?: number;
  inserted?: number;
  updated?: number;
  skipped?: number;
  errors?: number;
  error_message?: string;
  duration_ms?: number;
  triggered_by?: string;
}) {
  try {
    const client = await pool.connect();
    try {
      await client.query(`
        INSERT INTO sync_log (table_name, success, fetched, inserted, updated, skipped, errors, error_message, duration_ms, triggered_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [
        entry.table_name, entry.success,
        entry.fetched || 0, entry.inserted || 0, entry.updated || 0,
        entry.skipped || 0, entry.errors || 0,
        entry.error_message || null, entry.duration_ms || null,
        entry.triggered_by || 'api'
      ]);
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('Failed to write sync log:', e);
  }
}

// ============================================================
// SELF-HEALING LOOKBACK
// Returns days since last successful sync per table.
// Cron uses this so that after a failure/outage the next run
// automatically widens the window to cover the gap.
// ============================================================
const MIN_DAYS = 1;   // normal daily run
const MAX_DAYS = 90;  // cap so we don't try to fetch years of data

export async function getDaysSinceLastSync(tableName: string): Promise<number> {
  try {
    const client = await pool.connect();
    try {
      const res = await client.query(
        `SELECT created_at FROM sync_log
         WHERE table_name = $1 AND success = true AND fetched > 0
         ORDER BY created_at DESC LIMIT 1`,
        [tableName]
      );
      if (res.rows.length === 0) {
        // Never synced successfully — use max lookback
        return MAX_DAYS;
      }
      const lastSync = new Date(res.rows[0].created_at);
      const diffMs = Date.now() - lastSync.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      // Add 1 day buffer to ensure overlap
      return Math.max(MIN_DAYS, Math.min(diffDays + 1, MAX_DAYS));
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('getDaysSinceLastSync error:', e);
    return 3; // safe fallback
  }
}

// ============================================================
// ENSURE DATE COLUMNS - auto-fix TEXT date columns to DATE type
// Runs once per table per sync to prevent stale status from TEXT MAX()
// ============================================================
const _dateColsFixed = new Set<string>(); // in-memory cache for this request

async function ensureDateColumns(tableName: string, columnMapping: Record<string, string>) {
  // Only check once per table per invocation
  const cacheKey = tableName;
  if (_dateColsFixed.has(cacheKey)) return;
  _dateColsFixed.add(cacheKey);

  const dateCols = Object.values(columnMapping).filter(col => DATE_COLUMNS.has(col));
  if (dateCols.length === 0) return;

  const client = await pool.connect();
  try {
    // Check if table exists
    const existsRes = await client.query(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1)`,
      [tableName]
    );
    if (!existsRes.rows[0].exists) return;

    for (const col of dateCols) {
      try {
        const typeRes = await client.query(`
          SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
        `, [tableName, col]);

        if (typeRes.rows.length === 0) continue;
        if (typeRes.rows[0].data_type === 'date') continue;

        console.log(`[sync] Fixing ${tableName}.${col}: ${typeRes.rows[0].data_type} → DATE`);

        // Step 1: Nullify empty strings
        await client.query(`UPDATE ${tableName} SET ${col} = NULL WHERE ${col}::TEXT = '' OR TRIM(${col}::TEXT) = ''`);

        // Step 2: Convert NetSuite format dates (M/D/YYYY or M/D/YYYY H:MM am) to ISO (text columns only)
        const colType = typeRes.rows[0].data_type;
        if (colType === 'text' || colType === 'character varying') {
          await client.query(`
            UPDATE ${tableName}
            SET ${col} = TO_CHAR(
              TO_DATE(SPLIT_PART(${col}, ' ', 1), 'MM/DD/YYYY'),
              'YYYY-MM-DD'
            )
            WHERE ${col} IS NOT NULL
              AND ${col} !~ '^\\d{4}-\\d{2}-\\d{2}'
              AND ${col} ~ '^\\d{1,2}/\\d{1,2}/\\d{4}'
          `);
        }

        // Step 3: ALTER to DATE type with robust CASE casting
        await client.query(`
          ALTER TABLE ${tableName}
          ALTER COLUMN ${col} TYPE DATE USING (
            CASE
              WHEN TRIM(${col}::TEXT) = '' THEN NULL
              WHEN ${col}::TEXT ~ '^\\d{4}-\\d{2}-\\d{2}' THEN ${col}::TEXT::DATE
              WHEN ${col}::TEXT ~ '^\\d{1,2}/\\d{1,2}/\\d{4}' THEN TO_DATE(SPLIT_PART(${col}::TEXT, ' ', 1), 'MM/DD/YYYY')
              ELSE NULL
            END
          )
        `);
        console.log(`[sync] Fixed ${tableName}.${col} → DATE`);
      } catch (colErr: any) {
        console.error(`[sync] Failed to fix ${tableName}.${col}:`, colErr.message);
      }
    }
  } finally {
    client.release();
  }
}

// ============================================================
// ENSURE MISSING COLUMNS - auto-add columns that exist in config but not in DB
// Handles schema drift when new fields are added to TABLE_CONFIG
// ============================================================
const _colsChecked = new Set<string>();

async function ensureMissingColumns(tableName: string, columnMapping: Record<string, string>) {
  if (_colsChecked.has(tableName)) return;
  _colsChecked.add(tableName);

  const client = await pool.connect();
  try {
    const existsRes = await client.query(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1)`,
      [tableName]
    );
    if (!existsRes.rows[0].exists) return;

    const colRes = await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
      [tableName]
    );
    const existingCols = new Set(colRes.rows.map((r: any) => r.column_name));

    for (const dbCol of Object.values(columnMapping)) {
      if (!existingCols.has(dbCol)) {
        const colType = DATE_COLUMNS.has(dbCol) ? 'DATE' : 'TEXT';
        console.log(`[sync] Adding missing column ${tableName}.${dbCol} (${colType})`);
        await client.query(`ALTER TABLE ${tableName} ADD COLUMN ${dbCol} ${colType}`);
      }
    }
  } catch (err: any) {
    console.error(`[sync] ensureMissingColumns(${tableName}) failed:`, err.message);
  } finally {
    client.release();
  }
}

// ============================================================
// DATE CONVERSION - NetSuite format to PostgreSQL ISO format
// Handles: "3/18/2024", "1/7/2026 3:05 pm", empty strings
// ============================================================
function convertNetSuiteDate(value: any): string | null {
  // Handle null, undefined, empty string
  if (value === null || value === undefined || value === '') {
    return null;
  }
  
  // If already in ISO format (YYYY-MM-DD), return as-is
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.split('T')[0]; // Strip time if present
  }
  
  // Handle NetSuite format: "3/18/2024" or "1/7/2026 3:05 pm"
  try {
    const str = String(value);
    const datePart = str.split(' ')[0]; // Get just the date part, ignore time
    const parts = datePart.split('/');
    
    if (parts.length === 3) {
      const month = parts[0].padStart(2, '0');
      const day = parts[1].padStart(2, '0');
      let year = parts[2];
      
      // Handle 2-digit years
      if (year.length === 2) {
        year = parseInt(year) > 50 ? '19' + year : '20' + year;
      }
      
      return `${year}-${month}-${day}`;
    }
  } catch (e) {
    console.error('Date conversion error:', value, e);
  }
  
  return null;
}

// Columns that contain dates and need conversion
const DATE_COLUMNS = new Set([
  // Transaction dates
  'trandate', 'check_date', 'receive_date', 'po_date', 'order_date', 'ship_date',
  'shipped_date', 'delivery_date', 'work_date', 'report_date', 'incident_date',
  'engagement_date', 'phone_call_date', 'end_date', 'start_date', 'action_start_date',
  
  // Customer dates
  'first_order_date', 'first_sale_date', 'last_sale_date', 'last_order_date',
  'customer_created_date', 'date_of_first_sale', 'date_of_last_sale',
  
  // Created/modified timestamps (store as date, ignore time)
  'date_created', 'last_modified', 'line_last_modified', 'custom_date',
  'po_date_created', 'created_from_date', 'cart_date', 'date_last_item_added',
  
  // Billing/applying transaction dates
  'applying_tran_delivery_date', 'billing_tran_billed_date', 'billing_tran_date_created',
  
  // Payroll dates
  'period_start_date', 'period_ending_date', 'amended_date',
  
  // Other dates
  'expected_resolve_date', 'next_followup_date', 'last_followup_date',
  'last_cart_sync', 'last_abandoned_cart_email_date',

  // Purchase order / item receipt dates
  'expected_delivery_date', 'last_schedule_review', 'po_created', 'date_time',
]);

// ============================================================
// LINE-LEVEL TABLES: These have multiple rows per transaction
// and require line_unique_key for proper upsert (not just internal_id)
// ============================================================
const LINE_LEVEL_TABLES = ['general_ledger', 'sales_by_item', 'deliveries_shipped_detail', 'item_receipts', 'sales_order_detail', 'item_receipts_web'];

// FULL-REPLACE TABLES: These have no line_unique_key or lastModified field.
// On each sync, the table is truncated and repopulated from the full search.
const FULL_REPLACE_TABLES = ['purchase_orders_open', 'vendor_bills', 'sub_contract', 'fuel_bills', 'production_data', 'po_pending_bills'];

// ============================================================
// TABLE CONFIGURATIONS
// Line-level tables use line_unique_key as keyField
// Header-level tables use netsuite_internal_id as keyField
// ============================================================
// Tables that need a composite upsert key because NetSuite returns the
// same internal_id on multiple rows (two legs of a Transfer, multi-line
// Journal Entries, etc.). Without this, one leg silently overwrites the
// other and half the data disappears.
const COMPOSITE_KEY_OVERRIDES: Record<string, string[]> = {
  bank_cc_transactions: ['netsuite_internal_id', 'account_internal_id'],
};

const TABLE_CONFIG: Record<string, { table: string; columns: Record<string, string> }> = {
  
  // ===== CFO MODULE - FINANCIAL =====
  
  general_ledger: {
    table: 'general_ledger',
    columns: {
      internal_id: 'netsuite_internal_id',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified',
      type: 'transaction_type',
      trandate: 'trandate',
      custbody98: 'custom_date',
      account: 'account',
      account_type: 'account_type',
      posting_period: 'posting_period',
      amount: 'amount',
      trucks_loaders_segment: 'trucks_loaders_segment',
      document_number: 'document_number',
      customer_internal_id: 'customer_internal_id',
      is_individual: 'is_individual',
      customer_name: 'customer_name',
      source: 'source',
      vendor_name: 'vendor_name',
      item: 'item',
      item_class: 'item_class',
      common_uom: 'common_uom',
      base_unit_to_sale_unit: 'base_unit_to_sale_unit',
      base_unit_conversion_rate: 'base_unit_conversion_rate',
      quantity: 'quantity',
      quantity_uom: 'quantity_uom',
      created_from: 'created_from',
      account_grouping: 'account_grouping',
      last_modified: 'last_modified',
      user: 'user_field'
    }
  },

  sales_by_item: {
    table: 'sales_by_item',
    columns: {
      internal_id: 'netsuite_internal_id',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified',
      trandate: 'trandate',
      item_class: 'item_class',
      transaction_id: 'transaction_id',
      item_internal_id: 'item_internal_id',
      item: 'item',
      rate: 'rate',
      quantity_uom: 'quantity_uom',
      document_number: 'document_number',
      cost_estimate_rate: 'est_unit_cost',
      amount: 'amount',
      is_individual: 'is_individual',
      customer_internal_id: 'customer_internal_id',
      customer_name: 'customer_name',
      location: 'location',
      date_created: 'date_created',
      type: 'transaction_type',
      shipping_cost: 'shipping_cost',
      entity_name: 'entity_name',
      shipping_method: 'shipping_method',
      shipping_rate: 'shipping_rate',
      cost_estimate: 'est_extended_cost',
      est_gross_profit: 'est_gross_profit',
      source: 'source',
      created_from: 'created_from',
      parent_item: 'parent_item',
      common_uom: 'common_uom',
      created_by: 'created_by',
      how_did_you_find_us: 'how_did_you_find_us',
      customer_created: 'customer_created_date',
      net_amount_no_tax: 'amount_net_of_tax',
      first_sale_date: 'date_of_first_sale',
      last_sale_date: 'date_of_last_sale',
      method_of_placing_order: 'method_of_placing_order',
      ship_city: 'shipping_city',
      ship_zip: 'shipping_zip',
      tax_total: 'tax_total',
      sales_rep: 'sales_rep',
      phone: 'phone',
      email: 'email',
      ship_address1: 'shipping_address1',
      ship_date: 'ship_date',
      zone_location: 'zone_location',
      user: 'user_field',
      payment_method: 'payment_method'
    }
  },

  sales_transactions: {
    table: 'sales_transactions',
    columns: {
      internal_id: 'netsuite_internal_id',
      document_number: 'document_number',
      trandate: 'trandate',
      created_from: 'created_from',
      type: 'transaction_type',
      shipping_cost: 'shipping_cost',
      entity_name: 'entity_name',
      date_created: 'date_created',
      location: 'location',
      created_by: 'created_by',
      truck: 'truck',
      target_group: 'target_group',
      how_did_you_find_us: 'how_did_you_find_us',
      customer_created: 'customer_created_date',
      is_individual: 'is_individual',
      group: 'customer_group',
      net_amount_no_tax: 'amount_net_of_tax',
      source: 'source',
      shipping_address: 'shipping_address',
      is_inside_delivery: 'is_inside_delivery',
      first_sale_date: 'date_of_first_sale',
      last_sale_date: 'date_of_last_sale',
      method_of_placing_order: 'method_of_placing_order',
      ship_city: 'shipping_city',
      ship_zip: 'shipping_zip',
      external_id: 'external_id',
      tax_total: 'tax_total',
      sales_rep: 'sales_rep',
      phone: 'phone',
      email: 'email',
      bill_address: 'billing_address',
      order_created: 'order_date_created',
      customer_internal_id: 'customer_internal_id',
      web_lead: 'web_lead',
      zone_location: 'zone_location'
    }
  },

  sales_orders: {
    table: 'sales_orders',
    columns: {
      internal_id: 'netsuite_internal_id',
      order_date: 'order_date',
      last_sale_date: 'last_sale_date',
      document_number: 'document_number',
      source: 'source',
      date_created: 'date_created',
      entity_name: 'entity_name',
      ship_zip: 'shipping_zip',
      ship_city: 'shipping_city',
      method_of_placing_order: 'method_of_placing_order',
      amount: 'amount',
      created_by: 'created_by',
      last_modified: 'last_modified',
      net_amount_no_tax: 'amount_net_of_tax',
      user: 'user_field',
      is_individual: 'is_individual'
    }
  },

  sales_order_detail: {
    table: 'sales_order_detail',
    columns: {
      internal_id: 'netsuite_internal_id',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified',
      entity_name: 'entity_name',
      entity_id: 'entity_id',
      is_individual: 'is_individual',
      first_order_date: 'first_order_date',
      first_sale_date: 'first_sale_date',
      last_sale_date: 'last_sale_date',
      last_order_date: 'last_order_date',
      item_internal_id_custbody: 'item_internal_id_custbody',
      item: 'item',
      item_id: 'item_id',
      amount: 'amount',
      quantity: 'quantity',
      qty_sale_unit: 'qty_sale_unit',
      conversion_rate: 'conversion_rate',
      rate: 'rate',
      shipping_cost: 'shipping_cost',
      shipping_rate: 'shipping_rate',
      item_class: 'item_class',
      item_class_id: 'item_class_id',
      document_number: 'document_number',
      trandate: 'trandate',
      common_uom: 'common_uom',
      applying_tran_internal_id: 'applying_tran_internal_id',
      applying_tran_type: 'applying_tran_type',
      applying_tran_type_id: 'applying_tran_type_id',
      applying_tran_created_from: 'applying_tran_created_from',
      applying_tran_doc_number: 'applying_tran_doc_number',
      applying_tran_truck: 'applying_tran_truck',
      applying_tran_truck_id: 'applying_tran_truck_id',
      applying_tran_delivery_date: 'applying_tran_delivery_date',
      cost_estimate: 'cost_estimate',
      est_gross_profit: 'est_gross_profit',
      est_gross_profit_pct: 'est_gross_profit_pct',
      average_cost: 'average_cost',
      source: 'source',
      method_of_placing_order: 'method_of_placing_order',
      method_of_placing_order_id: 'method_of_placing_order_id',
      ship_address1: 'ship_address1',
      ship_city: 'ship_city',
      ship_zip: 'ship_zip',
      zone_location: 'zone_location',
      zone_location_id: 'zone_location_id',
      created_by: 'created_by',
      created_by_id: 'created_by_id',
      date_created: 'date_created',
      created_from: 'created_from',
      created_from_id: 'created_from_id',
      billing_tran_type: 'billing_tran_type',
      billing_tran_type_id: 'billing_tran_type_id',
      billing_tran_created_from: 'billing_tran_created_from',
      billing_tran_created_by: 'billing_tran_created_by',
      billing_tran_billed_date: 'billing_tran_billed_date',
      billing_tran_date_created: 'billing_tran_date_created',
      billing_tran_amount: 'billing_tran_amount',
      promo_code: 'promo_code',
      promo_code_id: 'promo_code_id',
      last_modified: 'last_modified'
    }
  },

  paycheck: {
    table: 'paycheck',
    columns: {
      internal_id: 'netsuite_internal_id',
      batch_number: 'batch_number',
      amended_date: 'amended_date',
      check_date: 'check_date',
      employee: 'employee',
      employee_internal_id: 'employee_internal_id',
      payroll_item: 'payroll_item',
      payroll_item_type: 'payroll_item_type',
      account: 'account',
      hours: 'hours',
      amount: 'amount',
      subject_wages: 'subject_wages',
      taxable_wages: 'taxable_wages',
      period_start: 'period_start_date',
      period_ending: 'period_ending_date'
    }
  },

  item_receipts: {
    table: 'item_receipts',
    columns: {
      internal_id: 'netsuite_internal_id',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified',
      mainline: 'mainline',
      receive_date: 'receive_date',
      po_date: 'po_date',
      po_created: 'po_date_created',
      type: 'transaction_type',
      created_from: 'created_from',
      document_number: 'document_number',
      trucking_company: 'trucking_company',
      sub_truck: 'sub_truck',
      ticket_number: 'ticket_number',
      landed_cost_c: 'landed_cost',
      shipping_rate_cls: 'shipping_rate_cls',
      shipping_rate: 'shipping_rate',
      freight_rate_po: 'freight_rate_po',
      truck: 'truck',
      quantity: 'quantity',
      memo: 'memo',
      amount: 'amount',
      ordered_by: 'ordered_by',
      created_by: 'created_by',
      item: 'item',
      vendor_name: 'vendor_name',
      account: 'account',
      has_freight_cost: 'has_freight_cost_entered',
      date_created: 'date_created',
      date_time: 'date_time',
      landed_cost_per_line: 'landed_cost_per_line',
      landed_cost_template: 'landed_cost_template',
      po_date_created: 'created_from_date',
      billing_address: 'billing_address',
      billing_address1: 'billing_address1',
      billing_city: 'billing_city',
      billing_state: 'billing_state',
      billing_zip: 'billing_zip'
    }
  },

  // ===== COO MODULE - OPERATIONS =====

  delivery_tat: {
    table: 'delivery_tat',
    columns: {
      internal_id: 'netsuite_internal_id',
      document_number: 'document_number',
      tat: 'tat',
      entity_name: 'entity_name',
      shipped_date: 'shipped_date',
      order_date: 'order_date',
      truck: 'truck',
      shipping_cost: 'shipping_cost',
      is_individual: 'is_individual',
      ship_address1: 'shipping_address1',
      created_from: 'created_from',
      delivery_date: 'delivery_date',
      ship_zip: 'shipping_zip',
      ship_city: 'shipping_city',
      ship_address: 'shipping_address',
      assigned_route: 'assigned_route',
      product_revenue: 'product_revenue',
      shipping_rate: 'shipping_rate',
      distance_from_fulfillment: 'distance_from_fulfillment',
      minutes_from_last_stop: 'minutes_from_last_stop',
      time_from_fulfillment: 'time_from_fulfillment',
      zone_location: 'zone_location'
    }
  },

  deliveries_shipped_detail: {
    table: 'deliveries_shipped_detail',
    columns: {
      internal_id: 'netsuite_internal_id',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified',
      document_number: 'document_number',
      entity_name: 'entity_name',
      delivery_date: 'delivery_date',
      order_date: 'order_date',
      truck: 'truck',
      item_class: 'item_class',
      item: 'item',
      qty_formula: 'qty_formula',
      quantity: 'quantity',
      ship_address: 'shipping_address',
      ship_address1: 'shipping_address1',
      ship_city: 'shipping_city',
      ship_zip: 'shipping_zip',
      ship_state: 'shipping_state',
      assigned_route: 'assigned_route',
      type: 'transaction_type',
      created_by: 'created_by',
      created_from: 'created_from',
      source: 'source',
      is_individual: 'is_individual',
      common_uom: 'common_uom',
      uom_conversion: 'uom_conversion',
      zone_location: 'zone_location',
      distance_from_fulfillment: 'distance_from_fulfillment'
    }
  },

  truck_data: {
    table: 'truck_data',
    columns: {
      internal_id: 'netsuite_internal_id',
      truck_number: 'truck_number',
      delivery_date: 'delivery_date',
      engine_start_time: 'engine_start_time',
      first_out: 'first_out',
      end_of_day: 'end_of_day',
      engine_end_time: 'engine_end_time',
      miles_driven: 'miles_driven',
      engine_hours: 'engine_hours',
      drive_time: 'drive_time',
      time_on_site: 'time_on_site',
      last_modified: 'last_modified'
    }
  },

  fuel_bills: {
    table: 'fuel_bills',
    columns: {
      internal_id: 'netsuite_internal_id',
      entity_name: 'vendor_name',
      trandate: 'trandate',
      item: 'item',
      quantity_billed: 'quantity_billed',
      quantity: 'quantity',
      document_number: 'document_number',
      ref_number: 'reference_number',
      load_number: 'load_number',
      gallons_delivered: 'gallons_delivered',
      amount: 'amount',
      status: 'status',
      invoice_number: 'invoice_number',
      ticket_number: 'ticket_number'
    }
  },

  production_data: {
    table: 'production_data',
    columns: {
      internal_id: 'netsuite_internal_id',
      item: 'item',
      quantity: 'quantity',
      created_by: 'created_by',
      trandate: 'trandate',
      document_number: 'document_number',
      item_class: 'item_class'
    }
  },

  employee_time: {
    table: 'employee_time',
    columns: {
      internal_id: 'netsuite_internal_id',
      id: 'timesheet_id',
      employee: 'employee',
      employee_id: 'employee_internal_id',
      work_date: 'work_date',
      hours: 'duration_hours',
      hours_decimal: 'hours_decimal',
      payroll_item: 'payroll_item',
      primary_earning_amount: 'primary_earning_amount'
    }
  },

  equipment_hours: {
    table: 'equipment_hours',
    columns: {
      // Field names must match what mapEquipmentHours() returns from the RESTlet
      internal_id:          'netsuite_internal_id',
      date:                 'date',
      equipment:            'equipment',
      period_start_hours:   'period_start_hours',
      period_end_hours:     'period_end_hours',
      hours_used:           'hours_used',
      gallons_per_hour:     'gallons_per_hour',
      fuel_cost_per_gallon: 'fuel_cost_per_gallon',
      gallons_used:         'gallons_used',
      total_fuel_cost:      'total_fuel_cost',
      last_modified:        'last_modified'
    }
  },

  // ===== CMO MODULE - MARKETING =====

  marketing_data: {
    table: 'marketing_data',
    columns: {
      internal_id: 'netsuite_internal_id',
      report_date: 'report_date',
      platform: 'platform',
      ad_spend: 'ad_spend',
      calls_from_ads: 'calls_from_ads',
      ctr: 'click_thru_rate',
      clicks: 'clicks',
      conversion_value: 'conversion_value',
      cost_per_click: 'cost_per_click',
      cost_per_purchase: 'cost_per_purchase',
      conversions: 'conversions',
      impressions: 'impressions',
      reach: 'reach',
      new_users: 'new_users',
      users: 'users',
      transactions_ga4: 'transactions_ga4',
      new_customers_ns: 'new_customers_ns',
      revenue_ga4: 'revenue_ga4',
      sessions: 'sessions',
      page_views: 'page_views',
      revenue_ns: 'revenue_ns',
      orders: 'orders',
      email_clicks: 'email_clicks',
      email_revenue: 'email_revenue',
      emails_sent: 'emails_sent',
      active_profiles: 'active_profiles',
      conversion_rate: 'conversion_rate',
      bounce_rate: 'bounce_rate',
      new_profiles: 'new_profiles',
      opens: 'opens',
      unsubscribed: 'unsubscribed'
    }
  },

  call_data: {
    table: 'call_data',
    columns: {
      internal_id: 'netsuite_internal_id',
      date_created: 'date_created',
      organizer: 'organizer',
      subject: 'subject',
      call_direction: 'call_direction',
      contact_result: 'contact_result',
      disposition: 'disposition',
      duration_minutes: 'duration_minutes',
      duration_seconds: 'duration_seconds',
      call_id: 'call_id',
      queue: 'queue',
      call_script: 'call_script',
      contact: 'contact',
      primary_call_id: 'primary_call_id',
      returned_call: 'returned_called',
      status: 'status',
      phone_call_date: 'phone_call_date',
      end_date: 'end_date',
      start_time: 'start_time',
      phone_number: 'phone_number',
      company: 'company',
      notes: 'notes',
      employee_name: 'employee_name',
      owner: 'created_by',
      recording: 'recording',
      last_followup_date: 'last_followup_date',
      target_group: 'target_group'
    }
  },

  cases: {
    table: 'cases',
    columns: {
      internal_id: 'netsuite_internal_id',
      case_number: 'case_number',
      incident_date: 'incident_date',
      subject: 'subject',
      case_summary: 'case_summary',
      company: 'company',
      assigned_to: 'assigned_to',
      origin: 'origin',
      category: 'case_type',
      expected_resolve_date: 'expected_resolve_date',
      stage: 'stage',
      status: 'status',
      profile: 'profile',
      date_created: 'date_created',
      priority: 'priority',
      help_desk: 'help_desk',
      truck_number: 'truck_number',
      created_from: 'created_from',
      contact: 'contact',
      is_individual: 'is_individual',
      issue_attribution: 'issue_attribution'
    }
  },

  engagement: {
    table: 'engagement',
    columns: {
      internal_id: 'netsuite_internal_id',
      date_created: 'date_created',
      engagement_date: 'engagement_date',
      next_followup_date: 'next_followup_date',
      record_id: 'record_id',
      record_type: 'record_type',
      engagement_type: 'engagement_type',
      user: 'user_field',
      outcome: 'outcome',
      summary: 'engagement_summary',
      pursuit_status: 'pursuit_status',
      customer: 'customer_lead',
      status: 'status',
      department: 'department'
    }
  },

  marketing_actions: {
    table: 'marketing_actions',
    columns: {
      internal_id: 'netsuite_internal_id',
      start_date: 'action_start_date',
      operation: 'operation',
      team_resource: 'team_resource',
      action_status: 'action_status',
      marketing_actions: 'marketing_actions',
      action_name: 'action_name',
      priority_rank: 'priority_rank',
      estimated_hours: 'estimated_hours',
      start_time: 'start_time_action',
      end_time: 'end_time_action',
      actual_start_time: 'actual_start_time',
      actual_end_time: 'actual_end_time',
      actual_time: 'actual_time',
      date_created: 'date_created'
    }
  },

  google_search_console: {
    table: 'google_search_console',
    columns: {
      internal_id: 'netsuite_internal_id',
      report_date: 'report_date',
      ctr: 'ctr',
      clicks: 'clicks',
      date_created: 'date_created',
      date_time: 'date_time',
      device: 'device',
      impressions: 'impressions',
      landing_page: 'landing_page',
      position: 'position',
      query: 'query',
      query_link: 'query_link',
      country: 'country'
    }
  },

  google_search_quarry: {
    table: 'google_search_query',
    columns: {
      internal_id: 'netsuite_internal_id',
      date_created: 'date_created',
      query_category: 'query_category',
      query_text: 'query_text',
      product_category: 'product_category'
    }
  },

  shopping_cart: {
    table: 'shopping_cart',
    columns: {
      internal_id: 'netsuite_internal_id',
      last_cart_sync: 'last_cart_sync',
      customer_name: 'customer_name',
      email: 'email',
      phone: 'phone',
      phone_custom: 'phone_alt',
      is_individual: 'is_individual',
      last_sale_date: 'last_sale_date',
      last_order_date: 'last_order_date',
      item_qty: 'item_quantity',
      item: 'items_in_cart',
      cart_date_created: 'cart_date',
      days_old: 'days_old',
      date_modified: 'date_last_item_added',
      subtotal: 'subtotal',
      ship_city: 'shipping_city',
      ship_zip: 'shipping_zip',
      item_price: 'item_price',
      bill_city: 'billing_city',
      location_zone: 'location_zone',
      cart_id: 'cart_id',
      last_abandoned_cart_email: 'last_abandoned_cart_email_date'
    }
  },

  // ===== PURCHASING / RECEIVING =====

  purchase_orders_open: {
    table: 'purchase_orders_open',
    columns: {
      internal_id: 'netsuite_internal_id',
      tranid: 'tranid',
      trandate: 'trandate',
      item: 'item',
      item_id: 'item_id',
      vendor_name: 'vendor_name',
      expected_delivery_date: 'expected_delivery_date',
      last_schedule_review: 'last_schedule_review',
      truck: 'truck',
      truck_id: 'truck_id',
      quantity: 'quantity',
      total_trip_time: 'total_trip_time',
      zone_location: 'zone_location',
      bill_address1: 'bill_address1',
      preferred_vendor: 'preferred_vendor',
      preferred_vendor_id: 'preferred_vendor_id',
      preferred_delivery_type: 'preferred_delivery_type',
      package_type: 'package_type',
      landed_cost_per_line: 'landed_cost_per_line',
      stop_number: 'stop_number',
      load_number: 'load_number',
      pickup_number: 'pickup_number',
      shipping_rate: 'shipping_rate',
      status: 'status',
      status_id: 'status_id',
      line_id: 'line_id',
      line_last_modified: 'line_last_modified'
    }
  },

  vendor_bills: {
    table: 'vendor_bills',
    columns: {
      internal_id: 'netsuite_internal_id',
      vendor_name: 'vendor_name',
      vendor_id: 'vendor_id',
      trandate: 'trandate',
      due_date: 'due_date',
      document_number: 'document_number',
      created_from: 'created_from',
      created_from_id: 'created_from_id',
      item: 'item',
      item_id: 'item_id',
      memo: 'memo',
      amount: 'amount',
      quantity: 'quantity',
      status: 'status',
      status_id: 'status_id',
      ticket_number: 'ticket_number',
      created_from_ticket_number: 'created_from_ticket_number',
      created_from_doc_number: 'created_from_doc_number',
      created_from_internal_id: 'created_from_internal_id',
      last_modified: 'last_modified'
    }
  },

  item_receipts_web: {
    table: 'item_receipts_web',
    columns: {
      internal_id: 'netsuite_internal_id',
      document_number: 'document_number',
      receive_date: 'receive_date',
      po_date: 'po_date',
      po_created: 'po_created',
      type: 'type',
      type_id: 'type_id',
      po_number: 'po_number',
      created_from: 'created_from',
      created_from_id: 'created_from_id',
      trucking_company: 'trucking_company',
      trucking_company_id: 'trucking_company_id',
      sub_truck: 'sub_truck',
      sub_truck_id: 'sub_truck_id',
      ticket_number: 'ticket_number',
      landed_cost_c: 'landed_cost_c',
      shipping_rate_cls: 'shipping_rate_cls',
      shipping_rate: 'shipping_rate',
      freight_rate_po: 'freight_rate_po',
      truck: 'truck',
      truck_id: 'truck_id',
      quantity: 'quantity',
      memo: 'memo',
      amount: 'amount',
      ordered_by: 'ordered_by',
      ordered_by_id: 'ordered_by_id',
      created_by: 'created_by',
      created_by_id: 'created_by_id',
      item: 'item',
      item_id: 'item_id',
      vendor_name: 'vendor_name',
      account: 'account',
      account_id: 'account_id',
      has_freight_cost: 'has_freight_cost',
      date_created: 'date_created',
      date_time: 'date_time',
      landed_cost_per_line: 'landed_cost_per_line',
      landed_cost_template: 'landed_cost_template',
      po_date_created: 'po_date_created',
      billing_address: 'billing_address',
      billing_address1: 'billing_address1',
      billing_city: 'billing_city',
      billing_state: 'billing_state',
      billing_zip: 'billing_zip',
      last_modified: 'last_modified',
      total_landed_cost: 'total_landed_cost',
      line_id: 'line_id',
      line_unique_key: 'line_unique_key',
      line_last_modified: 'line_last_modified'
    }
  },

  // ===== SUBCONTRACTOR BILLING =====

  sub_contract: {
    table: 'sub_contract',
    columns: {
      internal_id: 'netsuite_internal_id',
      type: 'type',
      type_id: 'type_id',
      document_number: 'document_number',
      direct_ship: 'direct_ship',
      truck: 'truck',
      truck_id: 'truck_id',
      sub_truck: 'sub_truck',
      trucking_company: 'trucking_company',
      trucking_company_id: 'trucking_company_id',
      sub_contract_company: 'sub_contract_company',
      entity_name: 'entity_name',
      entity_id: 'entity_id',
      delivery_date: 'delivery_date',
      approved_sub_rate: 'approved_sub_rate',
      shipping_rate_cls: 'shipping_rate_cls',
      ship_address: 'ship_address',
      has_sub_bill: 'has_sub_bill',
      cls_bill_number: 'cls_bill_number',
      ticket_sub: 'ticket_sub',
      last_modified: 'last_modified'
    }
  },

  // ===== PO PENDING BILLS (Item Receipts awaiting vendor bill) =====
  po_pending_bills: {
    table: 'po_pending_bills',
    columns: {
      vendor_name: 'vendor_name',
      created_from_internal_id: 'po_internal_id',
      last_modified: 'last_modified',
      internal_id: 'netsuite_internal_id',
      document_number: 'document_number',
      receive_date: 'receive_date',
      po_date: 'po_date',
      type: 'transaction_type',
      po_number: 'po_number',
      created_from: 'created_from',
      trucking_company: 'trucking_company',
      sub_truck: 'sub_truck',
      ticket_number: 'ticket_number',
      shipping_rate_cls: 'shipping_rate_cls',
      truck: 'truck',
      memo: 'memo',
      amount: 'amount',
      ordered_by: 'ordered_by',
      created_by: 'created_by',
      date_created: 'date_created',
      date_time: 'date_time',
      total_landed_cost: 'total_landed_cost',
      po_amount: 'po_amount',
      vendor_internal_id: 'vendor_internal_id'
    }
  },

  // ===== BANK & CREDIT CARD RECONCILIATION =====
  bank_cc_transactions: {
    table: 'bank_cc_transactions',
    columns: {
      internal_id: 'netsuite_internal_id',
      type: 'transaction_type',
      trandate: 'trandate',
      account: 'account',
      account_internal_id: 'account_internal_id',
      account_type: 'account_type',
      posting_period: 'posting_period',
      amount: 'amount',
      document_number: 'document_number',
      last_modified: 'last_modified',
      cleared: 'cleared',
      created_by: 'created_by',
      reconciled: 'reconciled',
      reconcile_batch: 'reconcile_batch',
      reconcile_date: 'reconcile_date',
      reconcile_group: 'reconcile_group',
      matched: 'matched',
      matched_date: 'matched_date'
    }
  }
};

// Generate OAuth header - must include query params in signature
function generateOAuthHeader(method: string, url: string): string {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  
  const params: Record<string, string> = {
    oauth_consumer_key: CONSUMER_KEY,
    oauth_token: TOKEN_ID,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: timestamp,
    oauth_nonce: nonce,
    oauth_version: '1.0',
  };

  // CRITICAL: Include query parameters in OAuth signature
  const urlObj = new URL(url);
  urlObj.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  const sortedParams = Object.keys(params)
    .sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join('&');

  const baseString = [
    method.toUpperCase(),
    encodeURIComponent(urlObj.origin + urlObj.pathname),
    encodeURIComponent(sortedParams),
  ].join('&');

  const signingKey = `${encodeURIComponent(CONSUMER_SECRET)}&${encodeURIComponent(TOKEN_SECRET)}`;
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(baseString)
    .digest('base64');

  params.oauth_signature = signature;
  
  // Remove query params from OAuth header (only oauth_* params in header)
  const oauthParams: Record<string, string> = {};
  Object.keys(params).filter(k => k.startsWith('oauth_')).forEach(k => {
    oauthParams[k] = params[k];
  });

  const realm = ACCOUNT_ID.replace('-', '_').toUpperCase();

  return 'OAuth realm="' + realm + '",' +
    Object.keys(oauthParams)
      .sort()
      .map(k => `${k}="${encodeURIComponent(oauthParams[k])}"`)
      .join(',');
}

// Fetch data from NetSuite RESTlet
async function fetchFromNetSuite(action: string, since?: string): Promise<any> {
  // RESTLET_URL already contains ?script=...&deploy=..., so use & to append
  let url = `${RESTLET_URL}&action=${action}`;
  if (since) {
    url += `&since=${encodeURIComponent(since)}`;
  }

  const authHeader = generateOAuthHeader('GET', url);
  
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': authHeader,
      'Content-Type': 'application/json'
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`NetSuite API error: ${response.status} - ${text}`);
  }

  return response.json();
}

// Determine the key field for a table
function getKeyField(tableName: string): string {
  // Line-level tables use line_unique_key, others use netsuite_internal_id
  return LINE_LEVEL_TABLES.includes(tableName) ? 'line_unique_key' : 'netsuite_internal_id';
}

// ============================================================
// UPSERT RECORDS - with DATE CONVERSION
// ============================================================
async function upsertRecords(
  tableName: string,
  records: any[],
  columnMapping: Record<string, string>
): Promise<{ inserted: number; updated: number; skipped: number; errors: number }> {
  // Auto-fix TEXT date columns before inserting
  await ensureDateColumns(tableName, columnMapping);

  // Auto-add missing columns (handles schema drift between config and DB)
  await ensureMissingColumns(tableName, columnMapping);

  const client = await pool.connect();
  let inserted = 0, updated = 0, skipped = 0, errors = 0;

  // Determine key field based on table type
  const isLineLevel = LINE_LEVEL_TABLES.includes(tableName);
  const keyField = isLineLevel ? 'line_unique_key' : 'netsuite_internal_id';

  // If this table needs a composite upsert key (e.g. bank_cc_transactions
  // where Transfers have the same internal_id on both legs), make sure
  // the DB has the right unique constraint and use it in ON CONFLICT.
  // We don't use inline UNIQUE because NULLs in the second column would
  // otherwise break the composite — backfill '' first.
  const compositeKey = !isLineLevel ? COMPOSITE_KEY_OVERRIDES[tableName] : undefined;
  if (compositeKey) {
    const client2 = await pool.connect();
    try {
      // Drop the old single-column unique constraint/index if present.
      // Swallow errors — idempotent schema migration.
      await client2.query(`ALTER TABLE ${tableName} DROP CONSTRAINT IF EXISTS ${tableName}_netsuite_internal_id_key`).catch(() => {});
      await client2.query(`DROP INDEX IF EXISTS idx_bank_cc_ns_id`).catch(() => {});
      // Backfill NULLs on the second key column so the composite unique
      // index doesn't treat them as distinct on every row.
      for (const col of compositeKey.slice(1)) {
        await client2.query(`UPDATE ${tableName} SET ${col} = '' WHERE ${col} IS NULL`).catch(() => {});
      }
      // Create composite unique index if not present.
      const indexName = `uniq_${tableName}_composite`;
      await client2.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON ${tableName} (${compositeKey.join(', ')})`).catch(() => {});
    } finally {
      client2.release();
    }
  }

  try {
    for (const record of records) {
      try {
        // Build the database record with proper field mapping
        const dbRecord: Record<string, any> = {};
        for (const [nsField, dbColumn] of Object.entries(columnMapping)) {
          const value = record[nsField];
          
          // Handle empty/null values
          if (value === '' || value === null || value === undefined) {
            dbRecord[dbColumn] = null;
          }
          // Convert date columns from NetSuite format to ISO format
          else if (DATE_COLUMNS.has(dbColumn)) {
            dbRecord[dbColumn] = convertNetSuiteDate(value);
          }
          // Strip trailing % from percentage values (NetSuite returns e.g. "48.49%")
          else if (typeof value === 'string' && value.endsWith('%')) {
            const num = parseFloat(value.slice(0, -1));
            dbRecord[dbColumn] = isNaN(num) ? null : num;
          }
          // Pass through other values as-is
          else {
            dbRecord[dbColumn] = value;
          }
        }

        // For line-level tables, skip records without line_unique_key
        if (isLineLevel) {
          const lineKey = dbRecord[keyField];
          if (!lineKey || lineKey === '' || lineKey === null) {
            skipped++;
            continue;
          }
        }

        // Skip if no key value
        const keyValue = dbRecord[keyField];
        if (!keyValue) {
          skipped++;
          continue;
        }

        // Get columns and values for the query
        const columns = Object.keys(dbRecord);
        const values = Object.values(dbRecord);
        const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
        
        // Build UPDATE SET clause — exclude all key fields from updates
        // so ON CONFLICT can match them. For composite keys, exclude
        // every column in the key.
        const conflictCols = compositeKey || [keyField];
        const updateCols = columns.filter(c => !conflictCols.includes(c));
        const updateSet = updateCols
          .map(c => `${c} = EXCLUDED.${c}`)
          .join(', ');

        // Backfill NULL on the second key column at insert time too, so
        // the row actually hits the composite unique index.
        if (compositeKey) {
          for (const col of compositeKey.slice(1)) {
            if (dbRecord[col] == null) dbRecord[col] = '';
          }
          // Rebuild values to reflect the update
          for (let i = 0; i < columns.length; i++) {
            values[i] = dbRecord[columns[i]];
          }
        }

        const query = `
          INSERT INTO ${tableName} (${columns.join(', ')})
          VALUES (${placeholders})
          ON CONFLICT (${conflictCols.join(', ')}) DO UPDATE SET ${updateSet}
        `;

        const result = await client.query(query, values);
        
        // xmax = 0 means it was inserted, otherwise updated
        if (result.rowCount && result.rowCount > 0) {
          inserted++;
        }
      } catch (recordError: any) {
        errors++;
        console.error(`Error upserting record to ${tableName}:`, recordError.message);
      }
    }
  } finally {
    client.release();
  }

  return { inserted, updated, skipped, errors };
}

// Main GET handler
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action');
  const days = parseInt(searchParams.get('days') || '1');
  const debug = searchParams.get('debug') === 'true';
  const triggeredBy = searchParams.get('source') || 'api';

  // Ensure sync_log table exists
  await ensureSyncLogTable();

  // Calculate since date
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - days);
  const since = sinceDate.toISOString();

  // Helper: delay between API calls to avoid rate limiting
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  // Special action: sync_all
  if (action === 'sync_all') {
    const results: Record<string, any> = {};
    const tables = Object.keys(TABLE_CONFIG);
    
    for (let i = 0; i < tables.length; i++) {
      const table = tables[i];
      
      // Add 2-second delay between API calls (skip first)
      if (i > 0) {
        await delay(2000);
      }
      
      try {
        const tableStart = Date.now();
        const config = TABLE_CONFIG[table];
        const data = await fetchFromNetSuite(table, since);

        if (data.success && data.data && data.data.length > 0) {
          const upsertResult = await upsertRecords(
            config.table,
            data.data,
            config.columns
          );
          const duration_ms = Date.now() - tableStart;
          results[table] = {
            success: true,
            fetched: data.count,
            isLineLevel: LINE_LEVEL_TABLES.includes(config.table),
            keyField: getKeyField(config.table),
            duration_ms,
            ...upsertResult
          };
          await logSync({ table_name: config.table, success: true, fetched: data.count, duration_ms, triggered_by: 'cron', ...upsertResult });
        } else {
          const duration_ms = Date.now() - tableStart;
          results[table] = {
            success: true,
            fetched: 0,
            duration_ms,
            message: 'No records to sync'
          };
          await logSync({ table_name: TABLE_CONFIG[table].table, success: true, fetched: 0, duration_ms, triggered_by: 'cron' });
        }
      } catch (error: any) {
        results[table] = {
          success: false,
          error: error.message
        };
        await logSync({ table_name: TABLE_CONFIG[table]?.table || table, success: false, error_message: error.message, triggered_by: 'cron' });
      }
    }

    return NextResponse.json({
      success: true,
      action: 'sync_all',
      since,
      days,
      lineLevelTables: LINE_LEVEL_TABLES,
      results
    });
  }

  // Special action: list
  if (action === 'list') {
    return NextResponse.json({
      success: true,
      availableTables: Object.keys(TABLE_CONFIG),
      lineLevelTables: LINE_LEVEL_TABLES,
      tableDetails: Object.entries(TABLE_CONFIG).map(([action, config]) => ({
        action,
        table: config.table,
        isLineLevel: LINE_LEVEL_TABLES.includes(config.table),
        keyField: getKeyField(config.table),
        columnCount: Object.keys(config.columns).length
      }))
    });
  }

  // Single table sync
  if (!action || !TABLE_CONFIG[action]) {
    return NextResponse.json({
      success: false,
      error: `Invalid action. Use one of: ${Object.keys(TABLE_CONFIG).join(', ')}, sync_all, list`,
      lineLevelTables: LINE_LEVEL_TABLES
    }, { status: 400 });
  }

  const singleStart = Date.now();
  try {
    const config = TABLE_CONFIG[action];
    const data = await fetchFromNetSuite(action, since);

    // Debug mode - return raw data sample
    if (debug && data.data && data.data.length > 0) {
      return NextResponse.json({
        success: true,
        action,
        debug: true,
        isLineLevel: LINE_LEVEL_TABLES.includes(config.table),
        keyField: getKeyField(config.table),
        sampleRecord: data.data[0],
        sampleKeys: Object.keys(data.data[0]),
        totalRecords: data.count
      });
    }

    if (!data.success) {
      return NextResponse.json({
        success: false,
        error: data.error || 'Unknown NetSuite error'
      }, { status: 500 });
    }

    // Full-replace tables: truncate then insert (no upsert key available)
    // Re-fetch WITHOUT since filter so we get ALL records (not just last N days)
    // Must check this BEFORE the "0 records" early return since the initial fetch
    // uses a date filter that may return 0 even if the full search has data.
    if (FULL_REPLACE_TABLES.includes(action)) {
      await ensureDateColumns(config.table, config.columns);
      await ensureMissingColumns(config.table, config.columns);
      const fullData = await fetchFromNetSuite(action);
      const allRecords = (fullData.success && fullData.data?.length > 0) ? fullData.data
        : (data.data?.length > 0) ? data.data : [];

      // Debug: if no records from either fetch, return diagnostic info
      if (debug && allRecords.length === 0) {
        return NextResponse.json({
          success: true, action, debug: true, mode: 'full_replace_debug',
          initialFetch: { success: data.success, count: data.count, hasData: !!data.data, dataLength: data.data?.length || 0, error: data.error },
          fullFetch: { success: fullData.success, count: fullData.count, hasData: !!fullData.data, dataLength: fullData.data?.length || 0, error: fullData.error },
        });
      }
      const client = await pool.connect();
      try {
        await client.query(`TRUNCATE TABLE ${config.table}`);
        let inserted = 0, errors = 0;
        let firstError = '';
        for (const record of allRecords) {
          try {
            const dbColumns = Object.values(config.columns) as string[];
            const sourceKeys = Object.keys(config.columns);
            const vals = sourceKeys.map((k, i) => {
              const value = record[k] ?? null;
              if (value === null || value === '' || value === undefined) return null;
              // Apply date conversion for date columns (same as upsertRecords)
              if (DATE_COLUMNS.has(dbColumns[i])) return convertNetSuiteDate(value);
              // Strip trailing % from percentage values
              if (typeof value === 'string' && value.endsWith('%')) {
                const num = parseFloat(value.slice(0, -1));
                return isNaN(num) ? null : num;
              }
              return value;
            });
            const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
            await client.query(
              `INSERT INTO ${config.table} (${dbColumns.join(', ')}) VALUES (${placeholders})`,
              vals
            );
            inserted++;
          } catch (e: any) {
            errors++;
            if (!firstError) firstError = e.message;
          }
        }
        const duration_ms = Date.now() - singleStart;
        await logSync({ table_name: config.table, success: true, fetched: allRecords.length, inserted, errors, duration_ms, triggered_by: triggeredBy });
        return NextResponse.json({
          success: true, action, table: config.table, mode: 'full_replace',
          fetched: allRecords.length, inserted, errors, duration_ms,
          ...(firstError ? { firstError } : {})
        });
      } finally { client.release(); }
    }

    // For non-full-replace tables, bail if no records in the date range.
    // Still log the zero-fetch run — otherwise low-volume tables that simply
    // had no changes in the window look permanently "dead" on the status
    // dashboard (no sync_log row), masking real failures.
    if (!data.data || data.data.length === 0) {
      const duration_ms = Date.now() - singleStart;
      await logSync({ table_name: config.table, success: true, fetched: 0, duration_ms, triggered_by: triggeredBy });
      return NextResponse.json({
        success: true,
        action,
        table: config.table,
        fetched: 0,
        message: 'No records to sync for the given period'
      });
    }

    // Upsert records
    const upsertResult = await upsertRecords(
      config.table,
      data.data,
      config.columns
    );

    const duration_ms = Date.now() - singleStart;
    await logSync({ table_name: config.table, success: true, fetched: data.count, duration_ms, triggered_by: triggeredBy, ...upsertResult });

    return NextResponse.json({
      success: true,
      action,
      table: config.table,
      isLineLevel: LINE_LEVEL_TABLES.includes(config.table),
      keyField: getKeyField(config.table),
      since,
      days,
      fetched: data.count,
      // Sanity-test fields forwarded from the RESTlet. If ns_total >
      // fetched, NS thinks more rows exist than we actually got — rows
      // were dropped somewhere between the saved search and our mirror.
      ns_total: (data as { ns_total?: number }).ns_total,
      pages_processed: (data as { pages_processed?: number }).pages_processed,
      total_pages: (data as { total_pages?: number }).total_pages,
      mapping_errors: (data as { mapping_errors?: number }).mapping_errors,
      duration_ms,
      ...upsertResult
    });

  } catch (error: any) {
    console.error('Sync error:', error);
    const duration_ms = Date.now() - singleStart;
    await logSync({ table_name: TABLE_CONFIG[action]?.table || action, success: false, error_message: error.message, duration_ms, triggered_by: triggeredBy });
    return NextResponse.json({
      success: false,
      error: error.message
    }, { status: 500 });
  }
}