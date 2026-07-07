'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { GrossMarginDashboard } from '@/components/modules/cfo/GrossMarginDashboard';

const PERIOD_OPTIONS = [
  { value: 'wtd', label: 'Week to Date' },
  { value: 'mtd', label: 'Month to Date' },
  { value: 'qtd', label: 'Quarter to Date' },
  { value: 'ytd', label: 'Year to Date' },
  { value: 'last30', label: 'Last 30 Days' },
  { value: 'last90', label: 'Last 90 Days' },
  { value: 'lastYear', label: 'Last Year' },
];

export default function GrossMarginClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const period = searchParams.get('period') || 'ytd';

  const handlePeriodChange = (newPeriod: string) => {
    router.push(`/cfo/gross-margin?period=${newPeriod}`);
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Gross Margin Analysis</h1>
        <select
          value={period}
          onChange={(e) => handlePeriodChange(e.target.value)}
          className="px-4 py-2 border border-gray-300 rounded-lg bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <GrossMarginDashboard period={period} />
    </div>
  );
}