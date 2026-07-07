// Workforce notification service — SMS via Twilio, with in-app fallback.
//
// Every notification is logged to workforce_notifications for audit.
// SMS is only sent if:
//   1. TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_PHONE_NUMBER are set
//   2. The employee has a phone number
//   3. The employee's notification preferences allow it
//
// If Twilio is not configured, notifications are logged as 'app' channel only.

import { sql } from '@/lib/db';
import { renderTenantTemplate } from './sms-templates';

// Resolve a tenant-customized template (or fall back to a static default) and
// then dispatch via sendNotification. Keeps every notify* helper a one-liner.
async function sendTemplated(
  tenantId: string,
  employeeId: number,
  templateKey: string,
  category: string,
  vars: Record<string, string | null | undefined>,
  fallback: { title: string; body: string },
  opts: { channel?: 'sms' | 'app' | 'both'; referenceType?: string; referenceId?: number; aiTriggered?: boolean; aiTriggerReason?: string } = {},
): Promise<NotificationResult> {
  const rendered = await renderTenantTemplate(tenantId, templateKey, vars).catch(() => null);
  return sendNotification({
    tenantId,
    employeeId,
    category,
    title:   rendered?.title ?? fallback.title,
    message: rendered?.body  ?? fallback.body,
    channel: opts.channel ?? 'both',
    referenceType: opts.referenceType,
    referenceId: opts.referenceId,
    aiTriggered: opts.aiTriggered,
    aiTriggerReason: opts.aiTriggerReason,
  });
}

// Footer appended to every outbound SMS so employees always have a tappable
// jump-back-into-the-app link. Kept here (not in templates) so it can never
// be removed by editing a template, and so new templates inherit it for free.
const SMS_FOOTER = '\n\nEmployee Dashboard: https://chief-analytics-officer.vercel.app/employee/login';

// ── Twilio client (lazy init) ───────────────────────────────────────

let twilioClient: any = null;

function getTwilio(): { client: any; from: string } | null {
  // Kill switch — SMS is paused until we flip TWILIO_ENABLED=true in Vercel.
  // Notifications still log to workforce_notifications as 'app' channel,
  // so nothing about the in-app experience changes. Remove this gate (or
  // set the env var) when go-live is approved.
  if (process.env.TWILIO_ENABLED !== 'true') return null;

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from) return null;

  if (!twilioClient) {
    // Dynamic import to avoid breaking when twilio isn't installed
    try {
      const twilio = require('twilio');
      twilioClient = twilio(sid, token);
    } catch {
      console.warn('Twilio SDK not installed — SMS notifications disabled');
      return null;
    }
  }
  return { client: twilioClient, from };
}

// ── Send notification ───────────────────────────────────────────────

export interface SendNotificationInput {
  tenantId: string;
  employeeId: number;
  category: string;  // schedule, briefing, timeoff, payroll, credential, bulletin, clock
  title: string;
  message: string;
  channel?: 'sms' | 'app' | 'both';
  referenceType?: string;
  referenceId?: number;
  aiTriggered?: boolean;
  aiTriggerReason?: string;
}

interface NotificationResult {
  id: number;
  channel: string;
  status: string;
  sms_sid?: string;
  error?: string;
}

export async function sendNotification(input: SendNotificationInput): Promise<NotificationResult> {
  const channel = input.channel ?? 'both';

  // Get employee phone
  const empRows = (await sql`
    SELECT phone FROM workforce_employees WHERE tenant_id = ${input.tenantId} AND id = ${input.employeeId}
  `) as Array<{ phone: string | null }>;
  const phone = empRows[0]?.phone;

  // Check notification preferences
  const prefRows = (await sql`
    SELECT enabled FROM workforce_notification_prefs
    WHERE tenant_id = ${input.tenantId} AND employee_id = ${input.employeeId}
      AND channel = 'sms' AND (category = ${input.category} OR category = 'all')
    LIMIT 1
  `) as Array<{ enabled: boolean }>;
  const smsAllowed = prefRows.length === 0 || prefRows[0].enabled; // Default: allowed

  // Attempt SMS if requested and possible
  let smsStatus = 'skipped';
  let smsSid: string | null = null;
  let smsError: string | null = null;

  if ((channel === 'sms' || channel === 'both') && phone && smsAllowed) {
    const twilio = getTwilio();
    if (twilio) {
      try {
        const msg = await twilio.client.messages.create({
          body: `${input.title}\n${input.message}${SMS_FOOTER}`,
          from: twilio.from,
          to: phone,
        });
        smsSid = msg.sid;
        smsStatus = 'sent';
      } catch (err: unknown) {
        smsError = err instanceof Error ? err.message : String(err);
        smsStatus = 'failed';
      }
    } else {
      smsStatus = 'no_provider';
    }
  }

  // Log to workforce_notifications
  const logChannel = smsStatus === 'sent' ? 'sms' : 'app';
  const logStatus = smsStatus === 'sent' ? 'sent' : smsStatus === 'failed' ? 'failed' : 'pending';

  const rows = (await sql`
    INSERT INTO workforce_notifications (
      tenant_id, employee_id, channel, category, title, message,
      status, sent_at, external_id, error,
      ai_triggered, ai_trigger_reason,
      reference_type, reference_id
    ) VALUES (
      ${input.tenantId}, ${input.employeeId}, ${logChannel}, ${input.category},
      ${input.title}, ${input.message},
      ${logStatus}, ${smsStatus === 'sent' ? 'NOW()' : null}, ${smsSid},
      ${smsError},
      ${input.aiTriggered ?? false}, ${input.aiTriggerReason ?? null},
      ${input.referenceType ?? null}, ${input.referenceId ?? null}
    ) RETURNING id
  `) as Array<{ id: number }>;

  return {
    id: rows[0].id,
    channel: logChannel,
    status: logStatus,
    sms_sid: smsSid ?? undefined,
    error: smsError ?? undefined,
  };
}

// ── Bulk notification helpers ───────────────────────────────────────

/** Send a notification to all active employees in a tenant */
export async function notifyAllEmployees(
  tenantId: string,
  category: string,
  title: string,
  message: string,
  opts: { channel?: 'sms' | 'app' | 'both'; referenceType?: string; referenceId?: number } = {}
): Promise<number> {
  const employees = (await sql`
    SELECT id FROM workforce_employees
    WHERE tenant_id = ${tenantId} AND employment_status = 'active'
  `) as Array<{ id: number }>;

  let sent = 0;
  for (const emp of employees) {
    await sendNotification({
      tenantId,
      employeeId: emp.id,
      category,
      title,
      message,
      channel: opts.channel,
      referenceType: opts.referenceType,
      referenceId: opts.referenceId,
    });
    sent++;
  }
  return sent;
}

/** Notify specific employees (for targeted briefings, schedule dispatch) */
export async function notifyEmployees(
  tenantId: string,
  employeeIds: number[],
  category: string,
  title: string,
  message: string,
  opts: { channel?: 'sms' | 'app' | 'both'; referenceType?: string; referenceId?: number } = {}
): Promise<number> {
  let sent = 0;
  for (const empId of employeeIds) {
    await sendNotification({
      tenantId,
      employeeId: empId,
      category,
      title,
      message,
      channel: opts.channel,
      referenceType: opts.referenceType,
      referenceId: opts.referenceId,
    });
    sent++;
  }
  return sent;
}

// ── Pre-built notification templates ────────────────────────────────

export async function notifySchedulePublished(tenantId: string, employeeId: number, scheduleDate: string, startTime: string, endTime: string): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'schedule_published', 'schedule',
    { date: scheduleDate, start_time: startTime, end_time: endTime },
    {
      title: 'Schedule Published',
      body: `You're scheduled for ${scheduleDate}: ${startTime} - ${endTime}. Open the app to confirm.`,
    },
    { channel: 'both', referenceType: 'schedule' },
  );
}

export async function notifyScheduleUpdated(
  tenantId: string,
  employeeId: number,
  scheduleDate: string,
  startTime: string,
  endTime: string,
  scheduleId?: number,
): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'schedule_updated', 'schedule',
    { date: scheduleDate, start_time: startTime, end_time: endTime },
    {
      title: 'Schedule Updated',
      body: `Your shift on ${scheduleDate} changed: ${startTime} - ${endTime}. Please re-confirm in the app.`,
    },
    { channel: 'both', referenceType: 'schedule', referenceId: scheduleId },
  );
}

export async function notifyScheduleCancelled(
  tenantId: string,
  employeeId: number,
  scheduleDate: string,
  scheduleId?: number,
): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'schedule_cancelled', 'schedule',
    { date: scheduleDate },
    {
      title: 'Shift Cancelled',
      body: `Your shift on ${scheduleDate} has been cancelled.`,
    },
    { channel: 'both', referenceType: 'schedule', referenceId: scheduleId },
  );
}

export async function notifyBriefingAvailable(tenantId: string, employeeId: number, briefingTitle: string): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'briefing_available', 'briefing',
    { briefing_title: briefingTitle },
    {
      title: 'New Briefing',
      body: `"${briefingTitle}" is ready. Complete it before clocking in.`,
    },
    { channel: 'both', referenceType: 'briefing' },
  );
}

export async function notifyTimeOffDecision(
  tenantId: string,
  employeeId: number,
  status: 'approved' | 'denied',
  dates: string,
  notes?: string,
  referenceId?: number,
): Promise<NotificationResult> {
  const key = status === 'approved' ? 'timeoff_approved' : 'timeoff_denied';
  const noteSuffix = notes ? ` Note: ${notes}` : '';
  const tail = status === 'approved' ? ' Enjoy your time off!' : '';
  return sendTemplated(
    tenantId, employeeId, key, 'timeoff',
    {
      dates,
      notes: notes ?? '',
      notes_suffix: noteSuffix,
    },
    {
      title: `Time Off ${status === 'approved' ? 'Approved' : 'Denied'}`,
      body: `Your requested time off for the ${dates} has been ${status}.${tail}${noteSuffix}`,
    },
    { channel: 'both', referenceType: 'time_off_request', referenceId },
  );
}

export async function notifyCredentialExpiring(tenantId: string, employeeId: number, credentialName: string, expiryDate: string, daysLeft: number): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'credential_expiring', 'credential',
    { credential_name: credentialName, expiry_date: expiryDate, days_left: String(daysLeft) },
    {
      title: 'Credential Expiring',
      body: `Your ${credentialName} expires on ${expiryDate} (${daysLeft} days). Contact admin to renew.`,
    },
    { channel: 'both', referenceType: 'credential', aiTriggered: true, aiTriggerReason: `credential_expiry_${daysLeft}_days` },
  );
}

export async function notifyMissedClockOut(tenantId: string, employeeId: number): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'missed_clock_out', 'clock',
    {},
    {
      title: 'Forgot to Clock Out?',
      body: "It looks like you forgot to clock out today. Please clock out or contact your admin.",
    },
    { channel: 'sms', aiTriggered: true, aiTriggerReason: 'missed_clock_out_detection' },
  );
}

export async function notifyMissedBriefing(tenantId: string, employeeId: number, briefingTitle: string): Promise<NotificationResult> {
  return sendTemplated(
    tenantId, employeeId, 'missed_briefing', 'briefing',
    { briefing_title: briefingTitle },
    {
      title: 'Briefing Reminder',
      body: `You haven't completed "${briefingTitle}" yet. Complete it before your shift starts.`,
    },
    { channel: 'sms', aiTriggered: true, aiTriggerReason: 'briefing_not_completed_before_shift' },
  );
}
