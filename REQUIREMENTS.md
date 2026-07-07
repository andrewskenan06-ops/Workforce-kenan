# Chief Analytics Officer (CAO) — Full App Requirements
**Cummin Landscape Supply** | Last Updated: February 2026

This document defines every dashboard, metric, KPI, and feature required in the CAO app.
It is the single source of truth for what to build, why, and in what order.

**Legend:** ✅ Built & functional | 🟡 Partial / needs enhancement | 🔴 Missing — needs to be built

---

## Table of Contents
1. [App Overview & Design System](#1-app-overview--design-system)
2. [CFO Module](#2-cfo-module)
3. [COO Module](#3-coo-module)
4. [CMO Module](#4-cmo-module)
5. [Call Center Module](#5-call-center-module)
6. [AI Assistant](#6-ai-assistant)
7. [Cases / Support Tracking](#7-cases--support-tracking)
8. [WIG Dashboard](#8-wig-dashboard-wildly-important-goals)
9. [Data Infrastructure & Gaps](#9-data-infrastructure--gaps)
10. [Build Priority Roadmap](#10-build-priority-roadmap)

---

## 1. App Overview & Design System

### Brand Colors
| Name | Hex | Usage |
|------|-----|-------|
| Crisp Blue | `#0082CA` | Primary actions, headers, active nav |
| Vivid Green | `#00CE7C` | Success states, on-target metrics |
| Navy | `#023F62` | Titles, emphasis, dark backgrounds |
| Warning Amber | `#F59E0B` | Near-miss, caution states |
| Alert Red | `#EF4444` | Off-target, errors |

### Navigation Structure
```
/ (→ redirects to /cfo)
├── /cfo               CFO Module
│   ├── /cfo           Executive Summary
│   ├── /cfo/gross-margin
│   ├── /cfo/sales
│   ├── /cfo/pl
│   ├── /cfo/labor        🔴 MISSING
│   ├── /cfo/budget
│   └── /cfo/planning
├── /coo               COO Module
│   ├── /coo/trucking
│   ├── /coo/deliveries   🔴 MISSING
│   ├── /coo/fuel         🔴 MISSING
│   └── /coo/production   🔴 MISSING
├── /cmo               CMO Module
│   ├── /cmo/marketing
│   ├── /cmo/seo          🔴 MISSING
│   └── /cmo/customers    🔴 MISSING
├── /calls             Call Center    🔴 MISSING
├── /cases             Cases / Support 🔴 MISSING
├── /wig               WIG Dashboard  🔴 MISSING
└── /ai                AI Assistant  🟡 UI only, no backend
```

### Period Selector Standard
Every dashboard must support these periods via a unified selector:
- `Today`, `WTD` (Week to Date), `MTD`, `QTD`, `YTD`
- `Last 30 Days`, `Last 90 Days`, `Last 12 Months`
- `Custom` (date range picker)
- `Year Comparison` (current year vs prior year, same period)

### Company Targets (Hard-Coded in App)
| Target | Value |
|--------|-------|
| Net Income Margin | 10–15% |
| EBITDA | $650K – $1M |
| Gross Margin (product) | ≥50% |
| Labor as % of Revenue | TBD (set in Budget module) |
| Delivery TAT | TBD (set as parameter) |
| Dump Truck Time On Site | 45 min target |
| Flatbed Time On Site | TBD (set as parameter) |
| Missed Calls Rate | <X% (set as parameter) |
| Pro Calls Per Week | TBD (set as parameter) |

### Shared Component Requirements
- **MetricCard** — value, label, change %, trend arrow, target indicator ✅ Exists (`components/ui/MetricCard.tsx`)
- **DataTable** — sortable, filterable, exportable ✅ Exists (`components/ui/DataTableAdvanced.tsx`)
- **LineChart / BarChart** — Recharts wrapper ✅ Exists (`components/charts/Charts.tsx`)
- **ProgressBar** — value vs target with % complete ✅ Exists (`components/charts/Charts.tsx`)
- **PeriodSelector** — unified period picker — ensure consistent across all pages
- **YoY Comparison** — side-by-side current vs prior year columns ✅ Exists (`components/charts/ComparisonCharts.tsx`)

---

## 2. CFO Module

### 2A. Executive Summary ✅ Built
**Route:** `/cfo`
**Purpose:** Single-screen financial health snapshot. First thing seen every morning.

**Required Metrics:**
- Total Revenue (product + delivery split) + YoY %
- Gross Profit + Gross Margin % + YoY change
- Net Income + Net Margin % + YoY change (target: 10–15%)
- Labor Cost + Labor as % of Revenue
- EBITDA + progress bar toward $650K–$1M target
- Full P&L waterfall: Revenue → COGS → Gross Profit → OpEx → Operating Income → Net Income

**Data Sources:** `general_ledger` table (account_type groupings), `paycheck` + `employee_time` (labor)
**Existing API:** `GET /api/metrics/summary?period=ytd`
**Status:** Functional. Enhancement: Add labor cost line once labor dashboard is fixed.

---

### 2B. Gross Margin Dashboard ✅ Built
**Route:** `/cfo/gross-margin`
**Purpose:** Understand margin by product class and over time. Identify margin compression.

**Required Metrics:**
- Gross Margin % by period (trend line)
- Gross Margin % by Item Class (Sand & Gravel, Stone, Mulch, Soils, etc.)
- Gross Margin % by product (top 20 by revenue)
- **Shipping margin breakdown** — gross profit on delivery fees separately from product margin
- Target vs actual margin by class
- Margin by channel (online vs offline)

**Data Sources:** `sales_by_item` (amount, est_extended_cost, est_gross_profit), `general_ledger`
**Existing API:** `GET /api/metrics/gross-margin`
**Existing Component:** `components/modules/GrossMarginDashboard.tsx`
**Status:** Functional. Enhancement needed: shipping margin split, channel margin split.

---

### 2C. Sales Analytics ✅ Built (10 views)
**Route:** `/cfo/sales`
**Purpose:** Deep-dive sales analysis by any dimension.

**Current Views:** Summary, Trends, Products, Categories, Customers, Channels, Fulfillment, Sources, Employees, Zones

**New Requirements from Tableau:**
- **Orders by Method** — breakdown by phone / web / in-store (`method_of_placing_order` field — not yet surfaced in API)
- **Pro vs DIY Split** — `is_individual = true` = DIY consumer, `false` = Pro landscaper (not yet differentiated)
- **Saturday Sales** — revenue and order count on Saturdays vs other days (DATEPART weekday filter)
- **Virtual Sales** — online-only order view segmented by source = Web
- **Comp Sales** — current period vs same period last year, side-by-side
- **Order Revenue All** — all-in revenue including delivery charges in trends

**Data Sources:** `sales_by_item`, `sales_transactions`
**Existing API:** `GET /api/metrics/sales?view=<view>&period=<period>&compareYear=<year>`
**Existing Component:** `components/SalesDashboard.tsx` (29KB)
**Status:** Functional. Enhancement: add Pro/DIY filter, order method view, Saturday segment.

---

### 2D. P&L Detail ✅ Built
**Route:** `/cfo/pl`
**Purpose:** Full income statement by period. Used for month-end review.

**Required Metrics:**
- Revenue (product + delivery)
- COGS
- Gross Profit + Gross Margin %
- Operating Expenses (by account type: Expense, OtherExpense, OtherIncome)
- Operating Income
- Net Income + Net Margin %
- Month-by-month view (trend table)

**Data Sources:** `general_ledger` (account, account_type, amount, posting_period)
**Existing API:** `GET /api/metrics/pnl`
**Existing Component:** `components/modules/PnLDashboardV4.tsx`
**Status:** Functional. Multiple legacy versions exist — PnLDashboard.tsx, V3, V4 — use V4 only.

---

### 2E. Budget vs Actual ✅ Built
**Route:** `/cfo/budget`
**Purpose:** Track actual spend vs budgeted targets by category.

**Required Metrics:**
- Budget by account/category (input via CRUD form)
- Actual spend from general_ledger
- Variance ($ and %)
- Prior Year vs Target comparison
- YTD progress bars per category

**Data Sources:** `general_ledger` (actuals), `budget_targets` table (budget inputs via API)
**Existing API:** `GET/POST/PUT/DELETE /api/metrics/budgets`, `GET/POST /api/budget/targets`
**Existing Component:** `components/modules/BudgetPro.tsx`
**Status:** Functional.

---

### 2F. Labor Cost Dashboard 🔴 MISSING
**Route:** `/cfo/labor`
**Priority:** P1 — business-critical
**Purpose:** Understand total labor cost, hours worked, overtime, and labor as a percentage of revenue.

**Required Metrics:**
| Metric | Source | Notes |
|--------|--------|-------|
| Total Labor Cost (period) | `paycheck.amount` | Sum by check_date |
| Labor as % of Revenue | paycheck / general_ledger | Key KPI vs revenue |
| Gross Wages vs Employer Taxes | `paycheck.payroll_item_type` | Separate gross wages from taxes/benefits |
| Hours Worked by Employee | `employee_time.duration_hours` | By work_date |
| Hours by Payroll Item | `paycheck.payroll_item` | Regular, OT, holiday breakdown |
| Overtime Rate | employee_time | Hours > 40/week = OT |
| Labor Cost Trend (monthly) | paycheck | 12-month trend line |
| Top 10 Employees by Cost | paycheck | Sorted by total amount |
| Labor Cost by Department | paycheck.payroll_item_type | If department data available |

**Data Sources:**
- `paycheck` table: `employee`, `check_date`, `payroll_item`, `payroll_item_type`, `amount`, `hours`, `period_start_date`, `period_ending_date`
- `employee_time` table: `employee`, `work_date`, `duration_hours`, `payroll_item`, `primary_earning_amount`

**Required API:** `GET /api/metrics/labor?period=ytd`
**Required Component:** New `components/modules/LaborDashboard.tsx`

**⚠️ Blocker:** `paycheck` sync is currently broken — the NetSuite RESTlet uses `lastmodifieddate` filter which is invalid for paycheck records. This must be fixed before labor data is current.

---

### 2G. Common Units Sold 🟡 New Requirement
**Route:** Add as a view to `/cfo/sales` or standalone `/cfo/units`
**Priority:** P2
**Purpose:** Track sales in standardized units (tons, yards, bags) rather than dollars. Critical for operations planning.

**Required Metrics:**
- Total units sold by item class (in Common Unit of Measure)
- Units by product (top 20)
- % Screened Dirt of total dirt production
- Base-unit to sale-unit conversion tracking
- Units trend by month

**Data Sources:** `sales_by_item` (quantity_uom, common_uom, base_unit_to_sale_unit)
**Status:** Data exists. Needs API view and UI.

---

### 2H. Sales Order Analytics 🟡 New Requirement
**Route:** `/cfo/orders` or tab within `/cfo/sales`
**Priority:** P2
**Purpose:** Track open/pending orders vs invoiced sales. Understand backlog and lead times.

**Required Metrics:**
- Orders vs invoices (sales_order_master vs sales_by_item comparison)
- Pro Lead Time — days from order creation to delivery (Tableau: "Pro Lead Times")
- Lead time trend vs target
- Orders by method of placing (phone, web, in-store)
- Open order backlog by item class

**Data Sources:** `sales_order_master`, `sales_order_detail`, `delivery_tat`
**Status:** Tables exist and sync. Needs API and UI.

---

## 3. COO Module

### 3A. Trucking / Fleet Performance 🟡 Built — needs enhancement
**Route:** `/coo/trucking`
**Purpose:** Monitor truck efficiency, delivery performance, and fleet productivity.

**Currently Built:**
- Product value delivered by truck
- Miles driven, engine hours, drive time, time on site
- Logistics P&L (revenue vs cost per truck)

**New Requirements from Tableau:**
| Feature | Tableau Sheet | Priority |
|---------|--------------|----------|
| Dump Truck Time On Site vs target (45 min) | "Dump Truck Time On Site Progress" | P1 |
| Flatbed Time On Site vs target | "Flatbed Time On Site Progress" | P1 |
| Average Weekly Start Time vs target | "Average Weekly Start Time" | P2 |
| Earliest Start Time (decimal hours) | "Earliest Start Time" | P2 |
| Delivery Stops per day/week | "Delivery Stops" | P2 |
| Mileage trend by truck | "Mileage" | P2 |
| Trip History from Samsara | "in (Trip History Samsara)" | P2 |
| Load #, TSV, Pallet Count per trip | Allorderslogisticsshipped CSV | P2 |
| Distance from Fulfillment per stop | CSV: "Distance from Fulfilment(Miles)" | P2 |

**Data Sources:**
- `truck_data` (truck_number, delivery_date, engine_start_time, first_out, end_of_day, miles_driven, engine_hours, drive_time, time_on_site)
- Samsara sync: `app/api/sync/samsara/`
- CSV: AllorderslogisticsshippedResults (Stop#, Load#, TSV Per Unit, total TSV, Stacking Class, Pallet Count, Time From Fulfillment, Distance, Load Time, Unload Time, Total Distance, Drive to Time, Total Trip Time)

**Existing API:** `GET /api/metrics/trucking`
**Existing Component:** `components/modules/TruckingDashboard.tsx`

---

### 3B. Deliveries Dashboard 🔴 MISSING
**Route:** `/coo/deliveries`
**Priority:** P1
**Purpose:** Operations delivery performance — count, speed, accuracy by zone.

**Required Metrics:**
| Metric | Source | Tableau Sheet |
|--------|--------|--------------|
| Delivery count by zone | `deliveries_shipped_detail` | "Delivery Count by Zone" |
| Deliveries vs target (weekly progress) | `delivery_tat` + target param | "Deliveries vs Target" |
| Pro deliveries count (weekly) | `delivery_tat` where is_individual=false | "Pro Deliveries Weekly" |
| Pro delivery progress % | vs target | "Pro Delivery Progress" |
| Delivery TAT — order to delivery days | `delivery_tat.tat` | "Delivery Tat" |
| TAT trend over time | `delivery_tat` | — |
| Revenue by delivery zone | `deliveries_shipped_detail` | "Revenue by Zone" |
| Revenue by city | `deliveries_shipped_detail.shipping_city` | "Revenue by City" |
| Properties by zone (unique addresses) | `deliveries_shipped_detail` | "Properties By Zone" |
| QTY delivered (standard units) | `deliveries_shipped_detail.common_uom` | "QTY Delivered Standard Units" |

**Data Sources:**
- `delivery_tat` (netsuite_internal_id, tat, shipped_date, order_date, truck, delivery_date, zone_location, shipping_city, shipping_zip)
- `deliveries_shipped_detail` (document_number, delivery_date, truck, item, quantity, zone_location, shipping_city, shipping_zip, common_uom)

**Required API:** `GET /api/metrics/deliveries?period=&groupBy=zone|city|truck|week`
**Required Component:** New `components/modules/DeliveriesDashboard.tsx`

---

### 3C. Fuel Tracking 🔴 MISSING
**Route:** `/coo/fuel`
**Priority:** P2
**Purpose:** Monitor fuel costs and consumption efficiency.

**Required Metrics:**
| Metric | Source |
|--------|--------|
| Total fuel spend by period | `fuel_bills.amount` |
| Gallons purchased | `fuel_bills.gallons_delivered` |
| Cost per gallon trend | amount / gallons_delivered |
| Fuel spend by vendor | `fuel_bills.vendor_name` |
| Fuel spend by load number | `fuel_bills.load_number` |
| Monthly fuel cost trend | fuel_bills by trandate |
| Cost per mile (fuel / Samsara miles) | fuel_bills + truck_data join |
| YTD vs prior year fuel cost | — |

**Data Sources:** `fuel_bills` (vendor_name, trandate, item, quantity_billed, gallons_delivered, amount, load_number, ticket_number)
**Required API:** `GET /api/metrics/fuel?period=`
**Required Component:** New `components/modules/FuelDashboard.tsx`

---

### 3D. Production Metrics 🔴 MISSING
**Route:** `/coo/production`
**Priority:** P2
**Purpose:** Track dirt/material production output for the Dirt Division.

**Required Metrics:**
| Metric | Source | Tableau Sheet |
|--------|--------|--------------|
| Daily production by item | `production_data` | "DIrt Sales" |
| Total production by item class | `production_data.item_class` | "All DIrt Sales" |
| Output by employee (created_by) | `production_data` | — |
| Super Sack Bags produced | `production_data` where item contains "SuperSack" | "Super sack Bags Production" |
| % Screened Dirt (configurable parameter) | `production_data` | "% of Screened Dirt" |
| Production vs sales (units made vs units sold) | production_data + sales_by_item | — |
| Monthly production trend | `production_data` by trandate | — |

**Data Sources:** `production_data` (item, quantity, created_by, trandate, document_number, item_class)
**Required API:** `GET /api/metrics/production?period=`
**Required Component:** New `components/modules/ProductionDashboard.tsx`

---

## 4. CMO Module

### 4A. Marketing ROI ✅ Built
**Route:** `/cmo/marketing`
**Purpose:** Measure return on advertising spend across all paid channels.

**Currently Built:**
- Ad Spend, ROAS, CPA by channel (Google Ads, Facebook Ads, GA4)
- Marketing Funnel (Impressions → Clicks → Sessions → Orders)
- Spend vs Revenue trend chart
- Top search queries (GSC)
- Traffic sources (GA4)
- AI-generated insights

**New Requirements from Tableau:**
- **Marketing Actions progress** — weekly/monthly marketing task completion vs targets (Tableau: "Marketing Actions Progress")
- Marketing action status breakdown (in progress, completed, overdue)

**Data Sources:** `marketing_data`, `google_search_console`, `marketing_actions`
**Existing API:** `GET /api/metrics/marketing`, `GET /api/metrics/marketing/channels`
**Existing Component:** Full marketing dashboard in `/app/(dashboard)/cmo/marketing/`

---

### 4B. SEO Intelligence 🔴 MISSING
**Route:** `/cmo/seo`
**Priority:** P2
**Purpose:** Track organic search performance and identify keyword opportunities.

**Required Metrics:**
| Metric | Source |
|--------|--------|
| Top 50 keywords by clicks | `google_search_console.query` |
| Impressions, CTR, avg position per keyword | `google_search_console` |
| Page-level performance (landing_page) | `google_search_console.landing_page` |
| Device breakdown (mobile/desktop/tablet) | `google_search_console.device` |
| Country breakdown | `google_search_console.country` |
| Query category groupings | `google_search_query.query_category` |
| Keyword opportunities (high impression, low CTR) | derived: impressions > X and CTR < 2% |
| Branded vs non-branded query split | derived from query text |
| Week-over-week click trend | google_search_console by report_date |

**Data Sources:** `google_search_console` (report_date, query, clicks, impressions, ctr, position, landing_page, device, country), `google_search_query` (query_category, query_text, product_category)
**Existing API:** `GET /api/seo/snapshot`, `GET /api/seo/opportunities`
**Required Component:** New `components/modules/SEODashboard.tsx`

---

### 4C. Customer Analytics 🔴 MISSING — highest complexity
**Route:** `/cmo/customers`
**Priority:** P1
**Purpose:** Understand who your customers are, how often they come back, and how much they're worth.

This is a multi-tab dashboard:

#### Tab 1: Customer Retention
**Tableau sheets:** "Customer Retention", "Customer Retention by Month", "Customer Retention (2)"
| Metric | Formula / Source |
|--------|-----------------|
| Monthly retention rate | Customers who bought in month N who also bought in month N+1 / customers in month N |
| Cohort retention table | % of cohort still purchasing at month 1, 2, 3, 6, 12 |
| Monthly return rate % | Returning customers / total customers per month |
| Cohort size by first purchase month | `date_of_first_sale` grouped by month |

**SQL approach:** Use `date_of_first_sale` as cohort month, then count active customers at each offset month.
**Data Source:** `sales_by_item` (customer_name, trandate, date_of_first_sale)

#### Tab 2: Customer Lifetime Value
**Tableau sheets:** "Customer Life TIme", "Customer Life TIme (2)"
| Metric | Formula / Source |
|--------|-----------------|
| Customer lifespan (months) | DATEDIFF(month, date_of_first_sale, date_of_last_sale) |
| Avg CLV by segment (Pro vs DIY) | Total revenue / customer count by is_individual |
| CLV by cohort year | Customers grouped by year of first purchase |
| New customer first-year revenue | Revenue earned in same year as first purchase |
| Average revenue per new customer | `sales_by_item` filtered to first-year customers |

**Data Source:** `sales_by_item` (customer_name, amount, date_of_first_sale, date_of_last_sale, is_individual, customer_created_date)

#### Tab 3: New Customers
**Tableau sheets:** "New Customers per Week", "Customers"
| Metric | Source |
|--------|--------|
| New customers per week | First purchase in period (date_of_first_sale = trandate) |
| New customer trend (monthly) | Count of first-time buyers by month |
| New vs returning split | is_individual + first purchase date logic |
| New customer revenue vs returning | Revenue segmented by new/returning flag |
| New customer acquisition by source | `how_did_you_find_us` field (not yet in API) |

#### Tab 4: Top Customers & Pareto
**Tableau sheets:** "Top Customers", "Paretos Law", "Pareto Running Sum"
| Metric | Source |
|--------|--------|
| Top 50 customers by revenue | `sales_by_item` grouped by customer_name |
| Revenue per customer, transaction count, AOV | — |
| Pareto chart (80/20 rule) | Running sum % of revenue by customer |
| Concentration risk | Top 10 customers as % of total revenue |

#### Tab 5: Pro vs DIY Segmentation
**Tableau sheets:** "Orders Pro/Diy", "Pro Sales", "Pro Online Sales", "Pro Orders"
| Metric | Source |
|--------|--------|
| Revenue split: Pro vs Consumer | `sales_by_item.is_individual` |
| Transaction count: Pro vs Consumer | — |
| Online vs Offline by segment | source + is_individual combined |
| Pro customer order frequency | avg transactions per customer where is_individual=false |
| DIY average basket size | avg amount where is_individual=true |
| Pro online sales trend | web source + is_individual=false |

#### Tab 6: E-Commerce vs Physical
**Tableau sheets:** "E Commerce Sales", "Online Items", "Online Sales"
| Metric | Source |
|--------|--------|
| Online vs in-store revenue split | `sales_by_item.source` |
| Online AOV vs offline AOV | — |
| Online item class breakdown | item_class filtered to source=web |
| Online customer count vs offline | customer_name distinct by source |
| Online order trend (monthly) | web source by trandate |

#### Tab 7: Customer Engagements
**Tableau sheets:** "Customer Engagements", "Customer Engagements Progress"
| Metric | Source |
|--------|--------|
| Engagements logged per week | `engagement` table by engagement_date |
| Engagement type breakdown | `engagement.engagement_type` |
| Progress vs monthly target | count vs configurable parameter |
| Engagements by outcome | `engagement.outcome` |
| Engagements by user | `engagement.user_field` |

**Data Sources:** `engagement` (engagement_date, engagement_type, outcome, customer_lead, user_field, status)

#### Tab 8: Shopping Cart / Abandonment
**Tableau:** (Planned — sync currently broken)
| Metric | Source |
|--------|--------|
| Abandoned cart count | `shopping_cart` |
| Abandoned cart value (subtotal) | `shopping_cart.subtotal` |
| Days since cart was last updated | `shopping_cart.days_old` |
| Items in cart by class | `shopping_cart.items_in_cart` |
| Last abandoned cart email date | `shopping_cart.last_abandoned_cart_email_date` |

**⚠️ Blocker:** `shopping_cart` sync broken — `lastmodified` filter invalid in NetSuite RESTlet. Fix before building this tab.

**Data Sources:** `sales_by_item`, `sales_transactions`, `engagement`, `shopping_cart`
**Required API:** `GET /api/metrics/customers?view=retention|clv|new|pareto|segmentation|ecommerce|engagements|carts&period=`
**Required Component:** New `components/modules/CustomerDashboard.tsx` (multi-tab)

---

## 5. Call Center Module

### 5A. Call Center Dashboard 🔴 MISSING
**Route:** `/calls`
**Priority:** P2
**Purpose:** Monitor call center performance — incoming, missed, made, and conversion.

**Tableau Sheets:** "Calls Made", "Cases Detail", "Incoming Calls", "Incomng/Missed Calls", "Missed Calls", "Missed Calls Progress"

**Required Metrics:**
| Metric | Formula / Source | Tableau Sheet |
|--------|-----------------|--------------|
| Total incoming calls | `call_data` where call_direction = 'inbound' | "Incoming Calls" |
| Missed calls count | `call_data` where contact_result = 'Missed' | "Missed Calls" |
| Missed call rate % | missed / total incoming | — |
| Missed calls vs weekly threshold | rate vs configurable target | "Missed Calls Progress" |
| Calls made (outbound) | `call_data` where call_direction = 'outbound' | "Calls Made" |
| Pro calls per week | outbound calls where contact = pro customer | — |
| Pro calls vs weekly target | count vs parameter | — |
| Call duration average (minutes) | `call_data.duration_minutes` | — |
| Calls by queue | `call_data.queue` | — |
| Calls by disposition | `call_data.disposition` | — |
| Call trend (weekly) | call_data by phone_call_date | — |

**Configurable Parameters:**
- Missed Calls Threshold (weekly) — currently in Tableau as Parameter 13
- Pro Calls Per Week target — currently in Tableau as Parameter 16

**Data Sources:** `call_data` (call_direction, contact_result, disposition, duration_minutes, phone_call_date, queue, organizer, company, employee_name)
**Required API:** `GET /api/metrics/calls?period=&groupBy=week|day|rep|queue`
**Required Component:** New `components/modules/CallCenterDashboard.tsx`

---

## 6. AI Assistant

### 6A. Natural Language Query 🟡 UI exists — backend missing
**Route:** `/ai`
**Priority:** P3
**Purpose:** Query any business metric using plain English without knowing SQL.

**Currently Built:** Chat UI with example queries (placeholder — no endpoint)

**Required Backend:**
- **Endpoint:** `POST /api/ai/query`
- **Input:** `{ "question": "What was my best-selling product last month?" }`
- **Process:**
  1. Include full database schema (21 tables, all column names) in system prompt
  2. AI model (Claude Sonnet) generates SQL query
  3. Execute query against Neon PostgreSQL
  4. Return structured result + natural language summary + suggested chart type
- **Output:** `{ "answer": "...", "data": [...], "sql": "...", "chartType": "bar|line|table" }`

**Database schema to include:** All 21 tables from sync route — general_ledger, sales_by_item, sales_transactions, paycheck, employee_time, truck_data, delivery_tat, deliveries_shipped_detail, fuel_bills, production_data, marketing_data, google_search_console, call_data, cases, engagement, marketing_actions, shopping_cart, sales_order_master, google_search_query, item_receipts

**Example queries to support:**
- "What was revenue last week vs the same week last year?"
- "Show me gross margin by product class for this month"
- "Which customers haven't ordered in 90 days?"
- "What's my busiest delivery day of the week?"
- "How many new customers did we get this month?"

**Required Component:** Update `/app/(dashboard)/ai/page.tsx` with real API call

---

## 7. Cases / Support Tracking

### 7A. Cases Dashboard 🔴 MISSING
**Route:** `/cases`
**Priority:** P2
**Purpose:** Track customer support cases, resolution time, and team assignment.

**Tableau Sheets:** "Cases Detail", "Cases Last 30 Days", "Cases Last Week", "Cases Weekly Trend"

**Required Metrics:**
| Metric | Source |
|--------|--------|
| Open cases count | `cases` where status ≠ 'Closed' |
| Cases opened this week / last 30 days | `cases.incident_date` |
| Cases by status | `cases.status` (open, pending, closed) |
| Cases by category / type | `cases.case_type` |
| Cases by assigned-to | `cases.assigned_to` |
| Cases by priority | `cases.priority` |
| Cases by origin (phone, email, web) | `cases.origin` |
| Avg resolution time | expected_resolve_date - incident_date |
| Weekly case trend | incident_date grouped by week |
| Cases by help desk flag | `cases.help_desk` |
| Cases linked to truck issues | `cases.truck_number` |

**Data Sources:** `cases` (case_number, incident_date, subject, case_type, company, assigned_to, origin, stage, status, priority, expected_resolve_date, help_desk, truck_number)
**Required API:** `GET /api/metrics/cases?period=&status=open|all`
**Required Component:** New `components/modules/CasesDashboard.tsx`

---

## 8. WIG Dashboard (Wildly Important Goals)

### 8A. WIG / Company Scorecard 🔴 MISSING
**Route:** `/wig`
**Priority:** P1
**Purpose:** The company operating scorecard — weekly targets, progress, and accountability metrics for leadership team.

**Tableau Sheets:** "Weekly Wig", "MTD WIG", "YTD Wig", "Year Wig", "Weekly Wig (2)", "Wig Pro YTDM"

**Required Metrics:**
| Metric | Source | Tableau Sheet |
|--------|--------|--------------|
| Weekly revenue vs target | `sales_by_item` + budget target | "Weekly Wig" |
| MTD revenue vs target | — | "MTD WIG" |
| YTD revenue vs target | — | "YTD Wig" |
| 5x growth target progress | revenue vs 5x prior year | "Target 5x" |
| Comp sales (current vs prior year same period) | — | "Comp Sales" |
| Transaction count vs target | COUNTD(document_number) vs target | "Transaction Count" |
| Order revenue (all channels) | total all sources | "Order Revenue All" |
| Retail transactions | in-store transactions | "Retail Transactions" |
| Saturday sales | DATEPART(weekday) = Saturday | "Saturday Sales" |
| New customers per week | first-time buyers | "New Customers per Week" |
| Pro deliveries progress | vs target | "Pro Delivery Progress" |
| Missed calls rate progress | vs threshold | "Missed Calls Progress" |
| Customer engagements progress | vs monthly target | "Customer Engagements Progress" |
| Marketing actions progress | task completion % | "Marketing Actions Progress" |

**Design Pattern:** Progress bars and traffic-light indicators (green/amber/red) for each WIG metric. One row per WIG with: metric name, actual, target, % to goal, trend arrow, and status color.

**Configurable Targets:** Each WIG target should be settable (stored in database or .env) — not hard-coded. Reference Budget module pattern for CRUD.

**Data Sources:** All tables + budget_targets
**Required API:** `GET /api/metrics/wig?period=week|mtd|ytd`
**Required Component:** New `components/modules/WIGDashboard.tsx`

---

## 9. Data Infrastructure & Gaps

### 9A. Broken Syncs — Fix Required
| Table | Error | Root Cause | Fix |
|-------|-------|-----------|-----|
| `paycheck` | `lastmodifieddate` filter invalid | Wrong field name for Paycheck record type in NetSuite | Change filter to `trandate` or use `check_date` range instead |
| `shopping_cart` | `lastmodified` filter invalid | Wrong field name for Customer record type | Use `lastmodifieddate` or remove filter and use `last_cart_sync` |

**Location of fix:** `app/api/sync/route.ts` → NetSuite RESTlet script (server-side in NetSuite, not in this codebase)

### 9B. Missing API Fields — Need to Surface
| Field | Table | Why Needed |
|-------|-------|-----------|
| `how_did_you_find_us` | `sales_by_item` | Attribution — where do new customers come from |
| `method_of_placing_order` | `sales_by_item`, `sales_transactions` | Phone vs web vs in-store breakdown |
| `is_individual` | `sales_by_item` | Pro vs Consumer segmentation |
| `customer_created_date` | `sales_by_item` | New vs returning classification |

**Fix location:** Add these as new views or filters in `app/api/metrics/sales/route.ts`

### 9C. Data Quality Issues
| Issue | Impact | Recommended Fix |
|-------|--------|----------------|
| Zone = "Unknown" for 30% of transactions | Geographic analysis unreliable | Ensure zone_location is assigned at time of order in NetSuite |
| Gross margin showing impossible negatives in some records | Margin % unreliable | Audit `est_extended_cost` column — some records have unrealistic cost values. Add sanity check: if cost > 10x revenue, exclude from margin calculation |
| `paycheck` data stale (sync broken) | Labor cost dashboard can't be built | Fix sync first (Section 9A) |
| `shopping_cart` data stale | Cart abandonment analysis unavailable | Fix sync first (Section 9A) |

### 9D. Tables Currently Unused (No Dashboard Yet)
| Table | Data Available | Dashboard Needed |
|-------|---------------|-----------------|
| `item_receipts` | ✅ Syncing | Purchasing / inventory receiving |
| `sales_order_detail` | ✅ Syncing | Sales Order Analytics (Section 2H) |
| `sales_order_master` | ✅ Syncing | Sales Order Analytics (Section 2H) |
| `equipment_hours` | ✅ Syncing | Equipment utilization (future) |
| `engagement` | ✅ Syncing | Customer Engagements tab (Section 4C Tab 7) |
| `cases` | ✅ Syncing | Cases Dashboard (Section 7) |
| `marketing_actions` | ✅ Syncing | Marketing Actions (Section 4A enhancement) |
| `google_search_query` | ✅ Syncing | SEO query categories (Section 4B) |

---

## 10. Build Priority Roadmap

### Priority 1 — Build First (Business Critical, Data Exists)
| # | Feature | Route | Blocker |
|---|---------|-------|---------|
| 1 | Fix paycheck sync | — | Needs NetSuite RESTlet fix |
| 2 | Fix shopping_cart sync | — | Needs NetSuite RESTlet fix |
| 3 | **Labor Cost Dashboard** | `/cfo/labor` | Needs paycheck sync fix first |
| 4 | **Deliveries Dashboard** | `/coo/deliveries` | No blocker — data ready |
| 5 | **Customer Analytics** | `/cmo/customers` | No blocker — data ready |
| 6 | **WIG Scorecard** | `/wig` | No blocker — aggregates existing data |

### Priority 2 — Build Second
| # | Feature | Route | Notes |
|---|---------|-------|-------|
| 7 | SEO Intelligence | `/cmo/seo` | API endpoints partially exist |
| 8 | Fuel Tracking | `/coo/fuel` | Data fully synced |
| 9 | Production Metrics | `/coo/production` | Data fully synced |
| 10 | Cases Dashboard | `/cases` | Data fully synced |
| 11 | Call Center Dashboard | `/calls` | Data fully synced |
| 12 | Sales: Pro/DIY + Order Method views | `/cfo/sales` enhancements | Add fields to existing API |

### Priority 3 — Build Third
| # | Feature | Route | Notes |
|---|---------|-------|-------|
| 13 | AI Natural Language Query | `/ai` | Needs Claude API integration |
| 14 | Common Units Sold | `/cfo/units` | Nice to have, data exists |
| 15 | Sales Order Analytics | `/cfo/orders` | sales_order tables ready |
| 16 | Trucking enhancements | `/coo/trucking` | Time-on-site progress bars |
| 17 | Saturday Sales segment | `/cfo/sales` | Date filter addition |

---

*This requirements document is a living spec. Update it as features are built (change 🔴 to ✅) and as new business needs emerge.*
*Data source: NetSuite via RESTlet sync to Neon PostgreSQL + Samsara + Google/Meta marketing APIs.*
*Next review: Post-spring season (May 2026).*
