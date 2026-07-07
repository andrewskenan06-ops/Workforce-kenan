# TAINDOS Workforce Module

**Module ID:** `workforce` (with sub-modules: `workforce_training`, `workforce_scheduling`, `workforce_payroll`)
**Version:** 1.2.0
**Status:** Production — kiosk, employee portal, scheduling (with auto-fill), time-off (single PTO bucket + anniversary reset + employee withdraw), daily-approval gate, behavior loop, branding, benefits enrollment, paired-device role gating, points-based incentives, and the conversational AI workforce assistant are all live. Native payroll, production metrics, schedule optimization, and HRIS self-service remain on the roadmap.

> **Plain-English vision:** see [`WORKFORCE_ONE_PAGER.md`](./WORKFORCE_ONE_PAGER.md) for the elevator pitch — what this module is, who uses it, how the daily loop works, and where AI plugs in.
>
> **Companion module:** the device-pairing pattern that gates the kiosk lives in [`DEVICE_PAIRING_MODULE.md`](./DEVICE_PAIRING_MODULE.md).
> **End-to-end test recipe:** [`WORKFORCE_TESTING.md`](./WORKFORCE_TESTING.md).

---

## What It Does

The Workforce Module is a complete employee management platform that replaces fragmented HR, time tracking, scheduling, payroll, and training systems with a single AI-native application.

**Core problem it solves:** Companies use 5–10 separate tools for workforce management (timekeeping, scheduling, payroll, training, HR docs). Employees deal with multiple logins, disconnected data, and friction. Managers can't see the full picture.

**The TAINDOS approach:** One system where training and culture delivery are first-class operations — not afterthoughts. AI generates briefings, detects anomalies, optimizes schedules, and proactively notifies. Employees interact with one portal; admins manage everything from one place.

---

## Key Differentiator: Training & Culture Dispatch

The briefing system is the centerpiece. It turns daily company values and safety messages into a **gated, non-skippable part of showing up to work**:

- Admin (or AI) creates video/audio briefings
- Briefings are dispatched to employees via app + SMS
- Employee must **watch/listen** (tracked by percentage viewed)
- Employee must **interact** (acknowledge, answer a quiz, complete a checklist)
- Only after completing the briefing can the employee clock in
- Completion rates, engagement quality, and patterns are tracked and surfaced via AI

This is how culture scales. Not a poster on the wall — a daily interaction that leadership controls.

---

## Module Architecture

### Database Tables (all prefixed `workforce_`)

| Group | Tables | Description |
|-------|--------|-------------|
| **Core** | `workforce_departments`, `workforce_positions`, `workforce_employees` | Org structure and HR records |
| **Custom Fields** | `workforce_custom_field_defs` | Tenant-extensible schema — each client defines their own fields |
| **Training** | `workforce_training_programs`, `workforce_briefings`, `workforce_briefing_completions` | The centerpiece: content creation, dispatch, engagement tracking |
| **Attendance** | `workforce_clock_events` | Clock in/out with geolocation verification and AI anomaly detection |
| **Scheduling** | `workforce_schedules`, `workforce_shift_swaps` | Shift management, dispatch, and swap workflow |
| **Time Mgmt** | `workforce_timesheets`, `workforce_timesheet_entries`, `workforce_time_off_requests`, `workforce_time_accruals`, `workforce_time_accrual_ledger` | Time tracking, PTO, accrual balances with full audit trail |
| **Payroll** | `workforce_payroll_runs`, `workforce_pay_stubs`, `workforce_benefits` | Payroll execution (via external API), pay stubs, benefits visibility |
| **HR** | `workforce_documents`, `workforce_document_acks`, `workforce_credentials`, `workforce_performance_reviews` | Document center, credential tracking with expiry alerts, reviews |
| **Behavior** | `workforce_cases`, `workforce_recognition`, `workforce_employee_streaks` | Coaching / disciplinary / kudos pipeline + on-time streak tracking |
| **Incentives** | `workforce_incentive_rules`, `workforce_incentive_ledger`, `workforce_incentive_rewards`, `workforce_incentive_redemptions` | Points-based reward system: data-driven rules, idempotent accrual ledger, redemption queue |
| **Comms** | `workforce_notification_prefs`, `workforce_notifications`, `workforce_company_events`, `workforce_sms_templates` | SMS / email / push notifications, company bulletins, per-tenant SMS template library |
| **Ops config** | `workforce_business_hours`, `tenants.default_pto_hours`, `workforce_departments.default_pto_hours` | Per-tenant operating window for auto-scheduling; PTO cap with department override |
| **Devices** | `paired_devices`, `device_pair_tokens` | Workstation registry keyed by localStorage UUID; short-lived single-use share links for pairing new browsers |
| **Audit** | `workforce_audit_log` | Every action logged with AI traceability |

### AI-Native Fields

Every table where AI generates, analyzes, or acts on data carries:

| Field | Type | Purpose |
|-------|------|---------|
| `ai_generated` | BOOLEAN | Was this record created by AI? |
| `ai_model` | VARCHAR(50) | Which model generated it |
| `ai_confidence` | NUMERIC(3,2) | 0.00–1.00 confidence score |
| `ai_metadata` | JSONB | Flexible AI context (engagement scores, risk flags, rationale) |
| `ai_reviewed_by` | FK → employee | Human review of AI output |
| `ai_reviewed_at` | TIMESTAMPTZ | When the human reviewed |

**Specific AI features by area:**

- **Briefings:** AI drafts content based on schedule, weather, safety incidents. Tracks `ai_engagement_score` per completion.
- **Clock Events:** AI anomaly detection — wrong location, unusual times, buddy punch risk. Flags with `ai_anomaly_type` and `ai_anomaly_score`.
- **Schedules:** AI-optimized assignments with `ai_optimization_score` and `ai_rationale`.
- **Timesheets:** AI flags overtime exposure, attendance patterns via `ai_anomaly_flags` JSONB.
- **Performance Reviews:** AI drafts reviews and tracks trends across periods.
- **Notifications:** AI-triggered alerts with `ai_trigger_reason` for full traceability.
- **Audit Log:** `ai_initiated`, `ai_model`, `ai_tool_call_id` for every AI action.

### Custom Fields System

Every major entity has a `custom_fields JSONB` column. The `workforce_custom_field_defs` table defines what fields exist per tenant per entity type:

```
entity_type: 'employee'
field_key: 'shirt_size'
label: 'Shirt Size'
field_type: 'select'
options: ["S", "M", "L", "XL", "2XL"]
visible_to: 'admin'
```

This means **no DDL changes per client**. A landscape supply company tracks CDL classes. A restaurant tracks food handler certifications. Same schema, different custom field definitions.

---

## User Roles

| Role | Access | Description |
|------|--------|-------------|
| **employee** | `/employee/*`, `/api/workforce/me/*` | Own data only: clock, briefings, schedule, pay, benefits, credentials |
| **admin** | `/employee/*` + admin workforce pages | Full workforce management: scheduling, approval, payroll, reporting |
| **owner** | Everything | All admin + system configuration, module enablement |

**Security model:** Employees NEVER see other employees' data. Row-level filtering by `employee_id` on every employee-facing query. Enforced at the query layer and verified in code review.

## Device channels

Surfaces are tuned for the device they run on. Don't mix them.

| Surface | Device | Audience | What lives there |
|---------|--------|----------|------------------|
| `/clock-in` (kiosk) | **iPad at the yard** (paired, `role='clock_terminal'`) | Every employee | Clock in/out only. PIN, briefing gate, personal-task gate, lunch/break, forgot-punch queue. |
| `/employee/*` | **Personal phone** | Each employee | Dashboard, briefings, schedule, time-off, pay, benefits, tasks, documents, credentials, reviews, events, settings. Mobile-first. |
| `/admin/workforce/*` | **Desktop** (responsive to mobile) | Admin / owner | Scheduling, approvals, payroll, briefing CRUD, cases, recognition, incentives, branding, SMS templates, devices. |
| SMS (Twilio) | Whatever phone the employee has | Each employee | **Parallel** delivery alongside in-app push for schedule changes, time-off decisions, briefing reminders, missed-punch reminders. Templates per tenant via `workforce_sms_templates`. Fall-back to in-app only when SMS isn't configured. |

**Why the split:** the iPad is a shared, controlled environment — good for enforcing the briefing/task gate at the gate of the yard. The phone is where the employee lives the rest of the day. SMS is the delivery guarantee for anything time-sensitive (the message lands even if the app isn't open).

**Implication for new features:** if it's an employee notification, it needs *both* an in-app surface AND an SMS template (`{{variable}}` placeholders rendered at send time).

---

## Employee Portal

**Route group:** `app/(employee)/`
**Layout:** Mobile-first with bottom tab bar (Clock, Briefing, Schedule, Pay) + hamburger menu for full nav.

| Page | Route | Description |
|------|-------|-------------|
| Dashboard | `/employee` | Status cards (clock status, briefing status, hours, PTO), quick action grid |
| Clock In/Out | `/employee/clock` | Geo-verified clock with briefing gate |
| Briefings | `/employee/briefings` | Video/audio player with interaction gate |
| Schedule | `/employee/schedule` | Weekly view, shift swap requests |
| Time Off | `/employee/time-off` | Single PTO bucket. Live preview of hours used (weekday × 8h). Active / History tabs. Employee can **withdraw** an approved request and have hours refunded (subject to admin-set cap). |
| Pay Stubs | `/employee/pay` | Stub list, PDF view/print, YTD summary (with NetSuite paycheck mirror fallback) |
| Benefits | `/employee/benefits` | Enrolled benefits + cost breakdown; nested `/enroll` runs the wizard (pick benefit → plan → tier → dependents → e-sign) |
| Tasks | `/employee/tasks` | Personal tasks assigned by admin (rich content: text/video/audio/checklist) |
| Documents | `/employee/documents` | Company policies, personal documents, acknowledgment tracking |
| Credentials | `/employee/credentials` | Certs/licenses with expiry dates and renewal alerts |
| Reviews | `/employee/reviews` | Performance review history and self-review submission |
| Events | `/employee/events` | Company bulletins and calendar |
| Settings | `/employee/settings` | PIN change (HRIS self-service is on the roadmap — see Phase 10) |

---

## Integration Points

### Payroll Provider (Check.com or Gusto)
- `external_payroll_id` on employees for sync
- `external_provider`, `external_run_id`, `external_status`, `external_payload` on payroll runs
- `external_stub_id` on pay stubs
- Tax calculation, filing, and direct deposit handled by provider

### SMS (Twilio)
- Schedule dispatch, briefing reminders, credential expiry alerts, missed clock-out reminders
- `dispatch_sms_id` on schedules, `notify_sms_id` on time off requests
- `external_id` on notification log entries

### Media (Mux)
- `video_playback_id` on briefings for Mux-hosted video
- Upload via existing `MobileVideoUpload` component pattern

### NetSuite Sync (Optional)
- `netsuite_id` + sync metadata on employees
- Bidirectional: push approved timesheets as time entries, pull employee records
- Module operates fully standalone when NetSuite sync is disabled

### GL Integration
- `journal_entry_id` on payroll runs for posting payroll to the general ledger
- Works with the existing `journal_entries` table from migration 002

---

## Sub-Module Enablement

Each sub-module can be enabled/disabled independently per tenant via `tenant_modules`:

| Module | What It Controls |
|--------|-----------------|
| `workforce` | Core: employees, departments, positions, clock events, audit log |
| `workforce_training` | Training programs, briefings, completions, briefing gate on clock-in |
| `workforce_scheduling` | Schedules, shift swaps, dispatch |
| `workforce_payroll` | Payroll runs, pay stubs, benefits, timesheets |

A client could enable `workforce` + `workforce_training` without payroll (they keep their existing payroll provider) and still get the full training/culture dispatch experience.

---

## Extraction Guide

To deploy this module for a new client:

1. **Run migration 018** against the client's tenant database
2. **Enable modules** in `tenant_modules` for their tenant
3. **Configure custom fields** via `workforce_custom_field_defs` for their specific needs
4. **Set up integrations** — Twilio credentials, Mux token, payroll provider API key in tenant settings
5. **Seed departments, positions, and employees** via API or CSV import
6. **Configure geo-fences** per location if mobile clock-in is enabled

All workforce tables are prefixed `workforce_` and scoped by `tenant_id`. No Cummin-specific logic exists in the schema or core library code.

---

## Build Phases

### Phase 1 — Core (shipped)
- [x] Database schema (migration 018; expanded by 037–045)
- [x] Employee role + auth integration (split staff/employee cookies, PIN login, edge-auth role match)
- [x] Employee portal layout (mobile-first)
- [x] Dashboard page (with branding, tenure, PTO balance, live earned-today, streak banner)
- [x] Employee CRUD API (with editable employee number)
- [x] Clock in/out API + geo verification + lunch/break pause-resume + forgot-punch review

### Phase 2 — Training & Briefings (shipped)
- [x] Briefing CRUD API (admin)
- [x] Briefing player (video via Mux + audio + interaction gate)
- [x] Completion tracking (with `gate_context`, daily reset, admin manual reset)
- [x] AI briefing generation (schedule + weather + safety context)
- [x] Briefing gate enforcement on clock-in **and** clock-out
- [x] Personal tasks parallel to briefings — admin-assigned to-dos with rich content, gated at the kiosk

### Phase 3 — Scheduling & Time (shipped)
- [x] Schedule builder (admin) with multi-select calendar + department shortcuts + week/month templates
- [x] Schedule dispatch (SMS + app) with customizable templates
- [x] 12-hour display on admin grid (7:00a – 4:00p) — not 24h
- [x] Shift swap workflow
- [x] Timesheet generation from clock events (Daily / Week / Month admin views)
- [x] Time off request + approval flow (single PTO bucket, SMS notify on approve/deny)
- [x] PTO live preview (weekday × 8h math) on the request form
- [x] PTO actually deducts on approval; refunds on withdraw/deny
- [x] PTO admin-set cap enforced across refunds and adjustments
- [x] **PTO Policy (tenant + per-department default cap)** — set once, snaps every active employee. `manual_max_override` per accrual row when an employee needs a custom cap. (Migration 053.)
- [x] **PTO anniversary reset** — daily cron resets balance to cap on each employee's hire-date anniversary; no year-over-year stacking
- [x] Time off — Active / History tabs; employee withdraw with hours refund
- [x] Accrual management (ledger + manual admin set/adjust)
- [x] Daily-approval gate: blocks today's clock-in until yesterday's hours are approved (employee approves or disputes; admin resolves). Card now shows clock-in → clock-out times, not just totals.
- [x] Admin per-employee daily timesheet approval (inline per-day; lock entry / unapprove to resend)
- [x] Timesheet — payroll columns (Reg / OT / PTO), CSV export, sticky first column
- [x] "All approved" only when BOTH employee and admin have signed off
- [x] Employee schedule month-grid + This-week card + coworkers list + one-tap bulk-confirm
- [x] **Clock-in shift confirmation** — punch outside scheduled window prompts confirm; result flagged on the clock event as `unscheduled` / `early_punch` / `late_punch` for admin review (does NOT block the punch). Migration 048.
- [x] **Auto-fill weekday schedules** — nightly cron (`/api/cron/auto-schedule`) fills Mon–Fri shifts for every active employee from `workforce_business_hours`. Saturday stays manual. Migration 051.

### Phase 4 — Payroll & HR (mostly shipped)
- [~] Check.com integration (canonical for payroll; native engine is Phase 12)
- [x] Payroll run workflow (Check.com + journal-entry post)
- [x] Pay stub display + PDF (with NetSuite paycheck mirror as historical fallback)
- [x] Benefits — Pass 1: plan catalog + tiered pricing + dependents
- [x] Benefits — Pass 2: employee enrollment wizard + admin approval queue
- [x] Document center (admin + employee surfaces)
- [x] Credential tracking + expiry alerts
- [x] Performance reviews (admin + self-review)

### Phase 5 — AI & Analytics (mostly shipped)
- [x] AI briefing drafting (schedule + weather + safety context)
- [x] Clock anomaly detection (lateness, off-fence, buddy-punch flags)
- [ ] Schedule optimization (auto-assign by certification + availability + history)
- [x] Workforce analytics dashboard (admin)
- [x] Hours analytics page (per-employee live + historical)
- [x] **Natural-language workforce queries via the AI Chat assistant.** Tools registered in `lib/workforce/agent-tools.ts`: crew health snapshot, who-hasn't-completed-today's-briefing, OT-exposure-this-week, credential expiry, scheduled-but-not-clocked-in, points/redemption stats. Operator chats; agent reads + acts.

---

## Phase 6 — Behavior Loop (shipped)

**Auto-detection of attendance + behavior signals.** Each clock event is
evaluated against the schedule; recurring patterns generate cases or kudos
automatically. Managers see the full timeline; employees see encouragement
or a soft message at clock-in.

**Negative signals (open `concern` / `coaching` / `disciplinary` cases):**

- Lateness — `is_late` + `tardy_minutes` flagged on clock event vs. scheduled start (5-min grace)
- Repeat lateness — 3+ in 30 days auto-opens a coaching case
- No-show — scheduled but no clock-in, no approved time-off → concern
- Left early — clocked out >15 min before scheduled end → concern
- Manual: any concern/coaching/disciplinary logged via admin quick-log button

**Positive signals (open `kudos` recognition records):**

- 5/25/45+ day on-time streaks → automatic kudos
- Perfect week — full 5+ day schedule, no infractions → automatic kudos
- Clean month — 30 days, zero negative cases, 5+ shifts → automatic kudos
- Manual: any praise logged via admin quick-log button (5 preset reasons)

**Workforce crons** (registered in `vercel.json`):

| Cron | Schedule (ET) | What it does |
|------|---------------|--------------|
| `/api/cron/workforce-behavior`     | daily 7am  | Evaluate yesterday's clock events vs. schedule; auto-open cases, auto-award kudos, update streaks |
| `/api/cron/daily-approvals`        | 1pm, 5pm   | SMS-remind employees who haven't approved yesterday's hours |
| `/api/cron/auto-schedule`          | nightly    | Fill Mon–Fri shifts forward `weeks_ahead` from `workforce_business_hours` for every active employee |
| `/api/cron/pto-anniversary-reset`  | daily      | Reset each employee's PTO balance to the resolved cap on their hire-date anniversary |

---

## Phase 7 — Branding & Culture (shipped)

Tenant-level branding so the workforce surfaces (kiosk, employee app,
admin) carry the customer's logo + colors instead of CLS defaults.

- `tenants.brand_logo_url` — uploaded to Vercel Blob, surfaced on
  employee app header, kiosk, admin sidebar
- `tenants.brand_primary_color` — applied via CSS var to the employee
  app accent color and to all kiosk teal accents
- `tenants.mission_statement` — shown on the employee briefings
  landing screen and the kiosk PIN screen
- `tenants.core_values JSONB` — shown alongside mission statement;
  individual values can be tagged on `kudos` recognition records
- Sitewide font switched to Cabin; full CLS color palette wired through Tailwind tokens

Tenure auto-displayed on the employee dashboard from `hire_date`
(N years / N months / "X days at Cummin").

---

## Phase 8 — Daily Operations & Self-Service (shipped)

The set of workflows that turn the module from "scaffold" into "what
people actually use every day." Migrations 037–045 ship these.

**Kiosk improvements**
- Hardware-keyboard PIN entry (works on barcode scanners + USB keypads)
- Single-asterisk PIN indicator (replaces fixed 6-dot row)
- Lunch / break button: pause and resume the clock without a clock-out
- Forgot-punches don't block clocking — they queue for manager review
- Brand-colored teal accents pulled from `tenants.brand_primary_color`

**Daily-approval gate**
- Employees see "Approve yesterday's time" card on `/employee/clock` and the kiosk
- One-tap **Looks right — approve** OR **There's a problem** dispute path
- Disputes route to `/admin/workforce/approvals` → Daily Disputes tab
- Admin Daily Timesheet (`/admin/workforce/daily-timesheet`) shows Day / Week / Month and per-employee approve / unapprove (migration 045)
- Live ticking for currently-on-the-clock employees so totals update without refresh

**Schedules — admin**
- Multi-select calendar with department shortcuts
- Save week or month as a template; copy forward
- Defensive employee-name join so calendar cells always render

**Schedules — employee**
- Month-grid calendar view
- This-week card + coworkers-on-shift list (privacy-scoped: first name + last initial)
- One-tap bulk-confirm for all pending shifts
- DATE wire-format normalization fixed across the module ("Invalid Date" eliminated)

**Personal tasks**
- Admin assigns to-dos with rich content (text / video / audio / checklist)
- Per-employee completion tracking, mirrors the briefing interaction model
- Gates clock-in at the kiosk just like briefings

**Time off**
- Form actually submits (cookie-pref bug fixed)
- Single PTO bucket replaces fragmented leave types
- Admin approve / deny actually fires + sends SMS via the configured template
- PTO balance card on employee dashboard

**SMS templates (per tenant)**
- `/admin/workforce/sms-templates` page edits 7 templates per tenant:
  `timeoff_approved`, `timeoff_denied`, `schedule_published`,
  `briefing_available`, `credential_expiring`, `missed_clock_out`,
  `missed_briefing`
- `{{variable}}` placeholders rendered at send time (migration 044)
- Falls back to in-app notification when SMS isn't configured

**Auth**
- Split staff / employee session cookies — admins logging in as themselves don't displace an employee's PIN session
- Edge-middleware enforces cookie role matches the route's portal
- Shared workforce APIs accept either cookie

**NetSuite mirror (read-only)**
- `employee_time` mirror surfaces recent hours when native clock data is sparse
- `paycheck` mirror surfaces historical pay stubs
- One-way push back to NetSuite is not yet wired (see Phase 14)

---

## Phase 9 — Paired Devices & Kiosk Gating (shipped)

Workstations are identified by a `localStorage` UUID sent on every request
as `X-Device-Id` (see `lib/devices/device.ts`). The `paired_devices` table
maps that UUID to a label, location, and **role** (`clock_terminal` |
`admin_desk` | `signature_pad` | `kiosk` | …) so the same codebase can
behave differently on the iPad by the door vs. the manager's laptop.

What's wired:

- **Migration 049** — `paired_devices` table (multi-tenant from day 1)
- **Migration 050** — `device_pair_tokens` — short-lived (2-min) single-use
  share links so admin can send a pairing URL to a remote tablet without
  exposing a perpetual `/pair?role=clock_terminal` URL
- **Role gating** — `/clock-in` (the kiosk surface) requires
  `paired_devices.role = 'clock_terminal'`. Until paired, the device sees a
  blocking pair form
- **`/pair`** page — public route that accepts a token, pre-fills role +
  label, calls `/api/devices/register`, then deep-links onward
- **Admin** — `/admin/devices` lists devices + mints share links + edits +
  deactivates. Sidebar nav entry (owner-only)
- **iOS Safari PWA gotcha** baked in — device-config fetch uses
  `cache: 'no-store'` so freshly paired iPads don't get stuck on the
  cached "not_paired" response

See [`DEVICE_PAIRING_MODULE.md`](./DEVICE_PAIRING_MODULE.md) for the
portable extraction of this pattern.

---

## Phase 10 — Incentives (shipped)

Points-based reward system tied to the daily loop. Lives in four tables
(migration 052):

| Table | Purpose |
|-------|---------|
| `workforce_incentive_rules` | What earns points. Data, not code. Triggers fire from clock-in / briefing-complete / kudos hooks plus periodic sweeps (no-incident week, no-case month). |
| `workforce_incentive_ledger` | Immutable accrual + redemption journal. Balance = `SUM(points)`. Unique on `(tenant_id, employee_id, reason_code, source_event_id)` for idempotent retries. |
| `workforce_incentive_rewards` | Admin-curated catalog: gift cards, PTO hours, lunch, cash bonus. Inactive rows stay for ledger history. |
| `workforce_incentive_redemptions` | Employee request → admin approval queue. `pending|approved|fulfilled|rejected|cancelled`. |

Seeded rule set for CLS tuned so a full-time employee earns
~120–150 pts/month if they show up on time, complete briefings, and stay
incident-free — enough for a $25 gift card or 2 PTO hours each month.

Seeded reward catalog: `$25/$50 gift cards`, `lunch on us`, `1h/4h PTO`,
`$50 cash bonus` (paid as an "other pay" line via the payroll integration).

Awarders: `system`, `manager`, `peer`, `agent` (AI), `employee_redeem`.
This is the hook for the AI assistant to grant discretionary awards
("you noticed Maria covered for the late truck — bumping her 25 pts")
without an admin click.

Admin UI: `/admin/workforce/incentives` (rules + rewards + redemptions).
Employee surface: dashboard widget + points history + redemption form
inside the employee portal.

---

## Roadmap (next)

Ordered by leverage. Most are scaffolding — schema + admin form +
employee surface — with integration wiring as a separate step.

### Phase 11 — Production Metrics (per-employee)

Track real output, not just hours. Each employee accrues per-day metrics
flowing in from operational systems:

- **Trucks loaded** — from the loading app (delivery dispatch)
- **Bags / units produced** — from the production app
- **Miles driven** — from Samsara
- **Deliveries made** — from the delivery app
- **Calls made / answered** — from the phone system (RingCentral / Aircall)
- **Orders processed** — from the order system

Schema sketch: `workforce_production_metrics (tenant_id, employee_id,
metric_date, metric_type, metric_value, metric_unit, source_system,
source_record_id, ai_metadata, ...)`. Metric types defined in a
`workforce_metric_definitions` table per tenant.

Surface: per-employee "production scorecard" tab on admin employee
detail; weekly/monthly trend on employee dashboard. Behavior loop
extends to fire kudos at production milestones (e.g. 1,000 trucks
loaded YTD).

Integrations to build:

| Source | Status | Notes |
|--------|--------|-------|
| Samsara | not started | Webhook → driver mileage/idle/HOS |
| Loading app | not started | Webhook on truck-loaded event |
| Production app | not started | Daily roll-up |
| Phone system | not started | RingCentral or Aircall — calls handled per agent |
| Order systems | partial | NetSuite already wired for orders; extend to per-rep attribution |

### Phase 12 — Employee Self-Service (HRIS)

Today employees can change PIN. They can't update personal info or
banking. Build:

- Contact info: email, phone, address, emergency contact
- Direct deposit: account/routing or via Check.com web flow
- W-4: filing status + withholdings (already columns exist, just no UI)
- Tax docs: download W-2s, 1099s
- Benefits enrollment / changes (where Check.com supports)

API: `PUT /api/workforce/employees/me` (employee scoped). All field
changes audited via `workforce_audit_log`. PII changes notify
admin/HR.

### Phase 13 — Pay-for-Output Incentives

Builds on Phase 10's points engine to add **cash-denominated, per-output**
bonuses driven by Phase 11 production metrics:

- Per-truck-loaded bonus, per-bag-produced bonus, per-delivery bonus
- Perfect attendance month → cash bonus (not just points)
- Referral bonus, customer-review-based bonus
- Auto-accrued on metric ingest → surfaces on next pay stub as "other pay"
- Employee dashboard widget: "Earn $X more by doing Y"

The existing ledger model (Phase 10) handles cash-valued rewards via
`reward_type='cash_bonus' + cash_value`. This phase extends accrual to
fire automatically from metric events instead of being employee-initiated.

### Phase 14 — Full Payroll (TAINDOS-native)

Today: Check.com integration. Long-term: own the full pipeline so
TAINDOS isn't paying per-employee margins to Check or Gusto.

- Tax engine: Symmetry / Vertex / Avalara for federal + state + local
  withholding
- Filing: 941, 940, W-2, state forms — partner with Tax1099 or
  Avalara TrustFile
- Payments: ACH via Mercury (already integrated for AP) or Modern
  Treasury / Stripe Treasury for direct deposit
- Year-end: W-2 + 1099 generation + e-filing
- Compliance: minimum wage rules per jurisdiction, OT thresholds,
  meal/break tracking (CA, NY)

Until then: Check.com remains canonical and we ship hours from
`workforce_clock_events` to NetSuite (or directly to Check) so
NetSuite Payroll continues to run.

### Phase 15 — NetSuite Hours Sync (interim)

Bridge between current state (NetSuite Payroll) and Phase 14 (own
payroll). Build a one-way push: each Sunday at midnight, aggregate
the prior week's `workforce_timesheets` per employee, transform to
NetSuite Payroll Time Tracking records, post via REST API.

API stub: `/api/workforce/netsuite/push-hours?week=YYYY-WW` (admin
trigger or cron). Relies on existing NetSuite OAuth in
`lib/netsuite/`.

### Phase 16 — Coaching Workflow (extends shipped)

The Coaching case type already exists. Extend with:

- Structured agenda: AI drafts talking points based on the data that
  triggered the case (e.g. "Late 4 of last 10 shifts, all on Mondays
  after weekends — explore root cause")
- Coach-coachee shared notes
- Agreed-upon plan with measurable outcomes
- Auto follow-up after agreed period — did things improve?
- Escalation path: if no improvement, auto-suggest disciplinary

Already in `lib/workforce/coaching.ts` partly — needs UI + AI agenda
generation expansion.

---

## Multi-tenancy, branding, and culture

Every tenant gets:

- Their own logo, primary color, secondary color
- Their own mission statement and core values
- Mission/values surfaced inside the daily briefings flow so they're
  re-encountered, not just on a careers page
- Custom payroll items, pay schedules, and benefits per tenant

The platform is white-label-ready: nothing in `lib/workforce/` or
`app/(employee)/` is CLS-specific. Every customer-visible string
flows through the tenant's branding settings.

---

## Migration index (workforce-relevant)

| # | What it ships |
|---|---------------|
| 018 | Core workforce schema — employees, departments, positions, clock, briefings, timesheets, time-off, audit log |
| 019 | Clock-out briefing gate |
| 020 | Payroll-complete schema (runs, stubs, benefits) |
| 021 | Employee PIN + per-tenant timezone |
| 022 | Seed CLS workforce |
| 025 | World-class additions (custom fields, AI metadata, recognition, streaks, goals) |
| 030 | Workforce historical time |
| 034 | Hiring module |
| 035 | Payroll: `hours_decimal` canonical numeric column |
| 037 | Daily time-approval gate |
| 038 | Briefing always-show |
| 039 | Attendance tracking columns on clock events |
| 040 | Tenant branding (logo, colors, mission, values) |
| 041 | Benefits administration (plans, tiers, dependents, enrollments) |
| 042 | Personal tasks (parallel to briefings) |
| 043 | Personal tasks: rich content (text / video / audio / checklist) |
| 044 | SMS templates per tenant |
| 045 | Admin per-day timesheet approval columns |
| 048 | Clock punch flags: `unscheduled`, `early_punch`, `late_punch` (admin review, NOT a gate) |
| 049 | `paired_devices` registry (multi-tenant) |
| 050 | `device_pair_tokens` (2-min single-use share links) |
| 051 | `workforce_business_hours` — drives auto-fill and Saturday default |
| 052 | Incentives engine (rules / ledger / rewards / redemptions) |
| 053 | PTO policy: tenant + per-department default cap + `manual_max_override` |

---

## Handoff notes (for the dev working on `main` from the other machine)

Things that have moved recently — sync these before starting fresh work:

1. **PTO is one bucket.** All references to `vacation_hours` / `sick_hours` / `personal_hours` are gone. `accrual_type = 'pto'` is the only bucket. Cap resolves: `manual_max_override` → `workforce_departments.default_pto_hours` → `tenants.default_pto_hours`.
2. **Clock-in is never blocked on a punch flag.** `unscheduled` / `early_punch` / `late_punch` are admin-review markers, not gates. `is_late` (5-min grace) is still what drives the coaching loop.
3. **Schedules auto-fill.** Don't write code that assumes every employee needs a manual shift — the cron in `/api/cron/auto-schedule` already populated Mon–Fri from `workforce_business_hours`. Saturday is opt-in.
4. **The kiosk is device-gated.** A browser without a `paired_devices` row tagged `role='clock_terminal'` cannot reach `/clock-in`. Use `/admin/devices` (owner-only) to pair or to mint a 2-min share link.
5. **Incentive accruals are idempotent.** Always pass a `source_event_id` (clock_event_id, briefing_completion_id, recognition_id, …) so retries don't double-credit.
6. **The AI assistant has workforce tools.** New behavior should expose itself through `lib/workforce/agent-tools.ts` so the operator can ask about it in chat.
7. **Migration numbering is dense.** Coordinate before claiming 055+. The reconcile-statements migration was renumbered to 054 once already (commit `22e0c33`).
8. **One-pager exists.** Send `WORKFORCE_ONE_PAGER.md` to anyone who asks "what does this module do?" — don't paste the master doc into a chat.
