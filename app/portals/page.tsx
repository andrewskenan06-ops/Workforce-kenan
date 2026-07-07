import Link from 'next/link';
import { BarChart3, ShieldCheck, UserCircle2 } from 'lucide-react';

export const metadata = { title: 'Choose Portal' };

const portals = [
  {
    href: '/login',
    title: 'Chief Analytics Officer',
    blurb: 'Executive dashboards, financial analytics, and CAO command center.',
    Icon: BarChart3,
  },
  {
    href: '/admin-portal/login',
    title: 'Admin Portal',
    blurb: 'Scheduling, timesheets, HR, and back-office operations.',
    Icon: ShieldCheck,
  },
  {
    href: '/employee/login',
    title: 'Employee Portal',
    blurb: 'Clock in/out, view schedule, pay history, and reviews.',
    Icon: UserCircle2,
  },
];

export default function PortalsPage() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-4xl">
        <div className="text-center mb-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/logo-color.png"
            alt="Cummin Landscape Supply"
            className="h-10 mx-auto mb-4 object-contain"
          />
          <h1 className="text-2xl font-semibold text-cls-navy">Choose a portal</h1>
          <p className="text-sm text-gray-500 mt-1">
            Select where you&apos;d like to sign in.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {portals.map(({ href, title, blurb, Icon }) => (
            <Link
              key={href}
              href={href}
              className="group bg-white border border-gray-200 rounded-lg p-5 shadow-sm hover:shadow-md hover:border-cls-navy transition flex flex-col items-start"
            >
              <Icon className="w-8 h-8 text-cls-navy mb-3 group-hover:scale-105 transition" />
              <h2 className="text-base font-semibold text-cls-navy">{title}</h2>
              <p className="text-xs text-gray-500 mt-1 leading-relaxed">{blurb}</p>
              <span className="mt-4 text-xs font-medium text-cls-navy group-hover:underline">
                Go to login →
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
