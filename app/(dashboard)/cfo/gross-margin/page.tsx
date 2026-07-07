import { Suspense } from 'react';
import GrossMarginClient from './client';

export default function GrossMarginPage() {
  return (
    <Suspense fallback={<div className="p-8">Loading gross margin data...</div>}>
      <GrossMarginClient />
    </Suspense>
  );
}