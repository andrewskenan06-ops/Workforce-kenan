-- Roadmap additions — round 2.
--
-- After a gap review against the NetSuite Lists/Transactions menus
-- (the current system of record), we found 19 modules that belong on
-- the roadmap but weren't seeded in 008. This migration adds them.
--
-- Deliberately NOT added (NetSuite bloat Cummin doesn't use):
--   - Opportunities / Leads / Prospects (not a sales-cycle business)
--   - Projects / Project Templates (transactional, not project-based)
--   - Work Calendars / Workplaces / Generic Resources
--   - Quotas / Sales Forecasts
--   - Marketing Campaigns / Promotions (CMO dash handles this)
--   - Manufacturing Routing / BOM Inquiry (assemblies module covers it)
--   - Intercompany anything (single entity)
--
-- Introduces a NEW section 'banking' — previously banking was only
-- represented by bill-payments under purchasing-ap. Banking is big
-- enough (recon, deposits, checks, CC charges, transfers) to warrant
-- its own section.

INSERT INTO roadmap_modules (tenant_id, section, slug, name, description, status, owner, admin_path, ai_status, ai_notes, scope_notes, sort_order)
SELECT t.id, s.section, s.slug, s.name, s.description, s.status, s.owner, s.admin_path, s.ai_status, s.ai_notes, s.scope_notes, s.sort_order
FROM tenants t
CROSS JOIN (VALUES
  -- ====================================================================
  -- MASTERS (additions)
  -- ====================================================================
  ('masters', 'employees', 'Employees',
   'Employee master: name, role, hire date, pay rate, department, active flag, contact info. Separate from the user/auth table — an employee may not have a login.',
   'planned', 'claude', NULL, 'planned',
   'AI extracts employee info from I-9 / W-4 / offer letter PDFs. AI flags missing onboarding docs.',
   'Feeds payroll-items, time-tracking, and labor analytics in CAO dashboards. Currently employees live only in the legacy paycheck sync.',
   160),
  ('masters', 'equipment', 'Equipment / Fixed Assets',
   'Fixed asset register for trucks, forklifts, skid steers, trailers, computers. Tracks VIN/serial, plate, acquisition cost, in-service date, depreciation method, current book value, assigned location.',
   'planned', 'claude', NULL, 'planned',
   'AI parses bill of sale / registration / invoice PDFs into an equipment record. AI suggests depreciation schedule and flags over-maintained units as replacement candidates.',
   'Single source of truth for physical assets. Truck records here link to logistics:truck-types (which captures SA/TA/FB capacity class) and to equipment_hours meter data. Also the basis for depreciation JEs and insurance renewals.',
   165),
  ('masters', 'payment-methods', 'Payment Methods',
   'Master list of payment methods (check, ACH, wire, credit card, cash, Helcim, Mercury). Each method is wired to a bank account and a GL clearing account.',
   'planned', 'claude', NULL, 'none', NULL,
   'Referenced by both bill-payments (AP) and customer-payments (AR). Needed before either of those modules can ship.',
   170),
  ('masters', 'payment-terms', 'Payment Terms',
   'Net terms master: Due on receipt, Net 15, Net 30, Net 45, 2/10 Net 30, COD. Used by vendor bills (due date calc + early pay discount) and AR invoices (customer aging).',
   'planned', 'claude', NULL, 'none', NULL,
   'Currently terms are free-text strings on vendor/customer records. Needs normalization before AP aging and early-pay discount logic can be implemented.',
   175),
  ('masters', 'tax-codes', 'Tax Codes + Rates',
   'Sales tax codes by jurisdiction (state / county / municipal). Rate + effective date. Applied to AR invoices based on ship-to address.',
   'planned', 'claude', NULL, 'planned',
   'AI geocodes ship-to and suggests applicable tax jurisdictions. AI pulls rate changes from state DOR feeds.',
   'SC sales tax is the primary case. Landscape supply to contractors has resale-certificate exemptions that need tracking.',
   180),
  ('masters', 'price-lists', 'Price Lists / Tier Pricing',
   'Customer-specific and tier-based pricing. Price level 1–5 exists on the ecommerce side (price_level_id); this module formalizes it ERP-side with effective dates and override rules.',
   'planned', 'claude', NULL, 'planned',
   'AI identifies customers stuck on the wrong tier by comparing their volume/margin to peers.',
   'Ecommerce already has price_level_id — bridge that into the ERP instead of reinventing. Tier 5 = ONLINE is the default retail.',
   185),
  ('masters', 'chart-of-accounts', 'Chart of Accounts (admin UI)',
   'Admin UI for the chart of accounts — create, rename, reparent, mark inactive. The GL engine already exists (foundation:general-ledger); this is just the management surface.',
   'planned', 'claude', NULL, 'none', NULL,
   'Currently COA is readable via API but not editable in UI. Needed before a second tenant is provisioned.',
   190),

  -- ====================================================================
  -- BANKING (new section)
  -- ====================================================================
  ('banking', 'bank-accounts', 'Bank Accounts',
   'Bank and credit card account master: account name, last-4, routing (where applicable), GL account link, opening balance, active flag.',
   'planned', 'claude', NULL, 'none', NULL,
   'Backbone for reconciliation and all cash-flow movement. South State is primary; Mercury is the ACH rail.',
   260),
  ('banking', 'bank-reconciliation', 'Bank Reconciliation',
   'Monthly bank recon: import statement, match to GL register, flag unreconciled items, lock period when clean. Reconciliation rules for auto-matching (check number, amount, memo patterns).',
   'planned', 'claude', NULL, 'planned',
   'AI parses statement PDFs/OFX and suggests matches. AI learns recurring patterns (same vendor, same amount, same day) and auto-matches after N training examples. Ties into project_document_learning.',
   'Biggest efficiency win after AP — bookkeeper spends hours on this monthly.',
   265),
  ('banking', 'deposits', 'Deposits (customer payment batching)',
   'Group customer payments (cash, checks, card batches) into a single bank deposit slip. Posts JE: Dr Bank / Cr Undeposited Funds. Matches what physically goes to the bank.',
   'planned', 'claude', NULL, 'none', NULL,
   'Prereq for clean bank reconciliation — without this, individual customer payments never match a single bank line.',
   270),
  ('banking', 'write-checks', 'Write Checks (non-AP)',
   'Direct checks not tied to a vendor bill: owner draws, petty cash reimbursement, one-off refunds, tax payments. Posts JE: Dr <expense or equity> / Cr Bank.',
   'planned', 'claude', NULL, 'none', NULL,
   'Cummin uses these for owner compensation and quarterly tax payments. Distinct from bill-payments which always settles an AP bill.',
   275),
  ('banking', 'credit-card-charges', 'Credit Card Charges (direct)',
   'Direct credit card expenses not tied to a vendor bill: fuel cards, online subscriptions, small purchases. Posts JE: Dr <expense> / Cr Credit Card liability.',
   'planned', 'claude', NULL, 'planned',
   'AI parses CC statement CSV into charges and categorizes each line (AP match vs. direct expense). Ties into project_document_learning.',
   'Fuel card transactions flow here and eventually to equipment/fuel_bills analytics.',
   280),
  ('banking', 'fund-transfers', 'Bank-to-Bank Transfers',
   'Transfer funds between bank accounts. Posts JE: Dr <to bank> / Cr <from bank>.',
   'planned', 'claude', NULL, 'none', NULL,
   'Needed for South-State-to-Mercury funding of ACH runs and for sweep accounts.',
   285),

  -- ====================================================================
  -- AR + SALES (additions)
  -- ====================================================================
  ('sales-ar', 'credit-memos', 'Credit Memos + Customer Refunds',
   'Credit against an existing invoice (full or partial). Can be applied to a future invoice or refunded as cash. Posts JE: Dr Revenue / Cr AR, plus inventory return if item came back.',
   'planned', 'claude', NULL, 'planned',
   'AI drafts the credit memo from a customer complaint email or photo of damaged goods.',
   'Needed before AR goes live — customers return product, shorts happen on delivery, pricing errors need fixing.',
   360),
  ('sales-ar', 'customer-deposits', 'Customer Deposits (prepayments)',
   'Accept customer prepayment against a future order. Posts JE: Dr Bank / Cr Customer Deposit (liability). Applied against the invoice at delivery time.',
   'planned', 'claude', NULL, 'none', NULL,
   'Common for large contractor orders and special-order materials — Cummin takes a deposit before scheduling the delivery. Separate liability account until the order ships.',
   365),

  -- ====================================================================
  -- INVENTORY (additions)
  -- ====================================================================
  ('inventory', 'inventory-transfers', 'Inventory Transfers (between locations)',
   'Move stock between yards / warehouses. Creates two inventory_movements rows (out at source, in at destination) at the source location cost. Optional in-transit holding location.',
   'planned', 'claude', NULL, 'none', NULL,
   'Cummin has multiple yards — bulk material moves between them. Without this module, on-hand-by-location is wrong whenever a truck shuttles inventory.',
   460),

  -- ====================================================================
  -- REPORTING (additions)
  -- ====================================================================
  ('reporting', 'budgets', 'Budgets + Budget vs Actual',
   'Editable budget table by account × period. Budget vs Actual report with variance and YoY comparison.',
   'planned', 'claude', NULL, 'planned',
   'AI drafts next-year budget from trailing 3-year actuals + seasonality. AI explains variances with context from GL drill-downs.',
   'CFO dashboard currently has a hardcoded 2026 budget (/cfo/budget). This module makes it editable and multi-year.',
   650),
  ('reporting', 'sales-tax-liability', 'Sales Tax Liability',
   'Report of sales tax collected by jurisdiction for a period. Drives the monthly/quarterly filing + remittance.',
   'planned', 'claude', NULL, 'planned',
   'AI pre-fills the SC DOR filing form from the report.',
   'Requires masters:tax-codes to be in place.',
   655),

  -- ====================================================================
  -- PAYROLL (additions)
  -- ====================================================================
  ('payroll', 'payroll-items', 'Payroll Items',
   'Pay type master: Regular, Overtime, Holiday, Bonus, Commission, plus deduction/benefit items (health insurance, 401k, garnishments). Each payroll item maps to a GL account.',
   'planned', 'claude', NULL, 'none', NULL,
   'Prereq for time-tracking and paycheck-gen. Also the join key for the labor dashboards in CAO (paycheck.payroll_item).',
   895)
) AS s(section, slug, name, description, status, owner, admin_path, ai_status, ai_notes, scope_notes, sort_order)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, slug) DO NOTHING;
