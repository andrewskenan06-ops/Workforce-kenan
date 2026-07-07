'use client';

import { useState } from 'react';
import BudgetPro from '@/components/modules/cfo/BudgetPro';
import MonthlyBudget2026 from '@/components/modules/cfo/MonthlyBudget2026';

export default function BudgetPage() {
  const [view, setView] = useState<'monthly2026' | 'budget'>('monthly2026');

  return (
    <div className="p-6 space-y-6">
      {/* View switcher */}
      <div className="flex gap-2 border-b border-gray-200 pb-0">
        <button
          onClick={() => setView('monthly2026')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
            view === 'monthly2026'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          2026 Monthly Budget
        </button>
        <button
          onClick={() => setView('budget')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
            view === 'budget'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Budget Builder
        </button>
      </div>

      {view === 'monthly2026' ? <MonthlyBudget2026 /> : <BudgetPro />}
    </div>
  );
}
