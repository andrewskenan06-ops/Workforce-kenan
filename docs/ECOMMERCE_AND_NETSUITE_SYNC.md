# Ecommerce + NetSuite Sync — Handoff Reference

**Purpose:** onboarding doc for an AI system that will inherit / rebuild the ecommerce and NetSuite sync stack currently running in the Cummin Next.js repo (`C:/Users/justi/nextjs-boilerplate`). Everything here is observed from the live code — no aspirational features.

**Stack:** Next.js 14 (App Router) on Vercel, Neon Postgres, NetSuite as system of record, Helcim as primary card processor, Clover as secondary. OAuth 1.0 RESTlet is the only transport between Vercel and NetSuite.

**Scope:** storefront → cart → checkout → payment → order → sync → fulfillment → capture.
Out of scope: the ERP modules (accounting, inventory, receiving, assemblies, time-tracking, agent) — those are being rebuilt in this repo (`chief_analytics_officer/`).

> All file links below are relative to `C:/Users/justi/nextjs-boilerplate/`, not this repo.

---

## Part 1 — Ecommerce

### 1.1 Storefront pages

| Route | File | Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Homepage. Pulls sale products, hero/marquee/category placements via `getHomepageContentPlacements()`. Price level = `session.user.priceLevelId` (default 5 = ONLINE). |
| `/shop`, `/product/[slug]` | `app/shop/`, `app/product/[slug]/` | Category listing + PDP. Filters by category, price level, search. |
| `/cart` | `app/cart/page.tsx` | Cart with live shipping calc. Filters out service items (prefix `service-`) before shipping call. |
| `/checkout` | `app/checkout/page.tsx` | Helcim iframe checkout. Calls `/api/payments/process` on submit. |
| `/order-confirmation` | `app/order-confirmation/page.tsx` | Post-purchase. Fetches `/api/orders/confirmation`, fires GA4/Meta/Google Ads conversions. |
| `/order-lookup` | `app/order-lookup/page.tsx` | Customer self-service lookup by order# + email. Cancel/modify flows. |
| `/staff-checkout` | `app/staff-checkout/` | Staff-operated checkout. Customer selection, price override, service items. |
| `/self-checkout` | `app/self-checkout/` | Customer-operated in-store kiosk with PIN auth. |
| `/pos` | `app/pos/` | Full POS terminal UI (admin). |

**Checkout modes** all land in the same `orders` table. They are distinguished by `orders.source` and by `custbody71` (order source) on the NetSuite side:

| Mode | `orders.source` | NetSuite `custbody71` |
|---|---|---|
| Web | `web` | `6` |
| Staff (phone) | `phone` | `1` |
| Staff (walk-in) | `in_store` | `2` |
| Self-checkout | `self_checkout` → `in_store` | `2` |

### 1.2 Product catalog

Products are pulled from NetSuite via `customsearch_item_data_vercel` and stored in the Neon `products` table. Everything on the storefront reads from Neon — NetSuite is never hit in the hot path.

**Key fields on `products`:**
- `netsuite_id`, `sku`, `name`, `display_name`, `category_id`, `class_id`, `image_url`
- `is_parent_pos`, `parent_pos_item` — parent/variant relationship
- `unit_type_pos` — sales unit (bag, load, pallet, cy)
- `is_top_seller`, `is_loose_product`, `is_online`
- **Truck capacity fields** (drive shipping calc):
  `single_axle_units_per_truck`, `tandem_axle_units_per_truck`, `flatbed_units_per_truck`,
  `dumptruck_max_nest_qty`, `flex_items_flatbed_max_qty`
- `preferred_delivery_type_id` — 1=flatbed, 2=dump, 3=pickup, 4=flexible, 5=plant
- Promo fields: `promo_priority`, `promo_start`, `promo_end`, `promo_badge`
- `web_placements`, `market_availability`, `display_order`, `live_feed`

**Pricing lives in a separate `item_prices` table**, keyed by `(product_id, price_level_id, minimum_quantity)`.

**Price levels:**
| ID | Name | Used by |
|---|---|---|
| 1 | DIY / Retail | default fallback |
| 2 | Pro Plus | contractor tier 2 |
| 5 | ONLINE | all web customers |
| 8 | Pro | contractor tier 1 |

Loose products (cubic-yard items) enforce `minimum_quantity = 4`. Supersacks / bagged items use `minimum_quantity = 1`. Pricing queries fall back gracefully (Pro → ONLINE if no Pro tier found).

See `app/api/products/route.ts` and `lib/db/products.ts`.

### 1.3 Shipping calculation

Entry point: `app/api/shipping/calculate/route.ts`

Called every time the cart changes or a ZIP is entered. Flow:

1. Look up `shipping_zones` by ZIP → returns `zone`, `tax_rate`, `tax_code_internal_id`, per-truck-type rates and lead days.
2. For each cart item, read its truck capacity fields from `products`.
3. Bin items into trucks using `calculateShipping()` — produces a breakdown like `[{ type: 'Dump Truck', deliveries: 1, cost: 125, ... }]`.
4. Compute tax: `(subtotal + shipping) × zone.tax_rate` (skipped if `customers.taxable = false`).
5. Return `leadDaysByTruckType` + `itemTruckTypes` so the UI can show per-item delivery estimates.

**Shipping zones** are synced from NetSuite daily at 6am from `customsearch_web_sync_zone_shipping_rate`.

### 1.4 Cart → order → payment

The critical path is `app/api/payments/process/route.ts` (~1000 lines). It does all of the following in one request:

1. **Validation** — address via USPS, CAPTCHA, MaxMind geolocation fraud check (`fraud_verifications` + `fraud_scores` tables use `maxmind_` prefixed columns), BotID.
2. **Helcim pre-authorization** — capture happens later in NetSuite, not here. Returns `authCode`, `transId`, card token, last 4, card type.
   - `idempotencyKey` **must** be `crypto.randomUUID()` — Helcim rejects custom strings.
3. **Insert order** into Neon `orders` table with `payment_status='authorized'`, `netsuite_sync_status='pending'`.
4. **Create or look up customer** in NetSuite (`create_customer` action on the RESTlet).
5. **Sync order** to NetSuite via `create_order` action. The RESTlet picks record type (Sales Order / Sales Receipt / Invoice) based on payload flags. Response returns `recordId` + `orderNumber`, stored in `orders.netsuite_id` and `orders.netsuite_order_number`. Sync status flips to `synced`.
6. **Send confirmation email**, redirect to `/order-confirmation?order={orderNumber}`.

If NetSuite sync fails in step 5, the order stays `netsuite_sync_status='pending'` and the cron at `/api/orders/retry-sync` (every minute) will re-attempt it.

### 1.5 Order lifecycle

Two orthogonal status fields on `orders`:

**`payment_status`**: `pending → authorized → captured` (with `voided | refunded | failed` branches)

**`fulfillment_status`**: `pending → ready_to_ship → trip_created → released → loaded → in_transit → delivered` (with `cancelled`)

**`netsuite_sync_status`**: `pending | syncing | synced | failed | manual` — independent; used for retry logic.

Happy path:

```
web click
  → payment_status=authorized, fulfillment=pending, sync=pending
  → create_order restlet call
  → sync=synced, netsuite_order_number assigned
  → NetSuite ships → capture_orders cron picks it up
  → payment_status=captured
  → approved in NetSuite → fulfillment=ready_to_ship
  → trip built in Vercel dispatch → fulfillment=trip_created
  → loaded → in_transit → delivered
```

### 1.6 Key Neon tables (ecommerce)

| Table | Purpose |
|---|---|
| `orders` | All orders, all modes. Items stored as JSON in `items` column (no `order_items` join table). |
| `customers` | Customer master, synced from NetSuite daily. `taxable`, `price_level_id`. |
| `products` | Catalog + truck capacity fields. |
| `item_prices` | Tier prices by price level + minimum quantity. |
| `categories` | Category tree + display order. |
| `shipping_zones` | Zip → zone → per-truck-type rates + tax. |
| `trucks`, `truck_types` | Fleet. `daily_revenue_target` on both (per-truck overrides type default). |
| `truck_shifts` | Daily truck schedules, synced every 15 min from NetSuite. |
| `trips`, `trip_items` | Dispatch/loading layer. Populated by `processTripsFromDeliveryLines()` after `delivery_lines` sync. |
| `routes`, `route_stops` | Flatbed routes (from NetSuite's route manager). |
| `fraud_verifications`, `fraud_scores` | MaxMind results per checkout. Use `maxmind_*` column names. |
| `sms_messages` | Twilio driver/customer messages (migration 127). |

---

## Part 2 — NetSuite sync

### 2.1 Transport: one RESTlet, one auth mechanism

**File:** `netsuite/vercel_sync_restlet.js` (~6300 lines)
**Vercel caller:** `app/api/sync/netsuite/route.ts` (~3850 lines)

Every Vercel ↔ NetSuite call goes through this one RESTlet. GET for reads, POST for writes. Actions are dispatched off an `action` query/body parameter via a switch block starting around line 65.

**OAuth 1.0 — HMAC-SHA256**, signed per-request. Env vars:
```
NETSUITE_RESTLET_URL
NETSUITE_ACCOUNT_ID
NETSUITE_CONSUMER_KEY / NETSUITE_CONSUMER_SECRET
NETSUITE_TOKEN_ID / NETSUITE_TOKEN_SECRET
NETSUITE_DEFAULT_PRICE_LEVEL   # default "1"
```
No token expiry — service account / token-based auth.

### 2.2 GET actions (NetSuite → Vercel)

Every action below is invoked via `/api/sync/netsuite?type=<name>`. The Vercel route then fans out to Neon upserts.

**Catalog / master data:**
- `products` — product master w/ capacity, images, categories, promo flags
- `pricing` — tier prices per price level
- `full_sync` — products + pricing in one call
- `categories` — category hierarchy
- `inventory` — stock by location
- `customers` — customer master (pass `fullSync=true` for full pull)
- `customer` — single customer by ID (with order history + YTD sales)
- `customer_orders`, `order_detail` — customer order history + single-order detail

**Logistics:**
- `shipping_zones` — zone rates by truck type + tax codes + lead days
- `truck_shifts` — today + 14 day truck schedule
- `routes` — flatbed routes with waypoints
- `deliveries` — fulfillment headers
- `delivery_lines` — scheduled delivery line items (primary source for `trips` table)
- `pending_logistics` — not-yet-dispatched shipments
- `pending_sales_orders` — unshipped SOs
- `shipped_deliveries` — completed fulfillments
- `deliveryPhotos`, `getFileContent` — proof-of-delivery image retrieval

**Financial / transaction history:**
- `sales_transactions`, `sales_transaction_lines` — historical sales (supports `recent=180` for last N days)
- `payments` — customer payments received
- `capture_orders` — sales receipts / invoices ready for payment capture
- `credit_card_usage` — Helcim terminal transaction history
- `cash_sales_by_helcim_ids`, `match_terminal_sales` — reconciling terminal sales back to local orders
- `search_open_pos`, `get_po_detail`, `get_open_invoices` — PO + invoice lookups
- `vendor_pickup_locations`, `purchase_orders` — vendor + PO data

**Content:**
- `website_images`, `homepage_placements`, `homepage_images`

### 2.3 POST actions (Vercel → NetSuite)

All listed in the switch dispatch around restlet line 1718–1789. The Vercel route whitelists them in `app/api/sync/netsuite/route.ts` POST handler (~line 3806).

| Action | Purpose |
|---|---|
| `create_order` | Create SO / SR / Invoice. Record type picked by payload flags. Returns `recordId` + `orderNumber`. **The main checkout write.** |
| `create_customer` | Create new customer during checkout if not found. |
| `update_item_price` | Push a price tier change. |
| `update_shipping_zone` | Admin zone rate update. |
| `update_capture_status` | Mark a payment captured. |
| `create_journal_entry` | Accounting entry. |
| `create_purchase_order` | New PO for vendor. |
| `update_batch_numbers` | Tag Helcim batch numbers on customer payments. |
| `create_vendor_bill`, `create_item_receipt`, `update_item_receipt`, `update_vendor_bill` | PO verification / receiving workflow. |
| `flag_discrepancy` | Flag PO variance for review. |
| `create_customer_payment` | Used by refunds + change orders. |
| `create_bank_deposit` | Deposit a Helcim batch. |
| `apply_credit_to_invoice`, `create_credit_memo` | Store credit. |
| `clover_refund` | Clover refund. |

### 2.4 Scheduled sync — `vercel.json`

See `vercel.json`.

| Path | Schedule | Purpose |
|---|---|---|
| `/api/sync/capture-orders` | `*/15 * * * *` | Pull shipped/fulfilled records, auto-capture authorized payments |
| `/api/sync/netsuite?type=products` | `0 * * * *` | Hourly product master |
| `/api/sync/netsuite?type=pricing` | `0 * * * *` | Hourly pricing |
| `/api/sync/netsuite?type=inventory` | `*/30 * * * *` | Stock levels |
| `/api/sync/netsuite?type=delivery` | `*/15 * * * *` | Truck shifts + routes |
| `/api/sync/netsuite?type=delivery_lines` | `*/15 * * * *` | Delivery line items (drives trips table) |
| `/api/sync/netsuite?type=pending_logistics` | `*/15 * * * *` | Awaiting dispatch |
| `/api/sync/netsuite?type=shipping` | `0 6 * * *` | Zone rates |
| `/api/sync/netsuite?type=customers` | `0 7 * * *` | Customer master |
| `/api/sync/netsuite?type=sales_transactions&recent=180` | `0 4 * * *` | Historical sales headers |
| `/api/sync/netsuite?type=sales_transaction_lines&recent=180` | `15 4 * * *` | Historical sales lines |
| `/api/sync/netsuite?type=deliveries_data&recent=180` | `30 4 * * *` | Delivery history |
| `/api/sync/netsuite?type=payments_data&recent=180` | `0 5 * * *` | Customer payments |
| `/api/sync/netsuite?type=credit_card_usage` | `0 5 * * *` | Helcim terminal history |
| `/api/admin/deposit-batches/sync-all-netsuite` | `0 6 * * *` | Daily Helcim deposit sync |
| `/api/orders/retry-sync` | `* * * * *` | Retry failed order syncs (every minute) |
| `/api/payments/auto-capture` | `0 * * * *` | Hourly capture sweep |
| `/api/orders/cleanup-orphans` | `30 * * * *` | Clean stuck/abandoned orders |
| `/api/cart/abandoned` | `0 * * * *` | Abandoned cart emails |
| `/api/admin/ad-performance/sync` | `0 8 * * *` | Ad platform stats |

### 2.5 NetSuite saved searches (the data pipelines)

Defined near restlet line 29. Changing a search **changes what Vercel sees** — this is the main place data schema changes start.

| Saved search ID | Feeds |
|---|---|
| `customsearch_item_data_vercel` | Product master |
| `customsearch_item_pricing_vercel` | Price tiers |
| `customsearch_web_sync_zone_shipping_rate` | Shipping zones |
| `customsearch_web_sync_truck_shift` | Truck schedule |
| `customsearch_web_sync_routes` | Flatbed routes |
| `customsearch_web_sync_customers` | Customer master |
| `customsearch_web_sync_sales_trans_mt` | Sales transactions (headers) |
| `customsearch_web_sync_sales_transactions` | Sales transaction lines |
| `customsearch_web_sync_deliveries_mt` | Delivery headers — **missing `custbody_shipping_rate` column, needs update** |
| `customsearch_web_sync_deliveries` | Delivery lines |
| `customsearch_all_orders_logistics_detail` | Delivery line items → primary source for `trips` |
| `customsearch_web_sync_payments` | Customer payments |
| `customsearch_web_sync_capture_sales` | Sales ready for capture |
| `customsearch_lls_vendor_pick_up` | Vendor pickup locations |
| `customsearch_web_sync_open_po` | Open POs (has Column 19 = `custbody_shipping_rate`) |
| `customsearch_web_sync_credit_card_used` | Helcim terminal transactions |

### 2.6 Custom field map

#### Item fields (`custitem_*`)

| Field | Neon column | Purpose |
|---|---|---|
| `custitem_inventory_class` | `products.class_id` | Product class |
| `custitem_image_url_main` | `products.image_url` | Primary image |
| `custitem_top_sellers` | `products.is_top_seller` | Featured flag |
| `custitem_parent_pos` / `custitem_parent_pos_item` | `is_parent_pos` / `parent_pos_item` | Parent/variant |
| `custitem_unit_type_pos` | `unit_type_pos` | Sales unit |
| `custitem_web_placements` | `web_placements` | Where to show on site |
| `custitem_promo_priority`, `_start`, `_end`, `_badge` | `promo_*` | Promotions |
| `custitem_market_availability` | `market_availability` | Market gating |
| `custitem_prefered_delivery_type` | `preferred_delivery_type_id` | Truck type preference |
| `custitem_single_axle_units_per_truck` | `single_axle_units_per_load` | Capacity |
| `custitem_tandem_axle_units_per_truck` | `tandem_axle_units_per_load` | Capacity |
| `custitem_flatbed_units_per_truck` | `flatbed_units_per_load` | Capacity |
| `custitem_flex_items_flatbed_max_qty` | `flatbed_flex_max_qty` | Flex loads |
| `custitem_dumptruck_max_nest_qty` | `dump_truck_flex_max_qty` | Nesting |
| `custitem_display_order` | `display_order` | Sort |
| `custitem_live_feed` | `live_feed` | Live inventory feed |
| `custitem_can_be_direct_shipped` | `can_be_direct_shipped` | Skip warehouse |
| `custitem_main_vendor` / `custitem_main_pickup_location` | `main_vendor_id` / `main_pickup_location_id` | Supplier |
| `custitem_production` | `is_production` | Internal item flag |

#### Transaction body fields (`custbody_*`)

Applied to Sales Order / Sales Receipt / Invoice / Cash Sale / Delivery / Customer Payment as noted.

| Field | Purpose |
|---|---|
| `custbody_web_order_number` | Web order number `WEB-XXXXX` |
| `custbody_web_payment_status` | `1=Auth 2=Captured 3=Voided 4=Refunded` |
| `custbody_web_captured_amount` | Captured amount |
| `custbody71` | Order source: `1=phone 2=in_store 6=web` |
| `custbody_helcim_card_token` | Helcim vault token (used for re-charging, overage, change orders) |
| `custbody_helcim_card_type`, `_cc_last_four` | Display info |
| `custbody_helcim_auth_trans_id` / `_capture_trans_id` | Helcim transaction IDs |
| `custbody_helcim_auth_amount` | Pre-auth amount |
| `custbody_delivery_notes`, `_phone_number`, `_cc_email_transaction` | Customer-facing |
| `custbody_project_name` | Job / PO name |
| `custbody_vehicle_description`, `_ready_to_load` | Will-call / pickup |
| `custbody_start_delivery_window`, `_end_delivery_window` | Delivery window (removed from online checkout 2026-03-23 but DB columns + sync still populated with empty values) |
| `custbody_home_description`, `_material_placement` | Drop-off instructions |
| `custbody_total_shipping_cost` | Total shipping charge |
| `custbody_shipping_rate` | **Per-line shipping cost on delivery lines** — drives truck profitability chain |
| `custbody_cash_amount` | Cash tendered (self-checkout) |
| `custbody_send_text_receipt`, `_text_receipt_number` | SMS receipt |
| `custbody_pallet_qty_total_ds` | Pallet count |
| `custbody_assigned_route` | Route assignment |
| `custbody_delivery_photo_1/2/3` | POD photos |
| `custbody_zone_location`, `_unload_time`, `_total_distance` | Logistics telemetry |

#### Customer fields (`custentity_*`)

| Field | Purpose |
|---|---|
| `custentity_ytdsales` | Year-to-date sales total |

### 2.7 Other NetSuite scripts in `netsuite/`

All deployed in NetSuite directly — not hosted on Vercel. Included in repo so they version with the app.

| Script | Type | Trigger | Purpose |
|---|---|---|---|
| `helcim_payment_ue.js` | UserEvent | SO/SR/CS/CM/CR/CP, all actions | Master Helcim handler: auth on SO create, capture on SR create, sale on CS create, refund on CM/CR, void on SO cancel, receive on CP create |
| `helcim_cc_payment_us.js` | UserEvent | SO/SR/CS create | Alternate entry point for specific record types |
| `helcim_change_order.js` | UserEvent | SO edit | When SO total exceeds pre-auth after items added: captures original, converts to invoice, creates split customer payments for captured + overage |
| `helcim_overage_charge.js` | UserEvent | CS edit, CP create | Charges overage via Helcim Purchase API when total exceeds pre-auth. Also charges CPs created with card token. |
| `helcim_purchase.js` | library | — | Shared Helcim Purchase API client used by the above |
| `clover_refund_ue.js` | UserEvent | Customer Refund / Cash Refund create | For Clover payments, switches method to `Clover disconnect` (23) and calls Clover API to reverse |
| `po_verification_s.js` | Suitelet | Manual | Upload vendor invoice, OCR with Claude Vision, compare to PO, create item receipt / vendor bill, flag discrepancies |
| `fleet_performance_dashboard.js` | Suitelet | Manual | Fleet ops dashboard — revenue by truck, efficiency, targets. Reference for Vercel `/admin/fleet` rewrite. |
| `shipping_calculator_v2.js` | ClientScript | SO/SR form | Calculates shipping on NetSuite side (zip→zone→rate + item capacity), sets `custcol_shipping_rate` |

### 2.8 Capture workflow (the part most people miss)

Helcim is **auth-only at checkout**. Capture is driven by NetSuite fulfillment state.

1. `/api/sync/capture-orders` runs every 15 minutes.
2. It calls the `capture_orders` RESTlet action, which runs `customsearch_web_sync_capture_sales` — returns SRs/Invoices that are shipped + not yet captured.
3. Vercel matches each result back to a local `orders` row.
4. For any order with `payment_status='authorized'` + shipped amount present, Vercel:
   - Calls Helcim capture API with stored `auth_trans_id`
   - Calls `update_capture_status` on the RESTlet to write `custbody_web_captured_amount` + `custbody_web_payment_status = 2`
   - Updates local `orders.payment_status='captured'`, `shipped_at`, `shipped_amount`
5. Deposits follow the same pattern the next day at 6am via `/api/admin/deposit-batches/sync-all-netsuite`.

**Gotcha:** if the SO is edited in NetSuite after auth and total grows past the pre-auth amount, `helcim_change_order.js` / `helcim_overage_charge.js` handles the split — don't duplicate this logic on Vercel.

### 2.9 Retry + orphan recovery

- **`/api/orders/retry-sync`** (every minute): sweeps `orders` where `netsuite_sync_status IN ('pending','failed')` and re-runs `create_order`. Idempotent via local `order_number` — RESTlet refuses to create if one exists.
- **`/api/orders/cleanup-orphans`** (hourly): clears out stuck/abandoned pending orders that never got paid.
- **`/api/payments/auto-capture`** (hourly): backup capture sweep for anything `capture-orders` missed.

---

## Part 3 — Gotchas to inherit

- **Helcim idempotency key must be `crypto.randomUUID()`** — not a custom string. Helcim silently rejects others.
- **`fraud_verifications` / `fraud_scores` columns are `maxmind_*` prefixed** (`maxmind_ip_region`, `maxmind_is_vpn`, …). Check migration files before querying.
- **Neon serverless SQL quirks:**
  - `sql.unsafe()` does not support `LEFT JOIN LATERAL` with subqueries — use `LEFT JOIN (SELECT DISTINCT ON (...) ...) alias ON ...`
  - Correlated subqueries in a shared `selectFields` string fail too
  - Tagged templates (`` sql`...` ``) also don't handle `LATERAL` properly
- **Shipping fee fallback chain** (for truck profitability):
  `trips.shipping_fee` → `deliveries.shipping_rate` → `orders.delivery_cost` / `purchase_orders.shipping_rate` → `$0`
- **Service items** (`service-*` SKU prefix) must be filtered out of shipping calculation — staff mode uses them for swaps/returns that shouldn't trigger delivery charges.
- **Delivery window fields** were removed from online checkout 2026-03-23 but are still in the DB + RESTlet payload as empty strings — don't remove the plumbing, just the UI.
- **Tax exempt** logic keys off `customers.taxable`. When `false`, tax is skipped both on the Vercel calc and on the NetSuite create_order payload.
- **Price level fallback:** Pro customers see ONLINE price if no Pro tier row exists. Don't assume strict tier lookup.
- **Single `create_order` action** picks record type (SO vs SR vs Invoice) inside the RESTlet based on payload flags — don't build separate actions, extend the existing one.
- **Sync is one-way per entity**: catalog/master data is NetSuite → Vercel, transaction creates are Vercel → NetSuite. There's no bidirectional edit on a single record — whoever creates it owns it.

---

## Part 4 — If you're rewriting this

The hard parts, in order of difficulty, are:

1. **The RESTlet action surface.** 40+ actions, each coupled to a saved search or record type. You can't rebuild this against a fresh NetSuite instance without also rebuilding all the saved searches, custom fields, and UserEvent scripts. Plan to keep the RESTlet as a compatibility shim even if you replace everything else.
2. **The Helcim auth-then-capture split.** Vercel holds the auth, NetSuite triggers the capture on fulfillment. Every downstream system (change orders, overages, refunds, deposits) assumes this model. If you move capture to Vercel, you inherit all of that complexity too.
3. **The truck capacity → shipping calc** (`app/api/shipping/calculate/route.ts` + product capacity fields). Driven by per-product `*_units_per_truck` values — the algorithm bins cart items into trucks greedily. Rewriting needs the full field set synced first.
4. **Trip construction from delivery lines** — `processTripsFromDeliveryLines()` groups `delivery_lines` rows by fulfillment, inserts into `trips` + `trip_items`. This is how the dispatch board is fed. Two older paths also exist (legacy `syncDeliveryStops`) — only the delivery-lines path is primary.
5. **The saved searches.** Any schema change to what the site sees starts in a NetSuite saved search, not in code. Keep a checklist of which searches feed which Vercel routes.

Everything else (storefront pages, cart hooks, product listing) is standard Next.js and can be rebuilt freely as long as the contracts with the above stay intact.
