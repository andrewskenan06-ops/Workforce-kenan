// Import items into the new multi-tenant `items` table from the legacy
// `sales_by_item` table (synced from NetSuite). Idempotent — re-running is
// safe; existing rows are not touched (ON CONFLICT DO NOTHING).
//
// Background: Cummin's NetSuite sync currently lands item info as part of
// transactional sales lines, not a dedicated item master. We pick the most
// recent row per item_internal_id and use it as the seed for the new
// `items` table. Shipping fields (packaging_type, tsv_per_unit, weight,
// truck-class capacities) are not in `sales_by_item` and stay null —
// they'll be populated either through the admin UI or by extending the
// NetSuite saved search later.
//
// Usage:
//   dotenv node Scripts/import-items-from-sales.mjs              # default tenant slug = cummin
//   dotenv node Scripts/import-items-from-sales.mjs <tenant-slug>

import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL);
const tenantSlug = process.argv[2] || 'cummin';

// 1. Resolve tenant
const tenants = await sql`
  SELECT id, name FROM tenants WHERE slug = ${tenantSlug} LIMIT 1
`;
if (!tenants.length) {
  console.error(`Tenant '${tenantSlug}' not found`);
  process.exit(1);
}
const tenantId = tenants[0].id;
console.log(`→ Importing items into tenant ${tenants[0].name} (${tenantId})`);

// 2. Snapshot current items count for the after-summary
const before = await sql`SELECT COUNT(*)::int AS n FROM items WHERE tenant_id = ${tenantId}`;
console.log(`  Items already in tenant: ${before[0].n}`);

// 3. Pull most-recent row per item from sales_by_item
console.log(`  Querying sales_by_item for distinct items…`);
const items = await sql`
  SELECT DISTINCT ON (item_internal_id)
    item_internal_id,
    item,
    item_class,
    common_uom,
    rate,
    est_unit_cost,
    quantity_uom,
    trandate
  FROM sales_by_item
  WHERE item_internal_id IS NOT NULL
    AND item IS NOT NULL
    AND item != ''
  ORDER BY item_internal_id, trandate DESC NULLS LAST
`;
console.log(`  Found ${items.length} distinct items in sales_by_item`);

// 4. Helper: parse possibly-text numeric fields safely
const parseNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// 5. Insert one row at a time. Neon's serverless driver doesn't expose
// COPY, and these tables aren't huge, so this is fine for an admin import.
let inserted = 0;
let skipped = 0;
let failed = 0;
const errors = [];

for (const item of items) {
  try {
    const result = await sql`
      INSERT INTO items (
        tenant_id, item_number, name, category,
        common_uom, default_sales_price, default_cost, sales_uom,
        netsuite_id, sync_source, sync_status, sync_direction, synced_at
      ) VALUES (
        ${tenantId},
        ${item.item},
        ${item.item},
        ${item.item_class || null},
        ${parseNumber(item.common_uom) ?? 1},
        ${parseNumber(item.rate)},
        ${parseNumber(item.est_unit_cost)},
        ${item.quantity_uom || 'each'},
        ${item.item_internal_id != null ? String(item.item_internal_id) : null},
        'netsuite',
        'synced',
        'in',
        NOW()
      )
      ON CONFLICT (tenant_id, item_number) DO NOTHING
      RETURNING id
    `;
    if (result.length > 0) inserted++;
    else skipped++;
  } catch (err) {
    failed++;
    if (errors.length < 10) errors.push(`${item.item}: ${err.message}`);
  }
}

// 6. Summary
console.log(`\nImport complete:`);
console.log(`  Inserted:                 ${inserted}`);
console.log(`  Skipped (already existed): ${skipped}`);
console.log(`  Failed:                   ${failed}`);
if (errors.length) {
  console.log(`\nFirst errors:`);
  for (const e of errors) console.log(`  - ${e}`);
}

const after = await sql`SELECT COUNT(*)::int AS n FROM items WHERE tenant_id = ${tenantId}`;
console.log(`\nTotal items now in tenant '${tenantSlug}': ${after[0].n}`);
