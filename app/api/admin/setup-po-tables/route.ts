import { NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function GET() {
  const client = await pool.connect();
  const results: string[] = [];

  try {
    // Purchase Orders (full-replace, no unique key — search has no lineuniquekey)
    await client.query(`DROP TABLE IF EXISTS purchase_orders_open`);
    await client.query(`
      CREATE TABLE purchase_orders_open (
        netsuite_internal_id TEXT,
        tranid TEXT,
        trandate TEXT,
        item TEXT,
        item_id TEXT,
        vendor_name TEXT,
        expected_delivery_date TEXT,
        last_schedule_review TEXT,
        truck TEXT,
        truck_id TEXT,
        quantity TEXT,
        total_trip_time TEXT,
        zone_location TEXT,
        bill_address1 TEXT,
        preferred_vendor TEXT,
        preferred_vendor_id TEXT,
        preferred_delivery_type TEXT,
        package_type TEXT,
        landed_cost_per_line TEXT,
        stop_number TEXT,
        load_number TEXT,
        pickup_number TEXT,
        shipping_rate TEXT,
        status TEXT,
        status_id TEXT,
        line_id TEXT,
        line_last_modified TEXT,
        synced_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    results.push('purchase_orders_open: created');

    // Vendor Bills (header-level, keyed by netsuite_internal_id)
    await client.query(`DROP TABLE IF EXISTS vendor_bills`);
    await client.query(`
      CREATE TABLE vendor_bills (
        netsuite_internal_id TEXT PRIMARY KEY,
        trandate TEXT,
        due_date TEXT,
        document_number TEXT,
        vendor_name TEXT,
        vendor_id TEXT,
        created_from TEXT,
        created_from_id TEXT,
        item TEXT,
        item_id TEXT,
        memo TEXT,
        amount TEXT,
        quantity TEXT,
        status TEXT,
        status_id TEXT,
        ticket_number TEXT,
        created_from_ticket_number TEXT,
        created_from_doc_number TEXT,
        created_from_internal_id TEXT,
        last_modified TEXT,
        synced_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    results.push('vendor_bills: created');

    // Item Receipts Web (line-level, keyed by line_unique_key)
    await client.query(`
      CREATE TABLE IF NOT EXISTS item_receipts_web (
        line_unique_key TEXT PRIMARY KEY,
        netsuite_internal_id TEXT,
        document_number TEXT,
        receive_date TEXT,
        po_date TEXT,
        po_created TEXT,
        type TEXT,
        type_id TEXT,
        po_number TEXT,
        created_from TEXT,
        created_from_id TEXT,
        trucking_company TEXT,
        trucking_company_id TEXT,
        sub_truck TEXT,
        sub_truck_id TEXT,
        ticket_number TEXT,
        landed_cost_c TEXT,
        shipping_rate_cls TEXT,
        shipping_rate TEXT,
        freight_rate_po TEXT,
        truck TEXT,
        truck_id TEXT,
        quantity TEXT,
        memo TEXT,
        amount TEXT,
        ordered_by TEXT,
        ordered_by_id TEXT,
        created_by TEXT,
        created_by_id TEXT,
        item TEXT,
        item_id TEXT,
        vendor_name TEXT,
        account TEXT,
        account_id TEXT,
        has_freight_cost TEXT,
        date_created TEXT,
        date_time TEXT,
        landed_cost_per_line TEXT,
        landed_cost_template TEXT,
        po_date_created TEXT,
        billing_address TEXT,
        billing_address1 TEXT,
        billing_city TEXT,
        billing_state TEXT,
        billing_zip TEXT,
        last_modified TEXT,
        total_landed_cost TEXT,
        line_id TEXT,
        line_last_modified TEXT,
        synced_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    results.push('item_receipts_web: created');

    // Add total_landed_cost column if table already exists
    await client.query(`ALTER TABLE item_receipts_web ADD COLUMN IF NOT EXISTS total_landed_cost TEXT`).catch(() => {});
    results.push('total_landed_cost column: added');

    // Landed cost dismissals — receipts that don't need landed cost
    await client.query(`
      CREATE TABLE IF NOT EXISTS landed_cost_dismissed (
        netsuite_internal_id TEXT PRIMARY KEY,
        reason TEXT,
        dismissed_by TEXT DEFAULT 'user',
        dismissed_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    results.push('landed_cost_dismissed: created');

    // Sub Contract (full-replace, no unique key)
    await client.query(`
      CREATE TABLE IF NOT EXISTS sub_contract (
        netsuite_internal_id TEXT,
        type TEXT,
        type_id TEXT,
        document_number TEXT,
        direct_ship TEXT,
        truck TEXT,
        truck_id TEXT,
        sub_truck TEXT,
        trucking_company TEXT,
        trucking_company_id TEXT,
        sub_contract_company TEXT,
        entity_name TEXT,
        entity_id TEXT,
        delivery_date TEXT,
        approved_sub_rate TEXT,
        shipping_rate_cls TEXT,
        ship_address TEXT,
        has_sub_bill TEXT,
        cls_bill_number TEXT,
        ticket_sub TEXT,
        last_modified TEXT,
        synced_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    results.push('sub_contract: created');

    // Add indexes for fast PO lookups
    await client.query(`CREATE INDEX IF NOT EXISTS idx_po_open_tranid ON purchase_orders_open(tranid)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_po_open_internal_id ON purchase_orders_open(netsuite_internal_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vendor_bills_created_from ON vendor_bills(created_from_internal_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_item_receipts_web_internal_id ON item_receipts_web(netsuite_internal_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_item_receipts_web_po ON item_receipts_web(created_from_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_sub_contract_date ON sub_contract(delivery_date)`);
    results.push('indexes: created');

    return NextResponse.json({ success: true, results });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  } finally {
    client.release();
  }
}
