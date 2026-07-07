// Append-only audit log for every clock action attempt. Writes to
// workforce_clock_attempts (migration 058). Best-effort — a logging failure
// must never fail the user's punch, so all writes are wrapped in try/catch.

import { sql } from '@/lib/db';
import type { ClockInResult } from './clock';

export interface AttemptContext {
  tenantId: string;
  employeeId: number | null;
  action: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  ip?: string | null;
  device_type?: string | null;
  user_agent?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export async function logClockAttempt(ctx: AttemptContext, result: ClockInResult): Promise<void> {
  try {
    const errMsg = result.success ? null : (result.error ?? 'unknown error');
    const eventId = result.event?.id ?? null;
    const briefingPending = result.briefing_gate && !result.briefing_gate.complete
      ? result.briefing_gate.pending
      : null;
    const approvalReason = result.approval_gate && !result.approval_gate.approved
      ? result.approval_gate.reason
      : null;
    const geoVerified = result.geo_result?.verified ?? null;
    const geoDist = result.geo_result?.distance ?? null;

    await sql`
      INSERT INTO workforce_clock_attempts (
        tenant_id, employee_id, action, success, error, event_id,
        briefing_gate_pending, approval_gate_reason,
        geo_verified, geo_distance_m,
        ip_address, device_type, user_agent,
        latitude, longitude
      ) VALUES (
        ${ctx.tenantId}, ${ctx.employeeId}, ${ctx.action}, ${result.success}, ${errMsg}, ${eventId},
        ${briefingPending}, ${approvalReason},
        ${geoVerified}, ${geoDist},
        ${ctx.ip ?? null}, ${ctx.device_type ?? null}, ${ctx.user_agent ?? null},
        ${ctx.latitude ?? null}, ${ctx.longitude ?? null}
      )
    `;
  } catch (err) {
    // Pre-migration-058 or DB hiccup — never block the punch on logging.
    console.warn('[clock-attempts] log write failed:', err);
  }
}
