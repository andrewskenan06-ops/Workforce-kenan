# CMO Dashboard — Reference & Roadmap

> Chief Marketing Officer module for Cummin Landscape Supply
> Part of the Chief Analytics Officer (CAO) platform

---

## What We're Trying to Achieve

The CMO module answers one question: **Is our marketing working, and for which customers?**

Specifically:
1. How much are we spending on marketing per channel?
2. What revenue is each channel actually driving?
3. Who are our best customers and how do we get more of them?
4. Are online customers more profitable than offline?
5. Which products should we push based on margin, not just revenue?

---

## Current CMO Pages

### Daily Brief (`/cmo/daily`)
- Morning snapshot: yesterday's revenue, transactions, top product
- Alerts on margin, traffic, spend
- **Gap**: Not connected to real-time data reliably

### Marketing (`/cmo/marketing`)
- Ad spend by channel (Google, Facebook)
- Traffic from GA4
- **Gap**: No revenue attribution — we see spend but not what sales it drove

### SEO (`/cmo/seo`)
- GSC data: impressions, clicks, position by page/query
- Opportunity identification
- **Gap**: Not connected to product catalog or revenue per keyword

### Customers (`/cmo/customers`)
- Customer list with revenue, transactions, margin
- DIY vs Pro segmentation
- **Gap**: No CLV, no churn detection, no cohort analysis

### Products & Orders (`/cmo/products`)
- Top products by revenue and margin
- Order source breakdown
- **Gap**: No online vs offline split, no pricing trend

---

## Online vs Offline Sales — Detailed Analysis

### Current Data (YTD 2026)

| Channel | Revenue | Transactions | Avg Order | Gross Margin | Revenue Share |
|---------|---------|--------------|-----------|-------------|--------------|
| Online (NLWebStore) | $141,165 | 255 | $554 | 55.5% | 18.4% |
| Offline (Unknown/Phone/Counter) | $625,081 | 1,972 | $317 | 49.3% | 81.6% |

### Why This Matters

- Online customers spend **74% more per order** ($554 vs $317)
- Online margin is **6.2 points higher** (55.5% vs 49.3%)
- But only **11.5% of transactions** happen online
- Growing online by 50 transactions/month would add ~$27K/month at premium margins

### How It's Determined

The `source` field in `sales_by_item` and `sales_orders` captures:
- `NLWebStore` = online order through the website
- `null` / blank = manually entered order (phone, counter, email)

The `method_of_placing_order` field in `sales_orders` may have more granularity.

### Data Quality Problem

81% of transactions show "Unknown" source — these are orders entered manually by staff without selecting a source. This masks the true channel breakdown.

**Fix**: In NetSuite, make the `Source` field required on Sales Order entry. Options to add:
- Web / Online
- Phone
- Counter / Walk-In
- Email
- Sales Rep Visit
- Repeat / Standing Order

---

## Marketing Data Sources Connected

| Source | Data | Frequency |
|--------|------|-----------|
| Google Ads | Spend, impressions, clicks, conversions | Daily |
| Facebook Ads | Spend, impressions, reach | Daily |
| Google Analytics 4 | Sessions, users, bounce rate, conversions | Daily |
| Google Search Console | Queries, clicks, impressions, position | Daily |
| Klaviyo | Email sends, opens, clicks, revenue | Daily |
| NetSuite (shopping_cart) | Abandoned carts, items, value | Daily |
| NetSuite (sales_by_item) | Actual sales with margin | Daily |

### The Missing Link

We **cannot yet** connect ad clicks to sales orders. The chain should be:
```
Google Ad click → Website visit → NLWebStore order → NetSuite SO
```
To close this loop:
- Ensure NLWebStore passes UTM parameters into the NetSuite SO `Source` field
- Or use the NetSuite `External ID` to store the GA4 session ID

---

## Improvement Priorities

### P1 — Online vs Offline Sales Dashboard

Add a dedicated tab to the Products & Orders page or Sales page:

**Online vs Offline Comparison**
- Monthly revenue trend: online vs offline stacked bars
- Margin comparison: online vs offline by category
- Customer type: are online customers more DIY or Pro?
- Top 10 products sold online vs offline (different product mix?)
- Zone/geography: which zip codes buy online vs in-person

**SQL approach**: Filter `source = 'NLWebStore'` for online, `source IS NULL OR source != 'NLWebStore'` for offline.

### P2 — Marketing Attribution

Connect ad spend to sales by date/channel:
- Google Ads spend on day X → NLWebStore orders on day X
- Facebook spend → web traffic → online orders (lagged 1–3 days)
- Email send → open → order within 7 days
- Currently: we see spend and we see sales, but no connection between them

### P3 — Customer Cohort Analysis

For retention and LTV:
- Month-1 cohort: customers who first bought in Jan 2025 — what % came back?
- Pro customer retention: contractors should reorder every season
- DIY customer frequency: how often does a DIY customer buy?
- At-risk customers: bought >2x in 2024/2025, not yet in 2026

**Data available**: `sales_by_item` has `customer_name`, `is_individual`, `trandate` going back to 2018.

### P4 — SEO to Revenue Connection

GSC data shows what queries drive traffic. Connect to:
- Which queries result in online orders? (high-intent product keywords)
- Which products rank poorly but sell well offline? (SEO opportunity)
- Content gap: keywords with impressions but no clicks (need better pages)

### P5 — Abandoned Cart Recovery

`shopping_cart` table has abandoned cart data. Currently unused in any dashboard.
- How many carts are abandoned per week?
- What is the average cart value?
- What items are most commonly abandoned?
- Are Klaviyo recovery emails working? (connect to email click data)

---

## Key CMO Metrics — Target vs Current

| Metric | Target | Current | Status |
|--------|--------|---------|--------|
| Online Revenue % | 25%+ | 18.4% | Growing |
| Online Margin | >50% | 55.5% | On Track |
| Customer Acquisition Cost | <$25 | Unknown | Need attribution |
| Email Open Rate | >30% | Unknown | Need Klaviyo dashboard |
| Cart Abandonment Rate | <60% | Unknown | Need shopping_cart dashboard |
| New Customer % | >20% | Unknown | Need cohort query |
| Pro Customer Retention | >70% YoY | Unknown | Need retention query |
| Avg Reviews / Month | Growing | Not tracked | |

---

## Seasonal Marketing Calendar

| Period | Strategy | Products to Push |
|--------|----------|-----------------|
| Jan–Feb | Pre-season prep, Pro outreach | Bulk products, contractor pricing |
| Mar–May | Peak season — all channels | Mulch, stone, soil blends |
| Jun–Aug | Maintenance season | Topdressing, decorative stone |
| Sep–Oct | Fall prep | Overseeding mixes, fall mulch |
| Nov–Dec | Christmas trees + low season | Christmas trees, gift cards |

Marketing spend should be **front-loaded to Feb–Mar** to capture early spring customers.
