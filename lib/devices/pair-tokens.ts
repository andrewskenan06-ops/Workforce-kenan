// Short-lived, single-use device pairing tokens. See migration 050.
//
// Flow:
//   1. Admin POSTs /api/admin/device-pair-tokens → createPairToken()
//   2. Public hits /pair?token=X  → findActivePairToken() to render prefill
//   3. Public submits the pair    → /api/devices/register consumes the
//      token atomically (consumePairToken) in the same request as the
//      paired_devices INSERT.

import { sql } from '@/lib/db';
import { randomUUID } from 'node:crypto';

export interface PairToken {
  id: number;
  tenant_id: string;
  token: string;
  role: string | null;
  label: string | null;
  location: string | null;
  next_path: string | null;
  expires_at: string;
  used_at: string | null;
  used_by_uuid: string | null;
  created_by_user_id: number | null;
  created_at: string;
}

export interface CreatePairTokenInput {
  role?: string | null;
  label?: string | null;
  location?: string | null;
  next_path?: string | null;
  ttl_seconds?: number;
}

// 15 minutes. A pairing link is texted to someone who may not open it for
// several minutes; the old 2-minute window routinely expired in transit.
// Still single-use and role-scoped, so a longer window is low-risk.
export const DEFAULT_PAIR_TOKEN_TTL_SECONDS = 15 * 60;

export async function createPairToken(
  tenantId: string,
  createdByUserId: number | null,
  input: CreatePairTokenInput,
): Promise<PairToken> {
  // 32 hex chars — short enough for a URL, plenty of entropy.
  const token = randomUUID().replace(/-/g, '');
  // Clamp TTL so a typo can't mint a forever-live link.
  const ttl = Math.max(30, Math.min(input.ttl_seconds ?? DEFAULT_PAIR_TOKEN_TTL_SECONDS, 60 * 30));
  // Compute expiry in JS so we don't lean on Neon's parameter binding for
  // an `INTERVAL * int` expression — that combo trips inconsistent casts
  // on the serverless driver. An ISO timestamp parameter is bulletproof.
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const rows = (await sql`
    INSERT INTO device_pair_tokens
      (tenant_id, token, role, label, location, next_path, expires_at, created_by_user_id)
    VALUES (
      ${tenantId}, ${token},
      ${input.role ?? null}, ${input.label ?? null}, ${input.location ?? null},
      ${input.next_path ?? null},
      ${expiresAt}::timestamptz,
      ${createdByUserId}
    )
    RETURNING *
  `) as PairToken[];
  return rows[0];
}

export async function findActivePairToken(token: string): Promise<PairToken | null> {
  const rows = (await sql`
    SELECT * FROM device_pair_tokens
    WHERE token = ${token}
      AND used_at IS NULL
      AND expires_at > NOW()
    LIMIT 1
  `) as PairToken[];
  return rows[0] ?? null;
}

/** Returns any row for the token, used/expired or not — for diagnostics on /pair. */
export async function findPairToken(token: string): Promise<PairToken | null> {
  const rows = (await sql`
    SELECT * FROM device_pair_tokens WHERE token = ${token} LIMIT 1
  `) as PairToken[];
  return rows[0] ?? null;
}

/**
 * Atomically consume a token. Returns the row on success; null if the
 * token is missing, already used, or expired. Caller must check the
 * return value and abort the pair if null.
 */
export async function consumePairToken(token: string, deviceUuid: string): Promise<PairToken | null> {
  const rows = (await sql`
    UPDATE device_pair_tokens
    SET used_at = NOW(), used_by_uuid = ${deviceUuid}
    WHERE token = ${token}
      AND used_at IS NULL
      AND expires_at > NOW()
    RETURNING *
  `) as PairToken[];
  return rows[0] ?? null;
}
