# Chief Analytics Officer (CAO) — Master Reference Document

> Cummin Landscape Supply | Built on Next.js + Neon PostgreSQL + NetSuite RESTlet sync
> Deployed: https://chief-analytics-officer.vercel.app
> Last updated: March 2026

---

## 1. Vision & Purpose

The CAO platform replaces ad-hoc Tableau/Excel analysis with a single, always-on intelligence system that helps the CEO/owner:

- **Protect and grow margin** — know in real time which products, channels, customers, and employees are eroding or building gross profit
- **Run the P&L proactively** — budget vs actual every month, not quarterly surprises
- **Connect all data sources** — NetSuite (ERP), Google/Facebook Ads, Google Search Console, Klaviyo (email), Samsara (fleet)
- **Make every manager accountable** — CFO, COO, CMO each have a module with their KPIs

The system is structured as three executive modules:

| Module | Owner | Primary Question |
|--------|-------|-----------------|
| CFO | CEO/Finance | Are we profitable? Where is margin leaking? |
| COO | Operations | Are deliveries and production running efficiently? |
| CMO | Marketing | Is our marketing profitable? Which customers are worth keeping? |

---

## 2. What Is Built (Current State)

### 2.1 Data Pipeline

**Source: NetSuite RESTlet** (`neon_database_sync.js`) — runs on Vercel cron daily at 6am, pulls last 7 days of changes.

| Table | Status | Rows | What It Contains |
|-------|--------|------|-----------------|
| general_ledger | Syncing (Stale) | 2.3M | Full P&L — every GL transaction since 2017 |
| sales_by_item | Syncing (Stale) | 343K | Line-item sales with margin (est_gross_profit) |
| sales_transactions | OK | 179K | Order headers — customer, date, amount |
| sales_orders | Stale (NS search bug) | 48K | Sales orders — backfilled Dec 28 to present |
| sales_order_detail | Stale | 78K | Line detail with est_gross_profit_pct |
| item_receipts | OK | 22K | Receiving — purchase cost confirmation |
| paycheck | Syncing | 144K | Payroll by employee |
| employee_time | — | — | Labor hours by employee |
| truck_data | Syncing | 1.4K | Daily truck KPIs |
| deliveries_shipped_detail | Syncing | — | Per-delivery line detail |
| delivery_tat | — | — | Turnaround time per delivery |
| production_data | — | — | Yard/plant production |
| fuel_bills | Stale | — | Fuel cost per truck |
| equipment_hours | Stale | — | Equipment meter hours |
| call_data | Stale | — | Contivio phone metrics |
| cases | — | — | NetSuite case/support tickets |
| marketing_data | Stale | — | GA4 / ad spend blended |
| google_search_console | Stale | — | GSC clicks, impressions, position |
| google_search_query | Missing | — | Search query categorization |
| engagement | Stale | — | Facebook/social engagement |
| shopping_cart | — | — | Abandoned cart data |
| marketing_actions | — | — | CRM actions |

**External marketing syncs** (separate from NS cron):
- Google Ads — `/api/sync/marketing/google-ads`
- Facebook Ads — `/api/sync/marketing/facebook`
- Google Analytics 4 — `/api/sync/marketing/ga4`
- Google Search Console — `/api/sync/marketing/gsc`
- Klaviyo email — `/api/sync/marketing/klaviyo`

### 2.2 Dashboard Pages

**CFO Module**
| Page | Route | Data Source | Status |
|------|-------|------------|--------|
| Goals | /cfo/goals | Hardcoded targets | Built |
| Executive Summary | /cfo | general_ledger, sales_by_item | Built |
| Gross Margin | /cfo/gross-margin | general_ledger, sales_by_item | Built — YoY comparison |
| Sales | /cfo/sales | sales_by_item | Built — 8 views: summary, trends, products, categories, customers, channels, fulfillment, sources |
| P&L | /cfo/pl | general_ledger | Built — account groupings, monthly waterfall |
| Labor | /cfo/labor | paycheck | Built |
| Budget vs Actual | /cfo/budget | general_ledger vs hardcoded 2026 budget | Built — 4 tabs |
| Planning | /cfo/planning | scenarios | Built |
| Guidance | /cfo/guidance | AI summaries | Built |

**COO Module**
| Page | Route | Data Source | Status |
|------|-------|------------|--------|
| Trucking | /coo/trucking | truck_data, deliveries_shipped_detail | Built |
| Fuel | /coo/fuel | fuel_bills | Built |
| Production | /coo/production | production_data | Built |

**CMO Module**
| Page | Route | Data Source | Status |
|------|-------|------------|--------|
| Daily Brief | /cmo/daily | marketing_data, sales summary | Built |
| Marketing | /cmo/marketing | marketing_data, channels | Built |
| SEO | /cmo/seo | google_search_console | Built |
| Customers | /cmo/customers | sales_by_item | Built |
| Products & Orders | /cmo/products | sales_by_item, sales_orders | Built |

**Admin**
| Page | Route | Purpose |
|------|-------|---------|
| Sync Status | /admin/sync | Real-time table health, manual sync triggers per table |

---

## 3. Online vs Offline Sales — Current State

### What We Know

Based on the `source` field in `sales_by_item`:

| Channel | Revenue YTD | Transactions | Avg Order | Margin | % of Revenue |
|---------|-------------|--------------|-----------|--------|-------------|
| Online (NLWebStore) | $141,165 | 255 | $554 | 55.5% | 18.4% |
| Offline (Unknown) | $625,081 | 1,972 | $317 | 49.3% | 81.6% |

**Key insight: Online orders are $237 higher AOV and 6+ points better margin than offline.** Every incremental online order is worth significantly more.

### The Problem

The "Offline / Unknown" bucket is a black box. It contains:
- Phone orders placed by staff
- Counter/walk-in sales
- Possibly email-to-order (manually entered)
- Orders where staff forgot to tag the source

### What Needs To Happen

1. **In NetSuite**: Ensure every sales order has a `Source` value set (enforce on SO entry). Options:
   - Web (NLWebStore)
   - Phone
   - In-Person / Counter
   - Email
   - Sales Rep
   - Repeat / Auto

2. **In the dashboard**: Build a dedicated "Online vs Offline" comparison view on the Sales page that shows:
   - Revenue split over time (monthly trend)
   - Margin by channel per category (some products likely online-only)
   - Customer overlap (are online customers different people?)
   - AOV trend by channel

3. **`method_of_placing_order` field** in `sales_orders` already captures this at the order level — we just need to surface it in the dashboard.

---

## 4. Margin Protection — Current Gaps & Fixes

### What We Have

- **Gross Margin page**: Summary, monthly, by category, by product — with YoY comparison
- **Sales page**: Margin per product, customer, category, zone
- **Budget page**: Margin % tracked monthly vs budget
- **P&L page**: Expense categories vs revenue

### What Is Missing — High Priority

#### 4.1 Margin Alert Threshold Monitoring
No automated alerts when margin drops below threshold. Need:
- Per-product margin threshold (set in budget/goals)
- Red/amber/green coding on dashboard when crossed
- Weekly email digest if any category drops >3 points

#### 4.2 Margin by Customer Segment with Trend
Currently: snapshot comparison
Need: rolling 90-day margin trend per customer type (DIY vs Pro) and per zone

#### 4.3 Cost of Goods vs Price Realization
The GL has both income and COGS by item. We can detect:
- Items where selling price dropped but COGS stayed flat (margin squeeze)
- Items where COGS rose but price wasn't passed through
- Not currently surfaced in any dashboard

#### 4.4 Delivery Cost vs Revenue by Zone
`delivery_tat` + `deliveries_shipped_detail` + `fuel_bills` can show:
- Fully loaded delivery cost per zone
- Revenue per delivery by zone
- "True margin" after delivery cost
This is the most important missing analysis for COO/CFO alignment.

#### 4.5 Pricing Page — Underutilized
The pricing page (`/cfo/pricing`) and `price-changes` API exist but aren't fully connected to the margin story. Need:
- Which items were discounted
- Discount frequency by employee
- What discount rate is "normal" vs outlier

---

## 5. Improvement Roadmap

### Tier 1 — Fix & Complete (Now)

| Item | Effort | Impact |
|------|--------|--------|
| Fix sales_orders sync (remove `custbody_payment_verification_status` from NS saved search) | 10 min | High — daily sync |
| Online vs Offline sales view on Sales page | 2–3 hrs | High — strategic insight |
| Source attribution enforcement in NetSuite | 30 min | High — data quality |
| Margin alert badges on Executive Summary | 2 hrs | High — daily management |

### Tier 2 — Add (Next 2–4 Weeks)

| Item | Effort | Impact |
|------|--------|--------|
| Delivery cost by zone (true margin) | 4–6 hrs | Very High — fleet cost allocation |
| Margin trend chart by customer type (rolling 90d) | 2 hrs | High — protect Pro margins |
| Employee sales performance vs margin (not just revenue) | 2 hrs | High — incentive alignment |
| Cost vs price realization alerts | 3 hrs | High — catch margin leaks early |
| Budget vs Actual email digest (weekly, auto) | 4 hrs | High — accountability |
| `method_of_placing_order` breakdown on Products page | 2 hrs | Medium — understand order behavior |

### Tier 3 — Build Out (1–2 Months)

| Item | Effort | Impact |
|------|--------|--------|
| Customer lifetime value (CLV) model | 1 week | Very High — prioritize who to keep |
| Price elasticity by product/category | 1 week | High — know where to raise prices |
| Predictive revenue model (next 30/60/90d) | 1 week | High — cash flow planning |
| Automated P&L bookkeeper reclassification tool | 2 weeks | High — clean GL = accurate decisions |
| SEO → Sales attribution model | 1 week | Medium — quantify marketing ROI |
| Inventory days-on-hand by item (from item_receipts) | 1 week | Medium — working capital |

---

## 6. Technical Architecture

```
NetSuite (ERP)
    |
    +-- RESTlet (neon_database_sync.js) -- daily cron 6am EST
    |       Pulls: GL, Sales, Payroll, Operations, Marketing
    |
    +-- External marketing APIs (daily cron)
            Google Ads, Facebook, GA4, GSC, Klaviyo

            |
            v
    Neon PostgreSQL (Serverless)
    22 tables, ~3M+ rows

            |
            v
    Next.js App (Vercel)
    /api/metrics/* — all data queries
    /api/sync/* — data ingestion
    /api/cron/sync — daily trigger

            |
            v
    Dashboard Pages
    CFO (9 pages) | COO (3 pages) | CMO (5 pages) | Admin (1 page)
```

### Key Technical Facts

- **ORM**: None — raw SQL via `@neondatabase/serverless` Pool + tagged template
- **Auth**: No user auth yet (internal tool)
- **Date handling**: Unified `lib/dates.ts` for period/comparison logic
- **Sync key**: Line-level tables use `line_unique_key`; header tables use `netsuite_internal_id`
- **Percentage bug**: NetSuite returns `"48.49%"` strings — sync route now strips `%` before numeric insert
- **Cron**: Vercel hobby plan allows 1 cron job → single `/api/cron/sync` fans out to all tables

---

## 7. Data Quality Issues (Known)

| Issue | Impact | Fix |
|-------|--------|-----|
| `general_ledger` and `sales_by_item` show Stale — last record date blank | GL queries work but date filter not showing in status | Fix sync-status date query — GL uses `trandate` not `last_modified` |
| `source` field is "Unknown" for 81% of sales | Channel analysis unreliable | NetSuite: enforce source on SO entry |
| P&L account groupings approximate | Expense buckets may be slightly off | Phase 2: bookkeeper reclass of 2024 & 2025 GL |
| `paycheck` has Dec 31 as latest — no 2026 entries | Labor actual vs budget broken for 2026 | Verify payroll sync is pulling 2026 dates |
| `google_search_query` shows MISSING | SEO query categorization unavailable | Cron action name fixed — needs 30d sync to backfill |

---

## 8. Business Context

**Company**: Cummin Landscape Supply
**Business model**: Landscape supply (mulch, stone, soil, plants) — retail + contractor/pro
**Revenue target**: $6.5M–$7M (2026 budget)
**EBITDA target**: $650K–$1M
**Net margin target**: 10–15%
**Gross margin target**: ~48–52%
**Customer segments**: DIY (is_individual = T) vs Pro/Contractor (is_individual = F)
**Channels**: Online (NLWebStore) — 18% of revenue, 55.5% margin; Offline — 82%, 49.3% margin
**Seasons**: Spring (Mar–May) is peak (~40% of annual revenue); Winter is slow
**Delivery**: Own truck fleet tracked via Samsara GPS

---

## 9. CMO-Specific Notes

### What Marketing Data We Have
- Google Ads spend + impressions + clicks (daily)
- Facebook Ads spend + impressions (daily)
- GA4 sessions, users, conversions (daily)
- Google Search Console: impressions, clicks, position by query (daily)
- Klaviyo: email open/click rates
- NetSuite: `marketing_data` + `shopping_cart` (abandoned carts)

### Marketing → Revenue Attribution Gap
The CMO module currently shows marketing spend but **does not connect it to actual sales revenue**. This is the biggest CMO gap:
- Google Ads click → NLWebStore order → NetSuite SO — this chain is not connected
- Need: UTM parameters or order source tag on NetSuite SOs from web

### Online Sales Opportunity
- Online orders: 55.5% margin vs 49.3% offline
- Online AOV: $554 vs $317 offline
- Only 255 online transactions YTD vs 1,972 offline
- **Growing online by 50% would add ~$70K revenue at premium margins**

### SEO Priority
- GSC data available — position, clicks, impressions by query
- Need: identify queries where we rank #4–#10 (opportunity zone) and create content
- Products with high search volume but low rank = revenue opportunity

---

## 10. CFO-Specific Notes

### P&L Accuracy Note
The P&L is built from the general_ledger (GL) which contains the raw NetSuite transactions. Known issues:
- Some accounts may be miscategorized (bookkeeper cleanup needed for 2024–2025)
- GL shows "Income" from both product sales and adjustments — need to filter
- Payroll accounts are split across multiple GL codes (6050–6100 range)

### Budget Model
The 2026 budget (`/api/metrics/budget/monthly`) is hardcoded based on:
- 2026 annual targets by expense line
- Revenue spread using 2025 seasonal percentages
- Labor from XLSX monthly totals

This will need to be connected to an editable source as the year progresses.

### Key Ratios to Watch Daily
| Metric | Target | Alert Threshold |
|--------|--------|-----------------|
| Gross Margin % | 48–52% | < 45% |
| Labor % of Revenue | < 28% | > 32% |
| Trucking % of Revenue | < 8% | > 10% |
| EBITDA Margin | 10–15% | < 8% |
| Online Revenue % | Growing | Flat or declining |
