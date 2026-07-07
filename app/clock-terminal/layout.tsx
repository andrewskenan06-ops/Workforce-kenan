// Clock terminal layout — full-screen, no sidebar, no nav.
// Runs on a shared tablet at the job site or in the office.

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Clock Terminal | Cummin Landscape Supply',
  manifest: '/clock-terminal/manifest.webmanifest',
};

export default function ClockTerminalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white text-slate-900">
      {children}
    </div>
  );
}
