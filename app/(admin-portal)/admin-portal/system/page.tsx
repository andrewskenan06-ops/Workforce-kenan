'use client';

import { useEffect, useState } from 'react';
import { Monitor, Sparkles, Settings } from 'lucide-react';
import { CategoryOverview } from '../../category-overview';
import { KpiTile } from '../../kpi-tile';
import { NAV } from '../../nav-config';

interface SystemKpis {
  totalDevices: number | null;
  onlineDevices: number | null;
  departments: number | null;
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

export default function SystemOverviewPage() {
  const group = NAV.find((g) => g.label === 'System')!;
  const [k, setK] = useState<SystemKpis>({ totalDevices: null, onlineDevices: null, departments: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [devices, departments] = await Promise.all([
        safeJson('/api/admin/devices'),
        safeJson('/api/workforce/departments'),
      ]);
      if (cancelled) return;
      const devArr = listOf(devices, 'devices') as Array<{ last_seen_at?: string | null }>;
      const fifteenMinAgo = Date.now() - 15 * 60 * 1000;
      const online = devArr.filter((d) => {
        if (!d.last_seen_at) return false;
        const t = new Date(d.last_seen_at).getTime();
        return Number.isFinite(t) && t >= fifteenMinAgo;
      }).length;
      setK({
        totalDevices: devArr.length,
        onlineDevices: online,
        departments: listOf(departments, 'departments').length,
      });
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <CategoryOverview
      group={group}
      kpis={
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <KpiTile label="Paired devices" value={k.totalDevices} sub="Clock terminals & kiosks" icon={Monitor} accentChip="bg-slate-100" accentText="text-slate-700" href="/admin-portal/devices" />
          <KpiTile label="Online now" value={k.onlineDevices} sub="Active in the last 15 min" icon={Sparkles} accentChip="bg-emerald-50" accentText="text-emerald-600" />
          <KpiTile label="Departments" value={k.departments} sub="Configured groups" icon={Settings} accentChip="bg-sky-50" accentText="text-sky-600" href="/admin-portal/setup" />
        </div>
      }
    />
  );
}
