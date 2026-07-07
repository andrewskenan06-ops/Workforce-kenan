// Shared layout for the per-category overview pages. Header carries a
// breadcrumb + title + count, then a roomy tile grid for every sub-page
// under the category.

import Link from 'next/link';
import { ChevronRight, ArrowUpRight } from 'lucide-react';
import type { NavGroup } from './nav-config';
import { cn } from '@/lib/utils';

export function CategoryOverview({
  group,
  kpis,
}: {
  group: NavGroup;
  /** Optional KPI strip rendered between the header and the tile grid. */
  kpis?: React.ReactNode;
}) {
  const count = group.items.length;

  return (
    <div className="space-y-8">
      {/* Header */}
      <header>
        <nav className="flex items-center gap-1.5 text-[12px] text-slate-400 mb-3">
          <Link href="/admin-portal" className="hover:text-slate-700 transition-colors">
            Admin Portal
          </Link>
          <ChevronRight className="w-3 h-3" />
          <span className="text-slate-700 font-medium">{group.label}</span>
        </nav>

        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3.5">
            <span className={cn('mt-2.5 w-2.5 h-2.5 rounded-full', group.accent)} aria-hidden />
            <div>
              <h1 className="text-[28px] font-bold text-slate-900 leading-tight tracking-tight">
                {group.label}
              </h1>
              <p className="text-sm text-slate-500 mt-1.5 max-w-2xl leading-relaxed">
                {group.description}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className={cn('inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md font-bold tabular-nums', group.accentChip, group.accentText)}>
              {count}
            </span>
            <span className="uppercase tracking-wider font-semibold">section{count === 1 ? '' : 's'}</span>
          </div>
        </div>
      </header>

      {/* Subtle divider, accent-colored on the left */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center" aria-hidden>
          <div className="w-full border-t border-slate-200" />
        </div>
        <div className="relative">
          <span className={cn('inline-block w-12 h-0.5 rounded-full', group.accent)} aria-hidden />
        </div>
      </div>

      {/* Live KPI strip (optional) */}
      {kpis}

      {/* Tile grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {group.items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group relative block rounded-2xl border border-slate-200 bg-white p-5 shadow-sm hover:shadow-lg hover:border-slate-300 hover:-translate-y-0.5 transition-all"
            >
              {/* Top: icon + arrow */}
              <div className="flex items-start justify-between">
                <div className={cn('w-11 h-11 rounded-xl flex items-center justify-center', group.accentChip)}>
                  <Icon className={cn('w-5 h-5', group.accentText)} />
                </div>
                <ArrowUpRight
                  className="w-4 h-4 text-slate-300 group-hover:text-slate-700 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </div>

              {/* Name + blurb */}
              <p className="text-[15px] font-semibold text-slate-900 mt-4 tracking-tight">
                {item.name}
              </p>
              <p className="text-[12.5px] text-slate-500 mt-1 leading-relaxed">
                {item.blurb ?? 'Open this section'}
              </p>

              {/* Bottom accent bar — appears on hover */}
              <span
                className={cn(
                  'absolute left-5 right-5 bottom-0 h-0.5 rounded-t-full opacity-0 group-hover:opacity-100 transition-opacity',
                  group.accent,
                )}
                aria-hidden
              />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
