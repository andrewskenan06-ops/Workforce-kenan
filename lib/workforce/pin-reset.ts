// Self-serve PIN reset for the clock terminal.
//
// 1. requestPinReset(phone) → finds employee by phone, generates a 6-digit
//    code, hashes it, stores a row, and SMS-texts the plaintext code.
// 2. verifyPinResetCode(phone, code) → checks the most-recent unconsumed
//    code for that phone; on success issues a single-use reset_token.
// 3. completePinReset(reset_token, new_pin) → sets the employee's PIN.
//
// Codes expire after 10 minutes. 5 wrong attempts per code burns it.
// We never reveal whether a phone matched an employee — callers always get
// success: true so attackers can't enumerate numbers.

import crypto from 'crypto';
import { sql } from '@/lib/db';
import { setEmployeePin } from './pin-auth';
import { sendNotification } from './notifications';

const CODE_TTL_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MINUTES = 5;

function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '').replace(/^1/, '');
  if (digits.length !== 10) return null;
  return `+1${digits}`;
}

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function generateCode(): string {
  // 6-digit zero-padded numeric
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function requestPinReset(
  tenantId: string,
  phoneInput: string,
  ip: string | null,
): Promise<{ success: true }> {
  const phone = normalizePhone(phoneInput);
  if (!phone) {
    // Don't leak format errors — same generic response.
    return { success: true };
  }

  const empRows = (await sql`
    SELECT id FROM workforce_employees
    WHERE tenant_id = ${tenantId}
      AND phone = ${phone}
      AND employment_status = 'active'
    LIMIT 1
  `) as Array<{ id: number }>;

  if (!empRows[0]) return { success: true };
  const employeeId = empRows[0].id;

  const code = generateCode();
  const codeHash = hashCode(code);
  const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60_000);

  await sql`
    INSERT INTO workforce_pin_reset_codes
      (tenant_id, employee_id, phone_e164, code_hash, expires_at, ip_address)
    VALUES
      (${tenantId}, ${employeeId}, ${phone}, ${codeHash}, ${expiresAt.toISOString()}, ${ip})
  `;

  await sendNotification({
    tenantId,
    employeeId,
    category: 'clock',
    title: 'Your PIN reset code',
    message: `Your clock-in PIN reset code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes. If you didn't request this, ignore this message.`,
    channel: 'sms',
  });

  return { success: true };
}

export async function verifyPinResetCode(
  tenantId: string,
  phoneInput: string,
  code: string,
): Promise<{ success: boolean; reset_token?: string; error?: string }> {
  const phone = normalizePhone(phoneInput);
  if (!phone || !/^\d{6}$/.test(code)) {
    return { success: false, error: 'Invalid code' };
  }

  const rows = (await sql`
    SELECT id, code_hash, attempts, expires_at, consumed_at, verified_at
    FROM workforce_pin_reset_codes
    WHERE tenant_id = ${tenantId} AND phone_e164 = ${phone}
    ORDER BY created_at DESC
    LIMIT 1
  `) as Array<{
    id: number;
    code_hash: string;
    attempts: number;
    expires_at: string;
    consumed_at: string | null;
    verified_at: string | null;
  }>;

  const row = rows[0];
  if (!row) return { success: false, error: 'Invalid code' };
  if (row.consumed_at) return { success: false, error: 'Code already used' };
  if (new Date(row.expires_at) < new Date()) return { success: false, error: 'Code expired' };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { success: false, error: 'Too many attempts' };

  if (hashCode(code) !== row.code_hash) {
    await sql`UPDATE workforce_pin_reset_codes SET attempts = attempts + 1 WHERE id = ${row.id}`;
    return { success: false, error: 'Invalid code' };
  }

  const resetToken = crypto.randomBytes(24).toString('hex');
  await sql`
    UPDATE workforce_pin_reset_codes
    SET verified_at = NOW(), reset_token = ${resetToken}
    WHERE id = ${row.id}
  `;

  return { success: true, reset_token: resetToken };
}

export async function completePinReset(
  tenantId: string,
  resetToken: string,
  newPin: string,
): Promise<{ success: boolean; error?: string }> {
  if (!resetToken || typeof resetToken !== 'string') {
    return { success: false, error: 'Invalid reset token' };
  }

  const rows = (await sql`
    SELECT id, employee_id, verified_at, consumed_at
    FROM workforce_pin_reset_codes
    WHERE tenant_id = ${tenantId} AND reset_token = ${resetToken}
    LIMIT 1
  `) as Array<{ id: number; employee_id: number; verified_at: string | null; consumed_at: string | null }>;

  const row = rows[0];
  if (!row || !row.verified_at) return { success: false, error: 'Reset session not found' };
  if (row.consumed_at) return { success: false, error: 'Reset token already used' };
  if (new Date(row.verified_at).getTime() + RESET_TOKEN_TTL_MINUTES * 60_000 < Date.now()) {
    return { success: false, error: 'Reset session expired — start over' };
  }

  const result = await setEmployeePin(tenantId, row.employee_id, newPin);
  if (!result.success) return result;

  await sql`UPDATE workforce_pin_reset_codes SET consumed_at = NOW() WHERE id = ${row.id}`;
  return { success: true };
}
