# Workforce Platform — One-Pager

**The pitch in one sentence:** an AI-assisted operations + HR manager that lives inside the same app the team uses to clock in, watch the daily briefing, see their schedule, request time off, and earn rewards — so culture, accountability, and payroll all run from the same loop instead of five disconnected tools.

---

## What it does

The Workforce Platform is one system that **runs the people side of a company**: time clock, training, incentives, payroll, coaching, attendance enforcement, infractions, benefits, scheduling, and standards. It replaces the 5–10 separate apps a typical operation cobbles together (when clocking in / out, watching safety videos, getting paid, requesting time off, and getting coached are each in a different place).

The wedge that makes it all hang together: **briefings and personal tasks gate the clock**. You can't clock in until you've watched today's video and acknowledged it. That single rule is what turns a culture or safety message from a poster on the wall into something every employee actually engages with daily.

---

## Where it runs

| Surface | Device | Who | What lives there |
|---------|--------|-----|------------------|
| **Kiosk** (`/clock-in`) | **iPad** at the yard | Every employee | Clock in/out only — PIN entry, briefing gate, personal-task gate, lunch/break pause. Paired-device gated (`role='clock_terminal'`). |
| **Employee app** (`/employee/*`) | **Personal phone** | Each employee | Everything else — schedule, briefings, time-off, pay, benefits, tasks, credentials, points/rewards. Mobile-first layout. |
| **Admin** (`/admin/workforce/*`) | **Desktop** (mobile OK) | Manager / owner | Scheduling, approvals, payroll, briefing CRUD, behavior cases, incentive admin, branding. |
| **SMS** | Whatever phone the employee has | Each employee | Schedule changes, time-off decisions, briefing reminders, missed-punch reminders. Sent in **parallel** with in-app push so the message always lands even if the app isn't open. Templates live in `workforce_sms_templates` per tenant. |

The split is deliberate: the iPad is a shared, controlled environment (good for enforcing the briefing/task gate). The phone is where the employee lives the rest of the day. SMS is the backup channel that guarantees delivery.

---

## Who uses it, and how

### The employee (mobile-first)
1. Walks up to the kiosk OR opens the employee app on their phone
2. Sees today's briefing — must watch + interact (quiz / acknowledge / checklist)
3. Sees their personal tasks (admin- or AI-assigned to-dos) — must complete the gated ones
4. Clocks in (geo-verified). If they're punching outside their scheduled shift, they get a "Confirm" prompt and the punch is flagged for admin review
5. During the day: takes lunch / break (pauses the clock), sees their live hours + earnings, sees their schedule for the week, sees PTO balance, sees incentive points
6. Approves yesterday's hours ("Looks right" or "There's a problem") before today's clock-in is allowed
7. Requests time off, picks benefits, downloads pay stubs, sees their credentials and expiry dates, all from the same portal

### The manager / admin
1. Builds the schedule (or lets the system auto-fill Mon–Fri shifts from business hours)
2. Reviews the dispute queue, the late / no-show / left-early queue, the time-off queue, the benefits enrollment queue, the incentive redemption queue
3. Issues kudos or warnings with one tap — those flow into the employee's case file
4. Sees the live "who's on the clock right now / who was scheduled but hasn't punched / overtime exposure this week" dashboard
5. Approves timesheets daily so payroll just runs at the end of the period
6. Posts briefings, drops a personal task on one person ("read this policy by Friday"), publishes a company event

### The AI assistant (woven through every screen)
- **Drafts briefings** from the schedule, weather, recent safety incidents
- **Detects clock anomalies**: wrong location, unusual times, buddy-punch risk, lateness patterns
- **Auto-opens coaching cases** when a pattern emerges ("late 3 of last 10 shifts, all Mondays — root cause?")
- **Auto-awards kudos** on 5/25/45-day on-time streaks, perfect weeks, clean months
- **Approves clean timesheets**, flags the ones that need a human
- **Helps build schedules** that respect availability, PTO, certifications
- **Answers natural-language questions** in the manager's chat: "who hasn't done today's briefing?", "what's our OT exposure this week?", "who has a credential expiring this month?", "who is scheduled but hasn't punched in yet?"
- **Coaches the manager** — proactively surfaces what to talk about in 1:1s, who deserves recognition, who's drifting

---

## Why it matters — the daily loop

```
   ┌───────────────────────────────────────────────────────────┐
   │   BRIEFING / TASKS  →  CLOCK IN  →  WORK  →  CLOCK OUT    │
   │       ↑                                          ↓        │
   │   (admin posts /                          (auto-detect:   │
   │    AI drafts)                              late, early,   │
   │                                            unscheduled,   │
   │                                            no-show)       │
   │                                                  ↓        │
   │   APPROVE YESTERDAY  ←  COACHING / KUDOS  ←  PATTERN      │
   │   (employee + admin       (cases + recognition)           │
   │    both sign off)                                         │
   │            ↓                                              │
   │   TIMESHEET → PAYROLL → PAY STUB → POINTS / REWARDS       │
   └───────────────────────────────────────────────────────────┘
```

Every step writes to the same audit log. Every step is multi-tenant from day 1. Every step has AI-traceable metadata.

---

## What's shipped today

- Employee portal: clock, briefings, schedule, time-off, pay, benefits, tasks, documents, credentials, reviews, events, settings
- Kiosk: PIN login, hardware-keyboard support, briefing + personal-task gate, lunch/break pause-resume, paired-device role gating
- Admin: scheduling (multi-select, templates, auto-fill from business hours), daily timesheet approval, time-off approval, briefing CRUD, AI briefing drafting, SMS template editor, behavior cases, coaching, recognition, benefits admin, incentive program admin, branding, performance reviews
- Auto-loops: behavior cron (lateness / no-show / kudos), daily-approval reminders, auto-schedule cron, PTO anniversary reset
- AI: briefing generation, clock anomaly detection, conversational chat with workforce tools, crew health snapshot
- Multi-tenant: own logo / colors / mission / values / business hours / SMS templates / PTO cap per tenant
- Incentives: points-based rewards tied to clock-in, briefings, kudos, no-incident weeks → redeem for gift cards, PTO, cash bonus

## What's next

- Production metrics (trucks loaded, miles driven, bags produced, calls handled) → pay-for-output bonuses
- Employee HRIS self-service (W-4, direct deposit, tax docs)
- Native payroll engine (replaces Check.com pass-through, owns tax + filing)
- Schedule auto-optimization (AI assignment based on certifications + availability + history)
- NetSuite Payroll hours push (interim bridge until native payroll lands)
- Expanded coaching workflow — AI-drafted talking points, shared notes, follow-up tracking

---

## In one line, for the board

> *Workforce is how we turn "showing up to work" into a daily, audited interaction where the company's culture, standards, and pay all live in the same loop the employee already touches.*
