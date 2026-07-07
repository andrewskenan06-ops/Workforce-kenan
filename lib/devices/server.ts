import { sql } from '@/lib/db';
import { DEVICE_HEADER } from './device';

export interface PairedDeviceRow {
  id: number;
  tenant_id: string | null;
  device_uuid: string;
  label: string;
  location: string | null;
  role: string | null;
  is_active: boolean;
  last_seen_at: string | null;
  paired_by_user_id: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// Resolve the paired device for an incoming request. Returns null when:
//   - the header is missing (e.g. server-to-server call)
//   - the UUID is not paired yet
//   - the device row exists but is inactive
//   - the row exists but belongs to a different tenant (when tenantId is passed)
//
// Callers should treat null as "fall back to explicit picks / defaults"
// rather than as an error.
export async function getDeviceFromRequest(
  request: Request,
  tenantId?: string,
): Promise<PairedDeviceRow | null> {
  const uuid = request.headers.get(DEVICE_HEADER);
  if (!uuid) return null;

  const rows = tenantId
    ? ((await sql`
        SELECT * FROM paired_devices
        WHERE device_uuid = ${uuid} AND is_active = TRUE AND tenant_id = ${tenantId}
        LIMIT 1
      `) as PairedDeviceRow[])
    : ((await sql`
        SELECT * FROM paired_devices
        WHERE device_uuid = ${uuid} AND is_active = TRUE
        LIMIT 1
      `) as PairedDeviceRow[]);

  return rows[0] ?? null;
}
