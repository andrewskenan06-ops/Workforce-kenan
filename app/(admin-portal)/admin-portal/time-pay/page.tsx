'use client';

import { useEffect, useState } from 'react';
import { Clock, DollarSign, AlertTriangle, FileCheck } from 'lucide-react';
import { CategoryOverview } from '../../category-overview';
import { KpiTile } from '../../kpi-tile';
import { NAV } from '../../nav-config';

interface TimePayKpis {
  hours: number | null;
  payroll: number | null;
  otHours: number | null;
  onClock: number | null;
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function thisWeekRange(): [string, string] {
  const today = new Date();
  const day = today.getDay();
  const diff = today.getDate() - day + (day === 0 ? -6 : 1);
  const mon = new Date(today.getFullYear(), today.getMonth(), diff);
  const sun = new Date(mon);
  sun.setDate(sun.getDate() + 6);
  return [isoDate(mon), isoDate(sun)];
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

function fmtUsd(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return '$' + Math.round(n).toLocaleString('en-US');
}

export default function TimePayOverviewPage() {
  const group = NAV.find((g) => g.label === 'Time & Pay')!;
  const [k, setK] = useState<TimePayKpis>({ hours: null, payroll: null, otHours: null, onClock: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [start, end] = thisWeekRange();
      const hoursJson = await safeJson(`/api/workforce/analytics/hours?view=employee&start=${start}&end=${end}`);
      if (cancelled) return;
      const rows: Array<{ total_hours?: number; total_overtime?: number; estimated_pay?: number; estimated_regular_pay?: number; estimated_ot_pay?: number; is_currently_clocked_in?: boolean }> = Array.isArray(hoursJson?.data) ? hoursJson.data : Array.isArray(hoursJson) ? hoursJson : [];
      let hours = 0, ot = 0, payroll = 0, onClock = 0;
      for (const r of rows) {
        hours += Number(r.total_hours) || 0;
        ot += Number(r.total_overtime) || 0;
        const est = r.estimated_pay != null ? Number(r.estimated_pay) : (Number(r.estimated_regular_pay) || 0) + (Number(r.estimated_ot_pay) || 0);
        payroll += est || 0;
        if (r.is_currently_clocked_in) onClock += 1;
      }
      setK({ hours, otHours: ot, payroll, onClock });
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <CategoryOverview
      group={group}
      kpis={
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Hours this week" value={k.hours != null ? k.hours.toFixed(0) : null} sub="Across all employees" icon={Clock} accentChip="bg-amber-50" accentText="text-amber-600" />
          <KpiTile label="Payroll this week" value={fmtUsd(k.payroll)} sub="Estimated labor cost" icon={DollarSign} accentChip="bg-emerald-50" accentText="text-emerald-600" href="/admin-portal/daily-timesheet" />
          <KpiTile label="Overtime" value={k.otHours != null ? `${k.otHours.toFixed(1)} h` : null} sub="OT hours this week" icon={AlertTriangle} accentChip="bg-red-50" accentText="text-red-600" href="/admin-portal/analytics/hours" />
          <KpiTile label="On the clock" value={k.onClock} sub="Currently punched in" icon={FileCheck} accentChip="bg-sky-50" accentText="text-sky-600" />
        </div>
      }
    />
  );
}
