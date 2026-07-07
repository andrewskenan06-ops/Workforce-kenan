'use client';

import { useEffect, useState } from 'react';
import { UserCheck, UserMinus, UserPlus, FileCheck } from 'lucide-react';
import { CategoryOverview } from '../../category-overview';
import { KpiTile } from '../../kpi-tile';
import { NAV } from '../../nav-config';

interface PeopleKpis {
  active: number | null;
  inactive: number | null;
  newThisMonth: number | null;
  pendingPto: number | null;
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

export default function PeopleOverviewPage() {
  const group = NAV.find((g) => g.label === 'People')!;
  const [k, setK] = useState<PeopleKpis>({ active: null, inactive: null, newThisMonth: null, pendingPto: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [act, term, pto] = await Promise.all([
        safeJson('/api/workforce/employees?status=active&limit=500'),
        safeJson('/api/workforce/employees?status=terminated&limit=500'),
        safeJson('/api/workforce/time-off?status=pending'),
      ]);
      if (cancelled) return;
      const employees: Array<{ hire_date: string | null }> = Array.isArray(act?.employees) ? act.employees : [];
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const newThisMonth = employees.filter((e) => {
        if (!e.hire_date) return false;
        const d = new Date(e.hire_date);
        return Number.isFinite(d.getTime()) && d >= monthStart;
      }).length;
      const ptoArr: unknown[] = Array.isArray(pto?.requests) ? pto.requests : Array.isArray(pto) ? pto : [];
      setK({
        active: typeof act?.total === 'number' ? act.total : employees.length,
        inactive: typeof term?.total === 'number' ? term.total : (Array.isArray(term?.employees) ? term.employees.length : 0),
        newThisMonth,
        pendingPto: ptoArr.length,
      });
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <CategoryOverview
      group={group}
      kpis={
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Active employees" value={k.active} sub="On the roster" icon={UserCheck} accentChip="bg-emerald-50" accentText="text-emerald-600" />
          <KpiTile label="Inactive" value={k.inactive} sub="Terminated or off-roster" icon={UserMinus} accentChip="bg-slate-100" accentText="text-slate-600" />
          <KpiTile label="New this month" value={k.newThisMonth} sub="Hired this calendar month" icon={UserPlus} accentChip="bg-sky-50" accentText="text-sky-600" />
          <KpiTile label="Pending PTO" value={k.pendingPto} sub="Awaiting your decision" icon={FileCheck} accentChip="bg-amber-50" accentText="text-amber-600" href="/admin-portal/approvals" />
        </div>
      }
    />
  );
}
