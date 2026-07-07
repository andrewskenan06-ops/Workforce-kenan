-- Roadmap additions — round 3.
--
-- Driven by review of Cummin's signed NetSuite contracts
-- (see docs/NETSUITE_CONTRACTS.md). The review surfaced paid-and-used
-- NetSuite modules that weren't yet tracked on the roadmap.
--
-- Adds 11 new modules covering SuitePeople HR + fleet/fuel/POS/cases,
-- plus updates existing payroll modules to reflect Cummin's actual
-- seat counts (25 payroll, 20 HR, 20 WFM).
--
-- Every module added here has an observed dependency in Cummin's
-- current operation — legacy SuiteScripts we already reviewed or
-- SuitePeople add-ons they actively pay for. None of these are
-- aspirational.

-- ============================================================================
-- 1. Add new 'hr' section modules (SuitePeople HR replacement)
-- ============================================================================

INSERT INTO roadmap_modules (tenant_id, section, slug, name, description, status, owner, admin_path, ai_status, ai_notes, scope_notes, sort_order)
SELECT t.id, s.section, s.slug, s.name, s.description, s.status, s.owner, s.admin_path, s.ai_status, s.ai_notes, s.scope_notes, s.sort_order
FROM tenants t
CROSS JOIN (VALUES
  -- ====================================================================
  -- PAYROLL (expanded to a full HR/Payroll/WFM surface)
  -- ====================================================================
  ('payroll', 'employee-records', 'Employee Records + Self-Service',
   'Employee master UI: contact info, emergency contacts, tax withholding, direct deposit, I-9/W-4 docs. Employee self-service portal to update their own details and view paystubs.',
   'planned', 'claude', NULL, 'planned',
   'AI parses I-9 and W-4 PDFs on upload. AI flags missing onboarding docs before first paycheck.',
   'Replaces SuitePeople HR''s Employee Record Management module. 20 employees currently. Depends on masters:employees for the raw table.',
   905),

  ('payroll', 'time-off-management', 'Time-Off Management (PTO / Sick / Vacation)',
   'Accrual rules per employee tier, time-off requests + approvals, balance tracking, calendar view for managers.',
   'planned', 'claude', NULL, 'planned',
   'AI suggests coverage when multiple requests overlap; AI drafts approval/denial messages with policy context.',
   'Replaces SuitePeople HR''s Time-off Management module. Cummin uses this actively for the 20 HR-licensed employees.',
   908),

  ('payroll', 'onboarding', 'Onboarding / Off-boarding',
   'Checklist-driven workflow for new hires (paperwork, training, tool access, truck assignment, safety briefing) and departures (equipment return, final check, COBRA, access revocation).',
   'planned', 'claude', NULL, 'planned',
   'AI generates the onboarding checklist from the role + job code. AI drafts offboarding email templates.',
   'Replaces SuitePeople HR''s Onboarding/Off-boarding workflows. Ties into masters:employees, equipment, and the existing briefing system.',
   912),

  ('payroll', 'job-catalog', 'Job Catalog + Job Management',
   'Position master: job title, pay band, department, default hours/shift, required certifications. Employee records reference a job code.',
   'planned', 'claude', NULL, 'none', NULL,
   'Small but foundational — every employee has a job. Drives labor analytics + onboarding checklists.',
   915),

  ('payroll', 'shift-scheduling', 'Shift Scheduling + Time Clock',
   'Daily/weekly shift schedule, swap/fill-in requests, time clock (web + mobile with geotagging), wage rule engine (overtime, holiday, weekend differentials), scheduled-vs-worked variance.',
   'planned', 'claude', NULL, 'planned',
   'AI forecasts needed staffing from historical sales + truck shift data. AI suggests optimal shift assignments. AI flags attestation exceptions (clocked in but not on geofence).',
   'Replaces SuitePeople Workforce Management entirely (20 seats, $1,940/year). Ties into logistics:truck-shifts, dispatch, and the existing briefing system. Wage rule engine carries compliance risk — Oracle disclaims liability in the WFM contract, so we''re in the same position when we replace it.',
   920),

  ('payroll', 'labor-analytics', 'Labor Analytics Dashboard',
   'Scheduled-vs-worked hours, labor cost per revenue dollar, overtime trends, productivity by yard/shift/employee.',
   'planned', 'claude', NULL, 'planned',
   'AI generates weekly labor narrative for operations lead. AI flags unfavorable trends (rising overtime without rising revenue).',
   'Replaces NetSuite SuitePeople WFM Visual Analytics. Feeds the CFO dashboard.',
   925),

  -- ====================================================================
  -- FLEET / FUEL / EQUIPMENT (new section)
  -- ====================================================================
  ('fleet-ops', 'fuel-log', 'Fuel Log + Fuel Management',
   'Per-truck fuel purchases (off-road diesel, on-road diesel, DEF), mpg tracking, cost per delivery, reconciliation with fuel card statements.',
   'planned', 'claude', NULL, 'planned',
   'AI parses fuel card CSVs into individual transactions and categorizes each (per-truck assignment, expense category).',
   'Port of legacy fuel_management.js and _fuel_log_app.js. Ties into masters:equipment for trucks and to bank CC charges for reconciliation.',
   1100),

  ('fleet-ops', 'equipment-hours', 'Equipment Hours + Usage',
   'Per-equipment hour meter readings, maintenance schedules triggered by hours, depreciation based on usage, idle-time tracking from Samsara feed.',
   'planned', 'claude', NULL, 'planned',
   'AI predicts maintenance needs from hour meter + historical failures. AI flags overdue service intervals.',
   'Data source: Samsara API (already synced into samsara_* tables) + manual forklift/skid steer logs. Feeds masters:equipment depreciation math.',
   1105),

  ('fleet-ops', 'maintenance-work-orders', 'Maintenance Work Orders',
   'Track maintenance + repair work on equipment: service date, vendor, parts, labor hours, total cost. Links back to equipment master for lifetime cost roll-up.',
   'planned', 'claude', NULL, 'planned',
   'AI reads service invoices, extracts parts/labor/cost, and files against the right equipment automatically.',
   'Distinct from production work orders (inventory:work-orders) which are for assembly builds.',
   1110),

  -- ====================================================================
  -- CUSTOMER SERVICE (new section)
  -- ====================================================================
  ('customer-service', 'cases', 'Customer Service Cases',
   'Case management for delivery issues, product complaints, damage claims, billing disputes. Status workflow, priority, SLA tracking, linked to customer + order.',
   'planned', 'claude', NULL, 'planned',
   'AI classifies inbound customer emails into cases, extracts the complaint summary, and suggests resolution actions (credit memo, redelivery, replacement).',
   'Port of legacy case_management.js. Integrates with the AI email inbox that already categorizes incoming mail.',
   1200),

  ('customer-service', 'self-checkout-pos', 'Self-Checkout / POS Terminal',
   'In-store kiosk for walk-in customers to place orders and for staff to ring sales. Card tender, cash tender, receipt printing, integration with customers + items.',
   'planned', 'claude', NULL, 'partial',
   'AI order review already runs on the ecommerce side (ai_order_review_ss.js) — port that to POS lane so self-checkout flags risky orders.',
   'Port of legacy self_checkout (9).js. Ties into sales-ar:sales-orders via source=self_checkout (already supported in the SO table).',
   1210)
) AS s(section, slug, name, description, status, owner, admin_path, ai_status, ai_notes, scope_notes, sort_order)
WHERE t.slug = 'cummin'
ON CONFLICT (tenant_id, slug) DO NOTHING;

-- ============================================================================
-- 2. Update existing payroll modules with Cummin-specific seat counts
-- ============================================================================

UPDATE roadmap_modules
SET scope_notes = 'Cummin has 20 employees on SuitePeople HR and 20 on SuitePeople WFM today (May 2025 add-ons, 52-month term through 2029-09). Plus 25 on SuitePeople Payroll from the main contract. Replacing these three modules + time clock + wage rules is the Payroll section scope. Payroll-gen itself stays external (Justworks or Gusto) — we only own time capture and approval.',
    ai_notes = 'AI classifies time entries from free-text descriptions. AI spots duplicate clock-ins, missed punches, and wage-rule violations.',
    updated_at = NOW()
WHERE slug = 'time-tracking'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin');

UPDATE roadmap_modules
SET scope_notes = 'Cummin runs SuitePeople US Payroll for 25 employees today. Do NOT rebuild in-house — payroll tax compliance is a minefield. Pick an external provider (Justworks, Gusto, Rippling) and integrate: pull paycheck data for GL journal entries, push employee + time data to the provider. Current cost through 2029: ~$2,025/yr for SuitePeople Payroll + ~$2,025/yr SuitePeople HR + ~$1,940/yr WFM = ~$6K/yr combined. Replacement cost estimate: $40-60/employee/month × 25 = $12-18K/yr. Payroll migration is neutral-to-expensive; it''s about breaking the NetSuite dependency, not saving money.',
    updated_at = NOW()
WHERE slug = 'paycheck-gen'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin');

-- ============================================================================
-- 3. Banking: promote from 'planned' → keep, but add a critical scope note
-- ============================================================================

UPDATE roadmap_modules
SET scope_notes = 'Currently Cummin reconciles banks via legacy reconciliation.js in the Vercel command center (bank_cleared_items + reconciliation_sessions tables). Port to the new ERP with tenant scoping. Priority: HIGH — bookkeeper bottleneck.',
    updated_at = NOW()
WHERE slug = 'bank-reconciliation'
  AND tenant_id IN (SELECT id FROM tenants WHERE slug = 'cummin')
