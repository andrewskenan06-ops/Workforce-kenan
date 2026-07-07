import { Suspense } from 'react';
import DispatchClient from './client';

export const metadata = { title: 'Dispatch | Chief Analytics Officer' };

export default function DispatchPage() {
  return (
    <Suspense fallback={<div className="p-8 text-gray-400">Loading...</div>}>
      <DispatchClient />
    </Suspense>
  );
}
