'use client';

import { useEffect, useState } from 'react';
import { Activity, MessageSquare, AlertTriangle } from 'lucide-react';
import { CategoryOverview } from '../../category-overview';
import { KpiTile } from '../../kpi-tile';
import { NAV } from '../../nav-config';

interface CommsKpis {
  briefings: number | null;
  smsTemplates: number | null;
  latenessMessages: number | null;
}

async function safeJson(url: string): Promise<any | null> {
  try {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

function listOf(j: any, key: string): unknown[] {
  if (Array.isArray(j?.[key])) return j[key];
  if (Array.isArray(j)) return j;
  return [];
}

export default function CommsOverviewPage() {
  const group = NAV.find((g) => g.label === 'Comms')!;
  const [k, setK] = useState<CommsKpis>({ briefings: null, smsTemplates: null, latenessMessages: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [briefings, sms, late] = await Promise.all([
        safeJson('/api/workforce/briefings'),
        safeJson('/api/workforce/sms-templates'),
        safeJson('/api/workforce/lateness-templates'),
      ]);
      if (cancelled) return;
      const briefArr = listOf(briefings, 'briefings');
      const publishedCount = briefArr.filter((b) => {
        const s = (b as { status?: string }).status;
        return !s || s === 'published';
      }).length;
      setK({
        briefings: publishedCount,
        smsTemplates: listOf(sms, 'templates').length,
        latenessMessages: listOf(late, 'templates').length,
      });
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <CategoryOverview
      group={group}
      kpis={
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <KpiTile label="Active briefings" value={k.briefings} sub="Showing at the clock terminal" icon={Activity} accentChip="bg-amber-50" accentText="text-amber-600" href="/admin-portal/briefings" />
          <KpiTile label="SMS templates" value={k.smsTemplates} sub="Reusable text messages" icon={MessageSquare} accentChip="bg-sky-50" accentText="text-sky-600" href="/admin-portal/sms-templates" />
          <KpiTile label="Lateness messages" value={k.latenessMessages} sub="Coaching shown to late employees" icon={AlertTriangle} accentChip="bg-red-50" accentText="text-red-600" href="/admin-portal/lateness-messages" />
        </div>
      }
    />
  );
}
