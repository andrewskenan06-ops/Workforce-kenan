// Shared admin-portal nav definition. Used by the layout's top bar and by
// each category overview page so they always reflect the same tree.

import {
  Home, Users, Activity, ListChecks, ClipboardList, CalendarDays, FileCheck,
  Clock, Briefcase, MessageSquare, Target, AlertTriangle, Heart, BarChart3,
  FileText, Scale, Banknote, Monitor,
  Sparkles, Award, Settings,
} from 'lucide-react';

export interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  /** One-line summary shown on the category overview page (not in the
   *  dropdown). Keep it short — the tile only has room for a sentence. */
  blurb?: string;
}

export interface NavGroup {
  label: string;
  /** A short caption for the category overview page's header. */
  description: string;
  /** Background color for the section dot (e.g. 'bg-teal-500'). */
  accent: string;
  /** Tailwind text color class that pairs with `accent` for icons/headings. */
  accentText: string;
  /** Tailwind bg-50 tint for the icon chip on the overview page. */
  accentChip: string;
  /** Top-level link for this group. The dropdown still shows the items. */
  href: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: 'Overview',
    description: 'Top-level metrics and the AI assistant for quick answers.',
    accent: 'bg-teal-500',
    accentText: 'text-teal-600',
    accentChip: 'bg-teal-50',
    href: '/admin-portal',
    items: [
      { name: 'Dashboard', href: '/admin-portal', icon: Home, blurb: 'KPI tiles, week-at-a-glance, and quick links.' },
      { name: 'Assistant', href: '/admin-portal/assistant', icon: MessageSquare, blurb: 'Ask anything about the business in plain English.' },
    ],
  },
  {
    label: 'People',
    description: 'Employee records, credentials, documents, and benefits.',
    accent: 'bg-sky-500',
    accentText: 'text-sky-600',
    accentChip: 'bg-sky-50',
    href: '/admin-portal/people',
    items: [
      { name: 'Employees', href: '/admin-portal/employees', icon: Users, blurb: 'Add, edit, and manage every employee on the active roster.' },
      { name: 'Credentials', href: '/admin-portal/credentials', icon: Scale, blurb: 'Track licenses, certifications, and renewal dates.' },
      { name: 'Documents', href: '/admin-portal/documents', icon: FileText, blurb: 'Upload and share policy docs and HR files.' },
      { name: 'Benefits', href: '/admin-portal/benefits', icon: Heart, blurb: 'Health, retirement, and other employee benefits.' },
      { name: 'Personal Tasks', href: '/admin-portal/personal-tasks', icon: ListChecks, blurb: 'One-off tasks assigned to a specific employee.' },
    ],
  },
  {
    label: 'Time & Pay',
    description: 'Timesheets, schedules, payroll, and labor analytics.',
    accent: 'bg-emerald-500',
    accentText: 'text-emerald-600',
    accentChip: 'bg-emerald-50',
    href: '/admin-portal/time-pay',
    items: [
      { name: 'Timesheet', href: '/admin-portal/daily-timesheet', icon: Clock, blurb: 'Review and approve daily hours per employee.' },
      { name: 'Schedules', href: '/admin-portal/schedules', icon: ClipboardList, blurb: 'Plan upcoming shifts and assign positions.' },
      { name: 'Master Calendar', href: '/admin-portal/calendar', icon: CalendarDays, blurb: 'One view of every shift, PTO, and closure.' },
      { name: 'PTO Requests', href: '/admin-portal/approvals', icon: FileCheck, blurb: 'Approve or deny time-off requests.' },
      { name: 'Time Clock', href: '/admin-portal/analytics/hours', icon: Clock, blurb: 'Per-employee hours summary by day.' },
      { name: 'Analytics', href: '/admin-portal/analytics', icon: BarChart3, blurb: 'Labor trends, overtime, attendance dashboards.' },
      { name: 'Payroll', href: '/admin-portal/payroll', icon: Banknote, blurb: 'Create runs and push to NetSuite/Check.com.' },
      { name: 'Incentives', href: '/admin-portal/incentives', icon: Award, blurb: 'Bonus programs and performance incentives.' },
    ],
  },
  {
    label: 'Performance',
    description: 'Goals, reviews, coaching, and behavior cases.',
    accent: 'bg-violet-500',
    accentText: 'text-violet-600',
    accentChip: 'bg-violet-50',
    href: '/admin-portal/performance',
    items: [
      { name: 'Goals', href: '/admin-portal/goals', icon: Target, blurb: 'Set and track quarterly goals per employee.' },
      { name: 'Reviews', href: '/admin-portal/reviews', icon: FileCheck, blurb: 'Performance reviews and ratings.' },
      { name: 'Coaching', href: '/admin-portal/coaching', icon: MessageSquare, blurb: 'Log coaching conversations and follow-ups.' },
      { name: 'Recognition', href: '/admin-portal/recognition', icon: Heart, blurb: 'Praise and recognition notes for the team.' },
      { name: 'Cases', href: '/admin-portal/cases', icon: Briefcase, blurb: 'Open HR cases and progressive discipline.' },
      { name: 'Incidents', href: '/admin-portal/incidents', icon: AlertTriangle, blurb: 'Safety incidents and reports.' },
    ],
  },
  {
    label: 'Comms',
    description: 'Briefings, SMS templates, and automated messages.',
    accent: 'bg-amber-500',
    accentText: 'text-amber-600',
    accentChip: 'bg-amber-50',
    href: '/admin-portal/comms',
    items: [
      { name: 'Briefings', href: '/admin-portal/briefings', icon: Activity, blurb: 'Daily briefings shown at the clock terminal.' },
      { name: 'SMS Templates', href: '/admin-portal/sms-templates', icon: MessageSquare, blurb: 'Reusable text-message templates.' },
      { name: 'Lateness Messages', href: '/admin-portal/lateness-messages', icon: AlertTriangle, blurb: 'Coaching messages shown to late employees.' },
    ],
  },
  {
    label: 'System',
    description: 'Tenant branding, setup, and connected devices.',
    accent: 'bg-slate-500',
    accentText: 'text-slate-600',
    accentChip: 'bg-slate-100',
    href: '/admin-portal/system',
    items: [
      { name: 'Branding', href: '/admin-portal/branding', icon: Sparkles, blurb: 'Logo, colors, and tenant identity.' },
      { name: 'Setup', href: '/admin-portal/setup', icon: Settings, blurb: 'Departments, locations, and tenant settings.' },
      { name: 'Paired Devices', href: '/admin-portal/devices', icon: Monitor, blurb: 'Approve clock terminals and kiosks.' },
    ],
  },
];
