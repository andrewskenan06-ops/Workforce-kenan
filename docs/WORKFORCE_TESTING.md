# Workforce Module — End-to-End Test Recipe

A concrete walk-through that verifies every shipped workflow on the kiosk,
employee app, and admin. Designed to be runnable in ~45 minutes by someone
who's never seen the system before. If a step doesn't behave as described,
that's a bug — file it with the step number and the section header.

---

## Prerequisites (do once)

### 1. Database migrations

Apply these in order against your prod (or staging) Postgres. Each is
idempotent — safe to re-run. From your Postgres console:

```sql
\i lib/db/migrations/037_daily_time_approval.sql
\i lib/db/migrations/038_briefing_always_show.sql
\i lib/db/migrations/039_attendance_tracking.sql
\i lib/db/migrations/040_tenant_branding.sql
```

Or paste each file's contents into the Neon SQL editor.

### 2. Environment variables (Vercel project settings)

| Name | Required for |
|------|--------------|
| `MUX_TOKEN_ID` + `MUX_TOKEN_SECRET` | Recording briefing videos |
| `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_PHONE_NUMBER` | SMS reminders (optional but recommended) |
| `CRON_SECRET` | The two workforce crons (`/api/cron/daily-approvals`, `/api/cron/workforce-behavior`) |
| `BLOB_READ_WRITE_TOKEN` | Future logo upload (not blocking) |

### 3. Seed an employee with a PIN

In `/admin/workforce/employees`:
- Click **+ New Employee**, fill in name, email, hire_date (set this >30 days
  ago so tenure shows years/months — try 2 years ago)
- After creating, click **Edit** → set `pay_type = hourly`, `pay_rate = 25.00`
- Set their `primary_location_id` to your CLS shop (so geo-fence works)

Set a PIN (Justin's tenant or admin user, separate from above):
- The PIN-set endpoint is admin-only via `POST /api/workforce/terminal
  { action: "set_pin", employee_id, pin }`. Easiest way: open the browser
  console on `/admin/workforce/employees` while logged in as admin, and run:

  ```js
  fetch('/api/workforce/terminal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'set_pin', employee_id: 1, pin: '1234' }),
  }).then(r => r.json()).then(console.log)
  ```

  Replace `employee_id` with the new employee's ID.

---

## Branding setup (1 min)

Go to `/admin/workforce/branding`:

- Paste a logo URL (any hosted PNG works — try
  `https://upload.wikimedia.org/wikipedia/commons/thumb/2/2f/Cummin_Landscape_Supply_logo.svg/240px-Cummin_Landscape_Supply_logo.svg.png`
  if you don't have one handy)
- Set primary color (e.g. `#0d9488`)
- Set mission: "Reliable, on-time delivery of landscape supplies."
- Add three core values:
  - **Reliability** — "Show up. Do the work."
  - **Safety** — "Everyone goes home unharmed."
  - **Service** — "Treat every customer like our only customer."
- Save

✅ **Verify:** message says "Saved"; refresh the page and confirm values
persist.

---

## Briefings setup (3 min)

Go to `/admin/workforce/briefings`:

### Create a video briefing

1. Click **+ New Briefing**
2. Title: "Welcome — record this video"
3. Category: Culture
4. Content Type: **Video**
5. Click **Record now** → grant camera/mic permission → record 10 seconds
   of yourself saying "good morning" → Stop → "Use this video"
6. Wait for "Mux video ready" badge (10–30s)
7. Gates Clock Action: ✅ Clock-in (uncheck Clock-out)
8. Show every clock action: leave unchecked
9. Interaction: Acknowledge
10. Briefing Schedule: Recurring (default after the recent fix)
11. Click **Create Briefing**

✅ **Verify:** briefing appears in list as **Active** (green dot).

### Confirm the seeded clock-out briefing

The seeded "End of Day Checkout" briefing should be there from migration
022 — gates clock-out, recurring, target=all. If not present, create one
matching that description.

---

## Schedule setup (2 min)

Go to `/admin/workforce/schedules`:

1. Click on **today** in the calendar
2. Add a shift for the test employee: start_time = 1 hour from now,
   end_time = 9 hours from now
3. Status: Published

✅ **Verify:** the shift appears on the schedule grid.

---

## Test 1 — Kiosk happy path (clock in)

Open `/clock-terminal` on a phone or tablet (or just laptop browser).

1. Enter PIN
2. ✅ **Verify:** the recorded video briefing appears with the player.
   Tap play, wait 5 seconds, tap **I Acknowledge — Continue**.
3. ✅ **Verify:** lands on status screen with employee name + photo.
4. Tap **CLOCK IN**.
5. ✅ **Verify:** success screen says
   `<name>, you're clocked in at HH:MM AM. Have a great day!`
   (with no late warning since shift hasn't started yet — depends on your
   schedule timing).

In the database, this should have happened:

- `workforce_clock_events` — new `clock_in` row with `event_time = now`,
  `is_late = false`, `tardy_minutes` set
- `workforce_briefing_completions` — new row with
  `gate_context = 'clock_in'`, `interaction_passed = true`,
  `completed_at` set

## Test 2 — Late clock-in coaching

Reset:
- In `/admin/workforce/schedules`, edit the test employee's shift so
  `start_time` is **20 minutes ago**.
- In `/admin/workforce/briefings`, click the amber ↺ icon on the video
  briefing → confirm reset.

Repeat the kiosk flow:

1. Enter PIN
2. ✅ **Verify:** video briefing pops up again (reset worked).
3. Acknowledge → CLOCK IN.
4. ✅ **Verify:** success screen now says something like
   `You're 20 minutes late today. No big deal — please be on time tomorrow.`

Database:
- The `clock_in` event has `is_late = true`, `tardy_minutes = 20`,
  `scheduled_start_at` set.

## Test 3 — Repeat lateness → coaching case

To force this without waiting days, run this in the SQL console:

```sql
-- Forge two prior late clock-ins in the rolling window
INSERT INTO workforce_clock_events (
  tenant_id, employee_id, event_type, event_time,
  is_late, tardy_minutes, scheduled_start_at
)
SELECT
  (SELECT id FROM tenants WHERE slug = 'cummin'),
  YOUR_TEST_EMPLOYEE_ID,
  'clock_in',
  now() - (i || ' days')::interval,
  true,
  10,
  now() - (i || ' days')::interval
FROM generate_series(1, 2) AS i;
```

Then redo the late clock-in (Test 2 again — reset briefing first).

✅ **Verify:** kiosk message changes to
`...that's 3 times in the last 30 days. Your manager has been notified
and a coaching case has been opened.`

Open `/admin/workforce/cases` — you should see a new **coaching** case
titled "Repeat lateness — 3 times in 30 days" linked to the test employee.

## Test 4 — Manager quick-log (praise + concern)

Go to `/admin/workforce/employees`. On your test employee's row, click the
**+ icon** (next to the pencil).

### Praise:
1. Pick "Praise / kudos"
2. Reason: "Reliable / on time"
3. Click **Send praise**
4. ✅ **Verify:** modal closes, no error.
5. Open `/admin/workforce/recognition` — kudos should appear in the feed.

### Concern:
1. Reopen quick-log on same employee.
2. Pick "Concern"
3. Category: "Quality of work"
4. Description: "Test concern — please ignore"
5. Click **Log concern**
6. ✅ **Verify:** modal closes.
7. Open `/admin/workforce/cases` → new **concern** case appears.

## Test 5 — Daily approval gate

The daily-approval gate blocks today's clock-in until yesterday's hours
are approved. To force the scenario:

```sql
-- Make yesterday's clock_in event for the test employee (assuming there
-- isn't one). Skip if you already clocked in yesterday in the system.
INSERT INTO workforce_clock_events (tenant_id, employee_id, event_type, event_time)
VALUES (
  (SELECT id FROM tenants WHERE slug = 'cummin'),
  YOUR_TEST_EMPLOYEE_ID,
  'clock_in',
  (now()::date - 1) + INTERVAL '8 hours'
), (
  (SELECT id FROM tenants WHERE slug = 'cummin'),
  YOUR_TEST_EMPLOYEE_ID,
  'clock_out',
  (now()::date - 1) + INTERVAL '17 hours'
);
```

Try to clock in via the kiosk again (after clocking out from prior tests).
- ✅ **Verify:** error appears: "Approve yesterday's time before clocking in today."

Now go to the **employee app** at `/employee/clock` (logged in as that
employee, not on the kiosk):
- ✅ **Verify:** A blue card titled **"Approve yesterday's time"** appears
  with an "8h" total. Click **Looks right — approve**.
- ✅ **Verify:** card disappears. Now retry the kiosk → clock-in succeeds.

## Test 6 — Dispute the day

Same as Test 5 but click **There's a problem** instead. Enter "I worked
until 7pm, not 5pm" → Submit.
- ✅ **Verify:** card switches to disputed state ("waiting on manager").
- Kiosk clock-in is still blocked, but with a different message.
- Open `/admin/workforce/approvals` → Daily Disputes tab → dispute appears.
- Click "Edit hours & resolve", change regular_hours to 10, save & approve.
- ✅ **Verify:** dispute disappears from admin list. Employee app card
  also clears.

## Test 7 — Briefing edit & re-record

In `/admin/workforce/briefings`, click the pencil icon on your video
briefing.
- ✅ **Verify:** modal opens pre-filled.
- Click "Record now" → record a new 5s clip → "Use this video" → wait for
  "Mux video ready".
- Click **Save changes**.
- Reset the completion (amber ↺), then re-trigger via the kiosk.
- ✅ **Verify:** the new video plays.

## Test 8 — Active/inactive toggle

In `/admin/workforce/briefings`, click the green **Active** pill on the
seeded "Daily Equipment Checkout".
- ✅ **Verify:** pill flips to gray **Inactive**.
- Reset completions on the video briefing → kiosk PIN.
- ✅ **Verify:** **only the video briefing pops up**, not the equipment
  checklist.
- Toggle "Daily Equipment Checkout" back to Active.

## Test 9 — Time off request

Logged in as employee at `/employee/time-off`:
1. Click **Request time off**.
2. Pick a date range, leave_type = vacation, reason = "Test request".
3. Submit.

Logged in as admin at `/admin/workforce/approvals` → Time Off tab:
- ✅ **Verify:** request appears.
- Click **Approve**.
- ✅ **Verify:** disappears from pending list.

## Test 10 — Employee dashboard branding & widgets

As employee at `/employee`:

- ✅ **Verify:** logo + tenant name appear in greeting row.
- ✅ **Verify:** tenure pill shows "X years, Y months at Cummin Landscape Supply".
- ✅ **Verify:** "Earned Today" tile shows `$0.00` initially, jumps to a
  positive amount after clocking in (refresh after 1 minute of being
  clocked in).
- ✅ **Verify:** if you've had 3+ on-time clock-ins in a row, the
  emerald streak banner appears.

## Test 11 — Briefings page mission/values

As employee at `/employee/briefings`:

- ✅ **Verify:** indigo banner at top shows "Our mission" + the statement
  + the three value tags.
- ✅ **Verify:** tag tooltip shows the description on hover.

---

## Cron jobs (manual verification)

The two workforce crons are scheduled in `vercel.json`. Manually trigger
them with `curl` to verify:

```bash
# Daily approvals SMS reminders
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://chief-analytics-officer.vercel.app/api/cron/daily-approvals

# Daily behavior loop (no-show, perfect day, weekly/monthly)
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://chief-analytics-officer.vercel.app/api/cron/workforce-behavior
```

Both should return `{ ok: true, ... }` with summaries per tenant.

---

## Reset / cleanup

After testing, if you want a clean slate:

```sql
-- Wipe the test employee's clock events
DELETE FROM workforce_clock_events WHERE employee_id = YOUR_TEST_ID;

-- Wipe their briefing completions
DELETE FROM workforce_briefing_completions WHERE employee_id = YOUR_TEST_ID;

-- Wipe auto-created cases / kudos
DELETE FROM workforce_cases WHERE employee_id = YOUR_TEST_ID AND ai_generated = true;
DELETE FROM workforce_recognition WHERE to_employee_id = YOUR_TEST_ID AND ai_generated = true;

-- Wipe daily approval entries
DELETE FROM workforce_timesheet_entries WHERE employee_id = YOUR_TEST_ID;
DELETE FROM workforce_timesheets WHERE employee_id = YOUR_TEST_ID;

-- Wipe time-off requests
DELETE FROM workforce_time_off_requests WHERE employee_id = YOUR_TEST_ID;
```

To wipe and re-create the employee entirely:
```sql
DELETE FROM workforce_employees WHERE id = YOUR_TEST_ID;
-- Cascading FKs handle the related rows
```

---

## Common gotchas

| Symptom | Cause | Fix |
|---------|-------|-----|
| "Mux credentials not configured" when recording | Missing env vars | Add `MUX_TOKEN_ID` + `MUX_TOKEN_SECRET` to Vercel + redeploy |
| Briefing video shows blank player | Old code path (pre-`6188a63`) | Hard-refresh; player now uses `@mux/mux-player-react` |
| Briefing not popping up after acknowledging once today | Recurring reset is daily; you already completed it today | Use the amber ↺ button on admin briefings page |
| Briefing not popping up at all | `briefing_type='daily'` with no `scheduled_date` (pre-fix) | Edit briefing → change Schedule to Recurring |
| Connection error on clock-in | Migration 037 or 039 not applied | Run the migrations |
| "Approve yesterday's time" never goes away | Approval was made by a different employee account | Log in as the right employee in the employee app |
| Late warning never fires | No published schedule for the employee on that date | Schedule them in `/admin/workforce/schedules` |
| Kiosk shows clock-IN briefings when employee is already clocked in | Stale browser cache | Hit "Cancel" → re-enter PIN; the API has `force-dynamic` so the data is always fresh on a new fetch |

---

## Smoke-test checklist (1-pager)

For someone running the full test in 45 minutes:

- [ ] Migrations 037–040 applied
- [ ] Mux env vars set
- [ ] Test employee created (PIN, hire_date, pay_rate, location)
- [ ] Branding configured (logo, mission, 3 values)
- [ ] Video briefing recorded + active
- [ ] Today's schedule created
- [ ] Test 1: kiosk happy path
- [ ] Test 2: late warning
- [ ] Test 3: 3-late coaching case
- [ ] Test 4: praise + concern logged
- [ ] Test 5: daily approval gate
- [ ] Test 6: dispute resolved
- [ ] Test 7: edit briefing + re-record
- [ ] Test 8: active/inactive toggle
- [ ] Test 9: time-off request
- [ ] Test 10: dashboard branding + widgets
- [ ] Test 11: briefings mission/values banner
- [ ] Cron jobs return `ok: true`
