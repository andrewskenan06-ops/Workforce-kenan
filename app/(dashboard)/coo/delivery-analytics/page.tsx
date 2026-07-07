import { Suspense } from 'react';
import DeliveryAnalyticsClient from './client';

export const metadata = { title: 'Delivery Analytics | Chief Analytics Officer' };

export default function DeliveryAnalyticsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-gray-400">Loading...</div>}>
      <DeliveryAnalyticsClient />
    </Suspense>
  );
}
