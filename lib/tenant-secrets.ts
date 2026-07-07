// Tenant secrets vault — per-tenant encrypted config storage.
//
// Encryption: AES-256-GCM in Node. The DB never sees plaintext secrets.
// Key source: SECRETS_ENCRYPTION_KEY env var (any length — hashed to 32 bytes
// via SHA-256 before use). Missing key throws in production.
//
// Storage format (TEXT): "v1:<iv_b64>:<tag_b64>:<cipher_b64>"
//   iv     12 bytes (GCM nonce)
//   tag    16 bytes (GCM auth tag)
//   cipher variable (JSON plaintext)
//
// Every meaningful operation writes to tenant_integration_audit.

import crypto from 'crypto';
import { sql } from '@/lib/db';
import { getIntegrationType, redact, type IntegrationField } from '@/lib/integrations/registry';

const VERSION = 'v1';

function deriveKey(): Buffer {
  const raw = process.env.SECRETS_ENCRYPTION_KEY;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SECRETS_ENCRYPTION_KEY is required in production');
    }
    // Dev fallback — NEVER acceptable in production. Logs a loud warning once.
    if (!devFallbackWarned) {
      console.warn('[tenant-secrets] SECRETS_ENCRYPTION_KEY not set — using INSECURE dev fallback. Set a real key in .env.local.');
      devFallbackWarned = true;
    }
    return crypto.createHash('sha256').update('DEV_ONLY_INSECURE_KEY_DO_NOT_USE_IN_PROD').digest();
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}
let devFallbackWarned = false;

export function encryptSecret(plaintext: string): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Invalid encrypted secret format');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ct = Buffer.from(ctB64, 'base64');
  const key = deriveKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

export interface IntegrationRow {
  id: number;
  tenant_id: string;
  integration_key: string;
  label: string | null;
  category: string | null;
  encrypted_config: string | null;
  non_secret_config: Record<string, unknown>;
  is_active: boolean;
  last_rotated_at: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
  notes: string | null;
}

export interface IntegrationSummary {
  integration_key: string;
  label: string | null;
  category: string | null;
  non_secret_config: Record<string, unknown>;
  /** Per-field redacted preview of stored secrets: { api_key: "••••abcd", ... } */
  secret_preview: Record<string, string>;
  has_secrets: boolean;
  is_active: boolean;
  last_rotated_at: string | null;
  last_used_at: string | null;
  updated_at: string;
  notes: string | null;
}

/** List integrations for a tenant — NEVER returns decrypted secret values. */
export async function listIntegrations(tenantId: string): Promise<IntegrationSummary[]> {
  const rows = (await sql`
    SELECT integration_key, label, category, encrypted_config, non_secret_config,
           is_active, last_rotated_at, last_used_at, updated_at, notes
    FROM tenant_integrations
    WHERE tenant_id = ${tenantId}
    ORDER BY category, integration_key
  `) as Array<Pick<IntegrationRow, 'integration_key' | 'label' | 'category' | 'encrypted_config' | 'non_secret_config' | 'is_active' | 'last_rotated_at' | 'last_used_at' | 'updated_at' | 'notes'>>;

  return rows.map(r => {
    const secretPreview: Record<string, string> = {};
    if (r.encrypted_config) {
      try {
        const decrypted = JSON.parse(decryptSecret(r.encrypted_config)) as Record<string, unknown>;
        for (const [k, v] of Object.entries(decrypted)) {
          secretPreview[k] = redact(v);
        }
      } catch {
        secretPreview._error = 'decrypt_failed';
      }
    }
    return {
      integration_key: r.integration_key,
      label: r.label,
      category: r.category,
      non_secret_config: r.non_secret_config ?? {},
      secret_preview: secretPreview,
      has_secrets: Boolean(r.encrypted_config),
      is_active: r.is_active,
      last_rotated_at: r.last_rotated_at,
      last_used_at: r.last_used_at,
      updated_at: r.updated_at,
      notes: r.notes,
    };
  });
}

/**
 * Fetch decrypted config — for server-side use only (never send to browser
 * without going through the audit-logged reveal endpoint).
 *
 * Updates last_used_at and (optionally) writes an audit entry.
 */
export async function getTenantSecret(
  tenantId: string,
  integrationKey: string,
  opts: { calledFrom?: string; audit?: boolean } = {},
): Promise<Record<string, unknown> | null> {
  const rows = (await sql`
    SELECT encrypted_config, non_secret_config
    FROM tenant_integrations
    WHERE tenant_id = ${tenantId} AND integration_key = ${integrationKey} AND is_active = true
    LIMIT 1
  `) as Array<Pick<IntegrationRow, 'encrypted_config' | 'non_secret_config'>>;

  if (!rows.length) return null;

  const { encrypted_config, non_secret_config } = rows[0];
  const secrets = encrypted_config
    ? (JSON.parse(decryptSecret(encrypted_config)) as Record<string, unknown>)
    : {};

  await sql`
    UPDATE tenant_integrations
    SET last_used_at = NOW()
    WHERE tenant_id = ${tenantId} AND integration_key = ${integrationKey}
  `;

  if (opts.audit !== false) {
    await sql`
      INSERT INTO tenant_integration_audit (tenant_id, integration_key, action, called_from)
      VALUES (${tenantId}, ${integrationKey}, ${'read_server'}, ${opts.calledFrom ?? null})
    `;
  }

  return { ...(non_secret_config ?? {}), ...secrets };
}

/**
 * Create or update an integration. `fields` is a flat object of values for
 * ALL fields — secret fields are extracted using the registry and encrypted.
 */
export async function upsertIntegration(params: {
  tenantId: string;
  integrationKey: string;
  label?: string | null;
  fields: Record<string, unknown>;
  notes?: string | null;
  isActive?: boolean;
  actorUserId?: number;
  actorUsername?: string;
}): Promise<IntegrationSummary> {
  const type = getIntegrationType(params.integrationKey);
  if (!type) throw new Error(`Unknown integration type: ${params.integrationKey}`);

  const { secretConfig, nonSecretConfig } = splitFields(type.fields, params.fields);

  // Merge with existing if row exists (so partial updates don't blow away other secrets)
  const existing = (await sql`
    SELECT encrypted_config, non_secret_config FROM tenant_integrations
    WHERE tenant_id = ${params.tenantId} AND integration_key = ${params.integrationKey}
    LIMIT 1
  `) as Array<{ encrypted_config: string | null; non_secret_config: Record<string, unknown> }>;

  let mergedSecrets = secretConfig;
  let mergedNonSecret = nonSecretConfig;
  const changedFields = Object.keys(params.fields);
  const isUpdate = existing.length > 0;

  if (isUpdate) {
    const existingSecrets = existing[0].encrypted_config
      ? (JSON.parse(decryptSecret(existing[0].encrypted_config)) as Record<string, unknown>)
      : {};
    mergedSecrets = { ...existingSecrets };
    // Only overwrite secret fields that the caller provided AND that are non-empty
    // (empty string means "leave alone" — prevents accidental wipe on edit)
    for (const [k, v] of Object.entries(secretConfig)) {
      if (v !== '' && v !== null && v !== undefined) mergedSecrets[k] = v;
    }
    mergedNonSecret = { ...(existing[0].non_secret_config ?? {}), ...nonSecretConfig };
  }

  const encrypted = Object.keys(mergedSecrets).length
    ? encryptSecret(JSON.stringify(mergedSecrets))
    : null;

  await sql`
    INSERT INTO tenant_integrations (
      tenant_id, integration_key, label, category,
      encrypted_config, non_secret_config,
      is_active, notes, last_rotated_at,
      created_by, updated_by
    ) VALUES (
      ${params.tenantId}, ${params.integrationKey},
      ${params.label ?? type.label},
      ${type.category},
      ${encrypted}, ${JSON.stringify(mergedNonSecret)}::jsonb,
      ${params.isActive ?? true}, ${params.notes ?? null}, NOW(),
      ${params.actorUserId ?? null}, ${params.actorUserId ?? null}
    )
    ON CONFLICT (tenant_id, integration_key) DO UPDATE SET
      label = EXCLUDED.label,
      category = EXCLUDED.category,
      encrypted_config = EXCLUDED.encrypted_config,
      non_secret_config = EXCLUDED.non_secret_config,
      is_active = EXCLUDED.is_active,
      notes = EXCLUDED.notes,
      last_rotated_at = NOW(),
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  await sql`
    INSERT INTO tenant_integration_audit (tenant_id, integration_key, action, actor_user_id, actor_username, changed_fields)
    VALUES (
      ${params.tenantId}, ${params.integrationKey},
      ${isUpdate ? 'updated' : 'created'},
      ${params.actorUserId ?? null}, ${params.actorUsername ?? null},
      ${JSON.stringify(changedFields)}::jsonb
    )
  `;

  const list = await listIntegrations(params.tenantId);
  return list.find(i => i.integration_key === params.integrationKey)!;
}

/** Reveal decrypted secrets — every call is audit-logged. */
export async function revealIntegration(params: {
  tenantId: string;
  integrationKey: string;
  actorUserId?: number;
  actorUsername?: string;
  requestIp?: string;
  userAgent?: string;
}): Promise<Record<string, unknown> | null> {
  const rows = (await sql`
    SELECT encrypted_config, non_secret_config FROM tenant_integrations
    WHERE tenant_id = ${params.tenantId} AND integration_key = ${params.integrationKey}
    LIMIT 1
  `) as Array<Pick<IntegrationRow, 'encrypted_config' | 'non_secret_config'>>;
  if (!rows.length) return null;

  const secrets = rows[0].encrypted_config
    ? (JSON.parse(decryptSecret(rows[0].encrypted_config)) as Record<string, unknown>)
    : {};

  await sql`
    INSERT INTO tenant_integration_audit (
      tenant_id, integration_key, action, actor_user_id, actor_username,
      request_ip, user_agent
    ) VALUES (
      ${params.tenantId}, ${params.integrationKey}, ${'reveal'},
      ${params.actorUserId ?? null}, ${params.actorUsername ?? null},
      ${params.requestIp ?? null}, ${params.userAgent ?? null}
    )
  `;

  return { ...(rows[0].non_secret_config ?? {}), ...secrets };
}

export async function deleteIntegration(params: {
  tenantId: string;
  integrationKey: string;
  actorUserId?: number;
  actorUsername?: string;
}): Promise<boolean> {
  const rows = (await sql`
    DELETE FROM tenant_integrations
    WHERE tenant_id = ${params.tenantId} AND integration_key = ${params.integrationKey}
    RETURNING id
  `) as Array<{ id: number }>;
  if (rows.length) {
    await sql`
      INSERT INTO tenant_integration_audit (tenant_id, integration_key, action, actor_user_id, actor_username)
      VALUES (${params.tenantId}, ${params.integrationKey}, ${'deleted'}, ${params.actorUserId ?? null}, ${params.actorUsername ?? null})
    `;
  }
  return rows.length > 0;
}

export async function listAuditEntries(tenantId: string, opts: { integrationKey?: string; limit?: number } = {}) {
  const limit = opts.limit ?? 50;
  return (await sql`
    SELECT id, integration_key, action, actor_username, called_from, request_ip, changed_fields, created_at
    FROM tenant_integration_audit
    WHERE tenant_id = ${tenantId}
      AND (${opts.integrationKey ?? null}::varchar IS NULL OR integration_key = ${opts.integrationKey ?? null})
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as Array<{
    id: number;
    integration_key: string;
    action: string;
    actor_username: string | null;
    called_from: string | null;
    request_ip: string | null;
    changed_fields: string[] | null;
    created_at: string;
  }>;
}

function splitFields(
  fields: IntegrationField[],
  values: Record<string, unknown>,
): { secretConfig: Record<string, unknown>; nonSecretConfig: Record<string, unknown> } {
  const secretConfig: Record<string, unknown> = {};
  const nonSecretConfig: Record<string, unknown> = {};
  for (const field of fields) {
    const v = values[field.name];
    if (v === undefined) continue;
    if (field.secret) secretConfig[field.name] = v;
    else nonSecretConfig[field.name] = v;
  }
  return { secretConfig, nonSecretConfig };
}
