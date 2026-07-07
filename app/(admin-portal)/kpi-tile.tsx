'use client';

// Compact KPI tile used by every category overview page.
//
// Value renders as a small "—" while still loading so the row doesn't jump.
// Tone is just a colored dot + value emphasis — restraint over decoration.

import { cn } from '@/lib/utils';

export interface KpiTileProps {
  label: string;
  value: string | number | null;
  /** Below-value caption (e.g. "Across all employees"). */
  sub?: string;
  icon?: React.ComponentType<{ className?: string }>;
  /** Bg tint for the icon chip. Falls back to slate. */
  accentChip?: string;
  accentText?: string;
  /** Optional trend / delta string (e.g. "+12 vs last week"). */
  trend?: string;
  /** Optional click target. */
  href?: string;
}

function formatValue(v: string | number | null): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '—';
    return Math.round(v).toLocaleString('en-US');
  }
  return v;
}

export function KpiTile({
  label, value, sub, icon: Icon, accentChip = 'bg-slate-100', accentText = 'text-slate-700', trend, href,
}: KpiTileProps) {
  const inner = (
    <>
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
        {Icon && (
          <div className={cn('w-7 h-7 rounded-lg flex items-center justify-center', accentChip)}>
            <Icon className={cn('w-3.5 h-3.5', accentText)} />
          </div>
        )}
      </div>
      <p className="text-[28px] font-bold text-slate-900 tabular-nums leading-none tracking-tight mt-3">
        {formatValue(value)}
      </p>
      {sub && <p className="text-[11px] text-slate-500 mt-1.5 truncate">{sub}</p>}
      {trend && (
        <p className={cn('text-[11px] font-semibold mt-1.5 tabular-nums truncate', accentText)}>
          {trend}
        </p>
      )}
    </>
  );

  const className = 'group block relative rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-slate-300 transition-all';

  if (href) {
    return <a href={href} className={className}>{inner}</a>;
  }
  return <div className={className}>{inner}</div>;
}
