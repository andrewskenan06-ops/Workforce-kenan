# TAINDOS Payroll Module

**Module ID:** `workforce_payroll` (a sub-module of `workforce`)
**Schema owners:** migrations [018](../lib/db/migrations/018_workforce_platform.sql),
[020](../lib/db/migrations/020_workforce_payroll_complete.sql),
[025](../lib/db/migrations/025_workforce_world_class.sql),
[030](../lib/db/migrations/030_workforce_historical_time.sql)
**Lib surface:** [lib/workforce/payroll.ts](../lib/workforce/payroll.ts),
[lib/workforce/timesheets.ts](../lib/workforce/timesheets.ts),
[lib/workforce/time-off.ts](../lib/workforce/time-off.ts)

---

## What This Doc Is

The single source of truth for how payroll *computes* inside the workforce
module — how raw time becomes hours, how hours become dollars, how dollars
become a pay stub and a GL posting, and how we backfilled historical
NetSuite data so analytics reach back to 2017.

If you change a pay rate, earning type, OT rule, accrual policy, or the
backfill pipeline, **update the matching section here in the same commit.**

---

## End-to-End Pipeline

```
┌─────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────┐   ┌──────┐
│ clock event │ → │   timesheet  │ → │  payroll run │ → │ pay stub │ → │  GL  │
│   (or CSV)  │   │    entries   │   │ (ext. API)   │   │  (PDF)   │   │  JE  │
└─────────────┘   └──────────────┘   └──────────────┘   └──────────┘   └──────┘
      │                 │                    │               │             │
      │           overtime_rules        earning_types     benefits    journal_entries
      │           break_rules           deduction_types   garnishments
      │           holidays              pay_periods
      │
      └── historical NetSuite CSV lands here via
          scripts/import-netsuite-time.mjs (see "Historical Backfill")
```

Every stage writes through `tenant_id` and carries AI-native columns
(`ai_*`) where AI drafted, scored, or flagged the record.

---

## Core Tables (cheat sheet)

### Time capture
| Table | Grain | Purpose |
|---|---|---|
| `workforce_clock_events` | event | Each clock-in / clock-out with geo + AI anomaly score |
| `workforce_timesheet_entries` | day / employee | Daily breakdown of reg / OT / break hours |
| `workforce_timesheets` | pay period / employee | Rolled-up weekly totals with approval status |
| `workforce_historical_time_entries` | day / employee / earning | **Migration 030.** Raw NetSuite backfill, never overwritten. Source of truth for everything pre-launch. |
| `workforce_time_off_requests` | request | PTO/sick/bereavement requests |
| `workforce_time_accruals` + `_ledger` | balance + audit trail | PTO balances with every +/- logged |

### Rules & masters
| Table | Purpose |
|---|---|
| `workforce_earning_types` | What kinds of pay exist: `regular`, `overtime`, `doubletime`, `holiday`, `bonus`, `commission`, `pto_payout`, `reimburse`. Each carries `multiplier` and `is_taxable`. |
| `workforce_deduction_types` | Benefit/retirement/garnishment/voluntary buckets with `tax_treatment` (pre_tax / post_tax / exempt) and `calculation_type` (fixed / percent_gross / percent_net). |
| `workforce_overtime_rules` | Weekly OT (federal default: 40hr @ 1.5x), optional daily OT (CA), double-time, 7th-day, holiday multipliers. `state` can override tenant default. |
| `workforce_break_rules` | Meal/rest break requirements, auto-deduct toggle. |
| `workforce_holidays` | Company + federal calendar with per-holiday multiplier. |
| `workforce_accrual_policies` | PTO/sick/personal/comp accrual rules — frequency, rate, cap, carryover. |
| `workforce_pay_periods` | Pay-period calendar (biweekly default) with cutoff + pay_date + status. |

### Employee pay config
| Table | Purpose |
|---|---|
| `workforce_pay_rates` | **Effective-dated.** Base rate + any differentials (shift premium, weekend rate, temporary overrides). Multiple rows per employee over time. |
| `workforce_employees.pay_type / pay_rate / pay_frequency` | Current-state snapshot for quick lookups. The rate here mirrors the active `workforce_pay_rates` row. |
| `workforce_employee_deductions` | Per-employee deduction enrollments (health, 401k, HSA…) with effective dates and amount or percent. |
| `workforce_garnishments` | Court-ordered withholdings with priority, case number, running `total_withheld`. |

### Execution
| Table | Purpose |
|---|---|
| `workforce_payroll_runs` | One row per payroll execution. Carries `external_provider`, `external_run_id`, `external_status`, `external_payload` (Check.com / Gusto response), and `journal_entry_id` for GL posting. |
| `workforce_pay_stubs` | One per (employee, run). Gross, net, taxes, deductions, YTD totals. `external_stub_id` links to provider. |
| `workforce_benefits` | Enrolled benefits with company-vs-employee cost breakdown — what employees see on `/employee/benefits`. |

---

## How Hours Become Dollars

The **order of operations** inside a pay run is load-bearing. Changing it
changes taxable wages and garnishment priority — don't reorder without
understanding federal wage-and-hour law.

1. **Collect hours** for the pay period (clock events, manual entries,
   approved time-off). For each day, apply `workforce_break_rules` —
   auto-deduct meal break if configured and not taken.
2. **Classify hours** per earning type. OT classification runs the
   `workforce_overtime_rules` row for the employee's state (or tenant
   default) against the weekly totals:
   - Weekly OT: hours above `weekly_ot_threshold` → `overtime_hours`.
   - Daily OT (CA, NV): hours above `daily_ot_threshold` in a single day
     → `overtime_hours` (and above `daily_dt_threshold` → `double_time_hours`).
   - 7th consecutive day: first 8hr at 1.5x, after 8hr at 2x.
   - Holiday: hours on a `workforce_holidays` date get the holiday
     multiplier (default 1.5x).
3. **Rate lookup.** Use the `workforce_pay_rates` row where
   `effective_date <= period_end AND (end_date IS NULL OR end_date >= period_start)`.
   Differentials stack multiplicatively in the order they were defined
   (base × shift_diff × OT multiplier).
4. **Gross pay** = Σ (hours × rate × multiplier) over earning types.
5. **Pre-tax deductions** (medical, 401k, HSA) reduce taxable wages.
6. **Taxes** are computed by the external provider (Check.com / Gusto)
   from taxable wages + employee W-4 status (`w4_filing_status`,
   `w4_additional_withholding`).
7. **Post-tax deductions** (Roth 401k, life insurance, union dues).
8. **Garnishments** apply in priority order (child support → tax levy →
   other) against `disposable_earnings`, respecting CCPA caps (25% / 50% /
   55% / 65% depending on garnishment type and dependents). Each
   garnishment advances its `total_withheld` and auto-terminates when
   `total_withheld >= max_total`.
9. **Net pay** = gross − taxes − deductions − garnishments.
10. **Post to GL.** Payroll run creates one `journal_entries` row (DR
    labor expense by department, DR payroll tax expense, CR cash, CR
    tax liabilities, CR deduction liabilities) and stamps
    `workforce_payroll_runs.journal_entry_id`.

**PTO mechanics.** Approved `workforce_time_off_requests` convert into
timesheet entries with a PTO earning type. Taking PTO:
- Debits `workforce_time_accruals.balance_hours` and
  `used_ytd`.
- Writes a `workforce_time_accrual_ledger` row (`entry_type='usage'`)
  for the audit trail.

Accrual happens on the schedule in `workforce_accrual_policies`
(`per_pay_period` / `monthly` / `annually` / `on_hire_date`).

---

## External Provider Integration

We don't compute taxes or cut checks ourselves. The flow:

1. Close the timesheets for the pay period (status `approved`).
2. Open a `workforce_payroll_runs` row (`status='draft'`).
3. Push a payroll payload to Check.com or Gusto via API. Store the
   provider response in `external_payload`, provider run ID in
   `external_run_id`, status in `external_status` (`processing` →
   `paid` / `failed`).
4. Pull stub-level detail back; insert one `workforce_pay_stubs` per
   employee with `external_stub_id` so future edits round-trip cleanly.
5. Mark timesheets `status='paid'`, set `workforce_pay_periods.status='paid'`.
6. Post the GL journal entry.

The provider owns:
- W-2 / W-4 / 1099 filings
- Federal / state / local income tax calculation + remittance
- FICA / FUTA / SUTA filings
- Direct deposit mechanics

---

## Historical Backfill (NetSuite → workforce)

**Why.** Analytics should see multi-year trends from day one. We had
~48k NetSuite time-entry rows covering 2017–2026 across 163 employees.

**Landing zone.** `workforce_historical_time_entries` (migration 030)
keeps the raw CSV row verbatim, keyed by `netsuite_internal_id` + date.
Never overwritten; re-runs upsert in place.

**Aggregation.** The importer rolls historical rows up into real
`workforce_timesheets` + `workforce_timesheet_entries`:

- Each row's `Payroll Item` is classified into an earning category:
  - `PTO` → `pto` (goes into `break_hours` on the entry, excluded from
    regular / OT totals since it's paid leave not worked hours)
  - `OT-*`, `OT_*`, `Flatbed Overtime Spring time*`, `Christmas Pay OT`
    → `overtime`
  - `Bonus Pay`, `Extra Pallet Pay`, `Christmas Pay` → `bonus`
    (non-hours — populates cash totals only)
  - `Car Allowance*`, `Health Insurance stipend*`, `CEO`, `Controller`,
    `General Manager` → `stipend_or_salary` (non-hours)
  - `Not Paid time off`, `Covid-19`, `Driver Downtime` → `unpaid`
  - `Holiday-Hourly` → `holiday`
  - Everything else (`Driver`, `Yard`, `Heavy Equipment Operator`,
    `Office Manager`, numeric codes `001`–`015`, etc.) → `regular`
- Rows are bucketed into Monday-anchored pay weeks (the tenant's
  biweekly start is Monday — see
  [lessons-learned/pay-periods.md](../../playbook/lessons-learned/))
- Created timesheets are `status='paid'`,
  `notes='imported-from-netsuite'`, and carry `ai_metadata.source='backfill'`

**Idempotency.** Importer derives a deterministic key
`(tenant_id, employee_id, period_start, source='netsuite')` and upserts;
running it twice is safe. Raw rows upsert on
`(tenant_id, netsuite_internal_id, entry_date, payroll_item)`.

**How to run.**

```bash
node -r dotenv/config scripts/import-netsuite-time.mjs \
  dotenv_config_path=.env.local \
  --csv "C:/Users/justi/Downloads/EmployeeTimeSearchScriptResults304.csv" \
  --tenant cummin
```

Dry-run with `--dry-run` to see mapping without writes. Unresolved
employees (name not found) are printed at the end and must be aliased
into `workforce_employees.netsuite_display_name` before re-running.

---

## Analytics Surface

| Surface | Reads from | Notes |
|---|---|---|
| [/admin/workforce/analytics](../app/(dashboard)/admin/workforce/analytics/) (dashboard) | `workforce_timesheets` | Today / week / YTD snapshots. |
| [/admin/workforce/analytics/hours](../app/(dashboard)/admin/workforce/analytics/hours/page.tsx) | `workforce_timesheets` + `_entries` | Employee / dept / weekly / overtime views. Backfilled rows show up here identically to live rows. |
| [/employee/pay](../app/employee/pay/) | `workforce_pay_stubs` | Employees see only their own. |
| CAO agent queries | Any of the above via the agent tools layer | Natural-language "how many OT hours did the yard crew work last April" works against backfilled data too. |

**Backfill-aware queries.** If you need to exclude or isolate imported
historical data, filter on:
```sql
WHERE ts.ai_metadata->>'source' IS DISTINCT FROM 'backfill'   -- live only
WHERE ts.ai_metadata->>'source' = 'backfill'                  -- historical only
```

---

## Security Model

- **Employees** (`role='employee'`) see only their own pay stubs,
  deductions, garnishments, accruals, and timesheets. Filtering is by
  `employee_id` at the query layer — every payroll endpoint under
  `/api/workforce/me/*` enforces this.
- **Admins** see all workforce data for their tenant.
- **Owners** can additionally configure payroll provider credentials,
  earning/deduction masters, and OT/break rule overrides.

Cross-tenant leakage is prevented by `tenant_id` on every table +
`requireTenantContext()` at every API boundary.

---

## Open Questions / Known Gaps

- **Daily-OT states other than CA/NV** — schema supports them, rule seeds
  do not. Add as we onboard clients there.
- **Tipped-wage compliance** (food service clients) — not modeled; would
  need a `tip_credit` column on earning types and a federal-minimum-wage
  true-up per pay period.
- **Multi-state employees** — one employee working across state lines in
  the same pay period needs allocation per state. Current model assigns
  by `primary_location_id`; refine when we hit a client that needs it.
- **Retro pay** — not first-class. Workaround: create a manual timesheet
  entry with `is_manual=true` and a reason.
