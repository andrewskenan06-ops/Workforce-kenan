// Generic connector: any business can point us at their own HTTP endpoint
// and receive payroll/employee/PTO/timesheet data as signed JSON — no
// named-product integration required.

import crypto from 'crypto';
import { getTenantSecret } from '@/lib/tenant-secrets';
import type { SyncConnector, SyncDataset, SyncRecord, SyncResult } from './types';

function sign(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export const webhookConnector: SyncConnector = {
  key: 'outbound_webhook',
  label: 'Webhook',
  async deliver(tenantId: string, dataset: SyncDataset, records: SyncRecord[]): Promise<SyncResult[]> {
    const creds = await getTenantSecret(tenantId, 'outbound_webhook', { calledFrom: 'sync-connectors/webhook' });
    if (!creds || !creds.webhook_url || !creds.signing_secret) {
      return records.map((r) => ({ externalId: r.externalId, ok: false, error: 'No webhook configured for this tenant' }));
    }

    const body = JSON.stringify({
      dataset,
      tenant_id: tenantId,
      sent_at: new Date().toISOString(),
      records,
    });
    const signature = sign(String(creds.signing_secret), body);

    try {
      const res = await fetch(String(creds.webhook_url), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workforce-Signature': `sha256=${signature}`,
        },
        body,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return records.map((r) => ({ externalId: r.externalId, ok: false, error: `Webhook returned ${res.status}: ${text.slice(0, 200)}` }));
      }
      return records.map((r) => ({ externalId: r.externalId, ok: true }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return records.map((r) => ({ externalId: r.externalId, ok: false, error: message }));
    }
  },
};
