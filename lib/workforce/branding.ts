// Tenant branding + mission/values. Every employee-facing surface reads
// from here so the kiosk, employee app, and admin can be white-labeled.
//
// Schema added in migration 040.

import { sql } from '@/lib/db';

export interface CoreValue {
  title: string;
  description?: string;
}

export interface TenantBranding {
  brand_logo_url: string | null;
  brand_primary_color: string | null;
  brand_secondary_color: string | null;
  mission_statement: string | null;
  core_values: CoreValue[];
  incentives_enabled: boolean;
  // Convenience: tenant display name
  name: string;
}

export interface UpdateBrandingInput {
  brand_logo_url?: string | null;
  brand_primary_color?: string | null;
  brand_secondary_color?: string | null;
  mission_statement?: string | null;
  core_values?: CoreValue[];
  incentives_enabled?: boolean;
}

/** Fail-soft read so missing migration 040 doesn't crash the dashboard. */
export async function getBranding(tenantId: string): Promise<TenantBranding> {
  try {
    const rows = (await sql`
      SELECT name, brand_logo_url, brand_primary_color, brand_secondary_color,
             mission_statement, core_values, incentives_enabled
      FROM tenants
      WHERE id = ${tenantId}
      LIMIT 1
    `) as unknown as Array<TenantBranding>;
    if (!rows[0]) {
      return defaultBranding();
    }
    return {
      ...rows[0],
      core_values: Array.isArray(rows[0].core_values) ? rows[0].core_values : [],
      incentives_enabled: !!rows[0].incentives_enabled,
    };
  } catch (err) {
    console.warn('[branding] read fell back to defaults (likely migration 040 not applied):', err);
    return defaultBranding();
  }
}

export async function updateBranding(tenantId: string, patch: UpdateBrandingInput): Promise<TenantBranding> {
  const p = patch;
  await sql`
    UPDATE tenants SET
      brand_logo_url        = CASE WHEN ${p.brand_logo_url !== undefined}        THEN ${p.brand_logo_url ?? null}        ELSE brand_logo_url END,
      brand_primary_color   = CASE WHEN ${p.brand_primary_color !== undefined}   THEN ${p.brand_primary_color ?? null}   ELSE brand_primary_color END,
      brand_secondary_color = CASE WHEN ${p.brand_secondary_color !== undefined} THEN ${p.brand_secondary_color ?? null} ELSE brand_secondary_color END,
      mission_statement     = CASE WHEN ${p.mission_statement !== undefined}     THEN ${p.mission_statement ?? null}     ELSE mission_statement END,
      core_values           = CASE WHEN ${p.core_values !== undefined}           THEN ${JSON.stringify(p.core_values ?? [])}::jsonb ELSE core_values END,
      incentives_enabled    = COALESCE(${p.incentives_enabled ?? null}, incentives_enabled),
      updated_at            = NOW()
    WHERE id = ${tenantId}
  `;
  return getBranding(tenantId);
}

function defaultBranding(): TenantBranding {
  return {
    name: '',
    brand_logo_url: null,
    brand_primary_color: null,
    brand_secondary_color: null,
    mission_statement: null,
    core_values: [],
    incentives_enabled: false,
  };
}

// ── Tenure helper (computed from hire_date) ────────────────────────

export function tenureDescription(hireDateIso: string | null): string {
  if (!hireDateIso) return '';
  const hire = new Date(hireDateIso);
  const now = new Date();
  const ms = now.getTime() - hire.getTime();
  const days = Math.floor(ms / 86400000);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return `${months} month${months === 1 ? '' : 's'}`;
  }
  const years = Math.floor(days / 365);
  const remMonths = Math.floor((days - years * 365) / 30);
  if (remMonths === 0) return `${years} year${years === 1 ? '' : 's'}`;
  return `${years} year${years === 1 ? '' : 's'}, ${remMonths} month${remMonths === 1 ? '' : 's'}`;
}
