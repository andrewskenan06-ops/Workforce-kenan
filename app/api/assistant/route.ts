// /api/assistant — Personal Assistant API
// Parses natural language commands via Claude, creates tasks, sends emails, sets reminders
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';
import { getTenantContext } from '@/lib/tenant';
import { TEMPLATE_DEFAULTS, upsertTemplate, listTemplates } from '@/lib/workforce/sms-templates';

const BASE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'http://localhost:3000';

// Known contacts for quick lookup
const CONTACTS: Record<string, string> = {
  'ariel':   'agibbs@cumminls.com',
  'donyal':  'donyal@cumminls.com',
  'matthew': 'matthew@cumminls.com',
  'justin':  'matthew@cumminls.com', // owner
  'info':    'info@cumminls.com',
};

// ─── Claude call ─────────────────────────────────────────────────
async function askClaude(system: string, user: string): Promise<string> {
  const ctx = await getTenantContext();
  const result = await callAnthropic({
    feature: 'assistant.parse_command',
    model: 'claude-sonnet-4-20250514',
    max_tokens: 2000,
    system,
    messages: [{ role: 'user', content: user }],
    tenantId: ctx?.tenant.id,
    userId: ctx?.userId,
  });
  return result.text || '';
}

// ─── Parse a command using Claude ────────────────────────────────
interface ParsedAction {
  type: 'sign' | 'email' | 'sms' | 'sms_template' | 'reminder' | 'todo' | 'list' | 'complete' | 'ap_query' | 'unknown';
  title: string;
  description?: string;
  // sign
  signText?: string;
  signSize?: string;
  signQuantity?: number;
  // email
  emailTo?: string;
  emailSubject?: string;
  emailBody?: string;
  // sms (ad-hoc)
  smsTo?: string;       // name or E.164 phone — server resolves names via workforce_employees
  smsBody?: string;
  // sms_template (edit tenant template)
  templateKey?: string;
  templateTitle?: string;
  templateBody?: string;
  // reminder
  remindAt?: string; // ISO date string
  // todo
  dueDate?: string;
  priority?: string;
  assignedTo?: string;
  // ap_query
  apAction?: 'dashboard' | 'bills_due' | 'ap_aging' | 'pos_pending' | 'vendor_lookup' | 'recon_status';
  vendorFilter?: string;
  // response
  response: string; // What to tell the user
}

async function parseCommand(command: string): Promise<ParsedAction> {
  const today = new Date().toISOString().split('T')[0];

  const templateCatalog = TEMPLATE_DEFAULTS
    .map((t) => `  - ${t.key}: ${t.label} — vars: ${t.variables.map((v) => `{{${v.name}}}`).join(', ') || '(none)'}`)
    .join('\n');

  const system = `You are a personal assistant for Justin at Cummin Landscape Supply.
Parse the user's command and return a JSON object describing the action to take.

Today's date is ${today}.

Known contacts: ariel (agibbs@cumminls.com), donyal (donyal@cumminls.com), matthew (matthew@cumminls.com), info (info@cumminls.com)

Return ONLY valid JSON with these fields:
{
  "type": "sign" | "email" | "sms" | "sms_template" | "reminder" | "todo" | "list" | "complete" | "ap_query" | "unknown",
  "title": "short task title",
  "description": "fuller description if needed",
  "signText": "text for the sign (if type=sign)",
  "signSize": "dimensions like 24x36, 18x24, 4x8 ft, etc. (if type=sign)",
  "signQuantity": number (if type=sign, default 1),
  "emailTo": "email address (if type=email) — resolve names to addresses from the known contacts list",
  "emailSubject": "subject line (if type=email)",
  "emailBody": "email body content (if type=email) — write a professional email",
  "smsTo": "recipient name OR raw phone number (if type=sms) — names are resolved server-side against the employee roster, so just pass the first name as the user said it",
  "smsBody": "the SMS body to send (if type=sms) — keep under 320 chars, plain text, no greeting/signature unless asked",
  "templateKey": "one of the catalog keys below (if type=sms_template)",
  "templateTitle": "new title for the template (if type=sms_template) — omit to keep the existing one",
  "templateBody": "new body for the template (if type=sms_template), can include {{var}} placeholders from the catalog",
  "remindAt": "ISO datetime string (if type=reminder) — calculate from today",
  "dueDate": "ISO date string if a due date is mentioned",
  "priority": "low | normal | high | urgent",
  "assignedTo": "person name if mentioned",
  "apAction": "dashboard | bills_due | ap_aging | pos_pending | vendor_lookup | recon_status (if type=ap_query)",
  "vendorFilter": "vendor name to filter by (if type=ap_query and looking up a specific vendor)",
  "response": "A brief, friendly confirmation of what you understood and what action you're taking"
}

For SIGN requests: the user wants physical signs made. Extract the text content, dimensions/size, quantity, and if they want it emailed to someone (often a sign shop or team member).

For EMAIL requests: compose a professional email. If they say "email to ariel" resolve to the known contact.

For SMS requests (type=sms): triggered by "text X", "send X a text", "sms X", "shoot X a text". Keep smsBody short and natural — texting tone, not email tone. Pass the recipient's name in smsTo exactly as the user said it; if the user gave a raw phone number, pass that instead. Do NOT invent a phone.

For SMS_TEMPLATE requests (type=sms_template): the user wants to author / change one of the tenant's workforce SMS templates. Available catalog keys (these are the ONLY allowed templateKey values):
${templateCatalog}
Triggered by "change the time off approval template", "update schedule published SMS", "make the briefing reminder say X". Pick the closest matching key; if it's ambiguous, set type="unknown" and ask which template in the response. Preserve helpful {{var}} placeholders when rewriting the body.

For REMINDER requests: parse the time. "tomorrow" = tomorrow 9am, "next week" = next Monday 9am, "in 2 hours" = 2 hours from now, specific dates as given.

For TODO requests: general tasks, action items, to-do list items.

For LIST requests: user wants to see their tasks/reminders.

For COMPLETE requests: user wants to mark something as done (look for task references).

For AP_QUERY requests: the user is asking about accounts payable, bills, invoices, purchase orders, vendor balances, or bank reconciliation. Use these apAction values:
- "dashboard": General AP overview (bills due, aging summary, overdue). Triggered by "what do we owe", "AP summary", "bills overview", "accounts payable status"
- "bills_due": List of pending/overdue bills. Triggered by "what bills are due", "overdue bills", "upcoming payments", "bills this week"
- "ap_aging": AP aging report by vendor. Triggered by "AP aging", "vendor aging", "how old are our payables"
- "pos_pending": Purchase orders waiting for bills. Triggered by "POs pending bills", "unbilled POs", "what POs need bills", "received but not billed"
- "vendor_lookup": Look up a specific vendor's AP status. Triggered by "what do we owe [vendor]", "Luck Stone balance", "[vendor] bills". Set vendorFilter to the vendor name.
- "recon_status": Bank reconciliation status. Triggered by "reconciliation status", "bank recon progress", "what's been reconciled"

Return ONLY JSON, no markdown.`;

  const response = await askClaude(system, command);
  try {
    const cleaned = response.replace(/```json\s*\n?/g, '').replace(/```\s*$/g, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return {
      type: 'unknown',
      title: command.substring(0, 100),
      response: "I didn't quite understand that. Try something like:\n- \"Create a sign saying No Trucks Beyond This Point, 24x36\"\n- \"Email Ariel about the delivery schedule\"\n- \"Remind me to call the sign shop tomorrow\"\n- \"Add task: order new loader tires\"",
    };
  }
}

// ─── AP Query execution ─────────────────────────────────────────
async function executeAPQuery(action: ParsedAction): Promise<any> {
  const apAction = action.apAction || 'dashboard';
  const vendor = action.vendorFilter || '';

  switch (apAction) {
    case 'dashboard': {
      const res = await fetch(`${BASE_URL}/api/ap-management?action=dashboard`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'AP dashboard query failed');

      // Summarize for the user
      const aging = data.ap_aging || [];
      const bills = data.bills_due || {};
      const overdue = bills.overdue || [];
      const dueThisWeek = bills.due_this_week || [];

      let summary = '**AP Dashboard Summary**\n\n';

      // Aging buckets
      if (aging.length > 0) {
        summary += '**AP Aging:**\n';
        for (const bucket of aging) {
          summary += `- ${bucket.aging_bucket}: $${Math.abs(Number(bucket.total_amount || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} (${bucket.transaction_count} txns)\n`;
        }
        summary += '\n';
      }

      // Overdue
      if (overdue.length > 0) {
        summary += `**Overdue Bills (${overdue.length}):**\n`;
        for (const b of overdue.slice(0, 5)) {
          summary += `- ${b.vendor_name}: $${Number(b.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} — due ${b.due_date}${b.invoice_number ? ` (Inv: ${b.invoice_number})` : ''}\n`;
        }
        if (overdue.length > 5) summary += `  _...and ${overdue.length - 5} more_\n`;
        summary += '\n';
      }

      // Due this week
      if (dueThisWeek.length > 0) {
        summary += `**Due This Week (${dueThisWeek.length}):**\n`;
        for (const b of dueThisWeek.slice(0, 5)) {
          summary += `- ${b.vendor_name}: $${Number(b.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} — due ${b.due_date}\n`;
        }
        summary += '\n';
      }

      // POs pending bills
      const pending = data.pending_bills;
      if (pending && pending.count > 0) {
        summary += `**Received — Pending Bills:** ${pending.count} receipts totaling $${Number(pending.total_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
        if (pending.vendors?.length > 0) {
          for (const v of pending.vendors.slice(0, 5)) {
            summary += `  - ${v.vendor_name}: ${v.count} receipts ($${Number(v.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })})\n`;
          }
        }
        summary += '\n';
      }

      return { summary, raw: data };
    }

    case 'bills_due': {
      const res = await fetch(`${BASE_URL}/api/agent/autopilot?action=bills&status=pending&limit=25`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Bills query failed');

      let summary = '**Bills Due**\n\n';
      const overview = data.overview || {};

      if (overview.overdue) {
        summary += `**Overdue:** ${overview.overdue.count} bills totaling $${Number(overview.overdue.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
      }
      if (overview.dueThisWeek) {
        summary += `**Due This Week:** ${overview.dueThisWeek.count} bills totaling $${Number(overview.dueThisWeek.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
      }
      if (overview.totalPending) {
        summary += `**Total Pending:** ${overview.totalPending.count} bills totaling $${Number(overview.totalPending.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
      }

      summary += '\n**Pending Bills:**\n';
      for (const b of (data.bills || []).slice(0, 10)) {
        summary += `- ${b.vendor_name}: $${Number(b.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}${b.due_date ? ` — due ${b.due_date}` : ''}${b.invoice_number ? ` (Inv: ${b.invoice_number})` : ''}\n`;
      }

      return { summary, raw: data };
    }

    case 'ap_aging': {
      const res = await fetch(`${BASE_URL}/api/ap-management?action=ap_aging`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'AP aging query failed');

      let summary = '**AP Aging Report**\n\n';
      const totals = data.totals || {};
      summary += `| Bucket | Amount |\n|--------|--------|\n`;
      summary += `| Current | $${Math.abs(Number(totals.current_amount || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} |\n`;
      summary += `| 31-60 days | $${Math.abs(Number(totals.days_31_60 || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} |\n`;
      summary += `| 61-90 days | $${Math.abs(Number(totals.days_61_90 || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} |\n`;
      summary += `| 90+ days | $${Math.abs(Number(totals.days_90_plus || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} |\n`;
      summary += `| **Total** | **$${Math.abs(Number(totals.total_balance || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}** |\n\n`;

      summary += '**Top Vendors:**\n';
      for (const v of (data.vendors || []).slice(0, 10)) {
        summary += `- ${v.vendor_name}: $${Math.abs(Number(v.total_balance || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })} (${v.transaction_count} txns)\n`;
      }

      return { summary, raw: data };
    }

    case 'pos_pending': {
      const res = await fetch(`${BASE_URL}/api/ap-management?action=pos_pending_bills&limit=25`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'POs pending query failed');

      let summary = '**Received — Pending Bills**\n\n';

      // Totals
      if (data.totals) {
        summary += `**Total:** ${data.totals.count} receipts, $${Number(data.totals.receipt_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} received (PO value: $${Number(data.totals.po_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })})\n\n`;
      }

      // By vendor
      const summaryData = data.summary || [];
      if (summaryData.length > 0) {
        summary += '**By Vendor:**\n';
        for (const s of summaryData.slice(0, 8)) {
          summary += `- ${s.vendor_name}: ${s.receipt_count} receipts, $${Number(s.total_receipt_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
        }
        summary += '\n';
      }

      // Individual receipts
      const receipts = data.receipts || [];
      summary += '**Recent Receipts:**\n';
      for (const r of receipts.slice(0, 10)) {
        const amt = Number(r.amount || r.po_total || 0);
        summary += `- PO# ${r.po_number || '—'} — ${r.vendor_name}: $${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
        if (r.receive_date) summary += ` (rcvd ${r.receive_date})`;
        if (r.truck) summary += ` [${r.truck}]`;
        if (r.ticket_number) summary += ` Tkt: ${r.ticket_number}`;
        summary += '\n';
      }
      if (receipts.length > 10) {
        summary += `  _...and ${receipts.length - 10} more_\n`;
      }

      return { summary, raw: data };
    }

    case 'vendor_lookup': {
      const res = await fetch(`${BASE_URL}/api/ap-management?action=vendor_bills&vendor=${encodeURIComponent(vendor)}&days=90&limit=25`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Vendor lookup failed');

      let summary = `**Vendor AP: ${vendor || 'All'}**\n\n`;
      const bills = data.bills || [];
      let total = 0;

      for (const b of bills.slice(0, 15)) {
        total += Number(b.amount || 0);
        summary += `- ${b.date} | ${b.document_number || '—'} | ${b.vendor_name} | $${Number(b.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}${b.memo ? ` — ${b.memo}` : ''}\n`;
      }
      summary += `\n**Total (last 90 days):** $${Math.abs(total).toLocaleString('en-US', { minimumFractionDigits: 2 })} across ${bills.length} transactions\n`;

      return { summary, raw: data };
    }

    case 'recon_status': {
      const res = await fetch(`${BASE_URL}/api/ap-management?action=recon_sessions`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Recon status query failed');

      let summary = '**Bank Reconciliation Status**\n\n';
      const sessions = data.sessions || [];

      if (sessions.length === 0) {
        summary += 'No reconciliation sessions found. Upload a bank statement CSV at /command-center/bank-reconciliation to get started.\n';
      } else {
        for (const s of sessions.slice(0, 5)) {
          const pct = s.total_transactions > 0 ? Math.round((s.matched_count / s.total_transactions) * 100) : 0;
          summary += `- **${s.account_name}** (${s.statement_date || '—'}): ${s.matched_count}/${s.total_transactions} matched (${pct}%) — ${s.status === 'completed' ? 'Complete' : 'In Progress'}\n`;
        }
      }

      return { summary, raw: data };
    }

    default:
      return { summary: 'Unknown AP query type.', raw: {} };
  }
}

// ─── Execute actions ─────────────────────────────────────────────

async function createTask(action: ParsedAction): Promise<any> {
  const result = await sql`
    INSERT INTO assistant_tasks (
      type, status, title, description,
      sign_text, sign_size, sign_quantity,
      email_to, email_subject, email_body,
      sms_to, sms_body,
      remind_at, due_date, priority, assigned_to
    ) VALUES (
      ${action.type},
      'pending',
      ${action.title},
      ${action.description || null},
      ${action.signText || null},
      ${action.signSize || null},
      ${action.signQuantity || null},
      ${action.emailTo || null},
      ${action.emailSubject || null},
      ${action.emailBody || null},
      ${action.smsTo || null},
      ${action.smsBody || null},
      ${action.remindAt || null},
      ${action.dueDate || null},
      ${action.priority || 'normal'},
      ${action.assignedTo || null}
    )
    RETURNING *
  `;
  return result[0];
}

// Resolve a recipient string to an E.164 phone. Accepts a raw phone (with or
// without punctuation) or a name that matches a workforce employee's first /
// preferred / full name (case-insensitive). Returns null if nothing matches.
async function resolveSmsRecipient(tenantId: string | undefined, recipient: string): Promise<{ phone: string; name: string } | null> {
  const trimmed = recipient.trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 10) {
    const phone = digits.length === 10 ? `+1${digits}` : digits.startsWith('+') ? digits : `+${digits}`;
    return { phone, name: trimmed };
  }

  if (!tenantId) return null;

  const lower = trimmed.toLowerCase();
  const rows = (await sql`
    SELECT first_name, preferred_name, last_name, phone
    FROM workforce_employees
    WHERE tenant_id = ${tenantId}
      AND phone IS NOT NULL
      AND employment_status = 'active'
      AND (
        LOWER(first_name) = ${lower}
        OR LOWER(preferred_name) = ${lower}
        OR LOWER(first_name || ' ' || last_name) = ${lower}
      )
    LIMIT 1
  `) as Array<{ first_name: string; preferred_name: string | null; last_name: string; phone: string }>;

  const hit = rows[0];
  if (!hit || !hit.phone) return null;

  const raw = hit.phone.replace(/\D/g, '');
  const phone = raw.length === 10 ? `+1${raw}` : raw.startsWith('+') ? hit.phone : `+${raw}`;
  return { phone, name: hit.preferred_name || hit.first_name };
}

async function sendSms(to: string, body: string): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from) return { ok: false, error: 'Twilio not configured' };
  try {
    const twilio = require('twilio')(sid, token);
    const msg = await twilio.messages.create({ body, from, to });
    return { ok: true, sid: msg.sid };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function sendEmail(to: string, subject: string, body: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/api/sync/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send',
        mailbox: 'matthew@cumminls.com',
        to,
        subject,
        content: body,
      }),
    });
    const data = await res.json();
    return data.success === true;
  } catch (e) {
    console.error('Send email error:', e);
    return false;
  }
}

async function getTasks(filter?: string): Promise<any[]> {
  if (filter === 'done') {
    return sql`
      SELECT * FROM assistant_tasks WHERE status = 'done'
      ORDER BY completed_at DESC LIMIT 20
    `;
  }
  // Default: active tasks
  return sql`
    SELECT * FROM assistant_tasks
    WHERE status IN ('pending', 'in_progress')
    ORDER BY
      CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      CASE WHEN remind_at IS NOT NULL AND remind_at <= NOW() THEN 0 ELSE 1 END,
      created_at DESC
    LIMIT 50
  `;
}

async function getDueReminders(): Promise<any[]> {
  return sql`
    SELECT * FROM assistant_tasks
    WHERE type = 'reminder'
      AND status = 'pending'
      AND remind_at IS NOT NULL
      AND remind_at <= NOW()
      AND reminder_sent = false
    ORDER BY remind_at ASC
  `;
}

// ═══════════════════════════════════════════════════════════════════
// GET — List tasks and check reminders
// ═══════════════════════════════════════════════════════════════════
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'tasks';

  try {
    switch (action) {
      case 'tasks': {
        const filter = searchParams.get('filter') || 'active';
        const tasks = await getTasks(filter);
        const reminders = await getDueReminders();
        return NextResponse.json({ success: true, tasks, dueReminders: reminders });
      }

      case 'reminders': {
        const reminders = await getDueReminders();
        return NextResponse.json({ success: true, reminders });
      }

      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Assistant GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// ═══════════════════════════════════════════════════════════════════
// POST — Process a command
// ═══════════════════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action, command, taskId } = body;

    // ── Process natural language command ──
    if (action === 'command' && command) {
      const parsed = await parseCommand(command);

      let task = null;
      let emailSent = false;

      switch (parsed.type) {
        case 'sign':
        case 'todo':
        case 'reminder': {
          task = await createTask(parsed);
          break;
        }

        case 'email': {
          // Create the task AND send the email
          task = await createTask(parsed);
          if (parsed.emailTo && parsed.emailSubject && parsed.emailBody) {
            emailSent = await sendEmail(parsed.emailTo, parsed.emailSubject, parsed.emailBody);
            if (emailSent) {
              await sql`
                UPDATE assistant_tasks SET email_sent = true, status = 'done', completed_at = NOW()
                WHERE id = ${task.id}
              `;
              task.email_sent = true;
              task.status = 'done';
            }
          }
          break;
        }

        case 'sms': {
          const ctx = await getTenantContext();
          const resolved = parsed.smsTo
            ? await resolveSmsRecipient(ctx?.tenant.id, parsed.smsTo)
            : null;

          task = await createTask(parsed);

          if (!resolved) {
            return NextResponse.json({
              success: false,
              type: 'sms',
              response: parsed.smsTo
                ? `I couldn't find a phone number for "${parsed.smsTo}". Add them in the employee roster (with a phone), or give me an E.164 number like +14045551234.`
                : 'Who should I text? Tell me the person\'s name or a phone number.',
              task,
              duration: `${Date.now() - startTime}ms`,
            });
          }

          if (!parsed.smsBody) {
            return NextResponse.json({
              success: false,
              type: 'sms',
              response: 'What should the text say?',
              task,
              duration: `${Date.now() - startTime}ms`,
            });
          }

          const result = await sendSms(resolved.phone, parsed.smsBody);
          if (result.ok) {
            await sql`
              UPDATE assistant_tasks
              SET sms_sent = true, status = 'done', completed_at = NOW(),
                  sms_to = ${`${resolved.name} (${resolved.phone})`}
              WHERE id = ${task.id}
            `;
            task.sms_sent = true;
            task.sms_to = `${resolved.name} (${resolved.phone})`;
            task.status = 'done';
          } else {
            return NextResponse.json({
              success: false,
              type: 'sms',
              response: `Couldn't send the text: ${result.error}`,
              task,
              duration: `${Date.now() - startTime}ms`,
            });
          }
          break;
        }

        case 'sms_template': {
          const ctx = await getTenantContext();
          if (!ctx) {
            return NextResponse.json({
              success: false,
              type: 'sms_template',
              response: 'I need a tenant context to update templates — please sign in.',
              duration: `${Date.now() - startTime}ms`,
            });
          }
          const key = parsed.templateKey || '';
          const allowed = new Set(TEMPLATE_DEFAULTS.map((t) => t.key));
          if (!allowed.has(key)) {
            return NextResponse.json({
              success: false,
              type: 'sms_template',
              response: `I don't have a template with key "${key}". Available: ${TEMPLATE_DEFAULTS.map((t) => t.key).join(', ')}.`,
              duration: `${Date.now() - startTime}ms`,
            });
          }

          // Need both fields to upsert — pull current values for whichever wasn't provided.
          const all = await listTemplates(ctx.tenant.id);
          const current = all.find((t) => t.key === key)!;
          const newTitle = parsed.templateTitle?.trim() || current.title;
          const newBody = parsed.templateBody?.trim() || current.body;

          await upsertTemplate(ctx.tenant.id, key, newTitle, newBody, ctx.userId);

          return NextResponse.json({
            success: true,
            type: 'sms_template',
            response: `${parsed.response}\n\n**${current.label}** is now:\n_${newTitle}_\n${newBody}`,
            duration: `${Date.now() - startTime}ms`,
          });
        }

        case 'ap_query': {
          try {
            const apResult = await executeAPQuery(parsed);
            return NextResponse.json({
              success: true,
              type: 'ap_query',
              response: parsed.response,
              apData: apResult.summary,
              raw: apResult.raw,
              duration: `${Date.now() - startTime}ms`,
            });
          } catch (apErr: any) {
            return NextResponse.json({
              success: false,
              type: 'ap_query',
              response: `AP query failed: ${apErr.message}`,
              duration: `${Date.now() - startTime}ms`,
            });
          }
        }

        case 'list': {
          const tasks = await getTasks();
          return NextResponse.json({
            success: true,
            type: 'list',
            response: parsed.response,
            tasks,
            duration: `${Date.now() - startTime}ms`,
          });
        }

        case 'complete': {
          // Try to find and complete the referenced task
          // For now, complete the most recent pending task matching the title keywords
          const keyword = parsed.title.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
          if (keyword) {
            await sql`
              UPDATE assistant_tasks
              SET status = 'done', completed_at = NOW(), updated_at = NOW()
              WHERE id = (
                SELECT id FROM assistant_tasks
                WHERE status IN ('pending', 'in_progress')
                  AND LOWER(title) LIKE ${'%' + keyword + '%'}
                ORDER BY created_at DESC
                LIMIT 1
              )
            `;
          }
          break;
        }

        default:
          break;
      }

      return NextResponse.json({
        success: true,
        type: parsed.type,
        response: parsed.response,
        task,
        emailSent,
        duration: `${Date.now() - startTime}ms`,
      });
    }

    // ── Update task status ──
    if (action === 'update' && taskId) {
      const { status, notes } = body;
      if (status === 'done') {
        await sql`
          UPDATE assistant_tasks
          SET status = 'done', completed_at = NOW(), updated_at = NOW(), notes = COALESCE(${notes || null}, notes)
          WHERE id = ${taskId}
        `;
      } else {
        await sql`
          UPDATE assistant_tasks
          SET status = ${status}, updated_at = NOW(), notes = COALESCE(${notes || null}, notes)
          WHERE id = ${taskId}
        `;
      }
      return NextResponse.json({ success: true, action: 'update', taskId });
    }

    // ── Delete task ──
    if (action === 'delete' && taskId) {
      await sql`DELETE FROM assistant_tasks WHERE id = ${taskId}`;
      return NextResponse.json({ success: true, action: 'delete', taskId });
    }

    return NextResponse.json({ error: 'Invalid request. Provide action + command or taskId.' }, { status: 400 });
  } catch (error: any) {
    console.error('Assistant POST error:', error);
    return NextResponse.json({ error: error.message, duration: `${Date.now() - startTime}ms` }, { status: 500 });
  }
}
