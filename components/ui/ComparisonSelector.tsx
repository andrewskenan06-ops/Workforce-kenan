'use client';

import { ComparisonPeriod, COMPARISON_OPTIONS } from '@/lib/dates';

interface ComparisonSelectorProps {
  value: ComparisonPeriod | null;
  onChange: (value: ComparisonPeriod | null) => void;
  className?: string;
}

export function ComparisonSelector({ value, onChange, className = '' }: ComparisonSelectorProps) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <label className="text-sm font-medium text-gray-700">Compare to:</label>
      <select
        value={value || 'none'}
        onChange={(e) => {
          const val = e.target.value;
          onChange(val === 'none' ? null : val as ComparisonPeriod);
        }}
        className="px-3 py-2 border border-gray-300 rounded-lg bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
      >
        {COMPARISON_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}