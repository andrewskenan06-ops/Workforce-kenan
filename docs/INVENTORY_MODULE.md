# Inventory Module — Plan & Consolidation

> **Strategic question this doc answers:** Should new inventory features land in `chief_analytics_officer` (the new ERP) or `nextjs-boilerplate` (current logistics + commerce)? And how do we keep on-hand counts correct across both until consolidation finishes?
>
> **Short answer:** Build new inventory features **here** (chief_analytics_officer). nextjs-boilerplate keeps logistics + the storefront for now. Both sides write to one canonical inventory ledger via the existing ecommerce bridge. NetSuite is downstream accounting only — Vercel/Postgres is source of truth.

---

## 1. Where each capability lives today

Legend: ✅ built · 🟡 partial · ❌ missing

| Domain | chief_analytics_officer (this repo) | nextjs-boilerplate |
|---|---|---|
| **Purchase orders** | ✅ `purchase_orders`, `po_lines` + admin UI + status workflow | ✅ `purchase_orders`, `purchase_order_items` + pickup/transit states |
| **Item receipts** | ✅ With landed-cost allocation + JE posting | ✅ Receiving doc + weight tickets + inspection + putaway |
| **Vendor bills / AP** | ✅ Bills + payments + bill_payment_applications + GL posting | ✅ Tables exist, no admin UI |
| **Vendor master** | ✅ `vendors` (1099, terms, default GL) | ✅ `erp_vendors` + `vendor_pickup_locations` |
| **Item master** | ✅ `items` (UOM type FK, GL defaults, truck-capacity fields) | 🟡 Uses `products` (NetSuite-synced) |
| **UOM & conversions** | ✅ `uom_types` + `uom_units` + 141 seeded units | ❌ UOM as VARCHAR; no conversion table |
| **Pricing** | 🟡 Single `default_sales_price` per item | 🟡 `market_price_multipliers` + price-health UI; no customer tiers |
| **Locations / bins** | ✅ `locations` (no bins) | ✅ `inventory_locations` + `inventory_bins` (capacity tracked) |
| **Inventory ledger** | ✅ `inventory_movements` (immutable, weighted-avg cost) | ✅ `inventory_movements` (commit/release/ship/restock semantics) |
| **Adjustments** | ✅ With GL posting + reason codes | ✅ With GL posting + reason codes |
| **Transfers** | ✅ `inventory_transfers` (location → location) | ❌ |
| **Cycle counts** | ❌ | ✅ `inventory_counts` + variance → auto-adjustment |
| **Customer returns (RMA)** | ❌ | ✅ Returns + restock + refund + NetSuite sync |
| **Vendor returns** | ❌ | ❌ |
| **Assembly / BOM / unbuild** | ❌ | ✅ `bills_of_materials` + work orders + scrap tracking |
| **Qty buckets (committed/backorder/on-order/available)** | 🟡 On-hand only | ✅ `quantity_reserved` + `quantity_committed_local` + `quantity_on_order` |
| **Sales orders** | ✅ `erp_sales_orders` + ecommerce bridge | 🟡 Uses `orders` (commerce-flavored) |
| **Fulfillment / pick-pack-ship** | ❌ SOs exist, no allocation/pick workflow | ✅ Fulfillment queue → trips → dispatch |
| **Landed cost capitalization** | ✅ Weight/qty/value allocation → COGS via inventory | 🟡 Trip-level only, not rolled into unit cost |
| **Logistics (trips/routes/drivers)** | ❌ | ✅ Full stack + 30+ legacy SuiteScripts as reference |
| **NetSuite sync** | 🟡 Sync columns on tables, no active pusher | ✅ Active pushers for returns/payments/POs |

**Punchline:** the two systems have **two complete but different** inventory stacks. They are not yet writing to the same source of truth.

---

## 2. Recommendation: build new work here, port from nextjs-boilerplate

Per existing strategy memos:
- [[project_erp_platform]] — this repo is the destination platform
- [[project_order_lifecycle_ownership]] — new ERP eventually owns the full order → schedule → deliver → bill → produce loop
- [[project_taindos_clients]] — consolidation parked until time allows, but all *new* features should land here

So the rule is:
1. **New inventory feature work happens in `chief_analytics_officer`.**
2. **Port the missing pieces** from nextjs-boilerplate (cycle counts, returns, BOM/assembly, qty-bucket columns, receiving inspection workflow). nextjs-boilerplate's implementations are good; lift the schemas + business logic into `lib/erp/`.
3. **Logistics stays in nextjs-boilerplate** for now — it's deep, working, and tightly coupled to drivers/trips/routes/SuiteScripts. Port later as a single module migration.
4. **NetSuite is downstream accounting only.** Vercel/Postgres in this repo is source of truth. NetSuite gets journal entries, vendor bills, item receipts for tax/financials — not inventory state.

---

## 3. What's missing in this repo (port priority list)

Ordered by business impact for CLS:

| Priority | Capability | Source to port from | Notes |
|---|---|---|---|
| **P0** | **Qty buckets**: committed, on-order, backorder, available | nextjs-boilerplate `inventory_on_hand` + `quantity_committed_local` | Without this, ecommerce can oversell. Add computed columns to a per-item-per-location view backed by `inventory_movements` + open SO/PO sums. |
| **P0** | **Fulfillment / pick-pack-ship** | nextjs-boilerplate `lib/logistics/order-fulfillment.ts` + fulfillment queue | SOs exist but never become picks. Required before this repo can take an order end-to-end. |
| **P1** | **Customer returns (RMA)** | nextjs-boilerplate `returns` table + admin UI + restock semantics | Required for refund/credit-memo flow. Restock → reverse inventory movement. |
| **P1** | **Cycle counts** | nextjs-boilerplate migration 143 (`inventory_counts`, `inventory_count_lines`) | Variance auto-creates an `inventory_adjustment` — wiring is straightforward since both sides already have adjustments. |
| **P1** | **Multi-tier customer pricing** | New build (neither side has it well) | Tiers by customer/volume/effective date. Sales orders read it at line creation. See [[project_landed_cost_mapping]] for cost side. |
| **P2** | **Assembly / BOM / work orders** | nextjs-boilerplate migrations 145 + work_orders + scrap tracking | Needed for any kitting/production at CLS. Confirm scope with operations first — may be over-engineered for current need. |
| **P2** | **Bins inside locations** | nextjs-boilerplate `inventory_bins` (capacity-aware) | Useful for yard piles + silo capacity tracking. Locations table already exists. |
| **P3** | **Vendor returns (RTV)** | Build from scratch | Vendor credit memo + reverse receipt. Low volume but closes the loop. |
| **P3** | **Receiving inspection workflow** | nextjs-boilerplate migration 144 (`receiving_discrepancies`, `receiving_photos`) | Current item-receipts post immediately; an inspection state would catch quality issues before posting. |

---

## 4. Cross-repo sync strategy (interim, while both run)

Until logistics migrates over, we need **one canonical inventory state**. Pick one of two patterns:

### Pattern A — chief_analytics_officer is source of truth (recommended)
- All inventory movements (commit, release, ship, receive, adjust, transfer, count, return) write to `inventory_movements` in **this** repo via API.
- nextjs-boilerplate's ecommerce/checkout/fulfillment flows call `POST /api/erp/inventory/movements` instead of writing their own `inventory_movements` table.
- nextjs-boilerplate keeps a **read-only mirror** for hot-path qty lookups, refreshed via the existing ecommerce bridge.
- **Pro:** clean — one ledger, one weighted-avg cost. **Con:** every checkout in nextjs-boilerplate becomes a cross-service call.

### Pattern B — Two ledgers + reconciliation
- Both repos keep writing to their own `inventory_movements`.
- A nightly (or 5-minute) job in chief_analytics_officer pulls nextjs-boilerplate's net movements and replays them locally.
- **Pro:** no checkout latency. **Con:** drift risk, dual weighted-avg cost calcs, more reconciliation code.

**Recommendation:** start with **Pattern A**. Checkout latency for a single HTTP call to commit qty is tolerable, and CLS's order volume doesn't justify the complexity of Pattern B. The existing ecommerce bridge (`app/api/erp/bridge/ecommerce/`) already proves the call pattern works.

---

## 5. NetSuite role

Per [[project_erp_platform]], NetSuite becomes a downstream sink, not a master:
- **From this repo → NetSuite:** journal entries (from receipts, adjustments, transfers, sales), vendor bills, payments — purely for tax/financial reporting.
- **NetSuite → this repo:** nothing in steady state. Historical item/vendor data was already imported; new masters originate here.
- **Item receipts** still post to NetSuite as the legal record of inventory cost capitalization (keeps the auditors happy), but qty-on-hand decisions are made from this repo's ledger.

This is consistent with the existing `netsuite_id`/`sync_status` columns on PO/receipt/bill tables — they're outbound markers, not bidirectional sync state.

---

## 6. Concrete next steps

Two-week scope, in order:

1. **Add qty-bucket view** in this repo — materialized view or computed function over `inventory_movements` + open `erp_so_lines` + open `po_lines`. Surface in the on-hand admin UI.
2. **Port fulfillment** — copy `lib/logistics/order-fulfillment.ts` from nextjs-boilerplate, adapt to write to `inventory_movements` here, and build a `/admin/fulfillment-queue` page.
3. **Wire ecommerce checkout to write here** — replace nextjs-boilerplate's local `inventory_movements` writes with a call to this repo's `POST /api/erp/inventory/movements` (commit on order placement, release on cancel, ship on fulfillment).
4. **Port cycle counts** — schema + admin UI + auto-adjustment on variance.
5. **Port customer returns** — schema + admin UI + reverse-movement on restock.

After those five land, this repo can be the operational source of truth for inventory while nextjs-boilerplate continues to run logistics and the storefront.

---

## 7. Open questions

- **Pricing tiers** — what's the actual tier shape at CLS? Customer-specific list overrides? Volume breaks? Contract pricing? Decide before building.
- **Assembly scope** — is CLS doing real kitting/production, or just bulk-to-bag conversion? The latter is much simpler.
- **Bins** — required now or punt? Yard piles + silos have real capacity constraints, but operationally we may be tracking those in heads + paper today.
- **Logistics port timing** — when does the trips/routes/drivers stack come over? It's the largest single migration left. Probably after workforce module ships.
