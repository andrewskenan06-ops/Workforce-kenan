import { sql } from '@/lib/db';
import { netsuiteConnector } from './netsuite';
import { webhookConnector } from './webhook';
import type { SyncConnector } from './types';

export type { SyncConnector, SyncDataset, SyncRecord, SyncResult } from './types';

const CONNECTORS: Record<string, SyncConnector> = {
  [netsuiteConnector.key]: netsuiteConnector,
  [webhookConnector.key]: webhookConnector,
};

/** Which integration (by key) the tenant has active and connected to a known sync connector, if any. */
export async function getSyncConnector(tenantId: string): Promise<SyncConnector | null> {
  const rows = (await sql`
    SELECT integration_key FROM tenant_integrations
    WHERE tenant_id = ${tenantId} AND is_active = true AND integration_key = ANY(${Object.keys(CONNECTORS)})
    ORDER BY updated_at DESC
    LIMIT 1
  `) as Array<{ integration_key: string }>;
  if (!rows.length) return null;
  return CONNECTORS[rows[0].integration_key] ?? null;
}
