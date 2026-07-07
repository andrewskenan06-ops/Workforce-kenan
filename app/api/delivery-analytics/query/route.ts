import { NextRequest, NextResponse } from 'next/server';
import { Pool } from '@neondatabase/serverless';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const websitePool = new Pool({ connectionString: process.env.WEBSITE_DATABASE_URL });
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY!;
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Tables that live in the website database (WEBSITE_DATABASE_URL)
const WEBSITE_TABLES = ['trips', 'trip_items', 'truck_shifts', 'routes', 'trucks', 'truck_types', 'pending_sales_orders', 'shipping_zones', 'orders', 'deliveries', 'delivery_lines', 'polygon_zones', 'logistics_config'];

const SYSTEM_PROMPT = `You are a SQL analyst for a landscape supply company (Cummin Landscape Supply).
You write PostgreSQL queries against delivery data to answer business questions.

## Tables Available

### deliveries_shipped_detail
Line-level delivery records. Each row is one item on a delivery stop.
Key columns:
- delivery_date (DATE) — when the delivery happened
- order_date (DATE) — when the order was placed
- document_number (TEXT) — delivery/fulfillment number
- entity_name (TEXT) — customer name
- truck (TEXT) — truck name like "SA#7", "SA#3"
- item (TEXT) — product name like "Black Mulch (Colored)", "57 Stone"
- item_class (TEXT) — category: "*Mulch", "*Soils", "*Gravel & Sand", "Super Sack Bags : SS-Mulch", etc.
- quantity (TEXT, cast to NUMERIC) — quantity delivered
- qty_formula (TEXT, cast to NUMERIC) — quantity in common UOM
- shipping_address1, shipping_city, shipping_zip, shipping_state (TEXT) — delivery address
- assigned_route (TEXT) — route assignment like "ROUTE25837"
- zone_location (TEXT) — delivery zone
- distance_from_fulfillment (TEXT, cast to NUMERIC) — miles from yard
- transaction_type (TEXT) — usually "Delivery Stop"
- created_by (TEXT) — who created the order
- created_from (TEXT) — source order like "Sales Order #91012"
- source (TEXT) — order source (web, phone, etc.)
- is_individual (TEXT) — "true" = DIY/homeowner, "false" = contractor/pro
- common_uom (TEXT) — unit of measure conversion factor
- line_unique_key (TEXT) — primary key

### delivery_tat
Delivery turnaround time metrics. One row per delivery (header level, not line level).
Key columns:
- delivery_date (DATE) — delivery date
- shipped_date (DATE) — when it was shipped/fulfilled
- order_date (DATE) — when ordered
- tat (TEXT, cast to NUMERIC) — turnaround time in days (order to ship)
- document_number (TEXT) — delivery number
- entity_name (TEXT) — customer
- truck (TEXT) — truck name
- shipping_cost (TEXT, cast to NUMERIC) — delivery charge
- product_revenue (TEXT, cast to NUMERIC) — product revenue on the order
- shipping_rate (TEXT, cast to NUMERIC) — shipping rate charged
- distance_from_fulfillment (TEXT, cast to NUMERIC) — miles
- minutes_from_last_stop (TEXT, cast to NUMERIC) — minutes between stops
- time_from_fulfillment (TEXT, cast to NUMERIC) — drive time from yard
- zone_location (TEXT) — delivery zone
- assigned_route (TEXT) — route
- is_individual (TEXT) — "true" = homeowner, "false" = pro
- shipping_zip, shipping_city, shipping_address (TEXT)

## LOGISTICS / SCHEDULING TABLES (website database)
These tables power the live scheduling system. Use for schedule, availability, and order pipeline questions.

### trips (138 rows — scheduled deliveries/pickups)
- id, delivery_date (DATE), status (VARCHAR: 'pending','assigned','loaded','in_transit','completed','cancelled')
- customer_name, customer_phone, customer_netsuite_id
- truck_id (FK to trucks.id — MUST JOIN trucks to get truck name: JOIN trucks tr ON t.truck_id = tr.id, then use tr.name)
- truck_name (VARCHAR — USUALLY NULL, do NOT rely on it. Always JOIN trucks instead)
- truck_type (VARCHAR: 'Flatbed','Single Axle','Tandem Axle')
- truck_shift_id, route_id, stop_number, load_number
- ship_address, ship_city, ship_state, ship_zip, zone_location
- total_tsv (NUMERIC — truck selector value, measures load size), pallet_count, cubic_yards
- time_window (VARCHAR), start_delivery_window (DATE), end_delivery_window (DATE)
- distance_from_fulfillment (NUMERIC miles), drive_time_minutes, estimated_trip_minutes
- shipping_fee (NUMERIC)
- loading_status (VARCHAR: pending/picked/staged/loaded/complete)
- released_for_loading (BOOL), loader_confirmed (BOOL), driver_confirmed (BOOL)
- trip_started_at, arrived_at, delivered_at, completed_at (TIMESTAMPS)
- delivery_notes, dispatch_notes, delivery_instructions (TEXT)
- items (JSONB — array of items on this trip)

### trip_items (702 rows — products on each trip)
- id, trip_id (FK to trips), product_id, product_name, product_netsuite_id
- quantity, unit_type, tsv_per_unit, total_tsv, pallet_qty
- item_class, package_type

### trucks (11 rows — fleet)
- id, name (VARCHAR: 'SA#7', 'FB#14', etc.), truck_type_id
- tsv_limit, cubic_yard_limit, pallet_limit
- is_active, home_base_name

### truck_types (4 rows — capacity rules)
- id, name ('Flatbed','Single Axle','Tandem Axle','Pick Up Truck')
- min_tsv, max_tsv, consolidates (BOOL — can combine orders?)

### truck_shifts (378 rows — daily truck schedules)
- id, truck_id, driver_id, shift_date (DATE)
- start_time, end_time, shift_minutes
- allocated_minutes, time_allocated, time_available
- status (VARCHAR: 'available','full','off') — 'available' means truck is working that day
- stop_count, delivery_count, max_routes
- assigned_driver (TEXT), assigned_driver_id
- flatbed_capacity, total_trip_minutes
- availability_status (TEXT), is_active (BOOL)
- truck_number (TEXT — like 'FB#14'), truck_type (TEXT — like 'Flatbed')
NOTE: truck_id links to trucks.id. Use JOIN to get truck name.

### routes (208 rows — load groupings for flatbeds)
- id, truck_id, truck_shift_id, delivery_date, load_number
- total_tsv, pallet_count, order_count
- time_window, route_zones
- released_for_loading, loading_started_at, loading_completed_at, is_complete

### pending_sales_orders (56 rows — orders awaiting scheduling)
- id, internal_id, tran_id, entity_name, item_name, quantity
- truck_name, ship_zip, amount, balance_due
- date_created, start_delivery_window, end_delivery_window
- target_delivery_date, preferred_delivery_type
- truck_selector_value_unit (TSV per unit), pallets, total_tsv
- why_not_on_schedule, last_schedule_review, delivery_notes

### shipping_zones (294 rows — ZIP to zone/rate mapping)
- zipcode, zone, zone_area_specific, city, county
- single_axle_rate, tandem_axle_rate, flatbed_rate, pickup_rate
- purchase_minimum, distance_from_fc, time_from_fc_minutes
- flatbed_lead_days, single_axle_lead_days, tandem_lead_days
- tax_rate, price_multiplier

## DATABASE ROUTING
- Tables deliveries_shipped_detail, delivery_tat: query the ANALYTICS database
- Tables trips, trip_items, trucks, truck_types, truck_shifts, routes, pending_sales_orders, shipping_zones, orders, deliveries, delivery_lines: query the WEBSITE database
- Add "db": "website" to your JSON response when querying website tables, "db": "analytics" for analytics tables
- NEVER join across databases — they are separate connections

## Rules
1. ONLY write SELECT queries. Never INSERT, UPDATE, DELETE, DROP, ALTER, or TRUNCATE.
2. Always cast numeric text columns: CAST(quantity AS NUMERIC), CAST(tat AS NUMERIC), etc.
3. Use DATE comparisons: delivery_date >= '2026-01-01'::DATE
4. Today's date is ${new Date().toISOString().split('T')[0]}.
5. Current year is ${new Date().getFullYear()}.  When someone says "this year" use >= Jan 1 of current year.
6. Always include ORDER BY and LIMIT (max 200 rows).
7. For time series, group by week or month — not individual days unless asked.
8. Prefer deliveries_shipped_detail for HISTORICAL item/product questions. Use delivery_tat for TAT, shipping cost, and route efficiency history.
9. When counting historical deliveries, count DISTINCT document_number (each document is one delivery stop with multiple line items).
10. For SCHEDULE, AVAILABILITY, and CURRENT ORDER questions, use the logistics tables: trips, truck_shifts, pending_sales_orders, routes.
11. TSV = Truck Selector Value. It measures load size. Single Axle max ~144 TSV, Tandem max ~312 TSV, Flatbed max ~45999 TSV.
12. Truck names: Users refer to trucks by number ("truck 15", "truck 7", "13"). Use truck_name LIKE '%15%' or '%7%' to match. Actual names are like FB#14, SA#7, TA#13. Exclude truck_name IN ('TBD', 'Customer Pick up', 'Item Vendor') or NULL from counts.
13. Trip statuses: pending (unassigned), assigned (on a truck), loaded, in_transit, completed, cancelled. For "scheduled" or "upcoming" trips use status NOT IN ('completed','cancelled').
14. When asked about "the schedule", "today", "tomorrow", "this week", "what's coming up", a specific truck's stops, or anything about CURRENT/FUTURE deliveries — ALWAYS use the trips table (website DB), NOT deliveries_shipped_detail.
15. deliveries_shipped_detail is ONLY for HISTORICAL analysis (past trends, YoY comparisons, product mix over time).
16. When in doubt between trips and deliveries_shipped_detail, if the question is about a specific day or upcoming work, use trips.

## Response Format
Return ONLY valid JSON (no markdown, no code fences):
{
  "sql": "SELECT ...",
  "db": "analytics" | "website",
  "title": "Short descriptive title",
  "chartType": "bar" | "line" | "pie" | "table" | "metric",
  "xKey": "column name for x-axis",
  "yKeys": ["column names for values"],
  "explanation": "One sentence explaining what this shows"
}

For "metric" type (single number answers), use xKey: "label", yKeys: ["value"].
Pick the chart type that best fits the data shape:
- bar: comparing categories (trucks, products, zones)
- line: time series (daily, weekly, monthly trends)
- pie: proportions/share (% of deliveries by class)
- table: detailed lists or many columns
- metric: single KPI number`;

// Validate SQL is read-only
function isReadOnly(sql: string): boolean {
  const normalized = sql.trim().toUpperCase();
  const forbidden = ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'TRUNCATE', 'CREATE', 'GRANT', 'REVOKE'];
  // Check if any forbidden keyword appears as a standalone word
  for (const keyword of forbidden) {
    const regex = new RegExp(`\\b${keyword}\\b`);
    if (regex.test(normalized)) return false;
  }
  if (!normalized.startsWith('SELECT') && !normalized.startsWith('WITH')) return false;
  return true;
}

export async function POST(request: NextRequest) {
  try {
    const { question, history } = await request.json();
    if (!question) {
      return NextResponse.json({ success: false, error: 'No question provided' }, { status: 400 });
    }

    // Build messages with optional conversation history
    const messages: { role: string; content: string }[] = [];
    if (history?.length) {
      for (const h of history.slice(-4)) { // last 4 exchanges for context
        messages.push({ role: 'user', content: h.question });
        if (h.sql) {
          messages.push({ role: 'assistant', content: JSON.stringify({ sql: h.sql, title: h.title, chartType: h.chartType, xKey: h.xKey, yKeys: h.yKeys, explanation: h.explanation }) });
        }
      }
    }
    messages.push({ role: 'user', content: question });

    // Call Claude to generate SQL
    const aiResponse = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1500,
        system: SYSTEM_PROMPT,
        messages,
      }),
    });

    if (!aiResponse.ok) {
      const errText = await aiResponse.text();
      return NextResponse.json({ success: false, error: `AI error: ${aiResponse.status} - ${errText}` }, { status: 500 });
    }

    const aiData = await aiResponse.json();
    const rawText = aiData.content?.[0]?.text || '';

    // Parse the JSON response
    let parsed;
    try {
      // Strip any markdown fences if Claude wraps them
      const cleaned = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return NextResponse.json({ success: false, error: 'Failed to parse AI response', raw: rawText }, { status: 500 });
    }

    const { sql, db, title, chartType, xKey, yKeys, explanation } = parsed;

    // Validate SQL
    if (!sql || !isReadOnly(sql)) {
      return NextResponse.json({ success: false, error: 'Generated SQL is not a valid read-only query', sql }, { status: 400 });
    }

    // Pick the right database based on AI response or table detection
    // Match whole table names only (word boundary) to avoid 'deliveries' matching 'deliveries_shipped_detail'
    const sqlLower = sql.toLowerCase();
    const useWebsite = db === 'website' || WEBSITE_TABLES.some(t => new RegExp(`\\b${t}\\b`).test(sqlLower));
    const targetPool = useWebsite ? websitePool : pool;

    // Execute the query
    const client = await targetPool.connect();
    try {
      const result = await client.query(sql);
      return NextResponse.json({
        success: true,
        question,
        title: title || 'Query Results',
        explanation: explanation || '',
        chartType: chartType || 'table',
        xKey: xKey || '',
        yKeys: yKeys || [],
        sql,
        data: result.rows,
        rowCount: result.rows.length,
      });
    } catch (queryError: any) {
      // If query fails, return the error with the SQL for debugging
      return NextResponse.json({
        success: false,
        error: `Query failed: ${queryError.message}`,
        sql,
        title,
        explanation,
      }, { status: 400 });
    } finally {
      client.release();
    }
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
