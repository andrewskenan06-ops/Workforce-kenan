'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { LogOut, Menu, X, ChevronDown } from 'lucide-react';
import { NAV, type NavGroup } from './nav-config';

function NavLink({
  item, active, onClick,
}: {
  item: NavGroup['items'][number];
  active: boolean;
  onClick?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onClick}
      className={cn(
        'flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-all',
        active
          ? 'bg-teal-50 text-teal-700 font-semibold'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
      )}
    >
      <Icon className="w-4 h-4 flex-shrink-0" />
      <span className="truncate">{item.name}</span>
    </Link>
  );
}

export default function AdminPortalLayout({ children }: { children: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    document.title = 'Admin Portal | Cummin Landscape Supply';
  }, []);

  const isItemActive = (href: string) =>
    pathname === href || (href !== '/admin-portal' && pathname?.startsWith(href + '/'));

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/admin-portal/login');
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top bar */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-slate-200/80">
        <div className="flex items-center justify-between h-14 px-4 lg:px-8 max-w-[1600px] mx-auto">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-1.5 -ml-1.5 rounded-lg hover:bg-slate-100"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <Link href="/admin-portal" className="flex items-center gap-3" aria-label="Admin Portal home">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/brand/logo-color.png"
                alt="Cummin Landscape Supply"
                className="h-8 object-contain"
              />
              <span className="hidden sm:inline-block h-5 w-px bg-slate-300" aria-hidden />
              <span className="hidden sm:inline text-[15px] font-semibold text-slate-800">Admin Portal</span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/command-center"
              className="hidden sm:inline-flex text-xs font-medium text-slate-500 hover:text-slate-800 px-3 py-1.5 rounded-lg hover:bg-slate-100"
            >
              ← Back to CAO
            </Link>
            <button
              onClick={handleLogout}
              className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <nav className="lg:hidden border-t border-slate-100 bg-white pb-3 max-h-[80vh] overflow-y-auto">
            <div className="px-3 pt-2 space-y-3">
              {NAV.map((group) => (
                <div key={group.label}>
                  <div className="flex items-center gap-2 px-3 pb-2 mb-1 border-b border-slate-200">
                    <span className={cn('w-1.5 h-1.5 rounded-full', group.accent)} />
                    <p className="text-[12px] font-bold uppercase tracking-[0.08em] text-slate-700">{group.label}</p>
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.href}
                        item={item}
                        active={isItemActive(item.href)}
                        onClick={() => setMobileMenuOpen(false)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </nav>
        )}
      </header>

      {/* Desktop horizontal nav: hover each section to drop down items.
          Sidebar is hidden on desktop; mobile keeps the slide-out menu above. */}
      <nav className="hidden lg:block sticky top-14 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="px-4 lg:px-8 max-w-[1600px] mx-auto">
          <ul className="flex items-stretch gap-1">
            {NAV.map((group) => {
              const hasActive =
                group.items.some((i) => isItemActive(i.href)) ||
                (group.href ? isItemActive(group.href) : false);
              const headerClass = cn(
                'flex items-center gap-2 px-3 h-11 border-b-2 transition-colors',
                hasActive
                  ? 'border-teal-500 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300',
              );
              const headerInner = (
                <>
                  <span className={cn('w-1.5 h-1.5 rounded-full', group.accent)} />
                  <span className="text-[12px] font-bold uppercase tracking-[0.08em]">{group.label}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-hover/nav:rotate-180 transition-transform" />
                </>
              );
              return (
                <li key={group.label} className="group/nav relative">
                  {group.href ? (
                    <Link href={group.href} className={headerClass}>
                      {headerInner}
                    </Link>
                  ) : (
                    <button type="button" className={headerClass}>
                      {headerInner}
                    </button>
                  )}
                  {/* Dropdown — opens on hover. invisible hover bridge prevents flicker. */}
                  <div className="invisible group-hover/nav:visible opacity-0 group-hover/nav:opacity-100 absolute left-0 top-full pt-2 z-50 transition-opacity">
                    <div className="min-w-[220px] bg-white rounded-xl shadow-xl ring-1 ring-slate-200 p-2">
                      {group.items.map((item) => (
                        <NavLink key={item.href} item={item} active={isItemActive(item.href)} />
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      <main className="px-4 py-6 lg:px-8 lg:py-8 max-w-[1600px] mx-auto">{children}</main>
    </div>
  );
}
