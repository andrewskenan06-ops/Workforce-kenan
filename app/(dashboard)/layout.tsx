'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import {
  LayoutDashboard,
  DollarSign,
  ShoppingCart,
  TrendingUp,
  Truck,
  Fuel,
  Factory,
  Users,
  Megaphone,
  Search,
  BarChart3,
  MessageSquare,
  Menu,
  X,
  Target,
  FileText,
  RefreshCw,
  Activity,
  FileCheck,
  Landmark,
  LogOut,
  User,
  ClipboardList,
  CalendarDays,
  ListChecks,
  AlertCircle,
  BookOpen,
  Mail,
  Inbox,
  ChevronDown,
  ChevronRight,
  Package,
  Building2,
  Users2,
  Warehouse,
  Sparkles,
  PackageCheck,
  Bot,
  Map as MapIcon,
  Monitor,
  Scale,
  Banknote,
  Layers,
  Globe,
  Clock,
  Calculator,
  Heart,
  Flame,
  AlertTriangle,
  Briefcase,
  Wallet,
  Coins,
  PiggyBank,
  Receipt,
  ArrowLeftRight,
  Check,
  Shield,
  GripVertical,
  Pencil,
} from 'lucide-react';

const NAV_ORDER_STORAGE_KEY = 'cao.navOrder.v1';
const NAV_SECTIONS_STORAGE_KEY = 'cao.navSections.v1';
const SECTION_PREFIX = 'section:';

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  module: 'command' | 'cfo' | 'coo' | 'cmo' | 'ai' | 'admin' | 'workforce' | 'andco' | 'salestax' | 'hiring';
  ownerOnly?: boolean;
  tenantModule?: string;  // tenant_modules key required (e.g. 'andco_lending')
}

interface TenantOption {
  id: string;
  slug: string;
  name: string;
  role: string;
  isDefault: boolean;
}

const navigation: NavItem[] = [
  // Command Center
  { name: 'Command Center', href: '/command-center', icon: Activity, module: 'command' },
  { name: 'PO Verification', href: '/command-center/po-verification', icon: FileCheck, module: 'command' },
  { name: 'Reconciliation', href: '/command-center/reconciliation', icon: FileText, module: 'command' },
  { name: 'Landed Cost', href: '/command-center/landed-cost', icon: Target, module: 'command' },
  { name: 'Bank Recon', href: '/command-center/bank-reconciliation', icon: DollarSign, module: 'command' },
  { name: 'POs to Bill', href: '/command-center/pos-to-bill', icon: ClipboardList, module: 'command' },
  { name: 'Open Bills', href: '/command-center/open-bills', icon: FileText, module: 'command' },
  { name: 'Create Bill', href: '/command-center/create-bill', icon: DollarSign, module: 'command' },
  { name: 'AP Status', href: '/command-center/ap-status', icon: FileCheck, module: 'command' },
  { name: 'Email', href: '/command-center/email', icon: Mail, module: 'command' },
  { name: 'Cases', href: '/command-center/cases', icon: AlertCircle, module: 'command' },
  { name: 'Subcontractor', href: '/command-center/subcontractor', icon: Truck, module: 'command' },
  { name: 'Data Dictionary', href: '/command-center/data-dictionary', icon: BookOpen, module: 'command' },
  { name: 'Deposits', href: 'https://cumminlandscape.com/admin/deposit-batches', icon: Landmark, module: 'command' },
  // CFO Module
  { name: 'Goals', href: '/cfo/goals', icon: Target, module: 'cfo' },
  { name: 'Executive Summary', href: '/cfo', icon: LayoutDashboard, module: 'cfo' },
  { name: 'Gross Margin', href: '/cfo/gross-margin', icon: TrendingUp, module: 'cfo' },
  { name: 'Sales', href: '/cfo/sales', icon: ShoppingCart, module: 'cfo' },
  { name: 'P&L', href: '/cfo/pl', icon: DollarSign, module: 'cfo' },
  { name: 'Labor', href: '/cfo/labor', icon: Users, module: 'cfo' },
  { name: 'Budget vs Actual', href: '/cfo/budget', icon: Target, module: 'cfo' },
   { name: 'Planning', href: '/cfo/planning', icon: Target, module: 'cfo' }, 
  { name: 'Guidance', href: '/cfo/guidance', icon: FileText, module: 'cfo' },  
  // COO Module
  { name: 'Dispatch', href: '/coo/dispatch', icon: Truck, module: 'coo' },
  { name: 'Delivery Analytics', href: '/coo/delivery-analytics', icon: Search, module: 'coo' },
  { name: 'Trucking', href: '/coo/trucking', icon: Truck, module: 'coo' },
  { name: 'Fuel', href: '/coo/fuel', icon: Fuel, module: 'coo' },
  { name: 'Production', href: '/coo/production', icon: Factory, module: 'coo' },
  
  // CMO Module
  { name: 'Daily Brief', href: '/cmo/daily', icon: TrendingUp, module: 'cmo' },
  { name: 'Marketing', href: '/cmo/marketing', icon: Megaphone, module: 'cmo' },
  { name: 'SEO', href: '/cmo/seo', icon: Search, module: 'cmo' },
  { name: 'Customers', href: '/cmo/customers', icon: BarChart3, module: 'cmo' },
  { name: 'Products & Orders', href: '/cmo/products', icon: ShoppingCart, module: 'cmo' },
  
  // Admin
  { name: 'Sync Status', href: '/admin/sync', icon: RefreshCw, module: 'admin' },
  { name: 'Users', href: '/admin/users', icon: Users, module: 'admin', ownerOnly: true },
  { name: 'Integrations', href: '/admin/integrations', icon: Shield, module: 'admin' },
  { name: 'Roadmap', href: '/admin/roadmap', icon: MapIcon, module: 'admin', ownerOnly: true },
  // ERP masters (new multi-tenant ERP)
  { name: 'Items', href: '/admin/items', icon: Package, module: 'admin', ownerOnly: true },
  { name: 'Units of Measure', href: '/admin/uom-types', icon: Scale, module: 'admin', ownerOnly: true },
  { name: 'Vendors', href: '/admin/vendors', icon: Building2, module: 'admin', ownerOnly: true },
  { name: 'Customers', href: '/admin/customers', icon: Users2, module: 'admin', ownerOnly: true },
  { name: 'Locations', href: '/admin/locations', icon: Warehouse, module: 'admin', ownerOnly: true },
  { name: 'Purchase Orders', href: '/admin/purchase-orders', icon: ClipboardList, module: 'admin', ownerOnly: true },
  { name: 'Item Receipts', href: '/admin/item-receipts', icon: PackageCheck, module: 'admin', ownerOnly: true },
  { name: 'On-Hand', href: '/admin/inventory/on-hand', icon: Layers, module: 'admin', ownerOnly: true },
  { name: 'Inventory Adjustments', href: '/admin/inventory/adjustments', icon: Scale, module: 'admin', ownerOnly: true },
  { name: 'Inventory Transfers', href: '/admin/inventory/transfers', icon: Warehouse, module: 'admin', ownerOnly: true },
  { name: 'Logistics Bridge', href: '/admin/logistics/bridge', icon: RefreshCw, module: 'admin', ownerOnly: true },
  { name: 'Delivery Stops', href: '/admin/logistics/delivery-stops', icon: Truck, module: 'admin', ownerOnly: true },
  { name: 'Vendor Bills', href: '/admin/vendor-bills', icon: FileText, module: 'admin', ownerOnly: true },
  { name: 'Bill Payments', href: '/admin/bill-payments', icon: Banknote, module: 'admin', ownerOnly: true },
  { name: 'Sales Orders', href: '/admin/sales-orders', icon: ShoppingCart, module: 'admin', ownerOnly: true },
  { name: 'AR Invoices', href: '/admin/ar-invoices', icon: FileText, module: 'admin', ownerOnly: true },
  { name: 'Customer Payments', href: '/admin/customer-payments', icon: Banknote, module: 'admin', ownerOnly: true },
  { name: 'Ecommerce Bridge', href: '/admin/bridge/ecommerce', icon: Globe, module: 'admin', ownerOnly: true },
  { name: 'Journal Entries', href: '/admin/journal-entries', icon: BookOpen, module: 'admin', ownerOnly: true },
  { name: 'CAO Agent', href: '/admin/agent', icon: Bot, module: 'admin', ownerOnly: true },
  { name: 'AI Usage', href: '/admin/ai-usage', icon: Sparkles, module: 'admin', ownerOnly: true },
  // Workforce module
  { name: 'Employees', href: '/admin/workforce/employees', icon: Users, module: 'workforce' },
  { name: 'Team Briefings', href: '/admin/workforce/briefings', icon: Activity, module: 'workforce' },
  { name: 'Personal Tasks', href: '/admin/workforce/personal-tasks', icon: ListChecks, module: 'workforce' },
  { name: 'Schedules', href: '/admin/workforce/schedules', icon: ClipboardList, module: 'workforce' },
  { name: 'Master Calendar', href: '/admin/workforce/calendar', icon: CalendarDays, module: 'workforce' },
  { name: 'PTO Requests', href: '/admin/workforce/approvals', icon: FileCheck, module: 'workforce' },
  { name: 'Timesheet', href: '/admin/workforce/daily-timesheet', icon: Clock, module: 'workforce' },
  { name: 'Cases', href: '/admin/workforce/cases', icon: Briefcase, module: 'workforce' },
  { name: 'Coaching', href: '/admin/workforce/coaching', icon: MessageSquare, module: 'workforce' },
  { name: 'Goals', href: '/admin/workforce/goals', icon: Target, module: 'workforce' },
  { name: 'Reviews', href: '/admin/workforce/reviews', icon: FileCheck, module: 'workforce' },
  { name: 'Incidents', href: '/admin/workforce/incidents', icon: AlertTriangle, module: 'workforce' },
  { name: 'Recognition', href: '/admin/workforce/recognition', icon: Heart, module: 'workforce' },
  { name: 'Time Clock', href: '/admin/workforce/analytics/hours', icon: Clock, module: 'workforce' },
  { name: 'Analytics', href: '/admin/workforce/analytics', icon: BarChart3, module: 'workforce' },
  { name: 'Documents', href: '/admin/workforce/documents', icon: FileText, module: 'workforce' },
  { name: 'Credentials', href: '/admin/workforce/credentials', icon: Scale, module: 'workforce' },
  { name: 'Payroll', href: '/admin/workforce/payroll', icon: Banknote, module: 'workforce' },
  { name: 'Benefits', href: '/admin/workforce/benefits', icon: Heart, module: 'workforce' },
  { name: 'SMS Templates', href: '/admin/workforce/sms-templates', icon: MessageSquare, module: 'workforce' },
  { name: 'Lateness Messages', href: '/admin/workforce/lateness-messages', icon: AlertTriangle, module: 'workforce' },
  { name: 'Branding', href: '/admin/workforce/branding', icon: Activity, module: 'workforce' },
  { name: 'Setup', href: '/admin/workforce/setup', icon: Activity, module: 'workforce' },
  { name: 'Clock Terminal', href: 'https://my.cumminls.com/clock-terminal', icon: Clock, module: 'workforce' },
  { name: 'Paired Devices', href: '/admin/workforce/devices', icon: Monitor, module: 'workforce', ownerOnly: true },
  { name: 'Employee Portal', href: 'https://my.cumminls.com/employee', icon: User, module: 'workforce' },
  { name: 'Admin Portal', href: '/admin-portal', icon: Sparkles, module: 'workforce' },
  // Hiring module
  { name: 'Hiring Dashboard', href: '/admin/hiring', icon: Users2, module: 'hiring' },
  { name: 'Job Postings', href: '/admin/hiring/postings', icon: ClipboardList, module: 'hiring' },
  { name: 'Applications', href: '/admin/hiring/applications', icon: FileText, module: 'hiring' },
  { name: 'Offer Letters', href: '/admin/hiring/offers', icon: Mail, module: 'hiring' },
  { name: 'New Hire Documents', href: '/admin/hiring/documents', icon: FileCheck, module: 'hiring' },
  // Sales Tax module
  { name: 'Sales Tax Liability', href: '/admin/sales-tax-liability', icon: Calculator, module: 'salestax' },
  // Andco — lending + holding company (only when tenant has andco_lending module)
  { name: 'Andco Dashboard', href: '/andco', icon: Wallet, module: 'andco', tenantModule: 'andco_lending' },
  { name: 'Loans', href: '/andco/loans', icon: Coins, module: 'andco', tenantModule: 'andco_lending' },
  { name: 'Borrowers', href: '/andco/borrowers', icon: Users, module: 'andco', tenantModule: 'andco_lending' },
  { name: 'Capital', href: '/andco/capital', icon: PiggyBank, module: 'andco', tenantModule: 'andco_lending' },
  { name: 'Expenses', href: '/andco/expenses', icon: Receipt, module: 'andco', tenantModule: 'andco_lending' },
];

const moduleColors = {
  command: 'text-amber-500',
  cfo:   'text-cls-blue',
  coo:   'text-cls-green',
  cmo:   'text-purple-600',
  ai:    'text-cls-navy',
  admin: 'text-gray-400',
  workforce: 'text-teal-500',
  andco: 'text-emerald-600',
  salestax: 'text-orange-600',
  hiring: 'text-indigo-600',
};

const moduleLabels = {
  command: 'COMMAND CENTER',
  cfo:   'CFO',
  coo:   'COO',
  cmo:   'CMO',
  ai:    'AI',
  admin: 'Admin',
  workforce: 'Workforce',
  andco: 'Andco Group',
  salestax: 'Sales Tax',
  hiring: 'Hiring',
};

interface SessionInfo {
  displayName: string;
  role: string;
  modules: string[];
  commandPages: string[] | null; // null = all pages allowed
  tenant: {
    id: string;
    slug: string;
    name: string;
    modules: string[];
  } | null;
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [emailExpanded, setEmailExpanded] = useState(false);
  const [mailboxCounts, setMailboxCounts] = useState<{ mailbox: string; unread: number }[]>([]);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantMenuOpen, setTenantMenuOpen] = useState(false);
  // Collapsible module groups — large/secondary modules start collapsed
  const [collapsedModules, setCollapsedModules] = useState<Set<string>>(
    () => new Set(['workforce', 'admin']),
  );
  // Per-module custom ordering. Entries are either an item href or "section:<id>".
  const [navOrder, setNavOrder] = useState<Record<string, string[]>>({});
  // Labels for user-defined section dividers, keyed by section id
  const [sectionLabels, setSectionLabels] = useState<Record<string, string>>({});
  // Which module (if any) is in reorder/edit mode
  const [reorderingModule, setReorderingModule] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  // Load saved nav order and section labels
  useEffect(() => {
    try {
      const raw = localStorage.getItem(NAV_ORDER_STORAGE_KEY);
      if (raw) setNavOrder(JSON.parse(raw));
    } catch {}
    try {
      const raw = localStorage.getItem(NAV_SECTIONS_STORAGE_KEY);
      if (raw) setSectionLabels(JSON.parse(raw));
    } catch {}
  }, []);

  function persistNavOrder(next: Record<string, string[]>) {
    setNavOrder(next);
    try { localStorage.setItem(NAV_ORDER_STORAGE_KEY, JSON.stringify(next)); } catch {}
  }

  function persistSectionLabels(next: Record<string, string>) {
    setSectionLabels(next);
    try { localStorage.setItem(NAV_SECTIONS_STORAGE_KEY, JSON.stringify(next)); } catch {}
  }

  function getModuleOrder(module: string): string[] {
    const saved = navOrder[module];
    if (saved?.length) return saved.slice();
    return (groupedNav[module] ?? []).map(i => i.href);
  }

  function reorderWithin(module: string, fromKey: string, toKey: string) {
    if (fromKey === toKey) return;
    const seed = getModuleOrder(module);
    const from = seed.indexOf(fromKey);
    const to = seed.indexOf(toKey);
    if (from === -1 || to === -1) return;
    seed.splice(to, 0, seed.splice(from, 1)[0]);
    persistNavOrder({ ...navOrder, [module]: seed });
  }

  function addSection(module: string) {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const key = SECTION_PREFIX + id;
    const seed = getModuleOrder(module);
    seed.push(key);
    persistNavOrder({ ...navOrder, [module]: seed });
    persistSectionLabels({ ...sectionLabels, [id]: 'New Section' });
  }

  function renameSection(id: string, label: string) {
    persistSectionLabels({ ...sectionLabels, [id]: label });
  }

  function deleteSection(module: string, id: string) {
    const key = SECTION_PREFIX + id;
    const seed = getModuleOrder(module).filter(k => k !== key);
    persistNavOrder({ ...navOrder, [module]: seed });
    const nextLabels = { ...sectionLabels };
    delete nextLabels[id];
    persistSectionLabels(nextLabels);
  }

  function toggleModule(module: string) {
    setCollapsedModules(prev => {
      const next = new Set(prev);
      if (next.has(module)) next.delete(module);
      else next.add(module);
      return next;
    });
  }

  useEffect(() => {
    fetch('/api/auth/session')
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data?.authenticated) {
          setSession({
            displayName: data.displayName,
            role: data.role,
            modules: data.modules,
            commandPages: data.commandPages ?? null,
            tenant: data.tenant ?? null,
          });
          fetch('/api/auth/tenant')
            .then(r => r.ok ? r.json() : null)
            .then(d => {
              if (d?.tenants) setTenants(d.tenants);
            })
            .catch(() => {});
          // Load mailbox unread counts for sidebar
          fetch('/api/sync/email?action=check&top=1')
            .then(r => r.ok ? r.json() : null)
            .then(d => {
              if (d?.success && d.mailboxes) {
                setMailboxCounts(d.mailboxes.map((mb: any) => ({ mailbox: mb.mailbox, unread: mb.unread })));
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  // Auto-expand email section when on email pages
  useEffect(() => {
    if (pathname?.startsWith('/command-center/email')) {
      setEmailExpanded(true);
    }
  }, [pathname]);

  // Auto-expand a module group when the current pathname is inside it
  useEffect(() => {
    if (!pathname) return;
    const activeItem = navigation.find(
      i => i.href === pathname || (i.href !== '/' && pathname.startsWith(i.href + '/')),
    );
    if (activeItem) {
      setCollapsedModules(prev => {
        if (!prev.has(activeItem.module)) return prev;
        const next = new Set(prev);
        next.delete(activeItem.module);
        return next;
      });
    }
  }, [pathname]);

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  async function switchTenant(tenantId: string) {
    const res = await fetch('/api/auth/tenant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId }),
    });
    if (res.ok) {
      setTenantMenuOpen(false);
      window.location.reload();
    }
  }

  const tenantModules = session?.tenant?.modules ?? [];

  // Filter navigation by the user's allowed modules and command-center sub-pages
  const visibleNav = session
    ? navigation.filter((item) => {
        // Must have module access
        if (!session.modules.includes(item.module)) return false;
        // Owner-only items
        if (item.ownerOnly && session.role !== 'owner') return false;
        // Tenant must have required tenant module
        if (item.tenantModule && !tenantModules.includes(item.tenantModule)) return false;
        // For command-center sub-pages, check commandPages restriction
        if (item.module === 'command' && session.commandPages !== null) {
          if (!session.commandPages.some((p) => item.href === p || item.href.startsWith(p + '/'))) return false;
        }
        return true;
      })
    : [];

  // Group navigation by module
  const groupedNav = visibleNav.reduce((acc, item) => {
    if (!acc[item.module]) acc[item.module] = [];
    acc[item.module].push(item);
    return acc;
  }, {} as Record<string, NavItem[]>);

  // Build ordered entries per module — interleaves items with user-defined section dividers.
  type NavEntry = { key: string; kind: 'item'; item: NavItem } | { key: string; kind: 'section'; id: string; label: string };
  const groupedEntries: Record<string, NavEntry[]> = {};
  for (const module of Object.keys(groupedNav)) {
    const items = groupedNav[module];
    const byHref = new Map(items.map(i => [i.href, i]));
    const saved = navOrder[module] ?? [];
    const entries: NavEntry[] = [];
    for (const key of saved) {
      if (key.startsWith(SECTION_PREFIX)) {
        const id = key.slice(SECTION_PREFIX.length);
        entries.push({ key, kind: 'section', id, label: sectionLabels[id] ?? 'Section' });
      } else {
        const it = byHref.get(key);
        if (it) { entries.push({ key, kind: 'item', item: it }); byHref.delete(key); }
      }
    }
    // Append any items not yet placed (newly added pages)
    for (const it of items) if (byHref.has(it.href)) entries.push({ key: it.href, kind: 'item', item: it });
    groupedEntries[module] = entries;
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={cn(
        'fixed lg:static inset-y-0 left-0 z-50 w-64 bg-white border-r border-gray-200 transform transition-transform duration-200 lg:translate-x-0',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      )}>
        {/* Logo */}
        <div className="flex items-center justify-between h-16 px-4 border-b border-gray-200">
          <Link href={session?.role === 'admin' ? '/command-center' : '/cfo'} className="flex items-center gap-2">
            <div className="w-8 h-8 bg-cls-blue rounded-lg flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-bold text-cls-navy">CAO</span>
              <span className="text-xs text-gray-500 block">Analytics</span>
            </div>
          </Link>
          <button 
            className="lg:hidden p-1"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* User info */}
        {session && (
          <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <User className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{session.displayName}</p>
                <p className="text-xs text-gray-500 capitalize">{session.role}</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Tenant switcher — visible when user has >1 tenant */}
        {session?.tenant && tenants.length > 1 && (
          <div className="px-4 py-2 border-b border-gray-200 relative">
            <button
              onClick={() => setTenantMenuOpen(!tenantMenuOpen)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-gray-700 hover:bg-gray-100"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-gray-400" />
              <span className="flex-1 text-left font-medium truncate">{session.tenant.name}</span>
              <ChevronDown className={cn('w-3.5 h-3.5 text-gray-400 transition-transform', tenantMenuOpen && 'rotate-180')} />
            </button>
            {tenantMenuOpen && (
              <div className="absolute left-4 right-4 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-50 py-1">
                {tenants.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => switchTenant(t.id)}
                    className={cn(
                      'w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-gray-50',
                      t.id === session.tenant?.id ? 'text-cls-blue font-medium' : 'text-gray-700'
                    )}
                  >
                    <span className="flex-1 text-left truncate">{t.name}</span>
                    {t.id === session.tenant?.id && <Check className="w-3 h-3" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        <nav className="p-4 space-y-4 overflow-y-auto h-[calc(100vh-7rem)]">
          {Object.entries(groupedNav).map(([module, items]) => {
            const isCollapsed = collapsedModules.has(module);
            const isReordering = reorderingModule === module;
            const entries = groupedEntries[module] ?? [];
            return (
            <div key={module}>
              <div className={cn(
                'flex items-center justify-between mb-2 text-xs font-semibold uppercase tracking-wider',
                moduleColors[module as keyof typeof moduleColors]
              )}>
                <button
                  onClick={() => toggleModule(module)}
                  className="flex-1 flex items-center justify-between hover:opacity-80 transition-opacity text-left"
                >
                  <span>
                    {moduleLabels[module as keyof typeof moduleLabels]}{['cfo','coo','cmo','ai','admin'].includes(module) ? ' Module' : ''}
                    <span className="ml-1.5 text-gray-400 normal-case tracking-normal font-normal">({items.length})</span>
                  </span>
                  {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-gray-400" /> : <ChevronDown className="w-3.5 h-3.5 text-gray-400" />}
                </button>
                {!isCollapsed && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setReorderingModule(isReordering ? null : module);
                    }}
                    className={cn(
                      'ml-1 p-1 rounded hover:bg-gray-100 normal-case tracking-normal',
                      isReordering ? 'text-cls-blue bg-cls-blue-light' : 'text-gray-400'
                    )}
                    title={isReordering ? 'Done reordering' : 'Reorder items'}
                  >
                    {isReordering ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3 h-3" />}
                  </button>
                )}
              </div>
              {!isCollapsed && (
              <ul className="space-y-1">
                {entries.map((entry) => {
                  const dragPropsFor = (key: string) => isReordering ? {
                    draggable: true,
                    onDragStart: (e: React.DragEvent) => { setDragKey(key); e.dataTransfer.effectAllowed = 'move'; },
                    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; },
                    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (dragKey) reorderWithin(module, dragKey, key); setDragKey(null); },
                    onDragEnd: () => setDragKey(null),
                  } : {};

                  // Section divider
                  if (entry.kind === 'section') {
                    if (isReordering) {
                      return (
                        <li
                          key={entry.key}
                          {...dragPropsFor(entry.key)}
                          className={cn(
                            'flex items-center gap-2 px-2 py-1.5 rounded-md border border-dashed border-amber-300 bg-amber-50 cursor-move select-none',
                            dragKey === entry.key && 'opacity-40'
                          )}
                        >
                          <GripVertical className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                          <input
                            value={entry.label}
                            onChange={(e) => renameSection(entry.id, e.target.value)}
                            onDragStart={(e) => e.preventDefault()}
                            className="flex-1 min-w-0 bg-transparent text-xs font-semibold uppercase tracking-wider text-amber-700 focus:outline-none focus:bg-white rounded px-1"
                          />
                          <button
                            onClick={(e) => { e.stopPropagation(); deleteSection(module, entry.id); }}
                            className="p-0.5 text-amber-600 hover:text-red-600"
                            title="Delete section"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      );
                    }
                    return (
                      <li key={entry.key} className="pt-3 pb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        {entry.label}
                      </li>
                    );
                  }

                  const item = entry.item;
                  const isActive = pathname === item.href;
                  const isEmailParent = item.href === '/command-center/email';
                  const totalUnread = mailboxCounts.reduce((s, m) => s + m.unread, 0);

                  if (isReordering) {
                    return (
                      <li
                        key={entry.key}
                        {...dragPropsFor(entry.key)}
                        className={cn(
                          'flex items-center gap-2 px-2 py-2 rounded-lg text-sm border border-dashed border-gray-200 bg-gray-50 cursor-move select-none',
                          dragKey === entry.key && 'opacity-40'
                        )}
                      >
                        <GripVertical className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                        <item.icon className="w-4 h-4 text-gray-500 flex-shrink-0" />
                        <span className="truncate text-gray-700">{item.name}</span>
                      </li>
                    );
                  }

                  return (
                    <li key={entry.key}>
                      {isEmailParent ? (
                        <>
                          <button
                            onClick={() => setEmailExpanded(!emailExpanded)}
                            className={cn(
                              'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors',
                              pathname?.startsWith('/command-center/email')
                                ? 'bg-cls-blue-light text-cls-blue font-medium'
                                : 'text-gray-600 hover:bg-gray-100'
                            )}
                          >
                            <Mail className="w-4 h-4" />
                            <span className="flex-1 text-left">Email</span>
                            {totalUnread > 0 && (
                              <span className="min-w-[20px] h-5 flex items-center justify-center px-1.5 rounded-full bg-blue-500 text-white text-[10px] font-bold">
                                {totalUnread}
                              </span>
                            )}
                            {emailExpanded ? <ChevronDown className="w-3.5 h-3.5 text-gray-400" /> : <ChevronRight className="w-3.5 h-3.5 text-gray-400" />}
                          </button>
                          {emailExpanded && (
                            <ul className="ml-4 mt-1 space-y-0.5 border-l-2 border-gray-100 pl-3">
                              {mailboxCounts.map((mb) => {
                                const shortName = mb.mailbox.split('@')[0];
                                return (
                                  <li key={mb.mailbox}>
                                    <Link
                                      href={`/command-center/email?mailbox=${encodeURIComponent(mb.mailbox)}`}
                                      className={cn(
                                        'flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors',
                                        'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                                      )}
                                    >
                                      <Inbox className="w-3.5 h-3.5" />
                                      <span className="flex-1 truncate">{shortName}</span>
                                      {mb.unread > 0 && (
                                        <span className="min-w-[16px] h-4 flex items-center justify-center px-1 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold">
                                          {mb.unread}
                                        </span>
                                      )}
                                    </Link>
                                  </li>
                                );
                              })}
                              <li>
                                <Link
                                  href="/command-center/email-todo"
                                  className={cn(
                                    'flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors',
                                    pathname === '/command-center/email-todo'
                                      ? 'bg-cls-blue-light text-cls-blue font-medium'
                                      : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                                  )}
                                >
                                  <ClipboardList className="w-3.5 h-3.5" />
                                  <span className="flex-1">To-Do</span>
                                </Link>
                              </li>
                            </ul>
                          )}
                        </>
                      ) : item.href.startsWith('http') ? (
                        <a
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={cn(
                            'flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors',
                            isActive
                              ? 'bg-cls-blue-light text-cls-blue font-medium'
                              : 'text-gray-600 hover:bg-gray-100'
                          )}
                        >
                          <item.icon className="w-4 h-4" />
                          {item.name}
                          <span className="text-[10px] text-gray-400">↗</span>
                        </a>
                      ) : (
                        <Link
                          href={item.href}
                          className={cn(
                            'flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors',
                            isActive
                              ? 'bg-cls-blue-light text-cls-blue font-medium'
                              : 'text-gray-600 hover:bg-gray-100'
                          )}
                        >
                          <item.icon className="w-4 h-4" />
                          {item.name}
                        </Link>
                      )}
                    </li>
                  );
                })}
                {isReordering && (
                  <li>
                    <button
                      onClick={() => addSection(module)}
                      className="w-full flex items-center justify-center gap-1 px-2 py-1.5 mt-1 rounded-md text-xs text-gray-500 border border-dashed border-gray-300 hover:bg-gray-50 hover:text-gray-700"
                    >
                      + Add section heading
                    </button>
                  </li>
                )}
              </ul>
              )}
            </div>
            );
          })}
        </nav>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top header */}
        <header className="h-16 bg-white border-b border-gray-200 flex items-center justify-between px-4 lg:px-6">
          <div className="flex items-center gap-4">
            <button 
              className="lg:hidden p-2 -ml-2"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="w-5 h-5" />
            </button>
            <Link
              href="/portals"
              className="text-lg font-semibold text-cls-navy hidden sm:block hover:underline"
              title="Switch portal"
            >
              Chief Analytics Officer
            </Link>
          </div>

        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          {children}
        </main>

        {/* Footer */}
        <footer className="h-10 bg-white border-t border-gray-200 flex items-center justify-between px-4 text-xs text-gray-500">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/logo-color.png" alt="Cummin Landscape Supply" className="h-5 object-contain" />
          <span>Target: $650K - $1M EBITDA | 10-15% Net Margin</span>
        </footer>
      </div>
    </div>
  );
}
