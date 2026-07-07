# NetSuite Contracts — Review & Cost Analysis

**Purpose:** Single source of truth for what Cummin Landscape Supply pays Oracle NetSuite, what features are actually used, and what the new ERP needs to replace before renewal.

**Relevance:** The new ERP's ROI target is whatever we stop paying NetSuite. This doc is the baseline.

**Last reviewed:** 2026-04-11 from signed Oracle estimates on file.

---

## Executive summary

| | |
|---|---|
| **Active contracts** | 3 (main + 2 SuitePeople add-ons). ACS Optimize expired 7/31/2025. |
| **Total 5-year committed spend** | **$382,195** through 9/20/2029 |
| **Current annual run-rate** | **~$81K/year** (post-year-1, post-ACS-expiry) |
| **Earliest contractual exit** | **9/20/2029** — main contract is non-cancellable, all fees non-refundable |
| **Primary admin** | donyal@cumminls.com |
| **Provisioned instance** | GA (Conley), English (US), USD, Net 30 Quarterly in Advance |

**Bottom line:** Cummin is locked into NetSuite through September 2029. The new ERP can't save money before then without renegotiation, but can **eliminate operational dependency** so the 2029 renewal becomes a real choice (renew / downgrade / cancel) instead of a forced extension.

---

## Contract 1 — Main NetSuite bundle

| Field | Value |
|---|---|
| **Estimate #** | 1454508 |
| **Signed** | 2024-07-31 by Justin Andrews |
| **Start date** | 2024-09-20 |
| **Term** | 60 months (ends **2029-09-20**) |
| **Total** | **$365,349.02** |
| **Billing** | Net 30, Quarterly in Advance |
| **Docusign envelope** | E80658A9-798A-499F-AA38-4D3A539788ED |

### Line items (gross, before discount)

| Item | Qty | Gross | Term | Notes |
|---|---:|---:|---:|---|
| NetSuite Manufacturing Mid-Market Cloud Service | 1 | $269,940 | 60mo | Core ERP bundle |
| General Access Users | 28 | $201,600 | 60mo | $120/user/month |
| Email Marketing Campaigns +25K | 1 | $29,940 | 60mo | 25K additional campaign emails/month |
| NetSuite OneWorld | 1 | $119,940 | 60mo | Multi-subsidiary management |
| NetSuite SuiteCommerce (B2B only) | 1 | $149,940 | 60mo | Storefront + cart |
| SuiteCommerce Secure Domain | 1 | $5,940 | 60mo | Extra HTTPS domain |
| SuitePeople US Payroll | 25 | $22,500 | 60mo | Full-service payroll, $15/employee/month |
| Sandbox Environment | 1 | $76,986 | 60mo | Dev/test replica |
| Premium Support | 1 | $15,397.20 | **12mo only** | NOT renewed years 2-5 |
| **Gross subtotal** | | **$892,183.20** | | |
| Recurring discount | | −$490,700.76 | | ~55% off gross |
| One-time discount (Y1 only) | | −$36,133.42 | | |
| **Total committed** | | **$365,349.02** | | |

### What's in the "Manufacturing Mid-Market" bundle (one $269K line)

- **ERP core:** General Ledger, Accounts Payable, Purchasing, Inventory, Order Entry, Accounts Receivable, Expense Reporting, Advanced Shipping (with UPS/FedEx)
- **CRM:** Sales Force Automation, quote + order management, Marketing Automation, Customer Service/Support
- **Productivity:** Contacts, calendar, events
- **Inventory Management** (separate line item within the bundle)
- **Grid Order Management**
- **Work Orders & Assemblies** ← relevant (Cummin does mulch blending, sand/soil mixes)
- **Demand Planning**
- **Manufacturing WIP & Routing** ← probably unused
- **Real-time Dashboards** + report snapshots
- **Customer Center + Partner Center logins**
- **5 Employee Self-Service users** included
- **30K bulk mail merges/month** + 120K campaign emails/year
- **1 Training On Demand pass**
- **100GB File Cabinet storage**
- **Max 100 full licensed users**
- **Max 200K monthly transaction lines**
- **Max 1 SuiteCloud+ license**

### Cost breakdown (annualized, after 55% discount)

| Module | Effective annual (rough) |
|---:|---:|
| Manufacturing Mid-Market (ERP + CRM + inventory + assemblies + demand planning) | ~$24,300/yr |
| 28 General Access Users | ~$18,144/yr |
| OneWorld (multi-subsidiary) | ~$10,795/yr |
| SuiteCommerce | ~$13,495/yr |
| Email Marketing +25K | ~$2,696/yr |
| Sandbox | ~$6,933/yr |
| SuitePeople US Payroll (25 employees) | ~$2,025/yr |
| SuiteCommerce Secure Domain | ~$534/yr |
| Premium Support (Y1 only) | ~$6,929 once |
| **Effective run-rate Y2-Y5** | **~$78,922/yr** |

*Numbers are rounded. The contract bundles the recurring discount across all lines; exact per-line allocation isn't stated.*

---

## Contract 2 — ACS Optimize (expired)

| Field | Value |
|---|---|
| **Estimate #** | 1454787 |
| **Signed** | 2024-07-31 |
| **Term** | 12 months |
| **Total** | **$41,599.97** |
| **Status** | **EXPIRED ~2025-07-31 — not renewed** |

| Item | Qty | Gross | Term |
|---|---:|---:|---:|
| NetSuite ACS Optimize (15 hrs/mo professional services) | 1 | $51,999.96 | 12mo |
| Discount | | −$10,399.99 | |

**What it was:** Oracle's "Advanced Customer Support Optimize" — 15 pre-paid implementation/optimization consulting hours per month. Extension rate $205/hr.

**Current status:** Year 1 only. Not a recurring cost. Don't plan for it in future budgets.

---

## Contract 3 — SuitePeople Workforce Management (WFM)

| Field | Value |
|---|---|
| **Estimate #** | 1644947 |
| **Signed** | 2025-05-22 by Justin Andrews |
| **Term** | 52 months (co-terminates roughly with main contract in early 2029) |
| **Total** | **$8,408.40** |
| **Users** | 20 |

| Item | Qty | Gross | Net |
|---|---:|---:|---:|
| SuitePeople Workforce Management | 20 | $10,400 | $7,888 |
| Premium Support | 1 | $1,040 | $520 |

**What it does:** Shift scheduling + time clock + time & attendance for 20 employees.

- Staff shift scheduling, multi-location
- Time clock (web + phone app with geotagging)
- Forecast sales → drive labor deployment
- **Wage rule engine** (overtime, holiday pay, weekend differentials)
- Phone app: scheduled shifts, shift trading, fill-ins, attestation, in-app messaging
- Scheduled vs worked labor analytics
- API access (keys only to Customer)

**Annualized:** ~$1,940/year — cheapest line item in the whole footprint. But it's a key operational dependency: dispatch, yard ops, and drivers schedule through this.

---

## Contract 4 — SuitePeople HR

| Field | Value |
|---|---|
| **Estimate #** | 1645029 |
| **Signed** | 2025-05-22 |
| **Term** | 52 months |
| **Total** | **$8,236.80** |
| **Users** | 20 |

| Item | Qty | Gross | Net |
|---|---:|---:|---:|
| SuitePeople HR | 20 | $12,480 | $7,738 |
| Premium Support | 1 | $1,248 | $499 |

**What it does:** HR system for 20 employees.

- Employee Record Management
- Time-off Management (PTO, sick, vacation accruals)
- Job Catalog + Job Management
- Onboarding / Off-boarding workflows
- Employee Recognition
- HR Workflows, Metrics, Reporting
- Employee Self-Service portal

**Annualized:** ~$1,901/year.

---

## Total committed spend

| | Term | Total |
|---|---|---:|
| Main bundle | 60mo | $365,349.02 |
| ACS Optimize | 12mo (expired) | $41,599.97 |
| SuitePeople WFM | 52mo | $8,408.40 |
| SuitePeople HR | 52mo | $8,236.80 |
| **Grand total** | | **$423,594.19** |

| Year | Effective annual spend |
|---|---:|
| Y1 (2024-09 → 2025-09) | ~$98,081 *(main + ACS front-load)* |
| **Y2 (2025-09 → 2026-09)** | **~$81,058** *(current)* |
| Y3 (2026-09 → 2027-09) | ~$81,058 |
| Y4 (2027-09 → 2028-09) | ~$81,058 |
| Y5 (2028-09 → 2029-09) | ~$81,058 |

**Through-contract total after Y1:** ~$324K more.

---

## What Cummin actually uses (from observed workflows)

Based on the ecommerce handoff doc, the sync code, and the NetSuite script library we already reviewed:

### Heavily used ✅
- **ERP core** — GL, AP, AR, inventory, POs, item receipts, vendor bills, payments
- **Inventory Management** — bulk material by yard, truck-type capacity (SA/TA/FB)
- **Work Orders & Assemblies** — mulch blends, sand mixes, infill sand repackaging
- **28 General Access Users** — Cummin staff
- **Custom fields + SuiteScripts** — AG_UE_Stops_on_SO, Twilio driver app, flatbed loading, dispatch dashboards, fuel logs, self-checkout, case management, AI order review, route optimization
- **SuitePeople Payroll** — 25 employees get paid through this
- **SuitePeople HR** — 20 employees (added May 2025)
- **SuitePeople WFM** — 20 employees, time clock + shift scheduling (added May 2025)
- **Premium Support** — year 1 only on the main contract
- **Sandbox** — donyal uses for testing SuiteScript changes
- **Saved searches** — 40+ driving Vercel sync (`customsearch_*`)
- **RESTlet** — the single transport `vercel_sync_restlet.js` (6300 lines)

### Probably unused / not-load-bearing ❌

| Module | Annual waste | Reason |
|---|---:|---|
| **SuiteCommerce (B2B)** | ~$13,495/yr + $534 domain | Cummin's live storefront is `nextjs-boilerplate` on Vercel, not NetSuite SuiteCommerce. Confirmed in ECOMMERCE_AND_NETSUITE_SYNC.md — all customer-facing checkout/cart/PDP is Vercel. The only thing NetSuite handles post-checkout is the `create_order` write. |
| **OneWorld** | ~$10,795/yr | Cummin is a single legal entity. OneWorld adds multi-subsidiary / multi-currency / 27 languages — none of which apply. |
| **Email Marketing Campaigns +25K** | ~$2,696/yr | Per the ecommerce sync code, marketing is on **Klaviyo** (`klaviyo_daily`, `klaviyo_metrics` tables) and GA4 — NetSuite's email marketing module is dormant. |
| **Manufacturing WIP & Routing** | included in ERP bundle | Cummin does not run work-in-process tracking or routing steps. Blends are build-and-ship same day. |
| **Demand Planning** | included | Not used; reorder decisions are informal / spreadsheet-driven. |
| **CRM Sales Force Automation** | included | Not used for leads/opportunities (not a long-sales-cycle business). |

**Potentially reclaimable at renewal:** ~$27K/year by dropping SuiteCommerce + OneWorld + Email Marketing alone. That's 33% of current run-rate.

### Notes on the sandbox ($15K/year effective)

The sandbox is expensive for what it is (a full instance replica). The new ERP doesn't need it because:
- Every tenant is already isolated (multi-tenant by design)
- Vercel preview deploys give us per-branch environments for free
- Migrations are reversible via `_migrations` tracking

Don't budget for a "sandbox" module in the new ERP. It's a NetSuite-specific cost that disappears on cutover.

---

## Contractual gotchas

1. **Non-cancellable.** Main contract (#1454508) and both SuitePeople add-ons (#1644947, #1645029) all have non-cancellable language. Early termination = Oracle keeps the money.

2. **No quantity reductions during term.** From Contract 3 (WFM): *"Customer cannot reduce the quantity of Cloud Services ordered during the Term."* Same pattern in Contract 4. If we get down to 15 WFM users, we're still paying for 20 until 2029.

3. **Overage billing is automatic.** Per-employee-per-month modules (Payroll, HR, WFM) auto-bill if headcount exceeds licensed qty at month end.

4. **Provisioning is sticky.** OneWorld once provisioned cannot be switched off without re-provisioning the whole tenant. Even if we stop using it, the bill continues.

5. **Data Processing Agreement** carries into the main contract by reference. If the new ERP hosts personal data that was previously in NetSuite, the DPA obligations transfer.

6. **AI features are opt-out** (Contract 4, Generative AI Features clause). Can disable at Setup → Company → AI. Worth knowing — Oracle reserves broad data-processing rights.

7. **Wage Rule Engine is "AS IS" with no liability.** From Contract 3: Oracle disclaims all wage-calculation liability. Customer is responsible for compliance. This means: if we replace SuitePeople WFM with our own time tracking, we inherit the same compliance burden — it wasn't resting on NetSuite anyway.

---

## Renewal strategy (mid-2029)

**Goal:** Enter the renewal negotiation with real leverage — the new ERP is running, observably replacing NetSuite modules, and Cummin has a credible "walk away" option.

**Timeline:**

- **Now → 2027:** Build out the new ERP modules that replace NetSuite's ERP core (PO/Receipt/Bill/Payment ✅ done, SO + Fulfillment + Invoice + Customer Payment ⏳, Inventory Ledger ✅ done, Assemblies, Reporting).
- **2027 → 2028:** Run parallel — new ERP is the source of truth, NetSuite gets mirrored writes via the RESTlet bridge. Prove data parity.
- **Early 2029:** Start renewal conversation with Oracle with evidence in hand (what's used, what isn't, parallel system working).
- **Sept 2029:** Renewal decision:
  - **Option A: Walk away entirely.** Would save ~$81K/yr. Requires: payroll replacement (Justworks/Gusto + time tracking), HR system (we build the basics), WFM (we build), saved searches ported to new ERP dashboards, RESTlet writes stopped.
  - **Option B: Downgrade.** Keep NetSuite for payroll/HR/WFM only, drop SuiteCommerce + OneWorld + Email Marketing + most user licenses. Target: ~$20-25K/yr run-rate. Requires: moving 25+ users off NetSuite, negotiating smaller bundle.
  - **Option C: Renew as-is.** Only if the new ERP isn't fully ready and cutover risk is too high. Most expensive option.

**Hard dependencies for Option A:**
- Payroll replacement (likely Justworks or Gusto — do NOT build payroll in-house, it's a compliance minefield)
- Time tracking + shift scheduling (we build)
- HR records (we build — it's just a CRUD layer on employees)
- All legacy SuiteScripts ported or replaced (driver app, loader app, fuel log, etc. — tracked in the roadmap under `logistics`)
- Saved searches replaced by ERP reports

---

## Mapping contract modules → roadmap modules

To close the NetSuite dependency we need every "heavily used" module above to have a corresponding **built** (or at least **in_progress**) roadmap module in the new ERP.

| NetSuite feature | Roadmap module | Status |
|---|---|---|
| GL / Chart of Accounts | `foundation:general-ledger` | ✅ built |
| AP (vendor bills + payments) | `purchasing-ap:vendor-bills` + `bill-payments` | ✅ built |
| AR (invoices + customer payments) | `sales-ar:ar-invoices` + `customer-payments` | ⏳ planned |
| Purchasing (POs) | `purchasing-ap:purchase-orders` | ✅ built |
| Receiving | `purchasing-ap:item-receipts` | ✅ built |
| Inventory on-hand + movements | `inventory:inventory-ledger` + `inventory-on-hand` | ✅ built / ⏳ |
| Work Orders & Assemblies | `inventory:assemblies` + `work-orders` | ⏳ planned |
| Sales Orders (multi-channel) | `sales-ar:sales-orders` | ✅ built |
| Ecommerce → ERP bridge | `sales-ar:ecommerce-so-bridge` | ✅ built |
| Delivery stops / item fulfillment | `sales-ar:delivery-stops` | ⏳ planned |
| Dispatcher dashboards + driver app | `logistics:dispatch-dashboard` + `driver-app` | ⏳ planned |
| Loader app + flatbed loading | `logistics:loader-app` | ⏳ planned |
| Fuel management | (not yet on roadmap) | ❌ missing |
| Self-checkout / POS | (not yet on roadmap) | ❌ missing |
| Case management | (not yet on roadmap) | ❌ missing |
| SuitePeople Payroll (25 employees) | `payroll:paycheck-gen` (external = Justworks/Gusto) | ⏳ planned |
| SuitePeople HR (20 employees) | (not yet on roadmap) | ❌ missing |
| SuitePeople WFM (20 employees) | `payroll:time-tracking` + `logistics:truck-shifts` | ⏳ partial |
| Employee master | `masters:employees` | ⏳ planned |
| Equipment / Fixed Assets | `masters:equipment` | ⏳ planned |
| Reporting (P&L, BS, Cash Flow, Budgets) | `reporting:*` (trial balance, P&L, balance sheet, cash flow, budgets, sales tax) | ⏳ planned |

**Gaps to add to the roadmap** (missing modules that correspond to paid-and-used NetSuite features):
1. **SuitePeople HR replacement** — employee records, onboarding, time-off, job catalog
2. **Fuel Management** — Cummin has `_fuel_log_app` and `fuel_management.js` legacy scripts
3. **Self-checkout / POS** — `self_checkout (9).js` legacy script
4. **Case Management** — `case_management.js` legacy script + `customer-service` module

Migration 013 adds these so the roadmap reflects the true NetSuite footprint.

---

## Open questions

1. **Is SuiteCommerce actually dormant?** Need to confirm: can we log into NetSuite SuiteCommerce admin and see zero traffic? If confirmed dead, it's ~$14K/yr of pure waste through 2029 we can't claw back but can drop at renewal.
2. **Are all 28 General Access Users still active?** If some have left Cummin but the license wasn't reclaimed, those could be freed up or repurposed.
3. **How many of the 25 payroll seats are filled?** Seasonal variance? If we're averaging 22 and paying for 25, no waste — but if it's 15, we're paying for 10 empty seats.
4. **Renewal date gotcha:** both SuitePeople add-ons have 52-month terms from May 2025 = September 2029. That aligns cleanly with the main contract renewal. **Good** — one conversation, not three.

---

*This document is the source of truth for NetSuite cost baseline and should be updated when any NetSuite contract changes, a new Estimate/Order Form is signed, or we discover a usage gap.*
