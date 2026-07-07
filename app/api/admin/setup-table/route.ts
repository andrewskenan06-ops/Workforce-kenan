import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function POST() {
  const client = await pool.connect();
  const results: string[] = [];

  try {
    // Create sales_orders with full schema
    await client.query(`
      CREATE TABLE IF NOT EXISTS sales_orders (
        netsuite_internal_id  TEXT PRIMARY KEY,
        order_date            DATE,
        last_sale_date        DATE,
        document_number       TEXT,
        source                TEXT,
        date_created          DATE,
        entity_name           TEXT,
        shipping_zip          TEXT,
        shipping_city         TEXT,
        method_of_placing_order TEXT,
        amount                NUMERIC,
        created_by            TEXT,
        last_modified         DATE,
        amount_net_of_tax     NUMERIC,
        user_field            TEXT,
        is_individual         BOOLEAN,
        location              TEXT,
        target_group          TEXT,
        how_did_you_find_us   TEXT,
        customer_created_date DATE,
        customer_group        TEXT,
        shipping_address      TEXT,
        is_inside_delivery    BOOLEAN,
        date_of_first_sale    DATE,
        date_of_last_sale     DATE,
        external_id           TEXT,
        tax_total             NUMERIC,
        sales_rep             TEXT,
        phone                 TEXT,
        email                 TEXT,
        billing_address       TEXT,
        order_date_created    DATE,
        customer_internal_id  TEXT,
        web_lead              BOOLEAN,
        zone_location         TEXT
      )
    `);
    results.push('sales_orders: table ensured');

    // Add ALL columns that might be missing from an older/partial table
    const addCols = [
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS order_date DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS last_sale_date DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS document_number TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS source TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS date_created DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS entity_name TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipping_zip TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipping_city TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS method_of_placing_order TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS amount NUMERIC`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS created_by TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS last_modified DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS amount_net_of_tax NUMERIC`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS user_field TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS is_individual BOOLEAN`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS location TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS target_group TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS how_did_you_find_us TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS customer_created_date DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS customer_group TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipping_address TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS is_inside_delivery BOOLEAN`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS date_of_first_sale DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS date_of_last_sale DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS external_id TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS tax_total NUMERIC`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS sales_rep TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS phone TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS email TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS billing_address TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS order_date_created DATE`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS customer_internal_id TEXT`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS web_lead BOOLEAN`,
      `ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS zone_location TEXT`,
    ];

    for (const sql of addCols) {
      await client.query(sql);
    }
    results.push('sales_orders: all columns ensured');

    // Ensure unique index for ON CONFLICT upsert
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_netsuite_id_uidx
      ON sales_orders (netsuite_internal_id)
    `);
    results.push('sales_orders: unique index ensured');

  } catch (err: any) {
    results.push(`ERROR: ${err.message}`);
  } finally {
    client.release();
  }

  return NextResponse.json({ success: true, results });
}
