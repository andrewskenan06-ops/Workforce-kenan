'use client';

import { useEffect, useState } from 'react';
import { Briefcase, AlertTriangle, Target, Heart } from 'lucide-react';
import { CategoryOverview } from '../../category-overview';
import { KpiTile } from '../../kpi-tile';
import { NAV } from '../../nav-config';

interface PerfKpis {
  openCases: number | null;
  openIncidents: number | null;
  activeGoals: number | null;
  recognitions: number | null;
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

function countOpen(arr: unknown[], openValues = ['open', 'in_progress', 'pending']): number {
  let n = 0;
  for (const x of arr) {
    if (!x || typeof x !== 'object') continue;
    const s = (x as { status?: string }).status;
    if (!s || openValues.includes(s)) n += 1;
  }
  return n;
}

function listOf(j: any, key: string): unknown[] {
  if (Array.isArray(j?.[key])) return j[key];
  if (Array.isArray(j)) return j;
  return [];
}

export default function PerformanceOverviewPage() {
  const group = NAV.find((g) => g.label === 'Performance')!;
  const [k, setK] = useState<PerfKpis>({ openCases: null, openIncidents: null, activeGoals: null, recognitions: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [cases, incidents, goals, recog] = await Promise.all([
        safeJson('/api/workforce/cases'),
        safeJson('/api/workforce/incidents'),
        safeJson('/api/workforce/goals'),
        safeJson('/api/workforce/recognition'),
      ]);
      if (cancelled) return;
      setK({
        openCases: countOpen(listOf(cases, 'cases')),
        openIncidents: countOpen(listOf(incidents, 'incidents')),
        activeGoals: countOpen(listOf(goals, 'goals')),
        recognitions: listOf(recog, 'recognitions').length,
      });
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <CategoryOverview
      group={group}
      kpis={
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Open cases" value={k.openCases} sub="HR cases needing follow-up" icon={Briefcase} accentChip="bg-red-50" accentText="text-red-600" href="/admin-portal/cases" />
          <KpiTile label="Open incidents" value={k.openIncidents} sub="Safety reports unresolved" icon={AlertTriangle} accentChip="bg-amber-50" accentText="text-amber-600" href="/admin-portal/incidents" />
          <KpiTile label="Active goals" value={k.activeGoals} sub="In progress" icon={Target} accentChip="bg-violet-50" accentText="text-violet-600" href="/admin-portal/goals" />
          <KpiTile label="Recognitions" value={k.recognitions} sub="Recent praise & shoutouts" icon={Heart} accentChip="bg-pink-50" accentText="text-pink-600" href="/admin-portal/recognition" />
        </div>
      }
    />
  );
}
